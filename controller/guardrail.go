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
	case "", guardrail.ActionLog, guardrail.ActionBlock, guardrail.ActionMask:
	default:
		return errors.New("输出动作仅支持 log、mask 或 block")
	}
	for label, raw := range map[string]string{"告警 Webhook": policy.AlertWebhook, "外部审核地址": policy.ModerationURL} {
		val := strings.TrimSpace(raw)
		if val == "" {
			continue
		}
		if len(val) > 512 {
			return errors.New(label + "过长")
		}
		if !strings.HasPrefix(val, "http://") && !strings.HasPrefix(val, "https://") {
			return errors.New(label + "必须以 http:// 或 https:// 开头")
		}
	}
	if len(policy.ModerationToken) > 512 {
		return errors.New("外部审核 Token 过长")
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

// GuardrailStats 返回今日围栏命中统计。
func GuardrailStats(c *gin.Context) {
	stats, err := model.GetGuardrailStats()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": stats})
}

// ExportGuardrailPolicies 导出全部策略（可再导入）。
func ExportGuardrailPolicies(c *gin.Context) {
	policies, err := model.ListGuardrailPolicies()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"version": 1, "policies": policies}})
}

type guardrailImportPayload struct {
	Policies []model.GuardrailPolicy `json:"policies"`
}

// ImportGuardrailPolicies 导入策略；保留名称并按新策略创建，不覆盖已有策略。
func ImportGuardrailPolicies(c *gin.Context) {
	var payload guardrailImportPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "参数不合法: " + err.Error()})
		return
	}
	created := 0
	skipped := 0
	for i := range payload.Policies {
		policy := payload.Policies[i]
		policy.Id = 0
		if strings.TrimSpace(policy.Name) == "" {
			skipped++
			continue
		}
		if err := validateGuardrailPolicy(&policy); err != nil {
			skipped++
			continue
		}
		if err := model.SaveGuardrailPolicy(&policy); err != nil {
			skipped++
			continue
		}
		created++
	}
	if created > 0 {
		guardrail.InvalidatePolicyCache()
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"created": created, "skipped": skipped}})
}
