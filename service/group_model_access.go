package service

import (
	"fmt"
	"net/http"

	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/relaykit/types"
	"github.com/gin-gonic/gin"

	relaycommon "github.com/summmer121/spark-token/relay/common"
)

// EffectiveUserModelGroups 返回用户实际可用的分组：优先用户绑定的 auto_groups，
// 未绑定任何分组的用户默认落在 default 分组。
func EffectiveUserModelGroups(userId int) []string {
	if userId <= 0 {
		return []string{"default"}
	}
	if groups := model.GetUserAutoGroups(userId); len(groups) > 0 {
		return groups
	}
	if group, err := model.GetUserGroup(userId, false); err == nil {
		group = trimGroupName(group)
		if group != "" && group != "auto" {
			return []string{group}
		}
	}
	return []string{"default"}
}

func trimGroupName(group string) string {
	for len(group) > 0 && (group[0] == ' ' || group[0] == '\t') {
		group = group[1:]
	}
	for len(group) > 0 && (group[len(group)-1] == ' ' || group[len(group)-1] == '\t') {
		group = group[:len(group)-1]
	}
	return group
}

// UserCanAccessModel 判断用户分组是否允许使用该模型：
// 用户分组在「分组管理」中有模型定义时按定义校验（两组分组取并集）；
// 分组没有任何定义时回退旧逻辑（放行，由渠道能力表决定）。
func UserCanAccessModel(userId int, modelName string) bool {
	if userId <= 0 || modelName == "" {
		return true
	}
	if model.IsAdmin(userId) {
		return true
	}
	allowed, defined := model.GetModelsByGroupNames(EffectiveUserModelGroups(userId))
	if !defined {
		return true
	}
	resolved := model.ResolveModelAlias(modelName)
	for _, name := range allowed {
		if name == modelName || name == resolved {
			return true
		}
	}
	return false
}

// EnforceGroupModelAccess 转发前的分组模型权限校验：不属于用户分组模型集合的请求直接拒绝。
func EnforceGroupModelAccess(c *gin.Context, info *relaycommon.RelayInfo) *types.GatewayError {
	if info == nil {
		return nil
	}
	userId := c.GetInt("id")
	modelName := info.OriginModelName
	if modelName == "" {
		return nil
	}
	if UserCanAccessModel(userId, modelName) {
		return nil
	}
	return types.NewErrorWithStatusCode(
		fmt.Errorf("当前分组无权使用该模型: %s", modelName),
		types.ErrorCodeAccessDenied,
		http.StatusForbidden,
		types.ErrOptionWithSkipRetry(),
	)
}
