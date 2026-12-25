package service

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/pkg/billingexpr"
	"github.com/summmer121/spark-token/relaykit/dto"
	"github.com/summmer121/spark-token/setting/billing_setting"
	"github.com/summmer121/spark-token/setting/ratio_setting"
	"github.com/summmer121/spark-token/tokenkit"
	"github.com/gin-gonic/gin"
)

type benchmarkStreamUsage struct {
	PromptTokens        int `json:"prompt_tokens"`
	CompletionTokens    int `json:"completion_tokens"`
	PromptTokensDetails struct {
		CachedTokens int `json:"cached_tokens"`
	} `json:"prompt_tokens_details"`
}

type benchmarkStreamChunk struct {
	Choices []struct {
		Delta struct {
			Content          string `json:"content"`
			ReasoningContent string `json:"reasoning_content"`
			Reasoning        string `json:"reasoning"`
		} `json:"delta"`
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Usage *benchmarkStreamUsage `json:"usage"`
}

func (c *benchmarkStreamChunk) hasToken() bool {
	for _, choice := range c.Choices {
		if choice.Delta.Content != "" || choice.Delta.ReasoningContent != "" || choice.Delta.Reasoning != "" || choice.Message.Content != "" {
			return true
		}
	}
	return false
}

func (r *benchmarkRunner) doRequest(ctx context.Context) benchmarkSample {
	reqCtx, cancel := context.WithTimeout(ctx, 300*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, r.endpoint, bytes.NewReader(r.requestBody))
	if err != nil {
		return benchmarkSample{errMsg: "构造请求失败：" + err.Error()}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	if r.apiKey != "" && r.apiKey != "EMPTY" {
		req.Header.Set("Authorization", "Bearer "+r.apiKey)
	}
	start := time.Now()
	resp, err := r.client.Do(req)
	if err != nil {
		return benchmarkSample{errMsg: "请求失败：" + err.Error()}
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return benchmarkSample{errMsg: fmt.Sprintf("HTTP %d：%s", resp.StatusCode, strings.TrimSpace(string(body)))}
	}
	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if strings.Contains(contentType, "text/event-stream") {
		return r.parseStreamResponse(resp.Body, start)
	}
	return r.parseNonStreamResponse(resp.Body, start)
}

func (r *benchmarkRunner) parseStreamResponse(body io.Reader, start time.Time) benchmarkSample {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	var usage *benchmarkStreamUsage
	var firstTokenAt time.Time
	chunkTokens := 0
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		var chunk benchmarkStreamChunk
		if err := common.UnmarshalJsonStr(payload, &chunk); err != nil {
			continue
		}
		if chunk.Usage != nil {
			usage = chunk.Usage
		}
		if chunk.hasToken() {
			if firstTokenAt.IsZero() {
				firstTokenAt = time.Now()
			}
			chunkTokens++
		}
	}
	if err := scanner.Err(); err != nil {
		return benchmarkSample{errMsg: "读取流式响应失败：" + err.Error()}
	}
	end := time.Now()
	if firstTokenAt.IsZero() {
		return benchmarkSample{errMsg: "上游返回空响应"}
	}
	promptTokens := 0
	completionTokens := 0
	cachedTokens := 0
	if usage != nil {
		promptTokens = usage.PromptTokens
		completionTokens = usage.CompletionTokens
		cachedTokens = usage.PromptTokensDetails.CachedTokens
	}
	if promptTokens <= 0 {
		promptTokens = tokenkit.Estimate(r.modelName(), r.prompt) + 8
	}
	if completionTokens <= 0 {
		completionTokens = chunkTokens
	}
	return r.buildSample(start, firstTokenAt, end, promptTokens, completionTokens, cachedTokens)
}

func (r *benchmarkRunner) parseNonStreamResponse(body io.Reader, start time.Time) benchmarkSample {
	raw, err := io.ReadAll(io.LimitReader(body, 4<<20))
	if err != nil {
		return benchmarkSample{errMsg: "读取响应失败：" + err.Error()}
	}
	var chunk benchmarkStreamChunk
	if err := common.Unmarshal(raw, &chunk); err != nil {
		return benchmarkSample{errMsg: "解析响应失败：" + err.Error()}
	}
	if !chunk.hasToken() && chunk.Usage == nil {
		return benchmarkSample{errMsg: "上游返回空响应"}
	}
	end := time.Now()
	promptTokens := tokenkit.Estimate(r.modelName(), r.prompt) + 8
	completionTokens := tokenkit.Estimate(r.modelName(), chunk.choicesContent())
	cachedTokens := 0
	if chunk.Usage != nil {
		if chunk.Usage.PromptTokens > 0 {
			promptTokens = chunk.Usage.PromptTokens
		}
		if chunk.Usage.CompletionTokens > 0 {
			completionTokens = chunk.Usage.CompletionTokens
		}
		cachedTokens = chunk.Usage.PromptTokensDetails.CachedTokens
	}
	return r.buildSample(start, start, end, promptTokens, completionTokens, cachedTokens)
}

func (c *benchmarkStreamChunk) choicesContent() string {
	var b strings.Builder
	for _, choice := range c.Choices {
		if choice.Message.Content != "" {
			b.WriteString(choice.Message.Content)
		} else if choice.Delta.Content != "" {
			b.WriteString(choice.Delta.Content)
		}
	}
	return b.String()
}

func (r *benchmarkRunner) modelName() string {
	if r.upstreamModel != "" {
		return r.upstreamModel
	}
	return r.cfg.ModelName
}

func (r *benchmarkRunner) buildSample(start, firstTokenAt, end time.Time, promptTokens, completionTokens, cachedTokens int) benchmarkSample {
	latencyMs := float64(end.Sub(start).Microseconds()) / 1000.0
	ttftMs := float64(firstTokenAt.Sub(start).Microseconds()) / 1000.0
	tpotMs := 0.0
	if completionTokens > 1 {
		tpotMs = float64(end.Sub(firstTokenAt).Microseconds()) / 1000.0 / float64(completionTokens-1)
	}
	return benchmarkSample{
		success:          true,
		ttftMs:           ttftMs,
		tpotMs:           tpotMs,
		latencyMs:        latencyMs,
		promptTokens:     promptTokens,
		completionTokens: completionTokens,
		cachedTokens:     cachedTokens,
	}
}

// buildBenchmarkPrompt builds a synthetic prompt whose estimated token count
// is close to targetTokens.
func buildBenchmarkPrompt(modelName string, targetTokens int) string {
	if targetTokens < 1 {
		targetTokens = 1
	}
	filler := "The quick brown fox jumps over the lazy dog. "
	estimate := func(repeats int) int {
		return tokenkit.Estimate(modelName, strings.Repeat(filler, repeats))
	}
	lo, hi := 1, max(targetTokens, 2)
	for estimate(hi) < targetTokens && hi < targetTokens*8 {
		hi *= 2
	}
	best := 1
	for lo <= hi {
		mid := (lo + hi) / 2
		if estimate(mid) <= targetTokens {
			best = mid
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}
	return strings.TrimSpace(strings.Repeat(filler, best))
}

func (r *benchmarkRunner) recordPointUsage(samples []benchmarkSample) {
	for _, sample := range samples {
		if !sample.success {
			continue
		}
		r.logSeq++
		r.recordSampleUsage(sample, r.logSeq)
	}
}

func (r *benchmarkRunner) recordSampleUsage(sample benchmarkSample, seq int) {
	usage := &dto.Usage{
		PromptTokens:     sample.promptTokens,
		CompletionTokens: sample.completionTokens,
		TotalTokens:      sample.promptTokens + sample.completionTokens,
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: sample.cachedTokens,
		},
	}
	quota := computeBenchmarkQuota(r.cfg.ModelName, r.group, usage)
	gc, _ := gin.CreateTestContext(httptest.NewRecorder())
	gc.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	gc.Set(common.RequestIdKey, fmt.Sprintf("bench-%d-%d", r.benchmarkId, seq))
	other := model.NewLogOther()
	other.SetPublic("cache_tokens", sample.cachedTokens)
	other.SetPublic("benchmark", true)
	model.RecordConsumeLog(gc, r.tokenUserId, model.RecordConsumeLogParams{
		ChannelId:        r.cfg.ChannelId,
		PromptTokens:     sample.promptTokens,
		CompletionTokens: sample.completionTokens,
		ModelName:        r.cfg.ModelName,
		TokenName:        r.tokenName,
		Quota:            quota,
		TokenId:          r.tokenId,
		UseTimeSeconds:   int(sample.latencyMs / 1000),
		IsStream:         true,
		Group:            r.group,
		Other:            other,
	})
	if quota > 0 {
		model.UpdateChannelUsedQuota(r.cfg.ChannelId, quota)
	}
}

func computeBenchmarkQuota(modelName, group string, usage *dto.Usage) int {
	if usage == nil || modelName == "" {
		return 0
	}
	groupRatio := ratio_setting.GetGroupRatio(group)
	if groupRatio == 0 {
		return 0
	}
	if billing_setting.GetBillingMode(modelName) == billing_setting.BillingModeTieredExpr {
		if expr, ok := billing_setting.GetBillingExpr(modelName); ok && expr != "" {
			hash := billingexpr.ExprHashString(expr)
			snapshot := &billingexpr.BillingSnapshot{
				BillingMode:  billing_setting.BillingModeTieredExpr,
				ModelName:    modelName,
				ExprString:   expr,
				ExprHash:     hash,
				GroupRatio:   groupRatio,
				QuotaPerUnit: common.QuotaPerUnit,
				ExprVersion:  billingexpr.ExprVersion(expr),
			}
			params := BuildTieredTokenParams(usage, false, billingexpr.UsedVarsByHash(expr, hash))
			if result, err := billingexpr.ComputeTieredQuota(snapshot, params); err == nil {
				return result.ActualQuotaAfterGroup
			}
		}
	}
	if modelPrice, usePrice := ratio_setting.GetModelPrice(modelName, false); usePrice {
		return common.QuotaFromFloat(modelPrice * common.QuotaPerUnit * groupRatio)
	}
	modelRatio, ok, _ := ratio_setting.GetModelRatio(modelName)
	if !ok || modelRatio == 0 {
		return 0
	}
	completionRatio := ratio_setting.GetCompletionRatio(modelName)
	cacheRatio, _ := ratio_setting.GetCacheRatio(modelName)
	prompt := float64(usage.PromptTokens)
	completion := float64(usage.CompletionTokens)
	cache := float64(usage.PromptTokensDetails.CachedTokens)
	nonCache := max(prompt-cache, 0)
	quota := (nonCache + completion*completionRatio + cache*cacheRatio) * modelRatio * groupRatio
	return common.QuotaFromFloat(quota)
}
