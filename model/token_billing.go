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
	UserId       int    `json:"user_id" gorm:"index;default:0"`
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
	RecordTokenBillingUsageWithBillingMode(tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, "", subscriptionId)
}

// RecordTokenBillingUsageWithBillingMode 使用准入时冻结的计费模式记账；billingMode 为空时回退读取用户当前模式。
func RecordTokenBillingUsageWithBillingMode(tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int, billingMode string, subscriptionId int) {
	RecordTokenBillingUsageWithBillingModeAndFixedPrice(tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, billingMode, subscriptionId, false)
}

func RecordTokenBillingUsageWithBillingModeAndFixedPrice(tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota int, billingMode string, subscriptionId int, fixedPrice bool) {
	token, err := GetTokenById(tokenId)
	if err != nil || token == nil {
		return
	}
	var user User
	if err := DB.Select("id", "role", "billing_mode", "pack_total", "pack_used", "token_pack_cache_ratio", "wallet_balance").
		First(&user, token.UserId).Error; err != nil {
		return
	}
	applyUserBillingUsage(&user, billingMode, tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, subscriptionId, fixedPrice)
}

// applyUserBillingUsage 按计费模式扣减用户级 Token 包 / 钱包或记录套餐用量。
// Token 包按加权 token 计费；固定价/按次/生图等无 token 用量的请求按 quota 折算为等量 token，避免 0 扣费。
func applyUserBillingUsage(user *User, billingMode string, tokenId int, modelName, group string, promptTokens, completionTokens, cacheTokens, quota, subscriptionId int, fixedPrice bool) {
	if user == nil {
		return
	}
	// 管理员旁路计费：不扣钱包/Token 包，也不写套餐用量，避免准入放行与结算扣费口径矛盾。
	if user.Role >= common.RoleAdminUser {
		return
	}
	mode := NormalizeBillingMode(billingMode)
	if billingMode == "" {
		mode = UserBillingMode(user)
	}
	switch mode {
	case BillingModeTokenPack:
		weighted := WeightedTokenUsage(promptTokens, completionTokens, cacheTokens, user.TokenPackCacheRatio)
		if (fixedPrice || weighted <= 0) && quota > 0 {
			weighted = int64(quota)
		}
		if weighted <= 0 {
			return
		}
		if err := DB.Model(&User{}).Where("id = ?", user.Id).
			UpdateColumn("pack_used", gorm.Expr("pack_used + ?", weighted)).Error; err != nil {
			common.SysError(common.LogText("failed to record user token pack usage: %s", err.Error()))
		}
	case BillingModeWallet:
		if quota <= 0 {
			return
		}
		// 余额不足时最后一笔请求最多扣到 0，下一次请求由前置校验拒绝。
		if err := DB.Model(&User{}).Where("id = ?", user.Id).
			UpdateColumn("wallet_balance", gorm.Expr("CASE WHEN wallet_balance > ? THEN wallet_balance - ? ELSE 0 END", quota, quota)).Error; err != nil {
			common.SysError(common.LogText("failed to deduct user wallet balance: %s", err.Error()))
		}
	default:
		if subscriptionId > 0 {
			RecordPlanUsageForSubscriptionWithFixedPrice(subscriptionId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, fixedPrice)
		} else if tokenId > 0 {
			RecordPlanUsageWithQuotaAndFixedPrice(tokenId, modelName, group, promptTokens, completionTokens, cacheTokens, quota, fixedPrice)
		} else {
			RecordPlanUsageForUserWithFixedPrice(user.Id, modelName, group, promptTokens, completionTokens, cacheTokens, quota, fixedPrice)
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

	var packUsers []User
	if err := DB.Where("billing_mode = ?", BillingModeTokenPack).Order("id desc").Find(&packUsers).Error; err != nil {
		return nil, err
	}
	for _, user := range packUsers {
		remaining := user.PackTotal - user.PackUsed
		if remaining < 0 {
			remaining = 0
		}
		name := userDisplayLabel(&user)
		if name == "" {
			name = user.Username
		}
		overview.TokenPacks = append(overview.TokenPacks, TokenPackOverviewRow{
			TokenId:    user.Id,
			TokenName:  name,
			Total:      user.PackTotal,
			Used:       user.PackUsed,
			Remaining:  remaining,
			CacheRatio: user.TokenPackCacheRatio,
			Blocked:    user.PackTotal <= 0 || user.PackUsed >= user.PackTotal,
			Enabled:    user.Status == common.UserStatusEnabled,
		})
	}

	var walletUsers []User
	if err := DB.Where("billing_mode = ?", BillingModeWallet).Order("id desc").Find(&walletUsers).Error; err != nil {
		return nil, err
	}
	for _, user := range walletUsers {
		usd := 0.0
		if common.QuotaPerUnit > 0 {
			usd = float64(user.WalletBalance) / common.QuotaPerUnit
		}
		name := userDisplayLabel(&user)
		if name == "" {
			name = user.Username
		}
		overview.Wallets = append(overview.Wallets, WalletOverviewRow{
			TokenId:    user.Id,
			TokenName:  name,
			Balance:    user.WalletBalance,
			BalanceUSD: usd,
			Blocked:    user.WalletBalance <= 0,
			Enabled:    user.Status == common.UserStatusEnabled,
		})
	}
	return overview, nil
}

func GetTokenBillingStatus(token *Token) *PlanStatusSnapshot {
	if token == nil {
		return nil
	}
	user, err := GetUserById(token.UserId, false)
	if err != nil || user == nil {
		return nil
	}
	return getUserBillingStatus(user)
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
