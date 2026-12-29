package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
	"github.com/summmer121/spark-token/i18n"
	"github.com/summmer121/spark-token/logger"
	"github.com/summmer121/spark-token/middleware"
	"github.com/summmer121/spark-token/model"
	perfmetrics "github.com/summmer121/spark-token/pkg/perf_metrics"
	"github.com/summmer121/spark-token/relay"
	relaycommon "github.com/summmer121/spark-token/relay/common"
	relayconstant "github.com/summmer121/spark-token/relay/constant"
	"github.com/summmer121/spark-token/relay/helper"
	"github.com/summmer121/spark-token/relaykit/types"
	"github.com/summmer121/spark-token/service"
	"github.com/summmer121/spark-token/service/guardrail"
	"github.com/summmer121/spark-token/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

func relayHandler(c *gin.Context, info *relaycommon.RelayInfo) *types.GatewayError {
	var err *types.GatewayError
	switch info.RelayMode {
	case relayconstant.RelayModeImagesGenerations, relayconstant.RelayModeImagesEdits:
		err = relay.ImageHelper(c, info)
	case relayconstant.RelayModeAudioSpeech:
		fallthrough
	case relayconstant.RelayModeAudioTranslation:
		fallthrough
	case relayconstant.RelayModeAudioTranscription:
		err = relay.AudioHelper(c, info)
	case relayconstant.RelayModeRerank:
		err = relay.RerankHelper(c, info)
	case relayconstant.RelayModeEmbeddings:
		err = relay.EmbeddingHelper(c, info)
	case relayconstant.RelayModeResponses, relayconstant.RelayModeResponsesCompact:
		err = relay.ResponsesHelper(c, info)
	case relayconstant.RelayModeAlphaSearch:
		err = relay.AlphaSearchHelper(c, info)
	case relayconstant.RelayModeToolsSearch, relayconstant.RelayModeToolsFetch:
		err = relay.DeepSeekToolsHelper(c, info)
	default:
		err = relay.TextHelper(c, info)
	}
	return err
}

func geminiRelayHandler(c *gin.Context, info *relaycommon.RelayInfo) *types.GatewayError {
	var err *types.GatewayError
	if strings.Contains(c.Request.URL.Path, "embed") {
		err = relay.GeminiEmbeddingHandler(c, info)
	} else {
		err = relay.GeminiHelper(c, info)
	}
	return err
}

func Relay(c *gin.Context, relayFormat types.RelayFormat) {

	requestId := c.GetString(common.RequestIdKey)
	//group := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
	//originalModel := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)

	var (
		gatewayError *types.GatewayError
		ws           *websocket.Conn
	)

	if relayFormat == types.RelayFormatOpenAIRealtime {
		var err error
		ws, err = upgrader.Upgrade(c.Writer, c.Request, nil)
		if err != nil {
			helper.WssError(c, ws, types.NewError(err, types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry()).ToOpenAIError())
			return
		}
		defer ws.Close()
	} else if service.RequestCaptureEnabled() {
		// Capture the client response for the request detail row. The wrapper
		// bounds what it buffers, so a long stream cannot grow without limit.
		// It is registered in the context now so the detail defer, which runs
		// first (defers are LIFO), reads the final buffer.
		capture := &responseCaptureWriter{ResponseWriter: c.Writer, limit: service.MaxCapturedResponseBodyBytes}
		c.Writer = capture
		c.Set(relayResponseCaptureKey, capture)
	}

	var relayInfo *relaycommon.RelayInfo
	defer func() {
		if gatewayError != nil {
			service.RecordRequestPolicyTermination(c, gatewayError)
			logger.LogError(c, common.LogText("relay error: %s", common.LocalLogPreview(gatewayError.Error())))
			gatewayError.SetMessage(common.MessageWithRequestId(gatewayError.Error(), requestId))
			upstreamURLs := common.UpstreamAddresses(c)
			if relayFormat != types.RelayFormatOpenAIRealtime && c.Writer.Written() &&
				strings.HasPrefix(c.Writer.Header().Get("Content-Type"), "text/event-stream") {
				if !c.GetBool("guardrail_stream_blocked") {
					helper.StreamErrorData(c, relayFormat, gatewayError)
				}
				if relayInfo != nil {
					recordRelayRequestDetail(c, relayInfo, gatewayError)
				}
				return
			}
			if relayFormat != types.RelayFormatOpenAIRealtime {
				c.Header("Content-Type", "application/json; charset=utf-8")
			}
			switch relayFormat {
			case types.RelayFormatOpenAIRealtime:
				helper.WssError(c, ws, gatewayError.ToOpenAIError(upstreamURLs...))
			case types.RelayFormatClaude:
				c.JSON(gatewayError.StatusCode, gin.H{
					"type":  "error",
					"error": gatewayError.ToClaudeError(upstreamURLs...),
				})
			default:
				c.JSON(gatewayError.StatusCode, gin.H{
					"error": gatewayError.ToOpenAIError(upstreamURLs...),
				})
			}
			// The error body is written now, so the detail row can capture it.
			if relayInfo != nil {
				recordRelayRequestDetail(c, relayInfo, gatewayError)
			}
		}
	}()

	// 模型安全围栏：输入阶段拦截/脱敏必须在解析请求之前处理原始 JSON。
	if relayFormat != types.RelayFormatOpenAIRealtime {
		if storage, bodyErr := common.GetBodyStorage(c); bodyErr == nil {
			if rawBody, rawErr := storage.Bytes(); rawErr == nil && len(rawBody) > 0 {
				guardRes := guardrail.GuardInput(c, rawBody)
				if guardRes.Blocked {
					gatewayError = types.NewErrorWithStatusCode(
						errors.New(guardRes.BlockMessage),
						types.ErrorCodeGuardrailBlocked,
						http.StatusForbidden,
						types.ErrOptionWithSkipRetry(),
					)
					return
				}
				if guardRes.Modified && len(guardRes.Body) > 0 {
					newStorage, createErr := common.CreateBodyStorage(guardRes.Body)
					if createErr != nil {
						gatewayError = types.NewErrorWithStatusCode(createErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
						return
					}
					c.Set(common.KeyBodyStorage, newStorage)
					c.Request.Body = io.NopCloser(newStorage)
					if c.Request.ContentLength > 0 {
						c.Request.ContentLength = int64(len(guardRes.Body))
					}
					_ = storage.Close()
				}
			}
		}
	}

	request, err := helper.GetAndValidateRequest(c, relayFormat)
	if err != nil {
		// Map "request body too large" to 413 so clients can handle it correctly
		if common.IsRequestBodyTooLargeError(err) || errors.Is(err, common.ErrRequestBodyTooLarge) {
			gatewayError = types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
		} else {
			gatewayError = types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
		}
		return
	}

	relayInfo, err = relaycommon.GenRelayInfo(c, relayFormat, request, ws)
	if err != nil {
		gatewayError = types.NewError(err, types.ErrorCodeGenRelayInfoFailed)
		return
	}

	defer func() {
		recovered := recover()
		resultErr := gatewayError
		if recovered != nil {
			resultErr = types.NewError(fmt.Errorf("relay panic: %v", recovered), types.ErrorCodeBadResponse)
		}
		if relayFormat != types.RelayFormatOpenAIRealtime {
			perfmetrics.RecordRelayResult(c.Request.Context(), relayInfo, resultErr)
		}
		// A failed request is recorded by the error defer above, after it
		// writes the error body; this defer runs first (defers are LIFO) and
		// would capture an empty response. Only the success path records here.
		if resultErr == nil && relayInfo != nil {
			recordRelayRequestDetail(c, relayInfo, nil)
		}
		if recovered != nil {
			panic(recovered)
		}
	}()

	generalSettings := operation_setting.GetGeneralSetting()
	if relayFormat == types.RelayFormatClaude && relayInfo.IsStream && generalSettings.PingIntervalEnabled {
		stopKeepAlive := helper.StartStreamKeepAlive(c, time.Duration(generalSettings.PingIntervalSeconds)*time.Second)
		defer stopKeepAlive()
	}

	// 分组模型权限校验：模型必须属于用户所在分组的模型清单
	if accessErr := service.EnforceGroupModelAccess(c, relayInfo); accessErr != nil {
		gatewayError = accessErr
		return
	}

	if gatewayError = relay.PrepareRequestBilling(c, relayInfo); gatewayError != nil {
		return
	}
	defer func() {
		gatewayError = relay.RefundFailedRequestBilling(c, relayInfo, gatewayError)
	}()
	// 套餐窗口/Token包/钱包校验放在 PrepareRequestBilling 之后，拿到 prompt/max_tokens 估算用于并发预占。
	defer service.ReleaseRequestBudget(c)
	if planErr := service.EnforcePlanQuota(c, relayInfo); planErr != nil {
		gatewayError = planErr
		return
	}

	retryParam := &service.RetryParam{
		Ctx:         c,
		TokenGroup:  relayInfo.TokenGroup,
		ModelName:   relayInfo.OriginModelName,
		RequestPath: common.NormalizeRelayPath(c.Request.URL.Path),
		Retry:       common.GetPointer(0),
	}
	relayInfo.RetryIndex = 0
	relayInfo.LastError = nil

	maxRetries := common.RetryTimes
	if route, routeErr := model.GetModelRouteByName(model.ResolveModelAlias(relayInfo.OriginModelName)); routeErr == nil && route != nil && route.Enabled {
		enabledTargets := 0
		for _, target := range route.Targets {
			if target.Enabled && target.ChannelId > 0 {
				enabledTargets++
			}
		}
		if enabledTargets-1 > maxRetries {
			maxRetries = enabledTargets - 1
		}
	}
	for ; retryParam.GetRetry() <= maxRetries; retryParam.IncreaseRetry() {
		relayInfo.StreamStatus = nil
		relayInfo.PerformanceBusinessRejection = false
		relayInfo.PerformanceOutputTokens = 0
		relayInfo.RetryIndex = retryParam.GetRetry()
		channel, channelErr := getChannel(c, relayInfo, retryParam)
		if channelErr != nil {
			logger.LogError(c, channelErr.Error())
			gatewayError = channelErr
			break
		}
		service.AppendUsedChannel(c, channel.Id)
		if billingErr := service.PrepareTieredBillingForSelectedGroup(c, relayInfo); billingErr != nil {
			gatewayError = billingErr
			break
		}

		bodyStorage, bodyErr := common.GetBodyStorage(c)
		if bodyErr != nil {
			// Ensure consistent 413 for oversized bodies even when error occurs later (e.g., retry path)
			if common.IsRequestBodyTooLargeError(bodyErr) || errors.Is(bodyErr, common.ErrRequestBodyTooLarge) {
				gatewayError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
			} else {
				gatewayError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
			}
			break
		}
		c.Request.Body = io.NopCloser(bodyStorage)

		origWriter := c.Writer
		var responseGuard *guardrail.ResponseGuard
		if relayFormat != types.RelayFormatOpenAIRealtime {
			guardMeta := guardrail.MetaFromContext(c, nil)
			if policies := guardrail.MatchingPolicies(guardMeta, "output"); len(policies) > 0 {
				responseGuard = guardrail.NewResponseGuard(origWriter, c, guardMeta, policies, relayFormat)
				c.Writer = responseGuard
			}
		}
		switch relayFormat {
		case types.RelayFormatOpenAIRealtime:
			gatewayError = relay.WssHelper(c, relayInfo)
		case types.RelayFormatClaude:
			gatewayError = relay.ClaudeHelper(c, relayInfo)
		case types.RelayFormatGemini:
			gatewayError = geminiRelayHandler(c, relayInfo)
		default:
			gatewayError = relayHandler(c, relayInfo)
		}
		if responseGuard != nil {
			c.Writer = origWriter
			if gatewayError == nil {
				if guardErr := responseGuard.FinishSuccess(); guardErr != nil {
					gatewayError = guardErr
					if responseGuard.StreamBlocked() {
						c.Set("guardrail_stream_blocked", true)
					}
					return
				}
			} else {
				responseGuard.Abort()
			}
		}

		if gatewayError == nil {
			service.MarkRequestPolicySuccess(c, relayInfo.StreamStatus)
			if targetId := c.GetInt("model_route_target_id"); targetId > 0 {
				model.RecordRouteTargetSuccess(targetId, routeTargetEventMeta(c))
			}
			if c.GetInt("model_route_id") > 0 && (c.GetBool("model_route_switched") || c.GetBool("model_route_cooldown_bypass")) {
				model.RecordModelRouteRequestSuccess(routeTargetEventMeta(c), c.GetBool("model_route_cooldown_bypass"))
			}
			relayInfo.LastError = nil
			return
		}

		gatewayError = service.NormalizeViolationFeeError(gatewayError)
		relayInfo.LastError = gatewayError

		decision := service.DecideRelayRetry(c, gatewayError, common.RetryTimes-retryParam.GetRetry())
		service.RecordPolicyFailure(c, channel.Id, gatewayError, decision)
		processChannelError(c, *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, common.GetContextKeyString(c, constant.ContextKeyChannelKey), channel.GetAutoBan()), gatewayError, relayInfo)

		if decision.Action != "retry" {
			break
		}
	}

	useChannel := c.GetStringSlice("use_channel")
	if len(useChannel) > 1 {
		retryLogStr := common.LogText("retry: %s", strings.Trim(strings.Join(strings.Fields(fmt.Sprint(useChannel)), "->"), "[]"))
		logger.LogInfo(c, retryLogStr)
	}
}

// CountClaudeTokens implements Anthropic's token-counting utility endpoint.
// It deliberately skips upstream generation and billing; callers use this
// endpoint to size prompts before creating a Message.
func CountClaudeTokens(c *gin.Context) {
	request, err := helper.GetAndValidateClaudeRequest(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"type": "error",
			"error": gin.H{
				"type":    "invalid_request_error",
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
			},
		})
		return
	}

	info := relaycommon.GenRelayInfoClaude(c, request)
	inputTokens, err := service.CountRequestToken(c, request.GetTokenCountMeta(), info)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"type": "error",
			"error": gin.H{
				"type":    "api_error",
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
			},
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{"input_tokens": inputTokens})
}

var upgrader = websocket.Upgrader{
	Subprotocols: []string{"realtime", "responses"}, // WS 握手支持的协议，如果有使用 Sec-WebSocket-Protocol，则必须在此声明对应的 Protocol
	CheckOrigin: func(r *http.Request) bool {
		return true // 允许跨域
	},
}

func getChannel(c *gin.Context, info *relaycommon.RelayInfo, retryParam *service.RetryParam) (*model.Channel, *types.GatewayError) {
	// 模型路由优先：对外模型名命中路由时，按策略直接选后端，忽略渠道自身的优先级/权重
	if routeChannel, handled, routeErr := pickChannelByModelRoute(c, info); handled {
		return routeChannel, routeErr
	}
	if info.ChannelMeta == nil {
		autoBan := c.GetBool("auto_ban")
		autoBanInt := 1
		if !autoBan {
			autoBanInt = 0
		}
		channel := &model.Channel{
			Id:      c.GetInt("channel_id"),
			Type:    c.GetInt("channel_type"),
			Name:    c.GetString("channel_name"),
			AutoBan: &autoBanInt,
		}
		service.RequestPolicy(c).BeginAttempt(channel, info.UsingGroup)
		return channel, nil
	}
	channel, selectGroup, err := service.CacheGetRandomSatisfiedChannel(retryParam)
	if err != nil {
		return nil, types.NewError(errors.New(i18n.T(c, i18n.MsgRelayRetryGetChannelFailed, map[string]any{"Group": selectGroup, "Model": info.OriginModelName, "Error": err.Error()})), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
	}
	if channel == nil {
		return nil, types.NewError(errors.New(i18n.T(c, i18n.MsgRelayRetryNoAvailableChannel, map[string]any{"Group": selectGroup, "Model": info.OriginModelName})), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
	}

	info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)

	service.RequestPolicy(c).BeginAttempt(channel, selectGroup)
	gatewayError := middleware.SetupContextForSelectedChannel(c, channel, info.OriginModelName)
	if gatewayError != nil {
		return nil, gatewayError
	}
	return channel, nil
}

func modelRouteRequestId(c *gin.Context) string {
	if id := c.GetString("model_route_request_id"); id != "" {
		return id
	}
	id := c.GetString(common.RequestIdKey)
	if id == "" {
		id = "mr-" + strconv.FormatInt(time.Now().UnixNano(), 10)
	}
	c.Set("model_route_request_id", id)
	return id
}

func routeTargetEventMeta(c *gin.Context) model.RouteTargetEventMeta {
	targetId := c.GetInt("model_route_target_id")
	return model.RouteTargetEventMeta{
		RequestId:     modelRouteRequestId(c),
		RouteId:       c.GetInt("model_route_id"),
		RouteName:     c.GetString("model_route_name"),
		TargetId:      targetId,
		Role:          c.GetString("model_route_target_role"),
		ChannelId:     c.GetInt("model_route_target_channel_id"),
		ChannelName:   c.GetString("model_route_target_channel_name"),
		UpstreamModel: c.GetString("model_route_target_upstream"),
	}
}

func processChannelError(c *gin.Context, channelError types.ChannelError, err *types.GatewayError, relayInfo *relaycommon.RelayInfo) {
	// 路由模型的后端失败计数：主备策略靠它决定是否降级到备用。
	// 按当前选中的路由后端（target id）计数，同一渠道上的不同模型互不影响。
	if relayInfo != nil {
		if targetId := c.GetInt("model_route_target_id"); targetId > 0 {
			meta := routeTargetEventMeta(c)
			statusCode := 0
			errorCode := ""
			errorMessage := ""
			if err != nil {
				statusCode = err.StatusCode
				errorCode = string(err.GetErrorCode())
				errorMessage = err.Error()
			}
			model.RecordRouteTargetFailure(
				targetId,
				c.GetInt("model_route_fail_threshold"),
				c.GetInt("model_route_cooldown_seconds"),
				meta,
				statusCode,
				errorCode,
				errorMessage,
			)
		}
	}
	service.ProcessChannelError(c, channelError, err, relayInfo)
}

func RelayNotImplemented(c *gin.Context) {
	err := types.OpenAIError{
		Message: "API not implemented",
		Type:    "gateway_error",
		Param:   "",
		Code:    "api_not_implemented",
	}
	c.JSON(http.StatusNotImplemented, gin.H{
		"error": err,
	})
}

func RelayNotFound(c *gin.Context) {
	// The web fallback may already have applied static-asset cache headers.
	// A missing API or asset can appear after an upgrade; never cache its 404.
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate, private, max-age=0")
	c.Header("Pragma", "no-cache")
	c.Header("Expires", "0")
	err := types.OpenAIError{
		Message: fmt.Sprintf("Invalid URL (%s %s)", c.Request.Method, c.Request.URL.Path),
		Type:    "invalid_request_error",
		Param:   "",
		Code:    "",
	}
	c.JSON(http.StatusNotFound, gin.H{
		"error": err,
	})
}

// pickChannelByModelRoute 命中「模型路由」时按策略选后端；选中的渠道不可用时依次兜底。
// handled=true 表示请求命中路由，路由无可用后端时直接返回错误，不再回落到普通渠道选择。
func pickChannelByModelRoute(c *gin.Context, info *relaycommon.RelayInfo) (*model.Channel, bool, *types.GatewayError) {
	if info == nil || info.OriginModelName == "" {
		return nil, false, nil
	}
	route, err := model.GetModelRouteByName(model.ResolveModelAlias(info.OriginModelName))
	if err != nil || route == nil || !route.Enabled {
		return nil, false, nil
	}
	requestId := modelRouteRequestId(c)
	c.Set("model_route_id", route.Id)
	c.Set("model_route_name", route.Name)
	c.Set("model_route_fail_threshold", route.EffectiveFailThreshold())
	c.Set("model_route_cooldown_seconds", route.EffectiveCooldownSeconds())
	// 重试时把 retry 序号混进 key：同一个 key 不会反复打到刚失败的那个后端
	stickyKey := strconv.Itoa(c.GetInt("token_id"))
	if info.RetryIndex > 0 {
		stickyKey = stickyKey + "#" + strconv.Itoa(info.RetryIndex)
	}
	ordered := model.OrderedRouteTargetsWithRequest(route, stickyKey, "", requestId)
	if len(ordered) == 0 {
		return nil, true, newModelRouteUnavailableError()
	}
	requestGroup := info.UsingGroup
	if requestGroup == "auto" {
		if value, ok := common.GetContextKey(c, constant.ContextKeyAutoGroup); ok {
			if selected, ok := value.(string); ok {
				requestGroup = selected
			}
		}
	}
	if !route.AllowsGroup(requestGroup) {
		return nil, true, newModelRouteUnavailableError()
	}

	// 按路由后端（target id）记录本次请求已试过的后端。
	// 不能用渠道 id：同一渠道上可能挂多个不同模型，主模型坏了应能换到同渠道的备用模型。
	tried := map[string]bool{}
	for _, id := range c.GetStringSlice("model_route_tried_targets") {
		tried[id] = true
	}
	prevTargetId := c.GetInt("model_route_target_id")
	prevRole := c.GetString("model_route_target_role")
	prevChannelId := c.GetInt("model_route_target_channel_id")
	prevChannelName := c.GetString("model_route_target_channel_name")
	prevUpstream := c.GetString("model_route_target_upstream")
	var channel *model.Channel
	var target model.ModelRouteTarget
	pick := func(skipTried bool) bool {
		for _, t := range ordered {
			if skipTried && tried[strconv.Itoa(t.Id)] {
				continue
			}
			ch, chErr := model.GetChannelById(t.ChannelId, true)
			if chErr != nil || ch == nil || ch.Status != common.ChannelStatusEnabled {
				continue
			}
			channel = ch
			target = t
			return true
		}
		return false
	}
	// 重试时优先换一个本次请求还没用过的后端；全部试过就停止，不重复撞已失败后端
	if len(tried) > 0 {
		if !pick(true) {
			return nil, true, newModelRouteUnavailableError()
		}
	} else if !pick(false) {
		return nil, true, newModelRouteUnavailableError()
	}

	c.Set("model_route_tried_targets", append(c.GetStringSlice("model_route_tried_targets"), strconv.Itoa(target.Id)))
	if prevTargetId > 0 && prevTargetId != target.Id {
		c.Set("model_route_switched", true)
		model.RecordModelRouteSwitch(
			requestId,
			route.Id,
			route.Name,
			model.RoleTarget{
				TargetId:      prevTargetId,
				Role:          prevRole,
				ChannelId:     prevChannelId,
				ChannelName:   prevChannelName,
				UpstreamModel: prevUpstream,
			},
			model.RoleTarget{
				TargetId:      target.Id,
				Role:          target.Role,
				ChannelId:     target.ChannelId,
				ChannelName:   channel.Name,
				UpstreamModel: target.UpstreamModel,
			},
		)
	}
	info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)
	service.RequestPolicy(c).BeginAttempt(channel, info.UsingGroup)
	if apiErr := middleware.SetupContextForSelectedChannel(c, channel, info.OriginModelName); apiErr != nil {
		return nil, true, apiErr
	}
	if route.Strategy == model.RouteStrategyFailover && target.Role == model.RouteTargetRoleBackup && prevTargetId == 0 {
		for _, candidate := range route.Targets {
			if candidate.Role != model.RouteTargetRoleBackup && candidate.Id != target.Id && model.RouteTargetCooling(candidate.Id) {
				if model.TryMarkRouteTargetCooldownBypass(candidate.Id) {
					c.Set("model_route_cooldown_bypass", true)
				}
				break
			}
		}
	}
	c.Set("model_route_target_id", target.Id)
	c.Set("model_route_target_role", target.Role)
	c.Set("model_route_target_channel_id", target.ChannelId)
	c.Set("model_route_target_channel_name", channel.Name)
	c.Set("model_route_target_upstream", target.UpstreamModel)
	// 路由 target 可能填的是渠道的模型别名，先沿目标渠道 model_mapping 解析出
	// 真正的上游模型名，再用于路由映射与计费身份。
	finalUpstream := channel.ResolveUpstreamModel(target.UpstreamModel)
	if finalUpstream == "" {
		finalUpstream = target.UpstreamModel
	}
	if finalUpstream != "" {
		info.BillingModelName = finalUpstream
	}
	if finalUpstream != "" && finalUpstream != info.OriginModelName {
		if raw, mErr := json.Marshal(map[string]string{info.OriginModelName: finalUpstream}); mErr == nil {
			c.Set("model_mapping", string(raw))
			common.SetContextKey(c, constant.ContextKeyChannelModelMapping, string(raw))
		}
	}
	return channel, true, nil
}

func newModelRouteUnavailableError() *types.GatewayError {
	return types.NewErrorWithStatusCode(
		errors.New("模型路由没有可用的后端"),
		types.ErrorCodeGetChannelFailed,
		http.StatusServiceUnavailable,
		types.ErrOptionWithSkipRetry(),
	)
}
