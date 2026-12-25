package service

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
	"github.com/summmer121/spark-token/model"
	relaycommon "github.com/summmer121/spark-token/relay/common"
	"github.com/summmer121/spark-token/relaykit/types"
)

// ErrorCodeInsufficientPlanQuota 是套餐窗口用尽的错误码，
// 客户端可以据此提示"套餐余额不足"。
const ErrorCodeInsufficientPlanQuota types.ErrorCode = "insufficient_plan_quota"

const ErrorCodeInsufficientTokenPack types.ErrorCode = "insufficient_token_pack"
const ErrorCodeInsufficientWallet types.ErrorCode = "insufficient_wallet_balance"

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
func EnforcePlanQuota(c *gin.Context, relayInfo *relaycommon.RelayInfo) *types.GatewayError {
	if relayInfo == nil {
		return nil
	}
	// 平台管理员不受套餐 / 限量规则限制
	if relayInfo.UserId > 0 && model.IsAdmin(relayInfo.UserId) {
		return nil
	}
	// 会话测试使用临时 Key（Id=0），同样按用户当前生效订阅校验窗口与累计用量。
	if relayInfo.IsPlayground {
		group := relayInfo.UsingGroup
		if group == "" {
			group = common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
		}
		if quotaErr := model.CheckPlanQuotaForUser(relayInfo.UserId, relayInfo.OriginModelName, group); quotaErr != nil {
			var message string
			if quotaErr.Window == "wallet" {
				message = fmt.Sprintf("套餐钱包余额已耗尽（会话测试）：已用 %s / 额度 %s；%s",
					humanWalletBalance(quotaErr.Used), humanWalletBalance(quotaErr.Limit), quotaErr.ResetHint)
			} else {
				message = fmt.Sprintf("套餐额度已耗尽（会话测试）：%s 窗口已用 %s / %s，将于 %s 重置",
					planWindowLabel(quotaErr.Window), humanTokens(quotaErr.Used), humanTokens(quotaErr.Limit), quotaErr.ResetHint)
			}
			return types.NewErrorWithStatusCode(errors.New(message), ErrorCodeInsufficientPlanQuota, http.StatusTooManyRequests, types.ErrOptionWithSkipRetry())
		}
		return nil
	}
	if relayInfo.TokenId <= 0 {
		return nil
	}
	token, tokenErr := model.GetTokenById(relayInfo.TokenId)
	if tokenErr == nil && token != nil {
		switch model.NormalizeBillingMode(token.BillingMode) {
		case model.BillingModeTokenPack:
			return enforceTokenPackQuota(c, relayInfo, token)
		case model.BillingModeWallet:
			return enforceWalletBalance(c, relayInfo, token)
		}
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
	// 套餐窗口用尽但用户还有「用户级 token 叠加包」额度时：放行并把本次用量记到叠加包上。
	if model.UserPackRemaining(relayInfo.UserId) > 0 {
		common.SetContextKey(c, constant.ContextKeyUserPackPaid, true)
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

	var message string
	if quotaErr.Window == "wallet" {
		rate := common.QuotaPerUnit
		if rate <= 0 {
			rate = 500000
		}
		message = fmt.Sprintf(
			"套餐钱包余额已耗尽（密钥：%s）：已用 $%.2f / 额度 $%.2f；%s",
			tokenLabel,
			float64(quotaErr.Used)/rate,
			float64(quotaErr.Limit)/rate,
			quotaErr.ResetHint,
		)
	} else {
		message = fmt.Sprintf(
			"套餐额度已耗尽（密钥：%s）：%s 窗口已用 %s / %s（超出 %s），将于 %s 重置；请等待重置或联系管理员调整套餐",
			tokenLabel,
			planWindowLabel(quotaErr.Window),
			humanTokens(quotaErr.Used),
			humanTokens(quotaErr.Limit),
			humanTokens(quotaErr.Used-quotaErr.Limit),
			quotaErr.ResetHint,
		)
	}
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

func enforceTokenPackQuota(c *gin.Context, relayInfo *relaycommon.RelayInfo, token *model.Token) *types.GatewayError {
	if token.TokenPackTotal > 0 && token.TokenPackUsed < token.TokenPackTotal {
		return nil
	}
	tokenLabel := fmt.Sprintf("#%d", token.Id)
	if token.Name != "" {
		tokenLabel = token.Name
	}
	model.RecordPlanBlockLog(token.Id, tokenLabel, "一次性Token包", "token_pack", relayInfo.OriginModelName, token.TokenPackUsed, token.TokenPackTotal)
	message := fmt.Sprintf(
		"一次性Token包已用完（密钥：%s）：已用 %s / %s；请联系管理员补充或切换计费模式",
		tokenLabel,
		humanTokens(token.TokenPackUsed),
		humanTokens(token.TokenPackTotal),
	)
	apiErr := types.NewErrorWithStatusCode(
		errors.New(message),
		ErrorCodeInsufficientTokenPack,
		http.StatusTooManyRequests,
		types.ErrOptionWithSkipRetry(),
	)
	c.Header("X-Token-Pack-Used", fmt.Sprintf("%d", token.TokenPackUsed))
	c.Header("X-Token-Pack-Limit", fmt.Sprintf("%d", token.TokenPackTotal))
	return apiErr
}

func enforceWalletBalance(c *gin.Context, relayInfo *relaycommon.RelayInfo, token *model.Token) *types.GatewayError {
	if token.WalletBalance > 0 {
		return nil
	}
	tokenLabel := fmt.Sprintf("#%d", token.Id)
	if token.Name != "" {
		tokenLabel = token.Name
	}
	model.RecordPlanBlockLog(token.Id, tokenLabel, "钱包余额", "wallet", relayInfo.OriginModelName, 0, token.WalletBalance)
	message := fmt.Sprintf(
		"钱包余额不足（密钥：%s）：当前余额 %s，请联系管理员充值或切换计费模式",
		tokenLabel,
		humanWalletBalance(token.WalletBalance),
	)
	apiErr := types.NewErrorWithStatusCode(
		errors.New(message),
		ErrorCodeInsufficientWallet,
		http.StatusPaymentRequired,
		types.ErrOptionWithSkipRetry(),
	)
	c.Header("X-Wallet-Balance", fmt.Sprintf("%d", token.WalletBalance))
	return apiErr
}

func humanWalletBalance(balance int64) string {
	if common.QuotaPerUnit <= 0 {
		return fmt.Sprintf("%d", balance)
	}
	return fmt.Sprintf("$%.4f", float64(balance)/common.QuotaPerUnit)
}
