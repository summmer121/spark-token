package controller

import (
	"net/http"
	"strconv"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/gin-gonic/gin"
)

// 价格模式：可复用的一组模型计价配置，新建后批量分配给模型。

func ListModelPricingPresets(c *gin.Context) {
	presets, err := model.ListModelPricingPresets()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": presets})
}

func SaveModelPricingPreset(c *gin.Context) {
	if c.GetInt("role") < common.RoleRootUser {
		common.ApiErrorT(c, "只有超级管理员可以编辑价格模式")
		return
	}
	var preset model.ModelPricingPreset
	if err := c.ShouldBindJSON(&preset); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.SaveModelPricingPreset(&preset); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "model.pricing.preset.save", map[string]any{"preset": preset.Name})
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": preset})
}

func DeleteModelPricingPreset(c *gin.Context) {
	if c.GetInt("role") < common.RoleRootUser {
		common.ApiErrorT(c, "只有超级管理员可以删除价格模式")
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的价格模式 ID")
		return
	}
	if err := model.DeleteModelPricingPreset(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "model.pricing.preset.delete", map[string]any{"id": id})
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}

func AssignModelPricingPreset(c *gin.Context) {
	if c.GetInt("role") < common.RoleRootUser {
		common.ApiErrorT(c, "只有超级管理员可以分配价格模式")
		return
	}
	var payload struct {
		PresetId int      `json:"preset_id"`
		Models   []string `json:"models"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	updated, err := model.AssignPricingPresetToModels(payload.PresetId, payload.Models)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "model.pricing.preset.assign", map[string]any{"preset_id": payload.PresetId, "models": updated})
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"models": updated}})
}
