package model

// 无钱包模式：令牌/用户额度预扣不参与 gating，统一放行；额度只由套餐控制。
func TryReserveUserQuota(id int, quota int) (bool, error) {
	return true, nil
}

func TryReserveTokenQuota(id int, key string, quota int, unlimited bool) (bool, error) {
	return true, nil
}
