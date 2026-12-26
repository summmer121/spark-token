package model

import (
	"errors"
	"math"

	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
)

// 每个密钥同一时间只有一种生效的计费模式。
const (
	BillingModePlan      = "plan"
	BillingModeTokenPack = "token_pack"
	BillingModeWallet    = "wallet"
)

func NormalizeBillingMode(mode string) string {
	switch mode {
	case BillingModeTokenPack:
		return BillingModeTokenPack
	case BillingModeWallet:
		return BillingModeWallet
	default:
		return BillingModePlan
	}
}

// TokenWalletTransaction 记录管理员对密钥钱包余额的调整，便于审计。
type TokenWalletTransaction struct {
	Id           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	TokenId      int    `json:"token_id" gorm:"index"`
	Amount       int64  `json:"amount"`
	BalanceAfter int64  `json:"balance_after"`
	Type         string `json:"type" gorm:"size:32;default:''"`
	Note         string `json:"note" gorm:"size:255;default:''"`
	OperatorId   int    `json:"operator_id" gorm:"default:0"`
	CreatedAt    int64  `json:"created_at" gorm:"index"`
}

// WeightedTokenUsage 按套餐规则折算 token：输入/输出 100%，缓存读取按 cache_ratio 折算。
func WeightedTokenUsage(promptTokens, completionTokens, cacheTokens int, cacheRatio float64) int64 {
	prompt := int64(promptTokens)
	completion := int64(completionTokens)
	cache := int64(cacheTokens)
	if prompt < 0 {
		prompt = 0
	}
	if completion < 0 {
		completion = 0
	}
	if cache < 0 {
		cache = 0
	}
	if cache > prompt {
		cache = prompt
	}
	if cacheRatio < 0 {
		cacheRatio = 0
	}
	if cacheRatio > 1 {
		cacheRatio = 1
	}
	return prompt + completion - cache + int64(math.Round(float64(cache)*cacheRatio))
}

// RecordTokenBillingUsage 根据密钥当前计费模式记账或扣费。
func RecordTokenBillingUsage(tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int) {
	RecordTokenBillingUsageWithSubscription(tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, 0)
}

// RecordTokenBillingUsageWithSubscription 同 RecordTokenBillingUsage，but plan 模式优先使用准入时固定的订阅 ID。
func RecordTokenBillingUsageWithSubscription(tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota, subscriptionId int) {
	token, err := GetTokenById(tokenId)
	if err != nil || token == nil {
		return
	}
	switch NormalizeBillingMode(token.BillingMode) {
	case BillingModeTokenPack:
		weighted := WeightedTokenUsage(promptTokens, completionTokens, cacheTokens, token.TokenPackCacheRatio)
		if weighted <= 0 {
			return
		}
		if err := DB.Model(&Token{}).Where("id = ?", tokenId).
			UpdateColumn("token_pack_used", gorm.Expr("token_pack_used + ?", weighted)).Error; err != nil {
			common.SysError(common.LogText("failed to record token pack usage: %s", err.Error()))
		}
	case BillingModeWallet:
		if quota <= 0 {
			return
		}
		// 余额不足时最后一笔请求最多扣到 0，下一次请求由前置校验拒绝。
		if err := DB.Model(&Token{}).Where("id = ?", tokenId).
			UpdateColumn("wallet_balance", gorm.Expr("CASE WHEN wallet_balance > ? THEN wallet_balance - ? ELSE 0 END", quota, quota)).Error; err != nil {
			common.SysError(common.LogText("failed to deduct wallet balance: %s", err.Error()))
		}
	default:
		if subscriptionId > 0 {
			RecordPlanUsageForSubscription(subscriptionId, modelName, group, promptTokens, completionTokens, cacheTokens, quota)
		} else {
			RecordPlanUsageWithQuota(tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, quota)
		}
	}
}

type TokenPackOverviewRow struct {
	TokenId    int     `json:"token_id"`
	TokenName  string  `json:"token_name"`
	Total      int64   `json:"total"`
	Used       int64   `json:"used"`
	Remaining  int64   `json:"remaining"`
	CacheRatio float64 `json:"cache_ratio"`
	Blocked    bool    `json:"blocked"`
	Enabled    bool    `json:"enabled"`
}

type WalletOverviewRow struct {
	TokenId    int     `json:"token_id"`
	TokenName  string  `json:"token_name"`
	Balance    int64   `json:"balance"`
	BalanceUSD float64 `json:"balance_usd"`
	Blocked    bool    `json:"blocked"`
	Enabled    bool    `json:"enabled"`
}

type BillingOverview struct {
	Subscriptions []SubscriptionDetailRow `json:"subscriptions"`
	TokenPacks    []TokenPackOverviewRow  `json:"token_packs"`
	Wallets       []WalletOverviewRow     `json:"wallets"`
}

// GetBillingOverview 管理端统一计费总览：按套餐窗口 / 一次性Token包 / 钱包余额分模块返回。
func GetBillingOverview() (*BillingOverview, error) {
	status := SubscriptionActive
	subs, err := ListSubscriptionDetails(&status)
	if err != nil {
		return nil, err
	}
	overview := &BillingOverview{
		Subscriptions: subs,
		TokenPacks:    make([]TokenPackOverviewRow, 0),
		Wallets:       make([]WalletOverviewRow, 0),
	}

	var packTokens []Token
	if err := DB.Where("billing_mode = ?", BillingModeTokenPack).Order("id desc").Find(&packTokens).Error; err != nil {
		return nil, err
	}
	for _, token := range packTokens {
		remaining := token.TokenPackTotal - token.TokenPackUsed
		if remaining < 0 {
			remaining = 0
		}
		overview.TokenPacks = append(overview.TokenPacks, TokenPackOverviewRow{
			TokenId:    token.Id,
			TokenName:  token.Name,
			Total:      token.TokenPackTotal,
			Used:       token.TokenPackUsed,
			Remaining:  remaining,
			CacheRatio: token.TokenPackCacheRatio,
			Blocked:    token.TokenPackTotal <= 0 || token.TokenPackUsed >= token.TokenPackTotal,
			Enabled:    token.Status == common.TokenStatusEnabled,
		})
	}

	var walletTokens []Token
	if err := DB.Where("billing_mode = ?", BillingModeWallet).Order("id desc").Find(&walletTokens).Error; err != nil {
		return nil, err
	}
	for _, token := range walletTokens {
		usd := 0.0
		if common.QuotaPerUnit > 0 {
			usd = float64(token.WalletBalance) / common.QuotaPerUnit
		}
		overview.Wallets = append(overview.Wallets, WalletOverviewRow{
			TokenId:    token.Id,
			TokenName:  token.Name,
			Balance:    token.WalletBalance,
			BalanceUSD: usd,
			Blocked:    token.WalletBalance <= 0,
			Enabled:    token.Status == common.TokenStatusEnabled,
		})
	}
	return overview, nil
}

func GetTokenBillingStatus(token *Token) *PlanStatusSnapshot {
	if token == nil {
		return nil
	}
	mode := NormalizeBillingMode(token.BillingMode)
	snap := &PlanStatusSnapshot{
		BillingMode:         mode,
		TokenPackTotal:      token.TokenPackTotal,
		TokenPackUsed:       token.TokenPackUsed,
		TokenPackCacheRatio: token.TokenPackCacheRatio,
		WalletBalance:       token.WalletBalance,
		Windows:             []PlanWindowStatus{},
	}
	if common.QuotaPerUnit > 0 {
		snap.WalletBalanceUSD = float64(token.WalletBalance) / common.QuotaPerUnit
	}
	switch mode {
	case BillingModeTokenPack:
		snap.Blocked = token.TokenPackTotal <= 0 || token.TokenPackUsed >= token.TokenPackTotal
	case BillingModeWallet:
		snap.Blocked = token.WalletBalance <= 0
	default:
		sub, plan, err := GetActiveSubscriptionByToken(token.Id)
		if err == nil && sub != nil && plan != nil {
			snap.SubscriptionId = sub.Id
			snap.PlanId = plan.Id
			snap.PlanTitle = plan.Title
			snap.EndAt = sub.EndAt
			snap.CacheRatio = plan.CacheRatio
			if NormalizePlanBillingType(plan.BillingType) == PlanBillingWallet {
				snap.BillingType = PlanBillingWallet
				snap.WalletQuota = plan.WalletQuota
				snap.WalletUsed = planWalletUsed(sub.Id)
				if plan.WalletQuota > 0 && snap.WalletUsed >= plan.WalletQuota {
					snap.Blocked = true
				}
			} else {
				snap.BillingType = PlanBillingToken
				snap.Windows = PlanUsageSummary(sub, plan)
				for _, window := range snap.Windows {
					if window.Limit > 0 && window.Used >= window.Limit {
						snap.Blocked = true
					}
				}
			}
		}
	}
	return snap
}

func invalidateTokenCacheByTokens(tokens []Token) {
	for _, token := range tokens {
		if token.Key == "" {
			continue
		}
		if err := invalidateTokenCacheForMutation(token.Key); err != nil {
			common.SysLog(common.LogText("failed to invalidate token cache: %s", err.Error()))
		}
	}
}

func AdjustTokenWalletBalance(tokenIds []int, delta int64, note string, operatorId int) error {
	if len(tokenIds) == 0 {
		return errors.New("请选择密钥")
	}
	if delta == 0 {
		return nil
	}
	tx := DB.Begin()
	if tx.Error != nil {
		return tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
			panic(r)
		}
	}()
	tokens := make([]Token, 0, len(tokenIds))
	now := common.GetTimestamp()
	for _, tokenId := range tokenIds {
		var token Token
		if err := tx.First(&token, tokenId).Error; err != nil {
			tx.Rollback()
			return err
		}
		if NormalizeBillingMode(token.BillingMode) != BillingModeWallet {
			tx.Rollback()
			return errors.New("仅钱包余额模式支持充值或调整余额")
		}
		newBalance := token.WalletBalance + delta
		if newBalance < 0 {
			tx.Rollback()
			return errors.New("调整后余额不能为负数")
		}
		if err := tx.Model(&Token{}).Where("id = ?", tokenId).UpdateColumn("wallet_balance", newBalance).Error; err != nil {
			tx.Rollback()
			return err
		}
		txType := "adjust"
		if delta > 0 {
			txType = "topup"
		} else if delta < 0 {
			txType = "deduct"
		}
		if err := tx.Create(&TokenWalletTransaction{
			TokenId:      tokenId,
			Amount:       delta,
			BalanceAfter: newBalance,
			Type:         txType,
			Note:         note,
			OperatorId:   operatorId,
			CreatedAt:    now,
		}).Error; err != nil {
			tx.Rollback()
			return err
		}
		tokens = append(tokens, token)
	}
	if err := tx.Commit().Error; err != nil {
		return err
	}
	invalidateTokenCacheByTokens(tokens)
	return nil
}

func RecordInitialWalletBalance(tokenId int, balance int64, operatorId int) error {
	return DB.Create(&TokenWalletTransaction{
		TokenId:      tokenId,
		Amount:       balance,
		BalanceAfter: balance,
		Type:         "initial",
		Note:         "创建密钥时设置",
		OperatorId:   operatorId,
		CreatedAt:    common.GetTimestamp(),
	}).Error
}

func AssignTokenPack(tokenIds []int, totalTokens int64, cacheRatio float64, note string, createdBy int) error {
	if len(tokenIds) == 0 {
		return errors.New("请选择密钥")
	}
	if totalTokens <= 0 {
		return errors.New("Token 包额度必须大于 0")
	}
	if cacheRatio < 0 || cacheRatio > 1 {
		return errors.New("缓存计入比例必须在 0 到 1 之间")
	}
	tx := DB.Begin()
	if tx.Error != nil {
		return tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
			panic(r)
		}
	}()
	tokens := make([]Token, 0, len(tokenIds))
	for _, tokenId := range tokenIds {
		var token Token
		if err := tx.First(&token, tokenId).Error; err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Model(&Subscription{}).
			Where("token_id = ? and status = ?", tokenId, SubscriptionActive).
			Update("status", SubscriptionInactive).Error; err != nil {
			tx.Rollback()
			return err
		}
		preserveUsed := NormalizeBillingMode(token.BillingMode) == BillingModeTokenPack
		if preserveUsed && totalTokens < token.TokenPackUsed {
			tx.Rollback()
			return errors.New("Token 包总额不能小于已用量")
		}
		updates := map[string]any{
			"billing_mode":           BillingModeTokenPack,
			"token_pack_total":       totalTokens,
			"token_pack_cache_ratio": cacheRatio,
			// 切换为非套餐模式后不再受原套餐到期时间约束
			"expired_time": int64(-1),
		}
		if !preserveUsed {
			updates["token_pack_used"] = 0
		}
		if err := tx.Model(&Token{}).Where("id = ?", tokenId).Updates(updates).Error; err != nil {
			tx.Rollback()
			return err
		}
		tokens = append(tokens, token)
	}
	if err := tx.Commit().Error; err != nil {
		return err
	}
	invalidateTokenCacheByTokens(tokens)
	return nil
}

func AssignTokenWallet(tokenIds []int, balance int64, note string, createdBy int) error {
	if len(tokenIds) == 0 {
		return errors.New("请选择密钥")
	}
	if balance < 0 {
		return errors.New("钱包余额不能为负数")
	}
	tx := DB.Begin()
	if tx.Error != nil {
		return tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
			panic(r)
		}
	}()
	tokens := make([]Token, 0, len(tokenIds))
	now := common.GetTimestamp()
	for _, tokenId := range tokenIds {
		var token Token
		if err := tx.First(&token, tokenId).Error; err != nil {
			tx.Rollback()
			return err
		}
		oldBalance := token.WalletBalance
		oldMode := NormalizeBillingMode(token.BillingMode)
		if err := tx.Model(&Subscription{}).
			Where("token_id = ? and status = ?", tokenId, SubscriptionActive).
			Update("status", SubscriptionInactive).Error; err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Model(&Token{}).Where("id = ?", tokenId).Updates(map[string]any{
			"billing_mode":   BillingModeWallet,
			"wallet_balance": balance,
			"expired_time":   int64(-1),
		}).Error; err != nil {
			tx.Rollback()
			return err
		}
		delta := balance - oldBalance
		if delta != 0 || oldMode != BillingModeWallet {
			record := TokenWalletTransaction{
				TokenId:      tokenId,
				Amount:       delta,
				BalanceAfter: balance,
				Type:         "set",
				Note:         note,
				OperatorId:   createdBy,
				CreatedAt:    now,
			}
			if err := tx.Create(&record).Error; err != nil {
				tx.Rollback()
				return err
			}
		}
		tokens = append(tokens, token)
	}
	if err := tx.Commit().Error; err != nil {
		return err
	}
	invalidateTokenCacheByTokens(tokens)
	return nil
}
