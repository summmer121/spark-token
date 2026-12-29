package controller

import (
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/service/guardrail"
)

func validateGuardrailPolicy(policy *model.GuardrailPolicy) error {
	policy.Name = strings.TrimSpace(policy.Name)
	if policy.Name == "" {
		return errors.New("策略名称不能为空")
	}
	if len([]rune(policy.Name)) > 64 {
		return errors.New("策略名称不能超过 64 个字符")
	}
	if len([]rune(policy.Description)) > 256 {
		return errors.New("策略描述不能超过 256 个字符")
	}
	if len([]rune(policy.BlockMessage)) > 256 {
		return errors.New("拦截文案不能超过 256 个字符")
	}
	policy.InputAction = strings.ToLower(strings.TrimSpace(policy.InputAction))
	policy.OutputAction = strings.ToLower(strings.TrimSpace(policy.OutputAction))
	switch policy.InputAction {
	case "", guardrail.ActionLog, guardrail.ActionMask, guardrail.ActionBlock:
	default:
		return errors.New("输入动作不合法")
	}
	switch policy.OutputAction {
	case "", guardrail.ActionLog, guardrail.ActionBlock:
	default:
		return errors.New("输出动作仅支持 log 或 block")
	}
	for _, line := range strings.Split(policy.RegexPatterns, "\n") {
		pattern := strings.TrimSpace(line)
		if pattern == "" {
			continue
		}
		if len(pattern) > 512 {
			return errors.New("正则表达式过长")
		}
		if _, err := regexp.Compile(pattern); err != nil {
			return errors.New("正则表达式无效: " + pattern)
		}
	}
	if len(policy.Keywords) > 64*1024 {
		return errors.New("敏感词配置过大")
	}
	return nil
}

func ListGuardrailPolicies(c *gin.Context) {
	policies, err := model.ListGuardrailPolicies()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": policies})
}

func SaveGuardrailPolicy(c *gin.Context) {
	var payload model.GuardrailPolicy
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "参数不合法: " + err.Error()})
		return
	}
	if err := validateGuardrailPolicy(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if err := model.SaveGuardrailPolicy(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	guardrail.InvalidatePolicyCache()
	saved, err := model.GetGuardrailPolicy(payload.Id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": payload})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": saved})
}

func DeleteGuardrailPolicy(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "id 不合法"})
		return
	}
	if err := model.DeleteGuardrailPolicy(id); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	guardrail.InvalidatePolicyCache()
	c.JSON(http.StatusOK, gin.H{"success": true})
}

func ListGuardrailEvents(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "100"))
	policyID, _ := strconv.Atoi(c.Query("policy_id"))
	events, err := model.ListGuardrailEvents(limit, policyID, c.Query("stage"), c.Query("action"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": events})
}

type guardrailDryRunPayload struct {
	Policy model.GuardrailPolicy `json:"policy"`
	Prompt string                `json:"prompt"`
	Reply  string                `json:"reply"`
}

func DryRunGuardrail(c *gin.Context) {
	var payload guardrailDryRunPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "参数不合法: " + err.Error()})
		return
	}
	if strings.TrimSpace(payload.Policy.Name) == "" {
		payload.Policy.Name = "试运行策略"
	}
	if err := validateGuardrailPolicy(&payload.Policy); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	result := guardrail.EvaluatePolicyDryRun(payload.Policy, payload.Prompt, payload.Reply)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}
