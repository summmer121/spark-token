package model

import (
	"testing"
)

// truncateTables clears the tables a test may write, so each test starts from
// an empty database. Only the tables this build keeps are cleared. A test that
// swaps in its own database may already have closed it by cleanup time, so a
// failed delete is ignored.
func truncateTables(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {
		if DB == nil {
			return
		}
		for _, table := range []string{
			"auth_flows",
			"user_sessions",
			"two_fa_backup_codes",
			"two_fas",
			"tokens",
			"user_access_tokens",
			"users",
			"logs",
			"log_requests",
			"log_request_bodies",
			"channels",
			"quota_data",
			"abilities",
			"perf_metrics",
			"system_tasks",
			"system_task_locks",
		} {
			DB.Exec("DELETE FROM " + table)
		}
	})
}
