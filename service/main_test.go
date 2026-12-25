package service

import (
	"fmt"
	"os"
	"testing"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/i18n"
	"github.com/summmer121/spark-token/model"
)

// TestMain gives the service tests a private SQLite database with the tables
// this build keeps, so a test can rely on the global model.DB.
func TestMain(m *testing.M) {
	if err := setupTestDatabase(); err != nil {
		fmt.Fprintln(os.Stderr, "service test database:", err)
		os.Exit(1)
	}
	os.Exit(m.Run())
}

func setupTestDatabase() error {
	dir, err := os.MkdirTemp("", "spark-token-service-test")
	if err != nil {
		return err
	}
	path := dir + "/service.db"
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if err != nil {
		return err
	}
	model.DB, model.LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false
	common.BatchUpdateEnabled = false
	common.MemoryCacheEnabled = false
	// Notifications translate their text, which needs the catalogs loaded.
	if err := i18n.Init(); err != nil {
		return err
	}
	return db.AutoMigrate(
		&model.User{},
		&model.UserSession{},
		&model.AuthFlow{},
		&model.TwoFA{},
		&model.TwoFABackupCode{},
		&model.Token{},
		&model.UserAccessToken{},
		&model.Channel{},
		&model.Ability{},
		&model.Option{},
		&model.Log{},
		&model.LogRequest{},
		&model.LogRequestBody{},
		&model.AuditLog{},
		&model.QuotaData{},
		&model.Model{},
		&model.Vendor{},
		&model.PrefillGroup{},
		&model.Setup{},
		&model.PerfMetric{},
		&model.SystemTask{},
		&model.SystemTaskLock{},
		&model.CasbinRule{},
		&model.AuthzRole{},
	)
}
