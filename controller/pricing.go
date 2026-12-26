package controller

import (
	"strings"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/service"
	"github.com/summmer121/spark-token/setting"
	"github.com/summmer121/spark-token/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func filterPricingByUsableGroups(pricing []model.Pricing, usableGroup map[string]string) []model.Pricing {
	if len(pricing) == 0 {
		return pricing
	}
	if len(usableGroup) == 0 {
		return []model.Pricing{}
	}

	filtered := make([]model.Pricing, 0, len(pricing))
	for _, item := range pricing {
		// The pricing cache is shared by all viewers.
		groups := make([]string, 0, len(item.EnableGroup))
		for _, group := range item.EnableGroup {
			if _, ok := usableGroup[group]; ok || group == "all" {
				groups = append(groups, group)
			}
		}
		if len(groups) > 0 {
			item.EnableGroup = groups
			filtered = append(filtered, item)
		}
	}
	return filtered
}

func GetPricing(c *gin.Context) {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	usableGroup := service.GetUserUsableGroups(userGroup)
	// 普通用户只暴露其绑定分组可见的模型定价，口径以用户绑定的 auto_groups 为准
	// （不再和旧 UserUsableGroups 取交集，避免 svip 等新分组被旧配置裁掉）。
	if bound := boundGroupsForRequest(c); bound != nil {
		base := usableGroup
		filtered := make(map[string]string, len(bound))
		for _, name := range bound {
			name = strings.TrimSpace(name)
			if name == "" || name == "auto" {
				continue
			}
			if !service.IsUsableGroupName(name) {
				continue
			}
			desc := setting.GetUsableGroupDescription(name)
			if d, ok := base[name]; ok && d != "" {
				desc = d
			}
			filtered[name] = desc
		}
		usableGroup = filtered
	}
	pricing := filterPricingByUsableGroups(model.GetPricing(), usableGroup)
	if c.GetInt("role") < common.RoleAdminUser {
		filtered := make([]model.Pricing, 0, len(pricing))
		for _, item := range pricing {
			if model.IsModelPriced(item.ModelName) {
				filtered = append(filtered, item)
			}
		}
		pricing = filtered
	}
	groupRatio := ratio_setting.GetGroupRatioCopy()
	for group := range groupRatio {
		if _, ok := usableGroup[group]; !ok {
			delete(groupRatio, group)
			continue
		}
		if userGroup != "" {
			if ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group); ok {
				groupRatio[group] = ratio
			}
		}
	}

	c.JSON(200, gin.H{
		"success":            true,
		"data":               pricing,
		"vendors":            model.GetVendors(),
		"group_ratio":        groupRatio,
		"usable_group":       usableGroup,
		"supported_endpoint": model.GetSupportedEndpointMap(),
		"auto_groups":        service.GetUserAutoGroup(userGroup),
		"pricing_version":    "a42d372ccf0b5dd13ecf71203521f9d2",
	})
}

func ResetModelRatio(c *gin.Context) {
	defaultStr := ratio_setting.DefaultModelRatio2JSONString()
	err := model.UpdateOption("ModelRatio", defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	err = ratio_setting.UpdateModelRatioByJSONString(defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccessT(c, "Model ratios reset", nil)
}
