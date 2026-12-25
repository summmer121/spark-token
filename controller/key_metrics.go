package controller

import (
	"net/http"
	"strconv"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"

	"github.com/gin-gonic/gin"
)

// keyMetricWindow reads the window query shared by the key dashboard views.
// It defaults to the last 24 hours and rejects a range longer than the
// configured log retention.
func keyMetricWindow(c *gin.Context) (int64, int64, bool) {
	startTs := int64(pickInt(c.Query("start_timestamp"), 0))
	endTs := int64(pickInt(c.Query("end_timestamp"), 0))
	if startTs == 0 && endTs == 0 {
		startTs, endTs = model.DefaultKeyMetricWindow()
	}
	if endTs == 0 {
		endTs = common.GetTimestamp()
	}
	if startTs == 0 {
		startTs = endTs - 24*60*60
	}
	if startTs >= endTs {
		common.ApiErrorT(c, "The start time must be before the end time")
		return 0, 0, false
	}
	return startTs, endTs, true
}

// pickInt parses an integer query value, falling back to a default.
func pickInt(raw string, fallback int) int {
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return value
}

// GetKeyMetricsOverview returns the key-dimension dashboard: the window's
// totals and its busiest keys.
func GetKeyMetricsOverview(c *gin.Context) {
	startTs, endTs, ok := keyMetricWindow(c)
	if !ok {
		return
	}
	limit := pickInt(c.Query("limit"), 10)
	overview, err := model.GetKeyDimensionOverview(startTs, endTs, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, overview)
}

// GetKeyMetrics lists per-key aggregates for the window. A key holder only
// sees their own key's row.
func GetKeyMetrics(c *gin.Context) {
	startTs, endTs, ok := keyMetricWindow(c)
	if !ok {
		return
	}
	tokenId := pickInt(c.Query("token_id"), 0)
	if c.GetInt("role") < common.RoleAdminUser {
		tokenId = c.GetInt("token_id")
		if tokenId <= 0 {
			common.ApiErrorT(c, "A key is required to view its metrics")
			return
		}
	}
	limit := pickInt(c.Query("limit"), 100)
	rows, err := model.GetTokenMetrics(startTs, endTs, tokenId, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":    rows,
			"start_ts": startTs,
			"end_ts":   endTs,
		},
	})
}
