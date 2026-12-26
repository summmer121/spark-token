package model

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/setting/identity_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// 套餐：按时间窗口限制 Token 用量。
// 套餐/订阅绑定用户（user_id），与具体密钥无关；token_id 仅保留历史字段。
const (
	PlanStatusEnabled  = 1
	PlanStatusDisabled = 0

	SubscriptionActive   = 1
	SubscriptionInactive = 0

	// planUsageBucketSeconds 用量按 10 分钟一个桶累计，查窗口时求和。
	planUsageBucketSeconds = int64(600)
)

const (
	PlanWindow5h  = "5h"
	PlanWindow1d  = "1d"
	PlanWindow7d  = "7d"
	PlanWindow30d = "30d"
)

// 套餐计费类型：按 token 量（多窗口）或按钱包余额（额度）
const (
	PlanBillingToken  = "token"
	PlanBillingWallet = "wallet"
)

func NormalizePlanBillingType(value string) string {
	if value == PlanBillingWallet {
		return PlanBillingWallet
	}
	return PlanBillingToken
}

// Plan 套餐模板。窗口额度为 0 表示该窗口不限制。
type Plan struct {
	Id       int    `json:"id" gorm:"primaryKey"`
	Title    string `json:"title" gorm:"size:64;default:''"`
	Window5h int64  `json:"window_5h" gorm:"default:0"`
	Window1d int64  `json:"window_1d" gorm:"default:0"`
	Window7d int64  `json:"window_7d" gorm:"default:0"`
	// 30 天窗口固定为滚动 30 天（用户已定）
	Window30d int64 `json:"window_30d" gorm:"default:0"`
	// CacheRatio 缓存 token 计入限额的比例：1 = 全额计入，0.1 = 只计 10%
	CacheRatio float64 `json:"cache_ratio" gorm:"default:1"`
	// BillingType 计费类型：token=按 token 量（多窗口），wallet=按钱包余额（额度）
	BillingType string `json:"billing_type" gorm:"size:16;default:'token'"`
	// WalletQuota 钱包余额模式的额度（内部 quota 单位，钱包余额用尽即拦截）
	WalletQuota int64 `json:"wallet_quota" gorm:"default:0"`
	// 逗号分隔的白名单，空表示全部
	ModelScope string `json:"model_scope" gorm:"type:text"`
	GroupScope string `json:"group_scope" gorm:"type:text"`
	Status     int    `json:"status" gorm:"default:1;index"`
	CreatedAt  int64  `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt  int64  `json:"updated_at" gorm:"bigint;default:0"`
}

// Subscription 一份生效中的套餐，绑在某个密钥上。
type Subscription struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	PlanId    int    `json:"plan_id" gorm:"index"`
	UserId    int    `json:"user_id" gorm:"index"`
	TokenId   int    `json:"token_id" gorm:"index"`
	Status    int    `json:"status" gorm:"default:1;index"`
	StartAt   int64  `json:"start_at" gorm:"bigint;default:0"`
	EndAt     int64  `json:"end_at" gorm:"bigint;default:0"`
	Note      string `json:"note" gorm:"size:255;default:''"`
	CreatedBy int    `json:"created_by" gorm:"default:0"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;default:0"`
}

// PlanUsage 10 分钟粒度的用量桶。
type PlanUsage struct {
	SubscriptionId int   `json:"subscription_id" gorm:"primaryKey;autoIncrement:false"`
	BucketTs       int64 `json:"bucket_ts" gorm:"primaryKey;autoIncrement:false"`
	Tokens         int64 `json:"tokens" gorm:"default:0"`
	Quota          int64 `json:"quota" gorm:"default:0"`
	BlockedCount   int64 `json:"blocked_count" gorm:"default:0"`
	Requests       int64 `json:"requests" gorm:"default:0"`
}

// PlanWindowStatus 一个窗口的用量状态。
type PlanWindowStatus struct {
	Kind    string `json:"kind"`
	Used    int64  `json:"used"`
	Limit   int64  `json:"limit"`
	StartAt int64  `json:"start_at"`
	EndAt   int64  `json:"end_at"`
	ResetAt int64  `json:"reset_at"`
	Grace   bool   `json:"grace"`
}

// PlanStatusSnapshot 给前端的套餐状态。
type PlanStatusSnapshot struct {
	SubscriptionId int                `json:"subscription_id"`
	PlanId         int                `json:"plan_id"`
	PlanTitle      string             `json:"plan_title"`
	EndAt          int64              `json:"end_at"`
	CacheRatio     float64            `json:"cache_ratio"`
	Windows        []PlanWindowStatus `json:"windows"`
	// Blocked 表示已有一个窗口用尽
	Blocked     bool   `json:"blocked"`
	BillingType string `json:"billing_type"`
	WalletQuota int64  `json:"wallet_quota"`
	WalletUsed  int64  `json:"wallet_used"`
	// 计费模式状态
	BillingMode         string  `json:"billing_mode"`
	TokenPackTotal      int64   `json:"token_pack_total"`
	TokenPackUsed       int64   `json:"token_pack_used"`
	TokenPackCacheRatio float64 `json:"token_pack_cache_ratio"`
	WalletBalance       int64   `json:"wallet_balance"`
	WalletBalanceUSD    float64 `json:"wallet_balance_usd"`
}

func planWindowSeconds(kind string) int64 {
	switch kind {
	case PlanWindow5h:
		return 5 * 3600
	case PlanWindow1d:
		return 24 * 3600
	case PlanWindow7d:
		return 7 * 24 * 3600
	case PlanWindow30d:
		return 30 * 24 * 3600
	}
	return 0
}

func (plan *Plan) windowLimit(kind string) int64 {
	switch kind {
	case PlanWindow5h:
		return plan.Window5h
	case PlanWindow1d:
		return plan.Window1d
	case PlanWindow7d:
		return plan.Window7d
	case PlanWindow30d:
		return plan.Window30d
	}
	return 0
}

func (plan *Plan) matchesModel(modelName string) bool {
	if strings.TrimSpace(plan.ModelScope) == "" {
		return true
	}
	modelName = ResolveModelAlias(modelName)
	for _, item := range strings.Split(plan.ModelScope, ",") {
		if strings.TrimSpace(item) == modelName {
			return true
		}
	}
	// 模型路由：对外名不在范围里时，看它挂的上游模型是否在范围里
	if route, err := GetModelRouteByName(modelName); err == nil && route != nil {
		for _, t := range route.Targets {
			if t.UpstreamModel == "" {
				continue
			}
			for _, item := range strings.Split(plan.ModelScope, ",") {
				if strings.TrimSpace(item) == t.UpstreamModel {
					return true
				}
			}
		}
	}
	return false
}

func (plan *Plan) matchesGroup(group string) bool {
	if strings.TrimSpace(plan.GroupScope) == "" {
		return true
	}
	for _, item := range strings.Split(plan.GroupScope, ",") {
		if strings.TrimSpace(item) == group {
			return true
		}
	}
	return false
}

// ---------------------------------------------------------------- CRUD

func GetAllPlans() ([]Plan, error) {
	var plans []Plan
	err := DB.Order("id desc").Find(&plans).Error
	return plans, err
}

func GetPlanById(id int) (*Plan, error) {
	var plan Plan
	if err := DB.First(&plan, id).Error; err != nil {
		return nil, err
	}
	return &plan, nil
}

func CreatePlan(plan *Plan) error {
	now := common.GetTimestamp()
	plan.CreatedAt = now
	plan.UpdatedAt = now
	return DB.Create(plan).Error
}

func UpdatePlan(plan *Plan) error {
	plan.UpdatedAt = common.GetTimestamp()
	return DB.Save(plan).Error
}

func DeletePlan(id int) error {
	var count int64
	now := common.GetTimestamp()
	if err := DB.Table("subscriptions AS s").
		Joins("JOIN users AS us ON us.id = s.user_id AND us.deleted_at IS NULL").
		Where("s.plan_id = ? AND s.status = ? AND (s.end_at = 0 OR s.end_at > ?)", id, SubscriptionActive, now).
		Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return errors.New("该套餐还有生效中的订阅，请先停用这些订阅")
	}
	// 用户已删除（软删）留下的孤儿订阅不参与保护，直接清理掉，避免它们占着套餐。
	orphanIds := make([]int, 0)
	if err := DB.Table("subscriptions AS s").
		Joins("LEFT JOIN users AS us ON us.id = s.user_id AND us.deleted_at IS NULL").
		Where("s.plan_id = ? AND us.id IS NULL", id).
		Pluck("s.id", &orphanIds).Error; err != nil {
		return err
	}
	if len(orphanIds) > 0 {
		DB.Where("subscription_id IN ?", orphanIds).Delete(&PlanUsage{})
		DB.Where("id IN ?", orphanIds).Delete(&Subscription{})
	}
	return DB.Delete(&Plan{}, id).Error
}

// ---------------------------------------------------------------- 订阅

// GetActiveSubscriptionByUser 返回用户当前生效的订阅及其套餐。
func GetActiveSubscriptionByUser(userId int) (*Subscription, *Plan, error) {
	if userId <= 0 {
		return nil, nil, nil
	}
	now := common.GetTimestamp()
	var sub Subscription
	err := DB.Where("user_id = ? and status = ? and (end_at = 0 or end_at > ?)", userId, SubscriptionActive, now).
		Order("id desc").First(&sub).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	var plan Plan
	if err := DB.First(&plan, sub.PlanId).Error; err != nil {
		return nil, nil, err
	}
	if plan.Status != PlanStatusEnabled {
		return nil, nil, nil
	}
	return &sub, &plan, nil
}

// CheckUserAvailableForAI 判定用户当前是否具备调用模型的条件，口径与用户管理列表的「可用」一致：
// 管理员不受限制；普通用户必须账号启用、已绑定分组，且拥有生效中的套餐。
func CheckUserAvailableForAI(userId int) (bool, string, error) {
	_, available, reason, err := LoadUserAccessForAI(userId)
	return available, reason, err
}

// loadUserBaseAccess 完成账号/来源/分组等基础准入判断（不含套餐要求）。
func loadUserBaseAccess(userId int) (*User, bool, string, error) {
	if userId <= 0 {
		return nil, false, "用户不存在", nil
	}
	user, err := GetUserById(userId, false)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, false, "用户不存在", nil
		}
		return nil, false, "", err
	}
	if user.Status != common.UserStatusEnabled {
		return user, false, "账号已禁用", nil
	}
	if user.Source == "ldap" && !identity_setting.GetIdentitySetting().LDAPEnabled {
		return user, false, "LDAP 已关闭", nil
	}
	if user.Role >= common.RoleAdminUser {
		return user, true, "", nil
	}
	if len(user.AutoGroupList()) == 0 {
		return user, false, "未绑定分组", nil
	}
	return user, true, "", nil
}

// LoadUserAccessForAI 一次加载用户并返回准入判定结果，供会话/管理端复用。
// 口径：管理员豁免；普通用户必须账号启用、已绑定分组且有生效中的套餐。
func LoadUserAccessForAI(userId int) (*User, bool, string, error) {
	user, ok, reason, err := loadUserBaseAccess(userId)
	if err != nil || !ok {
		return user, ok, reason, err
	}
	if user.Role >= common.RoleAdminUser {
		return user, true, "", nil
	}
	if UserBillingMode(user) != BillingModePlan {
		return user, true, "", nil
	}
	sub, plan, err := GetActiveSubscriptionByUser(userId)
	if err != nil {
		return user, false, "", err
	}
	if sub == nil || plan == nil {
		return user, false, "未分配套餐", nil
	}
	if sub.EndAt > 0 && sub.EndAt <= common.GetTimestamp() {
		return user, false, "套餐已到期", nil
	}
	return user, true, "", nil
}

// LoadUserAccessForTokenAI 按用户计费模式做准入判定（密钥不再单独设置计费）：
// token_pack / wallet 不依赖套餐（额度/余额由后续 EnforcePlanQuota 校验）；
// plan 模式仍要求用户有生效中的套餐。
func LoadUserAccessForTokenAI(userId int, _ string) (*User, bool, string, error) {
	user, ok, reason, err := loadUserBaseAccess(userId)
	if err != nil || !ok {
		return user, ok, reason, err
	}
	if user.Role >= common.RoleAdminUser {
		return user, true, "", nil
	}
	if UserBillingMode(user) != BillingModePlan {
		return user, true, "", nil
	}
	sub, plan, err := GetActiveSubscriptionByUser(userId)
	if err != nil {
		return user, false, "", err
	}
	if sub == nil || plan == nil {
		return user, false, "未分配套餐", nil
	}
	if sub.EndAt > 0 && sub.EndAt <= common.GetTimestamp() {
		return user, false, "套餐已到期", nil
	}
	return user, true, "", nil
}

// GetActiveSubscriptionByToken 兼容旧调用：按密钥所属用户查询生效订阅。
func GetActiveSubscriptionByToken(tokenId int) (*Subscription, *Plan, error) {
	if tokenId <= 0 {
		return nil, nil, nil
	}
	token, err := GetTokenById(tokenId)
	if err != nil || token == nil {
		return nil, nil, nil
	}
	return GetActiveSubscriptionByUser(token.UserId)
}

// AssignSubscription 给用户分配套餐（绑定用户，与密钥无关）；该用户已有生效套餐时直接替换。
func AssignSubscription(userId, planId int, days int, note string, createdBy int) (*Subscription, error) {
	var created *Subscription
	err := DB.Transaction(func(tx *gorm.DB) error {
		sub, err := assignSubscriptionTx(tx, userId, planId, days, note, createdBy)
		if err != nil {
			return err
		}
		created = sub
		return nil
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

// BulkAssignSubscriptions 在单个事务里批量分配套餐：任一用户失败则整体回滚，避免部分成功。
func BulkAssignSubscriptions(userIds []int, planId int, days int, note string, createdBy int) ([]Subscription, error) {
	if len(userIds) == 0 {
		return nil, errors.New("请选择用户")
	}
	created := make([]Subscription, 0, len(userIds))
	err := DB.Transaction(func(tx *gorm.DB) error {
		for _, userId := range userIds {
			sub, err := assignSubscriptionTx(tx, userId, planId, days, note, createdBy)
			if err != nil {
				return fmt.Errorf("用户 #%d 分配套餐失败：%w", userId, err)
			}
			created = append(created, *sub)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

func assignSubscriptionTx(tx *gorm.DB, userId, planId int, days int, note string, createdBy int) (*Subscription, error) {
	if userId <= 0 || planId <= 0 {
		return nil, errors.New("user_id 和 plan_id 不能为空")
	}
	if days < 0 {
		return nil, errors.New("有效天数不能为负数")
	}
	var plan Plan
	if err := tx.First(&plan, planId).Error; err != nil {
		return nil, err
	}
	if plan.Status != PlanStatusEnabled {
		return nil, errors.New("套餐已停用")
	}
	var user User
	if err := tx.Select("id").First(&user, userId).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	now := common.GetTimestamp()
	endAt := int64(0)
	if days > 0 {
		endAt = now + int64(days)*86400
	}
	sub := &Subscription{
		PlanId:    planId,
		UserId:    userId,
		Status:    SubscriptionActive,
		StartAt:   now,
		EndAt:     endAt,
		Note:      note,
		CreatedBy: createdBy,
		CreatedAt: now,
	}
	if err := tx.Create(sub).Error; err != nil {
		return nil, err
	}
	if err := tx.Model(&Subscription{}).
		Where("user_id = ? and status = ? and id <> ?", userId, SubscriptionActive, sub.Id).
		Update("status", SubscriptionInactive).Error; err != nil {
		return nil, err
	}
	// 分配/替换套餐后，用户计费模式回到套餐窗口模式。
	if err := tx.Model(&User{}).Where("id = ?", userId).Update("billing_mode", BillingModePlan).Error; err != nil {
		return nil, err
	}
	// 不再自动改密钥状态：撤销套餐已不禁用密钥；管理员手动禁用的 Key 也不能因重新分配套餐被悄悄恢复。
	return sub, nil
}

func RevokeSubscription(id int) error {
	var sub Subscription
	if err := DB.First(&sub, id).Error; err != nil {
		return err
	}
	// 只停用订阅，不再顺手禁用密钥：无套餐拦截由用户准入层统一返回「无可用套餐」，
	// 避免撤销套餐后 Key 报 Invalid token，也便于重新分配套餐后立即恢复。
	return DB.Model(&Subscription{}).Where("id = ?", id).Update("status", SubscriptionInactive).Error
}

// ---------------------------------------------------------------- 用量

// clauseOnConflictAdd 主键冲突时累加用量（SQLite/MySQL/PG 通用）
func clauseOnConflictAdd(usage *PlanUsage) clause.OnConflict {
	return clause.OnConflict{
		Columns: []clause.Column{{Name: "subscription_id"}, {Name: "bucket_ts"}},
		DoUpdates: clause.Assignments(map[string]interface{}{
			"tokens":   gorm.Expr("tokens + ?", usage.Tokens),
			"quota":    gorm.Expr("quota + ?", usage.Quota),
			"requests": gorm.Expr("requests + ?", usage.Requests),
		}),
	}
}

func planBucketStart(ts int64) int64 {
	return ts - ts%planUsageBucketSeconds
}

// planUsageBucketUpper 返回当前窗口用量查询的桶时间上界（不含）。
// 窗口尚未结束时必须包含“当前正在累计的桶”，否则窗口最后不足 10 分钟的
// 用量会暂时不被计入限额（可在窗口末尾突发绕过）。
func planUsageBucketUpper(windowEnd, now int64) int64 {
	if now < windowEnd {
		return planBucketStart(windowEnd-1) + planUsageBucketSeconds
	}
	return planBucketStart(windowEnd)
}

// planWindowRange 返回订阅在某个窗口下的「当前周期」区间 [start, end)。
// 方案 B：所有窗口都从订阅时刻起算，按 span 整数倍向前推进，
// 例如 13:07 订阅 → 5h 周期为 13:07-18:07、18:07-23:07……
func planWindowRange(sub *Subscription, kind string, now int64) (int64, int64) {
	span := planWindowSeconds(kind)
	if span <= 0 {
		return now, now
	}
	start := sub.StartAt
	if now <= start {
		return start, start + span
	}
	idx := (now - start) / span
	windowStart := start + idx*span
	return windowStart, windowStart + span
}

// PlanUsageSummary 汇总某订阅四个窗口的已用量。
func PlanUsageSummary(sub *Subscription, plan *Plan) []PlanWindowStatus {
	if NormalizePlanBillingType(plan.BillingType) == PlanBillingWallet {
		return []PlanWindowStatus{}
	}
	kinds := []string{PlanWindow5h, PlanWindow1d, PlanWindow7d, PlanWindow30d}
	now := common.GetTimestamp()
	windows := make([]PlanWindowStatus, 0, len(kinds))
	for _, kind := range kinds {
		limit := plan.windowLimit(kind)
		if limit <= 0 {
			windows = append(windows, PlanWindowStatus{Kind: kind, Used: 0, Limit: 0, ResetAt: 0})
			continue
		}
		windowStart, windowEnd := planWindowRange(sub, kind, now)
		var used int64
		DB.Model(&PlanUsage{}).
			Where("subscription_id = ? and bucket_ts >= ? and bucket_ts < ?", sub.Id, planBucketStart(windowStart), planUsageBucketUpper(windowEnd, now)).
			Select("COALESCE(SUM(tokens), 0)").Scan(&used)
		windows = append(windows, PlanWindowStatus{
			Kind:    kind,
			Used:    used,
			Limit:   limit,
			StartAt: windowStart,
			EndAt:   windowEnd,
			ResetAt: windowEnd,
		})
	}
	return windows
}

// RecordPlanUsage 记录一次成功请求的用量。
// prompt/completion 为原始 token，cache 按套餐比例折算后计入。
func RecordPlanUsage(tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens int) {
	RecordPlanUsageWithQuota(tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, 0)
}

// CheckPlanQuotaForUser 按用户当前生效订阅校验套餐窗口（用于会话测试临时 Key Id=0 的场景）。
func CheckPlanQuotaForUser(userId int, modelName, group string) *PlanQuotaError {
	if userId <= 0 || IsAdmin(userId) {
		return nil
	}
	sub, plan, err := GetActiveSubscriptionByUser(userId)
	if err != nil || sub == nil || plan == nil {
		return nil
	}
	return checkPlanQuotaForSub(sub, plan, modelName, group)
}

func planScopeError(plan *Plan, modelName, group string) *PlanQuotaError {
	if !plan.matchesGroup(group) {
		return &PlanQuotaError{
			Window:    PlanScopeGroup,
			PlanTitle: plan.Title,
			ResetHint: "当前分组不在该套餐适用范围内，请联系管理员调整套餐或分组",
		}
	}
	if !plan.matchesModel(modelName) {
		return &PlanQuotaError{
			Window:    PlanScopeModel,
			PlanTitle: plan.Title,
			ResetHint: "当前模型不在该套餐适用范围内，请联系管理员调整套餐",
		}
	}
	return nil
}

func checkPlanQuotaForSub(sub *Subscription, plan *Plan, modelName, group string) *PlanQuotaError {
	if scopeErr := planScopeError(plan, modelName, group); scopeErr != nil {
		return scopeErr
	}
	now := common.GetTimestamp()
	if NormalizePlanBillingType(plan.BillingType) == PlanBillingWallet {
		used := planWalletUsed(sub.Id)
		limit := plan.WalletQuota
		if limit > 0 && used+ReservedBudget(PlanWalletReserveKey(sub.Id)) >= limit {
			return &PlanQuotaError{Window: "wallet", PlanTitle: plan.Title, Used: used + ReservedBudget(PlanWalletReserveKey(sub.Id)), Limit: limit, ResetHint: "充值或联系管理员调整套餐"}
		}
		return nil
	}
	for _, kind := range []string{PlanWindow5h, PlanWindow1d, PlanWindow7d, PlanWindow30d} {
		limit := plan.windowLimit(kind)
		if limit <= 0 {
			continue
		}
		windowStart, windowEnd := planWindowRange(sub, kind, now)
		var used int64
		DB.Model(&PlanUsage{}).
			Where("subscription_id = ? and bucket_ts >= ? and bucket_ts < ?", sub.Id, planBucketStart(windowStart), planUsageBucketUpper(windowEnd, now)).
			Select("COALESCE(SUM(tokens), 0)").Scan(&used)
		effectiveUsed := used + ReservedBudget(PlanTokensReserveKey(sub.Id))
		if effectiveUsed >= limit {
			return &PlanQuotaError{Window: kind, PlanTitle: plan.Title, Used: effectiveUsed, Limit: limit, ResetHint: time.Unix(windowEnd, 0).Format("01-02 15:04")}
		}
	}
	return nil
}

// RecordPlanUsageForUser 按用户当前生效订阅记录会话测试用量。
func RecordPlanUsageForUser(userId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int) {
	RecordPlanUsageForUserWithFixedPrice(userId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, false)
}

func RecordPlanUsageForUserWithFixedPrice(userId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int, fixedPrice bool) {
	if userId <= 0 || IsAdmin(userId) {
		return
	}
	sub, plan, err := GetActiveSubscriptionByUser(userId)
	if err != nil || sub == nil || plan == nil {
		return
	}
	recordPlanUsageForSub(sub, plan, modelName, group, promptTokens, completionTokens, cacheTokens, quota, fixedPrice)
}

func recordPlanUsageForSub(sub *Subscription, plan *Plan, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int, fixedPrice bool) {
	if !plan.matchesGroup(group) || !plan.matchesModel(modelName) {
		return
	}
	cache := int64(cacheTokens)
	if cache > int64(promptTokens) {
		cache = int64(promptTokens)
	}
	tokens := int64(promptTokens+completionTokens) - cache + int64(math.Round(float64(cache)*plan.CacheRatio))
	if NormalizePlanBillingType(plan.BillingType) == PlanBillingWallet {
		tokens = 0
	} else if (fixedPrice || tokens <= 0) && quota > 0 {
		// 固定价/按次/生图请求统一按 quota 折算为等量 token 记入套餐窗口。
		tokens = int64(quota)
	}
	if tokens <= 0 && quota <= 0 {
		return
	}
	bucket := planBucketStart(common.GetTimestamp())
	usage := PlanUsage{SubscriptionId: sub.Id, BucketTs: bucket, Tokens: tokens, Quota: int64(quota), Requests: 1}
	if err := DB.Clauses(clauseOnConflictAdd(&usage)).Create(&usage).Error; err != nil {
		common.SysError("failed to record plan usage: " + err.Error())
	}
}

// RecordPlanUsageWithQuota 记录一次成功请求的用量；钱包余额套餐同时累计实际扣费额度 quota。
func RecordPlanUsageWithQuota(tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens int, quota int) {
	RecordPlanUsageWithQuotaAndFixedPrice(tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, false)
}

func RecordPlanUsageWithQuotaAndFixedPrice(tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens int, quota int, fixedPrice bool) {
	sub, plan, err := GetActiveSubscriptionByToken(tokenId)
	if err != nil || sub == nil || plan == nil {
		return
	}
	recordPlanUsageForSub(sub, plan, modelName, group, promptTokens, completionTokens, cacheTokens, quota, fixedPrice)
}

// RecordPlanUsageForSubscription 按准入时固定的订阅 ID 记账（避免请求期间套餐被撤销/重分配导致漏记或记错）。
func RecordPlanUsageForSubscription(subId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int) {
	RecordPlanUsageForSubscriptionWithFixedPrice(subId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, false)
}

func RecordPlanUsageForSubscriptionWithFixedPrice(subId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int, fixedPrice bool) {
	if subId <= 0 {
		return
	}
	var sub Subscription
	if err := DB.First(&sub, subId).Error; err != nil {
		return
	}
	var plan Plan
	if err := DB.First(&plan, sub.PlanId).Error; err != nil {
		return
	}
	recordPlanUsageForSub(&sub, &plan, modelName, group, promptTokens, completionTokens, cacheTokens, quota, fixedPrice)
}

// RecordPlanBlocked 记录一次「套餐超限被拒」，用于报表统计。
func RecordPlanBlocked(tokenId int) {
	sub, plan, err := GetActiveSubscriptionByToken(tokenId)
	if err != nil || sub == nil || plan == nil {
		return
	}
	bucket := planBucketStart(common.GetTimestamp())
	usage := PlanUsage{SubscriptionId: sub.Id, BucketTs: bucket, Tokens: 0, BlockedCount: 1, Requests: 0}
	stmt := `INSERT INTO plan_usages (subscription_id, bucket_ts, tokens, blocked_count, requests)
VALUES (?, ?, 0, 1, 0)
ON CONFLICT (subscription_id, bucket_ts) DO UPDATE SET blocked_count = blocked_count + 1`
	if err := DB.Exec(stmt, usage.SubscriptionId, usage.BucketTs).Error; err != nil {
		common.SysError("failed to record plan blocked: " + err.Error())
	}
}

// CheckPlanQuota 判断该密钥的套餐是否还有余量。
// 返回 nil 表示放行（无套餐也放行，走钱包余额）。
func CheckPlanQuota(tokenId int, modelName, group string) *PlanQuotaError {
	token, tokenErr := GetTokenById(tokenId)
	if tokenErr != nil || NormalizeBillingMode(token.BillingMode) != BillingModePlan {
		return nil
	}
	sub, plan, err := GetActiveSubscriptionByToken(tokenId)
	if err != nil || sub == nil || plan == nil {
		return nil
	}
	if scopeErr := planScopeError(plan, modelName, group); scopeErr != nil {
		return scopeErr
	}
	now := common.GetTimestamp()
	// 钱包余额套餐：订阅有效期内累计额度用尽即拒绝
	if NormalizePlanBillingType(plan.BillingType) == PlanBillingWallet {
		used := planWalletUsed(sub.Id)
		limit := plan.WalletQuota
		reserved := ReservedBudget(PlanWalletReserveKey(sub.Id))
		if limit > 0 && used+reserved >= limit {
			return &PlanQuotaError{
				Window:    "wallet",
				PlanTitle: plan.Title,
				Used:      used + reserved,
				Limit:     limit,
				ResetHint: "充值或联系管理员调整套餐",
			}
		}
		return nil
	}
	// 严格按周期执行：5h / 1d / 7d / 30d 各自独立，任一窗口用尽即拒绝，无宽限
	for _, kind := range []string{PlanWindow5h, PlanWindow1d, PlanWindow7d, PlanWindow30d} {
		limit := plan.windowLimit(kind)
		if limit <= 0 {
			continue
		}
		windowStart, windowEnd := planWindowRange(sub, kind, now)
		var used int64
		DB.Model(&PlanUsage{}).
			Where("subscription_id = ? and bucket_ts >= ? and bucket_ts < ?", sub.Id, planBucketStart(windowStart), planUsageBucketUpper(windowEnd, now)).
			Select("COALESCE(SUM(tokens), 0)").Scan(&used)
		effectiveUsed := used + ReservedBudget(PlanTokensReserveKey(sub.Id))
		if effectiveUsed >= limit {
			return &PlanQuotaError{
				Window:    kind,
				PlanTitle: plan.Title,
				Used:      effectiveUsed,
				Limit:     limit,
				ResetHint: time.Unix(windowEnd, 0).Format("01-02 15:04"),
			}
		}
	}
	return nil
}

// PlanQuotaError 描述哪个窗口超限。
const (
	PlanScopeGroup = "group_scope"
	PlanScopeModel = "model_scope"
)

type PlanQuotaError struct {
	Window         string
	PlanTitle      string
	Used           int64
	Limit          int64
	ResetHint      string
	SubscriptionId int
}

func (e *PlanQuotaError) Error() string {
	return "套餐额度不足"
}

// PlanReportRow 套餐用量报表的一行：某个 key 在某套餐下的区间用量。
type PlanReportRow struct {
	UserId    int    `json:"user_id"`
	UserName  string `json:"user_name"`
	PlanId    int    `json:"plan_id"`
	PlanTitle string `json:"plan_title"`
	Tokens    int64  `json:"tokens"`
	Requests  int64  `json:"requests"`
	Blocked   int64  `json:"blocked"`
	LastAt    int64  `json:"last_at"`
}

// GetPlanUsageReport 按 key × 套餐 汇总区间内的套餐用量（已按缓存比例折算）。
func GetPlanUsageReport(start, end int64, planId int, keyword string) ([]PlanReportRow, error) {
	query := DB.Table("plan_usages AS u").
		Joins("JOIN subscriptions AS s ON s.id = u.subscription_id").
		Joins("JOIN users AS us ON us.id = s.user_id").
		Joins("JOIN plans AS p ON p.id = s.plan_id").
		Where("u.bucket_ts >= ? AND u.bucket_ts < ?", start, end).
		Select("s.user_id AS user_id, COALESCE(NULLIF(us.display_name,''), us.username) AS user_name, s.plan_id AS plan_id, " +
			"p.title AS plan_title, SUM(u.tokens) AS tokens, SUM(u.requests) AS requests, " +
			"SUM(u.blocked_count) AS blocked, MAX(u.bucket_ts) AS last_at").
		Group("s.user_id, user_name, s.plan_id, p.title").
		Order("tokens DESC")
	if planId > 0 {
		query = query.Where("s.plan_id = ?", planId)
	}
	if keyword != "" {
		query = query.Where("us.username LIKE ? OR us.display_name LIKE ?", "%"+keyword+"%", "%"+keyword+"%")
	}
	rows := make([]PlanReportRow, 0, 32)
	if err := query.Scan(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// GetPlanUsageDaily 报表里的按天趋势。
type PlanUsageDaily struct {
	Day      string `json:"day"`
	Tokens   int64  `json:"tokens"`
	Requests int64  `json:"requests"`
	Blocked  int64  `json:"blocked"`
}

func GetPlanUsageDaily(start, end int64, planId int) ([]PlanUsageDaily, error) {
	query := DB.Table("plan_usages AS u").
		Joins("JOIN subscriptions AS s ON s.id = u.subscription_id").
		Where("u.bucket_ts >= ? AND u.bucket_ts < ?", start, end).
		Select("strftime('%Y-%m-%d', u.bucket_ts, 'unixepoch', 'localtime') AS day, " +
			"SUM(u.tokens) AS tokens, SUM(u.requests) AS requests, SUM(u.blocked_count) AS blocked").
		Group("day").
		Order("day")
	if planId > 0 {
		query = query.Where("s.plan_id = ?", planId)
	}
	rows := make([]PlanUsageDaily, 0, 32)
	if err := query.Scan(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// ActiveSubscriptionRow 当前生效订阅 + 各窗口用量，用于管理端额度总览表。
type ActiveSubscriptionRow struct {
	SubscriptionId int                `json:"subscription_id"`
	UserId         int                `json:"user_id"`
	UserName       string             `json:"user_name"`
	BillingType    string             `json:"billing_type"`
	WalletQuota    int64              `json:"wallet_quota"`
	WalletUsed     int64              `json:"wallet_used"`
	PlanId         int                `json:"plan_id"`
	PlanTitle      string             `json:"plan_title"`
	StartAt        int64              `json:"start_at"`
	EndAt          int64              `json:"end_at"`
	Blocked        bool               `json:"blocked"`
	Windows        []PlanWindowStatus `json:"windows"`
}

// ListActiveSubscriptionsWithUsage 列出所有生效中的订阅及四窗口用量。
func ListActiveSubscriptionsWithUsage() ([]ActiveSubscriptionRow, error) {
	now := common.GetTimestamp()
	var subs []Subscription
	if err := DB.Where("status = ? and (end_at = 0 or end_at > ?)", SubscriptionActive, now).
		Order("id desc").Find(&subs).Error; err != nil {
		return nil, err
	}
	rows := make([]ActiveSubscriptionRow, 0, len(subs))
	for _, sub := range subs {
		var user User
		name := ""
		if err := DB.Select("id, username, display_name").First(&user, sub.UserId).Error; err != nil {
			continue
		}
		name = userDisplayLabel(&user)
		plan, err := GetPlanById(sub.PlanId)
		if err != nil || plan == nil {
			continue
		}
		windows := PlanUsageSummary(&sub, plan)
		blocked := false
		for _, window := range windows {
			if window.Grace {
				continue
			}
			if window.Limit > 0 && window.Used >= window.Limit {
				blocked = true
			}
		}
		billingType := NormalizePlanBillingType(plan.BillingType)
		walletUsed := int64(0)
		if billingType == PlanBillingWallet {
			walletUsed = planWalletUsed(sub.Id)
			if plan.WalletQuota > 0 && walletUsed >= plan.WalletQuota {
				blocked = true
			}
		}
		rows = append(rows, ActiveSubscriptionRow{
			SubscriptionId: sub.Id,
			UserId:         sub.UserId,
			UserName:       name,
			BillingType:    billingType,
			WalletQuota:    plan.WalletQuota,
			WalletUsed:     walletUsed,
			PlanId:         plan.Id,
			PlanTitle:      plan.Title,
			StartAt:        sub.StartAt,
			EndAt:          sub.EndAt,
			Blocked:        blocked,
			Windows:        windows,
		})
	}
	return rows, nil
}

// SubscriptionDetailRow 管理端订阅明细：订阅 + 用户名 + 套餐名 + 四窗口用量。
type SubscriptionDetailRow struct {
	Id          int                `json:"id"`
	UserId      int                `json:"user_id"`
	UserName    string             `json:"user_name"`
	BillingType string             `json:"billing_type"`
	WalletQuota int64              `json:"wallet_quota"`
	WalletUsed  int64              `json:"wallet_used"`
	PlanId      int                `json:"plan_id"`
	PlanTitle   string             `json:"plan_title"`
	Status      int                `json:"status"`
	StartAt     int64              `json:"start_at"`
	EndAt       int64              `json:"end_at"`
	Note        string             `json:"note"`
	Blocked     bool               `json:"blocked"`
	Windows     []PlanWindowStatus `json:"windows"`
}

// ListSubscriptionDetails 订阅明细列表；status 为空表示全部。
func ListSubscriptionDetails(status *int) ([]SubscriptionDetailRow, error) {
	q := DB.Model(&Subscription{})
	if status != nil {
		if *status == 2 {
			// 2 = 已过期：仍在生效标记但时间已过
			q = q.Where("status = ? and end_at > 0 and end_at <= ?", SubscriptionActive, common.GetTimestamp())
		} else {
			q = q.Where("status = ?", *status)
		}
	}
	var subs []Subscription
	if err := q.Order("id desc").Limit(500).Find(&subs).Error; err != nil {
		return nil, err
	}

	now := common.GetTimestamp()
	rows := make([]SubscriptionDetailRow, 0, len(subs))
	for _, sub := range subs {
		var user User
		name := ""
		if err := DB.Select("id, username, display_name").First(&user, sub.UserId).Error; err != nil {
			continue
		}
		name = userDisplayLabel(&user)
		plan, err := GetPlanById(sub.PlanId)
		if err != nil || plan == nil {
			continue
		}
		windows := PlanUsageSummary(&sub, plan)
		blocked := false
		for _, window := range windows {
			if window.Grace {
				continue
			}
			if window.Limit > 0 && window.Used >= window.Limit {
				blocked = true
			}
		}
		billingType := NormalizePlanBillingType(plan.BillingType)
		walletUsed := int64(0)
		if billingType == PlanBillingWallet {
			walletUsed = planWalletUsed(sub.Id)
			if plan.WalletQuota > 0 && walletUsed >= plan.WalletQuota {
				blocked = true
			}
		}
		rows = append(rows, SubscriptionDetailRow{
			Id:          sub.Id,
			UserId:      sub.UserId,
			UserName:    name,
			BillingType: billingType,
			WalletQuota: plan.WalletQuota,
			WalletUsed:  walletUsed,
			PlanId:      plan.Id,
			PlanTitle:   plan.Title,
			Status:      sub.Status,
			StartAt:     sub.StartAt,
			EndAt:       sub.EndAt,
			Note:        sub.Note,
			Blocked:     blocked && sub.Status == SubscriptionActive && (sub.EndAt == 0 || sub.EndAt > now),
			Windows:     windows,
		})
	}
	return rows, nil
}

// PlanUsageDailyKey 按天 × 用户的趋势（用于堆叠图）。
type PlanUsageDailyKey struct {
	Day      string `json:"day"`
	UserId   int    `json:"user_id"`
	UserName string `json:"user_name"`
	Tokens   int64  `json:"tokens"`
	Requests int64  `json:"requests"`
}

func GetPlanUsageDailyByKey(start, end int64, planId int) ([]PlanUsageDailyKey, error) {
	query := DB.Table("plan_usages AS u").
		Joins("JOIN subscriptions AS s ON s.id = u.subscription_id").
		Joins("JOIN users AS us ON us.id = s.user_id").
		Where("u.bucket_ts >= ? AND u.bucket_ts < ?", start, end).
		Select("strftime('%Y-%m-%d', u.bucket_ts, 'unixepoch', 'localtime') AS day, s.user_id AS user_id, " +
			"COALESCE(NULLIF(us.display_name,''), us.username) AS user_name, SUM(u.tokens) AS tokens, SUM(u.requests) AS requests").
		Group("day, s.user_id, user_name").
		Order("day")
	if planId > 0 {
		query = query.Where("s.plan_id = ?", planId)
	}
	rows := make([]PlanUsageDailyKey, 0, 64)
	if err := query.Scan(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// ResetSubscriptionUsage 清空某个订阅的全部用量（重置流量，不改变订阅有效期）。
func ResetSubscriptionUsage(subscriptionId int) error {
	if subscriptionId <= 0 {
		return errors.New("invalid subscription id")
	}
	return DB.Where("subscription_id = ?", subscriptionId).Delete(&PlanUsage{}).Error
}

// SubscriptionExists 判断订阅是否存在（重置流量前的校验）。
func SubscriptionExists(id int) (bool, error) {
	var count int64
	if err := DB.Model(&Subscription{}).Where("id = ?", id).Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

// PlanBlockLog 超限拒绝明细，便于排查「到底是谁被拦」。
type PlanBlockLog struct {
	Id           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	TokenId      int    `json:"token_id" gorm:"index"`
	TokenName    string `json:"token_name" gorm:"size:64;default:''"`
	PlanTitle    string `json:"plan_title" gorm:"size:64;default:''"`
	Window       string `json:"window" gorm:"size:8;default:''"`
	Used         int64  `json:"used" gorm:"default:0"`
	LimitVal     int64  `json:"limit" gorm:"default:0"`
	ModelName    string `json:"model_name" gorm:"size:128;default:''"`
	ModelRouteId int    `json:"model_route_id" gorm:"default:0"`
	CreatedAt    int64  `json:"created_at" gorm:"index"`
}

// RecordPlanBlockLog 落一条拒绝记录（最多保留最近 2000 条）。
func RecordPlanBlockLog(tokenId int, tokenName, planTitle, window, modelName string, used, limit int64) {
	routeId := 0
	if route, err := GetModelRouteByName(ResolveModelAlias(modelName)); err == nil && route != nil {
		routeId = route.Id
	}
	log := PlanBlockLog{
		TokenId:      tokenId,
		TokenName:    tokenName,
		PlanTitle:    planTitle,
		Window:       window,
		Used:         used,
		LimitVal:     limit,
		ModelName:    modelName,
		ModelRouteId: routeId,
		CreatedAt:    common.GetTimestamp(),
	}
	if err := DB.Create(&log).Error; err != nil {
		common.SysError("failed to record plan block log: " + err.Error())
		return
	}
	var count int64
	if err := DB.Model(&PlanBlockLog{}).Count(&count).Error; err == nil && count > 2000 {
		DB.Where("id <= ?", log.Id-2000).Delete(&PlanBlockLog{})
	}
}

// ListPlanBlockLogs 最近的拒绝记录。
func ListPlanBlockLogs(limit int) ([]PlanBlockLog, error) {
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	rows := make([]PlanBlockLog, 0, limit)
	err := DB.Order("id desc").Limit(limit).Find(&rows).Error
	return rows, err
}

// userDisplayLabel 用于订阅/报表展示：优先显示姓名，否则用户名。
func userDisplayLabel(user *User) string {
	if user == nil {
		return ""
	}
	if name := strings.TrimSpace(user.DisplayName); name != "" {
		return name
	}
	return user.Username
}

// planWalletUsed 钱包余额套餐已用额度（quota 单位）。
func planWalletUsed(subscriptionId int) int64 {
	var used int64
	DB.Model(&PlanUsage{}).Where("subscription_id = ?", subscriptionId).
		Select("COALESCE(SUM(quota), 0)").Scan(&used)
	return used
}

// RevokeUserSubscriptions 批量撤销指定用户的当前生效套餐，返回撤销份数。
func RevokeUserSubscriptions(userIds []int) (int, error) {
	if len(userIds) == 0 {
		return 0, nil
	}
	var subs []Subscription
	if err := DB.Where("user_id IN ? AND status = ?", userIds, SubscriptionActive).Find(&subs).Error; err != nil {
		return 0, err
	}
	count := 0
	for _, sub := range subs {
		if err := RevokeSubscription(sub.Id); err != nil {
			return count, err
		}
		count++
	}
	return count, nil
}
