package controller

import (
	"net/http"
	"sort"
	"strconv"

	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

// 独立分组管理：分组是「模型 → 分组归属」的独立实体，与渠道解耦。

func ListModelGroups(c *gin.Context) {
	groups, err := model.ListModelGroups()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	// 一并返回全量可用模型名，供前端在编辑分组时选择归属模型。
	candidates := model.GetEnabledModels()
	channels, _ := model.GetChannelModelInfos()
	if channels == nil {
		channels = []model.ChannelModelInfo{}
	}
	// 现有分组（GroupRatio 已登记的分组名），让分组管理界面能显示系统现有分组。
	groupNames := make([]string, 0)
	if ratio := ratio_setting.GetGroupRatioCopy(); ratio != nil {
		for name := range ratio {
			groupNames = append(groupNames, name)
		}
	}
	sort.Strings(groupNames)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"groups":      groups,
		"models":      candidates,
		"channels":    channels,
		"group_names": groupNames,
	}})
}

func SaveModelGroup(c *gin.Context) {
	var group model.ModelGroup
	if err := c.ShouldBindJSON(&group); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if err := model.SaveModelGroup(&group); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": group})
}

func DeleteModelGroup(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	if err := model.DeleteModelGroup(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// SyncModelGroupsFromChannels 管理端：按当前渠道归属补齐缺失的分组（不覆盖已有分组的模型清单）。
func SyncModelGroupsFromChannels(c *gin.Context) {
	created, err := model.SeedModelGroupsFromChannels()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"created": created}})
}
