package controller

import (
	"errors"
	"net/http"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/i18n"
	"github.com/summmer121/spark-token/middleware"
	"github.com/summmer121/spark-token/model"
	relaycommon "github.com/summmer121/spark-token/relay/common"
	relayconstant "github.com/summmer121/spark-token/relay/constant"
	"github.com/summmer121/spark-token/relay/helper"
	"github.com/summmer121/spark-token/relaykit/types"

	"github.com/gin-gonic/gin"
)

// playgroundRelay runs one request through the gateway using a throw-away token
// for the signed-in user, so the playground consumes that user's quota instead
// of asking for an API key in the browser.
func playgroundRelay(c *gin.Context, format types.RelayFormat) {
	var gatewayError *types.GatewayError

	defer func() {
		if gatewayError != nil {
			c.JSON(gatewayError.StatusCode, gin.H{
				"error": gatewayError.ToOpenAIError(common.UpstreamAddresses(c)...),
			})
		}
	}()

	useAccessToken := c.GetBool("use_access_token")
	if useAccessToken {
		gatewayError = types.NewError(errors.New(i18n.T(c, i18n.MsgRelayAccessTokenUnsupported)), types.ErrorCodeAccessDenied, types.ErrOptionWithSkipRetry())
		return
	}

	// The parser is format-specific: Responses and Claude need their own DTO,
	// and Relay parses the body again from the same reusable storage.
	request, parseErr := helper.GetAndValidateRequest(c, format)
	if parseErr != nil {
		gatewayError = types.NewError(parseErr, types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
		return
	}

	relayInfo, err := relaycommon.GenRelayInfo(c, format, request, nil)
	if err != nil {
		gatewayError = types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
		return
	}
	// Responses/Messages/Images 路由会提前把 URL 改写成 /v1/...，GenRelayInfo 依赖路径前缀判断会丢标志；
	// 此处显式标记会话测试，保证临时 Key(Id=0) 走与 /pg/chat/completions 一致的计费分支。
	relayInfo.IsPlayground = true

	userId := c.GetInt("id")

	// 会话测试同样按用户维度准入：账号禁用、未绑定分组或无可用套餐时拒绝。
	// /pg 路由中间件 RequireAvailablePlan 已校验过时直接复用结果，避免重复查库。
	if !c.GetBool("user_available_checked") {
		if available, reason, checkErr := model.CheckUserAvailableForAI(userId); checkErr != nil {
			gatewayError = types.NewError(checkErr, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
			return
		} else if !available {
			common.SysLog(common.LogText("playground rejected: user=%d reason=%s", userId, reason))
			gatewayError = types.NewErrorWithStatusCode(
				errors.New("无可用套餐"),
				types.ErrorCode("no_available_plan"),
				http.StatusForbidden,
				types.ErrOptionWithSkipRetry(),
			)
			return
		}
	}

	// Write user context to ensure acceptUnsetRatio is available
	userCache, err := model.GetUserCache(userId)
	if err != nil {
		gatewayError = types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
		return
	}
	userCache.WriteContext(c)

	// The synthetic token carries no quota of its own: the user's balance is the
	// thing that should be charged, so the per-token cap has to be lifted.
	tempToken := &model.Token{
		UserId:         userId,
		Name:           "平台测试",
		Group:          relayInfo.UsingGroup,
		UnlimitedQuota: true,
	}
	_ = middleware.SetupContextForToken(c, tempToken)
	if tempToken.Group != "" {
		relayInfo.TokenGroup = tempToken.Group
	}
	c.Set("is_playground", true)

	Relay(c, format)
}

func Playground(c *gin.Context) {
	playgroundRelay(c, types.RelayFormatOpenAI)
}

// PlaygroundResponses runs the Responses protocol from the 会话测试 window.
func PlaygroundResponses(c *gin.Context) {
	c.Request.URL.Path = "/v1/responses"
	c.Set("relay_mode", relayconstant.RelayModeResponses)
	playgroundRelay(c, types.RelayFormatOpenAIResponses)
}

// PlaygroundMessages runs the Anthropic Messages protocol from 会话测试.
func PlaygroundMessages(c *gin.Context) {
	c.Request.URL.Path = "/v1/messages"
	playgroundRelay(c, types.RelayFormatClaude)
}

// PlaygroundImage is the image half of the playground: same fake token, image
// relay format, so 生图测试 can use the channels configured in 渠道 instead of a
// key typed into the page.
// PlaygroundImageEdit is the 图片编辑 half: multipart with reference images.
func PlaygroundImageEdit(c *gin.Context) {
	c.Request.URL.Path = "/v1/images/edits"
	// The distributor cached the mode from /pg/...; the relay needs the image
	// edit mode to pick the multipart parser instead of the chat one.
	c.Set("relay_mode", relayconstant.RelayModeImagesEdits)
	started := time.Now()
	tee := &imageTeeWriter{ResponseWriter: c.Writer}
	c.Writer = tee
	playgroundRelay(c, types.RelayFormatOpenAIImage)
	saveImageTestTask(c, tee, time.Since(started))
}

func PlaygroundImage(c *gin.Context) {
	// Dispatch inside the relay follows the request path, and /pg/images/... is
	// not a path it knows, so it would fall back to the chat handler and reject
	// the image payload. Rewrite the path to the canonical one first; the relay
	// then behaves exactly like /v1/images/generations.
	c.Request.URL.Path = "/v1/images/generations"
	c.Set("relay_mode", relayconstant.RelayModeImagesGenerations)
	started := time.Now()
	tee := &imageTeeWriter{ResponseWriter: c.Writer}
	c.Writer = tee
	playgroundRelay(c, types.RelayFormatOpenAIImage)
	// The client already has its response; keep a copy as a history task.
	saveImageTestTask(c, tee, time.Since(started))
}
