package service

import (
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/operation_setting"
)

// requestDetailRetentionInterval is how often the retention policy is applied.
// Hourly is frequent enough for a 30-day window and stays cheap: the size check
// only scans when a cap is configured.
const requestDetailRetentionInterval = time.Hour

// StartRequestDetailRetention applies the configured retention policy at startup
// and then once an hour. The policy lives in 设置 → 日志维护: days and a total
// size cap, either of which may be 0 (unlimited).
func StartRequestDetailRetention() {
	go func() {
		enforceRequestDetailRetention()
		ticker := time.NewTicker(requestDetailRetentionInterval)
		defer ticker.Stop()
		for range ticker.C {
			enforceRequestDetailRetention()
		}
	}()
}

// RunRequestDetailRetention applies the policy once, for tests and admin actions.
func RunRequestDetailRetention() (deleted int64) {
	setting := operation_setting.GetLogSetting()
	if setting.DetailRetentionDays > 0 {
		before := time.Now().AddDate(0, 0, -setting.DetailRetentionDays).Unix()
		if rows, err := model.DeleteRequestDetailsBefore(before); err != nil {
			common.SysLog(common.LogText("request detail retention (days) failed: %v", err))
		} else {
			deleted += rows
		}
	}
	if setting.DetailMaxStorageMB > 0 {
		limit := int64(setting.DetailMaxStorageMB) << 20
		if rows, err := model.TrimRequestDetailsToBytes(limit); err != nil {
			common.SysLog(common.LogText("request detail retention (size) failed: %v", err))
		} else {
			deleted += rows
		}
	}
	if deleted > 0 {
		common.SysLog(common.LogText("request detail retention removed %d bodies", deleted))
	}
	return deleted
}

// enforceRequestDetailRetention is the goroutine-facing wrapper.
func enforceRequestDetailRetention() {
	RunRequestDetailRetention()
}
