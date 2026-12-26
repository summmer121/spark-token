package model

import (
	"sync"
	"time"
)

// BudgetReservation 表示一次请求在准入阶段预占的额度（token 或 quota）。
// 单实例进程内有效；请求结束（成功或失败）后由调用方释放。
type BudgetReservation struct {
	Key    string
	Amount int64
}

type budgetReservationEntry struct {
	amount  int64
	expires time.Time
}

var (
	budgetReserveMu sync.Mutex
	// key -> 预占额度合计。expires 用于兜底清理异常未释放的预占。
	budgetReservations = map[string]*budgetReservationEntry{}
)

const budgetReservationTTL = 30 * time.Minute

func PlanTokensReserveKey(subscriptionId int) string {
	return "plan_tokens:" + reserveItoa(subscriptionId)
}
func PlanWalletReserveKey(subscriptionId int) string {
	return "plan_wallet:" + reserveItoa(subscriptionId)
}
func TokenPackReserveKey(tokenId int) string {
	return "token_pack:" + reserveItoa(tokenId)
}
func TokenWalletReserveKey(tokenId int) string {
	return "token_wallet:" + reserveItoa(tokenId)
}
func UserWalletReserveKey(userId int) string {
	return "user_wallet:" + reserveItoa(userId)
}

func UserPackReserveKey(userId int) string {
	return "user_pack:" + reserveItoa(userId)
}

func reserveItoa(v int) string {
	if v == 0 {
		return "0"
	}
	neg := v < 0
	if neg {
		v = -v
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

// ReservedBudget 返回指定 key 当前未释放的预占额度。
func ReservedBudget(key string) int64 {
	budgetReserveMu.Lock()
	defer budgetReserveMu.Unlock()
	now := time.Now()
	entry, ok := budgetReservations[key]
	if !ok {
		return 0
	}
	if now.After(entry.expires) {
		delete(budgetReservations, key)
		return 0
	}
	return entry.amount
}

// AddBudgetReservation 预占额度并返回需要释放的描述。
func AddBudgetReservation(key string, amount int64) BudgetReservation {
	if key == "" || amount <= 0 {
		return BudgetReservation{Key: key, Amount: 0}
	}
	budgetReserveMu.Lock()
	now := time.Now()
	// 清理过期条目
	entry, ok := budgetReservations[key]
	if !ok || now.After(entry.expires) {
		entry = &budgetReservationEntry{expires: now.Add(budgetReservationTTL)}
		budgetReservations[key] = entry
	}
	entry.amount += amount
	entry.expires = now.Add(budgetReservationTTL)
	budgetReserveMu.Unlock()
	return BudgetReservation{Key: key, Amount: amount}
}

// ReleaseBudgetReservation 释放预占额度。
func ReleaseBudgetReservation(r BudgetReservation) {
	if r.Key == "" || r.Amount <= 0 {
		return
	}
	budgetReserveMu.Lock()
	defer budgetReserveMu.Unlock()
	entry, ok := budgetReservations[r.Key]
	if !ok {
		return
	}
	entry.amount -= r.Amount
	if entry.amount <= 0 {
		delete(budgetReservations, r.Key)
	}
}

// ResetBudgetReservationsForTest 仅供测试清理预占状态。
func ResetBudgetReservationsForTest() {
	budgetReserveMu.Lock()
	budgetReservations = map[string]*budgetReservationEntry{}
	budgetReserveMu.Unlock()
}
