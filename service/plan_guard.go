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

const budgetReservationsContextKey = "budget_reservations"

func addRequestReservation(c *gin.Context, key string, amount int64) {
	if c == nil || key == "" || amount <= 0 {
		return
	}
	res := model.AddBudgetReservation(key, amount)
	if res.Amount <= 0 {
		return
	}
	list, _ := c.Get(budgetReservationsContextKey)
	reservations, _ := list.([]model.BudgetReservation)
	reservations = append(reservations, res)
	c.Set(budgetReservationsContextKey, reservations)
}

// ReleaseRequestBudget 释放当前请求在准入阶段预占的套餐/Token包/钱包额度。
// 在请求结束（成功记账或失败回滚）后调用。
func ReleaseRequestBudget(c *gin.Context) {
	if c == nil {
		return
	}
	list, ok := c.Get(budgetReservationsContextKey)
	if !ok {
		return
	}
	reservations, _ := list.([]model.BudgetReservation)
	for _, r := range reservations {
		model.ReleaseBudgetReservation(r)
	}
	c.Set(budgetReservationsContextKey, nil)
}

func estimateRequestTokens(info *relaycommon.RelayInfo) int64 {
	if info == nil {
		return 0
	}
	prompt := int64(info.GetEstimatePromptTokens())
	maxOut := int64(0)
	if info.Request != nil {
		meta := info.Request.GetTokenCountMeta()
		if meta.MaxTokens > 0 {
			maxOut = int64(meta.MaxTokens)
		}
	}
	if maxOut <= 0 {
		maxOut = 1024
	}
	if prompt < 0 {
		prompt = 0
	}
	return prompt + maxOut
}

func estimateRequestQuota(info *relaycommon.RelayInfo) int64 {
	if info == nil {
		return 0
	}
	quota := int64(info.PriceData.QuotaToPreConsume)
	if quota <= 0 {
		quota = 1
	}
	return quota
}

func planScopeGatewayError(quotaErr *model.PlanQuotaError) *types.GatewayError {
	message := quotaErr.ResetHint
	if message == "" {
		message = "当前请求不在套餐适用范围内"
	}
	if quotaErr.PlanTitle != "" {
		message = fmt.Sprintf("套餐「%s」不适用：%s", quotaErr.PlanTitle, message)
	}
	return types.NewErrorWithStatusCode(errors.New(message), types.ErrorCodeAccessDenied, http.StatusForbidden, types.ErrOptionWithSkipRetry())
}

func isPlanScopeWindow(window string) bool {
	return window == model.PlanScopeGroup || window == model.PlanScopeModel
}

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
	estimateTokens := estimateRequestTokens(relayInfo)
	billingMode := model.BillingModePlan
	var billingUser *model.User
	if u, uErr := model.GetUserById(relayInfo.UserId, false); uErr == nil && u != nil {
		billingUser = u
		billingMode = model.UserBillingMode(u)
	}
	// 用户级 Token 包 / 钱包余额模式：不依赖套餐，所有密钥共享用户余额
	if billingMode == model.BillingModeTokenPack && billingUser != nil {
		promptEst := int(relayInfo.GetEstimatePromptTokens())
		outEst := int(estimateTokens) - promptEst
		if outEst < 0 {
			outEst = 0
		}
		estimate := model.WeightedTokenUsage(promptEst, outEst, 0, billingUser.TokenPackCacheRatio)
		if estimate <= 0 {
			estimate = estimateTokens
		}
		addRequestReservation(c, model.UserPackReserveKey(relayInfo.UserId), estimate)
		reserved := model.ReservedBudget(model.UserPackReserveKey(relayInfo.UserId))
		if billingUser.PackTotal > 0 && billingUser.PackUsed+reserved < billingUser.PackTotal {
			return nil
		}
		ReleaseRequestBudget(c)
		usedWithReserved := billingUser.PackUsed + reserved
		tokenLabel := fmt.Sprintf("#%d", relayInfo.TokenId)
		if token, tokenErr := model.GetTokenByIds(relayInfo.TokenId, relayInfo.UserId); tokenErr == nil && token != nil && token.Name != "" {
			tokenLabel = token.Name
		}
		model.RecordPlanBlocked(relayInfo.TokenId)
		model.RecordPlanBlockLog(relayInfo.TokenId, tokenLabel, "用户Token包", "token_pack", relayInfo.OriginModelName, usedWithReserved, billingUser.PackTotal)
		message := fmt.Sprintf(
			"Token包额度已用完（用户账户，密钥：%s）：已用 %s / %s；请联系管理员补充或切换计费模式",
			tokenLabel,
			humanTokens(usedWithReserved),
			humanTokens(billingUser.PackTotal),
		)
		c.Header("X-Token-Pack-Used", fmt.Sprintf("%d", usedWithReserved))
		c.Header("X-Token-Pack-Total", fmt.Sprintf("%d", billingUser.PackTotal))
		return types.NewErrorWithStatusCode(errors.New(message), ErrorCodeInsufficientPlanQuota, http.StatusTooManyRequests, types.ErrOptionWithSkipRetry())
	}
	if billingMode == model.BillingModeWallet && billingUser != nil {
		addRequestReservation(c, model.UserWalletReserveKey(relayInfo.UserId), estimateRequestQuota(relayInfo))
		reserved := model.ReservedBudget(model.UserWalletReserveKey(relayInfo.UserId))
		if billingUser.WalletBalance > reserved {
			return nil
		}
		ReleaseRequestBudget(c)
		available := billingUser.WalletBalance - reserved
		if available < 0 {
			available = 0
		}
		tokenLabel := fmt.Sprintf("#%d", relayInfo.TokenId)
		if token, tokenErr := model.GetTokenByIds(relayInfo.TokenId, relayInfo.UserId); tokenErr == nil && token != nil && token.Name != "" {
			tokenLabel = token.Name
		}
		model.RecordPlanBlocked(relayInfo.TokenId)
		model.RecordPlanBlockLog(relayInfo.TokenId, tokenLabel, "用户钱包余额", "wallet", relayInfo.OriginModelName, 0, billingUser.WalletBalance)
		message := fmt.Sprintf(
			"钱包余额不足（用户账户，密钥：%s）：当前可用余额 %s，请联系管理员充值或切换计费模式",
			tokenLabel,
			humanWalletBalance(available),
		)
		c.Header("X-Wallet-Balance", fmt.Sprintf("%d", billingUser.WalletBalance))
		return types.NewErrorWithStatusCode(errors.New(message), ErrorCodeInsufficientWallet, http.StatusPaymentRequired, types.ErrOptionWithSkipRetry())
	}
	// 会话测试使用临时 Key（Id=0），同样按用户当前生效订阅校验窗口与累计用量。
	if relayInfo.IsPlayground {
		group := relayInfo.UsingGroup
		if group == "" {
			group = common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
		}
		sub, plan, subErr := model.GetActiveSubscriptionByUser(relayInfo.UserId)
		if subErr == nil && sub != nil && plan != nil {
			if model.NormalizePlanBillingType(plan.BillingType) == model.PlanBillingWallet {
				addRequestReservation(c, model.PlanWalletReserveKey(sub.Id), estimateRequestQuota(relayInfo))
			} else {
				addRequestReservation(c, model.PlanTokensReserveKey(sub.Id), estimateTokens)
			}
			c.Set("plan_subscription_id", sub.Id)
		}
		if quotaErr := model.CheckPlanQuotaForUser(relayInfo.UserId, relayInfo.OriginModelName, group); quotaErr != nil {
			if isPlanScopeWindow(quotaErr.Window) {
				ReleaseRequestBudget(c)
				return planScopeGatewayError(quotaErr)
			}
			ReleaseRequestBudget(c)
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
	usingGroup := relayInfo.UsingGroup
	if usingGroup == "auto" {
		if value, ok := common.GetContextKey(c, constant.ContextKeyAutoGroup); ok {
			if selected, ok := value.(string); ok && selected != "" {
				usingGroup = selected
				relayInfo.UsingGroup = selected
			}
		}
	}
	if relayInfo.TokenId > 0 {
		if sub, plan, subErr := model.GetActiveSubscriptionByToken(relayInfo.TokenId); subErr == nil && sub != nil && plan != nil {
			if model.NormalizePlanBillingType(plan.BillingType) == model.PlanBillingWallet {
				addRequestReservation(c, model.PlanWalletReserveKey(sub.Id), estimateRequestQuota(relayInfo))
			} else {
				addRequestReservation(c, model.PlanTokensReserveKey(sub.Id), estimateTokens)
			}
			c.Set("plan_subscription_id", sub.Id)
		}
	}
	err := model.CheckPlanQuota(relayInfo.TokenId, relayInfo.OriginModelName, usingGroup)
	if err == nil {
		return nil
	}

	var quotaErr *model.PlanQuotaError
	if !errors.As(err, &quotaErr) {
		common.SysError("plan quota check failed: " + err.Error())
		ReleaseRequestBudget(c)
		return nil
	}
	// 套餐窗口用尽但用户还有「用户级 token 叠加包」额度时：放行并把本次用量记到叠加包上。
	if quotaErr.Window != model.PlanScopeGroup && quotaErr.Window != model.PlanScopeModel && model.UserPackRemaining(relayInfo.UserId) > 0 {
		ReleaseRequestBudget(c)
		remaining := model.UserPackRemaining(relayInfo.UserId) - model.ReservedBudget(model.UserPackReserveKey(relayInfo.UserId))
		if remaining > 0 {
			addRequestReservation(c, model.UserPackReserveKey(relayInfo.UserId), min(estimateTokens, remaining))
			common.SetContextKey(c, constant.ContextKeyUserPackPaid, true)
			return nil
		}
	}
	ReleaseRequestBudget(c)
	if isPlanScopeWindow(quotaErr.Window) {
		return planScopeGatewayError(quotaErr)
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
	reserved := model.ReservedBudget(model.TokenPackReserveKey(token.Id))
	if token.TokenPackTotal > 0 && token.TokenPackUsed+reserved < token.TokenPackTotal {
		return nil
	}
	tokenLabel := fmt.Sprintf("#%d", token.Id)
	if token.Name != "" {
		tokenLabel = token.Name
	}
	usedWithReserved := token.TokenPackUsed + reserved
	model.RecordPlanBlockLog(token.Id, tokenLabel, "一次性Token包", "token_pack", relayInfo.OriginModelName, usedWithReserved, token.TokenPackTotal)
	message := fmt.Sprintf(
		"一次性Token包已用完（密钥：%s）：已用 %s / %s；请联系管理员补充或切换计费模式",
		tokenLabel,
		humanTokens(usedWithReserved),
		humanTokens(token.TokenPackTotal),
	)
	apiErr := types.NewErrorWithStatusCode(
		errors.New(message),
		ErrorCodeInsufficientTokenPack,
		http.StatusTooManyRequests,
		types.ErrOptionWithSkipRetry(),
	)
	c.Header("X-Token-Pack-Used", fmt.Sprintf("%d", usedWithReserved))
	c.Header("X-Token-Pack-Limit", fmt.Sprintf("%d", token.TokenPackTotal))
	return apiErr
}

func enforceWalletBalance(c *gin.Context, relayInfo *relaycommon.RelayInfo, token *model.Token) *types.GatewayError {
	reserved := model.ReservedBudget(model.TokenWalletReserveKey(token.Id))
	if token.WalletBalance > reserved {
		return nil
	}
	tokenLabel := fmt.Sprintf("#%d", token.Id)
	if token.Name != "" {
		tokenLabel = token.Name
	}
	available := token.WalletBalance - reserved
	if available < 0 {
		available = 0
	}
	model.RecordPlanBlockLog(token.Id, tokenLabel, "钱包余额", "wallet", relayInfo.OriginModelName, 0, token.WalletBalance)
	message := fmt.Sprintf(
		"钱包余额不足（密钥：%s）：当前可用余额 %s，请联系管理员充值或切换计费模式",
		tokenLabel,
		humanWalletBalance(available),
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
