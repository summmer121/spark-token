package service

import (
	"encoding/json"
	"strings"
	"testing"
)

func benchBody(chars int) []byte {
	para := "用户与助手的多轮对话内容，用来模拟真实的长 prompt。The gateway relays conversations. "
	text := strings.Repeat(para, chars/len(para)+1)[:chars]
	b, _ := json.Marshal(map[string]any{
		"model": "deepseek-v4.1-flash",
		"messages": []map[string]string{
			{"role": "user", "content": text},
		},
	})
	return b
}

func BenchmarkExtract700KB(b *testing.B) {
	body := benchBody(700 << 10)
	b.SetBytes(int64(len(body)))
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		_ = BuildExtractedText(body, nil)
	}
}

func BenchmarkExtract3MB(b *testing.B) {
	body := benchBody(3 << 20)
	b.SetBytes(int64(len(body)))
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		_ = BuildExtractedText(body, nil)
	}
}
