package controller

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

// ---- 用户端：申请 token 叠加包 ----

type packRequestCreatePayload struct {
	Amount       int64  `json:"amount"`
	Reason       string `json:"reason"`
	RequestType  string `json:"request_type"`
	TargetDeptId int    `json:"target_dept_id"`
}

// CreateUserPackRequest 普通用户提交叠加包申请。
func CreateUserPackRequest(c *gin.Context) {
	if c.GetInt("role") >= common.RoleAdminUser {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "管理员无需申请叠加包"})
		return
	}
	var payload packRequestCreatePayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	req, err := model.CreateUserPackRequest(c.GetInt("id"), payload.Amount, payload.Reason, payload.RequestType, payload.TargetDeptId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": req})
}

// ListMyPackRequests 普通用户查看自己的申请记录与叠加包余额。
func ListMyPackRequests(c *gin.Context) {
	userId := c.GetInt("id")
	list, err := model.ListUserPackRequests(userId, 100)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var user model.User
	_ = model.DB.Select("id", "billing_mode", "pack_total", "pack_used").First(&user, userId).Error
	remaining := user.PackTotal - user.PackUsed
	if remaining < 0 {
		remaining = 0
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"billing_mode": model.UserBillingMode(&user),
			"items":        list,
			"pack_total":   user.PackTotal,
			"pack_used":    user.PackUsed,
			"remaining":    remaining,
		},
	})
}

// ---- 管理端：审批 ----

// AdminListPackRequests 管理员查看全部叠加包申请。
func AdminListPackRequests(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	var status *int
	if raw := c.Query("status"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil {
			status = &v
		}
	}
	list, total, err := model.ListAllPackRequestsFiltered(status, c.Query("keyword"), pageInfo.GetPageSize(), pageInfo.GetStartIdx())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":     list,
			"total":     total,
			"page":      pageInfo.Page,
			"page_size": pageInfo.GetPageSize(),
		},
	})
}

type packReviewPayload struct {
	Note string `json:"note"`
}

// AdminDeletePackRequest 删除申请记录（不影响已到账的叠加包额度）。
func AdminDeletePackRequest(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的申请 ID")
		return
	}
	if err := model.DeleteUserPackRequest(id); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"id": id}})
}

// AdminApprovePackRequest 管理员通过叠加包申请（额度进入用户共享池）。
func AdminApprovePackRequest(c *gin.Context) {
	reviewPackRequest(c, true)
}

// AdminRejectPackRequest 管理员拒绝叠加包申请。
func AdminRejectPackRequest(c *gin.Context) {
	reviewPackRequest(c, false)
}

func reviewPackRequest(c *gin.Context, approve bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的申请 ID")
		return
	}
	var payload packReviewPayload
	_ = c.ShouldBindJSON(&payload)
	req, err := model.ReviewUserPackRequest(id, approve, payload.Note, c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": req})
}

// GetMyPackApprover 普通用户提交申请前查看当前审批路由。
func GetMyPackApprover(c *gin.Context) {
	requestType := c.Query("type")
	if requestType == "" {
		requestType = c.Query("request_type")
	}
	deptId, _ := strconv.Atoi(c.Query("dept_id"))
	if deptId <= 0 {
		deptId, _ = strconv.Atoi(c.Query("target_dept_id"))
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": model.PackApproverDisplayFor(c.GetInt("id"), requestType, deptId)})
}
