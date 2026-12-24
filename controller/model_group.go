package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/model"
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
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"groups": groups, "models": candidates}})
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
