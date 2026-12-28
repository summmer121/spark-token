package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/summmer121/spark-token/model"
	"github.com/gin-gonic/gin"
)

// 模型路由：以对外模型名为主体，挂多个后端并设置策略。

func ListModelRoutes(c *gin.Context) {
	routes, err := model.ListModelRoutes()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": routes})
}

type modelRouteTargetPayload struct {
	ChannelId     int    `json:"channel_id"`
	UpstreamModel string `json:"upstream_model"`
	Role          string `json:"role"`
	Weight        int    `json:"weight"`
	SortOrder     int    `json:"sort_order"`
	Enabled       bool   `json:"enabled"`
}

type modelRoutePayload struct {
	Id              int                       `json:"id"`
	Name            string                    `json:"name"`
	Strategy        string                    `json:"strategy"`
	StickyWindow    int                       `json:"sticky_window"`
	FailThreshold   int                       `json:"fail_threshold"`
	CooldownSeconds int                       `json:"cooldown_seconds"`
	Enabled         bool                      `json:"enabled"`
	Remark          string                    `json:"remark"`
	Groups          []string                  `json:"groups"`
	Targets         []modelRouteTargetPayload `json:"targets"`
}

func SaveModelRoute(c *gin.Context) {
	var payload modelRoutePayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	route := model.ModelRoute{
		Id:              payload.Id,
		Name:            strings.TrimSpace(payload.Name),
		Strategy:        payload.Strategy,
		StickyWindow:    payload.StickyWindow,
		FailThreshold:   payload.FailThreshold,
		CooldownSeconds: payload.CooldownSeconds,
		Enabled:         payload.Enabled,
		Remark:          payload.Remark,
		Groups:          strings.Join(payload.Groups, ","),
	}
	for _, t := range payload.Targets {
		route.Targets = append(route.Targets, model.ModelRouteTarget{
			ChannelId:     t.ChannelId,
			UpstreamModel: strings.TrimSpace(t.UpstreamModel),
			Role:          t.Role,
			Weight:        t.Weight,
			SortOrder:     t.SortOrder,
			Enabled:       t.Enabled,
		})
	}
	if err := model.SaveModelRoute(&route); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": route})
}

func DeleteModelRoute(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	if err := model.DeleteModelRoute(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

type modelRouteTogglePayload struct {
	Enabled bool `json:"enabled"`
}

func ToggleModelRoute(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	var payload modelRouteTogglePayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if err := model.SetModelRouteEnabled(id, payload.Enabled); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

func ListModelRouteLogs(c *gin.Context) {
	routeId, _ := strconv.Atoi(c.Query("route_id"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))
	logs, err := model.ListModelRouteLogs(routeId, limit)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": logs})
}

// ---- 别名 ----

func ListModelAliases(c *gin.Context) {
	items, err := model.ListModelAliases()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": items})
}

func SaveModelAlias(c *gin.Context) {
	var payload model.ModelAlias
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if err := model.SaveModelAlias(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": payload})
}

func DeleteModelAlias(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	if err := model.DeleteModelAlias(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}
