package common

import "sync/atomic"

// FreeBillingMode 表示平台不启用「钱包」概念：
// 所有请求按 0 元计（日志里仍记录虚拟价格，便于统计），
// 额度控制只由套餐（plan）承担。
var freeBilling atomic.Bool

func init() {
	freeBilling.Store(true)
}

// SetFreeBilling 设置免费计费模式（默认开启）。
func SetFreeBilling(enabled bool) { freeBilling.Store(enabled) }

// FreeBillingEnabled 返回是否处于免费计费模式。
func FreeBillingEnabled() bool { return freeBilling.Load() }
