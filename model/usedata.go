package model

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
)

// QuotaData 柱状图数据
type QuotaData struct {
	Id        int    `json:"id"`
	ModelName string `json:"model_name" gorm:"index:idx_qdt_model_user_name,priority:1;size:64;default:''"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;index:idx_qdt_created_at,priority:2"`
	UseGroup  string `json:"use_group" gorm:"index;size:64;default:''"`
	TokenID   int    `json:"token_id" gorm:"index;default:0"`
	// TokenName labels a key in the dashboard's per-key views. It is read from
	// the token table when grouping, never stored on the row.
	TokenName string `json:"token_name" gorm:"-"`
	// TokenDeleted marks a key that no longer exists in the token list; its
	// usage rows survive so history stays intact.
	TokenDeleted        bool   `json:"token_deleted" gorm:"-"`
	ChannelID           int    `json:"channel_id" gorm:"index;default:0"`
	ModelRouteId        int    `json:"model_route_id" gorm:"index;default:0"`
	NodeName            string `json:"node_name" gorm:"index;size:64;default:''"`
	TokenUsed           int    `json:"token_used" gorm:"default:0"`
	Count               int    `json:"count" gorm:"default:0"`
	Quota               int    `json:"quota" gorm:"default:0"`
	CacheReadTokens     int64  `json:"cache_read_tokens" gorm:"default:0"`
	CacheCreationTokens int64  `json:"cache_creation_tokens" gorm:"default:0"`
}

type QuotaDataLogParams struct {
	ModelName           string
	Quota               int
	CreatedAt           int64
	TokenUsed           int
	CacheReadTokens     int64
	CacheCreationTokens int64
	UseGroup            string
	TokenID             int
	ChannelID           int
	ModelRouteId        int
	NodeName            string
}

func UpdateQuotaData() {
	for {
		if common.DataExportEnabled {
			common.SysLog(common.LogText("updating dashboard data..."))
			SaveQuotaDataCache()
		}
		time.Sleep(time.Duration(common.DataExportInterval) * time.Minute)
	}
}

var CacheQuotaData = make(map[string]*QuotaData)
var CacheQuotaDataLock = sync.Mutex{}

func logQuotaDataCache(quotaData *QuotaData) {
	key := fmt.Sprintf("%s\x00%d\x00%s\x00%d\x00%d\x00%d\x00%s",
		quotaData.ModelName,
		quotaData.CreatedAt,
		quotaData.UseGroup,
		quotaData.TokenID,
		quotaData.ChannelID,
		quotaData.ModelRouteId,
		quotaData.NodeName,
	)
	count := quotaData.Count
	quota := quotaData.Quota
	tokenUsed := quotaData.TokenUsed
	cachedQuotaData, ok := CacheQuotaData[key]
	if ok {
		cachedQuotaData.Count += count
		cachedQuotaData.Quota += quota
		cachedQuotaData.TokenUsed += tokenUsed
		cachedQuotaData.CacheReadTokens += quotaData.CacheReadTokens
		cachedQuotaData.CacheCreationTokens += quotaData.CacheCreationTokens
		quotaData = cachedQuotaData
	}
	CacheQuotaData[key] = quotaData
}

func LogQuotaData(params QuotaDataLogParams) {
	// 只精确到小时
	createdAt := params.CreatedAt - (params.CreatedAt % 3600)
	quotaData := &QuotaData{
		ModelName:           params.ModelName,
		CreatedAt:           createdAt,
		UseGroup:            params.UseGroup,
		TokenID:             params.TokenID,
		ChannelID:           params.ChannelID,
		ModelRouteId:        params.ModelRouteId,
		NodeName:            params.NodeName,
		Count:               1,
		Quota:               params.Quota,
		TokenUsed:           params.TokenUsed,
		CacheReadTokens:     max(0, params.CacheReadTokens),
		CacheCreationTokens: max(0, params.CacheCreationTokens),
	}

	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	logQuotaDataCache(quotaData)
}

// SaveQuotaDataCache flushes the in-memory deltas by *recomputing* the affected
// hours straight from logs, instead of adding the cached deltas. A restart or a
// missed tick therefore can no longer lose records: the next flush rebuilds the
// whole hour from the source of truth.
func SaveQuotaDataCache() {
	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	if len(CacheQuotaData) == 0 {
		return
	}

	hours := make(map[int64]struct{}, len(CacheQuotaData))
	for _, quotaData := range CacheQuotaData {
		hours[quotaData.CreatedAt] = struct{}{}
	}

	rebuilt := int64(0)
	for hour := range hours {
		count, err := RecomputeQuotaDataRange(hour, hour+3600)
		if err != nil {
			common.SysError("failed to rebuild dashboard hour " + time.Unix(hour, 0).Format("2006-01-02 15:00") + ": " + err.Error())
			continue
		}
		rebuilt += count
	}

	CacheQuotaData = make(map[string]*QuotaData)
	common.SysLog(common.LogText("saved dashboard data, rebuilt %d rows across %d hours", rebuilt, len(hours)))
}

// QuotaKey identifies one dashboard bucket: who, which key, which model,
// which channel, in which hour.
type QuotaKey struct {
	ModelName    string
	CreatedAt    int64
	UseGroup     string
	TokenID      int
	ChannelID    int
	ModelRouteId int
	NodeName     string
}

// RecomputeQuotaDataRange rebuilds every quota_data row that starts inside
// [start, end) from the consume logs. The range is expected to be hour aligned;
// rows in the range are dropped first so the rebuild is idempotent.
func RecomputeQuotaDataRange(start, end int64) (int64, error) {
	if end <= start {
		return 0, nil
	}

	rows, err := LOG_DB.Model(&Log{}).
		Where("type = ?", LogTypeConsume).
		Where("token_id > 0").
		Where("created_at >= ? and created_at < ?", start, end).
		Select("model_name, created_at, `group`, token_id, channel_id, model_route_id, quota, prompt_tokens, completion_tokens, other").
		Rows()
	if err != nil {
		return 0, err
	}
	defer rows.Close()

	buckets := make(map[QuotaKey]*QuotaData)
	for rows.Next() {
		var (
			modelName, useGroup, other       string
			createdAt                        int64
			tokenID, channelID, modelRouteID int
			quota, prompt, completion        int64
		)
		if err := rows.Scan(&modelName, &createdAt, &useGroup,
			&tokenID, &channelID, &modelRouteID, &quota, &prompt, &completion, &other); err != nil {
			return 0, err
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
				// 模型路由请求的日志 model_name 是对外虚拟名；看板统计改用实际计费/上游模型。
				if decoded.AdminInfo.BillingModel != "" {
					modelName = decoded.AdminInfo.BillingModel
				}
			}
		}

		key := QuotaKey{
			ModelName:    modelName,
			CreatedAt:    createdAt - createdAt%3600,
			UseGroup:     useGroup,
			TokenID:      tokenID,
			ChannelID:    channelID,
			ModelRouteId: modelRouteID,
		}
		bucket, ok := buckets[key]
		if !ok {
			bucket = &QuotaData{
				ModelName:    key.ModelName,
				CreatedAt:    key.CreatedAt,
				UseGroup:     key.UseGroup,
				TokenID:      key.TokenID,
				ChannelID:    key.ChannelID,
				ModelRouteId: key.ModelRouteId,
				NodeName:     key.NodeName,
			}
			buckets[key] = bucket
		}
		bucket.Count++
		bucket.Quota += int(quota)
		bucket.TokenUsed += int(prompt + completion)
		if cache > 0 {
			bucket.CacheReadTokens += cache
		}
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}

	if err := DB.Table("quota_data").Where("created_at >= ? and created_at < ?", start, end).Delete(&QuotaData{}).Error; err != nil {
		return 0, err
	}

	batch := make([]*QuotaData, 0, 200)
	var inserted int64
	for _, bucket := range buckets {
		batch = append(batch, bucket)
		if len(batch) >= 200 {
			if err := DB.Table("quota_data").Create(batch).Error; err != nil {
				return inserted, err
			}
			inserted += int64(len(batch))
			batch = batch[:0]
		}
	}
	if len(batch) > 0 {
		if err := DB.Table("quota_data").Create(batch).Error; err != nil {
			return inserted, err
		}
		inserted += int64(len(batch))
	}
	return inserted, nil
}

// BackfillQuotaData rebuilds completed hours only: the running hour is still
// being written by the live cache, so rebuilding it here could double count.
func BackfillQuotaData(hours int) (int64, error) {
	if hours <= 0 {
		hours = 6
	}
	now := time.Now().Unix()
	end := now - now%3600 // start of the current hour
	start := end - int64(hours)*3600
	return RecomputeQuotaDataRange(start, end)
}

func tokenIDsByNameContains(keyword string) []int {
	keyword = strings.TrimSpace(keyword)
	if keyword == "" {
		return nil
	}
	escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword)
	var ids []int
	if err := DB.Table("tokens").Where("deleted_at IS NULL").
		Where("name LIKE ? ESCAPE '!'", "%"+escaped+"%").Pluck("id", &ids).Error; err != nil {
		return nil
	}
	return ids
}

// tokenIDsByUsernameContains resolves a username filter to token IDs. The
// dashboard user chart labels rows by the token owner's username, while the
// legacy metric dialog matched key names; accept both so linked filtering by
// username works for owner names as well as legacy key names.
func tokenIDsByUsernameContains(keyword string) []int {
	keyword = strings.TrimSpace(keyword)
	if keyword == "" {
		return nil
	}
	escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword)
	pattern := "%" + escaped + "%"
	userIDs := DB.Table("users").Select("id").Where("username LIKE ? ESCAPE '!'", pattern)
	var ids []int
	if err := DB.Unscoped().Table("tokens").
		Where("name LIKE ? ESCAPE '!' OR user_id IN (?)", pattern, userIDs).
		Pluck("id", &ids).Error; err != nil {
		return nil
	}
	return ids
}

// GetQuotaDataByUsername is kept for the legacy /api/data endpoint. In the
// key-as-user model its username argument matches key names, and rows are
// grouped per key instead of per administrator account.
func GetQuotaDataByUsername(username string, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	ids := tokenIDsByUsernameContains(username)
	if len(ids) == 0 {
		return quotaDatas, nil
	}
	err = DB.Table("quota_data").
		Select("token_id, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("token_id IN ? and created_at >= ? and created_at <= ?", ids, startTime, endTime).
		Group("token_id, model_name, created_at").
		Find(&quotaDatas).Error
	if err == nil {
		attachTokenNames(quotaDatas)
	}
	return quotaDatas, err
}

// GetQuotaDataByUserId returns the key-level rows owned by userId. The single
// login account owns every key, so this is effectively the platform view; it
// is grouped by token_id instead of user_id to keep naming per key.
func GetQuotaDataByUserId(userId int, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	sub := DB.Table("tokens").Select("id").Where("deleted_at IS NULL")
	if userId > 0 {
		sub = sub.Where("user_id = ?", userId)
	}
	err = DB.Table("quota_data").
		Select("token_id, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("token_id IN (?) and token_id > 0 and created_at >= ? and created_at <= ?", sub, startTime, endTime).
		Group("token_id, model_name, created_at").
		Find(&quotaDatas).Error
	if err == nil {
		attachTokenNames(quotaDatas)
	}
	return quotaDatas, err
}

// GetQuotaDataGroupByToken aggregates usage per user for the dashboard's
// ranking and trend charts: quota rows are stored per key, then merged by the
// key's owner so one user with several keys shows as one row labelled with the
// username. Rows whose key has no owner fall back to the key itself.
func GetQuotaDataGroupByToken(startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var rows []*QuotaData
	err = DB.Table("quota_data").
		Select("token_id, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("created_at >= ? and created_at <= ? and token_id > 0", startTime, endTime).
		Group("token_id, created_at").
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return rows, nil
	}
	attachTokenNames(rows)

	tokenIds := make([]int, 0, len(rows))
	seen := make(map[int]struct{}, len(rows))
	for _, row := range rows {
		if _, ok := seen[row.TokenID]; ok {
			continue
		}
		seen[row.TokenID] = struct{}{}
		tokenIds = append(tokenIds, row.TokenID)
	}
	ownerByToken := make(map[int]int, len(tokenIds))
	var tokenRows []struct {
		Id     int `gorm:"column:id"`
		UserId int `gorm:"column:user_id"`
	}
	if err := DB.Unscoped().Table("tokens").Select("id, user_id").Where("id IN ?", tokenIds).Scan(&tokenRows).Error; err == nil {
		for _, token := range tokenRows {
			ownerByToken[token.Id] = token.UserId
		}
	}
	usernameByID := map[int]string{}
	var users []struct {
		Id       int    `gorm:"column:id"`
		Username string `gorm:"column:username"`
	}
	if err := DB.Table("users").Select("id, username").Scan(&users).Error; err == nil {
		for _, user := range users {
			usernameByID[user.Id] = user.Username
		}
	}

	type mergeKey struct {
		Identity  int
		CreatedAt int64
	}
	buckets := make(map[mergeKey]*QuotaData, len(rows))
	order := make([]mergeKey, 0, len(rows))
	for _, row := range rows {
		identity := row.TokenID
		label := row.TokenName
		if ownerID := ownerByToken[row.TokenID]; ownerID > 0 {
			identity = ownerID
			if name := usernameByID[ownerID]; name != "" {
				label = name
			}
			row.TokenDeleted = false
		}
		key := mergeKey{Identity: identity, CreatedAt: row.CreatedAt}
		bucket := buckets[key]
		if bucket == nil {
			bucket = &QuotaData{
				TokenID:      identity,
				TokenName:    label,
				CreatedAt:    row.CreatedAt,
				TokenDeleted: row.TokenDeleted,
			}
			buckets[key] = bucket
			order = append(order, key)
		}
		bucket.Count += row.Count
		bucket.Quota += row.Quota
		bucket.TokenUsed += row.TokenUsed
		bucket.CacheReadTokens += row.CacheReadTokens
		bucket.CacheCreationTokens += row.CacheCreationTokens
	}
	out := make([]*QuotaData, 0, len(order))
	for _, key := range order {
		out = append(out, buckets[key])
	}
	return out, nil
}

// attachTokenNames fills each row's key name from the token table, so the
// dashboard can label a row by key without a per-row join.
func attachTokenNames(rows []*QuotaData) {
	if len(rows) == 0 {
		return
	}
	ids := make([]int, 0, len(rows))
	seen := make(map[int]struct{}, len(rows))
	for _, row := range rows {
		if row.TokenID <= 0 {
			continue
		}
		if _, ok := seen[row.TokenID]; ok {
			continue
		}
		seen[row.TokenID] = struct{}{}
		ids = append(ids, row.TokenID)
	}
	if len(ids) == 0 {
		return
	}
	var tokens []struct {
		Id        int     `gorm:"column:id"`
		Name      string  `gorm:"column:name"`
		DeletedAt *string `gorm:"column:deleted_at"`
	}
	if err := DB.Table("tokens").Select("id, name, deleted_at").Where("id IN ?", ids).Scan(&tokens).Error; err != nil {
		return
	}
	type tokenMeta struct {
		name    string
		deleted bool
	}
	metaById := make(map[int]tokenMeta, len(tokens))
	for _, token := range tokens {
		metaById[token.Id] = tokenMeta{name: token.Name, deleted: token.DeletedAt != nil}
	}
	for _, row := range rows {
		if meta, ok := metaById[row.TokenID]; ok {
			row.TokenName = meta.name
			row.TokenDeleted = meta.deleted
		}
	}
}

func GetAllQuotaDates(startTime int64, endTime int64, username string) (quotaData []*QuotaData, err error) {
	if username != "" {
		return GetQuotaDataByUsername(username, startTime, endTime)
	}
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	// only select model_name, sum(count) as count, sum(quota) as quota, model_name, created_at from quota_data group by model_name, created_at;
	//err = DB.Table("quota_data").Where("created_at >= ? and created_at <= ?", startTime, endTime).Find(&quotaDatas).Error
	err = DB.Table("quota_data").Select("model_name, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens, created_at").Where("created_at >= ? and created_at <= ?", startTime, endTime).Group("model_name, created_at").Order("created_at asc, model_name asc").Find(&quotaDatas).Error
	return quotaDatas, err
}

// UserModelUsage is one 用户 × 模型 × 天 bucket: what a key spent on a model
// on a given day, so the dashboard can draw a per-user chart. User carries the
// token's *current* name, resolved from the token table.
type UserModelUsage struct {
	TokenID  int    `json:"token_id"`
	User     string `json:"user"`
	Model    string `json:"model"`
	Day      string `json:"day"`
	Tokens   int64  `json:"tokens"`
	Requests int64  `json:"requests"`
	Quota    int64  `json:"quota"`
}

// GetConsumeByUserModel folds consume logs into key × model buckets for the
// dashboard's per-key chart. Model names use the billing model recorded in the
// log's admin_info (so routes show the real upstream model) and names are
// resolved from the token table.
func GetConsumeByUserModel(startTime, endTime int64, hourly bool, ownerId int, modelFilter string) ([]UserModelUsage, error) {
	query := LOG_DB.Model(&Log{}).Where("type = ? AND token_id > 0", LogTypeConsume)
	liveTokens := LOG_DB.Table("tokens").Select("id").Where("deleted_at IS NULL")
	if ownerId > 0 {
		liveTokens = liveTokens.Where("user_id = ?", ownerId)
	}
	query = query.Where("token_id IN (?)", liveTokens)
	if startTime > 0 {
		query = query.Where("created_at >= ?", startTime)
	}
	if endTime > 0 {
		query = query.Where("created_at <= ?", endTime)
	}
	type rawLogRow struct {
		TokenID          int    `gorm:"column:token_id"`
		ModelName        string `gorm:"column:model_name"`
		Other            string `gorm:"column:other"`
		CreatedAt        int64  `gorm:"column:created_at"`
		PromptTokens     int64  `gorm:"column:prompt_tokens"`
		CompletionTokens int64  `gorm:"column:completion_tokens"`
		Quota            int64  `gorm:"column:quota"`
	}
	var rawRows []rawLogRow
	if err := query.Select("token_id, COALESCE(model_name, '') AS model_name, COALESCE(other, '') AS other, created_at, COALESCE(prompt_tokens, 0) AS prompt_tokens, COALESCE(completion_tokens, 0) AS completion_tokens, COALESCE(quota, 0) AS quota").Scan(&rawRows).Error; err != nil {
		return nil, err
	}
	// 用户维度：先把 token 归到其所属用户，按 user_id 聚合（唯一 user 多把 key 会合并）。
	tokenIDs := make([]int, 0, len(rawRows))
	seenToken := make(map[int]struct{}, len(rawRows))
	for _, row := range rawRows {
		if _, ok := seenToken[row.TokenID]; ok {
			continue
		}
		seenToken[row.TokenID] = struct{}{}
		tokenIDs = append(tokenIDs, row.TokenID)
	}
	ownerByToken := make(map[int]int, len(tokenIDs))
	tokenNameByID := make(map[int]string, len(tokenIDs))
	if len(tokenIDs) > 0 {
		var tokens []struct {
			Id     int    `gorm:"column:id"`
			Name   string `gorm:"column:name"`
			UserId int    `gorm:"column:user_id"`
		}
		if err := DB.Unscoped().Table("tokens").Select("id, name, user_id").Where("id IN ?", tokenIDs).Scan(&tokens).Error; err == nil {
			for _, token := range tokens {
				ownerByToken[token.Id] = token.UserId
				tokenNameByID[token.Id] = token.Name
			}
		}
	}
	usernameByID := map[int]string{}
	var users []struct {
		Id       int    `gorm:"column:id"`
		Username string `gorm:"column:username"`
	}
	if err := DB.Table("users").Select("id, username").Scan(&users).Error; err == nil {
		for _, user := range users {
			usernameByID[user.Id] = user.Username
		}
	}
	type usageKey struct {
		Identity int
		Model    string
		Day      string
	}
	buckets := make(map[usageKey]*UserModelUsage, 32)
	for _, row := range rawRows {
		modelName := row.ModelName
		if row.Other != "" {
			var decoded struct {
				AdminInfo struct {
					BillingModel string `json:"billing_model"`
				} `json:"admin_info"`
			}
			if err := json.Unmarshal([]byte(row.Other), &decoded); err == nil && decoded.AdminInfo.BillingModel != "" {
				modelName = decoded.AdminInfo.BillingModel
			}
		}
		if modelName == "" {
			modelName = "unknown"
		}
		if modelFilter != "" && modelName != modelFilter {
			continue
		}
		t := time.Unix(row.CreatedAt, 0).In(time.Local)
		day := t.Format("01-02")
		if hourly {
			day = t.Format("01-02 15:00")
		}
		identity := row.TokenID
		if ownerID := ownerByToken[row.TokenID]; ownerID > 0 {
			identity = ownerID
		}
		key := usageKey{Identity: identity, Model: modelName, Day: day}
		bucket := buckets[key]
		if bucket == nil {
			bucket = &UserModelUsage{TokenID: identity, Model: modelName, Day: day}
			buckets[key] = bucket
		}
		bucket.Tokens += row.PromptTokens + row.CompletionTokens
		bucket.Requests++
		bucket.Quota += row.Quota
	}
	rows := make([]UserModelUsage, 0, len(buckets))
	for _, bucket := range buckets {
		rows = append(rows, *bucket)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Day != rows[j].Day {
			return rows[i].Day < rows[j].Day
		}
		if rows[i].TokenID != rows[j].TokenID {
			return rows[i].TokenID < rows[j].TokenID
		}
		return rows[i].Model < rows[j].Model
	})
	for i := range rows {
		if name := usernameByID[rows[i].TokenID]; name != "" {
			rows[i].User = name
			continue
		}
		if name := tokenNameByID[rows[i].TokenID]; name != "" {
			rows[i].User = name
			continue
		}
		rows[i].User = "已删除"
	}
	return rows, nil
}

// ContextBucket is one 输入上下文长度区间 bucket: how many calls fell into it.
type ContextBucket struct {
	Label  string `json:"label"`
	Min    int64  `json:"min"`
	Max    int64  `json:"max"`
	Count  int64  `json:"count"`
	Tokens int64  `json:"tokens"`
}

// contextBucketBounds splits prompt tokens the way real traffic clusters:
// a long tail of tiny calls, then the 32K–256K bulk of long-context work.
var contextBucketBounds = [][2]int64{
	{0, 8_000},
	{8_000, 32_000},
	{32_000, 64_000},
	{64_000, 128_000},
	{128_000, 256_000},
	{256_000, 512_000},
	{512_000, 740_000},
	{740_000, 1_000_000},
}

func contextBucketLabel(min, max int64) string {
	short := func(v int64) string {
		if v >= 1_000_000 {
			return fmt.Sprintf("%dM", v/1_000_000)
		}
		return fmt.Sprintf("%dK", v/1_000)
	}
	if max < 0 {
		return short(min) + "+"
	}
	if min == 0 {
		return "<" + short(max)
	}
	return short(min) + "-" + short(max)
}

// resolveLogBillingModelName returns the actual billing model for a consume
// log. Route/alias requests record the public route name in model_name and put
// the real billing model under other.admin_info.billing_model; dashboards group
// by the billing model, so filtered queries must apply the same normalization.
func resolveLogBillingModelName(modelName, other string) string {
	if other != "" {
		var decoded struct {
			AdminInfo struct {
				BillingModel string `json:"billing_model"`
			} `json:"admin_info"`
		}
		if err := json.Unmarshal([]byte(other), &decoded); err == nil && decoded.AdminInfo.BillingModel != "" {
			return decoded.AdminInfo.BillingModel
		}
	}
	return modelName
}

// GetContextDistribution counts calls per input-context bucket so the dashboard
// can show where the traffic actually sits.
func GetContextDistribution(startTime, endTime int64, modelFilter string) ([]ContextBucket, error) {
	return GetContextDistributionWithUsername(startTime, endTime, modelFilter, "")
}

func GetContextDistributionWithUsername(startTime, endTime int64, modelFilter, username string) ([]ContextBucket, error) {
	buckets := make([]ContextBucket, 0, len(contextBucketBounds))
	base := LOG_DB.Model(&Log{}).Where("type = ?", LogTypeConsume).Where("token_id > 0 AND token_id IN (SELECT id FROM tokens WHERE deleted_at IS NULL)")
	if username := strings.TrimSpace(username); username != "" {
		ids := tokenIDsByUsernameContains(username)
		if len(ids) == 0 {
			for _, bound := range contextBucketBounds {
				buckets = append(buckets, ContextBucket{Label: contextBucketLabel(bound[0], bound[1]), Min: bound[0], Max: bound[1]})
			}
			return buckets, nil
		}
		base = base.Where("token_id IN ?", ids)
	}
	if startTime > 0 {
		base = base.Where("created_at >= ?", startTime)
	}
	if endTime > 0 {
		base = base.Where("created_at <= ?", endTime)
	}
	if modelFilter != "" {
		// Logs of routed/aliased requests carry the public route name in
		// model_name; the dashboard model dimension uses billing_model from
		// other.admin_info. Filter in Go after resolving the billing model so
		// routed traffic matches the selected model.
		var rows []struct {
			ModelName    string
			Other        string
			PromptTokens int64
		}
		if err := base.Select("COALESCE(model_name, '') AS model_name, COALESCE(other, '') AS other, COALESCE(prompt_tokens, 0) AS prompt_tokens").Scan(&rows).Error; err != nil {
			return nil, err
		}
		counts := make([]int64, len(contextBucketBounds))
		tokens := make([]int64, len(contextBucketBounds))
		for _, row := range rows {
			if resolveLogBillingModelName(row.ModelName, row.Other) != modelFilter {
				continue
			}
			for i, bound := range contextBucketBounds {
				if row.PromptTokens >= bound[0] && (bound[1] < 0 || row.PromptTokens < bound[1]) {
					counts[i]++
					tokens[i] += row.PromptTokens
					break
				}
			}
		}
		for i, bound := range contextBucketBounds {
			buckets = append(buckets, ContextBucket{
				Label:  contextBucketLabel(bound[0], bound[1]),
				Min:    bound[0],
				Max:    bound[1],
				Count:  counts[i],
				Tokens: tokens[i],
			})
		}
		return buckets, nil
	}
	for _, bound := range contextBucketBounds {
		var row struct {
			Count  int64
			Tokens int64
		}
		q := base.Session(&gorm.Session{})
		q = q.Where("COALESCE(prompt_tokens, 0) >= ?", bound[0])
		if bound[1] >= 0 {
			q = q.Where("COALESCE(prompt_tokens, 0) < ?", bound[1])
		}
		if err := q.Select("COUNT(*) AS count, SUM(COALESCE(prompt_tokens, 0)) AS tokens").Scan(&row).Error; err != nil {
			return nil, err
		}
		buckets = append(buckets, ContextBucket{
			Label:  contextBucketLabel(bound[0], bound[1]),
			Min:    bound[0],
			Max:    bound[1],
			Count:  row.Count,
			Tokens: row.Tokens,
		})
	}
	return buckets, nil
}
