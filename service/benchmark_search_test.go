package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func syntheticPoint(concurrency int, outputTps, ttftP95 float64) BenchmarkPointResult {
	return BenchmarkPointResult{
		Concurrency:      concurrency,
		Requests:         10,
		Successes:        10,
		DurationMs:       20000,
		CompletionTokens: 1280,
		OutputTps:        outputTps,
		TtftAvgMs:        ttftP95 * 0.6,
		TtftP95Ms:        ttftP95,
		TpotAvgMs:        10,
		TpotP95Ms:        15,
		LatencyAvgMs:     2000,
		LatencyP95Ms:     3000,
	}
}

func TestRunBenchmarkAutoTuneThroughputStopsAtPlateau(t *testing.T) {
	cfg := BenchmarkRunConfig{LowerBound: 1, UpperBound: 128, MaxPoints: 12, PointSeconds: 1, MinRequests: 1, MaxTotalSeconds: 120}
	var seen []int
	result := runBenchmarkAutoTune(context.Background(), cfg, func(_ context.Context, concurrency int) BenchmarkPointResult {
		seen = append(seen, concurrency)
		tps := float64(min(concurrency, 8)) * 100
		return syntheticPoint(concurrency, tps, 100)
	})
	require.Equal(t, []int{1, 2, 4, 8, 16, 32}, seen)
	assert.Equal(t, "plateau", result.StopReason)
	assert.Equal(t, 8, result.BestConcurrency)
	assert.InDelta(t, 800, result.BestOutputTps, 0.001)
	assert.Len(t, result.Points, 6)
}

func TestRunBenchmarkAutoTuneBisectsSLOBoundary(t *testing.T) {
	cfg := BenchmarkRunConfig{
		LowerBound: 1, UpperBound: 64, MaxPoints: 20, PointSeconds: 1, MinRequests: 1, MaxTotalSeconds: 120,
		SLO: BenchmarkSLO{TtftP95Ms: 500},
	}
	result := runBenchmarkAutoTune(context.Background(), cfg, func(_ context.Context, concurrency int) BenchmarkPointResult {
		return syntheticPoint(concurrency, float64(concurrency)*100, float64(concurrency)*100)
	})
	assert.Equal(t, "slo_boundary", result.StopReason)
	assert.Equal(t, 5, result.BestConcurrency)
	// geometric ramp reaches 8, then bisection narrows (4,8] to 5.
	conc := make([]int, 0, len(result.Points))
	for _, p := range result.Points {
		conc = append(conc, p.Concurrency)
	}
	assert.Equal(t, []int{1, 2, 4, 8, 6, 5}, conc)
}

func TestRunBenchmarkAutoTuneReportsSLONotMet(t *testing.T) {
	cfg := BenchmarkRunConfig{
		LowerBound: 4, UpperBound: 16, MaxPoints: 10, PointSeconds: 1, MinRequests: 1, MaxTotalSeconds: 120,
		SLO: BenchmarkSLO{TtftP95Ms: 100},
	}
	result := runBenchmarkAutoTune(context.Background(), cfg, func(_ context.Context, concurrency int) BenchmarkPointResult {
		return syntheticPoint(concurrency, float64(concurrency)*100, 500)
	})
	assert.Equal(t, "slo_not_met", result.StopReason)
	assert.Equal(t, 0, result.BestConcurrency)
	assert.Len(t, result.Points, 1)
}

func TestBuildBenchmarkPointResultPercentiles(t *testing.T) {
	samples := []benchmarkSample{
		{success: true, ttftMs: 100, tpotMs: 10, latencyMs: 1000, promptTokens: 100, completionTokens: 50},
		{success: true, ttftMs: 200, tpotMs: 20, latencyMs: 2000, promptTokens: 100, completionTokens: 50},
		{success: true, ttftMs: 300, tpotMs: 30, latencyMs: 3000, promptTokens: 100, completionTokens: 50},
		{success: false, errMsg: "HTTP 500"},
	}
	result := buildBenchmarkPointResult(2, samples, 1e9, BenchmarkSLO{})
	assert.Equal(t, 4, result.Requests)
	assert.Equal(t, 3, result.Successes)
	assert.Equal(t, 1, result.Errors)
	assert.Equal(t, "HTTP 500", result.ErrorSample)
	assert.InDelta(t, 200, result.TtftAvgMs, 0.001)
	assert.InDelta(t, 300, result.TtftP95Ms, 0.001)
	assert.InDelta(t, 20, result.TpotAvgMs, 0.001)
	assert.InDelta(t, 150, result.OutputTps, 0.001)
}
