package service

import (
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting"
	"github.com/summmer121/spark-token/setting/ratio_setting"
)

func GetUserUsableGroups(userGroup string) map[string]string {
	groupsCopy := setting.GetUserUsableGroupsCopy()
	if userGroup != "" {
		specialSettings, b := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.Get(userGroup)
		if b {
			// 处理特殊可用分组
			for specialGroup, desc := range specialSettings {
				if after, ok := strings.CutPrefix(specialGroup, "-:"); ok {
					// 移除分组
					groupToRemove := after
					delete(groupsCopy, groupToRemove)
				} else if after, ok := strings.CutPrefix(specialGroup, "+:"); ok {
					// 添加分组
					groupToAdd := after
					groupsCopy[groupToAdd] = desc
				} else {
					// 直接添加分组
					groupsCopy[specialGroup] = desc
				}
			}
		}
		// 如果userGroup不在UserUsableGroups中，返回UserUsableGroups + userGroup。
		// 描述是英文源文本，由 web 控制台翻译；管理员配置的描述原样显示。
		if _, ok := groupsCopy[userGroup]; !ok {
			groupsCopy[userGroup] = "User group"
		}
	}
	return groupsCopy
}

func GroupInUserUsableGroups(userGroup, groupName string) bool {
	_, ok := GetUserUsableGroups(userGroup)[groupName]
	return ok
}

func IsUserSelectableGroup(userGroup, groupName string) bool {
	if groupName == "" || groupName == "auto" {
		return false
	}
	return GroupInUserUsableGroups(userGroup, groupName) && ratio_setting.ContainsGroupRatio(groupName)
}

// GetUserAutoGroup 根据用户分组获取自动分组设置
func GetUserAutoGroup(userGroup string) []string {
	autoGroups := make([]string, 0)
	seen := make(map[string]struct{})
	for _, group := range setting.GetAutoGroups() {
		if !IsUserSelectableGroup(userGroup, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		autoGroups = append(autoGroups, group)
	}
	return autoGroups
}

// FilterUserTokenAutoGroups applies current permissions before the current
// per-token limit. It intentionally does not fall back to the global Auto list.
// IsUsableGroupName 判定分组名是否有效：GroupRatio 已登记，或「分组管理」已有该分组记录。
func IsUsableGroupName(groupName string) bool {
	groupName = strings.TrimSpace(groupName)
	if groupName == "" || groupName == "auto" {
		return false
	}
	return ratio_setting.ContainsGroupRatio(groupName) || len(model.GroupModelNames(groupName)) > 0
}

func FilterUserTokenAutoGroups(userGroup string, groups []string) []string {
	maxCount := setting.GetMaxTokenAutoGroups()
	filtered := make([]string, 0, min(len(groups), maxCount))
	seen := make(map[string]struct{})
	for _, group := range groups {
		if !IsUserSelectableGroup(userGroup, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		filtered = append(filtered, group)
		if len(filtered) == maxCount {
			break
		}
	}
	return filtered
}

// GetRequestAutoGroups resolves the ordered Auto groups for the current token.
// The absence of the context value means that the token inherits the complete
// global Auto list; a present (even empty) value is an explicit token snapshot.
func GetRequestAutoGroups(c *gin.Context, userGroup string) []string {
	value, ok := common.GetContextKey(c, constant.ContextKeyTokenAutoGroups)
	if !ok {
		return GetUserAutoGroup(userGroup)
	}
	groups, ok := value.([]string)
	if !ok {
		return []string{}
	}
	// 用户维度绑定的分组（管理员在用户管理里分配）优先：密钥的 auto_groups 快照来自用户绑定，
	// 不再被旧的前端可选分组 UserUsableGroups 配置二次裁掉。
	if boundValue, ok := common.GetContextKey(c, constant.ContextKeyUserAutoGroups); ok {
		if bound, ok := boundValue.([]string); ok && len(bound) > 0 {
			boundSet := make(map[string]struct{}, len(bound))
			for _, g := range bound {
				boundSet[strings.TrimSpace(g)] = struct{}{}
			}
			filtered := make([]string, 0, len(groups))
			seen := make(map[string]struct{}, len(groups))
			for _, g := range groups {
				g = strings.TrimSpace(g)
				if g == "" {
					continue
				}
				if _, ok := boundSet[g]; !ok {
					continue
				}
				if !IsUsableGroupName(g) {
					continue
				}
				if _, ok := seen[g]; ok {
					continue
				}
				seen[g] = struct{}{}
				filtered = append(filtered, g)
			}
			return filtered
		}
	}
	return FilterUserTokenAutoGroups(userGroup, groups)
}

// UserMayUseGroup 判断用户是否被允许使用指定分组（用于会话测试等会话态入口）：
// 管理员放行；普通用户优先按用户管理里绑定的 auto_groups 判断，未绑定时回退旧的 UserUsableGroups。
func UserMayUseGroup(c *gin.Context, group string) bool {
	group = strings.TrimSpace(group)
	if group == "" {
		return true
	}
	if c.GetInt("role") >= common.RoleAdminUser {
		return true
	}
	if group == "auto" {
		// 普通用户不允许裸 auto 越过绑定分组；自动选组只在其绑定分组内解析。
		return false
	}
	userId := c.GetInt("id")
	if userId > 0 {
		if bound := model.GetUserAutoGroups(userId); len(bound) > 0 {
			for _, g := range bound {
				if strings.TrimSpace(g) == group {
					return IsUsableGroupName(group)
				}
			}
			return false
		}
	}
	userGroup, _ := model.GetUserGroup(userId, false)
	return GroupInUserUsableGroups(strings.TrimSpace(userGroup), group) && IsUsableGroupName(group)
}

// GetGroupsEnabledModels 按 groups 顺序获取各分组启用的模型并去重
func GetGroupsEnabledModels(groups []string) []string {
	seen := make(map[string]struct{})
	models := make([]string, 0)
	for _, group := range groups {
		for _, modelName := range model.GetGroupEnabledModels(group) {
			if _, ok := seen[modelName]; !ok {
				seen[modelName] = struct{}{}
				models = append(models, modelName)
			}
		}
	}
	return models
}

// GetUserGroupRatio 获取用户使用某个分组的倍率
// userGroup 用户分组
// group 需要获取倍率的分组
func GetUserGroupRatio(userGroup, group string) float64 {
	ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group)
	if ok {
		return ratio
	}
	return ratio_setting.GetGroupRatio(group)
}
