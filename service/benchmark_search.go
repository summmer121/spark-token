package service

import (
	"context"
	"math"
	"sort"
	"time"
)

const benchmarkMinSuccessRate = 0.95

// BenchmarkSLO holds optional latency objectives. Zero means that objective
// is not enforced.
type BenchmarkSLO struct {
	TtftAvgMs float64
	TtftP95Ms float64
	TpotAvgMs float64
	TpotP95Ms float64
}

func (s BenchmarkSLO) Enabled() bool {
	return s.TtftAvgMs > 0 || s.TtftP95Ms > 0 || s.TpotAvgMs > 0 || s.TpotP95Ms > 0
}

// BenchmarkRunConfig is the resolved auto-tune input of one benchmark run.
type BenchmarkRunConfig struct {
	ChannelId       int
	ModelName       string
	PromptTokens    int
	OutputTokens    int
	LowerBound      int
	UpperBound      int
	MaxPoints       int
	PointSeconds    int
	MinRequests     int
	MaxTotalSeconds int
	SLO             BenchmarkSLO
}

// BenchmarkPointResult is the measured result of one concurrency point.
type BenchmarkPointResult struct {
	Seq              int
	Concurrency      int
	Requests         int
	Successes        int
	Errors           int
	ErrorSample      string
	PassedSLO        bool
	DurationMs       int64
	PromptTokens     int64
	CompletionTokens int64
	CacheTokens      int64
	RequestsPerSec   float64
	OutputTps        float64
	InputTps         float64
	TotalTps         float64
	TtftAvgMs        float64
	TtftP95Ms        float64
	TtftP99Ms        float64
	TpotAvgMs        float64
	TpotP95Ms        float64
	LatencyAvgMs     float64
	LatencyP95Ms     float64
}

func (p BenchmarkPointResult) successRate() float64 {
	if p.Requests == 0 {
		return 0
	}
	return float64(p.Successes) / float64(p.Requests)
}

func (p BenchmarkPointResult) meetsSLO(slo BenchmarkSLO) bool {
	if p.Successes == 0 || p.successRate() < benchmarkMinSuccessRate {
		return false
	}
	if slo.TtftAvgMs > 0 && p.TtftAvgMs > slo.TtftAvgMs {
		return false
	}
	if slo.TtftP95Ms > 0 && p.TtftP95Ms > slo.TtftP95Ms {
		return false
	}
	if slo.TpotAvgMs > 0 && p.TpotAvgMs > slo.TpotAvgMs {
		return false
	}
	if slo.TpotP95Ms > 0 && p.TpotP95Ms > slo.TpotP95Ms {
		return false
	}
	return true
}

// BenchmarkAutoTuneResult is the outcome of a concurrency auto-tune search.
type BenchmarkAutoTuneResult struct {
	Points          []BenchmarkPointResult
	BestConcurrency int
	BestOutputTps   float64
	StopReason      string
	TotalSeconds    float64
}

func nextBenchmarkConcurrency(current int) int {
	if current < 1 {
		return 1
	}
	return current * 2
}

func benchmarkStopReasonBeforePoint(points int, cfg BenchmarkRunConfig, elapsed time.Duration) string {
	if points >= cfg.MaxPoints {
		return "max_points"
	}
	budget := time.Duration(cfg.MaxTotalSeconds) * time.Second
	if elapsed+time.Duration(cfg.PointSeconds)*time.Second > budget {
		return "budget_exhausted"
	}
	return ""
}

func benchmarkPercentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	if p <= 0 {
		return sorted[0]
	}
	if p >= 100 {
		return sorted[len(sorted)-1]
	}
	rank := int(math.Ceil(p/100*float64(len(sorted)))) - 1
	if rank < 0 {
		rank = 0
	}
	if rank >= len(sorted) {
		rank = len(sorted) - 1
	}
	return sorted[rank]
}

func averageFloat(values []float64) float64 {
	if len(values) == 0 {
		return 0
	}
	sum := 0.0
	for _, v := range values {
		sum += v
	}
	return sum / float64(len(values))
}

// runBenchmarkAutoTune ramps concurrency geometrically, then either locates
// the throughput peak (no SLO) or bisects for the highest concurrency that
// still meets the SLO objectives.
func runBenchmarkAutoTune(ctx context.Context, cfg BenchmarkRunConfig, runPoint func(context.Context, int) BenchmarkPointResult) BenchmarkAutoTuneResult {
	result := BenchmarkAutoTuneResult{}
	start := time.Now()
	addPoint := func(p BenchmarkPointResult) {
		p.Seq = len(result.Points) + 1
		p.PassedSLO = p.meetsSLO(cfg.SLO)
		result.Points = append(result.Points, p)
	}
	finish := func(reason string) {
		result.StopReason = reason
		result.TotalSeconds = time.Since(start).Seconds()
	}

	if cfg.MaxPoints <= 0 || cfg.PointSeconds <= 0 || cfg.LowerBound <= 0 || cfg.UpperBound < cfg.LowerBound {
		finish("invalid_config")
		return result
	}

	if cfg.SLO.Enabled() {
		lastPass := 0
		firstFail := 0
		conc := cfg.LowerBound
		for {
			if ctx.Err() != nil {
				finish("canceled")
				return result
			}
			if reason := benchmarkStopReasonBeforePoint(len(result.Points), cfg, time.Since(start)); reason != "" {
				finish(reason)
				break
			}
			p := runPoint(ctx, conc)
			if ctx.Err() != nil && p.Requests == 0 {
				finish("canceled")
				return result
			}
			addPoint(p)
			if result.Points[len(result.Points)-1].PassedSLO {
				lastPass = conc
				if conc >= cfg.UpperBound {
					finish("upper_bound")
					break
				}
				conc = min(nextBenchmarkConcurrency(conc), cfg.UpperBound)
				continue
			}
			firstFail = conc
			break
		}

		if result.StopReason == "" && lastPass > 0 && firstFail > 0 {
			lo, hi := lastPass, firstFail
			for hi-lo > 1 {
				if ctx.Err() != nil {
					result.StopReason = "canceled"
					break
				}
				if reason := benchmarkStopReasonBeforePoint(len(result.Points), cfg, time.Since(start)); reason != "" {
					result.StopReason = reason
					break
				}
				mid := lo + (hi-lo)/2
				p := runPoint(ctx, mid)
				addPoint(p)
				if result.Points[len(result.Points)-1].PassedSLO {
					lo = mid
				} else {
					hi = mid
				}
			}
			if result.StopReason == "" {
				result.StopReason = "slo_boundary"
			}
			lastPass = lo
		}
		if result.StopReason == "" && lastPass == 0 && firstFail > 0 {
			result.StopReason = "slo_not_met"
		}
		if lastPass > 0 {
			for i := range result.Points {
				if result.Points[i].Concurrency == lastPass {
					result.BestConcurrency = lastPass
					result.BestOutputTps = result.Points[i].OutputTps
					break
				}
			}
		}
		result.TotalSeconds = time.Since(start).Seconds()
		return result
	}

	prevBest := 0.0
	plateau := 0
	conc := cfg.LowerBound
	for {
		if ctx.Err() != nil {
			finish("canceled")
			return result
		}
		if reason := benchmarkStopReasonBeforePoint(len(result.Points), cfg, time.Since(start)); reason != "" {
			finish(reason)
			break
		}
		p := runPoint(ctx, conc)
		if ctx.Err() != nil && p.Requests == 0 {
			finish("canceled")
			return result
		}
		addPoint(p)
		if p.Successes == 0 {
			finish("all_requests_failed")
			break
		}
		if p.OutputTps > prevBest*1.05 {
			plateau = 0
		} else {
			plateau++
		}
		if p.OutputTps > prevBest {
			prevBest = p.OutputTps
		}
		if plateau >= 2 {
			finish("plateau")
			break
		}
		if conc >= cfg.UpperBound {
			finish("upper_bound")
			break
		}
		conc = min(nextBenchmarkConcurrency(conc), cfg.UpperBound)
	}

	bestIndex := -1
	for i := range result.Points {
		if bestIndex == -1 || result.Points[i].OutputTps > result.Points[bestIndex].OutputTps {
			bestIndex = i
		}
	}
	if bestIndex >= 0 {
		result.BestConcurrency = result.Points[bestIndex].Concurrency
		result.BestOutputTps = result.Points[bestIndex].OutputTps
	}
	result.TotalSeconds = time.Since(start).Seconds()
	return result
}

// buildBenchmarkPointResult assembles measured request samples into one
// point result. samples must only contain completed requests.
type benchmarkSample struct {
	success          bool
	ttftMs           float64
	tpotMs           float64
	latencyMs        float64
	promptTokens     int
	completionTokens int
	cachedTokens     int
	errMsg           string
}

func buildBenchmarkPointResult(conc int, samples []benchmarkSample, duration time.Duration, slo BenchmarkSLO) BenchmarkPointResult {
	result := BenchmarkPointResult{Concurrency: conc, Requests: len(samples)}
	ttft := make([]float64, 0, len(samples))
	tpot := make([]float64, 0, len(samples))
	latency := make([]float64, 0, len(samples))
	for _, s := range samples {
		if !s.success {
			result.Errors++
			if result.ErrorSample == "" && s.errMsg != "" {
				result.ErrorSample = s.errMsg
			}
			continue
		}
		result.Successes++
		result.PromptTokens += int64(s.promptTokens)
		result.CompletionTokens += int64(s.completionTokens)
		result.CacheTokens += int64(s.cachedTokens)
		ttft = append(ttft, s.ttftMs)
		latency = append(latency, s.latencyMs)
		if s.tpotMs > 0 {
			tpot = append(tpot, s.tpotMs)
		}
	}
	result.DurationMs = duration.Milliseconds()
	seconds := duration.Seconds()
	if seconds > 0 {
		result.RequestsPerSec = float64(result.Successes) / seconds
		result.OutputTps = float64(result.CompletionTokens) / seconds
		result.InputTps = float64(result.PromptTokens) / seconds
		result.TotalTps = float64(result.PromptTokens+result.CompletionTokens) / seconds
	}
	sort.Float64s(ttft)
	sort.Float64s(tpot)
	sort.Float64s(latency)
	result.TtftAvgMs = averageFloat(ttft)
	result.TtftP95Ms = benchmarkPercentile(ttft, 95)
	result.TtftP99Ms = benchmarkPercentile(ttft, 99)
	result.TpotAvgMs = averageFloat(tpot)
	result.TpotP95Ms = benchmarkPercentile(tpot, 95)
	result.LatencyAvgMs = averageFloat(latency)
	result.LatencyP95Ms = benchmarkPercentile(latency, 95)
	result.PassedSLO = result.meetsSLO(slo)
	return result
}
