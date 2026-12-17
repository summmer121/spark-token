package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/stretchr/testify/require"
)

// truncate clears the tables a system task test may write, so each test starts
// from an empty database. Only the tables this build keeps are cleared.
func truncate(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {
		for _, table := range []string{
			"users",
			"tokens",
			"logs",
			"log_requests",
			"log_request_bodies",
			"channels",
			"system_task_locks",
			"system_tasks",
		} {
			model.DB.Exec("DELETE FROM " + table)
		}
	})
}

// seedUser inserts one enabled user for a test.
func seedUser(t *testing.T, id int, quota int) {
	t.Helper()
	user := &model.User{Id: id, Username: "test_user", Quota: quota, Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(user).Error)
}
// seedChannel inserts one enabled channel for a test.
func seedChannel(t *testing.T, id int) {
	t.Helper()
	ch := &model.Channel{Id: id, Name: "test_channel", Key: "sk-test", Status: common.ChannelStatusEnabled}
	require.NoError(t, model.DB.Create(ch).Error)
}
// getLastLog returns the newest log row, or nil when there is none.
func getLastLog(t *testing.T) *model.Log {
	t.Helper()
	var log model.Log
	err := model.LOG_DB.Order("id desc").First(&log).Error
	if err != nil {
		return nil
	}
	return &log
}