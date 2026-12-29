package model

import (
	"encoding/json"
	"sort"
	"strings"
	"time"
)

// GuardrailPolicy 一条模型安全围栏策略：检测规则 + 生效范围 + 输入/输出动作。
type GuardrailPolicy struct {
	Id          int    `json:"id" gorm:"primaryKey"`
	Name        string `json:"name" gorm:"size:128;not null"`
	Description string `json:"description" gorm:"size:512;default:''"`
	Enabled     bool   `json:"enabled" gorm:"default:true;index"`
	Priority    int    `json:"priority" gorm:"default:0"`
	// GroupScope / ModelScope 存 JSON 数组；空数组表示不限制。
	GroupScope      string   `json:"-" gorm:"column:group_scope;type:text"`
	ModelScope      string   `json:"-" gorm:"column:model_scope;type:text"`
	Groups          []string `json:"groups" gorm:"-"`
	Models          []string `json:"models" gorm:"-"`
	Keywords        string   `json:"keywords" gorm:"type:text"`
	RegexPatterns   string   `json:"regex_patterns" gorm:"type:text"`
	PII             bool     `json:"pii" gorm:"default:false"`
	Secrets         bool     `json:"secrets" gorm:"default:false"`
	PromptInjection bool     `json:"prompt_injection" gorm:"default:false"`
	AlertWebhook    string   `json:"alert_webhook" gorm:"size:512;default:''"`
	ModerationURL   string   `json:"moderation_url" gorm:"size:512;default:''"`
	ModerationToken string   `json:"moderation_token" gorm:"size:512;default:''"`
	InputEnabled    bool     `json:"input_enabled" gorm:"default:false"`
	InputAction     string   `json:"input_action" gorm:"size:16;default:'log'"`
	OutputEnabled   bool     `json:"output_enabled" gorm:"default:false"`
	OutputAction    string   `json:"output_action" gorm:"size:16;default:'log'"`
	BlockMessage    string   `json:"block_message" gorm:"size:512;default:''"`
	CreatedAt       int64    `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt       int64    `json:"updated_at" gorm:"bigint;default:0"`
}

// GuardrailEvent 安全围栏命中记录：只保存脱敏摘要，不保存原始输入/输出。
type GuardrailEvent struct {
	Id         int    `json:"id" gorm:"primaryKey"`
	PolicyId   int    `json:"policy_id" gorm:"index;default:0"`
	PolicyName string `json:"policy_name" gorm:"size:128;default:''"`
	RequestId  string `json:"request_id" gorm:"size:128;index;default:''"`
	UserId     int    `json:"user_id" gorm:"index;default:0"`
	TokenId    int    `json:"token_id" gorm:"index;default:0"`
	Group      string `json:"group" gorm:"size:64;default:''"`
	Model      string `json:"model" gorm:"size:255;default:''"`
	Stage      string `json:"stage" gorm:"size:16;default:''"`
	Action     string `json:"action" gorm:"size:16;default:''"`
	Category   string `json:"category" gorm:"size:64;default:''"`
	Rule       string `json:"rule" gorm:"size:255;default:''"`
	MatchCount int    `json:"match_count" gorm:"default:0"`
	Excerpt    string `json:"excerpt" gorm:"size:512;default:''"`
	DurationMs int    `json:"duration_ms" gorm:"default:0"`
	CreatedAt  int64  `json:"created_at" gorm:"bigint;index;default:0"`
}

func marshalGuardrailScope(items []string) string {
	clean := make([]string, 0, len(items))
	seen := make(map[string]struct{}, len(items))
	for _, item := range items {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if _, ok := seen[item]; ok {
			continue
		}
		seen[item] = struct{}{}
		clean = append(clean, item)
	}
	if len(clean) == 0 {
		return "[]"
	}
	data, err := json.Marshal(clean)
	if err != nil {
		return "[]"
	}
	return string(data)
}

func unmarshalGuardrailScope(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return []string{}
	}
	var items []string
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return []string{}
	}
	return items
}

func fillGuardrailPolicyLists(policy *GuardrailPolicy) {
	policy.Groups = unmarshalGuardrailScope(policy.GroupScope)
	policy.Models = unmarshalGuardrailScope(policy.ModelScope)
}

func normalizeGuardrailPolicy(policy *GuardrailPolicy) {
	policy.GroupScope = marshalGuardrailScope(policy.Groups)
	policy.ModelScope = marshalGuardrailScope(policy.Models)
	policy.Name = strings.TrimSpace(policy.Name)
	policy.Description = strings.TrimSpace(policy.Description)
	policy.BlockMessage = strings.TrimSpace(policy.BlockMessage)
	policy.InputAction = strings.ToLower(strings.TrimSpace(policy.InputAction))
	policy.OutputAction = strings.ToLower(strings.TrimSpace(policy.OutputAction))
	if policy.InputAction != "mask" && policy.InputAction != "block" {
		policy.InputAction = "log"
	}
	if policy.OutputAction != "block" && policy.OutputAction != "mask" {
		policy.OutputAction = "log"
	}
}

func ListGuardrailPolicies() ([]GuardrailPolicy, error) {
	var policies []GuardrailPolicy
	if err := DB.Order("priority desc, id asc").Find(&policies).Error; err != nil {
		return nil, err
	}
	for i := range policies {
		fillGuardrailPolicyLists(&policies[i])
	}
	return policies, nil
}

func ListEnabledGuardrailPolicies() ([]GuardrailPolicy, error) {
	var policies []GuardrailPolicy
	if err := DB.Where("enabled = ?", true).Order("priority desc, id asc").Find(&policies).Error; err != nil {
		return nil, err
	}
	for i := range policies {
		fillGuardrailPolicyLists(&policies[i])
	}
	return policies, nil
}

func GetGuardrailPolicy(id int) (*GuardrailPolicy, error) {
	var policy GuardrailPolicy
	if err := DB.First(&policy, id).Error; err != nil {
		return nil, err
	}
	fillGuardrailPolicyLists(&policy)
	return &policy, nil
}

func SaveGuardrailPolicy(policy *GuardrailPolicy) error {
	normalizeGuardrailPolicy(policy)
	now := time.Now().Unix()
	if policy.Id > 0 {
		policy.UpdatedAt = now
		if err := DB.Model(&GuardrailPolicy{}).Where("id = ?", policy.Id).Updates(map[string]any{
			"name":             policy.Name,
			"description":      policy.Description,
			"enabled":          policy.Enabled,
			"priority":         policy.Priority,
			"group_scope":      policy.GroupScope,
			"model_scope":      policy.ModelScope,
			"keywords":         policy.Keywords,
			"regex_patterns":   policy.RegexPatterns,
			"pii":              policy.PII,
			"secrets":          policy.Secrets,
			"prompt_injection": policy.PromptInjection,
			"alert_webhook":    policy.AlertWebhook,
			"moderation_url":   policy.ModerationURL,
			"moderation_token": policy.ModerationToken,
			"input_enabled":    policy.InputEnabled,
			"input_action":     policy.InputAction,
			"output_enabled":   policy.OutputEnabled,
			"output_action":    policy.OutputAction,
			"block_message":    policy.BlockMessage,
			"updated_at":       policy.UpdatedAt,
		}).Error; err != nil {
			return err
		}
	} else {
		policy.CreatedAt = now
		policy.UpdatedAt = now
		if err := DB.Create(policy).Error; err != nil {
			return err
		}
	}
	fillGuardrailPolicyLists(policy)
	return nil
}

func DeleteGuardrailPolicy(id int) error {
	return DB.Delete(&GuardrailPolicy{}, id).Error
}

func RecordGuardrailEvent(event *GuardrailEvent) error {
	if event == nil {
		return nil
	}
	if event.CreatedAt == 0 {
		event.CreatedAt = time.Now().Unix()
	}
	if len(event.Excerpt) > 500 {
		event.Excerpt = event.Excerpt[:500]
	}
	return DB.Create(event).Error
}

func ListGuardrailEvents(limit int, policyID int, stage string, action string) ([]GuardrailEvent, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	query := DB.Model(&GuardrailEvent{}).Order("id desc").Limit(limit)
	if policyID > 0 {
		query = query.Where("policy_id = ?", policyID)
	}
	if stage = strings.TrimSpace(stage); stage != "" {
		query = query.Where("stage = ?", stage)
	}
	if action = strings.TrimSpace(action); action != "" {
		query = query.Where("action = ?", action)
	}
	var events []GuardrailEvent
	if err := query.Find(&events).Error; err != nil {
		return nil, err
	}
	return events, nil
}

// GuardrailStats 围栏命中统计（今日 + 计数）。
type GuardrailStats struct {
	TotalToday   int64          `json:"total_today"`
	BlockedToday int64          `json:"blocked_today"`
	MaskedToday  int64          `json:"masked_today"`
	LoggedToday  int64          `json:"logged_today"`
	InputToday   int64          `json:"input_today"`
	OutputToday  int64          `json:"output_today"`
	TopRules     []GuardrailTop `json:"top_rules"`
	TopPolicies  []GuardrailTop `json:"top_policies"`
}

type GuardrailTop struct {
	Name  string `json:"name"`
	Count int64  `json:"count"`
}

func GetGuardrailStats() (*GuardrailStats, error) {
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
	var events []GuardrailEvent
	if err := DB.Model(&GuardrailEvent{}).Where("created_at >= ?", start).Limit(20000).Find(&events).Error; err != nil {
		return nil, err
	}
	stats := &GuardrailStats{}
	ruleCounts := map[string]int64{}
	policyCounts := map[string]int64{}
	for _, e := range events {
		stats.TotalToday++
		switch e.Action {
		case "block":
			stats.BlockedToday++
		case "mask":
			stats.MaskedToday++
		default:
			stats.LoggedToday++
		}
		if e.Stage == "input" {
			stats.InputToday++
		} else if e.Stage == "output" {
			stats.OutputToday++
		}
		ruleName := e.Category + ":" + e.Rule
		ruleCounts[ruleName] += int64(e.MatchCount)
		if ruleCounts[ruleName] == 0 {
			ruleCounts[ruleName] = 1
		}
		policyCounts[e.PolicyName] += int64(e.MatchCount)
		if policyCounts[e.PolicyName] == 0 {
			policyCounts[e.PolicyName] = 1
		}
	}
	toTop := func(m map[string]int64) []GuardrailTop {
		out := make([]GuardrailTop, 0, len(m))
		for k, v := range m {
			out = append(out, GuardrailTop{Name: k, Count: v})
		}
		sort.Slice(out, func(i, j int) bool { return out[i].Count > out[j].Count })
		if len(out) > 8 {
			out = out[:8]
		}
		return out
	}
	stats.TopRules = toTop(ruleCounts)
	stats.TopPolicies = toTop(policyCounts)
	return stats, nil
}
