package controller

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/middleware"
	"github.com/summmer121/spark-token/service"
	"github.com/gin-gonic/gin"
)

// GetVerificationMethods 返回某个安全操作可用的二次验证方式。
// 单管理员网关按设计只提供会话证明（session），前端见到唯一 session 方式时
// 会自动完成验证，不再弹出验证对话框。
func GetVerificationMethods(c *gin.Context) {
	scope := strings.TrimSpace(c.Query("scope"))
	if scope == "" {
		common.ApiErrorT(c, "缺少 scope")
		return
	}
	identity, ok := middleware.GetStepUpIdentity(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "code": "AUTH_SESSION_REQUIRED", "message": "a dashboard login session is required"})
		return
	}
	requirements, err := service.GetVerificationRequirements(identity, scope)
	if err != nil {
		writeVerificationError(c, err)
		return
	}
	methods := make([]gin.H, 0, len(requirements.Methods))
	for _, method := range requirements.Methods {
		methods = append(methods, gin.H{"method": method, "available": true})
	}
	oauthProviders := requirements.OAuthProviders
	if oauthProviders == nil {
		oauthProviders = []any{}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"scope":                       requirements.Scope,
			"methods":                     methods,
			"oauth_providers":             oauthProviders,
			"password_encryption_enabled": requirements.PasswordEncryptionEnabled,
		},
	})
}

// VerifySecurityOperation 签发一次性安全证明（X-Security-Proof）。
func VerifySecurityOperation(c *gin.Context) {
	var payload struct {
		Method  string          `json:"method"`
		Scope   string          `json:"scope"`
		Context json.RawMessage `json:"context"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	method := strings.TrimSpace(payload.Method)
	scope := strings.TrimSpace(payload.Scope)
	if method == "" || scope == "" {
		common.ApiErrorT(c, "缺少参数")
		return
	}
	identity, ok := middleware.GetStepUpIdentity(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "code": "AUTH_SESSION_REQUIRED", "message": "a dashboard login session is required"})
		return
	}
	requirements, err := service.GetVerificationRequirements(identity, scope)
	if err != nil {
		writeVerificationError(c, err)
		return
	}
	allowed := false
	for _, candidate := range requirements.Methods {
		if candidate == method {
			allowed = true
			break
		}
	}
	if !allowed {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"code":    "SECURITY_PROOF_METHOD_MISMATCH",
			"message": "This verification method is not allowed for this action.",
		})
		return
	}
	operation := service.VerificationOperation{Scope: scope, Context: payload.Context}
	if len(strings.TrimSpace(string(payload.Context))) == 0 {
		operation.Context = nil
	}
	binding, err := service.BindVerificationOperation(operation)
	if err != nil {
		writeVerificationError(c, err)
		return
	}
	proof, expiresAt, err := service.IssueSecurityProof(identity, method, binding)
	if err != nil {
		writeVerificationError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"proof_token": proof,
			"expires_at":  expiresAt,
			"method":      method,
			"scope":       scope,
		},
	})
}

func writeVerificationError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrVerificationContextInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "code": "SECURITY_CONTEXT_INVALID", "message": err.Error()})
	case errors.Is(err, service.ErrProofScope), errors.Is(err, service.ErrProofMethod):
		c.JSON(http.StatusForbidden, gin.H{"success": false, "code": "SECURITY_PROOF_METHOD_MISMATCH", "message": err.Error()})
	case errors.Is(err, service.ErrAuthTokenExpired), errors.Is(err, service.ErrLoginSessionInvalid), errors.Is(err, service.ErrLoginSessionRevoked):
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "code": "AUTH_SESSION_INVALID", "message": err.Error()})
	default:
		common.ApiError(c, err)
	}
}
