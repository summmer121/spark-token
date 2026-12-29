package guardrail

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/relaykit/types"
)

const (
	maxGuardBufferBytes = 16 << 20
	maxStreamTailBytes  = 256
)

type ResponseGuard struct {
	gin.ResponseWriter
	ctx           *gin.Context
	meta          Meta
	policies      []CompiledPolicy
	format        types.RelayFormat
	status        int
	headerSet     bool
	stream        bool
	streamMask    bool
	passthrough   bool
	started       bool
	buffer        bytes.Buffer
	finished      bool
	blocked       bool
	streamBlocked bool
	blockMessage  string
	streamTail    string
	matches       []matchRecord
	recorded      bool
	startedAt     time.Time
}

func NewResponseGuard(writer gin.ResponseWriter, ctx *gin.Context, meta Meta, policies []CompiledPolicy, format types.RelayFormat) *ResponseGuard {
	return &ResponseGuard{
		ResponseWriter: writer,
		ctx:            ctx,
		meta:           meta,
		policies:       policies,
		format:         format,
		startedAt:      time.Now(),
	}
}

func isEventStream(contentType string) bool {
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(contentType)), "text/event-stream")
}

func isJSONContent(contentType string) bool {
	ct := strings.ToLower(strings.TrimSpace(contentType))
	return strings.HasPrefix(ct, "application/json") || strings.Contains(ct, "+json")
}

func hasOutputMaskPolicy(policies []CompiledPolicy) bool {
	for _, p := range policies {
		if p.OutputEnabled && p.OutputAction == ActionMask {
			return true
		}
	}
	return false
}

func (g *ResponseGuard) Header() http.Header {
	return g.ResponseWriter.Header()
}

func (g *ResponseGuard) WriteHeader(code int) {
	if g.headerSet {
		return
	}
	if code <= 0 {
		code = http.StatusOK
	}
	g.status = code
	g.headerSet = true
	ct := g.Header().Get("Content-Type")
	g.stream = isEventStream(ct)
	if g.stream {
		if hasOutputMaskPolicy(g.policies) {
			g.streamMask = true
			g.passthrough = false
			g.ResponseWriter.WriteHeader(code)
			g.started = true
			return
		}
		g.passthrough = true
		g.ResponseWriter.WriteHeader(code)
		g.started = true
		return
	}
	if !isJSONContent(ct) {
		// 二进制/HTML 等非 JSON 输出不缓冲扫描，直接透传。
		g.passthrough = true
		g.ResponseWriter.WriteHeader(code)
		g.started = true
	}
}

func (g *ResponseGuard) WriteHeaderNow() {
	if !g.headerSet {
		g.WriteHeader(http.StatusOK)
	}
	if g.stream || g.passthrough {
		g.ResponseWriter.WriteHeaderNow()
	}
}

func (g *ResponseGuard) Write(data []byte) (int, error) {
	if g.finished {
		return g.ResponseWriter.Write(data)
	}
	if !g.headerSet {
		g.WriteHeader(http.StatusOK)
	}
	if g.blocked {
		return len(data), nil
	}
	if g.streamMask {
		return g.buffer.Write(data)
	}
	if g.stream {
		return g.writeStream(data)
	}
	if g.passthrough {
		return g.ResponseWriter.Write(data)
	}
	if g.buffer.Len()+len(data) > maxGuardBufferBytes {
		// 超过可扫描上限时放弃阻断，先原样放行已有缓冲，再把本块写入。
		if !g.started {
			g.ResponseWriter.WriteHeader(g.status)
			g.started = true
		}
		if g.buffer.Len() > 0 {
			_, _ = g.ResponseWriter.Write(g.buffer.Bytes())
			g.buffer.Reset()
		}
		return g.ResponseWriter.Write(data)
	}
	return g.buffer.Write(data)
}

func (g *ResponseGuard) WriteString(s string) (int, error) {
	return g.Write([]byte(s))
}

func (g *ResponseGuard) Flush() {
	if g.streamMask {
		return
	}
	if g.stream || g.passthrough {
		if !g.headerSet {
			g.WriteHeader(http.StatusOK)
		}
		g.ResponseWriter.Flush()
	}
}

func (g *ResponseGuard) Status() int {
	if !g.headerSet {
		return http.StatusOK
	}
	return g.status
}

func (g *ResponseGuard) Size() int {
	if g.streamMask {
		return g.buffer.Len()
	}
	if g.stream || g.passthrough {
		return g.ResponseWriter.Size()
	}
	return g.buffer.Len()
}

func (g *ResponseGuard) Written() bool {
	if g.headerSet {
		return true
	}
	if g.buffer.Len() > 0 {
		return true
	}
	return g.ResponseWriter.Written()
}

func (g *ResponseGuard) mergeMatches(matches []matchRecord) {
	for _, m := range matches {
		found := false
		for i := range g.matches {
			if g.matches[i].PolicyID == m.PolicyID &&
				g.matches[i].Category == m.Category &&
				g.matches[i].Rule == m.Rule &&
				g.matches[i].Action == m.Action {
				g.matches[i].Count += m.Count
				if g.matches[i].Excerpt == "" {
					g.matches[i].Excerpt = m.Excerpt
				}
				found = true
				break
			}
		}
		if !found {
			g.matches = append(g.matches, m)
		}
	}
}

func (g *ResponseGuard) recordMatches() {
	if g.recorded || len(g.matches) == 0 {
		return
	}
	g.recorded = true
	duration := int(time.Since(g.startedAt).Milliseconds())
	result := EvalResult{Matches: g.matches}
	for _, m := range g.matches {
		if m.Action == ActionBlock {
			result.Action = ActionBlock
			break
		}
		if m.Action == ActionMask {
			result.Action = ActionMask
		}
	}
	if result.Action == "" {
		result.Action = ActionLog
	}
	RecordEvents(g.meta, "output", result, duration)
}

func (g *ResponseGuard) writeStream(data []byte) (int, error) {
	text := ExtractOutputTextFromSSEChunk(data)
	if strings.TrimSpace(text) != "" {
		combined := g.streamTail + text
		eval := Evaluate(g.policies, combined, "output")
		if len(eval.Matches) > 0 {
			g.mergeMatches(eval.Matches)
		}
		if eval.Blocked {
			g.blocked = true
			g.streamBlocked = true
			if strings.TrimSpace(eval.BlockMessage) == "" {
				g.blockMessage = DefaultOutputMessage
			} else {
				g.blockMessage = eval.BlockMessage
			}
			g.recordMatches()
			g.writeSSEError(g.blockMessage)
			return len(data), nil
		}
		if len(combined) > maxStreamTailBytes {
			g.streamTail = combined[len(combined)-maxStreamTailBytes:]
		} else {
			g.streamTail = combined
		}
	}
	return g.ResponseWriter.Write(data)
}

func (g *ResponseGuard) writeSSEError(message string) {
	if !g.headerSet {
		g.Header().Set("Content-Type", "text/event-stream")
		g.WriteHeader(http.StatusOK)
	}
	var payload string
	if g.format == types.RelayFormatClaude {
		payload = "event: error\ndata: " + mustJSON(gin.H{
			"type":  "error",
			"error": gin.H{"type": "guardrail_blocked", "message": message},
		}) + "\n\n"
	} else {
		payload = "data: " + mustJSON(gin.H{
			"error": gin.H{
				"message": message,
				"type":    "guardrail_blocked",
				"code":    "guardrail_blocked",
			},
		}) + "\n\n"
		if g.format != types.RelayFormatGemini {
			payload += "data: [DONE]\n\n"
		}
	}
	_, _ = g.ResponseWriter.Write([]byte(payload))
	if flusher, ok := g.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

func mustJSON(v any) string {
	data, err := json.Marshal(v)
	if err != nil {
		return "{}"
	}
	return string(data)
}

func guardrailError(message string) *types.GatewayError {
	if strings.TrimSpace(message) == "" {
		message = DefaultOutputMessage
	}
	return types.NewErrorWithStatusCode(
		errors.New(message),
		types.ErrorCodeGuardrailBlocked,
		http.StatusForbidden,
		types.ErrOptionWithSkipRetry(),
	)
}

// FinishSuccess 在 handler 正常返回后调用。非流式响应在这里统一扫描/放行；
// 流式响应会返回拦截错误以便上层停止请求并按正常错误记录。
func (g *ResponseGuard) FinishSuccess() *types.GatewayError {
	if g.finished {
		return nil
	}
	g.finished = true
	if g.stream {
		if g.streamMask {
			return g.finishStreamMask()
		}
		g.recordMatches()
		if g.streamBlocked {
			return guardrailError(g.blockMessage)
		}
		return nil
	}
	if g.passthrough {
		return nil
	}
	if g.blocked {
		return guardrailError(g.blockMessage)
	}
	raw := g.buffer.Bytes()
	out := raw
	if len(raw) > 0 {
		masked, eval := MaskOutputJSON(raw, g.policies)
		if len(eval.Matches) > 0 {
			g.mergeMatches(eval.Matches)
		}
		if eval.Blocked {
			g.recordMatches()
			g.blocked = true
			msg := eval.BlockMessage
			if strings.TrimSpace(msg) == "" {
				msg = DefaultOutputMessage
			}
			g.blockMessage = msg
			return guardrailError(msg)
		}
		if eval.Action == ActionMask && len(masked) > 0 {
			out = masked
		}
		if modPolicies := PoliciesWithModeration(g.policies); len(modPolicies) > 0 {
			text := strings.Join(ExtractOutputTextsFromJSON(raw), "\n")
			if flagged, category, msg := CheckExternalModeration(modPolicies, text, "output"); flagged {
				p := modPolicies[0]
				action := p.OutputAction
				if action != ActionBlock {
					action = ActionLog
				}
				g.mergeMatches([]matchRecord{{
					PolicyID: p.ID, PolicyName: p.Name, Category: category, Rule: "external_moderation",
					Action: action, Count: 1, Excerpt: "外部内容审核命中",
				}})
				if action == ActionBlock {
					g.recordMatches()
					g.blocked = true
					msgBlock := msg
					if strings.TrimSpace(msgBlock) == "" {
						msgBlock = p.BlockMessage
					}
					if strings.TrimSpace(msgBlock) == "" {
						msgBlock = DefaultOutputMessage
					}
					g.blockMessage = msgBlock
					return guardrailError(msgBlock)
				}
			}
		}
		g.recordMatches()
	}
	if !g.started {
		if len(out) >= 0 && g.Header().Get("Content-Length") != "" {
			g.Header().Set("Content-Length", strconv.Itoa(len(out)))
		}
		g.ResponseWriter.WriteHeader(g.status)
		g.started = true
	}
	if len(out) > 0 {
		_, _ = g.ResponseWriter.Write(out)
	}
	return nil
}

func (g *ResponseGuard) finishStreamMask() *types.GatewayError {
	raw := g.buffer.Bytes()
	lines := strings.Split(string(raw), "\n")
	out := make([]string, 0, len(lines))
	var textParts []string
	for _, line := range lines {
		if !strings.HasPrefix(line, "data:") {
			out = append(out, line)
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			out = append(out, line)
			continue
		}
		masked, eval := MaskOutputJSON([]byte(payload), g.policies)
		if len(eval.Matches) > 0 {
			g.mergeMatches(eval.Matches)
		}
		if eval.Blocked {
			g.recordMatches()
			g.blocked = true
			g.streamBlocked = true
			msg := eval.BlockMessage
			if strings.TrimSpace(msg) == "" {
				msg = DefaultOutputMessage
			}
			g.blockMessage = msg
			g.writeSSEError(msg)
			return guardrailError(msg)
		}
		if texts := ExtractOutputTextsFromJSON([]byte(payload)); len(texts) > 0 {
			textParts = append(textParts, texts...)
		}
		out = append(out, "data: "+string(masked))
	}
	if modPolicies := PoliciesWithModeration(g.policies); len(modPolicies) > 0 {
		if flagged, category, msg := CheckExternalModeration(modPolicies, strings.Join(textParts, "\n"), "output"); flagged {
			p := modPolicies[0]
			action := p.OutputAction
			if action != ActionBlock {
				action = ActionLog
			}
			g.mergeMatches([]matchRecord{{PolicyID: p.ID, PolicyName: p.Name, Category: category, Rule: "external_moderation", Action: action, Count: 1, Excerpt: "外部内容审核命中"}})
			if action == ActionBlock {
				g.recordMatches()
				g.blocked = true
				g.streamBlocked = true
				if strings.TrimSpace(msg) == "" {
					msg = p.BlockMessage
				}
				if strings.TrimSpace(msg) == "" {
					msg = DefaultOutputMessage
				}
				g.blockMessage = msg
				g.writeSSEError(msg)
				return guardrailError(msg)
			}
		}
	}
	g.recordMatches()
	_, _ = g.ResponseWriter.Write([]byte(strings.Join(out, "\n")))
	if flusher, ok := g.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
	return nil
}

func (g *ResponseGuard) Abort() {
	g.finished = true
	g.buffer.Reset()
}

func (g *ResponseGuard) StreamBlocked() bool {
	return g.streamBlocked
}

func (g *ResponseGuard) BlockMessage() string {
	return g.blockMessage
}
