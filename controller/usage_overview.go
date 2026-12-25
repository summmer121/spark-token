package controller

import (
	"net/http"
	"time"

	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// GetUsageOverview returns token, cost and request usage grouped by user, key,
// model and channel for one window. It is the data behind the user token
// overview page; the window defaults to the last seven days and may not reach
// further back than the configured log range.
func GetUsageOverview(c *gin.Context) {
	endTs := int64(pickInt(c.Query("end_timestamp"), 0))
	startTs := int64(pickInt(c.Query("start_timestamp"), 0))
	if endTs <= 0 {
		endTs = time.Now().Unix()
	}
	if startTs <= 0 {
		startTs = endTs - 7*24*60*60
	}
	if startTs > endTs {
		startTs, endTs = endTs, startTs
	}
	if maxRange := operation_setting.GetLogSetting().MaxRangeSeconds(); maxRange > 0 && endTs-startTs > maxRange {
		startTs = endTs - maxRange
	}

	ownerId := 0
	if c.Query("self") == "1" {
		ownerId = c.GetInt("id")
	}
	overview, err := model.GetUsageOverview(startTs, endTs, ownerId)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": overview})
}
