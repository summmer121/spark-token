package controller

import (
	"net/http"
	"time"

	"github.com/summmer121/spark-token/model"

	"github.com/gin-gonic/gin"
)

// Ollama 兼容端点：部分客户端（Cherry Studio / Open WebUI / Ollama 客户端）
// 会用 /api/tags、/api/show、/api/version 探测模型，缺失时界面会报错。

func OllamaCompatVersion(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"version": "0.5.0"})
}

func OllamaCompatTags(c *gin.Context) {
	names := model.GetEnabledModels()
	models := make([]gin.H, 0, len(names))
	now := time.Now().UTC().Format(time.RFC3339)
	for _, name := range names {
		models = append(models, gin.H{
			"name":        name,
			"model":       name,
			"modified_at": now,
			"size":        0,
			"digest":      "",
			"details": gin.H{
				"format":             "gguf",
				"family":             "llama",
				"families":           []string{"llama"},
				"parameter_size":     "unknown",
				"quantization_level": "unknown",
			},
		})
	}
	c.JSON(http.StatusOK, gin.H{"models": models})
}

func OllamaCompatShow(c *gin.Context) {
	var payload struct {
		Model string `json:"model"`
		Name  string `json:"name"`
	}
	_ = c.ShouldBindJSON(&payload)
	name := payload.Model
	if name == "" {
		name = payload.Name
	}
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "model is required"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"modelfile":  "FROM " + name,
		"parameters": "temperature 0.7",
		"template":   "",
		"details": gin.H{
			"format":             "gguf",
			"family":             "llama",
			"families":           []string{"llama"},
			"parameter_size":     "unknown",
			"quantization_level": "unknown",
		},
		"model_info":   gin.H{"general.architecture": "llama"},
		"capabilities": []string{"completion"},
	})
}
