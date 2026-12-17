package model

import (
	"fmt"
	"strings"
	"time"
)

// ModelRouteLog records failover/switch trigger events for model routes.
type ModelRouteLog struct {
	Id             int    `json:"id" gorm:"primaryKey;autoIncrement"`
	RequestId      string `json:"request_id" gorm:"size:64;index;default:''"`
	RouteId        int    `json:"route_id" gorm:"index;default:0"`
	RouteName      string `json:"route_name" gorm:"size:255;default:''"`
	TargetId       int    `json:"target_id" gorm:"default:0"`
	Role           string `json:"role" gorm:"size:16;default:''"`
	ChannelId      int    `json:"channel_id" gorm:"default:0"`
	ChannelName    string `json:"channel_name" gorm:"size:128;default:''"`
	UpstreamModel  string `json:"upstream_model" gorm:"size:255;default:''"`
	Event          string `json:"event" gorm:"size:32;default:''"`
	Level          string `json:"level" gorm:"size:16;default:'info'"`
	Message        string `json:"message" gorm:"type:text"`
	FailCount      int    `json:"fail_count" gorm:"default:0"`
	Threshold      int    `json:"threshold" gorm:"default:0"`
	CooldownSecond int    `json:"cooldown_seconds" gorm:"default:0"`
	StatusCode     int    `json:"status_code" gorm:"default:0"`
	ErrorCode      string `json:"error_code" gorm:"size:64;default:''"`
	ErrorMessage   string `json:"error_message" gorm:"type:text"`
	CreatedAt      int64  `json:"created_at" gorm:"index"`
	CreatedAtMs    int64  `json:"created_at_ms" gorm:"index;default:0"`
}

func (ModelRouteLog) TableName() string {
	return "model_route_logs"
}

// RouteTargetEventMeta describes the route target involved in an event.
type RouteTargetEventMeta struct {
	RequestId     string
	RouteId       int
	RouteName     string
	TargetId      int
	Role          string
	ChannelId     int
	ChannelName   string
	UpstreamModel string
}

func routeRoleLabel(role string) string {
	if role == RouteTargetRoleBackup {
		return "备用"
	}
	return "主用"
}

func routeBackendLabel(channelName string, upstreamModel string) string {
	channelName = strings.TrimSpace(channelName)
	upstreamModel = strings.TrimSpace(upstreamModel)
	switch {
	case channelName != "" && upstreamModel != "":
		return channelName + " / " + upstreamModel
	case upstreamModel != "":
		return upstreamModel
	case channelName != "":
		return channelName
	default:
		return "未知后端"
	}
}

func truncateRouteLogText(text string, max int) string {
	text = strings.TrimSpace(strings.ReplaceAll(text, "\n", " "))
	if len(text) <= max {
		return text
	}
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	return string(runes[:max]) + "…"
}

func routeErrorBrief(statusCode int, errorCode string, message string) string {
	parts := make([]string, 0, 3)
	if statusCode > 0 {
		parts = append(parts, "HTTP "+itoa(statusCode))
	}
	if errorCode != "" && errorCode != itoa(statusCode) {
		parts = append(parts, errorCode)
	}
	if msg := truncateRouteLogText(message, 160); msg != "" {
		parts = append(parts, msg)
	}
	if len(parts) == 0 {
		return "调用失败"
	}
	return strings.Join(parts, "：")
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	negative := value < 0
	if negative {
		value = -value
	}
	var buf [20]byte
	i := len(buf)
	for value > 0 {
		i--
		buf[i] = byte('0' + value%10)
		value /= 10
	}
	if negative {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

// RecordModelRouteEvent inserts one trigger log row and prunes old rows per route.
func RecordModelRouteEvent(log *ModelRouteLog) {
	if log == nil || DB == nil || log.RouteId <= 0 || log.Event == "" {
		return
	}
	now := time.Now()
	if log.CreatedAt == 0 {
		log.CreatedAt = now.Unix()
	}
	if log.CreatedAtMs == 0 {
		log.CreatedAtMs = now.UnixMilli()
	}
	if err := DB.Create(log).Error; err != nil {
		return
	}
	const keepPerRoute = 500
	if log.Id > keepPerRoute {
		DB.Where("route_id = ? AND id <= ?", log.RouteId, log.Id-keepPerRoute).Delete(&ModelRouteLog{})
	}
}

// RecordModelRouteSwitch records an in-request failover switch between targets.
func RecordModelRouteSwitch(requestId string, routeId int, routeName string, from RoleTarget, to RoleTarget) {
	if routeId <= 0 {
		return
	}
	fromLabel := routeRoleLabel(from.Role) + " " + routeBackendLabel(from.ChannelName, from.UpstreamModel)
	toLabel := routeRoleLabel(to.Role) + " " + routeBackendLabel(to.ChannelName, to.UpstreamModel)
	RecordModelRouteEvent(&ModelRouteLog{
		RequestId:     requestId,
		RouteId:       routeId,
		RouteName:     routeName,
		TargetId:      to.TargetId,
		Role:          to.Role,
		ChannelId:     to.ChannelId,
		ChannelName:   to.ChannelName,
		UpstreamModel: to.UpstreamModel,
		Event:         "switched",
		Level:         "warn",
		Message:       "请求失败后切换后端：" + fromLabel + " → " + toLabel,
	})
}

type RoleTarget struct {
	TargetId      int
	Role          string
	ChannelId     int
	ChannelName   string
	UpstreamModel string
}

// RecordModelRouteRequestSuccess records a request completed on a fallback target.
func RecordModelRouteRequestSuccess(meta RouteTargetEventMeta, bypassCooldown bool) {
	if meta.RouteId <= 0 {
		return
	}
	event := "request_success"
	message := fmt.Sprintf("请求成功：已切换到%s %s 承接",
		routeRoleLabel(meta.Role),
		routeBackendLabel(meta.ChannelName, meta.UpstreamModel),
	)
	if bypassCooldown {
		event = "cooldown_bypass"
		message = fmt.Sprintf("冷却期请求成功：跳过主用，直接走%s %s",
			routeRoleLabel(meta.Role),
			routeBackendLabel(meta.ChannelName, meta.UpstreamModel),
		)
	}
	RecordModelRouteEvent(&ModelRouteLog{
		RequestId:     meta.RequestId,
		RouteId:       meta.RouteId,
		RouteName:     meta.RouteName,
		TargetId:      meta.TargetId,
		Role:          meta.Role,
		ChannelId:     meta.ChannelId,
		ChannelName:   meta.ChannelName,
		UpstreamModel: meta.UpstreamModel,
		Event:         event,
		Level:         "info",
		StatusCode:    200,
		Message:       message,
	})
}

// ListModelRouteLogs returns newest trigger logs, optionally filtered by route.
func ListModelRouteLogs(routeId int, limit int) ([]*ModelRouteLog, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	query := DB.Model(&ModelRouteLog{}).Order("id desc").Limit(limit)
	if routeId > 0 {
		query = query.Where("route_id = ?", routeId)
	}
	rows := make([]*ModelRouteLog, 0, limit)
	err := query.Find(&rows).Error
	return rows, err
}
