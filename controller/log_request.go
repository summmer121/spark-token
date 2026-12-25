package controller

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// logRequestFilter is the query of the request list.
type logRequestFilter struct {
	RequestId    string
	TokenId      int
	ChannelId    int
	ModelName    string
	Path         string
	ModelRouteId string
	OnlyError    bool
	StartTs      int64
	EndTs        int64
}

func (f logRequestFilter) apply(tx *gorm.DB) *gorm.DB {
	if f.RequestId != "" {
		tx = tx.Where("request_id = ?", f.RequestId)
	}
	if f.TokenId > 0 {
		tx = tx.Where("token_id = ?", f.TokenId)
	}
	if f.ChannelId > 0 {
		tx = tx.Where("channel_id = ?", f.ChannelId)
	}
	if next, handled := model.ApplyModelRouteIdFilter(tx, "model_route_id", f.ModelRouteId); handled {
		tx = next
	}
	if f.ModelName != "" {
		tx = tx.Where("model_name LIKE ?", "%"+f.ModelName+"%")
	}
	if f.Path != "" {
		tx = tx.Where("path = ?", f.Path)
	}
	if f.OnlyError {
		tx = tx.Where("error <> ''")
	}
	if f.StartTs > 0 {
		tx = tx.Where("created_at >= ?", f.StartTs)
	}
	if f.EndTs > 0 {
		tx = tx.Where("created_at <= ?", f.EndTs)
	}
	return tx
}

// parseLogRequestFilter reads the list query shared by the admin and key
// views. A non-admin caller's token scope is applied by the handler.
func parseLogRequestFilter(c *gin.Context) logRequestFilter {
	atoi := func(value string) int {
		number, _ := strconv.Atoi(value)
		return number
	}
	filter := logRequestFilter{
		RequestId:    strings.TrimSpace(c.Query("request_id")),
		TokenId:      atoi(c.Query("token_id")),
		ChannelId:    atoi(c.Query("channel_id")),
		ModelName:    strings.TrimSpace(c.Query("model_name")),
		Path:         strings.TrimSpace(c.Query("path")),
		ModelRouteId: strings.TrimSpace(c.Query("model_route_id")),
		OnlyError:    c.Query("only_error") == "true",
	}
	if days := atoi(c.DefaultQuery("days", "0")); days > 0 {
		filter.StartTs = time.Now().AddDate(0, 0, -days).Unix()
	}
	if start := atoi(c.Query("start_timestamp")); start > 0 {
		filter.StartTs = int64(start)
	}
	if end := atoi(c.Query("end_timestamp")); end > 0 {
		filter.EndTs = int64(end)
	}
	return filter
}

// GetLogRequests lists request summaries. An administrator sees every request;
// a key holder only sees the requests of their own keys.
func attachRequestTokenNames(rows []model.LogRequest) {
	if len(rows) == 0 {
		return
	}
	ids := make([]int, 0, len(rows))
	seen := make(map[int]struct{}, len(rows))
	for _, row := range rows {
		if row.TokenId <= 0 {
			continue
		}
		if _, ok := seen[row.TokenId]; ok {
			continue
		}
		seen[row.TokenId] = struct{}{}
		ids = append(ids, row.TokenId)
	}
	if len(ids) == 0 {
		return
	}
	var tokens []struct {
		Id   int    `gorm:"column:id"`
		Name string `gorm:"column:name"`
	}
	if err := model.DB.Unscoped().Table("tokens").Select("id, name").Where("id IN ?", ids).Scan(&tokens).Error; err != nil {
		return
	}
	names := make(map[int]string, len(tokens))
	for _, token := range tokens {
		names[token.Id] = token.Name
	}
	for i := range rows {
		if name, ok := names[rows[i].TokenId]; ok {
			rows[i].TokenName = name
		}
	}
}

func GetLogRequests(c *gin.Context) {
	if c.GetInt("role") < common.RoleAdminUser {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "无权限查看请求内容"})
		return
	}
	if !operation_setting.GetLogSetting().RequestDetailEnabled {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "Request details are disabled in the system settings"})
		return
	}
	filter := parseLogRequestFilter(c)
	adminView := c.GetInt("role") >= common.RoleAdminUser
	if !adminView {
		filter.TokenId = c.GetInt("token_id")
		if filter.TokenId <= 0 {
			common.ApiErrorT(c, "A key is required to view request details")
			return
		}
	}
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	if page < 1 {
		page = 1
	}
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}
	query := filter.apply(model.LOG_DB.Model(&model.LogRequest{}))
	var total int64
	if err := query.Count(&total).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	var rows []model.LogRequest
	if err := query.Order("id DESC").Offset((page - 1) * pageSize).Limit(pageSize).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	attachRequestTokenNames(rows)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":     rows,
			"total":     total,
			"page":      page,
			"page_size": pageSize,
		},
	})
}

// GetLogRequestDetail returns one summary row with its stored bodies.
func GetLogRequestDetail(c *gin.Context) {
	if c.GetInt("role") < common.RoleAdminUser {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "无权限查看请求内容"})
		return
	}
	if !operation_setting.GetLogSetting().RequestDetailEnabled {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "Request details are disabled in the system settings"})
		return
	}
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var summary model.LogRequest
	if err := model.LOG_DB.First(&summary, id).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	adminView := c.GetInt("role") >= common.RoleAdminUser
	if !adminView && summary.TokenId != c.GetInt("token_id") {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "You can only view the requests of your own keys"})
		return
	}
	rowSlice := []model.LogRequest{summary}
	attachRequestTokenNames(rowSlice)
	summary = rowSlice[0]
	var body model.LogRequestBody
	_ = model.LOG_DB.Where("request_id = ?", summary.Id).First(&body).Error
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"summary": summary,
			"body":    body,
		},
	})
}
