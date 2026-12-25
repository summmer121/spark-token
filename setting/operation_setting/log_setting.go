package operation_setting

import (
	"strconv"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/setting/config"
)

const LogMaxRangeDaysOptionKey = "log_setting.max_range_days"

// LogSetting limits how far regular users can reach into usage logs.
type LogSetting struct {
	// UserExportEnabled lets regular users export their own usage logs.
	// Administrators can always export.
	UserExportEnabled bool `json:"user_export_enabled"`
	// MaxRangeDays is the longest time range a user can search in their logs
	// and dashboard, and the longest range any export can cover.
	MaxRangeDays int `json:"max_range_days"`
	// RequestDetailEnabled shows the "request detail" column in the usage log
	// and serves its bodies. Turning it off stops capture as well as viewing,
	// so no request content is stored while it is off.
	RequestDetailEnabled bool `json:"request_detail_enabled"`
	// DetailRetentionDays drops captured request bodies older than this many
	// days. 0 keeps them forever.
	DetailRetentionDays int `json:"detail_retention_days"`
	// DetailMaxStorageMB caps the total size of the captured bodies; the oldest
	// rows are dropped first. 0 means no cap.
	DetailMaxStorageMB int `json:"detail_max_storage_mb"`
}

var logSetting = LogSetting{
	UserExportEnabled:    true,
	MaxRangeDays:         365,
	RequestDetailEnabled: true,
	DetailRetentionDays:  30,
	DetailMaxStorageMB:   2048,
}

func init() {
	config.GlobalConfig.Register("log_setting", &logSetting)
}

func GetLogSetting() *LogSetting {
	return &logSetting
}

func (s *LogSetting) MaxRangeSeconds() int64 {
	return int64(max(s.MaxRangeDays, 1)) * 24 * 60 * 60
}

func ValidateLogMaxRangeDays(value string) error {
	days, err := strconv.Atoi(value)
	if err != nil || days < 1 {
		return common.NewMessage("The longest log time range must be at least 1 day")
	}
	return nil
}
