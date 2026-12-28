package model

import (
	"encoding/json"
	"sort"
	"time"
)

// UserUsageBucket 一段时间内的用量汇总。
type UserUsageBucket struct {
	Tokens           int64 `json:"tokens"`
	PromptTokens     int64 `json:"prompt_tokens"`
	CompletionTokens int64 `json:"completion_tokens"`
	Requests         int64 `json:"requests"`
}

// UserModelUsage 按模型汇总。
type UserUsageModelRow struct {
	ModelName string `json:"model_name"`
	Tokens    int64  `json:"tokens"`
	Requests  int64  `json:"requests"`
}

// UserUsageSummary 普通用户用量监控：日 / 周 / 月 + 模型分布。
type UserUsageSummary struct {
	Today  UserUsageBucket     `json:"today"`
	Week   UserUsageBucket     `json:"week"`
	Month  UserUsageBucket     `json:"month"`
	Models []UserUsageModelRow `json:"models"`
}

func queryUserUsageBucket(userId int, start, end int64) UserUsageBucket {
	bucket := UserUsageBucket{}
	if userId <= 0 {
		return bucket
	}
	query := scopeLogsToUser(LOG_DB.Model(&Log{}), userId).
		Where("logs.type = ?", LogTypeConsume)
	if start > 0 {
		query = query.Where("logs.created_at >= ?", start)
	}
	if end > 0 {
		query = query.Where("logs.created_at < ?", end)
	}
	query.Select("COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens, " +
		"COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, " +
		"COALESCE(SUM(completion_tokens), 0) AS completion_tokens, " +
		"COUNT(*) AS requests").Scan(&bucket)
	return bucket
}

// 日界线按东八区（北京时间）计算，避免容器默认 UTC 导致「今日」错位。
func cstDayStart(now int64) int64 {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	nowTime := time.Unix(now, 0).In(loc)
	return time.Date(nowTime.Year(), nowTime.Month(), nowTime.Day(), 0, 0, 0, 0, loc).Unix()
}

// GetUsersTodayTokenUsage 返回这批用户今日（东八区自然日）的 token 消耗。
func GetUsersTodayTokenUsage(userIds []int, now int64) map[int]int64 {
	out := make(map[int]int64, len(userIds))
	if len(userIds) == 0 {
		return out
	}
	var tokens []struct {
		Id     int
		UserId int
	}
	if err := DB.Model(&Token{}).Select("id, user_id").Where("user_id IN ?", userIds).Scan(&tokens).Error; err != nil {
		return out
	}
	if len(tokens) == 0 {
		return out
	}
	ownerByToken := make(map[int]int, len(tokens))
	ids := make([]int, 0, len(tokens))
	for _, t := range tokens {
		ownerByToken[t.Id] = t.UserId
		ids = append(ids, t.Id)
	}
	var rows []struct {
		TokenId int
		Tokens  int64
	}
	err := LOG_DB.Model(&Log{}).
		Where("type = ?", LogTypeConsume).
		Where("token_id IN ?", ids).
		Where("created_at >= ?", cstDayStart(now)).
		Select("token_id, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens").
		Group("token_id").
		Scan(&rows).Error
	if err != nil {
		return out
	}
	for _, r := range rows {
		out[ownerByToken[r.TokenId]] += r.Tokens
	}
	// 模型测试日志的 token_id=0，按 playground_user_id 归属。
	var playgroundRows []struct {
		PlaygroundUserId int
		Tokens           int64
	}
	if err := LOG_DB.Model(&Log{}).
		Where("type = ? AND token_id = 0 AND playground_user_id IN ?", LogTypeConsume, userIds).
		Where("created_at >= ?", cstDayStart(now)).
		Select("playground_user_id, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens").
		Group("playground_user_id").
		Scan(&playgroundRows).Error; err == nil {
		for _, r := range playgroundRows {
			out[r.PlaygroundUserId] += r.Tokens
		}
	}
	return out
}

// GetUserUsageSummary 返回该用户今天 / 最近 7 天 / 最近 30 天的 token 用量与模型分布。
func GetUserUsageSummary(userId int, now int64) (*UserUsageSummary, error) {
	summary := &UserUsageSummary{Models: []UserUsageModelRow{}}
	if userId <= 0 {
		return summary, nil
	}
	dayStart := cstDayStart(now)
	weekStart := now - 7*24*3600
	monthStart := now - 30*24*3600

	summary.Today = queryUserUsageBucket(userId, dayStart, now+1)
	summary.Week = queryUserUsageBucket(userId, weekStart, now+1)
	summary.Month = queryUserUsageBucket(userId, monthStart, now+1)

	var rows []UserUsageModelRow
	scopeLogsToUser(LOG_DB.Model(&Log{}), userId).
		Where("logs.type = ?", LogTypeConsume).
		Where("logs.created_at >= ?", monthStart).
		Select("model_name, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens, COUNT(*) AS requests").
		Group("model_name").
		Order("tokens desc").
		Limit(20).
		Scan(&rows)
	if rows != nil {
		summary.Models = rows
	}
	return summary, nil
}

type UserUsageDailyRow struct {
	Date             string  `json:"date"`
	Ts               int64   `json:"ts"`
	Tokens           int64   `json:"tokens"`
	PromptTokens     int64   `json:"prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens"`
	CacheTokens      int64   `json:"cache_tokens"`
	Requests         int64   `json:"requests"`
	AvgTtftMs        float64 `json:"avg_ttft_ms"`
	AvgLatencyMs     float64 `json:"avg_latency_ms"`
	ttftSum          float64
	ttftCount        int64
	latencySum       float64
}

type UserUsageContextBucket struct {
	Label  string `json:"label"`
	Min    int64  `json:"min"`
	Max    int64  `json:"max"`
	Count  int64  `json:"count"`
	Tokens int64  `json:"tokens"`
}

type UserUsageModelInsight struct {
	ModelName        string  `json:"model_name"`
	Tokens           int64   `json:"tokens"`
	PromptTokens     int64   `json:"prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens"`
	CacheTokens      int64   `json:"cache_tokens"`
	Requests         int64   `json:"requests"`
	AvgTtftMs        float64 `json:"avg_ttft_ms"`
	AvgLatencyMs     float64 `json:"avg_latency_ms"`
	ttftSum          float64
	ttftCount        int64
	latencySum       float64
}

// UserUsageInsights 普通用户用量洞察：按天用量、上下文分布、TTFT/延迟、模型维度。
type UserUsageInsights struct {
	Days             int                      `json:"days"`
	StartTs          int64                    `json:"start_ts"`
	EndTs            int64                    `json:"end_ts"`
	TotalTokens      int64                    `json:"total_tokens"`
	PromptTokens     int64                    `json:"prompt_tokens"`
	CompletionTokens int64                    `json:"completion_tokens"`
	CacheTokens      int64                    `json:"cache_tokens"`
	Requests         int64                    `json:"requests"`
	AvgTtftMs        float64                  `json:"avg_ttft_ms"`
	AvgLatencyMs     float64                  `json:"avg_latency_ms"`
	CacheHitRate     float64                  `json:"cache_hit_rate"`
	Daily            []UserUsageDailyRow      `json:"daily"`
	Context          []UserUsageContextBucket `json:"context"`
	Models           []UserUsageModelInsight  `json:"models"`
}

// GetUserUsageInsights 返回普通用户在最近 days 天内的用量图表数据。
func GetUserUsageInsights(userId int, days int, now int64) (*UserUsageInsights, error) {
	if days <= 0 || days > 180 {
		days = 30
	}
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	nowTime := time.Unix(now, 0).In(loc)
	endTs := nowTime.Unix() + 1
	todayStart := time.Date(nowTime.Year(), nowTime.Month(), nowTime.Day(), 0, 0, 0, 0, loc)
	startTs := todayStart.AddDate(0, 0, -(days - 1)).Unix()

	out := &UserUsageInsights{
		Days:    days,
		StartTs: startTs,
		EndTs:   now,
		Daily:   make([]UserUsageDailyRow, 0, days),
		Context: make([]UserUsageContextBucket, 0, len(contextBucketBounds)),
		Models:  make([]UserUsageModelInsight, 0),
	}
	// 初始化每日空桶，保证图表日期连续
	dailyMap := make(map[string]*UserUsageDailyRow, days)
	dayOrder := make([]string, 0, days)
	for i := 0; i < days; i++ {
		d := todayStart.AddDate(0, 0, -(days - 1 - i))
		key := d.Format("2006-01-02")
		row := &UserUsageDailyRow{Date: key, Ts: d.Unix()}
		dailyMap[key] = row
		dayOrder = append(dayOrder, key)
	}
	// 初始化上下文桶
	ctxMap := make(map[int]*UserUsageContextBucket, len(contextBucketBounds))
	for i, bound := range contextBucketBounds {
		ctxMap[i] = &UserUsageContextBucket{
			Label: contextBucketLabel(bound[0], bound[1]),
			Min:   bound[0],
			Max:   bound[1],
		}
	}
	modelMap := make(map[string]*UserUsageModelInsight)
	if userId <= 0 {
		for _, key := range dayOrder {
			out.Daily = append(out.Daily, *dailyMap[key])
		}
		for i := range contextBucketBounds {
			out.Context = append(out.Context, *ctxMap[i])
		}
		return out, nil
	}
	var rows []struct {
		CreatedAt        int64
		PromptTokens     int
		CompletionTokens int
		UseTime          int
		ModelName        string
		Other            string
	}
	err = scopeLogsToUser(LOG_DB.Model(&Log{}), userId).
		Select("created_at, COALESCE(prompt_tokens,0) AS prompt_tokens, COALESCE(completion_tokens,0) AS completion_tokens, COALESCE(use_time,0) AS use_time, COALESCE(model_name,'') AS model_name, COALESCE(other,'') AS other").
		Where("logs.type = ? AND logs.created_at >= ? AND logs.created_at < ?", LogTypeConsume, startTs, endTs).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	var ttftSum, latencySum float64
	var ttftCount int64
	for _, row := range rows {
		ts := time.Unix(row.CreatedAt, 0).In(loc)
		dayKey := ts.Format("2006-01-02")
		dayRow, ok := dailyMap[dayKey]
		if !ok {
			continue
		}
		prompt := int64(row.PromptTokens)
		completion := int64(row.CompletionTokens)
		tokens := prompt + completion
		var cacheTokens int64
		var frtMs float64
		if row.Other != "" {
			var decoded struct {
				Frt         float64 `json:"frt"`
				CacheTokens int64   `json:"cache_tokens"`
				Public      struct {
					Frt         float64 `json:"frt"`
					CacheTokens int64   `json:"cache_tokens"`
				} `json:"public"`
			}
			if err := json.Unmarshal([]byte(row.Other), &decoded); err == nil {
				cacheTokens = decoded.CacheTokens
				if cacheTokens == 0 {
					cacheTokens = decoded.Public.CacheTokens
				}
				frtMs = decoded.Frt
				if frtMs == 0 {
					frtMs = decoded.Public.Frt
				}
			}
		}
		if cacheTokens < 0 {
			cacheTokens = 0
		}
		if cacheTokens > prompt {
			cacheTokens = prompt
		}
		latencyMs := float64(row.UseTime) * 1000
		dayRow.Tokens += tokens
		dayRow.PromptTokens += prompt
		dayRow.CompletionTokens += completion
		dayRow.CacheTokens += cacheTokens
		dayRow.Requests++
		dayRow.latencySum += latencyMs
		if frtMs > 0 {
			dayRow.ttftSum += frtMs
			dayRow.ttftCount++
			ttftSum += frtMs
			ttftCount++
		}
		latencySum += latencyMs
		out.TotalTokens += tokens
		out.PromptTokens += prompt
		out.CompletionTokens += completion
		out.CacheTokens += cacheTokens
		out.Requests++
		// 上下文分桶
		for i, bound := range contextBucketBounds {
			if prompt >= bound[0] && (bound[1] < 0 || prompt < bound[1]) {
				ctxMap[i].Count++
				ctxMap[i].Tokens += prompt
				break
			}
		}
		// 模型维度
		modelName := row.ModelName
		if modelName == "" {
			modelName = "未知"
		}
		m, ok := modelMap[modelName]
		if !ok {
			m = &UserUsageModelInsight{ModelName: modelName}
			modelMap[modelName] = m
		}
		m.Tokens += tokens
		m.PromptTokens += prompt
		m.CompletionTokens += completion
		m.CacheTokens += cacheTokens
		m.Requests++
		m.latencySum += latencyMs
		if frtMs > 0 {
			m.ttftSum += frtMs
			m.ttftCount++
		}
	}
	if out.Requests > 0 {
		out.AvgLatencyMs = latencySum / float64(out.Requests)
	}
	if ttftCount > 0 {
		out.AvgTtftMs = ttftSum / float64(ttftCount)
	}
	if out.PromptTokens > 0 {
		out.CacheHitRate = float64(out.CacheTokens) / float64(out.PromptTokens) * 100
	}
	for _, key := range dayOrder {
		row := dailyMap[key]
		if row.Requests > 0 {
			row.AvgLatencyMs = row.latencySum / float64(row.Requests)
		}
		if row.ttftCount > 0 {
			row.AvgTtftMs = row.ttftSum / float64(row.ttftCount)
		}
		out.Daily = append(out.Daily, *row)
	}
	for i := range contextBucketBounds {
		out.Context = append(out.Context, *ctxMap[i])
	}
	models := make([]UserUsageModelInsight, 0, len(modelMap))
	for _, m := range modelMap {
		if m.Requests > 0 {
			m.AvgLatencyMs = m.latencySum / float64(m.Requests)
		}
		if m.ttftCount > 0 {
			m.AvgTtftMs = m.ttftSum / float64(m.ttftCount)
		}
		models = append(models, *m)
	}
	sort.Slice(models, func(i, j int) bool {
		if models[i].Tokens == models[j].Tokens {
			return models[i].Requests > models[j].Requests
		}
		return models[i].Tokens > models[j].Tokens
	})
	if len(models) > 20 {
		models = models[:20]
	}
	out.Models = models
	return out, nil
}
