package model

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/summmer121/spark-token/common"
)

func TestGetModelsByGroupNamesUnionsModelGroupAndAbilitiesFallback(t *testing.T) {
	initCol()
	require.NoError(t, DB.AutoMigrate(&ModelGroup{}, &Ability{}))
	suffix := fmt.Sprintf("%d", time.Now().UnixNano())
	ga, gb, gc := "ut-a-"+suffix, "ut-b-"+suffix, "ut-c-"+suffix
	require.NoError(t, DB.Create(&ModelGroup{Name: ga, Models: "m-group-a"}).Error)
	require.NoError(t, DB.Create(&Ability{Group: gb, Model: "m-ability-b", ChannelId: 990001, Enabled: true}).Error)
	t.Cleanup(func() {
		DB.Where("name IN ?", []string{ga, gb, gc}).Delete(&ModelGroup{})
		DB.Where("channel_id = ?", 990001).Delete(&Ability{})
	})

	allowed, defined := GetModelsByGroupNames([]string{ga, gb})
	require.True(t, defined)
	assert.Contains(t, allowed, "m-group-a")
	assert.Contains(t, allowed, "m-ability-b", "分组 B 未建档时应回退该组 abilities")

	allowedC, definedC := GetModelsByGroupNames([]string{gc})
	require.True(t, definedC, "空分组也必须 defined=true，不能走放行全部模型分支")
	assert.Empty(t, allowedC)
}

func TestIsChannelEnabledForGroupModelSupportsDecoupledGroups(t *testing.T) {
	initCol()
	require.NoError(t, DB.AutoMigrate(&ModelGroup{}, &Ability{}))
	suffix := fmt.Sprintf("%d", time.Now().UnixNano())
	group := "ut-svip-" + suffix
	require.NoError(t, DB.Create(&ModelGroup{Name: group, Models: "model-decoupled"}).Error)
	require.NoError(t, DB.Create(&Ability{Group: "default", Model: "model-decoupled", ChannelId: 990002, Enabled: true}).Error)
	t.Cleanup(func() {
		DB.Where("name = ?", group).Delete(&ModelGroup{})
		DB.Where("channel_id = ?", 990002).Delete(&Ability{})
	})

	assert.True(t, IsChannelEnabledForGroupModel(group, "model-decoupled", 990002))
	assert.False(t, IsChannelEnabledForGroupModel(group, "other-model", 990002))
}

func TestCheckPlanQuotaForUserAndRecordUsage(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&Plan{}, &Subscription{}, &PlanUsage{}, &User{}, &Token{}))
	suffix := fmt.Sprintf("%d", time.Now().UnixNano())
	user := &User{Username: "ut-plan-" + suffix, Password: "x", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AutoGroups: "default", Source: "local", AffCode: "aff-plan-" + suffix}
	require.NoError(t, DB.Create(user).Error)
	plan := &Plan{Title: "ut-plan-title", Window5h: 100, CacheRatio: 1, BillingType: PlanBillingToken, Status: PlanStatusEnabled}
	require.NoError(t, DB.Create(plan).Error)
	sub := &Subscription{PlanId: plan.Id, UserId: user.Id, Status: SubscriptionActive, StartAt: common.GetTimestamp()}
	require.NoError(t, DB.Create(sub).Error)
	require.NoError(t, DB.Create(&PlanUsage{SubscriptionId: sub.Id, BucketTs: planBucketStart(common.GetTimestamp()), Tokens: 100, Requests: 1}).Error)
	t.Cleanup(func() {
		DB.Where("subscription_id = ?", sub.Id).Delete(&PlanUsage{})
		DB.Delete(sub)
		DB.Delete(plan)
		DB.Unscoped().Delete(user)
	})

	quotaErr := CheckPlanQuotaForUser(user.Id, "m", "default")
	require.NotNil(t, quotaErr, "套餐 5h 窗口用尽时会话测试也必须被拦住")
	assert.Equal(t, PlanWindow5h, quotaErr.Window)

	// 记录一次会话测试用量应落到订阅桶里（临时 Key 无 Id 也可计量）
	RecordPlanUsageForUser(user.Id, "m", "default", 1000, 1000, 0, 0)
	var usage PlanUsage
	require.NoError(t, DB.Where("subscription_id = ?", sub.Id).First(&usage).Error)
	assert.Greater(t, usage.Tokens, int64(100))
	assert.Equal(t, int64(2), usage.Requests)
}

func TestBulkAssignSubscriptionsTransactionalAndKeepsDisabledToken(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&Plan{}, &Subscription{}, &PlanUsage{}, &User{}, &Token{}))
	suffix := fmt.Sprintf("%d", time.Now().UnixNano())
	plan := &Plan{Title: "ut-bulk-" + suffix, Window5h: 1000, Status: PlanStatusEnabled}
	require.NoError(t, DB.Create(plan).Error)
	u1 := &User{Username: "ut-bulk-u1-" + suffix, Password: "x", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Source: "local", AutoGroups: "default", AffCode: "aff-u1-" + suffix}
	u2 := &User{Username: "ut-bulk-u2-" + suffix, Password: "x", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Source: "local", AutoGroups: "default", AffCode: "aff-u2-" + suffix}
	require.NoError(t, DB.Create(u1).Error)
	require.NoError(t, DB.Create(u2).Error)
	tok := &Token{UserId: u1.Id, Name: "default", Key: "ut-bulk-key-" + suffix, Status: common.TokenStatusDisabled, BillingMode: BillingModePlan, Group: "default", UnlimitedQuota: true}
	require.NoError(t, DB.Create(tok).Error)
	t.Cleanup(func() {
		DB.Where("user_id IN ?", []int{u1.Id, u2.Id}).Delete(&Token{})
		DB.Where("user_id IN ?", []int{u1.Id, u2.Id}).Delete(&Subscription{})
		DB.Delete(plan)
		DB.Unscoped().Delete(u1)
		DB.Unscoped().Delete(u2)
	})

	subs, err := BulkAssignSubscriptions([]int{u1.Id}, plan.Id, 1, "ut", 0)
	require.NoError(t, err)
	require.Len(t, subs, 1)
	var got Token
	require.NoError(t, DB.First(&got, tok.Id).Error)
	assert.Equal(t, common.TokenStatusDisabled, got.Status, "重新分配套餐不能把管理员手动禁用的密钥悄悄恢复")

	_, err = BulkAssignSubscriptions([]int{u2.Id, 99999999}, plan.Id, 1, "ut-rollback", 0)
	require.Error(t, err)
	var count int64
	require.NoError(t, DB.Model(&Subscription{}).Where("user_id = ? AND status = ?", u2.Id, SubscriptionActive).Count(&count).Error)
	assert.Zero(t, count, "批量分配失败必须整体回滚，不能留下部分成功")
}

func TestRevokeSubscriptionLeavesKeyForNoPlanRejection(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&Plan{}, &Subscription{}, &PlanUsage{}, &User{}, &Token{}))
	suffix := fmt.Sprintf("%d", time.Now().UnixNano())
	user := &User{Username: "ut-revoke-" + suffix, Password: "x", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AutoGroups: "default", Source: "local", AffCode: "aff-rv-" + suffix}
	require.NoError(t, DB.Create(user).Error)
	plan := &Plan{Title: "ut-revoke-plan", Window5h: 1000, Status: PlanStatusEnabled}
	require.NoError(t, DB.Create(plan).Error)
	tok := &Token{UserId: user.Id, Name: "default", Key: "ut-revoke-key-" + suffix, Status: common.TokenStatusEnabled, BillingMode: BillingModePlan, Group: "auto", AutoGroups: `["default"]`, UnlimitedQuota: true}
	require.NoError(t, DB.Create(tok).Error)
	sub, err := AssignSubscription(user.Id, plan.Id, 1, "ut", 0)
	require.NoError(t, err)
	t.Cleanup(func() {
		DB.Where("user_id = ?", user.Id).Delete(&Token{})
		DB.Where("user_id = ?", user.Id).Delete(&Subscription{})
		DB.Delete(plan)
		DB.Unscoped().Delete(user)
	})
	require.NoError(t, RevokeSubscription(sub.Id))
	var got Token
	require.NoError(t, DB.First(&got, tok.Id).Error)
	assert.Equal(t, common.TokenStatusEnabled, got.Status, "撤销套餐不应禁用密钥，应由用户准入返回无可用套餐")
	available, reason, err := CheckUserAvailableForAI(user.Id)
	require.NoError(t, err)
	assert.False(t, available)
	assert.Equal(t, "未分配套餐", reason)
}

func TestLoadUserAccessRejectsDisabledAdmin(t *testing.T) {
	require.NoError(t, DB.AutoMigrate(&User{}))
	suffix := fmt.Sprintf("%d", time.Now().UnixNano())
	admin := &User{Username: "ut-dadmin-" + suffix, Password: "x", Role: common.RoleAdminUser, Status: common.UserStatusDisabled, Group: "default", Source: "local", AffCode: "aff-da-" + suffix}
	require.NoError(t, DB.Create(admin).Error)
	t.Cleanup(func() { DB.Unscoped().Delete(admin) })
	user, available, reason, err := LoadUserAccessForAI(admin.Id)
	require.NoError(t, err)
	assert.NotNil(t, user)
	assert.False(t, available)
	assert.Equal(t, "账号已禁用", reason)
}
