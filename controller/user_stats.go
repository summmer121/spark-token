package controller

import (
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

// GetMyUsageSummary 普通用户用量监控：今天 / 最近 7 天 / 最近 30 天 token 用量 + 模型分布。
func GetMyUsageSummary(c *gin.Context) {
	summary, err := model.GetUserUsageSummary(c.GetInt("id"), common.GetTimestamp())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, summary)
}

// GetMyPlanStatus 普通用户查看自己名下所有 key 的套餐/计费状态与叠加包余额。
func GetMyPlanStatus(c *gin.Context) {
	userId := c.GetInt("id")
	var tokens []model.Token
	if err := model.DB.Where("user_id = ?", userId).Order("id asc").Find(&tokens).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	// 用户级计费状态下所有密钥共享同一份快照，避免逐密钥重复查库。
	billingSnapshot := model.GetUserBillingStatus(userId)
	items := make([]gin.H, 0, len(tokens))
	for i := range tokens {
		token := tokens[i]
		items = append(items, gin.H{
			"token_id":     token.Id,
			"token_name":   token.Name,
			"token_status": token.Status,
			"group":        token.Group,
			"snapshot":     billingSnapshot,
		})
	}
	var user model.User
	_ = model.DB.Select("id", "billing_mode", "pack_total", "pack_used").First(&user, userId).Error
	remaining := user.PackTotal - user.PackUsed
	if remaining < 0 {
		remaining = 0
	}
	common.ApiSuccess(c, gin.H{
		"items":          items,
		"billing":        billingSnapshot,
		"pack_total":     user.PackTotal,
		"pack_used":      user.PackUsed,
		"pack_remaining": remaining,
	})
}

// GetMyUsageInsights 普通用户用量洞察（按天用量 / 上下文分布 / TTFT 延迟 / 模型维度）。
func GetMyUsageInsights(c *gin.Context) {
	days, _ := strconv.Atoi(c.Query("days"))
	if days <= 0 || days > 180 {
		days = 30
	}
	data, err := model.GetUserUsageInsights(c.GetInt("id"), days, common.GetTimestamp())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, data)
}
