package controller

import (
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

func ListPlans(c *gin.Context) {
	plans, err := model.GetAllPlans()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": plans})
}

type planPayload struct {
	Id               int     `json:"id"`
	Title            string  `json:"title"`
	Window5h         int64   `json:"window_5h"`
	Window1d         int64   `json:"window_1d"`
	Window7d         int64   `json:"window_7d"`
	Window30d        int64   `json:"window_30d"`
	CacheRatio       float64 `json:"cache_ratio"`
	BillingType      string  `json:"billing_type"`
	WalletBalanceUsd float64 `json:"wallet_balance_usd"`
	WalletQuota      int64   `json:"wallet_quota"`
	ModelScope       string  `json:"model_scope"`
	GroupScope       string  `json:"group_scope"`
	Status           int     `json:"status"`
}

func SavePlan(c *gin.Context) {
	var payload planPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if strings.TrimSpace(payload.Title) == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "套餐名称不能为空"})
		return
	}
	if payload.CacheRatio < 0 || payload.CacheRatio > 1 {
		payload.CacheRatio = 1
	}

	billingType := model.NormalizePlanBillingType(payload.BillingType)
	walletQuota := payload.WalletQuota
	if payload.WalletBalanceUsd > 0 {
		walletQuota = int64(math.Round(payload.WalletBalanceUsd * common.QuotaPerUnit))
	}
	if billingType == model.PlanBillingWallet && walletQuota <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "钱包余额套餐请填写大于 0 的钱包余额"})
		return
	}
	plan := &model.Plan{
		Title:       strings.TrimSpace(payload.Title),
		Window5h:    payload.Window5h,
		Window1d:    payload.Window1d,
		Window7d:    payload.Window7d,
		Window30d:   payload.Window30d,
		CacheRatio:  payload.CacheRatio,
		BillingType: billingType,
		WalletQuota: walletQuota,
		// 套餐不再限制模型范围：忽略旧字段并清空
		ModelScope: "",
		GroupScope: payload.GroupScope,
		Status:     payload.Status,
	}
	if billingType == model.PlanBillingWallet {
		plan.Window5h, plan.Window1d, plan.Window7d, plan.Window30d = 0, 0, 0, 0
	}
	// Status 显式来自前端（1 启用 / 0 停用），不再把 0 强制改回启用。
	var err error
	if payload.Id > 0 {
		plan.Id = payload.Id
		err = model.UpdatePlan(plan)
	} else {
		err = model.CreatePlan(plan)
	}
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": plan})
}

func DeletePlan(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if err := model.DeletePlan(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// AssignPlan 把套餐分配给某个密钥（密钥即用户）。
// resolveAssignUserIds 统一把「用户 ID 列表」与旧的「密钥 ID 列表」解析为去重后的用户 ID 列表。
func resolveAssignUserIds(userIds, tokenIds []int) []int {
	seen := make(map[int]bool)
	out := make([]int, 0, len(userIds)+len(tokenIds))
	add := func(id int) {
		if id <= 0 || seen[id] {
			return
		}
		seen[id] = true
		out = append(out, id)
	}
	for _, id := range userIds {
		add(id)
	}
	if len(tokenIds) > 0 {
		var tokens []model.Token
		model.DB.Select("id", "user_id").Where("id IN ?", tokenIds).Find(&tokens)
		byToken := make(map[int]int, len(tokens))
		for _, tk := range tokens {
			byToken[tk.Id] = tk.UserId
		}
		for _, tokenId := range tokenIds {
			add(byToken[tokenId])
		}
	}
	return out
}

func AssignPlan(c *gin.Context) {
	var payload struct {
		UserIds  []int  `json:"user_ids"`
		UserId   int    `json:"user_id"`
		TokenIds []int  `json:"token_ids"`
		TokenId  int    `json:"token_id"`
		PlanId   int    `json:"plan_id"`
		Days     int    `json:"days"`
		Note     string `json:"note"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	userIds := payload.UserIds
	if payload.UserId > 0 {
		userIds = append(userIds, payload.UserId)
	}
	tokenIds := payload.TokenIds
	if payload.TokenId > 0 {
		tokenIds = append(tokenIds, payload.TokenId)
	}
	targets := resolveAssignUserIds(userIds, tokenIds)
	if len(targets) == 0 || payload.PlanId <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请选择用户和套餐"})
		return
	}

	// 平台管理员不受套餐规则约束，批量分配时自动跳过
	eligible := make([]int, 0, len(targets))
	if len(targets) > 0 {
		var adminIds []int
		model.DB.Model(&model.User{}).Where("id IN ? AND role >= ?", targets, common.RoleAdminUser).Pluck("id", &adminIds)
		skip := make(map[int]bool, len(adminIds))
		for _, id := range adminIds {
			skip[id] = true
		}
		for _, id := range targets {
			if !skip[id] {
				eligible = append(eligible, id)
			}
		}
	}
	if len(eligible) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "所选用户中没有可分配套餐的普通用户"})
		return
	}
	created, err := model.BulkAssignSubscriptions(eligible, payload.PlanId, payload.Days, payload.Note, c.GetInt("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": created, "skipped_admins": len(targets) - len(eligible)})
}

// AssignUserBilling 设置用户级计费模式（plan / token_pack / wallet）。
// 用户名下全部密钥自动继承同一套计费账户，不再按密钥单独设置。
func AssignTokenBilling(c *gin.Context) {
	var payload struct {
		UserIds             []int   `json:"user_ids"`
		UserId              int     `json:"user_id"`
		TokenIds            []int   `json:"token_ids"`
		TokenId             int     `json:"token_id"`
		Mode                string  `json:"mode"`
		PlanId              int     `json:"plan_id"`
		Days                int     `json:"days"`
		Note                string  `json:"note"`
		TokenPackTotal      int64   `json:"token_pack_total"`
		TokenPackCacheRatio float64 `json:"token_pack_cache_ratio"`
		WalletBalance       int64   `json:"wallet_balance"`
		WalletDelta         int64   `json:"wallet_delta"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	userIds := payload.UserIds
	if payload.UserId > 0 {
		userIds = append(userIds, payload.UserId)
	}
	tokenIds := payload.TokenIds
	if payload.TokenId > 0 {
		tokenIds = append(tokenIds, payload.TokenId)
	}
	targets := resolveAssignUserIds(userIds, tokenIds)
	if len(targets) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请选择用户"})
		return
	}
	// 平台管理员不受计费规则约束，批量设置计费模式时统一跳过（与套餐分配一致）。
	adminSkip := make(map[int]bool)
	var adminIds []int
	if err := model.DB.Model(&model.User{}).Where("id IN ? AND role >= ?", targets, common.RoleAdminUser).Pluck("id", &adminIds).Error; err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	for _, id := range adminIds {
		adminSkip[id] = true
	}
	eligibleTargets := make([]int, 0, len(targets))
	for _, id := range targets {
		if !adminSkip[id] {
			eligibleTargets = append(eligibleTargets, id)
		}
	}
	skippedAdmins := len(targets) - len(eligibleTargets)
	if len(eligibleTargets) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "所选用户中没有可设置计费的普通用户"})
		return
	}
	targets = eligibleTargets
	mode := model.NormalizeBillingMode(payload.Mode)
	switch mode {
	case model.BillingModeTokenPack:
		if err := model.AssignUserTokenPack(targets, payload.TokenPackTotal, payload.TokenPackCacheRatio, payload.Note, c.GetInt("id")); err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"users": len(targets), "skipped_admins": skippedAdmins}})
	case model.BillingModeWallet:
		var err error
		if payload.WalletDelta != 0 {
			err = model.AdjustUserWalletBalance(targets, payload.WalletDelta, payload.Note, c.GetInt("id"))
		} else {
			err = model.AssignUserWalletBalance(targets, payload.WalletBalance, payload.Note, c.GetInt("id"))
		}
		if err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"users": len(targets)}})
	default:
		if payload.PlanId <= 0 {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "请选择套餐"})
			return
		}
		if payload.Days < 0 {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "有效天数不能为负数"})
			return
		}
		eligible := make([]int, 0, len(targets))
		var adminIds []int
		model.DB.Model(&model.User{}).Where("id IN ? AND role >= ?", targets, common.RoleAdminUser).Pluck("id", &adminIds)
		skip := make(map[int]bool, len(adminIds))
		for _, id := range adminIds {
			skip[id] = true
		}
		for _, id := range targets {
			if !skip[id] {
				eligible = append(eligible, id)
			}
		}
		if len(eligible) == 0 {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "所选用户中没有可分配套餐的普通用户"})
			return
		}
		created, err := model.BulkAssignSubscriptions(eligible, payload.PlanId, payload.Days, payload.Note, c.GetInt("id"))
		if err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "data": created, "skipped_admins": skippedAdmins + len(targets) - len(eligible)})
	}
}

// GetUserPlanStatus 管理端：返回若干用户的用户级计费状态（套餐/Tok包/钱包）。
func GetUserPlanStatus(c *gin.Context) {
	raw := c.Query("user_ids")
	ids := make([]int, 0, 8)
	for _, part := range strings.Split(raw, ",") {
		if value, err := strconv.Atoi(strings.TrimSpace(part)); err == nil && value > 0 {
			ids = append(ids, value)
		}
	}
	if len(ids) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": map[int]any{}})
		return
	}
	result := model.GetUserBillingStatuses(ids)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

// RevokePlanSubscriptions 批量撤销多个用户的当前生效套餐（用户管理批量操作）。
func RevokePlanSubscriptions(c *gin.Context) {
	var payload struct {
		UserIds []int `json:"user_ids"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil || len(payload.UserIds) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "请选择用户"})
		return
	}
	var users []model.User
	model.DB.Select("id", "role").Where("id IN ?", payload.UserIds).Find(&users)
	eligible := make([]int, 0, len(users))
	for _, user := range users {
		if canManageTargetRole(c.GetInt("role"), user.Role) {
			eligible = append(eligible, user.Id)
		}
	}
	if len(eligible) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "所选用户中没有可操作的普通用户"})
		return
	}
	count, err := model.RevokeUserSubscriptions(eligible)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"revoked": count, "skipped": len(payload.UserIds) - len(eligible)}})
}

func RevokePlanSubscription(c *gin.Context) {
	var payload struct {
		Id int `json:"id"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil || payload.Id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "参数错误"})
		return
	}
	var sub model.Subscription
	if err := model.DB.First(&sub, payload.Id).Error; err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "订阅不存在"})
		return
	}
	if sub.UserId > 0 {
		if target, err := model.GetUserForAdmin(sub.UserId); err == nil && !canManageTargetRole(c.GetInt("role"), target.Role) {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "无权撤销同级或更高级别账号的套餐"})
			return
		}
	}
	if err := model.RevokeSubscription(payload.Id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// GetTokenPlanStatus 返回若干密钥的套餐状态，供令牌列表展示。
// 普通用户只能查自己的密钥。
func GetTokenPlanStatus(c *gin.Context) {
	raw := c.Query("token_ids")
	ids := make([]int, 0, 8)
	for _, part := range strings.Split(raw, ",") {
		if value, err := strconv.Atoi(strings.TrimSpace(part)); err == nil && value > 0 {
			ids = append(ids, value)
		}
	}
	if len(ids) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": map[int]any{}})
		return
	}

	isAdmin := c.GetInt("role") >= common.RoleAdminUser
	userId := c.GetInt("id")
	result := make(map[int]*model.PlanStatusSnapshot, len(ids))
	for _, tokenId := range ids {
		token, err := model.GetTokenById(tokenId)
		if err != nil || token == nil {
			continue
		}
		if !isAdmin && token.UserId != userId {
			continue
		}
		snapshot := model.GetTokenBillingStatus(token)
		if snapshot == nil {
			continue
		}
		result[tokenId] = snapshot
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}
