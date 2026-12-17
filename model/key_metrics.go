package model

import (
	"time"


	"gorm.io/gorm"
)

// TokenMetric is one key's aggregated usage over a window: what it spent, how
// many requests it served, and how healthy those requests were. It is the row
// shape behind the key-dimension dashboard.
type TokenMetric struct {
	TokenId          int     `json:"token_id" gorm:"column:token_id"`
	TokenName        string  `json:"token_name" gorm:"column:token_name"`
	Requests         int64   `json:"requests" gorm:"column:requests"`
	PromptTokens     int64   `json:"prompt_tokens" gorm:"column:prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens" gorm:"column:completion_tokens"`
	TotalTokens      int64   `json:"total_tokens" gorm:"column:total_tokens"`
	Quota            int64   `json:"quota" gorm:"column:quota"`
	AvgUseTimeMs     float64 `json:"avg_use_time_ms" gorm:"column:avg_use_time_ms"`
	ErrorCount       int64   `json:"error_count" gorm:"column:error_count"`
	LastUsedAt       int64   `json:"last_used_at" gorm:"column:last_used_at"`
}

// KeyDimensionOverview is the top-level summary of the key dashboard: the
// window's totals plus the busiest keys.
type KeyDimensionOverview struct {
	StartTs          int64         `json:"start_ts"`
	EndTs            int64         `json:"end_ts"`
	ActiveKeys       int64         `json:"active_keys"`
	TotalRequests    int64         `json:"total_requests"`
	TotalTokens      int64         `json:"total_tokens"`
	TotalQuota       int64         `json:"total_quota"`
	ErrorRequests    int64         `json:"error_requests"`
	AvgUseTimeMs     float64       `json:"avg_use_time_ms"`
	TopKeys          []TokenMetric `json:"top_keys"`
}

// keyMetricSQL aggregates consume logs by key over a window. A key's usage is
// one row however many models or channels it touched.
const keyMetricSQL = `SELECT token_id,
	MAX(token_name) AS token_name,
	COUNT(*) AS requests,
	COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
	COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
	COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS total_tokens,
	COALESCE(SUM(quota), 0) AS quota,
	COALESCE(AVG(use_time), 0) AS avg_use_time_ms,
	0 AS error_count,
	COALESCE(MAX(created_at), 0) AS last_used_at
	FROM logs`

// keyMetricWhere builds the window filter of the key aggregation.
func keyMetricWhere(startTs, endTs int64, tokenId int) (string, []any) {
	where := " WHERE logs.type = ? AND logs.token_id > 0 AND logs.token_id IN (SELECT id FROM tokens WHERE deleted_at IS NULL)"
	args := []any{LogTypeConsume}
	if startTs > 0 {
		where += " AND logs.created_at >= ?"
		args = append(args, startTs)
	}
	if endTs > 0 {
		where += " AND logs.created_at <= ?"
		args = append(args, endTs)
	}
	if tokenId > 0 {
		where += " AND logs.token_id = ?"
		args = append(args, tokenId)
	}
	return where, args
}

// GetKeyDimensionOverview aggregates consume logs by key for a window. Errors
// come from the request detail table, which records failures a consume log
// never sees; a key's error count is therefore joined, not derived here.
func GetKeyDimensionOverview(startTs, endTs int64, limit int) (*KeyDimensionOverview, error) {
	if limit <= 0 || limit > 100 {
		limit = 10
	}
	overview := &KeyDimensionOverview{StartTs: startTs, EndTs: endTs, TopKeys: []TokenMetric{}}
	base := func() *gorm.DB {
		query := LOG_DB.Model(&Log{}).Where("logs.type = ? AND logs.token_id > 0 AND logs.token_id IN (SELECT id FROM tokens WHERE deleted_at IS NULL)", LogTypeConsume)
		if startTs > 0 {
			query = query.Where("logs.created_at >= ?", startTs)
		}
		if endTs > 0 {
			query = query.Where("logs.created_at <= ?", endTs)
		}
		return query
	}
	if err := base().Select("COUNT(DISTINCT token_id)").Scan(&overview.ActiveKeys).Error; err != nil {
		return nil, err
	}
	if err := base().Select("COUNT(*)").Scan(&overview.TotalRequests).Error; err != nil {
		return nil, err
	}
	if err := base().Select("COALESCE(SUM(prompt_tokens + completion_tokens), 0)").Scan(&overview.TotalTokens).Error; err != nil {
		return nil, err
	}
	if err := base().Select("COALESCE(SUM(quota), 0)").Scan(&overview.TotalQuota).Error; err != nil {
		return nil, err
	}
	if err := base().Select("COALESCE(AVG(use_time), 0)").Scan(&overview.AvgUseTimeMs).Error; err != nil {
		return nil, err
	}
	var top []TokenMetric
	where, args := keyMetricWhere(startTs, endTs, 0)
	if err := LOG_DB.Raw(keyMetricSQL+where+" GROUP BY token_id ORDER BY quota DESC LIMIT ?", append(args, limit)...).Scan(&top).Error; err != nil {
		return nil, err
	}
	if top == nil {
		top = []TokenMetric{}
	}
	top, err := attachKeyErrorCounts(top, startTs, endTs)
	if err != nil {
		return nil, err
	}
	overview.TopKeys = top
	for _, metric := range top {
		overview.ErrorRequests += metric.ErrorCount
	}
	return overview, nil
}

// GetTokenMetrics aggregates the consume logs of one window per key, optionally
// narrowed to a single key. Rows come back busiest first.
func GetTokenMetrics(startTs, endTs int64, tokenId int, limit int) ([]TokenMetric, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows := []TokenMetric{}
	where, args := keyMetricWhere(startTs, endTs, tokenId)
	if err := LOG_DB.Raw(keyMetricSQL+where+" GROUP BY token_id ORDER BY quota DESC LIMIT ?", append(args, limit)...).Scan(&rows).Error; err != nil {
		return nil, err
	}
	return attachKeyErrorCounts(rows, startTs, endTs)
}

// attachKeyErrorCounts fills each row's ErrorCount and LastUsedAt from the
// request detail table, which is where failed requests are recorded. Keys that
// only ever failed have no consume log row, so they are appended here too; the
// extended slice is returned because appending may reallocate.
func attachKeyErrorCounts(rows []TokenMetric, startTs, endTs int64) ([]TokenMetric, error) {
	seen := make(map[int]struct{}, len(rows))
	for _, row := range rows {
		seen[row.TokenId] = struct{}{}
	}
	type errorRow struct {
		TokenId  int   `gorm:"column:token_id"`
		Requests int64 `gorm:"column:requests"`
		Errors   int64 `gorm:"column:errors"`
		LastAt   int64 `gorm:"column:last_at"`
	}
	var errorRows []errorRow
	var err error
	{
		sql := `SELECT token_id, COUNT(*) AS requests,
			SUM(CASE WHEN error <> '' OR status_code >= 400 THEN 1 ELSE 0 END) AS errors,
			COALESCE(MAX(created_at), 0) AS last_at
			FROM log_requests WHERE token_id > 0 AND token_id IN (SELECT id FROM tokens WHERE deleted_at IS NULL)`
		args := []any{}
		if startTs > 0 {
			sql += " AND created_at >= ?"
			args = append(args, startTs)
		}
		if endTs > 0 {
			sql += " AND created_at <= ?"
			args = append(args, endTs)
		}
		sql += " GROUP BY token_id"
		err = LOG_DB.Raw(sql, args...).Scan(&errorRows).Error
	}
	if err != nil {
		return rows, err
	}
	byToken := make(map[int]errorRow, len(errorRows))
	for _, row := range errorRows {
		byToken[row.TokenId] = row
	}
	for index := range rows {
		if entry, ok := byToken[rows[index].TokenId]; ok {
			rows[index].ErrorCount = entry.Errors
			if entry.LastAt > rows[index].LastUsedAt {
				rows[index].LastUsedAt = entry.LastAt
			}
		}
	}
	// A key whose every request failed never wrote a consume log. Keep it in
	// the dashboard with its request and error counts, and no quota.
	for _, entry := range errorRows {
		if _, ok := seen[entry.TokenId]; ok {
			continue
		}
		rows = append(rows, TokenMetric{
			TokenId:    entry.TokenId,
			TokenName:  lookupTokenName(entry.TokenId),
			Requests:   entry.Requests,
			ErrorCount: entry.Errors,
			LastUsedAt: entry.LastAt,
		})
	}
	// Always prefer the key's current name and fall back to the log snapshot
	// when the token has been removed.
	for index := range rows {
		if current := lookupTokenName(rows[index].TokenId); current != "" {
			rows[index].TokenName = current
		}
	}
	return rows, nil
}

// lookupTokenName resolves a token's display name for a metric row.
func lookupTokenName(tokenId int) string {
	var token Token
	if err := DB.Select("name").First(&token, tokenId).Error; err != nil {
		return ""
	}
	return token.Name
}

// DefaultKeyMetricWindow is the window the key dashboard opens on.
func DefaultKeyMetricWindow() (int64, int64) {
	endTs := time.Now().Unix()
	return endTs - 24*60*60, endTs
}
