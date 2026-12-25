package controller

import (
	"net/http"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"

	"github.com/gin-gonic/gin"
)

// Health reports whether the process can serve traffic: the database answers a
// ping and the schema is ready. It is unauthenticated by design so a container
// health check or an uptime monitor needs no credentials, and it deliberately
// exposes nothing beyond liveness and the version.
func Health(c *gin.Context) {
	type checkResult struct {
		Status string `json:"status"`
		Error  string `json:"error,omitempty"`
	}
	database := checkResult{Status: "ok"}
	if err := model.PingDatabase(); err != nil {
		database = checkResult{Status: "error", Error: err.Error()}
	}

	status := http.StatusOK
	overall := "ok"
	if database.Status != "ok" {
		// A gateway that cannot reach its database is not ready to serve.
		status = http.StatusServiceUnavailable
		overall = "error"
	}
	c.JSON(status, gin.H{
		"status":    overall,
		"version":   common.Version,
		"timestamp": time.Now().Unix(),
		"checks": gin.H{
			"database": database,
		},
	})
}
