package controller

import (
	"github.com/summmer121/spark-token/common"

	"github.com/gin-gonic/gin"
)

// GetTaskPluginOptions is a compatibility endpoint for the web client. This
// gateway ships without the task-plugin subsystem, so the list is always empty.
func GetTaskPluginOptions(c *gin.Context) {
	common.ApiSuccess(c, []any{})
}
