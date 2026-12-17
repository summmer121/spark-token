package common

import (
	"bytes"
	"encoding/json"
	"strings"
)

// RewriteJSONModelField rewrites every string-valued "model" field in a JSON
// document to modelName, preserving nested structures. It is a no-op when raw
// is not JSON or does not contain a model field.
func RewriteJSONModelField(raw []byte, modelName string) []byte {
	if modelName == "" || len(raw) < 2 {
		return raw
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' && trimmed[0] != '[' {
		return raw
	}
	if !bytes.Contains(trimmed, []byte(`"model"`)) {
		return raw
	}
	var value any
	decoder := json.NewDecoder(bytes.NewReader(trimmed))
	decoder.UseNumber()
	if err := decoder.Decode(&value); err != nil {
		return raw
	}
	if !rewriteModelValue(value, modelName) {
		return raw
	}
	updated, err := json.Marshal(value)
	if err != nil {
		return raw
	}
	if bytes.HasSuffix(trimmed, []byte("\n")) {
		updated = append(updated, '\n')
	}
	return updated
}

func rewriteModelValue(value any, modelName string) bool {
	changed := false
	switch node := value.(type) {
	case map[string]any:
		for key, child := range node {
			if key == "model" {
				if _, ok := child.(string); ok {
					if s, _ := child.(string); s != modelName {
						node[key] = modelName
					}
					changed = true
					continue
				}
			}
			if rewriteModelValue(child, modelName) {
				changed = true
			}
		}
	case []any:
		for _, child := range node {
			if rewriteModelValue(child, modelName) {
				changed = true
			}
		}
	case string:
		// Nothing to do for plain strings.
	}
	return changed
}

// RewriteResponseModelSSE rewrites the JSON payload of a single SSE data line
// ("data: {...}") when present.
func RewriteResponseModelSSE(data string, modelName string) string {
	trimmed := strings.TrimSpace(data)
	if trimmed == "" || trimmed == "[DONE]" || modelName == "" {
		return data
	}
	if !strings.HasPrefix(trimmed, "{") && !strings.HasPrefix(trimmed, "[") {
		return data
	}
	updated := RewriteJSONModelField([]byte(trimmed), modelName)
	if bytes.Equal(updated, []byte(trimmed)) {
		return data
	}
	return string(updated)
}
