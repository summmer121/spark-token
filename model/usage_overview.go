package model

import (
	"encoding/json"
	"strings"
	"sort"
	"strconv"
	"time"
)

// This gateway has one administrator account, and a key is the tenant: each key
// belongs to a person, so usage is reported by key rather than by login account.
// There is deliberately no per-account dimension here.

// UsageOverviewMetric is one row of the usage overview: what a key, a model or a
// channel consumed inside the selected window.
type UsageOverviewMetric struct {
	Label            string  `json:"label"`
	Requests         int64   `json:"requests"`
	PromptTokens     int64   `json:"prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens"`
	CacheTokens      int64   `json:"cache_tokens"`
	TotalTokens      int64   `json:"total_tokens"`
	CacheHitRate     float64 `json:"cache_hit_rate"`
	Quota            int64   `json:"quota"`
	AvgUseTime       float64 `json:"avg_use_time"`
	LastUsedAt       int64   `json:"last_used_at"`
}

// UsageOverviewTotals is the window summary shown above the tables.
type UsageOverviewTotals struct {
	Requests         int64   `json:"requests"`
	PromptTokens     int64   `json:"prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens"`
	CacheTokens      int64   `json:"cache_tokens"`
	TotalTokens      int64   `json:"total_tokens"`
	CacheHitRate     float64 `json:"cache_hit_rate"`
	Quota            int64   `json:"quota"`
	AvgUseTime       float64 `json:"avg_use_time"`
	// Users is the number of distinct keys active in the window, because a key
	// is a user here.
	Users  int64 `json:"users"`
	Models int64 `json:"models"`
}

// UsageOverviewDaily is one day of the window, in the server's local timezone.
type UsageOverviewDaily struct {
	Date             string  `json:"date"`
	Requests         int64   `json:"requests"`
	PromptTokens     int64   `json:"prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens"`
	CacheTokens      int64   `json:"cache_tokens"`
	TotalTokens      int64   `json:"total_tokens"`
	CacheHitRate     float64 `json:"cache_hit_rate"`
	Quota            int64   `json:"quota"`
}

// UsageOverview is the whole usage-overview payload.
type UsageOverview struct {
	StartTs   int64                 `json:"start_ts"`
	EndTs     int64                 `json:"end_ts"`
	Totals    UsageOverviewTotals   `json:"totals"`
	Daily     []UsageOverviewDaily  `json:"daily"`
	ByUser    []UsageOverviewMetric `json:"by_user"`
	ByModel   []UsageOverviewMetric `json:"by_model"`
	ByChannel []UsageOverviewMetric `json:"by_channel"`
}

// usageAccumulator folds consume-log rows into one metric.
type usageAccumulator struct {
	requests   int64
	prompt     int64
	completion int64
	cache      int64
	quota      int64
	useTime    float64
	lastUsedAt int64
}

func (a *usageAccumulator) add(prompt, completion, cache, quota, useTime, createdAt int64) {
	a.requests++
	a.prompt += prompt
	a.completion += completion
	a.cache += cache
	a.quota += quota
	a.useTime += float64(useTime)
	if createdAt > a.lastUsedAt {
		a.lastUsedAt = createdAt
	}
}

func (a *usageAccumulator) metric(label string) UsageOverviewMetric {
	m := UsageOverviewMetric{
		Label:            label,
		Requests:         a.requests,
		PromptTokens:     a.prompt,
		CompletionTokens: a.completion,
		CacheTokens:      a.cache,
		TotalTokens:      a.prompt + a.completion,
		Quota:            a.quota,
		LastUsedAt:       a.lastUsedAt,
	}
	if a.requests > 0 {
		m.AvgUseTime = a.useTime / float64(a.requests)
	}
	if a.prompt > 0 {
		m.CacheHitRate = float64(a.cache) / float64(a.prompt)
	}
	return m
}

func usageSlice(buckets map[string]*usageAccumulator) []UsageOverviewMetric {
	out := make([]UsageOverviewMetric, 0, len(buckets))
	for label, acc := range buckets {
		out = append(out, acc.metric(label))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Quota != out[j].Quota {
			return out[i].Quota > out[j].Quota
		}
		return out[i].Requests > out[j].Requests
	})
	return out
}

// GetUsageOverview aggregates consume logs by key, model and channel over a
// window. Rows are streamed and folded in memory instead of aggregated in SQL
// because cache tokens live inside the `other` JSON column, which SQLite, MySQL
// and PostgreSQL each read differently; one pass keeps the numbers identical to
// the usage-log page on every database.
func GetUsageOverview(startTs, endTs int64, ownerId int) (*UsageOverview, error) {
	overview := &UsageOverview{
		StartTs:   startTs,
		EndTs:     endTs,
		Daily:     []UsageOverviewDaily{},
		ByUser:    []UsageOverviewMetric{},
		ByModel:   []UsageOverviewMetric{},
		ByChannel: []UsageOverviewMetric{},
	}
	if LOG_DB == nil {
		return overview, nil
	}

	// logs.channel_name is filled when the list is read, not when it is
	// written, so the aggregate has to resolve the name from the channel table.
	channelNameByID := map[int]string{}
	var channels []Channel
	if err := DB.Unscoped().Select("id, name").Find(&channels).Error; err == nil {
		for _, channel := range channels {
			channelNameByID[channel.Id] = channel.Name
		}
	}

	// 名称以令牌管理里的当前名称为准；用户维度按 key 的所属用户聚合（label 用用户名）
	tokenNameByID := map[int64]string{}
	tokenOwnerByID := map[int64]int{}
	var tokens []struct {
		Id     int64
		Name   string
		UserId int
	}
	if err := DB.Table("tokens").Select("id, name, user_id").Where("deleted_at IS NULL").Scan(&tokens).Error; err == nil {
		for _, token := range tokens {
			tokenNameByID[token.Id] = token.Name
			tokenOwnerByID[token.Id] = token.UserId
		}
	}
	usernameByID := map[int]string{}
	if len(tokenOwnerByID) > 0 {
		ownerIDs := make([]int, 0, len(tokenOwnerByID))
		seenOwners := make(map[int]struct{}, len(tokenOwnerByID))
		for _, ownerID := range tokenOwnerByID {
			if ownerID <= 0 {
				continue
			}
			if _, ok := seenOwners[ownerID]; ok {
				continue
			}
			seenOwners[ownerID] = struct{}{}
			ownerIDs = append(ownerIDs, ownerID)
		}
		var users []struct {
			Id       int
			Username string
		}
		if len(ownerIDs) > 0 {
			if err := DB.Table("users").Select("id, username").Where("id IN ?", ownerIDs).Scan(&users).Error; err == nil {
				for _, user := range users {
					usernameByID[user.Id] = user.Username
				}
			}
		}
	}

	query := LOG_DB.Model(&Log{}).
		Where("type = ?", LogTypeConsume).
		Select("COALESCE(token_name, '') AS token_name, COALESCE(model_name, '') AS model_name, " +
			"COALESCE(channel_id, 0) AS channel_id, COALESCE(channel_name, '') AS channel_name, " +
			"COALESCE(prompt_tokens, 0) AS prompt_tokens, COALESCE(completion_tokens, 0) AS completion_tokens, " +
			"COALESCE(quota, 0) AS quota, COALESCE(use_time, 0) AS use_time, " +
			"COALESCE(created_at, 0) AS created_at, COALESCE(other, '') AS other, " +
			"COALESCE(token_id, 0) AS token_id")
	// 只统计令牌管理里仍存在的密钥；self=1 时只看当前账号自己创建的
	liveTokens := LOG_DB.Table("tokens").Select("id").Where("deleted_at IS NULL")
	if ownerId > 0 {
		liveTokens = liveTokens.Where("user_id = ?", ownerId)
	}
	query = query.Where("token_id > 0").Where("token_id IN (?)", liveTokens)
	if startTs > 0 {
		query = query.Where("created_at >= ?", startTs)
	}
	if endTs > 0 {
		query = query.Where("created_at <= ?", endTs)
	}
	rows, err := query.Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	byDay := make(map[string]*usageAccumulator)
	byUser := make(map[string]*usageAccumulator)
	userLabels := make(map[string]string)
	byModel := make(map[string]*usageAccumulator)
	byChannel := make(map[string]*usageAccumulator)
	var totals usageAccumulator
	models := make(map[string]struct{})

	for rows.Next() {
		var (
			tokenName, modelName, channelName, other      string
			channelID                                     int
			prompt, completion, quota, useTime, createdAt int64
			tokenID                                       int64
		)
		if err := rows.Scan(&tokenName, &modelName, &channelID, &channelName,
			&prompt, &completion, &quota, &useTime, &createdAt, &other, &tokenID); err != nil {
			return nil, err
		}

		var cache int64
		if other != "" {
			var decoded struct {
				CacheTokens int64 `json:"cache_tokens"`
				AdminInfo   struct {
					BillingModel string `json:"billing_model"`
				} `json:"admin_info"`
			}
			if err := json.Unmarshal([]byte(other), &decoded); err == nil {
				cache = decoded.CacheTokens
				// 模型路由请求的日志 model_name 是对外虚拟名；统计按实际计费模型。
				if decoded.AdminInfo.BillingModel != "" {
					modelName = decoded.AdminInfo.BillingModel
				}
			}
		}

		if name, ok := tokenNameByID[tokenID]; ok && name != "" {
			tokenName = name
		}
		if modelName == "" {
			modelName = "unknown"
		}
		// 用户维度：按 key 的所属用户聚合，label 用用户名；找不到用户时退回密钥名。
		identity := "token:" + strconv.FormatInt(tokenID, 10)
		label := tokenName
		if ownerID, ok := tokenOwnerByID[tokenID]; ok && ownerID > 0 {
			if uname := usernameByID[ownerID]; uname != "" {
				identity = "user:" + strconv.Itoa(ownerID)
				label = uname
			}
		}
		if label == "" {
			label = "unknown"
		}
		userLabels[identity] = label
		channelLabel := channelName
		if channelLabel == "" {
			if name, ok := channelNameByID[channelID]; ok && name != "" {
				channelLabel = name
			} else {
				channelLabel = "#" + strconv.Itoa(channelID)
			}
		}

		dayKey := time.Unix(createdAt, 0).Format("2006-01-02")
		if byDay[dayKey] == nil {
			byDay[dayKey] = &usageAccumulator{}
		}
		byDay[dayKey].add(prompt, completion, cache, quota, useTime, createdAt)

		if byUser[identity] == nil {
			byUser[identity] = &usageAccumulator{}
		}
		byUser[identity].add(prompt, completion, cache, quota, useTime, createdAt)

		if byModel[modelName] == nil {
			byModel[modelName] = &usageAccumulator{}
		}
		byModel[modelName].add(prompt, completion, cache, quota, useTime, createdAt)

		if byChannel[channelLabel] == nil {
			byChannel[channelLabel] = &usageAccumulator{}
		}
		byChannel[channelLabel].add(prompt, completion, cache, quota, useTime, createdAt)

		totals.add(prompt, completion, cache, quota, useTime, createdAt)
		models[modelName] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	overview.Totals = UsageOverviewTotals{
		Requests:         totals.requests,
		PromptTokens:     totals.prompt,
		CompletionTokens: totals.completion,
		CacheTokens:      totals.cache,
		TotalTokens:      totals.prompt + totals.completion,
		Quota:            totals.quota,
		Users:            int64(len(byUser)),
		Models:           int64(len(models)),
	}
	if totals.requests > 0 {
		overview.Totals.AvgUseTime = totals.useTime / float64(totals.requests)
	}
	if totals.prompt > 0 {
		overview.Totals.CacheHitRate = float64(totals.cache) / float64(totals.prompt)
	}
	days := make([]UsageOverviewDaily, 0, len(byDay))
	for date, acc := range byDay {
		m := acc.metric(date)
		days = append(days, UsageOverviewDaily{
			Date:             date,
			Requests:         m.Requests,
			PromptTokens:     m.PromptTokens,
			CompletionTokens: m.CompletionTokens,
			CacheTokens:      m.CacheTokens,
			TotalTokens:      m.TotalTokens,
			CacheHitRate:     m.CacheHitRate,
			Quota:            m.Quota,
		})
	}
	sort.Slice(days, func(i, j int) bool { return days[i].Date < days[j].Date })
	overview.Daily = days

	labelCounts := make(map[string]int, len(userLabels))
	for _, label := range userLabels {
		labelCounts[label]++
	}
	byUserRows := make([]UsageOverviewMetric, 0, len(byUser))
	for identity, acc := range byUser {
		label := userLabels[identity]
		if label == "" {
			label = "unknown"
		}
		if labelCounts[label] > 1 {
			suffix := strings.TrimPrefix(strings.TrimPrefix(identity, "user:"), "token:")
			label = label + " (#" + suffix + ")"
		}
		byUserRows = append(byUserRows, acc.metric(label))
	}
	sort.Slice(byUserRows, func(i, j int) bool {
		if byUserRows[i].Quota != byUserRows[j].Quota {
			return byUserRows[i].Quota > byUserRows[j].Quota
		}
		return byUserRows[i].Requests > byUserRows[j].Requests
	})
	overview.ByUser = byUserRows
	overview.ByModel = usageSlice(byModel)
	overview.ByChannel = usageSlice(byChannel)
	return overview, nil
}
