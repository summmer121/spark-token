package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

var benchmarkRuns = struct {
	sync.Mutex
	cancels map[int]context.CancelFunc
}{cancels: make(map[int]context.CancelFunc)}

// IsBenchmarkRunning reports whether this process currently executes the
// benchmark. Finished tasks remove their entry.
func IsBenchmarkRunning(id int) bool {
	benchmarkRuns.Lock()
	defer benchmarkRuns.Unlock()
	_, ok := benchmarkRuns.cancels[id]
	return ok
}

// StartBenchmarkRun starts executing the benchmark in a background goroutine.
func StartBenchmarkRun(b *model.Benchmark) {
	if b == nil || b.Id <= 0 {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	benchmarkRuns.Lock()
	if old, ok := benchmarkRuns.cancels[b.Id]; ok {
		old()
	}
	benchmarkRuns.cancels[b.Id] = cancel
	benchmarkRuns.Unlock()

	go func() {
		defer func() {
			if r := recover(); r != nil {
				common.SysError(common.LogText("benchmark #%d panicked: %v", b.Id, r))
				_ = model.UpdateBenchmark(b.Id, map[string]any{
					"status":      model.BenchmarkStatusFailed,
					"error":       fmt.Sprintf("压测执行异常：%v", r),
					"finished_at": common.GetTimestamp(),
				})
			}
			benchmarkRuns.Lock()
			delete(benchmarkRuns.cancels, b.Id)
			benchmarkRuns.Unlock()
			cancel()
		}()
		executeBenchmark(ctx, b)
	}()
}

// CancelBenchmark cancels a running benchmark. It returns false when the
// benchmark is not running in this process.
func CancelBenchmark(id int) bool {
	benchmarkRuns.Lock()
	cancel, ok := benchmarkRuns.cancels[id]
	benchmarkRuns.Unlock()
	if ok {
		cancel()
	}
	return ok
}

type benchmarkRunner struct {
	cfg           BenchmarkRunConfig
	benchmarkId   int
	channel       *model.Channel
	endpoint      string
	apiKey        string
	client        *http.Client
	prompt        string
	requestBody   []byte
	upstreamModel string
	tokenId       int
	tokenUserId   int
	tokenName     string
	group         string
	logSeq        int
}

func executeBenchmark(ctx context.Context, b *model.Benchmark) {
	_ = model.UpdateBenchmark(b.Id, map[string]any{
		"status":      model.BenchmarkStatusRunning,
		"started_at":  common.GetTimestamp(),
		"finished_at": 0,
		"error":       "",
		"stop_reason": "",
	})
	fail := func(message string) {
		common.SysError(common.LogText("benchmark #%d failed: %s", b.Id, message))
		_ = model.UpdateBenchmark(b.Id, map[string]any{
			"status":      model.BenchmarkStatusFailed,
			"error":       message,
			"finished_at": common.GetTimestamp(),
		})
	}

	channel, err := model.GetChannelById(b.ChannelId, true)
	if err != nil || channel == nil {
		fail("渠道不存在或已删除")
		return
	}
	token, err := model.EnsureBenchmarkToken()
	if err != nil || token == nil {
		message := "无法准备记账密钥"
		if err != nil {
			message = message + "：" + err.Error()
		}
		fail(message)
		return
	}
	_ = model.UpdateBenchmark(b.Id, map[string]any{"bench_token_id": token.Id})

	runner, err := newBenchmarkRunner(b, channel, token)
	if err != nil {
		fail(err.Error())
		return
	}

	// One discarded request warms the engine (JIT compile, weight load) so
	// the first measured point does not include startup cost.
	if sample := runner.doRequest(ctx); !sample.success {
		if ctx.Err() != nil {
			_ = model.UpdateBenchmark(b.Id, map[string]any{
				"status":      model.BenchmarkStatusCanceled,
				"stop_reason": "canceled",
				"finished_at": common.GetTimestamp(),
			})
			return
		}
		message := "预热请求失败"
		if sample.errMsg != "" {
			message = message + "：" + sample.errMsg
		}
		fail(message)
		return
	}

	persistPoint := func(ctx context.Context, concurrency int) BenchmarkPointResult {
		result := runner.runPoint(ctx, concurrency)
		point := &model.BenchmarkPoint{
			BenchmarkId:      b.Id,
			Seq:              result.Seq,
			Concurrency:      result.Concurrency,
			Requests:         result.Requests,
			Successes:        result.Successes,
			Errors:           result.Errors,
			ErrorSample:      result.ErrorSample,
			PassedSLO:        result.PassedSLO,
			DurationMs:       result.DurationMs,
			PromptTokens:     result.PromptTokens,
			CompletionTokens: result.CompletionTokens,
			CacheTokens:      result.CacheTokens,
			RequestsPerSec:   result.RequestsPerSec,
			OutputTps:        result.OutputTps,
			InputTps:         result.InputTps,
			TotalTps:         result.TotalTps,
			TtftAvgMs:        result.TtftAvgMs,
			TtftP95Ms:        result.TtftP95Ms,
			TtftP99Ms:        result.TtftP99Ms,
			TpotAvgMs:        result.TpotAvgMs,
			TpotP95Ms:        result.TpotP95Ms,
			LatencyAvgMs:     result.LatencyAvgMs,
			LatencyP95Ms:     result.LatencyP95Ms,
		}
		if err := model.CreateBenchmarkPoint(point); err != nil {
			common.SysError(common.LogText("benchmark #%d save point failed: %s", b.Id, err.Error()))
		}
		return result
	}
	tune := runBenchmarkAutoTune(ctx, runner.cfg, persistPoint)

	summary, _ := common.Marshal(map[string]any{
		"stop_reason":      tune.StopReason,
		"best_concurrency": tune.BestConcurrency,
		"best_output_tps":  tune.BestOutputTps,
		"points":           len(tune.Points),
		"total_seconds":    tune.TotalSeconds,
	})
	updates := map[string]any{
		"summary":          string(summary),
		"stop_reason":      tune.StopReason,
		"best_concurrency": tune.BestConcurrency,
		"best_output_tps":  tune.BestOutputTps,
		"finished_at":      common.GetTimestamp(),
	}
	switch tune.StopReason {
	case "canceled":
		updates["status"] = model.BenchmarkStatusCanceled
	case "all_requests_failed":
		updates["status"] = model.BenchmarkStatusFailed
		updates["error"] = "全部请求失败：" + benchmarkLastErrorSample(tune.Points)
	case "invalid_config":
		updates["status"] = model.BenchmarkStatusFailed
		updates["error"] = "压测参数无效"
	default:
		if ctx.Err() != nil {
			updates["status"] = model.BenchmarkStatusCanceled
			updates["stop_reason"] = "canceled"
		} else {
			updates["status"] = model.BenchmarkStatusSucceeded
		}
	}
	_ = model.UpdateBenchmark(b.Id, updates)
}

func benchmarkLastErrorSample(points []BenchmarkPointResult) string {
	for i := len(points) - 1; i >= 0; i-- {
		if points[i].ErrorSample != "" {
			return points[i].ErrorSample
		}
	}
	return "未知错误"
}

func newBenchmarkRunner(b *model.Benchmark, channel *model.Channel, token *model.Token) (*benchmarkRunner, error) {
	baseURL := strings.TrimRight(strings.TrimSpace(channel.GetBaseURL()), "/")
	if baseURL == "" || (!strings.HasPrefix(baseURL, "http://") && !strings.HasPrefix(baseURL, "https://")) {
		return nil, errors.New("渠道地址无效，无法直连压测")
	}
	endpoint := baseURL + "/v1/chat/completions"
	if strings.HasSuffix(baseURL, "/v1") {
		endpoint = baseURL + "/chat/completions"
	}
	key, _, keyErr := channel.GetNextEnabledKey()
	if keyErr != nil {
		return nil, errors.New("渠道没有可用密钥")
	}
	key = strings.TrimSpace(key)
	settings := channel.GetSetting()
	client, err := GetHttpClientWithProxySettings(settings.Proxy, settings)
	if err != nil {
		return nil, errors.New("渠道代理配置无效")
	}
	upstreamModel := channel.ResolveUpstreamModel(b.ModelName)
	if upstreamModel == "" {
		upstreamModel = b.ModelName
	}
	runner := &benchmarkRunner{
		cfg: BenchmarkRunConfig{
			ChannelId:       b.ChannelId,
			ModelName:       b.ModelName,
			PromptTokens:    b.PromptTokens,
			OutputTokens:    b.OutputTokens,
			LowerBound:      b.LowerBound,
			UpperBound:      b.UpperBound,
			MaxPoints:       b.MaxPoints,
			PointSeconds:    b.PointSeconds,
			MinRequests:     b.MinRequests,
			MaxTotalSeconds: b.MaxTotalSeconds,
			SLO: BenchmarkSLO{
				TtftAvgMs: b.SLOTtftAvgMs,
				TtftP95Ms: b.SLOTtftP95Ms,
				TpotAvgMs: b.SLOTpotAvgMs,
				TpotP95Ms: b.SLOTpotP95Ms,
			},
		},
		channel:       channel,
		benchmarkId:   b.Id,
		endpoint:      endpoint,
		apiKey:        key,
		client:        client,
		upstreamModel: upstreamModel,
		prompt:        buildBenchmarkPrompt(b.ModelName, b.PromptTokens),
		tokenId:       token.Id,
		tokenUserId:   token.UserId,
		tokenName:     token.Name,
		group:         "default",
	}
	if runner.group == "" {
		runner.group = "default"
	}
	body := map[string]any{
		"model": upstreamModel,
		"messages": []map[string]string{
			{"role": "user", "content": runner.prompt},
		},
		"stream":         true,
		"stream_options": map[string]any{"include_usage": true},
		"max_tokens":     b.OutputTokens,
	}
	raw, err := common.Marshal(body)
	if err != nil {
		return nil, err
	}
	runner.requestBody = raw
	return runner, nil
}

func (r *benchmarkRunner) runPoint(ctx context.Context, concurrency int) BenchmarkPointResult {
	start := time.Now()
	stopAt := start.Add(time.Duration(r.cfg.PointSeconds) * time.Second)
	hardDeadline := stopAt.Add(120 * time.Second)
	workCtx, cancel := context.WithDeadline(ctx, hardDeadline)
	defer cancel()

	var mu sync.Mutex
	samples := make([]benchmarkSample, 0, max(r.cfg.MinRequests, 8))
	var successes int64
	var wg sync.WaitGroup
	for range concurrency {
		wg.Go(func() {
			for {
				if workCtx.Err() != nil {
					return
				}
				now := time.Now()
				if now.After(stopAt) {
					mu.Lock()
					enough := successes >= int64(r.cfg.MinRequests)
					mu.Unlock()
					if enough {
						return
					}
				}
				if now.After(hardDeadline) {
					return
				}
				sample := r.doRequest(workCtx)
				mu.Lock()
				samples = append(samples, sample)
				if sample.success {
					successes++
				}
				mu.Unlock()
			}
		})
	}
	wg.Wait()
	duration := time.Since(start)
	result := buildBenchmarkPointResult(concurrency, samples, duration, r.cfg.SLO)
	r.recordPointUsage(samples)
	return result
}
