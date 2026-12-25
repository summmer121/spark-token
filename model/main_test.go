package model

import (
	"fmt"
	"os"
	"testing"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/summmer121/spark-token/common"
)

// TestMain gives the model tests a private SQLite database with the tables
// this build keeps, so a test can rely on the global DB without touching a
// developer's data.
func TestMain(m *testing.M) {
	if err := setupTestDatabase(); err != nil {
		fmt.Fprintln(os.Stderr, "model test database:", err)
		os.Exit(1)
	}
	os.Exit(m.Run())
}

// setupTestDatabase opens a throwaway SQLite file and migrates it.
func setupTestDatabase() error {
	dir, err := os.MkdirTemp("", "spark-token-model-test")
	if err != nil {
		return err
	}
	path := dir + "/model.db"
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if err != nil {
		return err
	}
	DB, LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	// The tests exercise the database path; no Redis is available here, so the
	// cache-backed branches must stay off.
	common.RedisEnabled = false
	common.BatchUpdateEnabled = false
	common.MemoryCacheEnabled = false
	return db.AutoMigrate(
		&User{},
		&UserSession{},
		&AuthFlow{},
		&TwoFA{},
		&TwoFABackupCode{},
		&Token{},
		&UserAccessToken{},
		&Channel{},
		&Ability{},
		&Option{},
		&Log{},
		&LogRequest{},
		&LogRequestBody{},
		&AuditLog{},
		&QuotaData{},
		&Model{},
		&Vendor{},
		&PrefillGroup{},
		&Setup{},
		&PerfMetric{},
		&SystemTask{},
		&SystemTaskLock{},
		&CasbinRule{},
		&AuthzRole{},
	)
}
