package controller

import (
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/model"
)

// GetPlanUsageReport 套餐用量报表：区间内每个 key 的套餐消耗 + 按天趋势。
func GetPlanUsageReport(c *gin.Context) {
	endTs, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)
	startTs, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	if endTs <= 0 {
		endTs = time.Now().Unix()
	}
	if startTs <= 0 {
		startTs = endTs - 7*24*3600
	}
	if startTs > endTs {
		startTs, endTs = endTs, startTs
	}
	planId, _ := strconv.Atoi(c.Query("plan_id"))
	keyword := c.Query("keyword")

	rows, err := model.GetPlanUsageReport(startTs, endTs, planId, keyword)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	daily, err := model.GetPlanUsageDaily(startTs, endTs, planId)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}

	dailyByKey, err := model.GetPlanUsageDailyByKey(startTs, endTs, planId)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}

	var tokens, requests, blocked int64
	for _, row := range rows {
		tokens += row.Tokens
		requests += row.Requests
		blocked += row.Blocked
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"totals": gin.H{
				"tokens":   tokens,
				"requests": requests,
				"keys":     len(rows),
				"blocked":  blocked,
			},
			"rows":         rows,
			"daily":        daily,
			"daily_by_key": dailyByKey,
		},
	})
}

// GetPlanQuotaOverview 管理端额度总览：所有生效订阅的四窗口用量。
func GetPlanQuotaOverview(c *gin.Context) {
	rows, err := model.ListActiveSubscriptionsWithUsage()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": rows})
}

// GetBillingOverview 管理端统一计费总览（套餐窗口 / Token 包 / 钱包余额）。
func GetBillingOverview(c *gin.Context) {
	overview, err := model.GetBillingOverview()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": overview})
}

// GetSubscriptionDetails 管理端订阅明细。
func GetSubscriptionDetails(c *gin.Context) {
	var status *int
	if raw := c.Query("status"); raw != "" {
		if value, err := strconv.Atoi(raw); err == nil {
			status = &value
		}
	}
	rows, err := model.ListSubscriptionDetails(status)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": rows})
}

// ResetPlanSubscription 重置某个订阅的流量用量。
func ResetPlanSubscription(c *gin.Context) {
	var payload struct {
		Id int `json:"id"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil || payload.Id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "参数错误"})
		return
	}
	exists, err := model.SubscriptionExists(payload.Id)
	if err != nil || !exists {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "订阅不存在"})
		return
	}
	var sub model.Subscription
	if err := model.DB.First(&sub, payload.Id).Error; err == nil && sub.UserId > 0 {
		if target, uerr := model.GetUserForAdmin(sub.UserId); uerr == nil && !canManageTargetRole(c.GetInt("role"), target.Role) {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "无权重置同级或更高级别账号的套餐用量"})
			return
		}
	}
	if err := model.ResetSubscriptionUsage(payload.Id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}

// GetPlanBlockLogs 最近的超限拒绝记录。
func GetPlanBlockLogs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	rows, err := model.ListPlanBlockLogs(limit)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": rows})
}
