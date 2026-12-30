package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

func canAccessDeptBudget(c *gin.Context, deptId int, requireAdmin bool) bool {
	if isPlatformAdmin(c) {
		return true
	}
	if requireAdmin {
		return false
	}
	return model.CanManageDepartment(c.GetInt("id"), deptId)
}

// GetMyDepartmentBudget 普通用户查看自己部门的预算与个人可用额度。
func GetMyDepartmentBudget(c *gin.Context) {
	data, err := model.GetMyDepartmentBudget(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": data})
}

// GetDepartmentBudget 部门预算概览（管理员或部门管理员）。
func GetDepartmentBudget(c *gin.Context) {
	deptId, _ := strconv.Atoi(c.Query("dept_id"))
	if deptId <= 0 {
		common.ApiErrorT(c, "无效的部门")
		return
	}
	if !canAccessDeptBudget(c, deptId, false) {
		common.ApiErrorT(c, "无权查看该部门额度")
		return
	}
	summary, err := model.GetDepartmentBudgetSummary(deptId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": summary})
}

type deptBudgetConfigPayload struct {
	DeptId        int    `json:"dept_id"`
	MonthlyAmount int64  `json:"monthly_amount"`
	Mode          string `json:"mode"`
}

// SaveDepartmentBudgetConfig 设置包月额度与成员分配模式。
func SaveDepartmentBudgetConfig(c *gin.Context) {
	var payload deptBudgetConfigPayload
	if err := c.ShouldBindJSON(&payload); err != nil || payload.DeptId <= 0 {
		common.ApiErrorT(c, "参数不合法")
		return
	}
	if !canAccessDeptBudget(c, payload.DeptId, false) {
		common.ApiErrorT(c, "无权设置该部门额度")
		return
	}
	if !isPlatformAdmin(c) {
		var existing model.DepartmentBudgetConfig
		if err := model.DB.First(&existing, payload.DeptId).Error; err == nil {
			if existing.MonthlyAmount != payload.MonthlyAmount {
				common.ApiErrorT(c, "只有平台管理员可以修改包月额度")
				return
			}
		} else if payload.MonthlyAmount != 0 {
			common.ApiErrorT(c, "只有平台管理员可以修改包月额度")
			return
		}
	}
	if err := model.SaveDepartmentBudgetConfig(payload.DeptId, payload.MonthlyAmount, payload.Mode, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	summary, _ := model.GetDepartmentBudgetSummary(payload.DeptId)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": summary})
}

type deptBudgetGrantPayload struct {
	DeptId int    `json:"dept_id"`
	Amount int64  `json:"amount"`
	Note   string `json:"note"`
}

// AddDepartmentBudgetGrant 平台管理员发放单次 Token 额度。
func AddDepartmentBudgetGrant(c *gin.Context) {
	if !isPlatformAdmin(c) {
		common.ApiErrorT(c, "只有平台管理员可以发放单次额度")
		return
	}
	var payload deptBudgetGrantPayload
	if err := c.ShouldBindJSON(&payload); err != nil || payload.DeptId <= 0 || payload.Amount <= 0 {
		common.ApiErrorT(c, "请填写部门与大于 0 的额度")
		return
	}
	if _, err := model.AddDepartmentBudgetGrant(payload.DeptId, payload.Amount, model.DeptGrantOneTime, payload.Note, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	summary, _ := model.GetDepartmentBudgetSummary(payload.DeptId)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": summary})
}

type deptBudgetTransferPayload struct {
	ParentDeptId int    `json:"parent_dept_id"`
	ChildDeptId  int    `json:"child_dept_id"`
	Amount       int64  `json:"amount"`
	TransferType string `json:"transfer_type"`
	Note         string `json:"note"`
}

// TransferDepartmentBudget 父部门向子部门下发单次或包月额度。
func TransferDepartmentBudget(c *gin.Context) {
	var payload deptBudgetTransferPayload
	if err := c.ShouldBindJSON(&payload); err != nil || payload.ParentDeptId <= 0 || payload.ChildDeptId <= 0 || payload.Amount <= 0 {
		common.ApiErrorT(c, "参数不合法")
		return
	}
	if !canAccessDeptBudget(c, payload.ParentDeptId, false) {
		common.ApiErrorT(c, "无权操作该父部门额度")
		return
	}
	if err := model.TransferDepartmentBudget(payload.ParentDeptId, payload.ChildDeptId, payload.TransferType, payload.Amount, payload.Note, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	summary, _ := model.GetDepartmentBudgetSummary(payload.ParentDeptId)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": summary})
}

type deptMemberCapsPayload struct {
	DeptId int                        `json:"dept_id"`
	Caps   []model.DeptMemberCapInput `json:"caps"`
}

// SetDepartmentMemberCaps 设置「指定成员封顶 + 其余共享」。
func SetDepartmentMemberCaps(c *gin.Context) {
	var payload deptMemberCapsPayload
	if err := c.ShouldBindJSON(&payload); err != nil || payload.DeptId <= 0 {
		common.ApiErrorT(c, "参数不合法")
		return
	}
	if !canAccessDeptBudget(c, payload.DeptId, false) {
		common.ApiErrorT(c, "无权设置该部门成员额度")
		return
	}
	if err := model.SetDepartmentMemberCaps(payload.DeptId, payload.Caps, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	summary, _ := model.GetDepartmentBudgetSummary(payload.DeptId)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": summary})
}

// RecalculateDepartmentBudget 均分模式下按最新成员重算额度。
func RecalculateDepartmentBudget(c *gin.Context) {
	var payload struct {
		DeptId int `json:"dept_id"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil || payload.DeptId <= 0 {
		common.ApiErrorT(c, "参数不合法")
		return
	}
	if !canAccessDeptBudget(c, payload.DeptId, false) {
		common.ApiErrorT(c, "无权操作该部门额度")
		return
	}
	if err := model.RecalculateEqualDepartmentAllocations(payload.DeptId); err != nil {
		common.ApiError(c, err)
		return
	}
	summary, _ := model.GetDepartmentBudgetSummary(payload.DeptId)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": summary})
}

var _ = strings.TrimSpace
