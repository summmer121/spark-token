package controller

import (
	"net/http"
	"sort"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting"
	"github.com/summmer121/spark-token/setting/ratio_setting"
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
	var group model.ModelGroup
	if err := model.DB.First(&group, id).Error; err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "分组不存在"})
		return
	}
	if group.Name == "default" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "默认分组不能删除"})
		return
	}
	refs, refErr := model.ModelGroupReferenceCount(group.Name)
	if refErr != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": refErr.Error()})
		return
	}
	if refs > 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "该分组仍被渠道/用户/密钥/套餐引用，请先解除引用后再删除"})
		return
	}
	if err := model.DeleteModelGroup(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	// 同步清理分组配置，避免删除后仍出现在用户/密钥的分组下拉里成为空壳分组。
	if groupRatio := ratio_setting.GetGroupRatioCopy(); groupRatio != nil {
		if _, ok := groupRatio[group.Name]; ok {
			delete(groupRatio, group.Name)
			if jsonStr, err := common.Marshal(groupRatio); err == nil {
				_ = model.UpdateOption("GroupRatio", string(jsonStr))
			}
		}
	}
	if usable := setting.GetUserUsableGroupsCopy(); usable != nil {
		if _, ok := usable[group.Name]; ok {
			delete(usable, group.Name)
			if jsonStr, err := common.Marshal(usable); err == nil {
				_ = model.UpdateOption("UserUsableGroups", string(jsonStr))
			}
		}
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
