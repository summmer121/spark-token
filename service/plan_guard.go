package service

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

// ErrorCodeInsufficientPlanQuota 是套餐窗口用尽的错误码，
// 客户端可以据此提示"套餐余额不足"。
const ErrorCodeInsufficientPlanQuota types.ErrorCode = "insufficient_plan_quota"

func humanTokens(value int64) string {
	switch {
	case value >= 1_000_000_000:
		return fmt.Sprintf("%.2fB", float64(value)/1_000_000_000)
	case value >= 1_000_000:
		return fmt.Sprintf("%.2fM", float64(value)/1_000_000)
	case value >= 1_000:
		return fmt.Sprintf("%.1fK", float64(value)/1_000)
	}
	return fmt.Sprintf("%d", value)
}

func planWindowLabel(kind string) string {
	switch kind {
	case model.PlanWindow5h:
		return "5 小时"
	case model.PlanWindow1d:
		return "1 天"
	case model.PlanWindow7d:
		return "7 天"
	case model.PlanWindow30d:
		return "30 天"
	}
	return kind
}

// EnforcePlanQuota 在转发前检查密钥的套餐窗口；超限直接拒绝（用户指定策略）。
// 没有绑定套餐时直接放行，走钱包余额。
func EnforcePlanQuota(c *gin.Context, relayInfo *relaycommon.RelayInfo) *types.NewAPIError {
	if relayInfo == nil || relayInfo.IsPlayground || relayInfo.TokenId <= 0 {
		return nil
	}
	usingGroup := relayInfo.UsingGroup
	if usingGroup == "auto" {
		if value, ok := common.GetContextKey(c, constant.ContextKeyAutoGroup); ok {
			if selected, ok := value.(string); ok && selected != "" {
				usingGroup = selected
				relayInfo.UsingGroup = selected
			}
		}
	}
	err := model.CheckPlanQuota(relayInfo.TokenId, relayInfo.OriginModelName, usingGroup)
	if err == nil {
		return nil
	}

	var quotaErr *model.PlanQuotaError
	if !errors.As(err, &quotaErr) {
		common.SysError("plan quota check failed: " + err.Error())
		return nil
	}
	// 统计超限拒绝次数（报表用）
	model.RecordPlanBlocked(relayInfo.TokenId)
	tokenLabel := fmt.Sprintf("#%d", relayInfo.TokenId)
	if token, tokenErr := model.GetTokenByIds(relayInfo.TokenId, relayInfo.UserId); tokenErr == nil && token != nil && token.Name != "" {
		tokenLabel = token.Name
	}
	common.SysLog(fmt.Sprintf("plan blocked: token=%s(%d) window=%s used=%d limit=%d", tokenLabel, relayInfo.TokenId, quotaErr.Window, quotaErr.Used, quotaErr.Limit))
	model.RecordPlanBlockLog(relayInfo.TokenId, tokenLabel, quotaErr.PlanTitle, quotaErr.Window, relayInfo.OriginModelName, quotaErr.Used, quotaErr.Limit)

	message := fmt.Sprintf(
		"套餐额度已耗尽（密钥：%s）：%s 窗口已用 %s / %s（超出 %s），将于 %s 重置；请等待重置或联系管理员调整套餐",
		tokenLabel,
		planWindowLabel(quotaErr.Window),
		humanTokens(quotaErr.Used),
		humanTokens(quotaErr.Limit),
		humanTokens(quotaErr.Used-quotaErr.Limit),
		quotaErr.ResetHint,
	)
	apiErr := types.NewErrorWithStatusCode(
		errors.New(message),
		ErrorCodeInsufficientPlanQuota,
		http.StatusTooManyRequests,
		types.ErrOptionWithSkipRetry(),
	)
	c.Header("X-Plan-Blocked-Window", quotaErr.Window)
	c.Header("X-Plan-Window-Used", fmt.Sprintf("%d", quotaErr.Used))
	c.Header("X-Plan-Window-Limit", fmt.Sprintf("%d", quotaErr.Limit))
	return apiErr
}
