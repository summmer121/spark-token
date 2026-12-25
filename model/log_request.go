package model

import (
	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
)

// LogRequest is the summary row of one relay request: what was sent, to whom,
// how big, and how it ended. The bodies themselves live in LogRequestBody, so
// a request list stays cheap to page even when bodies are large.
type LogRequest struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	LogId     int    `json:"log_id" gorm:"index:idx_log_request_log_id;default:0"`
	TokenId   int    `json:"token_id" gorm:"index;default:0"`
	TokenName string `json:"token_name" gorm:"-"`
	// RequestId links the summary to the consume log of the same request.
	RequestId string `json:"request_id" gorm:"type:varchar(64);index:idx_log_request_request_id;default:''"`
	// CreatedAt is the request start, in Unix seconds.
	CreatedAt int64 `json:"created_at" gorm:"bigint;index:idx_log_request_created_at"`
	// Path is the client path that was relayed, e.g. /v1/chat/completions.
	Path string `json:"path" gorm:"type:varchar(128);default:''"`
	// RelayFormat is the client protocol: openai, claude, gemini, responses.
	RelayFormat string `json:"relay_format" gorm:"type:varchar(32);default:''"`
	// ModelName is the model the client asked for before mapping.
	ModelName string `json:"model_name" gorm:"type:varchar(128);index;default:''"`
	// UpstreamModelName is the model the upstream received after mapping.
	UpstreamModelName string `json:"upstream_model_name" gorm:"type:varchar(128);default:''"`
	ChannelId         int    `json:"channel_id" gorm:"index;default:0"`
	ChannelName       string `json:"channel_name" gorm:"type:varchar(128);default:''"`
	// ModelRouteId is the matched model route ID, 0 for direct channel calls.
	ModelRouteId int  `json:"model_route_id" gorm:"index;default:0"`
	IsStream     bool `json:"is_stream"`
	// RequestBytes and ResponseBytes are the body sizes actually exchanged.
	RequestBytes  int `json:"request_bytes" gorm:"default:0"`
	ResponseBytes int `json:"response_bytes" gorm:"default:0"`
	// StatusCode is the HTTP status returned to the client, 0 while unfinished.
	StatusCode int `json:"status_code" gorm:"default:0"`
	// UseTimeMs is the end-to-end duration in milliseconds.
	UseTimeMs int `json:"use_time_ms" gorm:"default:0"`
	// PromptTokens and CompletionTokens are the settled usage.
	PromptTokens     int `json:"prompt_tokens" gorm:"default:0"`
	CompletionTokens int `json:"completion_tokens" gorm:"default:0"`
	Quota            int `json:"quota" gorm:"default:0"`
	// Error is the client-facing failure message, empty on success.
	Error string `json:"error" gorm:"type:text"`
	// BodiesRetained reports whether the bodies are still stored; retention
	// may clear them before the summary row is deleted.
	BodiesRetained bool `json:"bodies_retained" gorm:"default:false"`
}

// TableName keeps the summary table name stable.
func (LogRequest) TableName() string {
	return "log_requests"
}

// LogRequestBody stores the readable input and output of one summary row. It
// keeps the conversation text rather than the wire bodies: enough to see what
// was asked and answered, without the routing JSON or credentials.
type LogRequestBody struct {
	Id        int `json:"id" gorm:"primaryKey"`
	RequestId int `json:"request_id" gorm:"uniqueIndex:idx_log_request_body_request"`
	// Input is the conversation sent to the model, as "role: text" sections.
	Input string `json:"input" gorm:"type:longtext"`
	// Output is the answer text the model returned.
	Output string `json:"output" gorm:"type:longtext"`
	// Truncated marks text that hit the size cap and is stored in part.
	InputTruncated  bool `json:"input_truncated"`
	OutputTruncated bool `json:"output_truncated"`
}

// TableName keeps the body table name stable.
func (LogRequestBody) TableName() string {
	return "log_request_bodies"
}

// RecordLogRequest stores the summary row of one relay request and returns its
// id for the caller to attach a body row to.
func RecordLogRequest(summary *LogRequest) error {
	if summary == nil {
		return nil
	}
	if summary.CreatedAt == 0 {
		summary.CreatedAt = common.GetTimestamp()
	}
	return LOG_DB.Create(summary).Error
}

// RecordLogRequestBody stores the bodies of a summary row, replacing any body
// already stored for it.
func RecordLogRequestBody(body *LogRequestBody) error {
	if body == nil || body.RequestId <= 0 {
		return nil
	}
	var existing LogRequestBody
	err := LOG_DB.Where("request_id = ?", body.RequestId).First(&existing).Error
	if err == nil {
		body.Id = existing.Id
		err = LOG_DB.Save(body).Error
	} else {
		err = LOG_DB.Create(body).Error
	}
	if err != nil {
		return err
	}
	// The summary row advertises whether the readable text survived, so the UI
	// can skip a round trip when nothing was captured.
	LOG_DB.Model(&LogRequest{}).Where("id = ?", body.RequestId).Update("bodies_retained", true)
	return nil
}

// detailDB is the database that holds the captured bodies: the log database
// when one is configured, the main database otherwise.
func detailDB() *gorm.DB {
	if LOG_DB != nil {
		return LOG_DB
	}
	return DB
}

// RequestDetailStats describes what the captured-bodies table holds right now.
type RequestDetailStats struct {
	Rows     int64 `json:"rows"`
	Bytes    int64 `json:"bytes"`
	OldestAt int64 `json:"oldest_at"`
	NewestAt int64 `json:"newest_at"`
	Cut      int64 `json:"truncated"`
}

// GetRequestDetailStats reports the row count, stored size and time span of the
// captured request bodies.
func GetRequestDetailStats() (*RequestDetailStats, error) {
	stats := &RequestDetailStats{}
	// SQLite's LENGTH() counts characters; MySQL and PostgreSQL count bytes.
	sizeExpr := "LENGTH(input) + LENGTH(output)"
	if common.MainDatabaseType() == common.DatabaseTypeSQLite {
		sizeExpr = "LENGTH(CAST(input AS BLOB)) + LENGTH(CAST(output AS BLOB))"
	}
	row := detailDB().Model(&LogRequestBody{}).
		Select("COUNT(*) AS rows, COALESCE(SUM(" + sizeExpr + "), 0) AS bytes, " +
			"COALESCE(SUM(CASE WHEN input_truncated OR output_truncated THEN 1 ELSE 0 END), 0) AS cut").
		Row()
	if err := row.Scan(&stats.Rows, &stats.Bytes, &stats.Cut); err != nil {
		return nil, err
	}
	span := struct {
		Oldest int64
		Newest int64
	}{}
	err := detailDB().Table("log_request_bodies AS b").
		Joins("LEFT JOIN log_requests AS r ON r.id = b.request_id").
		Select("COALESCE(MIN(r.created_at), 0) AS oldest, COALESCE(MAX(r.created_at), 0) AS newest").
		Scan(&span).Error
	if err != nil {
		return nil, err
	}
	stats.OldestAt = span.Oldest
	stats.NewestAt = span.Newest
	return stats, nil
}

// DeleteRequestDetailsBefore drops bodies whose request started before the
// given Unix second.
func DeleteRequestDetailsBefore(before int64) (int64, error) {
	sub := detailDB().Model(&LogRequest{}).Select("id").Where("created_at < ?", before)
	result := detailDB().Where("request_id IN (?)", sub).Delete(&LogRequestBody{})
	return result.RowsAffected, result.Error
}

// PurgeRequestDetails removes every captured body, keeping the summaries.
func PurgeRequestDetails() (int64, error) {
	result := detailDB().Where("id > 0").Delete(&LogRequestBody{})
	return result.RowsAffected, result.Error
}

// TrimRequestDetailsToBytes drops the oldest bodies until the table fits in the
// given byte budget. It reports how many rows went away.
func TrimRequestDetailsToBytes(limitBytes int64) (int64, error) {
	if limitBytes <= 0 {
		return 0, nil
	}
	db := detailDB()
	sizeExpr := "LENGTH(input) + LENGTH(output)"
	if common.MainDatabaseType() == common.DatabaseTypeSQLite {
		sizeExpr = "LENGTH(CAST(input AS BLOB)) + LENGTH(CAST(output AS BLOB))"
	}
	// One scan to learn the current size, then subtract what each batch frees.
	// Re-scanning every round would read every blob again.
	stats, err := GetRequestDetailStats()
	if err != nil {
		return 0, err
	}
	remaining := stats.Bytes
	deleted := int64(0)
	for round := 0; round < 200 && remaining > limitBytes; round++ {
		// Only the id and the size leave the database: loading whole rows here
		// would pull hundreds of megabytes of text into memory.
		var batch []struct {
			Id   int
			Size int64
		}
		err = db.Model(&LogRequestBody{}).
			Select("id, COALESCE(" + sizeExpr + ", 0) AS size").
			Order("id ASC").
			Limit(200).
			Scan(&batch).Error
		if err != nil {
			return deleted, err
		}
		if len(batch) == 0 {
			break
		}
		overflow := remaining - limitBytes
		ids := make([]int, 0, len(batch))
		freed := int64(0)
		for _, row := range batch {
			ids = append(ids, row.Id)
			freed += row.Size
			if freed >= overflow {
				break
			}
		}
		result := db.Where("id IN ?", ids).Delete(&LogRequestBody{})
		if result.Error != nil {
			return deleted, result.Error
		}
		deleted += result.RowsAffected
		remaining -= freed
	}
	return deleted, nil
}
