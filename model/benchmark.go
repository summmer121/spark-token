package model

import (
	"errors"
	"strings"

	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
)

const (
	BenchmarkStatusRunning   = "running"
	BenchmarkStatusSucceeded = "succeeded"
	BenchmarkStatusFailed    = "failed"
	BenchmarkStatusCanceled  = "canceled"

	BenchmarkTokenName = "性能测试"
)

// Benchmark stores one auto-tune benchmark configuration together with its
// latest run state and recommended result.
type Benchmark struct {
	Id              int     `json:"id" gorm:"primaryKey"`
	Name            string  `json:"name" gorm:"size:128"`
	Description     string  `json:"description" gorm:"type:text"`
	ChannelId       int     `json:"channel_id" gorm:"index"`
	ChannelName     string  `json:"channel_name" gorm:"size:128"`
	ModelName       string  `json:"model_name" gorm:"size:128"`
	PromptTokens    int     `json:"prompt_tokens"`
	OutputTokens    int     `json:"output_tokens"`
	SLOTtftAvgMs    float64 `json:"slo_ttft_avg_ms"`
	SLOTtftP95Ms    float64 `json:"slo_ttft_p95_ms"`
	SLOTpotAvgMs    float64 `json:"slo_tpot_avg_ms"`
	SLOTpotP95Ms    float64 `json:"slo_tpot_p95_ms"`
	LowerBound      int     `json:"lower_bound"`
	UpperBound      int     `json:"upper_bound"`
	MaxPoints       int     `json:"max_points"`
	PointSeconds    int     `json:"point_seconds"`
	MinRequests     int     `json:"min_requests"`
	MaxTotalSeconds int     `json:"max_total_seconds"`
	Status          string  `json:"status" gorm:"size:16;index"`
	Error           string  `json:"error" gorm:"type:text"`
	StopReason      string  `json:"stop_reason" gorm:"size:64"`
	BestConcurrency int     `json:"best_concurrency"`
	BestOutputTps   float64 `json:"best_output_tps"`
	Summary         string  `json:"summary" gorm:"type:text"`
	BenchTokenId    int     `json:"-" gorm:"default:0"`
	CreatedBy       int     `json:"created_by"`
	CreatedAt       int64   `json:"created_at" gorm:"bigint"`
	StartedAt       int64   `json:"started_at" gorm:"bigint"`
	FinishedAt      int64   `json:"finished_at" gorm:"bigint"`
}

func (Benchmark) TableName() string {
	return "benchmarks"
}

// BenchmarkPoint stores one measured concurrency point of a benchmark run.
type BenchmarkPoint struct {
	Id               int     `json:"id" gorm:"primaryKey"`
	BenchmarkId      int     `json:"benchmark_id" gorm:"index"`
	Seq              int     `json:"seq"`
	Concurrency      int     `json:"concurrency"`
	Requests         int     `json:"requests"`
	Successes        int     `json:"successes"`
	Errors           int     `json:"errors"`
	ErrorSample      string  `json:"error_sample" gorm:"size:512"`
	PassedSLO        bool    `json:"passed_slo"`
	DurationMs       int64   `json:"duration_ms"`
	PromptTokens     int64   `json:"prompt_tokens"`
	CompletionTokens int64   `json:"completion_tokens"`
	CacheTokens      int64   `json:"cache_tokens"`
	RequestsPerSec   float64 `json:"requests_per_second"`
	OutputTps        float64 `json:"output_tps"`
	InputTps         float64 `json:"input_tps"`
	TotalTps         float64 `json:"total_tps"`
	TtftAvgMs        float64 `json:"ttft_avg_ms"`
	TtftP95Ms        float64 `json:"ttft_p95_ms"`
	TtftP99Ms        float64 `json:"ttft_p99_ms"`
	TpotAvgMs        float64 `json:"tpot_avg_ms"`
	TpotP95Ms        float64 `json:"tpot_p95_ms"`
	LatencyAvgMs     float64 `json:"latency_avg_ms"`
	LatencyP95Ms     float64 `json:"latency_p95_ms"`
	CreatedAt        int64   `json:"created_at" gorm:"bigint"`
}

func (BenchmarkPoint) TableName() string {
	return "benchmark_points"
}

func CreateBenchmark(b *Benchmark) error {
	if b == nil {
		return errors.New("benchmark is nil")
	}
	if b.CreatedAt == 0 {
		b.CreatedAt = common.GetTimestamp()
	}
	return DB.Create(b).Error
}

func UpdateBenchmark(id int, updates map[string]any) error {
	if id <= 0 || len(updates) == 0 {
		return errors.New("invalid benchmark update")
	}
	return DB.Model(&Benchmark{}).Where("id = ?", id).Updates(updates).Error
}

func GetBenchmarkById(id int) (*Benchmark, error) {
	benchmark := &Benchmark{}
	err := DB.First(benchmark, "id = ?", id).Error
	if err != nil {
		return nil, err
	}
	return benchmark, nil
}

func ListBenchmarks(limit int) ([]*Benchmark, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	benchmarks := make([]*Benchmark, 0)
	err := DB.Order("id DESC").Limit(limit).Find(&benchmarks).Error
	return benchmarks, err
}

func HasRunningBenchmark() (bool, error) {
	var count int64
	err := DB.Model(&Benchmark{}).Where("status = ?", BenchmarkStatusRunning).Count(&count).Error
	return count > 0, err
}

func DeleteBenchmark(id int) error {
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("benchmark_id = ?", id).Delete(&BenchmarkPoint{}).Error; err != nil {
			return err
		}
		return tx.Delete(&Benchmark{}, "id = ?", id).Error
	})
	return err
}

// RetryBenchmark clears the previous run results and resets a finished task
// so it can be executed again with the same configuration.
func RetryBenchmark(id int) (*Benchmark, error) {
	if id <= 0 {
		return nil, errors.New("invalid benchmark id")
	}
	var result Benchmark
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&result, "id = ?", id).Error; err != nil {
			return err
		}
		if result.Status == BenchmarkStatusRunning {
			return errors.New("压测任务正在运行")
		}
		if err := tx.Where("benchmark_id = ?", id).Delete(&BenchmarkPoint{}).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		if err := tx.Model(&Benchmark{}).Where("id = ?", id).Updates(map[string]any{
			"status":           BenchmarkStatusRunning,
			"error":            "",
			"stop_reason":      "",
			"best_concurrency": 0,
			"best_output_tps":  0,
			"summary":          "",
			"started_at":       now,
			"finished_at":      0,
		}).Error; err != nil {
			return err
		}
		return tx.First(&result, "id = ?", id).Error
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

func CreateBenchmarkPoint(p *BenchmarkPoint) error {
	if p == nil {
		return errors.New("benchmark point is nil")
	}
	if p.CreatedAt == 0 {
		p.CreatedAt = common.GetTimestamp()
	}
	return DB.Create(p).Error
}

func ListBenchmarkPoints(benchmarkId int) ([]*BenchmarkPoint, error) {
	points := make([]*BenchmarkPoint, 0)
	err := DB.Where("benchmark_id = ?", benchmarkId).Order("id ASC").Find(&points).Error
	return points, err
}

// FailInterruptedBenchmarks closes runs left in the running state by a
// previous process so the UI never shows a task that will not progress.
func FailInterruptedBenchmarks() error {
	now := common.GetTimestamp()
	return DB.Model(&Benchmark{}).
		Where("status = ?", BenchmarkStatusRunning).
		Updates(map[string]any{
			"status":      BenchmarkStatusFailed,
			"error":       "服务重启，压测任务已中断",
			"stop_reason": "interrupted",
			"finished_at": now,
		}).Error
}

func findBenchmarkToken() (*Token, error) {
	var token Token
	err := DB.Where("name = ? AND deleted_at IS NULL", BenchmarkTokenName).Order("id ASC").First(&token).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &token, nil
}

// EnsureBenchmarkToken returns the dedicated key that owns benchmark logs and
// billing. It is created under the root user on first use.
func EnsureBenchmarkToken() (*Token, error) {
	token, err := findBenchmarkToken()
	if err != nil || token != nil {
		return token, err
	}
	var root User
	if err := DB.Where("role = ?", common.RoleRootUser).Order("id ASC").First(&root).Error; err != nil {
		return nil, errors.New("找不到管理员账号，无法创建性能测试记账密钥")
	}
	token, err = NewDefaultToken(&root, BenchmarkTokenName)
	if err != nil {
		return nil, err
	}
	if token.Group == "" {
		token.Group = "default"
	}
	token.Name = strings.TrimSpace(BenchmarkTokenName)
	return token, nil
}
