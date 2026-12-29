package service

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/model"
	relaycommon "github.com/summmer121/spark-token/relay/common"
	"github.com/summmer121/spark-token/relaykit/types"
)

const ErrorCodeDepartmentQuotaExceeded types.ErrorCode = "department_quota_exceeded"

// EnforceDepartmentQuota 在转发前检查用户所属部门链的总 token 额度；超限直接拒绝。
func EnforceDepartmentQuota(c *gin.Context, relayInfo *relaycommon.RelayInfo) *types.GatewayError {
	if relayInfo == nil || relayInfo.UserId <= 0 {
		return nil
	}
	if model.IsAdmin(relayInfo.UserId) {
		return nil
	}
	chain, err := model.GetUserDepartmentQuotaChain(relayInfo.UserId)
	if err != nil || len(chain) == 0 {
		return nil
	}
	estimate := estimateRequestTokens(relayInfo)
	if estimate <= 0 {
		estimate = 1
	}
	for _, dept := range chain {
		if dept.TokenQuota <= 0 {
			continue
		}
		key := fmt.Sprintf("department:%d", dept.Id)
		addRequestReservation(c, key, estimate)
		reserved := model.ReservedBudget(key)
		if dept.Used+reserved <= dept.TokenQuota {
			continue
		}
		ReleaseRequestBudget(c)
		used := dept.Used + reserved
		message := fmt.Sprintf(
			"部门「%s」总 token 额度已用尽：预计已用 %s / %s，请联系上级管理员调整部门额度",
			dept.Name, humanTokens(used), humanTokens(dept.TokenQuota),
		)
		if c != nil {
			c.Header("X-Department-Id", fmt.Sprintf("%d", dept.Id))
			c.Header("X-Department-Used", fmt.Sprintf("%d", used))
			c.Header("X-Department-Quota", fmt.Sprintf("%d", dept.TokenQuota))
		}
		return types.NewErrorWithStatusCode(errors.New(message), ErrorCodeDepartmentQuotaExceeded, http.StatusTooManyRequests, types.ErrOptionWithSkipRetry())
	}
	return nil
}
