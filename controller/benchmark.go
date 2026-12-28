package controller

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/service"
)

type benchmarkPayload struct {
	Name            string   `json:"name"`
	Description     string   `json:"description"`
	ChannelId       int      `json:"channel_id"`
	ModelName       string   `json:"model_name"`
	PromptTokens    *int     `json:"prompt_tokens"`
	OutputTokens    *int     `json:"output_tokens"`
	SLOTtftAvgMs    *float64 `json:"slo_ttft_avg_ms"`
	SLOTtftP95Ms    *float64 `json:"slo_ttft_p95_ms"`
	SLOTpotAvgMs    *float64 `json:"slo_tpot_avg_ms"`
	SLOTpotP95Ms    *float64 `json:"slo_tpot_p95_ms"`
	LowerBound      *int     `json:"lower_bound"`
	UpperBound      *int     `json:"upper_bound"`
	MaxPoints       *int     `json:"max_points"`
	PointSeconds    *int     `json:"point_seconds"`
	MinRequests     *int     `json:"min_requests"`
	MaxTotalSeconds *int     `json:"max_total_seconds"`
}

type benchmarkDetailResponse struct {
	*model.Benchmark
	Points []*model.BenchmarkPoint `json:"points"`
}

func benchmarkIntOr(value *int, fallback int) int {
	if value == nil || *value == 0 {
		return fallback
	}
	return *value
}

func benchmarkFloatOr(value *float64, fallback float64) float64 {
	if value == nil {
		return fallback
	}
	return *value
}

func ListBenchmarks(c *gin.Context) {
	items, err := model.ListBenchmarks(100)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": items})
}

func GetBenchmark(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	benchmark, err := model.GetBenchmarkById(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "压测任务不存在"})
		return
	}
	points, err := model.ListBenchmarkPoints(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": benchmarkDetailResponse{Benchmark: benchmark, Points: points}})
}

func CreateBenchmark(c *gin.Context) {
	var payload benchmarkPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	channelId := payload.ChannelId
	if channelId <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请选择渠道"})
		return
	}
	channel, err := model.GetChannelById(channelId, false)
	if err != nil || channel == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "渠道不存在"})
		return
	}
	modelName := strings.TrimSpace(payload.ModelName)
	if modelName == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请选择模型"})
		return
	}
	modelFound := false
	for _, name := range channel.GetModels() {
		if strings.TrimSpace(name) == modelName {
			modelFound = true
			break
		}
	}
	if !modelFound {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "该渠道未配置这个模型"})
		return
	}

	benchmark := &model.Benchmark{
		Name:            strings.TrimSpace(payload.Name),
		Description:     strings.TrimSpace(payload.Description),
		ChannelId:       channelId,
		ChannelName:     channel.Name,
		ModelName:       modelName,
		PromptTokens:    benchmarkIntOr(payload.PromptTokens, 1024),
		OutputTokens:    benchmarkIntOr(payload.OutputTokens, 128),
		SLOTtftAvgMs:    benchmarkFloatOr(payload.SLOTtftAvgMs, 0),
		SLOTtftP95Ms:    benchmarkFloatOr(payload.SLOTtftP95Ms, 0),
		SLOTpotAvgMs:    benchmarkFloatOr(payload.SLOTpotAvgMs, 0),
		SLOTpotP95Ms:    benchmarkFloatOr(payload.SLOTpotP95Ms, 0),
		LowerBound:      benchmarkIntOr(payload.LowerBound, 1),
		UpperBound:      benchmarkIntOr(payload.UpperBound, 64),
		MaxPoints:       benchmarkIntOr(payload.MaxPoints, 10),
		PointSeconds:    benchmarkIntOr(payload.PointSeconds, 20),
		MinRequests:     benchmarkIntOr(payload.MinRequests, 3),
		MaxTotalSeconds: benchmarkIntOr(payload.MaxTotalSeconds, 600),
		Status:          model.BenchmarkStatusRunning,
		CreatedBy:       c.GetInt("id"),
	}
	if benchmark.Name == "" {
		benchmark.Name = fmt.Sprintf("%s · %s 压测", channel.Name, modelName)
	}
	if benchmark.PromptTokens < 16 || benchmark.PromptTokens > 131072 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "输入 token 长度需在 16-131072 之间"})
		return
	}
	if benchmark.OutputTokens < 1 || benchmark.OutputTokens > 8192 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "输出 token 上限需在 1-8192 之间"})
		return
	}
	if benchmark.LowerBound < 1 || benchmark.UpperBound < benchmark.LowerBound || benchmark.UpperBound > 1024 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "并发范围无效：下限需 ≥1，上限需 ≥ 下限且 ≤1024"})
		return
	}
	if benchmark.MaxPoints < 1 || benchmark.MaxPoints > 50 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "最大测试点数需在 1-50 之间"})
		return
	}
	if benchmark.PointSeconds < 5 || benchmark.PointSeconds > 300 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "每点时长需在 5-300 秒之间"})
		return
	}
	if benchmark.MinRequests < 1 || benchmark.MinRequests > 1000 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "每点最少请求数需在 1-1000 之间"})
		return
	}
	if benchmark.MaxTotalSeconds < 30 || benchmark.MaxTotalSeconds > 7200 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "总时长预算需在 30-7200 秒之间"})
		return
	}
	for _, threshold := range []float64{benchmark.SLOTtftAvgMs, benchmark.SLOTtftP95Ms, benchmark.SLOTpotAvgMs, benchmark.SLOTpotP95Ms} {
		if threshold < 0 {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "SLO 阈值不能为负数"})
			return
		}
	}

	running, err := model.HasRunningBenchmark()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if running {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "已有压测任务正在运行，请等待完成或取消后再创建"})
		return
	}
	if err := model.CreateBenchmark(benchmark); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	service.StartBenchmarkRun(benchmark)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": benchmark})
}

func RetryBenchmark(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	benchmark, err := model.GetBenchmarkById(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "压测任务不存在"})
		return
	}
	if benchmark.Status == model.BenchmarkStatusRunning || service.IsBenchmarkRunning(id) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "任务正在运行，无需重新测试"})
		return
	}
	running, err := model.HasRunningBenchmark()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if running {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "已有压测任务正在运行，请等待完成或取消后再重新测试"})
		return
	}
	channel, err := model.GetChannelById(benchmark.ChannelId, false)
	if err != nil || channel == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "渠道不存在或已删除"})
		return
	}
	found := false
	for _, name := range channel.GetModels() {
		if strings.TrimSpace(name) == benchmark.ModelName {
			found = true
			break
		}
	}
	if !found {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "该渠道已不包含这个模型"})
		return
	}
	updated, err := model.RetryBenchmark(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	service.StartBenchmarkRun(updated)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": updated})
}

func CancelBenchmark(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	if _, err := model.GetBenchmarkById(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "压测任务不存在"})
		return
	}
	if !service.CancelBenchmark(id) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "任务未在运行"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

func DeleteBenchmark(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	benchmark, err := model.GetBenchmarkById(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "压测任务不存在"})
		return
	}
	if benchmark.Status == model.BenchmarkStatusRunning || service.IsBenchmarkRunning(id) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "任务正在运行，请先取消"})
		return
	}
	if err := model.DeleteBenchmark(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}
