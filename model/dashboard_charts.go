package model

import (
	"encoding/json"
	"sort"
	"time"
)

type LatencyTrendPoint struct {
	BucketTs     int64   `json:"bucket_ts"`
	ModelName    string  `json:"model_name"`
	AvgLatencyMs float64 `json:"avg_latency_ms"`
	AvgTtftMs    float64 `json:"avg_ttft_ms"`
	AvgTps       float64 `json:"avg_tps"`
	RequestCount int64   `json:"request_count"`
}

// GetLatencyTrend returns hourly performance averages per model from perf_metrics.
func GetLatencyTrend(startTime, endTime int64, modelFilter string) ([]LatencyTrendPoint, error) {
	now := time.Now().Unix()
	if endTime <= 0 {
		endTime = now
	}
	if startTime <= 0 {
		startTime = endTime - 24*3600
	}
	startTime = startTime - startTime%3600
	var rows []struct {
		ModelName    string
		BucketTs     int64
		RequestCount int64
		TotalLatency int64
		TtftSumMs    int64
		TtftCount    int64
		OutputTokens int64
		GenerationMs int64
	}
	query := DB.Table("perf_metrics").
		Select("model_name, bucket_ts - (bucket_ts % 3600) AS bucket_ts, SUM(request_count) AS request_count, SUM(total_latency_ms) AS total_latency, SUM(ttft_sum_ms) AS ttft_sum_ms, SUM(ttft_count) AS ttft_count, SUM(output_tokens) AS output_tokens, SUM(generation_ms) AS generation_ms").
		Where("bucket_ts >= ? AND bucket_ts <= ? AND request_count > 0", startTime, endTime)
	if modelFilter != "" {
		query = query.Where("model_name = ?", modelFilter)
	}
	err := query.
		Group("model_name, bucket_ts - (bucket_ts % 3600)").
		Order("bucket_ts ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make([]LatencyTrendPoint, 0, len(rows))
	for _, row := range rows {
		if row.RequestCount <= 0 {
			continue
		}
		point := LatencyTrendPoint{
			BucketTs:     row.BucketTs,
			ModelName:    row.ModelName,
			RequestCount: row.RequestCount,
		}
		point.AvgLatencyMs = float64(row.TotalLatency) / float64(row.RequestCount)
		if row.TtftCount > 0 {
			point.AvgTtftMs = float64(row.TtftSumMs) / float64(row.TtftCount)
		}
		if row.GenerationMs > 0 {
			point.AvgTps = float64(row.OutputTokens) / (float64(row.GenerationMs) / 1000)
		}
		out = append(out, point)
	}
	return out, nil
}

type TokenCompositionPoint struct {
	BucketTs      int64 `json:"bucket_ts"`
	InputTokens   int64 `json:"input_tokens"`
	CacheTokens   int64 `json:"cache_tokens"`
	OutputTokens  int64 `json:"output_tokens"`
	TotalRequests int64 `json:"total_requests"`
}

// GetTokenComposition returns input / cache / output token sums by time bucket.
func GetTokenComposition(startTime, endTime int64) ([]TokenCompositionPoint, error) {
	now := time.Now().Unix()
	if endTime <= 0 {
		endTime = now
	}
	if startTime <= 0 {
		startTime = endTime - 24*3600
	}
	span := endTime - startTime
	bucketSeconds := int64(3600)
	if span > 3*86400 {
		bucketSeconds = 86400
	}
	var rows []struct {
		CreatedAt        int64
		PromptTokens     int64
		CompletionTokens int64
		Other            string
	}
	err := LOG_DB.Model(&Log{}).
		Select("created_at, COALESCE(prompt_tokens, 0) AS prompt_tokens, COALESCE(completion_tokens, 0) AS completion_tokens, COALESCE(other, '') AS other").
		Where("type = ? AND token_id > 0 AND created_at >= ? AND created_at <= ?", LogTypeConsume, startTime, endTime).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	byBucket := make(map[int64]*TokenCompositionPoint)
	for _, row := range rows {
		bucket := row.CreatedAt - row.CreatedAt%bucketSeconds
		point, ok := byBucket[bucket]
		if !ok {
			point = &TokenCompositionPoint{BucketTs: bucket}
			byBucket[bucket] = point
		}
		var cache int64
		if row.Other != "" {
			var decoded struct {
				CacheTokens int64 `json:"cache_tokens"`
				Public      struct {
					CacheTokens int64 `json:"cache_tokens"`
				} `json:"public"`
			}
			if err := json.Unmarshal([]byte(row.Other), &decoded); err == nil {
				cache = decoded.CacheTokens
				if cache == 0 {
					cache = decoded.Public.CacheTokens
				}
			}
		}
		if cache < 0 {
			cache = 0
		}
		if cache > row.PromptTokens {
			cache = row.PromptTokens
		}
		point.InputTokens += row.PromptTokens - cache
		point.CacheTokens += cache
		point.OutputTokens += row.CompletionTokens
		point.TotalRequests++
	}
	out := make([]TokenCompositionPoint, 0, len(byBucket))
	for _, point := range byBucket {
		out = append(out, *point)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].BucketTs < out[j].BucketTs })
	return out, nil
}
