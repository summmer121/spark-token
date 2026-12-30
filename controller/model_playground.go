package controller

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"

	"github.com/gin-gonic/gin"
)

// Model playground calls (in 模型测试) run server-side: the browser cannot call
// an upstream image or video API directly (CORS), and the key should never be
// part of a cross-origin request. These handlers forward one request at a time
// with a user-supplied base URL and key, so an admin can try a provider before
// wiring it in as a channel.

const (
	modelTestTimeout   = 180 * time.Second
	modelTestMaxBody   = 1 << 20 // 1 MB of JSON in either direction
	modelTestMaxImages = 8       // per request
	modelTestMaxBase   = 512     // base URL length
	modelTestMaxKey    = 512     // key length
)

type modelTestImageRequest struct {
	Base           string `json:"base"`
	Key            string `json:"key"`
	Model          string `json:"model"`
	Prompt         string `json:"prompt"`
	Size           string `json:"size"`
	N              int    `json:"n"`
	NegativePrompt string `json:"negative_prompt"`
}

type modelTestImageItem struct {
	URL string `json:"url,omitempty"`
	B64 string `json:"b64,omitempty"`
}

type modelTestVideoSubmitRequest struct {
	Base            string   `json:"base"`
	Key             string   `json:"key"`
	Model           string   `json:"model"`
	Prompt          string   `json:"prompt"`
	Duration        int      `json:"duration"`
	Resolution      string   `json:"resolution"`
	Size            string   `json:"size,omitempty"`
	AspectRatio     string   `json:"aspect_ratio,omitempty"`
	Mode            string   `json:"mode,omitempty"` // text | image | reference
	FirstFrame      string   `json:"first_frame,omitempty"`
	Images          []string `json:"images,omitempty"`
	ReferenceImages []string `json:"reference_images,omitempty"`
}

type modelTestFilePart struct {
	Field       string
	FileName    string
	ContentType string
	Data        []byte
}

// normalizeModelTestBase trims a user-supplied base URL down to scheme+host+path
// and makes sure a trailing slash does not double up with the endpoint.
func normalizeModelTestBase(raw string) (string, error) {
	base := strings.TrimSpace(raw)
	if base == "" {
		return "", fmt.Errorf("请填写 API 地址")
	}
	if len(base) > modelTestMaxBase {
		return "", fmt.Errorf("API 地址过长")
	}
	if !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		return "", fmt.Errorf("API 地址必须以 http:// 或 https:// 开头")
	}
	for _, suffix := range []string{"/images/generations", "/video_generation", "/models"} {
		base = strings.TrimSuffix(base, suffix)
	}
	return strings.TrimRight(base, "/"), nil
}

func modelTestDo(method, url, key string, payload any) (map[string]any, error) {
	var body io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(encoded)
	}
	req, err := http.NewRequest(method, url, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	client := &http.Client{Timeout: modelTestTimeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("请求上游失败: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, modelTestMaxBody))
	if err != nil {
		return nil, fmt.Errorf("读取上游响应失败: %w", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return nil, fmt.Errorf("上游返回非 JSON（HTTP %d）: %s", resp.StatusCode, common.LocalLogPreview(string(raw)))
	}
	if resp.StatusCode >= 400 {
		message := ""
		if errObj, ok := decoded["error"].(map[string]any); ok {
			message, _ = errObj["message"].(string)
		}
		if message == "" {
			if text, ok := decoded["base_resp"].(map[string]any); ok {
				message, _ = text["status_msg"].(string)
			}
		}
		if message == "" {
			message = common.LocalLogPreview(string(raw))
		}
		return nil, fmt.Errorf("上游 HTTP %d: %s", resp.StatusCode, message)
	}
	return decoded, nil
}

// ModelTestImage generates images through an OpenAI-compatible endpoint and
// returns them inline (b64) or as URLs for the browser to load.
func ModelTestImage(c *gin.Context) {
	var req modelTestImageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请求格式错误"})
		return
	}
	if len(req.Key) > modelTestMaxKey {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "API Key 过长"})
		return
	}
	base, err := normalizeModelTestBase(req.Base)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	prompt := strings.TrimSpace(req.Prompt)
	if prompt == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请填写提示词"})
		return
	}
	size := strings.TrimSpace(req.Size)
	if size == "" {
		size = "1024x1024"
	}
	n := req.N
	if n <= 0 {
		n = 1
	}
	if n > modelTestMaxImages {
		n = modelTestMaxImages
	}
	payload := map[string]any{
		"prompt":          prompt,
		"size":            size,
		"n":               n,
		"response_format": "b64_json",
	}
	if model := strings.TrimSpace(req.Model); model != "" {
		payload["model"] = model
	}
	if negative := strings.TrimSpace(req.NegativePrompt); negative != "" {
		payload["negative_prompt"] = negative
	}
	decoded, err := modelTestDo(http.MethodPost, base+"/images/generations", strings.TrimSpace(req.Key), payload)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	items := make([]modelTestImageItem, 0, n)
	if data, ok := decoded["data"].([]any); ok {
		for _, entry := range data {
			object, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			item := modelTestImageItem{}
			if b64, ok := object["b64_json"].(string); ok {
				item.B64 = b64
			}
			if url, ok := object["url"].(string); ok {
				item.URL = url
			}
			if item.B64 == "" && item.URL == "" {
				continue
			}
			items = append(items, item)
		}
	}
	if len(items) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "上游没有返回图片"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"images": items}})
}

// videoChannel resolves the provider that serves a model. 生视频 is a
// multi-request protocol, so the playground talks to the provider directly with
// the channel's own base URL and key instead of going through the relay.
func videoChannel(modelName string) (string, string, error) {
	base, key, err := model.FindChannelForModel(modelName)
	if err != nil {
		return "", "", err
	}
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if base == "" {
		return "", "", errors.New("渠道没有配置 Base URL")
	}
	if !strings.HasSuffix(base, "/v1") {
		base += "/v1"
	}
	return base, key, nil
}

// isOpenAIVideoChannel 判断是否走 OpenAI /v1/videos 风格视频网关（如 minimaxh3）。
func isOpenAIVideoChannel(modelName string, info *model.VideoChannelInfo) bool {
	combined := strings.ToLower(modelName)
	if info != nil {
		combined += " " + strings.ToLower(info.ChannelName)
	}
	return strings.Contains(combined, "h3") || strings.Contains(combined, "openai-video") || strings.Contains(combined, "hailuo")
}

func decodeModelTestImage(ref string) ([]byte, string, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return nil, "", errors.New("图片为空")
	}
	if strings.HasPrefix(ref, "data:") {
		idx := strings.Index(ref, ",")
		if idx < 0 {
			return nil, "", errors.New("图片 data URL 格式错误")
		}
		meta := ref[5:idx]
		mime := "image/png"
		if parts := strings.Split(meta, ";"); len(parts) > 0 && strings.TrimSpace(parts[0]) != "" {
			mime = strings.TrimSpace(parts[0])
		}
		data, err := base64.StdEncoding.DecodeString(ref[idx+1:])
		if err != nil {
			return nil, "", fmt.Errorf("图片 base64 解码失败: %w", err)
		}
		return data, mime, nil
	}
	if data, err := base64.StdEncoding.DecodeString(ref); err == nil {
		return data, "image/png", nil
	}
	return nil, "", errors.New("图片需为 base64 data URL")
}

func modelTestDoMultipart(url, key string, fields map[string]string, files []modelTestFilePart) (map[string]any, error) {
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	for k, v := range fields {
		if strings.TrimSpace(v) == "" {
			continue
		}
		_ = writer.WriteField(k, v)
	}
	for i, file := range files {
		part, err := writer.CreateFormFile(file.Field, file.FileName)
		if err != nil {
			return nil, fmt.Errorf("构造上传字段失败: %w", err)
		}
		if _, err := part.Write(file.Data); err != nil {
			return nil, err
		}
		_ = i
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, url, &buf)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if strings.TrimSpace(key) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(key))
	}
	client := &http.Client{Timeout: modelTestTimeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("请求上游失败: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, modelTestMaxBody))
	if err != nil {
		return nil, fmt.Errorf("读取上游响应失败: %w", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return nil, fmt.Errorf("上游返回非 JSON（HTTP %d）: %s", resp.StatusCode, common.LocalLogPreview(string(raw)))
	}
	if resp.StatusCode >= 400 {
		message := ""
		if errObj, ok := decoded["error"].(map[string]any); ok {
			message, _ = errObj["message"].(string)
		}
		if message == "" {
			message = common.LocalLogPreview(string(raw))
		}
		return nil, fmt.Errorf("上游 HTTP %d: %s", resp.StatusCode, message)
	}
	return decoded, nil
}

// videoResolutionSize 按短边档位 + 画面比例计算 H3 画布（宽高各对齐 32 像素）。
func videoResolutionSize(resolution, aspectRatio string) string {
	res := strings.ToUpper(strings.TrimSpace(resolution))
	shortEdge := 0
	switch res {
	case "320P":
		shortEdge = 320
	case "360P":
		shortEdge = 384
	case "384P":
		shortEdge = 384
	case "480P":
		shortEdge = 480
	case "576P", "540P":
		shortEdge = 576
	case "720P", "768P":
		shortEdge = 768
	case "1080P":
		shortEdge = 1088
	default:
		return ""
	}
	ratio := 16.0 / 9.0
	parts := strings.Split(strings.TrimSpace(aspectRatio), ":")
	if len(parts) == 2 {
		var w, h float64
		if _, errW := fmt.Sscanf(parts[0], "%f", &w); errW == nil {
			if _, errH := fmt.Sscanf(parts[1], "%f", &h); errH == nil && w > 0 && h > 0 {
				ratio = w / h
			}
		}
	}
	align := func(v float64) int {
		n := int((v+16)/32) * 32
		if n < 32 {
			n = 32
		}
		return n
	}
	var width, height int
	if ratio >= 1 {
		height = shortEdge
		width = align(float64(shortEdge) * ratio)
	} else {
		width = shortEdge
		height = align(float64(shortEdge) / ratio)
	}
	return fmt.Sprintf("%dx%d", width, height)
}

// ModelTestVideoSubmit starts a video generation task. minimaxh3 走 OpenAI
// /v1/videos（multipart），其余模型沿用 MiniMax /video_generation。

func ModelTestVideoSubmit(c *gin.Context) {
	var req modelTestVideoSubmitRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请求格式错误"})
		return
	}
	prompt := strings.TrimSpace(req.Prompt)
	if prompt == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请填写提示词"})
		return
	}
	modelName := strings.TrimSpace(req.Model)
	if modelName == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请选择模型"})
		return
	}
	info, err := model.FindVideoChannelForModel(modelName)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	base := strings.TrimRight(strings.TrimSpace(info.BaseURL), "/")
	if base == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "渠道没有配置 Base URL"})
		return
	}
	if !strings.HasSuffix(base, "/v1") {
		base += "/v1"
	}
	upstreamModel := modelName
	if strings.TrimSpace(info.ModelMapping) != "" {
		var mapping map[string]string
		if err := json.Unmarshal([]byte(info.ModelMapping), &mapping); err == nil {
			if mapped := strings.TrimSpace(mapping[modelName]); mapped != "" {
				upstreamModel = mapped
			}
		}
	}
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		if len(req.ReferenceImages) > 0 || len(req.Images) > 1 {
			mode = "reference"
		} else if strings.TrimSpace(req.FirstFrame) != "" || len(req.Images) == 1 {
			mode = "image"
		} else {
			mode = "text"
		}
	}
	var files []modelTestFilePart
	inputCount := 0
	if mode == "image" {
		ref := strings.TrimSpace(req.FirstFrame)
		if ref == "" && len(req.Images) > 0 {
			ref = req.Images[0]
		}
		if ref == "" {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "图生视频需要上传首帧图片"})
			return
		}
		data, mime, err := decodeModelTestImage(ref)
		if err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
			return
		}
		files = append(files, modelTestFilePart{Field: "input_reference", FileName: "first_frame" + imageExt(mime), ContentType: mime, Data: data})
		inputCount = 1
	} else if mode == "reference" {
		refs := req.ReferenceImages
		if len(refs) == 0 {
			refs = req.Images
		}
		if len(refs) == 0 {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "参考图生视频需要至少上传一张参考图"})
			return
		}
		if len(refs) > 8 {
			refs = refs[:8]
		}
		for i, ref := range refs {
			data, mime, err := decodeModelTestImage(ref)
			if err != nil {
				c.JSON(http.StatusOK, gin.H{"success": false, "message": fmt.Sprintf("第 %d 张参考图无效: %v", i+1, err)})
				return
			}
			files = append(files, modelTestFilePart{Field: "input_references", FileName: fmt.Sprintf("reference_%d%s", i+1, imageExt(mime)), ContentType: mime, Data: data})
		}
		inputCount = len(files)
	}

	protocol := "minimax"
	var decoded map[string]any
	if isOpenAIVideoChannel(modelName, info) {
		protocol = "openai_video"
		fields := map[string]string{"model": upstreamModel, "prompt": prompt}
		if req.Duration > 0 {
			fields["seconds"] = strconv.Itoa(req.Duration)
		}
		aspect := strings.TrimSpace(req.AspectRatio)
		if aspect == "" {
			aspect = "16:9"
		}
		size := strings.TrimSpace(req.Size)
		if size == "" {
			size = videoResolutionSize(req.Resolution, aspect)
		}
		if size != "" {
			fields["size"] = size
		}
		fields["aspect_ratio"] = aspect
		decoded, err = modelTestDoMultipart(base+"/videos", info.Key, fields, files)
	} else {
		payload := map[string]any{"model": upstreamModel, "prompt": prompt}
		if req.Duration > 0 {
			payload["duration"] = req.Duration
		}
		if res := strings.TrimSpace(req.Resolution); res != "" {
			payload["resolution"] = res
		}
		if frame := strings.TrimSpace(req.FirstFrame); frame != "" {
			payload["first_frame_image"] = frame
		}
		decoded, err = modelTestDo(http.MethodPost, base+"/video_generation", info.Key, payload)
	}
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	taskId, _ := decoded["task_id"].(string)
	if taskId == "" {
		taskId, _ = decoded["id"].(string)
	}
	if taskId == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "上游没有返回任务 ID"})
		return
	}
	status, _ := decoded["status"].(string)
	if status == "" {
		status = "Processing"
	}
	task := &model.VideoTestTask{
		UserId:     c.GetInt("id"),
		Model:      modelName,
		Prompt:     prompt,
		Duration:   req.Duration,
		Resolution: strings.TrimSpace(req.Resolution),
		TaskId:     taskId,
		Protocol:   protocol,
		Mode:       mode,
		InputCount: inputCount,
		Status:     status,
		CreatedAt:  time.Now().Unix(),
	}
	if err := model.CreateVideoTestTask(task); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "记录任务失败: " + err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"task_id": taskId, "id": task.Id, "protocol": protocol, "mode": mode}})
}

func imageExt(mime string) string {
	switch strings.ToLower(strings.TrimSpace(mime)) {
	case "image/jpeg", "image/jpg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	default:
		return ".png"
	}
}

// ModelTestVideoStatus polls one task and resolves the download URL once ready.
func ModelTestVideoStatus(c *gin.Context) {
	taskId := strings.TrimSpace(c.Query("task_id"))
	if id, err := strconv.Atoi(strings.TrimSpace(c.Query("id"))); err == nil && id > 0 {
		if row, err := model.GetVideoTestTask(id); err == nil {
			taskId = row.TaskId
		}
	}
	if taskId == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "缺少 task_id"})
		return
	}
	row, err := model.GetVideoTestTaskByTaskId(taskId)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "找不到该任务"})
		return
	}
	base, key, err := videoChannel(row.Model)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if row.Protocol == "openai_video" {
		decoded, err := modelTestDo(http.MethodGet, base+"/videos/"+taskId, key, nil)
		if err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
			return
		}
		rawStatus, _ := decoded["status"].(string)
		norm := "Processing"
		switch strings.ToLower(strings.TrimSpace(rawStatus)) {
		case "completed", "succeeded", "success":
			norm = "Success"
		case "failed", "failure", "cancelled", "canceled", "error":
			norm = "Fail"
		case "queued":
			norm = "Queueing"
		case "in_progress", "processing", "running":
			norm = "Processing"
		}
		result := gin.H{"status": norm, "raw_status": rawStatus}
		if errObj, ok := decoded["error"].(map[string]any); ok && errObj != nil {
			if msg, _ := errObj["message"].(string); msg != "" {
				result["message"] = msg
				row.Error = msg
			}
		}
		if norm == "Success" {
			result["download_url"] = "/api/model-test/video/content?task_id=" + taskId
			row.VideoURL = "/api/model-test/video/content?task_id=" + taskId
		}
		row.Status = norm
		_ = model.UpdateVideoTestTask(row)
		c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
		return
	}
	decoded, err := modelTestDo(http.MethodGet, base+"/query/video_generation?task_id="+taskId, key, nil)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	status, _ := decoded["status"].(string)
	fileId, _ := decoded["file_id"].(string)
	result := gin.H{"status": status, "file_id": fileId}
	row.Status = status
	if msg, _ := decoded["base_resp"].(map[string]any); msg != nil {
		if text, ok := msg["status_msg"].(string); ok && text != "" && status != "Success" {
			row.Error = text
		}
	}
	// A finished task exposes a file id that resolves to a download URL.
	if fileId != "" && (status == "Success" || status == "success") {
		if file, err := modelTestDo(http.MethodGet, base+"/files/retrieve?file_id="+fileId, key, nil); err == nil {
			if fileObj, ok := file["file"].(map[string]any); ok {
				if url, ok := fileObj["download_url"].(string); ok {
					result["download_url"] = url
					row.VideoURL = url
				}
			}
		}
	}
	_ = model.UpdateVideoTestTask(row)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

// ModelTestVideoContent proxies the generated clip for OpenAI-style video
// gateways whose /content endpoint requires the channel key.
func ModelTestVideoContent(c *gin.Context) {
	taskId := strings.TrimSpace(c.Query("task_id"))
	if taskId == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "缺少 task_id"})
		return
	}
	row, err := model.GetVideoTestTaskByTaskId(taskId)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "找不到该任务"})
		return
	}
	uid := c.GetInt("id")
	if row.UserId != uid && !model.IsAdmin(uid) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "任务不存在"})
		return
	}
	base, key, err := videoChannel(row.Model)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	method := http.MethodGet
	if c.Request.Method == http.MethodHead {
		method = http.MethodHead
	}
	req, err := http.NewRequest(method, base+"/videos/"+taskId+"/content", nil)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if strings.TrimSpace(key) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(key))
	}
	if rng := strings.TrimSpace(c.GetHeader("Range")); rng != "" {
		req.Header.Set("Range", rng)
	}
	if ifRange := strings.TrimSpace(c.GetHeader("If-Range")); ifRange != "" {
		req.Header.Set("If-Range", ifRange)
	}
	client := &http.Client{Timeout: 30 * time.Minute}
	resp, err := client.Do(req)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "下载视频失败: " + err.Error()})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 && resp.StatusCode != http.StatusRequestedRangeNotSatisfiable {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": fmt.Sprintf("上游返回 HTTP %d", resp.StatusCode)})
		return
	}
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = "video/mp4"
	}
	for _, h := range []string{"Accept-Ranges", "Content-Range", "Content-Length", "ETag", "Last-Modified"} {
		if v := resp.Header.Get(h); v != "" {
			c.Header(h, v)
		}
	}
	c.Header("Content-Type", ct)
	c.Header("Content-Disposition", "inline")
	c.Header("Cache-Control", "private, max-age=3600")
	c.Status(resp.StatusCode)
	if c.Request.Method != http.MethodHead {
		_, _ = io.Copy(c.Writer, resp.Body)
	}
}

// syncOpenAIVideoTask 刷新一个 OpenAI 风格视频任务的上游状态（列表页用）。
func syncOpenAIVideoTask(row *model.VideoTestTask) {
	if row == nil || row.Protocol != "openai_video" || row.TaskId == "" {
		return
	}
	if row.Status == "Success" || row.Status == "Fail" {
		return
	}
	base, key, err := videoChannel(row.Model)
	if err != nil {
		return
	}
	decoded, err := modelTestDo(http.MethodGet, base+"/videos/"+row.TaskId, key, nil)
	if err != nil {
		return
	}
	rawStatus, _ := decoded["status"].(string)
	norm := "Processing"
	switch strings.ToLower(strings.TrimSpace(rawStatus)) {
	case "completed", "succeeded", "success":
		norm = "Success"
	case "failed", "failure", "cancelled", "canceled", "error":
		norm = "Fail"
	case "queued":
		norm = "Queueing"
	case "in_progress", "processing", "running":
		norm = "Processing"
	}
	row.Status = norm
	if norm == "Success" {
		row.VideoURL = "/api/model-test/video/content?task_id=" + row.TaskId
	}
	if errObj, ok := decoded["error"].(map[string]any); ok && errObj != nil {
		if msg, _ := errObj["message"].(string); msg != "" {
			row.Error = msg
		}
	}
	_ = model.UpdateVideoTestTask(row)
}

// PlaygroundVideoTasks lists the caller's video jobs.
func PlaygroundVideoTasks(c *gin.Context) {
	tasks, err := model.ListVideoTestTasks(30, c.GetInt("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	for i := range tasks {
		if tasks[i].Protocol == "openai_video" && tasks[i].Status != "Success" && tasks[i].Status != "Fail" {
			syncOpenAIVideoTask(&tasks[i])
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": tasks})
}

// PlaygroundVideoTaskDelete removes one video job row.
func PlaygroundVideoTaskDelete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "无效的任务 ID"})
		return
	}
	if err := model.DeleteVideoTestTask(id, c.GetInt("id")); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// imageTeeWriter copies the relay's response so the playground can keep it as a
// history task without a second round trip through the browser.
type imageTeeWriter struct {
	gin.ResponseWriter
	buf bytes.Buffer
}

func (t *imageTeeWriter) Write(payload []byte) (int, error) {
	if t.buf.Len() < modelTestMaxBody*32 {
		t.buf.Write(payload)
	}
	return t.ResponseWriter.Write(payload)
}

func (t *imageTeeWriter) WriteString(text string) (int, error) {
	if t.buf.Len() < modelTestMaxBody*32 {
		t.buf.WriteString(text)
	}
	return t.ResponseWriter.WriteString(text)
}

// saveImageTestTask records a successful generation and writes its images to
// disk, so 生图测试 keeps a history the way the reference implementation does.
func saveImageTestTask(c *gin.Context, tee *imageTeeWriter, elapsed time.Duration) {
	if tee == nil || tee.buf.Len() == 0 || c.Writer.Status() != http.StatusOK {
		return
	}
	var payload struct {
		Data []struct {
			B64 string `json:"b64_json"`
			URL string `json:"url"`
		} `json:"data"`
	}
	if err := json.Unmarshal(tee.buf.Bytes(), &payload); err != nil || len(payload.Data) == 0 {
		return
	}

	// Request parameters: JSON for generations, form values for multipart edits.
	var req modelTestImageRequest
	if strings.Contains(c.Request.Header.Get("Content-Type"), "multipart/form-data") {
		if c.Request.PostForm != nil {
			req.Model = c.Request.PostForm.Get("model")
			req.Prompt = c.Request.PostForm.Get("prompt")
			req.Size = c.Request.PostForm.Get("size")
			req.NegativePrompt = c.Request.PostForm.Get("negative_prompt")
		}
	} else if raw, err := requestBodyBytes(c); err == nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, &req)
	}

	task := &model.ImageTestTask{
		UserId:     c.GetInt("id"),
		Model:      strings.TrimSpace(req.Model),
		Prompt:     strings.TrimSpace(req.Prompt),
		Negative:   strings.TrimSpace(req.NegativePrompt),
		Size:       strings.TrimSpace(req.Size),
		Count:      len(payload.Data),
		DurationMs: int(elapsed.Milliseconds()),
		Status:     "success",
		CreatedAt:  time.Now().Unix(),
	}
	if err := model.CreateImageTestTask(task); err != nil {
		common.SysLog(common.LogText("failed to record image task: %v", err))
		return
	}

	dir := model.ImageTestTaskDir(task.Id)
	_ = os.MkdirAll(dir, 0o755)
	files := make([]model.ImageTestFile, 0, len(payload.Data))
	for index, item := range payload.Data {
		file := model.ImageTestFile{Index: index + 1, Mime: "image/png"}
		if item.B64 != "" {
			decoded, err := base64.StdEncoding.DecodeString(item.B64)
			if err != nil {
				continue
			}
			name := fmt.Sprintf("%d.png", index+1)
			if err := os.WriteFile(filepath.Join(dir, name), decoded, 0o644); err != nil {
				continue
			}
			file.Name = name
		} else if item.URL != "" {
			file.URL = item.URL
		} else {
			continue
		}
		files = append(files, file)
	}
	if encoded, err := json.Marshal(files); err == nil {
		model.DB.Model(&model.ImageTestTask{}).Where("id = ?", task.Id).Update("files", string(encoded))
	}
}

// ListImageTestTasks returns the signed-in user's own generation history.
func ListImageTestTasks(c *gin.Context) {
	tasks, err := model.ListImageTestTasks(50, c.GetInt("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": tasks})
}

// DeleteImageTestTask removes one task and its files.
func DeleteImageTestTask(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "无效的任务"})
		return
	}
	if err := model.DeleteImageTestTask(id, c.GetInt("id")); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// ServeImageTestFile streams one stored image back to the owner.
func ServeImageTestFile(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	index, _ := strconv.Atoi(c.Param("index"))
	task, err := model.GetImageTestTask(id)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	if task.UserId != c.GetInt("id") {
		c.Status(http.StatusNotFound)
		return
	}
	for _, file := range model.DecodeImageTestFiles(task.Files) {
		if file.Index != index || file.Name == "" {
			continue
		}
		path := filepath.Join(model.ImageTestTaskDir(task.Id), file.Name)
		if _, err := os.Stat(path); err != nil {
			c.Status(http.StatusNotFound)
			return
		}
		c.Header("Content-Disposition", fmt.Sprintf(`inline; filename="image-%d-%d.png"`, task.Id, index))
		c.File(path)
		return
	}
	c.Status(http.StatusNotFound)
}
