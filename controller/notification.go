package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/console_setting"
	"github.com/gin-gonic/gin"
)

// ListNotifications 当前用户的站内通知（叠加包申请/审批结果等）。
func ListNotifications(c *gin.Context) {
	userId := c.GetInt("id")
	items, unread, err := model.ListNotifications(userId, 50)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{
		"items":  items,
		"unread": unread,
	}})
}

// MarkNotificationRead 标记通知已读：传 id 标记单条，传 all=true 全部已读。
func MarkNotificationRead(c *gin.Context) {
	var payload struct {
		Id  int  `json:"id"`
		All bool `json:"all"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	userId := c.GetInt("id")
	if payload.All {
		if err := model.MarkAllNotificationsRead(userId); err != nil {
			common.ApiError(c, err)
			return
		}
	} else if payload.Id > 0 {
		if err := model.MarkNotificationRead(userId, payload.Id); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}

// ListAnnouncements 平台通告时间线（所有登录用户可见）。
func ListAnnouncements(c *gin.Context) {
	list := console_setting.GetAnnouncements()
	if list == nil {
		list = []map[string]any{}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": list})
}

// SaveAnnouncement 发布一条平台通告（写入 console_setting.announcements 并启用公告面板）。
func SaveAnnouncement(c *gin.Context) {
	var payload struct {
		Content string `json:"content"`
		Extra   string `json:"extra"`
		Type    string `json:"type"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	content := strings.TrimSpace(payload.Content)
	if content == "" {
		common.ApiErrorT(c, "请填写公告内容")
		return
	}
	annType := strings.TrimSpace(payload.Type)
	switch annType {
	case "default", "ongoing", "success", "warning", "error":
	default:
		annType = "default"
	}
	now := time.Now()
	item := map[string]any{
		"id":          now.UnixNano(),
		"type":        annType,
		"content":     content,
		"extra":       strings.TrimSpace(payload.Extra),
		"publishDate": now.Format(time.RFC3339),
	}
	list := console_setting.GetAnnouncements()
	next := make([]map[string]any, 0, len(list)+1)
	next = append(next, item)
	next = append(next, list...)
	encoded, err := json.Marshal(next)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOption("console_setting.announcements", string(encoded)); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOption("console_setting.announcements_enabled", "true"); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "announcement.publish", map[string]any{"preview": common.LocalLogPreview(content)})
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": next})
}

// DeleteAnnouncement 按 id 删除一条平台通告。
func DeleteAnnouncement(c *gin.Context) {
	var payload struct {
		Id json.Number `json:"id"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	target := strings.TrimSpace(payload.Id.String())
	if target == "" {
		common.ApiErrorT(c, "缺少公告 ID")
		return
	}
	list := console_setting.GetAnnouncements()
	next := make([]map[string]any, 0, len(list))
	for _, item := range list {
		if fmt.Sprintf("%v", item["id"]) == target {
			continue
		}
		next = append(next, item)
	}
	encoded, err := json.Marshal(next)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOption("console_setting.announcements", string(encoded)); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}

// 保留一些编译引用，避免后续删除排序辅助时报未使用。
var _ = sort.Strings
var _ = strconv.Itoa
