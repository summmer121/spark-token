package controller

import (
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
	"github.com/summmer121/spark-token/model"
	relaycommon "github.com/summmer121/spark-token/relay/common"
	"github.com/summmer121/spark-token/relaykit/types"
	"github.com/summmer121/spark-token/service"

	"github.com/gin-gonic/gin"
)

// relayResponseCaptureKey holds the bounded body a relay handler recorded in
// its response writer, for the detail row.
const relayResponseCaptureKey = "relay_response_capture"

// responseCaptureWriter tees what a relay handler writes to the client into a
// bounded buffer, so the request detail can show the response without
// changing what the client receives.
type responseCaptureWriter struct {
	gin.ResponseWriter
	limit int
	data  []byte
}

func (w *responseCaptureWriter) Write(payload []byte) (int, error) {
	w.capture(payload)
	return w.ResponseWriter.Write(payload)
}

func (w *responseCaptureWriter) WriteString(text string) (int, error) {
	w.capture([]byte(text))
	return w.ResponseWriter.WriteString(text)
}

// capture appends up to the remaining room of the buffer.
func (w *responseCaptureWriter) capture(payload []byte) {
	room := w.limit - len(w.data)
	if room <= 0 {
		return
	}
	if len(payload) > room {
		payload = payload[:room]
	}
	w.data = append(w.data, payload...)
}

// buffered returns what was captured.
func (w *responseCaptureWriter) buffered() []byte {
	return w.data
}

// recordRelayRequestDetail stores the summary, and when capture is on the
// bodies, of one finished relay request. It never fails the request. It is a
// no-op without an initialized log database, which keeps unit tests that drive
// the relay without a database working.
func recordRelayRequestDetail(c *gin.Context, info *relaycommon.RelayInfo, resultErr *types.GatewayError) {
	// 详情记录是旁路逻辑：任何异常都不能影响主请求
	defer func() {
		if recovered := recover(); recovered != nil {
			common.SysError(common.LogText("failed to record relay request detail: %v", recovered))
		}
	}()
	if c == nil || info == nil || model.LOG_DB == nil || !service.RequestCaptureEnabled() {
		return
	}
	// 还没选到渠道就返回的请求（例如套餐额度不足被拒），没有上游信息可记录
	if info.ChannelId <= 0 {
		return
	}
	summary := &model.LogRequest{
		TokenId:           info.TokenId,
		RequestId:         common.GetContextKeyString(c, common.RequestIdKey),
		CreatedAt:         time.Now().Unix(),
		Path:              c.Request.URL.Path,
		RelayFormat:       string(info.GetFinalRequestRelayFormat()),
		ModelName:         info.OriginModelName,
		UpstreamModelName: info.UpstreamModelName,
		ChannelId:         info.ChannelId,
		ModelRouteId:      c.GetInt("model_route_id"),
		IsStream:          info.IsStream,
		UseTimeMs:         int(time.Since(info.StartTime).Milliseconds()),
		StatusCode:        c.Writer.Status(),
	}
	if info.ChannelMeta != nil {
		summary.ChannelName = c.GetString(string(constant.ContextKeyChannelName))
	}
	// The consume log holds the settled usage and the key name; the detail row
	// mirrors them so a successful request shows what it cost.
	if settled, ok := common.GetContextKeyType[*model.RecordConsumeLogParams](c, constant.ContextKeyConsumeLog); ok && settled != nil {
		summary.PromptTokens = settled.PromptTokens
		summary.CompletionTokens = settled.CompletionTokens
		summary.Quota = settled.Quota
	}
	if resultErr != nil {
		summary.Error = resultErr.Error()
		summary.StatusCode = resultErr.StatusCode
	}
	// Only the readable conversation is kept: the prompt the client sent and
	// the answer the model returned, extracted from whatever protocol was used.
	var requestRaw, responseRaw []byte
	if raw, err := requestBodyBytes(c); err == nil {
		requestRaw = raw
		summary.RequestBytes = len(raw)
	}
	if capture, ok := c.Get(relayResponseCaptureKey); ok {
		if writer, ok := capture.(*responseCaptureWriter); ok {
			responseRaw = writer.buffered()
			summary.ResponseBytes = len(responseRaw)
		}
	}
	// 加固：大请求体只记摘要与回答；正文提取本身放到后台 worker 里做，
	// 这样 10 MB 级的 prompt 解析不会压在响应返回路径上。
	requestForText := requestRaw
	if !service.ShouldExtractRequestBody(len(requestRaw)) {
		requestForText = nil
	}
	service.EnqueueRequestDetailBodies(summary, requestForText, responseRaw)
}

// requestBodyBytes reads the stored client body of the request, whatever
// backing store it uses, without consuming it for other readers.
func requestBodyBytes(c *gin.Context) ([]byte, error) {
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return nil, err
	}
	return storage.Bytes()
}
