package guardrail

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
)

type InputGuardResult struct {
	Action       string
	Blocked      bool
	BlockMessage string
	Body         []byte
	Modified     bool
}

func extractRequestModel(raw []byte) string {
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil {
		return ""
	}
	if model, ok := obj["model"].(string); ok {
		return strings.TrimSpace(model)
	}
	return ""
}

// MetaFromContext 提取当前请求的围栏上下文；供输入阶段和响应阶段共用。
func MetaFromContext(c *gin.Context, raw []byte) Meta {
	if c == nil {
		return Meta{}
	}
	group := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
	if group == "" {
		group = common.GetContextKeyString(c, constant.ContextKeyTokenGroup)
	}
	modelName := ""
	if len(raw) > 0 {
		modelName = extractRequestModel(raw)
	}
	if modelName == "" {
		modelName = c.Param("model")
	}
	if modelName == "" {
		modelName = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	}
	return Meta{
		RequestId: c.GetString(common.RequestIdKey),
		UserId:    common.GetContextKeyInt(c, constant.ContextKeyUserId),
		TokenId:   common.GetContextKeyInt(c, constant.ContextKeyTokenId),
		Group:     group,
		Model:     modelName,
	}
}

// GuardInput 执行输入阶段围栏：记录、脱敏或拦截。raw 是原始请求 JSON。
func GuardInput(c *gin.Context, raw []byte) InputGuardResult {
	start := time.Now()
	result := InputGuardResult{Action: "", Body: raw}
	if c == nil || len(raw) == 0 {
		return result
	}
	meta := MetaFromContext(c, raw)
	policies := MatchingPolicies(meta, "input")
	if len(policies) == 0 {
		return result
	}
	// 非 JSON（表单/多部分）暂不支持的输入阶段跳过，避免误伤上传接口。
	if _, err := decodeJSON(raw); err != nil {
		return result
	}
	body, eval, err := MaskRequestJSON(raw, policies)
	if err != nil {
		return result
	}
	if modPolicies := PoliciesWithModeration(policies); len(modPolicies) > 0 {
		text := strings.Join(ExtractRequestTexts(raw), "\n")
		if flagged, category, msg := CheckExternalModeration(modPolicies, text, "input"); flagged {
			p := modPolicies[0]
			action := p.InputAction
			if action != ActionBlock {
				action = ActionLog
			}
			eval.Matches = append(eval.Matches, matchRecord{
				PolicyID: p.ID, PolicyName: p.Name, Category: category, Rule: "external_moderation",
				Action: action, Count: 1, Excerpt: "外部内容审核命中",
			})
			if action == ActionBlock {
				eval.Action = ActionBlock
				eval.Blocked = true
				eval.BlockMessage = msg
				if strings.TrimSpace(eval.BlockMessage) == "" {
					eval.BlockMessage = p.BlockMessage
				}
			} else if eval.Action == "" || eval.Action == ActionLog {
				eval.Action = ActionLog
			}
		}
	}
	duration := int(time.Since(start).Milliseconds())
	if len(eval.Matches) == 0 {
		return result
	}
	result.Action = eval.Action
	result.Modified = eval.Action == ActionMask
	result.Body = body
	if eval.Action == ActionBlock {
		result.Blocked = true
		result.BlockMessage = eval.BlockMessage
		if strings.TrimSpace(result.BlockMessage) == "" {
			result.BlockMessage = DefaultBlockMessage
		}
	} else if eval.Action == ActionMask {
		result.Modified = true
	}
	RecordEvents(meta, "input", eval, duration)
	return result
}
