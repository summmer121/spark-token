package guardrail

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/summmer121/spark-token/model"
)

func testPolicy() model.GuardrailPolicy {
	return model.GuardrailPolicy{
		Id:            7,
		Name:          "test",
		Enabled:       true,
		Keywords:      "机密\n绝密",
		RegexPatterns: `internal-\d+`,
		PII:           true,
		Secrets:       true,
		InputEnabled:  true,
		InputAction:   ActionMask,
		OutputEnabled: true,
		OutputAction:  ActionBlock,
		BlockMessage:  "output blocked",
	}
}

func TestEvaluateMaskAndBlock(t *testing.T) {
	p := compilePolicy(testPolicy())
	input := Evaluate([]CompiledPolicy{p}, "内部机密文件，手机号 13800138000，密钥 sk-abcdefghijklmnop1234", "input")
	if input.Action != ActionMask {
		t.Fatalf("expected mask, got %q", input.Action)
	}
	if strings.Contains(input.Text, "机密") || strings.Contains(input.Text, "13800138000") || strings.Contains(input.Text, "sk-abcdefghijklmnop1234") {
		t.Fatalf("sensitive data leaked after mask: %s", input.Text)
	}
	if !strings.Contains(input.Text, "***") {
		t.Fatalf("expected masked marker: %s", input.Text)
	}

	output := Evaluate([]CompiledPolicy{p}, "模型输出包含 internal-42 机密", "output")
	if !output.Blocked || output.Action != ActionBlock {
		t.Fatalf("expected output block, got %q blocked=%v", output.Action, output.Blocked)
	}
	if output.BlockMessage != "output blocked" {
		t.Fatalf("unexpected block message: %q", output.BlockMessage)
	}
}

func TestMatchesScope(t *testing.T) {
	raw := testPolicy()
	raw.Groups = []string{"vip"}
	raw.Models = []string{"model-a"}
	p := compilePolicy(raw)
	if !p.MatchesScope(Meta{Group: "vip", Model: "model-a"}) {
		t.Fatal("expected matching scope")
	}
	if p.MatchesScope(Meta{Group: "default", Model: "model-a"}) {
		t.Fatal("expected group mismatch")
	}
	if p.MatchesScope(Meta{Group: "vip", Model: "model-b"}) {
		t.Fatal("expected model mismatch")
	}
}

func TestMaskRequestJSONOnlyRewritesTextFields(t *testing.T) {
	p := compilePolicy(testPolicy())
	raw := []byte(`{"model":"test-model","messages":[{"role":"user","content":"这里有机密内容"},{"role":"user","content":[{"type":"text","text":"internal-99"}]}],"temperature":0.2}`)
	body, eval, err := MaskRequestJSON(raw, []CompiledPolicy{p})
	if err != nil {
		t.Fatal(err)
	}
	if eval.Action != ActionMask {
		t.Fatalf("expected mask, got %q", eval.Action)
	}
	var parsed map[string]any
	if err := json.Unmarshal(body, &parsed); err != nil {
		t.Fatalf("invalid masked json: %v", err)
	}
	if parsed["model"] != "test-model" {
		t.Fatalf("model field changed: %v", parsed["model"])
	}
	if strings.Contains(string(body), "机密") || strings.Contains(string(body), "internal-99") {
		t.Fatalf("sensitive data remained: %s", string(body))
	}
}

func TestExtractOutputTextFromSSEChunk(t *testing.T) {
	chunk := []byte("data: {\"choices\":[{\"delta\":{\"content\":\"你好机密\"}}]}\n\n")
	if got := ExtractOutputTextFromSSEChunk(chunk); got != "你好机密" {
		t.Fatalf("unexpected SSE text: %q", got)
	}
}
