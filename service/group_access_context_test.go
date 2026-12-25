package service

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/constant"
)

func TestEffectiveUserModelGroupsFromRequestUsesContext(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(c, constant.ContextKeyUserAutoGroups, []string{"svip", "vip"})
	assert.Equal(t, []string{"svip", "vip"}, EffectiveUserModelGroupsFromRequest(c, 123))
}
