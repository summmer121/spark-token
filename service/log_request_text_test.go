package service

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExtractRequestText(t *testing.T) {
	cases := []struct {
		name   string
		body   string
		expect string
	}{
		{
			name:   "openai chat with system and user",
			body:   `{"model":"gpt","messages":[{"role":"system","content":"be brief"},{"role":"user","content":"hi"}]}`,
			expect: "system: be brief\n\nuser: hi",
		},
		{
			name:   "openai chat with array content parts",
			body:   `{"messages":[{"role":"user","content":[{"type":"text","text":"part one"},{"type":"text","text":"part two"}]}]}`,
			expect: "user: part one\npart two",
		},
		{
			name:   "responses api with string input",
			body:   `{"input":"hello there"}`,
			expect: "user: hello there",
		},
		{
			name:   "responses api with instructions",
			body:   `{"instructions":"be nice","input":[{"role":"user","content":"ask"}]}`,
			expect: "system: be nice\n\nuser: ask",
		},
		{
			name:   "claude messages with system field",
			body:   `{"system":"you are helpful","messages":[{"role":"user","content":"q"}]}`,
			expect: "system: you are helpful\n\nuser: q",
		},
		{
			name:   "gemini contents with system instruction",
			body:   `{"system_instruction":{"parts":[{"text":"gemini system"}]},"contents":[{"role":"user","parts":[{"text":"gemini ask"}]}]}`,
			expect: "system: gemini system\n\nuser: gemini ask",
		},
		{
			name:   "openai images generations prompt",
			body:   `{"model":"qwen-image-2.1-turbo","prompt":"a red cat in the snow","size":"1024x1024","n":1}`,
			expect: "user: a red cat in the snow",
		},
		{
			name:   "empty body",
			body:   ``,
			expect: "",
		},
		{
			name:   "malformed json",
			body:   `{not json`,
			expect: "",
		},
		{
			name:   "no conversation fields",
			body:   `{"model":"gpt","temperature":0.5}`,
			expect: "",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.expect, ExtractRequestText([]byte(tc.body)))
		})
	}
}

func TestExtractResponseText(t *testing.T) {
	cases := []struct {
		name   string
		body   string
		expect string
	}{
		{
			name:   "openai chat completion",
			body:   `{"choices":[{"message":{"role":"assistant","content":"hello"}}]}`,
			expect: "hello",
		},
		{
			name:   "openai chat with array content",
			body:   `{"choices":[{"message":{"content":[{"type":"text","text":"answer"}]}}]}`,
			expect: "answer",
		},
		{
			name:   "responses api output",
			body:   `{"output":[{"content":[{"type":"output_text","text":"resp"}]}]}`,
			expect: "resp",
		},
		{
			name:   "claude message content",
			body:   `{"content":[{"type":"text","text":"claude says"}]}`,
			expect: "claude says",
		},
		{
			name:   "gemini candidates",
			body:   `{"candidates":[{"content":{"parts":[{"text":"gemini reply"}]}}]}`,
			expect: "gemini reply",
		},
		{
			name:   "stream frames keep the space at a fragment boundary",
			body:   "data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\" there\"}}]}\n\ndata: [DONE]\n",
			expect: "Hi there",
		},
		{
			name:   "stream with malformed frame is skipped",
			body:   "data: not-json\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n",
			expect: "ok",
		},
		{
			name:   "error response yields nothing",
			body:   `{"error":{"message":"bad key","type":"invalid_request_error"}}`,
			expect: "",
		},
		{
			name:   "openai images url response",
			body:   `{"created":1,"data":[{"url":"https://example.com/a.png"}]}`,
			expect: "https://example.com/a.png",
		},
		{
			name:   "openai images base64 marker without dumping image",
			body:   `{"created":1,"data":[{"b64_json":"AAAA"}]}`,
			expect: "[base64 image omitted]",
		},
		{
			name:   "empty body",
			body:   ``,
			expect: "",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.expect, ExtractResponseText([]byte(tc.body)))
		})
	}
}

// A body over the cap is cut on a rune boundary and marked, so the stored text
// stays valid UTF-8 and the reader knows it is incomplete.
func TestBoundExtractedText(t *testing.T) {
	t.Run("short text is untouched", func(t *testing.T) {
		text, cut := BoundExtractedText("hello", maxInputTextBytes)
		assert.Equal(t, "hello", text)
		assert.False(t, cut)
	})

	t.Run("long text is truncated on a rune boundary", func(t *testing.T) {
		// Multi-byte characters must not be split mid-rune.
		text, cut := BoundExtractedText(strings.Repeat("中", maxInputTextBytes/3+10), maxInputTextBytes)
		assert.True(t, cut)
		assert.LessOrEqual(t, len(text), maxInputTextBytes+len("\n[TRUNCATED]"))
		assert.Contains(t, text, "[TRUNCATED]")
		assert.True(t, isReplacementFree(text), "truncation must not produce broken UTF-8")
	})
}

// isReplacementFree reports whether a string contains no invalid rune marker.
func isReplacementFree(text string) bool {
	return !strings.ContainsRune(text, '\uFFFD')
}

func TestExtractResponseDetailTruncatedImageBody(t *testing.T) {
	body := []byte(`{"created":1,"data":[{"b64_json":"AAAA`)
	detail := ExtractResponseDetail(body)
	assert.Equal(t, "[image response truncated; base64 omitted]", detail.Answer)
}

func TestBuildExtractedTextCombinesBothSides(t *testing.T) {
	request := []byte(`{"messages":[{"role":"user","content":"ping"}]}`)
	response := []byte(`{"choices":[{"message":{"content":"pong"}}]}`)
	result := BuildExtractedText(request, response)
	assert.Equal(t, "user: ping", result.Input)
	assert.Equal(t, "pong", result.Output)
	assert.False(t, result.InputTruncated)
	assert.False(t, result.OutputTruncated)
}

// A streaming agent turn that ends in a tool call used to look like a lost
// response: no answer text, no reasoning, no tool name. The detail extractor
// must keep all three.
func TestExtractResponseDetailStream(t *testing.T) {
	body := strings.Join([]string{
		`data: {"choices":[{"delta":{"role":"assistant","content":""}}]}`,
		`data: {"choices":[{"delta":{"reasoning":"先查一下板块数据，"}}]}`,
		`data: {"choices":[{"delta":{"reasoning":"再决定。"}}]}`,
		`data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"web_search","arguments":"{\"q\":\"DeepSeek\"}"}}]}}]}`,
		`data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}`,
		`data: [DONE]`,
	}, "\n\n")

	got := ExtractResponseDetail([]byte(body))
	assert.Equal(t, "先查一下板块数据，再决定。", got.Thinking)
	require.Len(t, got.Tools, 1)
	assert.Contains(t, got.Tools[0], "web_search")
	assert.Equal(t, "", got.Answer)

	transcript := got.Transcript()
	assert.Contains(t, transcript, "[thinking]")
	assert.Contains(t, transcript, "[tool] web_search")
	assert.NotContains(t, transcript, "[answer]")
}

func TestExtractResponseDetailComplete(t *testing.T) {
	body := []byte(`{"choices":[{"message":{"content":"pong","tool_calls":[
		{"function":{"name":"calc","arguments":"{\"a\":1}"}}]}}]}`)
	got := ExtractResponseDetail(body)
	assert.Equal(t, "pong", got.Answer)
	require.Len(t, got.Tools, 1)
	assert.Contains(t, got.Tools[0], "calc")
	transcript := got.Transcript()
	assert.Contains(t, transcript, "[tool] calc")
	assert.Contains(t, transcript, "[answer]\npong")
}
