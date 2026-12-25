package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"

	"github.com/gin-gonic/gin"
)

// keyMetricsStreamInterval is how often the stream recomputes its snapshot.
const keyMetricsStreamInterval = 5 * time.Second

// keyMetricsStreamPayload is one event of the key monitoring stream.
type keyMetricsStreamPayload struct {
	GeneratedAt int64                       `json:"generated_at"`
	Overview    *model.KeyDimensionOverview `json:"overview"`
	Keys        []model.TokenMetric         `json:"keys"`
}

// StreamKeyMetrics pushes the key-dimension dashboard to the browser over SSE.
// An administrator sees every key; a key holder sees only their own. Each event
// is one complete snapshot, so a client that misses an event still renders.
func StreamKeyMetrics(c *gin.Context) {
	if _, ok := c.Writer.(http.Flusher); !ok {
		common.ApiErrorT(c, "Streaming is not supported by this connection")
		return
	}
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")

	adminView := c.GetInt("role") >= common.RoleAdminUser
	tokenId := 0
	if !adminView {
		tokenId = c.GetInt("token_id")
		if tokenId <= 0 {
			common.ApiErrorT(c, "A key is required to stream its metrics")
			return
		}
	}

	flush := func() bool {
		startTs, endTs := model.DefaultKeyMetricWindow()
		payload := keyMetricsStreamPayload{GeneratedAt: time.Now().Unix()}
		var err error
		if adminView {
			payload.Overview, err = model.GetKeyDimensionOverview(startTs, endTs, 10)
		} else {
			payload.Overview, err = model.GetKeyDimensionOverview(startTs, endTs, 10)
			if err == nil && payload.Overview != nil {
				filtered := make([]model.TokenMetric, 0, 1)
				for _, metric := range payload.Overview.TopKeys {
					if metric.TokenId == tokenId {
						filtered = append(filtered, metric)
					}
				}
				payload.Overview.TopKeys = filtered
				payload.Overview.ActiveKeys = int64(len(filtered))
			}
		}
		if err != nil {
			// A read failure ends the stream rather than silently freezing it;
			// the client reconnects and retries.
			_, _ = fmt.Fprintf(c.Writer, "event: error\ndata: %q\n\n", err.Error())
			c.Writer.Flush()
			return false
		}
		if keys, keyErr := model.GetTokenMetrics(startTs, endTs, tokenId, 100); keyErr == nil {
			payload.Keys = keys
		} else {
			payload.Keys = []model.TokenMetric{}
		}
		encoded, marshalErr := json.Marshal(payload)
		if marshalErr != nil {
			return false
		}
		_, _ = fmt.Fprintf(c.Writer, "event: metrics\ndata: %s\n\n", encoded)
		c.Writer.Flush()
		return true
	}

	// Send the first snapshot immediately, so a client renders without waiting.
	if !flush() {
		return
	}
	ticker := time.NewTicker(keyMetricsStreamInterval)
	defer ticker.Stop()
	for {
		select {
		case <-c.Request.Context().Done():
			return
		case <-ticker.C:
			if !flush() {
				return
			}
		}
	}
}
