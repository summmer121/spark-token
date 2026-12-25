package service

import (
	"fmt"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	relaycommon "github.com/summmer121/spark-token/relay/common"
)

func TestEnforcePlanQuotaRejectsExhaustedPlayground(t *testing.T) {
	gin.SetMode(gin.TestMode)
	oldDB := model.DB
	db, err := gorm.Open(sqlite.Open(fmt.Sprintf("file:pg-plan-%d?mode=memory&cache=shared", testSeq())), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Plan{}, &model.Subscription{}, &model.PlanUsage{}))
	model.DB = db
	t.Cleanup(func() {
		model.DB = oldDB
		_ = sqlDB.Close()
	})
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.MemoryCacheEnabled = false

	user := &model.User{Username: "pg-quota-user", Password: "x", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AutoGroups: "default", Source: "local", AffCode: "pg-aff"}
	require.NoError(t, db.Create(user).Error)
	plan := &model.Plan{Title: "pg-plan", Window5h: 100, CacheRatio: 1, BillingType: model.PlanBillingToken, Status: model.PlanStatusEnabled}
	require.NoError(t, db.Create(plan).Error)
	sub := &model.Subscription{PlanId: plan.Id, UserId: user.Id, Status: model.SubscriptionActive, StartAt: common.GetTimestamp()}
	require.NoError(t, db.Create(sub).Error)
	bucket := common.GetTimestamp() / 600 * 600
	require.NoError(t, db.Create(&model.PlanUsage{SubscriptionId: sub.Id, BucketTs: bucket, Tokens: 100, Requests: 1}).Error)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	apiErr := EnforcePlanQuota(c, &relaycommon.RelayInfo{IsPlayground: true, UserId: user.Id, OriginModelName: "m", UsingGroup: "default"})
	require.NotNil(t, apiErr, "会话测试套餐窗口用尽必须返回 429，而不是直接放行")
	assert.Equal(t, 429, apiErr.StatusCode)
}

var seqCounter int

func testSeq() int {
	seqCounter++
	return seqCounter + int(common.GetTimestamp()%100000)*100
}
