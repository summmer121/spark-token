package model

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
	"github.com/summmer121/spark-token/logger"
	"github.com/summmer121/spark-token/types"

	"github.com/gin-gonic/gin"

	"gorm.io/gorm"
)

func modelRouteIdFromContext(c *gin.Context) int {
	if c == nil {
		return 0
	}
	return c.GetInt("model_route_id")
}

// ApplyModelRouteIdFilter applies the model_route_id query value to a query:
// "all"/"true"/"*" keeps every routed row, numeric comma-separated values match
// those route IDs. It reports whether the value matched any supported form.
func ApplyModelRouteIdFilter(tx *gorm.DB, column string, value string) (*gorm.DB, bool) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return tx, false
	}
	switch strings.ToLower(trimmed) {
	case "all", "true", "*":
		return tx.Where(column + " > 0"), true
	}
	routeIDs := make([]int, 0)
	for _, part := range strings.Split(trimmed, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if routeID, parseErr := strconv.Atoi(part); parseErr == nil && routeID > 0 {
			routeIDs = append(routeIDs, routeID)
		}
	}
	if len(routeIDs) > 0 {
		return tx.Where(column+" IN ?", routeIDs), true
	}
	return tx, false
}

func applyExplicitLogTextFilter(tx *gorm.DB, column string, value string) (*gorm.DB, error) {
	if value == "" {
		return tx, nil
	}
	if strings.Contains(value, "%") {
		condition, pattern, err := buildLogLikeCondition(column, value)
		if err != nil {
			return nil, err
		}
		return tx.Where(condition, pattern), nil
	}
	return tx.Where(column+" = ?", value), nil
}

func applyContainsLogTextFilter(tx *gorm.DB, column string, value string) (*gorm.DB, error) {
	keyword := strings.TrimSpace(value)
	if keyword == "" {
		return tx, nil
	}
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		escaped := strings.NewReplacer(`\\`, `\\\\`, `%`, `\%`, `_`, `\_`).Replace(keyword)
		return tx.Where(column+" LIKE ?", "%"+escaped+"%"), nil
	}
	escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword)
	return tx.Where(column+" LIKE ? ESCAPE '!'", "%"+escaped+"%"), nil
}

// applyKeyNameFilter matches either the frozen token_name snapshot or the
// current name of a live token, so renaming a key keeps its history searchable.
func applyKeyNameFilter(tx *gorm.DB, keyword string) (*gorm.DB, error) {
	keyword = strings.TrimSpace(keyword)
	if keyword == "" {
		return tx, nil
	}
	var condition, logPattern string
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(keyword)
		condition = "logs.token_name LIKE ?"
		logPattern = "%" + escaped + "%"
	} else {
		escaped := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword)
		condition = "logs.token_name LIKE ? ESCAPE '!'"
		logPattern = "%" + escaped + "%"
	}
	escapedToken := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(keyword)
	// 通用日志按用户过滤：先按用户名匹配到用户，再取这些用户名下所有密钥的日志。
	ids := make([]int, 0)
	var userIds []int
	if err := DB.Table("users").Where("username LIKE ? ESCAPE '!'", "%"+escapedToken+"%").Pluck("id", &userIds).Error; err == nil && len(userIds) > 0 {
		var userTokenIds []int
		if err := DB.Table("tokens").Where("deleted_at IS NULL").Where("user_id IN ?", userIds).Pluck("id", &userTokenIds).Error; err == nil {
			ids = append(ids, userTokenIds...)
		}
	}
	var nameTokenIds []int
	if err := DB.Table("tokens").Where("deleted_at IS NULL").Where("name LIKE ? ESCAPE '!'", "%"+escapedToken+"%").Pluck("id", &nameTokenIds).Error; err == nil {
		ids = append(ids, nameTokenIds...)
	}
	if len(ids) > 0 {
		return tx.Where("("+condition+" OR logs.token_id IN ?)", logPattern, ids), nil
	}
	return tx.Where(condition, logPattern), nil
}

func resolveLogTokenNames(logs []*Log) {
	if len(logs) == 0 {
		return
	}
	ids := make([]int, 0, len(logs))
	seen := make(map[int]struct{}, len(logs))
	for _, log := range logs {
		if log == nil || log.TokenId <= 0 {
			continue
		}
		if _, ok := seen[log.TokenId]; ok {
			continue
		}
		seen[log.TokenId] = struct{}{}
		ids = append(ids, log.TokenId)
	}
	if len(ids) == 0 {
		return
	}
	var rows []struct {
		Id   int    `gorm:"column:id"`
		Name string `gorm:"column:name"`
	}
	if err := DB.Table("tokens").Select("id, name").Where("id IN ? AND deleted_at IS NULL", ids).Scan(&rows).Error; err != nil {
		return
	}
	names := make(map[int]string, len(rows))
	for _, row := range rows {
		names[row.Id] = row.Name
	}
	for _, log := range logs {
		if log != nil && log.TokenId > 0 {
			if name, ok := names[log.TokenId]; ok && name != "" {
				log.TokenName = name
			}
		}
	}
}

func liveTokenNameMap() map[int]string {
	names := make(map[int]string)
	var rows []struct {
		Id   int    `gorm:"column:id"`
		Name string `gorm:"column:name"`
	}
	if err := DB.Table("tokens").Select("id, name").Where("deleted_at IS NULL").Scan(&rows).Error; err != nil {
		return names
	}
	for _, row := range rows {
		names[row.Id] = row.Name
	}
	return names
}

func buildLogLikeCondition(column string, value string) (string, string, error) {
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		pattern, err := sanitizeClickHouseLikePattern(value)
		if err != nil {
			return "", "", err
		}
		return column + " LIKE ?", pattern, nil
	}

	pattern, err := sanitizeLikePattern(value)
	if err != nil {
		return "", "", err
	}
	return column + " LIKE ? ESCAPE '!'", pattern, nil
}

func sanitizeClickHouseLikePattern(input string) (string, error) {
	input = strings.ReplaceAll(input, `\`, `\\`)
	input = strings.ReplaceAll(input, `_`, `\_`)

	if err := validateLikePattern(input); err != nil {
		return "", err
	}
	return input, nil
}

type Log struct {
	Id               int    `json:"id" gorm:"index:idx_created_at_id,priority:2"`
	CreatedAt        int64  `json:"created_at" gorm:"bigint;index:idx_created_at_id,priority:1;index:idx_created_at_type"`
	Type             int    `json:"type" gorm:"index:idx_created_at_type"`
	Content          string `json:"content"`
	TokenName        string `json:"token_name" gorm:"index;default:''"`
	ModelName        string `json:"model_name" gorm:"index;default:''"`
	Quota            int    `json:"quota" gorm:"default:0"`
	PromptTokens     int    `json:"prompt_tokens" gorm:"default:0"`
	CompletionTokens int    `json:"completion_tokens" gorm:"default:0"`
	UseTime          int    `json:"use_time" gorm:"default:0"`
	IsStream         bool   `json:"is_stream"`
	ChannelId        int    `json:"channel" gorm:"index"`
	ChannelName      string `json:"channel_name" gorm:"->"`
	TokenId          int    `json:"token_id" gorm:"default:0;index"`
	// PlaygroundUserId 仅用于模型测试（临时 Key token_id=0）日志归属，避免“平台测试”记录无法计入个人用量。
	PlaygroundUserId  int    `json:"playground_user_id,omitempty" gorm:"default:0;index:idx_logs_playground_user_id"`
	Group             string `json:"group" gorm:"index"`
	Ip                string `json:"ip" gorm:"index;default:''"`
	RequestId         string `json:"request_id,omitempty" gorm:"type:varchar(64);index:idx_logs_request_id;default:''"`
	UpstreamRequestId string `json:"upstream_request_id,omitempty" gorm:"type:varchar(128);index:idx_logs_upstream_request_id;default:''"`
	ModelRouteId      int    `json:"model_route_id,omitempty" gorm:"default:0;index:idx_logs_model_route_id"`
	Other             string `json:"other"`
	// RequestDetailId is the row in log_requests that holds this request's
	// summary and bodies, 0 when capture is off or the row was pruned. It is
	// filled by the log queries, never stored on the log row itself.
	RequestDetailId int `json:"request_detail_id,omitempty" gorm:"-"`
}

// don't use iota, avoid change log type value
const (
	LogTypeUnknown = 0
	LogTypeTopup   = 1
	LogTypeConsume = 2
	LogTypeManage  = 3
	LogTypeSystem  = 4
	LogTypeError   = 5
	LogTypeRefund  = 6
	LogTypeLogin   = 7
)

func ensureLogRequestId(log *Log) {
	if log != nil && log.RequestId == "" {
		log.RequestId = common.NewRequestId()
	}
}

func createLog(log *Log) error {
	ensureLogRequestId(log)
	return LOG_DB.Create(log).Error
}

func clickHouseLogOrder(prefix string) string {
	return prefix + "created_at desc, " + prefix + "request_id desc"
}

func assignDisplayLogIds(logs []*Log, startIdx int) {
	for i := range logs {
		logs[i].Id = startIdx + i + 1
	}
}

func formatUserLogs(logs []*Log, startIdx int) {
	for i := range logs {
		logs[i].ChannelName = ""
		logs[i].Other = formatLogOtherJSON(logs[i].Other, logOtherVisibilityUser)
	}
	assignDisplayLogIds(logs, startIdx)
}

// FormatAdminLogs removes root-only diagnostics while retaining operational
// admin_info. Root callers must not pass their results through this formatter.
func FormatAdminLogs(logs []*Log) {
	for i := range logs {
		logs[i].Other = formatLogOtherJSON(logs[i].Other, logOtherVisibilityAdmin)
	}
}

// FormatRootLogs normalizes legacy metadata into the current scoped shape
// without removing root-only diagnostics.
func FormatRootLogs(logs []*Log) {
	for i := range logs {
		logs[i].Other = formatLogOtherJSON(logs[i].Other, logOtherVisibilityRoot)
	}
}

func GetLogByTokenId(tokenId int) (logs []*Log, err error) {
	order := "id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("")
	}
	err = LOG_DB.Model(&Log{}).Where("token_id = ?", tokenId).Order(order).Limit(common.MaxRecentItems).Find(&logs).Error
	formatUserLogs(logs, 0)
	return logs, err
}

func RecordLog(userId int, logType int, content *common.Message) {
	if logType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	other := NewLogOther()
	log := &Log{
		CreatedAt: common.GetTimestamp(),
		Type:      logType,
		Content:   other.setContent([]*common.Message{content}),
		Other:     other.JSONString(),
	}
	err := createLog(log)
	if err != nil {
		common.SysLog(common.LogText("failed to record log: %s", err.Error()))
	}
}

// RecordLogWithAdminInfo stores operator metadata under other.admin_info and
// an optional, user-visible operation descriptor under other.op for localization.
func RecordLogWithAdminInfo(userId int, logType int, content string, adminInfo *AuditAdminInfo, operation *AuditOperation, request ...*gin.Context) {
	if logType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	log := &Log{
		CreatedAt: common.GetTimestamp(),
		Type:      logType,
		Content:   content,
	}
	if logType == LogTypeManage {
		username, _ := GetUsernameById(userId, false)
		var c *gin.Context
		if len(request) > 0 {
			c = request[0]
		}
		actorRole := 0
		if c != nil {
			actorRole = c.GetInt("role")
		}
		RecordAuditLog(c, AuditLog{UserId: userId, Username: username, ActorRole: actorRole, Category: AuditCategoryOperation, Content: content, Other: AuditOther{AdminInfo: adminInfo, Op: operation}, Success: true})
		return
	}
	if len(request) > 0 && request[0] != nil {
		log.RequestId = request[0].GetString(common.RequestIdKey)
	}
	if adminInfo != nil || operation != nil {
		data, err := common.Marshal(AuditOther{AdminInfo: adminInfo, Op: operation})
		if err != nil {
			common.SysError(common.LogText("failed to encode log admin info: %s", err.Error()))
			return
		}
		log.Other = string(data)
	}
	if err := createLog(log); err != nil {
		common.SysLog(common.LogText("failed to record log: %s", err.Error()))
	}
}

// RecordLoginLog writes new login events to the independent audit table.
// username 由调用方传入（登录流程已持有用户对象），避免额外的数据库查询。
// content 为英文兜底文本（用于导出）；action+params 供前端本地化渲染。
// other 包含 login_method、user_agent 等结构化信息。
func RecordLoginLog(userId, actorRole int, username string, content string, ip string, action string, params map[string]any, other AuditOther, request ...*gin.Context) {
	other.Op = &AuditOperation{Action: action, Params: params}
	var c *gin.Context
	if len(request) > 0 {
		c = request[0]
	}
	RecordAuditLog(c, AuditLog{UserId: userId, Username: username, ActorRole: actorRole, Category: AuditCategoryLogin, Action: action, Content: content, Ip: ip, Other: other, Success: true})
}

// RecordOperationAuditLog writes new operation/security events to the audit table.
// logUserId 为日志归属者，管理审计日志应归属实际操作者；目标资源/用户放入
// action params。username 内部按 logUserId 查询。content 为英文兜底文本（供导出使用）。
// action+params 写入 Other.op，供前端本地化渲染（普通用户可见，不含敏感信息）。
// adminInfo 存放操作者身份（写入 Other.admin_info，普通用户查询时剥离）；
// auditInfo 存放路由/方法/结果等中间件兜底信息（写入 Other.audit_info，普通用户查询时剥离）。
func RecordOperationAuditLog(logUserId, actorRole int, content string, ip string, action string, params map[string]any, adminInfo *AuditAdminInfo, auditInfo *AuditRequestInfo, request ...*gin.Context) {
	username, _ := GetUsernameById(logUserId, false)
	other := AuditOther{
		Op:        &AuditOperation{Action: action, Params: params},
		AdminInfo: adminInfo,
		AuditInfo: auditInfo,
	}
	var c *gin.Context
	if len(request) > 0 {
		c = request[0]
	}
	category := AuditCategoryOperation
	if adminInfo == nil {
		category = AuditCategorySecurity
	}
	status, success := 200, true
	if auditInfo != nil {
		status = auditInfo.Status
		success = auditInfo.Success
	}
	RecordAuditLog(c, AuditLog{UserId: logUserId, Username: username, ActorRole: actorRole, Category: category, Action: action, Content: content, Ip: ip, Status: status, Success: success, Other: other})
}

func RecordErrorLog(c *gin.Context, userId int, channelId int, modelName string, tokenName string, content string, tokenId int, useTimeSeconds int,
	isStream bool, group string, other *LogOther) {
	logger.LogInfo(c, common.LogText("record error log: userId=%d, channelId=%d, modelName=%s, tokenName=%s, content=%s", userId, channelId, modelName, tokenName, common.LocalLogPreview(content)))
	requestId := c.GetString(common.RequestIdKey)
	upstreamRequestId := c.GetString(common.UpstreamRequestIdKey)
	otherStr := other.JSONString()
	// 记录 IP 由管理员统一控制，默认全开；不再读取用户级开关
	needRecordIp := true
	log := &Log{
		CreatedAt:        common.GetTimestamp(),
		Type:             LogTypeError,
		Content:          content,
		PromptTokens:     0,
		CompletionTokens: 0,
		TokenName:        tokenName,
		ModelName:        modelName,
		Quota:            0,
		ChannelId:        channelId,
		TokenId:          tokenId,
		UseTime:          useTimeSeconds,
		IsStream:         isStream,
		Group:            group,
		Ip: func() string {
			if needRecordIp {
				return c.ClientIP()
			}
			return ""
		}(),
		RequestId:         requestId,
		UpstreamRequestId: upstreamRequestId,
		ModelRouteId:      modelRouteIdFromContext(c),
		Other:             otherStr,
	}
	err := createLog(log)
	if err != nil {
		logger.LogError(c, common.LogText("failed to record log: %s", err.Error()))
	}
}

type RecordConsumeLogParams struct {
	ChannelId        int               `json:"channel_id"`
	PromptTokens     int               `json:"prompt_tokens"`
	CompletionTokens int               `json:"completion_tokens"`
	ModelName        string            `json:"model_name"`
	TokenName        string            `json:"token_name"`
	Quota            int               `json:"quota"`
	Content          []*common.Message `json:"content"`
	TokenId          int               `json:"token_id"`
	UseTimeSeconds   int               `json:"use_time_seconds"`
	IsStream         bool              `json:"is_stream"`
	Group            string            `json:"group"`
	Other            *LogOther         `json:"other"`
}

func RecordConsumeLog(c *gin.Context, userId int, params RecordConsumeLogParams) {
	// Request plugin report hooks read what the request settled, whether or
	// not consume logs are kept.
	common.SetContextKey(c, constant.ContextKeyConsumeLog, &params)
	if userId > 0 && (params.PromptTokens > 0 || params.CompletionTokens > 0) {
		AddDepartmentTokenUsage(userId, int64(params.PromptTokens+params.CompletionTokens))
	}

	// 各计费模式独立于日志开关：即使不保存消费日志也要计量/扣费。
	isPlayground := c != nil && c.GetBool("is_playground")
	if (params.TokenId > 0 || isPlayground) && (params.Quota > 0 || params.PromptTokens > 0 || params.CompletionTokens > 0) {
		cacheTokens := 0
		if params.Other != nil {
			cacheTokens = int(numericFromOther(params.Other.public["cache_tokens"]))
		}
		billingMode := ""
		subscriptionId := 0
		fixedPrice := false
		if c != nil {
			billingMode = common.GetContextKeyString(c, constant.ContextKeyBillingMode)
			subscriptionId = c.GetInt("plan_subscription_id")
			fixedPrice = common.GetContextKeyBool(c, constant.ContextKeyFixedPriceBilling)
		}
		if c != nil && common.GetContextKeyBool(c, constant.ContextKeyDeptBudgetPaid) {
			// 本次请求由部门预算额度支付：扣减部门池与成员已用，不再消耗个人套餐/叠加包。
			RecordDepartmentBudgetUsage(userId, int64(params.PromptTokens+params.CompletionTokens), params.Quota, fixedPrice)
		} else if c != nil && common.GetContextKeyBool(c, constant.ContextKeyUserPackPaid) {
			// 本次请求由用户级叠加包兜底：消耗记到用户的共享额度池。
			RecordUserPackUsageWithFixedPrice(userId, params.PromptTokens, params.CompletionTokens, cacheTokens, params.Quota, fixedPrice)
		} else if params.TokenId > 0 {
			RecordTokenBillingUsageWithBillingModeAndFixedPrice(params.TokenId, params.ModelName, params.Group, params.PromptTokens, params.CompletionTokens, cacheTokens, params.Quota, billingMode, subscriptionId, fixedPrice)
		} else if isPlayground {
			// 会话测试临时 Key Id=0：按用户计费模式（冻结于准入时）计入 Token 包 / 钱包 / 套餐。
			RecordUserBillingUsageWithFixedPrice(userId, billingMode, params.ModelName, params.Group, params.PromptTokens, params.CompletionTokens, cacheTokens, params.Quota, subscriptionId, fixedPrice)
		}
	}
	if !common.LogConsumeEnabled {
		return
	}
	logger.LogInfo(c, common.LogText("record consume log: userId=%d, params=%s", userId, common.GetJsonString(params)))
	requestId := c.GetString(common.RequestIdKey)
	upstreamRequestId := c.GetString(common.UpstreamRequestIdKey)
	createdAt := common.GetTimestamp()
	other := params.Other
	content := other.setContent(params.Content)
	otherStr := other.JSONString()
	// 记录 IP 由管理员统一控制，默认全开；不再读取用户级开关
	needRecordIp := true
	playgroundUserId := 0
	if isPlayground && params.TokenId == 0 {
		playgroundUserId = userId
	}
	log := &Log{
		CreatedAt:        createdAt,
		Type:             LogTypeConsume,
		Content:          content,
		PromptTokens:     params.PromptTokens,
		CompletionTokens: params.CompletionTokens,
		TokenName:        params.TokenName,
		ModelName:        params.ModelName,
		Quota:            params.Quota,
		ChannelId:        params.ChannelId,
		TokenId:          params.TokenId,
		PlaygroundUserId: playgroundUserId,
		UseTime:          params.UseTimeSeconds,
		IsStream:         params.IsStream,
		Group:            params.Group,
		Ip: func() string {
			if needRecordIp {
				return c.ClientIP()
			}
			return ""
		}(),
		RequestId:         requestId,
		UpstreamRequestId: upstreamRequestId,
		ModelRouteId:      modelRouteIdFromContext(c),
		Other:             otherStr,
	}
	err := createLog(log)
	if err != nil {
		logger.LogError(c, common.LogText("failed to record log: %s", err.Error()))
	}
	if common.DataExportEnabled {
		var cacheReadTokens, cacheCreationTokens int64
		if other != nil {
			// The tiered billing path builds these fields from a decoded
			// expression context, so they arrive as float64 instead of int;
			// a bare type assertion silently dropped every cache hit.
			cacheReadTokens = numericFromOther(other.public["cache_tokens"])
			// The settlement path already normalizes the cache creation total.
			// Do not add the 5m/1h breakdown again or infer tokens from prices.
			cacheCreationTokens = numericFromOther(other.public["cache_write_tokens"])
		}
		LogQuotaData(QuotaDataLogParams{
			ModelName:           params.ModelName,
			Quota:               params.Quota,
			CreatedAt:           createdAt,
			TokenUsed:           params.PromptTokens + params.CompletionTokens,
			CacheReadTokens:     cacheReadTokens,
			CacheCreationTokens: cacheCreationTokens,
			UseGroup:            params.Group,
			TokenID:             params.TokenId,
			ChannelID:           params.ChannelId,
			ModelRouteId:        modelRouteIdFromContext(c),
			NodeName:            common.NodeName,
		})
	}
}

type RecordTaskBillingLogParams struct {
	LogType      int
	Content      []*common.Message
	ChannelId    int
	ModelName    string
	Quota        int
	TokenId      int
	Group        string
	Other        *LogOther
	ModelRouteId int
	NodeName     string // 任务发起节点；为空时回退当前节点
}

func RecordTaskBillingLog(params RecordTaskBillingLogParams) {
	if params.LogType == LogTypeConsume && !common.LogConsumeEnabled {
		return
	}
	tokenName := ""
	if params.TokenId > 0 {
		if token, err := GetTokenById(params.TokenId); err == nil {
			tokenName = token.Name
		}
	}
	createdAt := common.GetTimestamp()
	other := params.Other
	log := &Log{
		CreatedAt:    createdAt,
		Type:         params.LogType,
		Content:      other.setContent(params.Content),
		TokenName:    tokenName,
		ModelName:    params.ModelName,
		Quota:        params.Quota,
		ChannelId:    params.ChannelId,
		TokenId:      params.TokenId,
		Group:        params.Group,
		ModelRouteId: params.ModelRouteId,
		Other:        other.JSONString(),
	}
	err := createLog(log)
	if err != nil {
		common.SysLog(common.LogText("failed to record task billing log: %s", err.Error()))
	}
	if params.LogType == LogTypeConsume && common.DataExportEnabled {
		nodeName := params.NodeName
		if nodeName == "" {
			nodeName = common.NodeName
		}
		LogQuotaData(QuotaDataLogParams{
			ModelName:    params.ModelName,
			Quota:        params.Quota,
			CreatedAt:    createdAt,
			UseGroup:     params.Group,
			TokenID:      params.TokenId,
			ChannelID:    params.ChannelId,
			ModelRouteId: params.ModelRouteId,
			NodeName:     nodeName,
		})
	}
}

// LogFilter is the usage-log search shared by the log list and the log export.
// Username and Channel are administrator filters.
type LogFilter struct {
	Type              int
	StartTimestamp    int64
	EndTimestamp      int64
	ModelName         string
	Username          string
	TokenName         string
	Channel           int
	Group             string
	RequestId         string
	UpstreamRequestId string
	ModelRouteId      string
	CallKind          string
	IsStream          string
}

func (f LogFilter) apply(tx *gorm.DB) (*gorm.DB, error) {
	var err error
	if f.Type != LogTypeUnknown {
		tx = tx.Where("logs.type = ?", f.Type)
	}
	if tx, err = applyContainsLogTextFilter(tx, "logs.model_name", f.ModelName); err != nil {
		return nil, err
	}
	// 密钥即用户：用户筛选实际按密钥/令牌名称包含关键字模糊检索。
	if tx, err = applyKeyNameFilter(tx, f.Username); err != nil {
		return nil, err
	}
	if tx, err = applyKeyNameFilter(tx, f.TokenName); err != nil {
		return nil, err
	}
	if f.RequestId != "" {
		tx = tx.Where("logs.request_id = ?", f.RequestId)
	}
	if f.UpstreamRequestId != "" {
		tx = tx.Where("logs.upstream_request_id = ?", f.UpstreamRequestId)
	}
	if f.ModelRouteId != "" {
		if next, handled := ApplyModelRouteIdFilter(tx, "logs.model_route_id", f.ModelRouteId); handled {
			tx = next
		} else if tx, err = applyExplicitLogTextFilter(tx, "logs.model_name", strings.TrimSpace(f.ModelRouteId)); err != nil {
			return nil, err
		}
	}
	if strings.TrimSpace(f.CallKind) != "" {
		if tx, err = applyContainsLogTextFilter(tx, "logs.other", strings.TrimSpace(f.CallKind)); err != nil {
			return nil, err
		}
	}
	switch strings.ToLower(strings.TrimSpace(f.IsStream)) {
	case "true", "1":
		tx = tx.Where("logs.is_stream = ?", true)
	case "false", "0":
		tx = tx.Where("logs.is_stream = ?", false)
	}
	if f.StartTimestamp != 0 {
		tx = tx.Where("logs.created_at >= ?", f.StartTimestamp)
	}
	if f.EndTimestamp != 0 {
		tx = tx.Where("logs.created_at <= ?", f.EndTimestamp)
	}
	if f.Channel != 0 {
		tx = tx.Where("logs.channel_id = ?", f.Channel)
	}
	if f.Group != "" {
		tx = tx.Where("logs."+logGroupCol+" = ?", f.Group)
	}
	return tx, nil
}

func GetAllLogs(filter LogFilter, startIdx int, num int) (logs []*Log, total int64, err error) {
	tx, err := filter.apply(LOG_DB)
	if err != nil {
		return nil, 0, err
	}
	err = tx.Model(&Log{}).Count(&total).Error
	if err != nil {
		return nil, 0, err
	}
	order := "logs.created_at desc, logs.id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	err = tx.Order(order).Limit(num).Offset(startIdx).Find(&logs).Error
	if err != nil {
		return nil, 0, err
	}
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		assignDisplayLogIds(logs, startIdx)
	}
	resolveLogTokenNames(logs)
	attachRequestDetailIds(logs)

	channelIds := types.NewSet[int]()
	for _, log := range logs {
		if log.ChannelId != 0 {
			channelIds.Add(log.ChannelId)
		}
	}

	if channelIds.Len() > 0 {
		var channels []struct {
			Id   int    `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		if common.MemoryCacheEnabled {
			// Cache get channel
			for _, channelId := range channelIds.Items() {
				if cacheChannel, err := CacheGetChannel(channelId); err == nil {
					channels = append(channels, struct {
						Id   int    `gorm:"column:id"`
						Name string `gorm:"column:name"`
					}{
						Id:   channelId,
						Name: cacheChannel.Name,
					})
				}
			}
		} else {
			// Bulk query channels from DB
			if err = DB.Table("channels").Select("id, name").Where("id IN ?", channelIds.Items()).Find(&channels).Error; err != nil {
				return logs, total, err
			}
		}
		channelMap := make(map[int]string, len(channels))
		for _, channel := range channels {
			channelMap[channel.Id] = channel.Name
		}
		for i := range logs {
			logs[i].ChannelName = channelMap[logs[i].ChannelId]
		}
	}

	return logs, total, err
}

const logSearchCountLimit = 10000

func GetUserLogs(userId int, filter LogFilter, startIdx int, num int) (logs []*Log, total int64, err error) {
	tx, err := filter.apply(LOG_DB)
	if err != nil {
		return nil, 0, err
	}
	tx = scopeLogsToUser(tx, userId)
	err = tx.Model(&Log{}).Limit(logSearchCountLimit).Count(&total).Error
	if err != nil {
		common.SysError(common.LogText("failed to count user logs: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to query logs")
	}
	order := "logs.id desc"
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	err = tx.Order(order).Limit(num).Offset(startIdx).Find(&logs).Error
	if err != nil {
		common.SysError(common.LogText("failed to search user logs: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to query logs")
	}

	resolveLogTokenNames(logs)
	formatUserLogs(logs, startIdx)
	attachRequestDetailIds(logs)
	return logs, total, err
}

// StreamAllLogs calls fn with each log matching filter, newest first, as an
// administrator with role sees it. Rows are read one at a time, so an export
// never holds the whole result in memory.
func StreamAllLogs(ctx context.Context, filter LogFilter, role int, fn func(*Log) error) error {
	tx, err := filter.apply(LOG_DB.WithContext(ctx))
	if err != nil {
		return err
	}
	visibility := logOtherVisibilityAdmin
	if role >= common.RoleRootUser {
		visibility = logOtherVisibilityRoot
	}
	channelNames := make(map[int]string)
	tokenNames := liveTokenNameMap()
	return streamLogs(tx, "logs.created_at desc, logs.id desc", func(log *Log) error {
		if name, ok := tokenNames[log.TokenId]; ok && name != "" {
			log.TokenName = name
		}
		if log.ChannelId != 0 {
			name, ok := channelNames[log.ChannelId]
			if !ok {
				if channel, err := CacheGetChannel(log.ChannelId); err == nil {
					name = channel.Name
				}
				channelNames[log.ChannelId] = name
			}
			log.ChannelName = name
		}
		log.Other = formatLogOtherJSON(log.Other, visibility)
		return fn(log)
	})
}

// StreamUserLogs is StreamAllLogs for one user's own logs, shaped like the
// user log list.
func StreamUserLogs(ctx context.Context, userId int, filter LogFilter, fn func(*Log) error) error {
	tx, err := filter.apply(LOG_DB.WithContext(ctx))
	if err != nil {
		return err
	}
	tx = scopeLogsToUser(tx, userId)
	count := 0
	tokenNames := liveTokenNameMap()
	return streamLogs(tx, "logs.id desc", func(log *Log) error {
		count++
		if name, ok := tokenNames[log.TokenId]; ok && name != "" {
			log.TokenName = name
		}
		log.Id = count
		log.ChannelName = ""
		log.Other = formatLogOtherJSON(log.Other, logOtherVisibilityUser)
		return fn(log)
	})
}

func streamLogs(tx *gorm.DB, order string, fn func(*Log) error) error {
	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		order = clickHouseLogOrder("logs.")
	}
	rows, err := tx.Model(&Log{}).Order(order).Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var log Log
		if err := LOG_DB.ScanRows(rows, &log); err != nil {
			return err
		}
		if err := fn(&log); err != nil {
			return err
		}
	}
	return rows.Err()
}

type Stat struct {
	Quota int `json:"quota"`
	Rpm   int `json:"rpm"`
	Tpm   int `json:"tpm"`
}

func SumUsedQuota(userId int, logType int, startTimestamp int64, endTimestamp int64, modelName string, username string, tokenName string, channel int, group string, modelRouteId string, callKind string, isStream string) (stat Stat, err error) {
	tx := LOG_DB.Table("logs").Select("COALESCE(sum(quota), 0) quota")

	// 为rpm和tpm创建单独的查询
	rpmTpmQuery := LOG_DB.Table("logs").Select("count(*) rpm, COALESCE(sum(prompt_tokens), 0) + COALESCE(sum(completion_tokens), 0) tpm")
	// 普通用户的统计必须限制在自己的密钥/模型测试，否则会泄露全局用量/RPM/TPM。
	if userId > 0 {
		tx = scopeLogsToUser(tx, userId)
		rpmTpmQuery = scopeLogsToUser(rpmTpmQuery, userId)
	} else {
		tx = tx.Where("token_id > 0")
		rpmTpmQuery = rpmTpmQuery.Where("token_id > 0")
	}

	// 密钥即用户：用户名筛选同时匹配历史快照名与当前密钥名。
	if tx, err = applyKeyNameFilter(tx, username); err != nil {
		return stat, err
	}
	if rpmTpmQuery, err = applyKeyNameFilter(rpmTpmQuery, username); err != nil {
		return stat, err
	}
	if strings.TrimSpace(callKind) != "" {
		if tx, err = applyContainsLogTextFilter(tx, "other", strings.TrimSpace(callKind)); err != nil {
			return stat, err
		}
		if rpmTpmQuery, err = applyContainsLogTextFilter(rpmTpmQuery, "other", strings.TrimSpace(callKind)); err != nil {
			return stat, err
		}
	}
	switch strings.ToLower(strings.TrimSpace(isStream)) {
	case "true", "1":
		tx = tx.Where("is_stream = ?", true)
		rpmTpmQuery = rpmTpmQuery.Where("is_stream = ?", true)
	case "false", "0":
		tx = tx.Where("is_stream = ?", false)
		rpmTpmQuery = rpmTpmQuery.Where("is_stream = ?", false)
	}
	if tx, err = applyKeyNameFilter(tx, tokenName); err != nil {
		return stat, err
	}
	if rpmTpmQuery, err = applyKeyNameFilter(rpmTpmQuery, tokenName); err != nil {
		return stat, err
	}
	if startTimestamp != 0 {
		tx = tx.Where("created_at >= ?", startTimestamp)
	}
	if endTimestamp != 0 {
		tx = tx.Where("created_at <= ?", endTimestamp)
	}
	if tx, err = applyContainsLogTextFilter(tx, "model_name", modelName); err != nil {
		return stat, err
	}
	if rpmTpmQuery, err = applyContainsLogTextFilter(rpmTpmQuery, "model_name", modelName); err != nil {
		return stat, err
	}
	if channel != 0 {
		tx = tx.Where("channel_id = ?", channel)
		rpmTpmQuery = rpmTpmQuery.Where("channel_id = ?", channel)
	}
	if group != "" {
		tx = tx.Where(logGroupCol+" = ?", group)
		rpmTpmQuery = rpmTpmQuery.Where(logGroupCol+" = ?", group)
	}
	if next, handled := ApplyModelRouteIdFilter(tx, "model_route_id", modelRouteId); handled {
		tx = next
	}
	if next, handled := ApplyModelRouteIdFilter(rpmTpmQuery, "model_route_id", modelRouteId); handled {
		rpmTpmQuery = next
	}

	if logType != LogTypeUnknown {
		tx = tx.Where("type = ?", logType)
		rpmTpmQuery = rpmTpmQuery.Where("type = ?", logType)
	}

	// 只统计最近60秒的rpm和tpm
	rpmTpmQuery = rpmTpmQuery.Where("created_at >= ?", time.Now().Add(-60*time.Second).Unix())

	// 执行查询
	if err := tx.Scan(&stat).Error; err != nil {
		common.SysError(common.LogText("failed to query log stat: %s", err.Error()))
		return stat, common.NewMessage("Failed to query statistics")
	}
	var rateStat struct {
		Rpm int
		Tpm int
	}
	if err := rpmTpmQuery.Scan(&rateStat).Error; err != nil {
		common.SysError(common.LogText("failed to query rpm/tpm stat: %s", err.Error()))
		return stat, common.NewMessage("Failed to query statistics")
	}
	stat.Rpm = rateStat.Rpm
	stat.Tpm = rateStat.Tpm

	return stat, nil
}

// attachRequestDetailIds fills each log's RequestDetailId from the request
// summary captured for the same request id. One query per page keeps the log
// list cheap; a log whose detail was pruned or never captured keeps 0.
func attachRequestDetailIds(logs []*Log) {
	if len(logs) == 0 || LOG_DB == nil {
		return
	}
	ids := make([]string, 0, len(logs))
	for _, log := range logs {
		if log.RequestId != "" {
			ids = append(ids, log.RequestId)
		}
	}
	if len(ids) == 0 {
		return
	}
	var rows []struct {
		Id        int    `gorm:"column:id"`
		RequestId string `gorm:"column:request_id"`
	}
	if err := LOG_DB.Model(&LogRequest{}).
		Select("id, request_id").
		Where("request_id IN ?", ids).
		Scan(&rows).Error; err != nil {
		return
	}
	byRequestId := make(map[string]int, len(rows))
	for _, row := range rows {
		byRequestId[row.RequestId] = row.Id
	}
	for _, log := range logs {
		if id, ok := byRequestId[log.RequestId]; ok {
			log.RequestDetailId = id
		}
	}
}

func CountOldLog(ctx context.Context, targetTimestamp int64) (int64, error) {
	var total int64
	if err := LOG_DB.WithContext(ctx).Model(&Log{}).Where("created_at < ?", targetTimestamp).Count(&total).Error; err != nil {
		return 0, err
	}
	return total, nil
}

func DeleteOldLogBatch(ctx context.Context, targetTimestamp int64, limit int) (int64, error) {
	if limit <= 0 {
		limit = 100
	}
	if nil != ctx.Err() {
		return 0, ctx.Err()
	}

	if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		// ClickHouse DELETE is a heavy mutation that rewrites data parts, so
		// per-batch mutations would be pathologically slow. Remove all matching
		// rows in a single synchronous mutation regardless of limit; the reported
		// count lets the caller's progress loop complete in one pass.
		total, err := CountOldLog(ctx, targetTimestamp)
		if err != nil {
			return 0, err
		}
		if total == 0 {
			return 0, nil
		}
		if err := LOG_DB.WithContext(ctx).Exec(
			"ALTER TABLE logs DELETE WHERE created_at < ? SETTINGS mutations_sync = 1",
			targetTimestamp,
		).Error; err != nil {
			return 0, err
		}
		return total, nil
	}

	result := LOG_DB.WithContext(ctx).Where("created_at < ?", targetTimestamp).Limit(limit).Delete(&Log{})
	if nil != result.Error {
		return 0, result.Error
	}
	// Request summaries and their bodies share the log retention window: a
	// summary outliving its consume log would be an orphan nobody can join.
	if result.RowsAffected > 0 {
		DeleteOldLogRequestBatch(ctx, targetTimestamp, max(limit, int(result.RowsAffected)))
	}
	return result.RowsAffected, nil
}

// DeleteOldLogRequestBatch removes request summaries and their bodies older
// than targetTimestamp, bounding the summaries removed per call. Bodies go
// with their summary so a deleted summary never leaves a body behind.
func DeleteOldLogRequestBatch(ctx context.Context, targetTimestamp int64, limit int) (int64, error) {
	if limit <= 0 {
		limit = 100
	}
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	var ids []int
	if err := LOG_DB.WithContext(ctx).Model(&LogRequest{}).
		Where("created_at < ?", targetTimestamp).
		Order("id").Limit(limit).Pluck("id", &ids).Error; err != nil {
		return 0, err
	}
	if len(ids) == 0 {
		return 0, nil
	}
	if err := LOG_DB.WithContext(ctx).Where("request_id IN ?", ids).Delete(&LogRequestBody{}).Error; err != nil {
		return 0, err
	}
	result := LOG_DB.WithContext(ctx).Where("id IN ?", ids).Delete(&LogRequest{})
	if result.Error != nil {
		return 0, result.Error
	}
	return result.RowsAffected, nil
}

// numericFromOther reads a number that may have survived a JSON round trip.
func numericFromOther(value any) int64 {
	switch typed := value.(type) {
	case int:
		return int64(typed)
	case int32:
		return int64(typed)
	case int64:
		return typed
	case float32:
		return int64(typed)
	case float64:
		return int64(typed)
	case json.Number:
		if parsed, err := typed.Int64(); err == nil {
			return parsed
		}
	}
	return 0
}

// UserTokenIDs 返回用户名下所有未删除密钥的 ID。
func UserTokenIDs(userId int) []int {
	if userId <= 0 {
		return nil
	}
	var ids []int
	if err := DB.Model(&Token{}).Where("user_id = ?", userId).Pluck("id", &ids).Error; err != nil {
		return nil
	}
	return ids
}

// userLogScopeWhere 返回用户日志归属条件：名下密钥的日志，或该用户发起的模型测试日志。
func userLogScopeWhere(userId int) (string, []any) {
	ids := UserTokenIDs(userId)
	if len(ids) == 0 {
		return "logs.token_id = 0 AND logs.playground_user_id = ?", []any{userId}
	}
	return "(logs.token_id IN ? OR (logs.token_id = 0 AND logs.playground_user_id = ?))", []any{ids, userId}
}

// scopeLogsToUser 把日志查询限定在该用户名下的密钥或该用户发起的模型测试。
func scopeLogsToUser(tx *gorm.DB, userId int) *gorm.DB {
	cond, args := userLogScopeWhere(userId)
	return tx.Where(cond, args...)
}

// HideUserLogContent 普通用户日志不允许看到输入输出内容与请求详情入口。
func HideUserLogContent(logs []*Log) {
	for _, log := range logs {
		if log == nil {
			continue
		}
		log.Content = ""
		log.RequestDetailId = 0
	}
}
