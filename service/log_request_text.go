package service

import (
	"strings"
	"unicode/utf8"

	"github.com/summmer121/spark-token/common"
)

// ExtractedText is the human-readable input and output of one relay request:
// the prompt the client sent and the answer the model produced, without the
// transport JSON around them. Storing this instead of the wire bodies keeps the
// request detail useful while staying small and free of routing metadata.
type ExtractedText struct {
	// Input is the conversation sent to the model: the system prompt followed
	// by each message, labelled by role.
	Input string
	// Output is the answer text the model returned.
	Output string
	// InputTruncated and OutputTruncated mark text cut at the size cap.
	InputTruncated  bool
	OutputTruncated bool
}

// Size caps for the captured transcript. A 1M-token prompt is roughly 10 MB of
// Chinese JSON, so the input cap is set to hold one whole 1M context window; the
// answer is far shorter in practice and keeps its own, smaller cap.
const (
	maxInputTextBytes  = 12 << 20
	maxOutputTextBytes = 4 << 20
)

// extractString returns a JSON string at path, trimmed.
func extractString(root any, path ...any) string {
	current := root
	for _, step := range path {
		switch key := step.(type) {
		case string:
			object, ok := current.(map[string]any)
			if !ok {
				return ""
			}
			current = object[key]
		case int:
			array, ok := current.([]any)
			if !ok || key < 0 || key >= len(array) {
				return ""
			}
			current = array[key]
		default:
			return ""
		}
	}
	text, _ := current.(string)
	return strings.TrimSpace(text)
}

// extractTextOf reads the text of a message content, which is either a string
// or an array of typed parts (text, input_text, output_text).
// extractTextOf reads the text of a message content, which is either a string
// or an array of typed parts (text, input_text, output_text).
func extractTextOf(content any) string {
	return strings.TrimSpace(extractTextOfRaw(content))
}

// extractTextOfRaw is extractTextOf without the outer trim. A stream arrives as
// many fragments whose boundaries are meaningful — the space in " there" starts
// the next word — so the streaming path must not trim each fragment.
func extractTextOfRaw(content any) string {
	if text, ok := content.(string); ok {
		return text
	}
	parts, ok := content.([]any)
	if !ok {
		return ""
	}
	var builder strings.Builder
	for _, part := range parts {
		object, ok := part.(map[string]any)
		if !ok {
			continue
		}
		for _, key := range []string{"text", "input_text", "output_text"} {
			if text, ok := object[key].(string); ok && text != "" {
				if builder.Len() > 0 {
					builder.WriteString("\n")
				}
				builder.WriteString(text)
				break
			}
		}
	}
	return builder.String()
}

// roleLabel renders a message role for the input transcript.
func roleLabel(role string) string {
	switch role {
	case "system", "developer":
		return "system"
	case "user":
		return "user"
	case "assistant", "model":
		return "assistant"
	case "tool", "function":
		return "tool"
	default:
		return role
	}
}

// appendMessage adds one "role: text" line to the transcript.
func appendMessage(builder *strings.Builder, role, text string) {
	text = strings.TrimSpace(text)
	if text == "" {
		return
	}
	if builder.Len() > 0 {
		builder.WriteString("\n\n")
	}
	builder.WriteString(roleLabel(role))
	builder.WriteString(": ")
	builder.WriteString(text)
}

// ExtractRequestText turns a client request body into its input transcript.
// It understands OpenAI chat, Responses, Claude messages and Gemini contents.
func ExtractRequestText(body []byte) string {
	if len(body) == 0 {
		return ""
	}
	var root any
	if err := common.Unmarshal(body, &root); err != nil {
		return ""
	}
	object, ok := root.(map[string]any)
	if !ok {
		return ""
	}
	var builder strings.Builder

	// OpenAI chat and Claude messages both use "messages"; Responses uses
	// "input"; Gemini uses "contents" plus a system instruction.
	system := extractTextOf(object["system"])
	if system == "" {
		if instruction := extractTextOf(object["instructions"]); instruction != "" {
			system = instruction
		}
	}
	appendMessage(&builder, "system", system)

	if contents, ok := object["systemInstruction"].(map[string]any); ok {
		appendMessage(&builder, "system", extractTextOf(contents["parts"]))
	}
	if contents, ok := object["system_instruction"].(map[string]any); ok {
		appendMessage(&builder, "system", extractTextOf(contents["parts"]))
	}

	switch messages := object["messages"].(type) {
	case []any:
		for _, entry := range messages {
			message, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			role, _ := message["role"].(string)
			appendMessage(&builder, role, extractTextOf(message["content"]))
		}
	case string:
		appendMessage(&builder, "user", messages)
	}

	// Responses "input" is either a string prompt or a list of items.
	switch input := object["input"].(type) {
	case string:
		appendMessage(&builder, "user", input)
	case []any:
		for _, entry := range input {
			message, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			role, _ := message["role"].(string)
			if role == "" {
				role = "user"
			}
			text := extractTextOf(message["content"])
			if text == "" {
				text = extractTextOf(message["output"])
			}
			appendMessage(&builder, role, text)
		}
	}

	// Gemini contents: each entry carries a role and parts.
	if contents, ok := object["contents"].([]any); ok {
		for _, entry := range contents {
			message, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			role, _ := message["role"].(string)
			appendMessage(&builder, role, extractTextOf(message["parts"]))
		}
	}

	// 生图 / 编辑图接口通常只传 prompt，没有 messages/input/contents。
	if prompt := extractTextOf(object["prompt"]); prompt != "" {
		appendMessage(&builder, "user", prompt)
	}

	return builder.String()
}

// ExtractResponseText turns a client-facing response into the answer text.
// It understands OpenAI chat, Responses, Claude messages and Gemini replies,
// including the SSE frames of a stream, whose text segments are concatenated.
func ExtractResponseText(body []byte) string {
	if len(body) == 0 {
		return ""
	}
	// A stream is a sequence of "data: {json}" frames; collect their text.
	if text := extractStreamText(body); text != "" {
		return text
	}
	var root any
	if err := common.Unmarshal(body, &root); err != nil {
		return ""
	}
	return extractReplyFromValue(root, false)
}

// replyTextOf picks the reader for one response text node: a complete response
// is trimmed, a stream fragment is kept verbatim so word boundaries survive.
func replyTextOf(content any, raw bool) string {
	if raw {
		return extractTextOfRaw(content)
	}
	return extractTextOf(content)
}

// extractReplyFromValue reads the answer text out of one decoded response.
func extractReplyFromValue(root any, raw bool) string {
	object, ok := root.(map[string]any)
	if !ok {
		return ""
	}
	// OpenAI chat: choices[0].message.content
	if choices, ok := object["choices"].([]any); ok && len(choices) > 0 {
		if choice, ok := choices[0].(map[string]any); ok {
			if message, ok := choice["message"].(map[string]any); ok {
				if text := replyTextOf(message["content"], raw); text != "" {
					return text
				}
			}
			// A stream chunk carries "delta" instead of "message".
			if delta, ok := choice["delta"].(map[string]any); ok {
				if text := replyTextOf(delta["content"], raw); text != "" {
					return text
				}
			}
			if text := replyTextOf(choice["text"], raw); text != "" {
				return text
			}
		}
	}
	// Responses: output[].content[].text
	if output, ok := object["output"].([]any); ok {
		var builder strings.Builder
		for _, entry := range output {
			item, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			if text := replyTextOf(item["content"], raw); text != "" {
				if builder.Len() > 0 {
					builder.WriteString("\n\n")
				}
				builder.WriteString(text)
			}
		}
		if builder.Len() > 0 {
			return builder.String()
		}
	}
	// A Responses stream event: response.output_text.delta carries "delta".
	if text, ok := object["delta"].(string); ok && text != "" {
		return text
	}
	// Claude messages: content[].text
	if text := replyTextOf(object["content"], raw); text != "" {
		return text
	}
	// Gemini: candidates[0].content.parts[].text
	if candidates, ok := object["candidates"].([]any); ok && len(candidates) > 0 {
		if candidate, ok := candidates[0].(map[string]any); ok {
			if content, ok := candidate["content"].(map[string]any); ok {
				if text := replyTextOf(content["parts"], raw); text != "" {
					return text
				}
			}
		}
	}
	// OpenAI Images: data[].url / revised_prompt；不保存 b64_json 图片正文。
	if data, ok := object["data"].([]any); ok && len(data) > 0 {
		var builder strings.Builder
		for _, entry := range data {
			item, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			line := ""
			if url := extractString(item, "url"); url != "" {
				line = url
			} else if b64, _ := item["b64_json"].(string); b64 != "" {
				line = "[base64 image omitted]"
			}
			if revised := extractTextOf(item["revised_prompt"]); revised != "" {
				if line != "" {
					line += "\nrevised prompt: " + revised
				} else {
					line = "revised prompt: " + revised
				}
			}
			if line != "" {
				if builder.Len() > 0 {
					builder.WriteString("\n")
				}
				builder.WriteString(line)
			}
		}
		if builder.Len() > 0 {
			return builder.String()
		}
	}
	// Embedding and other non-chat replies carry no answer text.
	return ""
}

// extractStreamText concatenates the text of an SSE response body. A body that
// is not a stream returns "".
func extractStreamText(body []byte) string {
	raw := string(body)
	if !strings.Contains(raw, "data:") {
		return ""
	}
	var builder strings.Builder
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		var frame any
		if err := common.Unmarshal([]byte(payload), &frame); err != nil {
			continue
		}
		if text := extractReplyFromValue(frame, true); text != "" {
			builder.WriteString(text)
		}
	}
	return strings.TrimSpace(builder.String())
}

// ResponseDetail is one answer as the reader wants to see it: the reasoning the
// model emitted, the tools it called, and the visible answer text. A streaming
// agent turn often has no answer at all and only a tool call, which used to look
// like a lost response.
type ResponseDetail struct {
	Thinking string
	Tools    []string
	Answer   string
}

// IsEmpty reports whether nothing at all was captured.
func (r ResponseDetail) IsEmpty() bool {
	return r.Thinking == "" && len(r.Tools) == 0 && r.Answer == ""
}

// Transcript renders the detail into the stored format. Sections are marked so
// the reader can show them as separate bubbles; a response without reasoning or
// tools renders as plain text, which keeps older rows readable.
func (r ResponseDetail) Transcript() string {
	if r.Thinking == "" && len(r.Tools) == 0 {
		return strings.TrimSpace(r.Answer)
	}
	var builder strings.Builder
	if strings.TrimSpace(r.Thinking) != "" {
		builder.WriteString("[thinking]\n")
		builder.WriteString(strings.TrimSpace(r.Thinking))
		builder.WriteString("\n\n")
	}
	for _, tool := range r.Tools {
		builder.WriteString("[tool] ")
		builder.WriteString(tool)
		builder.WriteString("\n")
	}
	if strings.TrimSpace(r.Answer) != "" {
		builder.WriteString("\n[answer]\n")
		builder.WriteString(strings.TrimSpace(r.Answer))
	}
	return strings.TrimSpace(builder.String())
}

// maxToolArgumentBytes bounds one tool call's arguments in the stored text.
const maxToolArgumentBytes = 2048

// ExtractResponseDetail reads reasoning, tool calls and answer text out of a
// complete or streamed response.
func ExtractResponseDetail(body []byte) ResponseDetail {
	if len(body) == 0 {
		return ResponseDetail{}
	}
	raw := string(body)
	if strings.Contains(raw, "data:") {
		return extractStreamDetail(raw)
	}
	// Non-streaming: one JSON document.
	var root any
	if err := common.Unmarshal(body, &root); err != nil {
		// 生图响应常因 base64 图片超过 256KB 抓包上限而被截断成非法 JSON；
		// 不强求完整解析，给详情页一个明确标记，避免显示成空响应。
		if strings.Contains(raw, `"b64_json"`) || (strings.Contains(raw, `"data"`) && strings.Contains(raw, `"created"`)) {
			return ResponseDetail{Answer: "[image response truncated; base64 omitted]"}
		}
		return ResponseDetail{}
	}
	detail := ResponseDetail{Answer: extractReplyFromValue(root, false)}
	detail.Thinking, detail.Tools = extractSideChannels(root)
	return detail
}

// extractSideChannels pulls reasoning and tool calls out of a decoded message.
func extractSideChannels(root any) (thinking string, tools []string) {
	object, ok := root.(map[string]any)
	if !ok {
		return "", nil
	}
	if message, ok := firstMessage(object); ok {
		thinking = firstNonEmpty(
			extractTextOf(message["reasoning"]),
			extractTextOf(message["reasoning_content"]),
		)
		tools = collectToolCalls(message["tool_calls"])
	}
	return thinking, tools
}

// firstMessage returns choices[0].message or the top-level content block list.
func firstMessage(object map[string]any) (map[string]any, bool) {
	if choices, ok := object["choices"].([]any); ok && len(choices) > 0 {
		if choice, ok := choices[0].(map[string]any); ok {
			if message, ok := choice["message"].(map[string]any); ok {
				return message, true
			}
		}
	}
	if message, ok := object["message"].(map[string]any); ok {
		return message, true
	}
	return nil, false
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

// collectToolCalls renders tool calls as "name(args)" strings.
func collectToolCalls(value any) []string {
	calls, ok := value.([]any)
	if !ok {
		return nil
	}
	tools := make([]string, 0, len(calls))
	for _, entry := range calls {
		call, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		fn, _ := call["function"].(map[string]any)
		name, _ := fn["name"].(string)
		args := ""
		if text, ok := fn["arguments"].(string); ok {
			args = text
		} else if fn["arguments"] != nil {
			if encoded, err := common.Marshal(fn["arguments"]); err == nil {
				args = string(encoded)
			}
		}
		if name == "" && args == "" {
			continue
		}
		if len(args) > maxToolArgumentBytes {
			args = args[:maxToolArgumentBytes] + "…"
		}
		tools = append(tools, name+"("+args+")")
	}
	return tools
}

// extractStreamDetail walks SSE frames, accumulating reasoning, tool calls and
// answer fragments in arrival order.
func extractStreamDetail(raw string) ResponseDetail {
	var thinking, answer strings.Builder
	type callState struct {
		name string
		args strings.Builder
	}
	calls := map[int]*callState{}
	order := []int{}
	claudeCalls := map[int]*callState{}
	claudeOrder := []int{}

	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		var frame any
		if err := common.Unmarshal([]byte(payload), &frame); err != nil {
			continue
		}
		object, ok := frame.(map[string]any)
		if !ok {
			continue
		}
		// OpenAI chat chunk.
		if choices, ok := object["choices"].([]any); ok && len(choices) > 0 {
			choice, _ := choices[0].(map[string]any)
			if delta, ok := choice["delta"].(map[string]any); ok {
				if text, ok := delta["reasoning"].(string); ok {
					thinking.WriteString(text)
				}
				if text, ok := delta["reasoning_content"].(string); ok {
					thinking.WriteString(text)
				}
				if text, ok := delta["content"].(string); ok {
					answer.WriteString(text)
				}
				if rawCalls, ok := delta["tool_calls"].([]any); ok {
					for i, entry := range rawCalls {
						call, _ := entry.(map[string]any)
						index := i
						if value, ok := call["index"].(float64); ok {
							index = int(value)
						}
						state, seen := calls[index]
						if !seen {
							state = &callState{}
							calls[index] = state
							order = append(order, index)
						}
						if fn, ok := call["function"].(map[string]any); ok {
							if name, ok := fn["name"].(string); ok && name != "" {
								state.name = name
							}
							if args, ok := fn["arguments"].(string); ok {
								state.args.WriteString(args)
							}
						}
					}
				}
			}
		}
		// Claude stream: content_block_delta with text_delta / thinking_delta.
		if delta, ok := object["delta"].(map[string]any); ok {
			switch delta["type"] {
			case "text_delta":
				if text, ok := delta["text"].(string); ok {
					answer.WriteString(text)
				}
			case "thinking_delta":
				if text, ok := delta["thinking"].(string); ok {
					thinking.WriteString(text)
				}
			}
		}
		// Claude: a tool_use block opens in content_block_start and its
		// arguments arrive as input_json_delta fragments.
		if object["type"] == "content_block_start" {
			if block, ok := object["content_block"].(map[string]any); ok && block["type"] == "tool_use" {
				index := 0
				if value, ok := object["index"].(float64); ok {
					index = int(value)
				}
				state := &callState{}
				if name, ok := block["name"].(string); ok {
					state.name = name
				}
				if input, ok := block["input"]; ok && input != nil {
					if encoded, err := common.Marshal(input); err == nil && string(encoded) != "{}" {
						state.args.WriteString(string(encoded))
					}
				}
				claudeCalls[index] = state
				claudeOrder = append(claudeOrder, index)
			}
		}
		if delta, ok := object["delta"].(map[string]any); ok && delta["type"] == "input_json_delta" {
			index := 0
			if value, ok := object["index"].(float64); ok {
				index = int(value)
			}
			if state, ok := claudeCalls[index]; ok {
				if fragment, ok := delta["partial_json"].(string); ok {
					state.args.WriteString(fragment)
				}
			}
		}
	}

	// Claude blocks come after OpenAI chunks in the same response is unusual, so
	// appending is enough.
	for _, index := range claudeOrder {
		order = append(order, 100000+index)
		calls[100000+index] = claudeCalls[index]
	}
	tools := make([]string, 0, len(order))
	for _, index := range order {
		state := calls[index]
		if state == nil || (state.name == "" && state.args.Len() == 0) {
			continue
		}
		args := state.args.String()
		if len(args) > maxToolArgumentBytes {
			args = args[:maxToolArgumentBytes] + "…"
		}
		tools = append(tools, state.name+"("+args+")")
	}
	return ResponseDetail{
		Thinking: thinking.String(),
		Tools:    tools,
		Answer:   answer.String(),
	}
}

// BoundExtractedText applies the size cap to one side of the transcript on a
// rune boundary, reporting whether it was cut.
func BoundExtractedText(text string, limit int) (string, bool) {
	if limit <= 0 || len(text) <= limit {
		return text, false
	}
	// Byte-bounded cut, backed off to a rune boundary: O(1) instead of the
	// former per-rune loop, which re-encoded the whole remaining string on
	// every iteration and made long prompts quadratic.
	cut := limit
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut] + "\n[TRUNCATED]", true
}

// BuildExtractedText extracts both sides of a relay request and bounds them.
func BuildExtractedText(requestBody, responseBody []byte) ExtractedText {
	input, inputCut := BoundExtractedText(ExtractRequestText(requestBody), maxInputTextBytes)
	output, outputCut := BoundExtractedText(ExtractResponseDetail(responseBody).Transcript(), maxOutputTextBytes)
	return ExtractedText{Input: input, InputTruncated: inputCut, Output: output, OutputTruncated: outputCut}
}
