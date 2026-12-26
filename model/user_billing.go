package model

import (
	"errors"

	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// UserBillingMode 返回用户当前生效的计费模式（默认 plan）。
func UserBillingMode(user *User) string {
	if user == nil {
		return BillingModePlan
	}
	return NormalizeBillingMode(user.BillingMode)
}

// GetUserBillingStatus 返回用户级计费状态快照（套餐窗口 / Token 包 / 钱包余额）。
func GetUserBillingStatus(userId int) *PlanStatusSnapshot {
	if userId <= 0 {
		return nil
	}
	user, err := GetUserById(userId, false)
	if err != nil || user == nil {
		return nil
	}
	return getUserBillingStatus(user)
}

func getUserBillingStatus(user *User) *PlanStatusSnapshot {
	mode := UserBillingMode(user)
	snap := &PlanStatusSnapshot{
		BillingMode:         mode,
		TokenPackTotal:      user.PackTotal,
		TokenPackUsed:       user.PackUsed,
		TokenPackCacheRatio: user.TokenPackCacheRatio,
		WalletBalance:       user.WalletBalance,
		Windows:             []PlanWindowStatus{},
	}
	if common.QuotaPerUnit > 0 {
		snap.WalletBalanceUSD = float64(user.WalletBalance) / common.QuotaPerUnit
	}
	switch mode {
	case BillingModeTokenPack:
		snap.Blocked = user.PackTotal <= 0 || user.PackUsed >= user.PackTotal
	case BillingModeWallet:
		snap.Blocked = user.WalletBalance <= 0
	default:
		sub, plan, err := GetActiveSubscriptionByUser(user.Id)
		if err == nil && sub != nil && plan != nil {
			snap.SubscriptionId = sub.Id
			snap.PlanId = plan.Id
			snap.PlanTitle = plan.Title
			snap.EndAt = sub.EndAt
			snap.CacheRatio = plan.CacheRatio
			// 套餐窗口/余额耗尽但仍有用户级叠加包时，请求会被放行并消耗叠加包，
			// 因此不能标记为 blocked，避免状态与真实可调用结果不一致。
			hasPack := user.PackTotal > user.PackUsed
			if NormalizePlanBillingType(plan.BillingType) == PlanBillingWallet {
				snap.BillingType = PlanBillingWallet
				snap.WalletQuota = plan.WalletQuota
				snap.WalletUsed = planWalletUsed(sub.Id)
				if plan.WalletQuota > 0 && snap.WalletUsed >= plan.WalletQuota && !hasPack {
					snap.Blocked = true
				}
			} else {
				snap.BillingType = PlanBillingToken
				snap.Windows = PlanUsageSummary(sub, plan)
				for _, window := range snap.Windows {
					if window.Limit > 0 && window.Used >= window.Limit && !hasPack {
						snap.Blocked = true
					}
				}
			}
		} else {
			// plan 模式没有生效订阅时，实际转发会被拒绝，快照不能显示为可用。
			snap.Blocked = true
		}
	}
	if user.Role >= common.RoleAdminUser {
		// 管理员旁路所有计费限制，状态也要与真实调用结果一致。
		snap.Blocked = false
	}
	return snap
}

// GetUserBillingStatuses 批量返回用户计费状态。
func GetUserBillingStatuses(userIds []int) map[int]*PlanStatusSnapshot {
	out := make(map[int]*PlanStatusSnapshot, len(userIds))
	if len(userIds) == 0 {
		return out
	}
	var users []User
	if err := DB.Where("id IN ?", userIds).Find(&users).Error; err != nil {
		return out
	}
	for i := range users {
		u := &users[i]
		out[u.Id] = getUserBillingStatus(u)
	}
	return out
}

// SetUsersBillingMode 仅切换模式（不改余额），用于分配套餐后标记为 plan。
func SetUsersBillingMode(userIds []int, mode string) error {
	if len(userIds) == 0 {
		return nil
	}
	mode = NormalizeBillingMode(mode)
	if err := DB.Model(&User{}).Where("id IN ?", userIds).Update("billing_mode", mode).Error; err != nil {
		return err
	}
	invalidateUserBillingCaches(userIds)
	return nil
}

func invalidateUserBillingCaches(userIds []int) {
	if len(userIds) == 0 {
		return
	}
	var tokens []Token
	if err := DB.Select("id", "key", "user_id").Where("user_id IN ?", userIds).Find(&tokens).Error; err == nil {
		invalidateTokenCacheByTokens(tokens)
	}
	for _, id := range userIds {
		_ = invalidateUserCache(id)
	}
}

// AssignUserTokenPack 将用户切换为「一次性 Token 包」模式并设置额度。
func AssignUserTokenPack(userIds []int, totalTokens int64, cacheRatio float64, note string, operatorId int) error {
	if len(userIds) == 0 {
		return errors.New("请选择用户")
	}
	if totalTokens <= 0 {
		return errors.New("Token 包额度必须大于 0")
	}
	if cacheRatio < 0 || cacheRatio > 1 {
		return errors.New("缓存计入比例必须在 0 到 1 之间")
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		for _, userId := range userIds {
			var user User
			if err := tx.First(&user, userId).Error; err != nil {
				return err
			}
			preserveUsed := UserBillingMode(&user) == BillingModeTokenPack
			if preserveUsed && totalTokens < user.PackUsed {
				return errors.New("Token 包总额不能小于已用量")
			}
			updates := map[string]any{
				"billing_mode":           BillingModeTokenPack,
				"pack_total":             totalTokens,
				"token_pack_cache_ratio": cacheRatio,
			}
			if !preserveUsed {
				updates["pack_used"] = 0
			}
			if err := tx.Model(&User{}).Where("id = ?", userId).Updates(updates).Error; err != nil {
				return err
			}
			if err := tx.Model(&Subscription{}).Where("user_id = ? AND status = ?", userId, SubscriptionActive).
				Update("status", SubscriptionInactive).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	invalidateUserBillingCaches(userIds)
	return nil
}

// AssignUserWalletBalance 将用户切换为钱包余额模式并设定余额。
func AssignUserWalletBalance(userIds []int, balance int64, note string, operatorId int) error {
	if len(userIds) == 0 {
		return errors.New("请选择用户")
	}
	if balance < 0 {
		return errors.New("钱包余额不能为负数")
	}
	now := common.GetTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		for _, userId := range userIds {
			var user User
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, userId).Error; err != nil {
				return err
			}
			oldMode := UserBillingMode(&user)
			delta := balance - user.WalletBalance
			if err := tx.Model(&User{}).Where("id = ?", userId).Updates(map[string]any{
				"billing_mode":   BillingModeWallet,
				"wallet_balance": balance,
			}).Error; err != nil {
				return err
			}
			if err := tx.Model(&Subscription{}).Where("user_id = ? AND status = ?", userId, SubscriptionActive).
				Update("status", SubscriptionInactive).Error; err != nil {
				return err
			}
			if delta != 0 || oldMode != BillingModeWallet {
				if err := tx.Create(&TokenWalletTransaction{
					UserId:       userId,
					Amount:       delta,
					BalanceAfter: balance,
					Type:         "set",
					Note:         note,
					OperatorId:   operatorId,
					CreatedAt:    now,
				}).Error; err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	invalidateUserBillingCaches(userIds)
	return nil
}

// AdjustUserWalletBalance 在钱包模式下为用户充值/扣减余额。
func AdjustUserWalletBalance(userIds []int, delta int64, note string, operatorId int) error {
	if len(userIds) == 0 {
		return errors.New("请选择用户")
	}
	if delta == 0 {
		return nil
	}
	now := common.GetTimestamp()
	err := DB.Transaction(func(tx *gorm.DB) error {
		for _, userId := range userIds {
			var user User
			if err := tx.First(&user, userId).Error; err != nil {
				return err
			}
			if UserBillingMode(&user) != BillingModeWallet {
				return errors.New("仅钱包余额模式支持充值或调整余额")
			}
			// 使用原子表达式避免读改写覆盖并发请求刚扣掉的余额。
			result := tx.Model(&User{}).
				Where("id = ? AND billing_mode = ?", userId, BillingModeWallet).
				UpdateColumn("wallet_balance", gorm.Expr("wallet_balance + ?", delta))
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return errors.New("仅钱包余额模式支持充值或调整余额")
			}
			var updated User
			if err := tx.Select("id", "wallet_balance").First(&updated, userId).Error; err != nil {
				return err
			}
			if updated.WalletBalance < 0 {
				return errors.New("调整后余额不能为负数")
			}
			newBalance := updated.WalletBalance
			txType := "adjust"
			if delta > 0 {
				txType = "topup"
			} else {
				txType = "deduct"
			}
			if err := tx.Create(&TokenWalletTransaction{
				UserId:       userId,
				Amount:       delta,
				BalanceAfter: newBalance,
				Type:         txType,
				Note:         note,
				OperatorId:   operatorId,
				CreatedAt:    now,
			}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	invalidateUserBillingCaches(userIds)
	return nil
}

// MigrateTokenBillingToUser 启动时把历史按密钥的 Token 包 / 钱包余额合并迁移到用户账户。
// 规则：同一用户所有密钥余额求和；已删除用户的密钥不迁移；迁移后清空密钥级计费字段（幂等）。
func MigrateTokenBillingToUser() error {
	var tokens []Token
	if err := DB.Where("billing_mode IS NOT NULL AND billing_mode <> '' AND billing_mode <> ?", BillingModePlan).
		Find(&tokens).Error; err != nil {
		return err
	}
	if len(tokens) == 0 {
		return nil
	}
	type agg struct {
		wallet    int64
		packTotal int64
		packUsed  int64
		hasPack   bool
		hasWallet bool
		wallets   int64
	}
	byUser := make(map[int]*agg)
	// 只迁移存在（未软删）用户的密钥
	var userIds []int
	seen := map[int]bool{}
	for _, tk := range tokens {
		if tk.UserId <= 0 || seen[tk.UserId] {
			continue
		}
		var count int64
		if err := DB.Model(&User{}).Where("id = ?", tk.UserId).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			seen[tk.UserId] = true
			userIds = append(userIds, tk.UserId)
		}
	}
	for _, tk := range tokens {
		if !seen[tk.UserId] {
			continue
		}
		a := byUser[tk.UserId]
		if a == nil {
			a = &agg{}
			byUser[tk.UserId] = a
		}
		switch NormalizeBillingMode(tk.BillingMode) {
		case BillingModeWallet:
			a.wallet += tk.WalletBalance
			a.wallets++
			a.hasWallet = true
		case BillingModeTokenPack:
			if tk.TokenPackTotal > 0 {
				a.packTotal += tk.TokenPackTotal
				a.packUsed += tk.TokenPackUsed
				a.hasPack = true
			}
		}
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		now := common.GetTimestamp()
		for _, userId := range userIds {
			a := byUser[userId]
			if a == nil {
				continue
			}
			var user User
			if err := tx.First(&user, userId).Error; err != nil {
				return err
			}
			updates := map[string]any{}
			modeSet := false
			if a.hasWallet && a.wallet > 0 {
				updates["wallet_balance"] = user.WalletBalance + a.wallet
				if NormalizeBillingMode(user.BillingMode) == BillingModePlan {
					updates["billing_mode"] = BillingModeWallet
					modeSet = true
				}
				if err := tx.Create(&TokenWalletTransaction{
					UserId:       userId,
					Amount:       a.wallet,
					BalanceAfter: user.WalletBalance + a.wallet,
					Type:         "migrate",
					Note:         "由密钥钱包余额合并迁移",
					CreatedAt:    now,
				}).Error; err != nil {
					return err
				}
			}
			if a.hasPack && a.packTotal > 0 {
				updates["pack_total"] = user.PackTotal + a.packTotal
				updates["pack_used"] = user.PackUsed + a.packUsed
				if !modeSet && NormalizeBillingMode(user.BillingMode) == BillingModePlan {
					updates["billing_mode"] = BillingModeTokenPack
				}
			}
			if len(updates) > 0 {
				if err := tx.Model(&User{}).Where("id = ?", userId).Updates(updates).Error; err != nil {
					return err
				}
			}
		}
		// 清空密钥级计费配置，避免继续被读取
		if err := tx.Model(&Token{}).
			Where("billing_mode IS NOT NULL AND billing_mode <> '' AND billing_mode <> ?", BillingModePlan).
			Updates(map[string]any{
				"billing_mode":           BillingModePlan,
				"token_pack_total":       0,
				"token_pack_used":        0,
				"token_pack_cache_ratio": 1,
				"wallet_balance":         0,
			}).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return err
	}
	invalidateUserBillingCaches(userIds)
	common.SysLog(common.LogText("migrated token-level billing to user-level for %d users", len(userIds)))
	return nil
}

// RecordUserBillingUsage 按指定/当前用户计费模式记一次请求消费（用于 playground 等 TokenId=0 场景）。
func RecordUserBillingUsage(userId int, billingMode, modelName, group string, promptTokens, completionTokens, cacheTokens, quota, subscriptionId int) {
	RecordUserBillingUsageWithFixedPrice(userId, billingMode, modelName, group, promptTokens, completionTokens, cacheTokens, quota, subscriptionId, false)
}

func RecordUserBillingUsageWithFixedPrice(userId int, billingMode, modelName, group string, promptTokens, completionTokens, cacheTokens, quota, subscriptionId int, fixedPrice bool) {
	if userId <= 0 {
		return
	}
	var user User
	if err := DB.Select("id", "role", "billing_mode", "pack_total", "pack_used", "token_pack_cache_ratio", "wallet_balance").
		First(&user, userId).Error; err != nil {
		return
	}
	applyUserBillingUsage(&user, billingMode, 0, modelName, group, promptTokens, completionTokens, cacheTokens, quota, subscriptionId, fixedPrice)
}
