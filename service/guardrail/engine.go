package guardrail

import (
	"encoding/json"
	"errors"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

const (
	ActionLog   = "log"
	ActionMask  = "mask"
	ActionBlock = "block"
)

const (
	DefaultBlockMessage  = "请求内容触发模型安全围栏，已被拦截"
	DefaultOutputMessage = "模型输出触发模型安全围栏，已被拦截"
)

// Meta 是一次请求的围栏匹配上下文。
type Meta struct {
	RequestId string
	UserId    int
	TokenId   int
	Group     string
	Model     string
}

type CompiledPolicy struct {
	ID            int
	Name          string
	Priority      int
	Groups        map[string]struct{}
	Models        map[string]struct{}
	KeywordREs    []*regexp.Regexp
	KeywordText   []string
	CustomREs     []*regexp.Regexp
	CustomText    []string
	PII           bool
	Secrets       bool
	InputEnabled  bool
	InputAction   string
	OutputEnabled bool
	OutputAction  string
	BlockMessage  string
}

var (
	cacheMu       sync.RWMutex
	compiledCache []CompiledPolicy
	cacheLoaded   bool
)

var piiDetectors = []struct {
	category string
	re       *regexp.Regexp
}{
	{"pii_phone", regexp.MustCompile(`(?:\+?86[-\s]?)?1[3-9]\d{9}`)},
	{"pii_email", regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)},
	{"pii_id_card", regexp.MustCompile(`[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]`)},
	{"pii_bank_card", regexp.MustCompile(`\b\d{16,19}\b`)},
}

var secretDetectors = []struct {
	category string
	re       *regexp.Regexp
}{
	{"secret_api_key", regexp.MustCompile(`(?:sk|rk|ak)-[A-Za-z0-9_\-]{16,}`)},
	{"secret_aws_key", regexp.MustCompile(`AKIA[0-9A-Z]{16}`)},
	{"secret_private_key", regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----`)},
	{"secret_bearer", regexp.MustCompile(`(?i)Bearer\s+[A-Za-z0-9._\-]{20,}`)},
	{"secret_assignment", regexp.MustCompile(`(?i)(?:password|passwd|secret|api[_-]?key)\s*[:=]\s*\S{8,}`)},
}

// InvalidatePolicyCache 在策略保存/删除后调用。
func InvalidatePolicyCache() {
	cacheMu.Lock()
	cacheLoaded = false
	compiledCache = nil
	cacheMu.Unlock()
}

func splitLines(raw string) []string {
	var out []string
	seen := map[string]struct{}{}
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if _, ok := seen[line]; ok {
			continue
		}
		seen[line] = struct{}{}
		out = append(out, line)
	}
	return out
}

func compileKeyword(word string) *regexp.Regexp {
	re, err := regexp.Compile(`(?i)` + regexp.QuoteMeta(word))
	if err != nil {
		return nil
	}
	return re
}

func compilePolicy(raw model.GuardrailPolicy) CompiledPolicy {
	p := CompiledPolicy{
		ID:            raw.Id,
		Name:          raw.Name,
		Priority:      raw.Priority,
		Groups:        map[string]struct{}{},
		Models:        map[string]struct{}{},
		PII:           raw.PII,
		Secrets:       raw.Secrets,
		InputEnabled:  raw.InputEnabled,
		InputAction:   raw.InputAction,
		OutputEnabled: raw.OutputEnabled,
		OutputAction:  raw.OutputAction,
		BlockMessage:  raw.BlockMessage,
	}
	for _, g := range raw.Groups {
		p.Groups[strings.TrimSpace(g)] = struct{}{}
	}
	for _, m := range raw.Models {
		p.Models[strings.TrimSpace(m)] = struct{}{}
	}
	for _, word := range splitLines(raw.Keywords) {
		if re := compileKeyword(word); re != nil {
			p.KeywordREs = append(p.KeywordREs, re)
			p.KeywordText = append(p.KeywordText, word)
		}
	}
	for _, pattern := range splitLines(raw.RegexPatterns) {
		re, err := regexp.Compile(pattern)
		if err != nil {
			continue
		}
		p.CustomREs = append(p.CustomREs, re)
		p.CustomText = append(p.CustomText, pattern)
	}
	return p
}

func loadCompiledPolicies() ([]CompiledPolicy, error) {
	cacheMu.RLock()
	if cacheLoaded {
		out := compiledCache
		cacheMu.RUnlock()
		return out, nil
	}
	cacheMu.RUnlock()

	rows, err := model.ListEnabledGuardrailPolicies()
	if err != nil {
		return nil, err
	}
	compiled := make([]CompiledPolicy, 0, len(rows))
	for _, row := range rows {
		compiled = append(compiled, compilePolicy(row))
	}
	cacheMu.Lock()
	compiledCache = compiled
	cacheLoaded = true
	cacheMu.Unlock()
	return compiled, nil
}

func (p CompiledPolicy) MatchesScope(meta Meta) bool {
	if len(p.Groups) > 0 {
		if _, ok := p.Groups[meta.Group]; !ok {
			return false
		}
	}
	if len(p.Models) > 0 {
		if _, ok := p.Models[meta.Model]; !ok {
			return false
		}
	}
	return true
}

func MatchingPolicies(meta Meta, stage string) []CompiledPolicy {
	all, err := loadCompiledPolicies()
	if err != nil {
		common.SysError(common.LogText("load guardrail policies failed: %s", err.Error()))
		return nil
	}
	out := make([]CompiledPolicy, 0, len(all))
	for _, p := range all {
		if stage == "input" && !p.InputEnabled {
			continue
		}
		if stage == "output" && !p.OutputEnabled {
			continue
		}
		if !p.MatchesScope(meta) {
			continue
		}
		out = append(out, p)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Priority == out[j].Priority {
			return out[i].ID < out[j].ID
		}
		return out[i].Priority > out[j].Priority
	})
	return out
}

type rangeHit struct {
	start int
	end   int
}

type matchRecord struct {
	PolicyID   int
	PolicyName string
	Category   string
	Rule       string
	Action     string
	Count      int
	Start      int
	End        int
	Excerpt    string
}

type EvalResult struct {
	Action       string
	BlockMessage string
	Text         string
	Blocked      bool
	Matches      []matchRecord
	Ranges       []rangeHit
}

func appendRegexHits(text string, re *regexp.Regexp, category, rule string) []rangeHit {
	locs := re.FindAllStringIndex(text, 64)
	if len(locs) == 0 {
		return nil
	}
	hits := make([]rangeHit, 0, len(locs))
	for _, loc := range locs {
		if loc[0] >= 0 && loc[1] <= len(text) && loc[1] > loc[0] {
			hits = append(hits, rangeHit{start: loc[0], end: loc[1]})
		}
	}
	if len(hits) == 0 {
		return nil
	}
	_ = rule
	_ = category
	return hits
}

// Evaluate 对单个文本片段执行策略判断。stage 为 input 或 output。
func Evaluate(policies []CompiledPolicy, text string, stage string) EvalResult {
	result := EvalResult{Action: ActionLog, Text: text}
	if strings.TrimSpace(text) == "" {
		result.Action = ""
		return result
	}
	var allRanges []rangeHit
	blocking := false
	for _, p := range policies {
		action := p.InputAction
		if stage == "output" {
			action = p.OutputAction
		}
		if action == "" {
			action = ActionLog
		}
		var policyRanges []rangeHit
		var firstCategory, firstRule string
		addDetector := func(hits []rangeHit, category, rule string) {
			if len(hits) == 0 {
				return
			}
			if firstCategory == "" {
				firstCategory = category
				firstRule = rule
			}
			policyRanges = append(policyRanges, hits...)
		}
		for i, re := range p.KeywordREs {
			rule := p.KeywordText[i]
			addDetector(appendRegexHits(text, re, "keyword", rule), "keyword", rule)
		}
		for i, re := range p.CustomREs {
			rule := p.CustomText[i]
			addDetector(appendRegexHits(text, re, "regex", rule), "regex", rule)
		}
		if p.PII {
			for _, det := range piiDetectors {
				addDetector(appendRegexHits(text, det.re, det.category, det.category), det.category, det.category)
			}
		}
		if p.Secrets {
			for _, det := range secretDetectors {
				addDetector(appendRegexHits(text, det.re, det.category, det.category), det.category, det.category)
			}
		}
		if len(policyRanges) == 0 {
			continue
		}
		rec := matchRecord{
			PolicyID:   p.ID,
			PolicyName: p.Name,
			Category:   firstCategory,
			Rule:       firstRule,
			Action:     action,
			Count:      len(policyRanges),
			Start:      policyRanges[0].start,
			End:        policyRanges[0].end,
			Excerpt:    excerptForText(text, policyRanges[0].start, policyRanges[0].end),
		}
		result.Matches = append(result.Matches, rec)
		if action == ActionBlock {
			if !blocking {
				blocking = true
				result.BlockMessage = p.BlockMessage
				if stage == "output" && strings.TrimSpace(result.BlockMessage) == "" {
					result.BlockMessage = DefaultOutputMessage
				}
				if stage == "input" && strings.TrimSpace(result.BlockMessage) == "" {
					result.BlockMessage = DefaultBlockMessage
				}
			}
		} else if action == ActionMask && stage == "input" {
			allRanges = append(allRanges, policyRanges...)
		}
	}
	if len(result.Matches) == 0 {
		result.Action = ""
		return result
	}
	if blocking {
		result.Action = ActionBlock
		result.Blocked = true
		return result
	}
	if len(allRanges) > 0 {
		result.Action = ActionMask
		result.Ranges = allRanges
		result.Text = maskRanges(text, allRanges)
		return result
	}
	result.Action = ActionLog
	return result
}

func maskRanges(text string, ranges []rangeHit) string {
	if len(ranges) == 0 {
		return text
	}
	sort.Slice(ranges, func(i, j int) bool {
		if ranges[i].start == ranges[j].start {
			return ranges[i].end > ranges[j].end
		}
		return ranges[i].start < ranges[j].start
	})
	merged := make([]rangeHit, 0, len(ranges))
	for _, r := range ranges {
		if r.start < 0 || r.end > len(text) || r.end <= r.start {
			continue
		}
		if len(merged) > 0 && r.start <= merged[len(merged)-1].end {
			if r.end > merged[len(merged)-1].end {
				merged[len(merged)-1].end = r.end
			}
			continue
		}
		merged = append(merged, r)
	}
	var b strings.Builder
	last := 0
	for _, r := range merged {
		b.WriteString(text[last:r.start])
		b.WriteString("***")
		last = r.end
	}
	b.WriteString(text[last:])
	return b.String()
}

func excerptForText(text string, start, end int) string {
	if start < 0 || end > len(text) || end <= start {
		return ""
	}
	from := start - 24
	if from < 0 {
		from = 0
	}
	to := end + 24
	if to > len(text) {
		to = len(text)
	}
	snippet := text[from:start] + "***" + text[end:to]
	snippet = strings.ReplaceAll(snippet, "\n", " ")
	if len([]rune(snippet)) > 180 {
		runes := []rune(snippet)
		snippet = string(runes[:180]) + "…"
	}
	return snippet
}

// RecordEvents 将命中记录写入数据库。
func RecordEvents(meta Meta, stage string, result EvalResult, durationMs int) {
	if len(result.Matches) == 0 {
		return
	}
	// 数据库未初始化（如单元测试）时跳过，避免空指针 panic。
	if model.DB == nil {
		return
	}
	for _, m := range result.Matches {
		excerpt := m.Excerpt
		if excerpt == "" {
			excerpt = excerptForText(result.Text, m.Start, m.End)
		}
		event := &model.GuardrailEvent{
			PolicyId:   m.PolicyID,
			PolicyName: m.PolicyName,
			RequestId:  meta.RequestId,
			UserId:     meta.UserId,
			TokenId:    meta.TokenId,
			Group:      meta.Group,
			Model:      meta.Model,
			Stage:      stage,
			Action:     m.Action,
			Category:   m.Category,
			Rule:       m.Rule,
			MatchCount: m.Count,
			Excerpt:    excerpt,
			DurationMs: durationMs,
			CreatedAt:  time.Now().Unix(),
		}
		if err := model.RecordGuardrailEvent(event); err != nil {
			common.SysError(common.LogText("record guardrail event failed: %s", err.Error()))
		}
	}
}

func decodeJSON(raw []byte) (any, error) {
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	return parsed, nil
}

var requestTextKeys = map[string]struct{}{
	"messages": {}, "contents": {}, "parts": {}, "content": {}, "text": {},
	"prompt": {}, "input": {}, "system": {}, "instruction": {}, "query": {},
	"documents": {}, "prefix": {}, "suffix": {},
}

var outputTextKeys = map[string]struct{}{
	"choices": {}, "message": {}, "messages": {}, "content": {}, "text": {},
	"delta": {}, "reasoning_content": {}, "reasoning": {}, "output": {},
	"output_text": {}, "parts": {}, "candidates": {}, "response": {}, "data": {},
	"arguments": {},
}

func collectTextLeaves(v any, keys map[string]struct{}, out *[]string, parentKey string) {
	switch x := v.(type) {
	case string:
		if parentKey == "" {
			return
		}
		if _, ok := keys[parentKey]; ok && strings.TrimSpace(x) != "" {
			*out = append(*out, x)
		}
	case []any:
		for _, item := range x {
			collectTextLeaves(item, keys, out, parentKey)
		}
	case map[string]any:
		for key, val := range x {
			lower := strings.ToLower(key)
			if _, ok := keys[lower]; !ok {
				continue
			}
			collectTextLeaves(val, keys, out, lower)
		}
	}
}

func transformTextLeaves(v any, keys map[string]struct{}, parentKey string, fn func(string) string) (any, bool) {
	switch x := v.(type) {
	case string:
		if parentKey == "" {
			return v, false
		}
		if _, ok := keys[parentKey]; ok && strings.TrimSpace(x) != "" {
			next := fn(x)
			return next, next != x
		}
		return v, false
	case []any:
		changed := false
		for i := range x {
			next, c := transformTextLeaves(x[i], keys, parentKey, fn)
			if c {
				x[i] = next
				changed = true
			}
		}
		return x, changed
	case map[string]any:
		changed := false
		for key, val := range x {
			lower := strings.ToLower(key)
			if _, ok := keys[lower]; !ok {
				continue
			}
			next, c := transformTextLeaves(val, keys, lower, fn)
			if c {
				x[key] = next
				changed = true
			}
		}
		return x, changed
	default:
		return v, false
	}
}

func ExtractRequestTexts(raw []byte) []string {
	parsed, err := decodeJSON(raw)
	if err != nil {
		return nil
	}
	var out []string
	collectTextLeaves(parsed, requestTextKeys, &out, "")
	return out
}

func ExtractOutputTextsFromJSON(raw []byte) []string {
	parsed, err := decodeJSON(raw)
	if err != nil {
		return nil
	}
	var out []string
	collectTextLeaves(parsed, outputTextKeys, &out, "")
	return out
}

func ExtractOutputTextFromSSEChunk(chunk []byte) string {
	var out []string
	for _, line := range strings.Split(string(chunk), "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		parsed, err := decodeJSON([]byte(payload))
		if err != nil {
			out = append(out, payload)
			continue
		}
		collectTextLeaves(parsed, outputTextKeys, &out, "")
	}
	return strings.Join(out, "")
}

// MaskRequestJSON 对 JSON 请求体里的文本叶子按策略脱敏。
func MaskRequestJSON(raw []byte, policies []CompiledPolicy) ([]byte, EvalResult, error) {
	parsed, err := decodeJSON(raw)
	if err != nil {
		return raw, EvalResult{}, err
	}
	aggregate := EvalResult{}
	next, changed := transformTextLeaves(parsed, requestTextKeys, "", func(s string) string {
		res := Evaluate(policies, s, "input")
		if len(res.Matches) > 0 {
			aggregate.Matches = append(aggregate.Matches, res.Matches...)
			if aggregate.Text == "" {
				aggregate.Text = s
			}
			if aggregate.Action == "" {
				aggregate.Action = ActionLog
			}
		}
		if res.Action == ActionBlock {
			aggregate.Action = ActionBlock
			aggregate.Blocked = true
			aggregate.BlockMessage = res.BlockMessage
			return s
		}
		if res.Action == ActionMask {
			if aggregate.Action != ActionBlock {
				aggregate.Action = ActionMask
			}
			return res.Text
		}
		return s
	})
	if aggregate.Action == ActionBlock {
		aggregate.Blocked = true
		return raw, aggregate, nil
	}
	if !changed {
		return raw, aggregate, nil
	}
	encoded, err := json.Marshal(next)
	if err != nil {
		return raw, aggregate, errors.New("marshal masked request failed")
	}
	return encoded, aggregate, nil
}

// MaskOutputJSON 对非流式 JSON 响应里的文本叶子按策略处理；block 时不返回改写体。
func MaskOutputJSON(raw []byte, policies []CompiledPolicy) ([]byte, EvalResult) {
	parsed, err := decodeJSON(raw)
	if err != nil {
		// 非 JSON 输出直接按文本扫描，不做改写。
		res := Evaluate(policies, string(raw), "output")
		return raw, res
	}
	aggregate := EvalResult{}
	next, changed := transformTextLeaves(parsed, outputTextKeys, "", func(s string) string {
		res := Evaluate(policies, s, "output")
		aggregate.Matches = append(aggregate.Matches, res.Matches...)
		if res.Action == ActionBlock {
			aggregate.Action = ActionBlock
			aggregate.Blocked = true
			aggregate.BlockMessage = res.BlockMessage
		}
		if res.Action == ActionMask {
			aggregate.Action = ActionMask
			aggregate.Text = s
			return res.Text
		}
		return s
	})
	if aggregate.Action == ActionBlock {
		aggregate.Blocked = true
		return raw, aggregate
	}
	if !changed {
		return raw, aggregate
	}
	encoded, err := json.Marshal(next)
	if err != nil {
		return raw, aggregate
	}
	return encoded, aggregate
}

// EvaluatePolicyDryRun 供管理端试运行使用，不写数据库。
func EvaluatePolicyDryRun(policy model.GuardrailPolicy, prompt string, reply string) map[string]any {
	compiled := compilePolicy(policy)
	toMap := func(res EvalResult, blocked bool) map[string]any {
		matches := make([]map[string]any, 0, len(res.Matches))
		for _, m := range res.Matches {
			matches = append(matches, map[string]any{
				"policy_id":   m.PolicyID,
				"policy_name": m.PolicyName,
				"category":    m.Category,
				"rule":        m.Rule,
				"action":      m.Action,
				"count":       m.Count,
			})
		}
		return map[string]any{
			"action":        res.Action,
			"blocked":       blocked,
			"block_message": res.BlockMessage,
			"text":          res.Text,
			"matches":       matches,
		}
	}
	inputPolicies := []CompiledPolicy{}
	if compiled.InputEnabled {
		inputPolicies = append(inputPolicies, compiled)
	}
	outputPolicies := []CompiledPolicy{}
	if compiled.OutputEnabled {
		outputPolicies = append(outputPolicies, compiled)
	}
	inputRes := Evaluate(inputPolicies, prompt, "input")
	outputRes := Evaluate(outputPolicies, reply, "output")
	return map[string]any{
		"input":  toMap(inputRes, inputRes.Blocked),
		"output": toMap(outputRes, outputRes.Blocked),
	}
}
