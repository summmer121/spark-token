package model

import (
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
	Today  UserUsageBucket  `json:"today"`
	Week   UserUsageBucket  `json:"week"`
	Month  UserUsageBucket  `json:"month"`
	Models []UserUsageModelRow `json:"models"`
}

func queryUserUsageBucket(userId int, start, end int64) UserUsageBucket {
	bucket := UserUsageBucket{}
	ids := UserTokenIDs(userId)
	if len(ids) == 0 {
		return bucket
	}
	query := LOG_DB.Model(&Log{}).
		Where("logs.type = ?", LogTypeConsume).
		Where("logs.token_id IN ?", ids)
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

	ids := UserTokenIDs(userId)
	if len(ids) > 0 {
		var rows []UserUsageModelRow
		LOG_DB.Model(&Log{}).
			Where("logs.type = ?", LogTypeConsume).
			Where("logs.token_id IN ?", ids).
			Where("logs.created_at >= ?", monthStart).
			Select("model_name, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens, COUNT(*) AS requests").
			Group("model_name").
			Order("tokens desc").
			Limit(20).
			Scan(&rows)
		if rows != nil {
			summary.Models = rows
		}
	}
	return summary, nil
}
