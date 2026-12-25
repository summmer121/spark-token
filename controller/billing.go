package controller

import (
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

func activePlanBillingWindow(tokenId int) (limit int64, used int64, endAt int64, ok bool) {
	if tokenId <= 0 {
		return 0, 0, 0, false
	}
	sub, plan, err := model.GetActiveSubscriptionByToken(tokenId)
	if err != nil || sub == nil || plan == nil {
		return 0, 0, 0, false
	}
	windows := model.PlanUsageSummary(sub, plan)
	for _, kind := range []string{"30d", "7d", "1d", "5h"} {
		for _, window := range windows {
			if window.Kind == kind && window.Limit > 0 {
				return window.Limit, window.Used, sub.EndAt, true
			}
		}
	}
	return 0, 0, sub.EndAt, true
}

func GetSubscription(c *gin.Context) {
	remainQuota := 0
	usedQuota := 0
	expiredTime := int64(0)
	tokenId := c.GetInt("token_id")
	if tokenId > 0 && common.DisplayTokenStatEnabled {
		if token, err := model.GetTokenById(tokenId); err == nil && token != nil {
			expiredTime = token.ExpiredTime
		}
	}
	if tokenId > 0 {
		if limit, used, endAt, ok := activePlanBillingWindow(tokenId); ok {
			remainQuota = int(max(0, limit-used))
			usedQuota = int(used)
			expiredTime = endAt
		}
	}
	if expiredTime <= 0 {
		expiredTime = 0
	}
	if remainQuota < 0 {
		remainQuota = 0
	}
	if usedQuota < 0 {
		usedQuota = 0
	}
	quota := remainQuota + usedQuota
	amount := float64(quota)
	switch operation_setting.GetQuotaDisplayType() {
	case operation_setting.QuotaDisplayTypeCNY:
		amount = amount / common.QuotaPerUnit * operation_setting.USDExchangeRate
	case operation_setting.QuotaDisplayTypeTokens:
	default:
		amount = amount / common.QuotaPerUnit
	}
	subscription := OpenAISubscriptionResponse{
		Object:             "billing_subscription",
		HasPaymentMethod:   true,
		SoftLimitUSD:       amount,
		HardLimitUSD:       amount,
		SystemHardLimitUSD: amount,
		AccessUntil:        expiredTime,
	}
	c.JSON(200, subscription)
}

func GetUsage(c *gin.Context) {
	quota := 0
	if tokenId := c.GetInt("token_id"); tokenId > 0 {
		if limit, used, _, ok := activePlanBillingWindow(tokenId); ok && limit > 0 {
			quota = int(used)
		}
	}
	amount := float64(quota)
	switch operation_setting.GetQuotaDisplayType() {
	case operation_setting.QuotaDisplayTypeCNY:
		amount = amount / common.QuotaPerUnit * operation_setting.USDExchangeRate
	case operation_setting.QuotaDisplayTypeTokens:
	default:
		amount = amount / common.QuotaPerUnit
	}
	usage := OpenAIUsageResponse{
		Object:     "list",
		TotalUsage: amount * 100,
	}
	c.JSON(200, usage)
}
