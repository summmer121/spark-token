package model

import (
	"slices"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/setting/ratio_setting"
)

// IsChannelEnabledForGroupModel 判断渠道是否可用于「用户分组 × 模型」。
// 分组模型归属以分组管理（ModelGroup）为准；渠道可实际位于其他渠道分组（例如统一 default），
// 只要渠道在 abilities 中为该模型启用即可。修复渠道与分组管理解耦后亲和检查永远失效的问题。
func IsChannelEnabledForGroupModel(group string, modelName string, channelID int) bool {
	if group == "" || modelName == "" || channelID <= 0 {
		return false
	}
	allowed, _ := GetModelsByGroupNames([]string{group})
	if len(allowed) == 0 {
		return false
	}
	resolved := ResolveModelAlias(modelName)
	modelAllowed := false
	for _, m := range allowed {
		if m == modelName || m == resolved {
			modelAllowed = true
			break
		}
	}
	if !modelAllowed {
		return false
	}
	return channelProvidesModel(channelID, modelName)
}

func channelProvidesModel(channelID int, modelName string) bool {
	normalized := ratio_setting.RoutingMatchModelName(modelName)
	alias := ResolveModelAlias(modelName)
	names := make([]string, 0, 4)
	addName := func(n string) {
		if n == "" {
			return
		}
		for _, e := range names {
			if e == n {
				return
			}
		}
		names = append(names, n)
	}
	addName(modelName)
	addName(normalized)
	addName(alias)
	if common.MemoryCacheEnabled {
		channelSyncLock.RLock()
		defer channelSyncLock.RUnlock()
		if group2model2channels != nil {
			for _, n := range names {
				for _, m := range group2model2channels {
					if isChannelIDInList(m[n], channelID) {
						return true
					}
				}
			}
		}
		return false
	}
	var count int64
	err := DB.Model(&Ability{}).
		Where("channel_id = ? AND enabled = ? AND model IN ?", channelID, true, names).
		Count(&count).Error
	return err == nil && count > 0
}

func IsChannelEnabledForAnyGroupModel(groups []string, modelName string, channelID int) bool {
	if len(groups) == 0 {
		return false
	}
	for _, g := range groups {
		if IsChannelEnabledForGroupModel(g, modelName, channelID) {
			return true
		}
	}
	return false
}

func isChannelEnabledForGroupModelDB(group string, modelName string, channelID int) bool {
	var count int64
	err := DB.Model(&Ability{}).
		Where(commonGroupCol+" = ? and model = ? and channel_id = ? and enabled = ?", group, modelName, channelID, true).
		Count(&count).Error
	if err == nil && count > 0 {
		return true
	}
	normalized := ratio_setting.RoutingMatchModelName(modelName)
	if normalized == "" || normalized == modelName {
		return false
	}
	count = 0
	err = DB.Model(&Ability{}).
		Where(commonGroupCol+" = ? and model = ? and channel_id = ? and enabled = ?", group, normalized, channelID, true).
		Count(&count).Error
	return err == nil && count > 0
}

func isChannelIDInList(list []int, channelID int) bool {
	return slices.Contains(list, channelID)
}
