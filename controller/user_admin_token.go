package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

// adminTokenDTO 管理端用户密钥视图（包含完整 key，便于管理员复制给用户）。
type adminTokenDTO struct {
	Id           int      `json:"id"`
	UserId       int      `json:"user_id"`
	Name         string   `json:"name"`
	Key          string   `json:"key"`
	MaskedKey    string   `json:"masked_key"`
	Status       int      `json:"status"`
	Group        string   `json:"group"`
	AutoGroups   []string `json:"auto_groups"`
	BillingMode  string   `json:"billing_mode"`
	CreatedTime  int64    `json:"created_time"`
	AccessedTime int64    `json:"accessed_time"`
	ExpiredTime  int64    `json:"expired_time"`
}

func toAdminTokenDTO(t *model.Token) adminTokenDTO {
	groups, _ := t.GetAutoGroups()
	if groups == nil {
		groups = []string{}
	}
	return adminTokenDTO{
		Id:           t.Id,
		UserId:       t.UserId,
		Name:         t.Name,
		Key:          t.Key,
		MaskedKey:    t.GetMaskedKey(),
		Status:       t.Status,
		Group:        t.Group,
		AutoGroups:   groups,
		BillingMode:  t.BillingMode,
		CreatedTime:  t.CreatedTime,
		AccessedTime: t.AccessedTime,
		ExpiredTime:  t.ExpiredTime,
	}
}

// AdminListUserTokens 管理端：某用户的密钥列表 + 该用户用量摘要（日/周/月）。
func AdminListUserTokens(c *gin.Context) {
	userId, err := strconv.Atoi(c.Param("id"))
	if err != nil || userId <= 0 {
		common.ApiErrorT(c, "无效的用户 ID")
		return
	}
	target, err := model.GetUserForAdmin(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorT(c, "无权查看同级或更高级别账号的密钥")
		return
	}
	tokens, err := model.ListUserTokensForAdmin(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]adminTokenDTO, 0, len(tokens))
	for i := range tokens {
		items = append(items, toAdminTokenDTO(&tokens[i]))
	}
	usage, err := model.GetUserUsageSummary(userId, common.GetTimestamp())
	if err != nil {
		usage = nil
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items": items,
			"usage": usage,
		},
	})
}

type adminCreateTokenPayload struct {
	Name string `json:"name"`
}

// AdminCreateUserToken 管理端：为用户新建一个密钥（分组跟随用户绑定）。
func AdminCreateUserToken(c *gin.Context) {
	userId, err := strconv.Atoi(c.Param("id"))
	if err != nil || userId <= 0 {
		common.ApiErrorT(c, "无效的用户 ID")
		return
	}
	var payload adminCreateTokenPayload
	_ = c.ShouldBindJSON(&payload)
	user, err := model.GetUserForAdmin(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), user.Role) {
		common.ApiErrorT(c, "无权为同级或更高级别账号创建密钥")
		return
	}
	name := strings.TrimSpace(payload.Name)
	if name == "" {
		name = "默认密钥"
	}
	token, err := model.NewDefaultToken(user, name)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": toAdminTokenDTO(token)})
}

type adminUpdateTokenPayload struct {
	Id     int     `json:"id"`
	Name   *string `json:"name"`
	Status *int    `json:"status"`
}

// AdminUpdateUserToken 管理端：改名 / 启用禁用某个用户的密钥。
func AdminUpdateUserToken(c *gin.Context) {
	var payload adminUpdateTokenPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if payload.Id <= 0 {
		common.ApiErrorT(c, "缺少密钥 ID")
		return
	}
	token, err := model.GetTokenForAdmin(payload.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	target, err := model.GetUserForAdmin(token.UserId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorT(c, "无权修改同级或更高级别账号的密钥")
		return
	}
	updates := map[string]any{}
	if payload.Name != nil {
		name := strings.TrimSpace(*payload.Name)
		if name == "" {
			common.ApiErrorT(c, "密钥名称不能为空")
			return
		}
		updates["name"] = name
	}
	if payload.Status != nil {
		if *payload.Status != common.TokenStatusEnabled && *payload.Status != common.TokenStatusDisabled {
			common.ApiErrorT(c, "无效的状态")
			return
		}
		updates["status"] = *payload.Status
	}
	if len(updates) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": toAdminTokenDTO(token)})
		return
	}
	if v, ok := updates["name"].(string); ok {
		token.Name = v
	}
	if v, ok := updates["status"].(int); ok {
		token.Status = v
	}
	if err := token.Update(); err != nil {
		common.ApiError(c, err)
		return
	}
	updated, err := model.GetTokenForAdmin(payload.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": toAdminTokenDTO(updated)})
}

// AdminDeleteUserToken 管理端：删除某个用户的密钥。
func AdminDeleteUserToken(c *gin.Context) {
	tokenId, err := strconv.Atoi(c.Param("id"))
	if err != nil || tokenId <= 0 {
		common.ApiErrorT(c, "无效的密钥 ID")
		return
	}
	token, err := model.GetTokenForAdmin(tokenId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	target, err := model.GetUserForAdmin(token.UserId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorT(c, "无权删除同级或更高级别账号的密钥")
		return
	}
	if err := model.DeleteTokenForAdmin(tokenId); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}
