package controller

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

func TestAdminUpdateUserTokenDisableTakesEffect(t *testing.T) {
	db := setupTokenControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.User{}))
	gin.SetMode(gin.TestMode)
	target := &model.User{Username: "token-owner", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(target).Error)
	tok := &model.Token{UserId: target.Id, Name: "k", Key: "ut-disable-key-0000000000000000000000000001", Status: common.TokenStatusEnabled, UnlimitedQuota: true, Group: "default", BillingMode: model.BillingModePlan}
	require.NoError(t, db.Create(tok).Error)

	body, _ := json.Marshal(map[string]any{"id": tok.Id, "status": common.TokenStatusDisabled})
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/user/admin/token", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("role", common.RoleAdminUser)
	c.Set("id", 999)
	AdminUpdateUserToken(c)
	require.Equal(t, http.StatusOK, rec.Code)

	var got model.Token
	require.NoError(t, db.First(&got, tok.Id).Error)
	assert.Equal(t, common.TokenStatusDisabled, got.Status)
	_, err := model.ValidateUserToken(tok.Key)
	assert.Error(t, err, "禁用后的密钥必须立即鉴权失败")
}
