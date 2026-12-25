package model

import (
	"strings"
	"testing"

	"github.com/summmer121/spark-token/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func useRequestDetailDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	previousLogDB := LOG_DB
	previousType := common.MainDatabaseType()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&LogRequest{}, &LogRequestBody{}))
	DB = db
	LOG_DB = db
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		DB = previousDB
		LOG_DB = previousLogDB
		common.SetMainDatabaseType(previousType)
	})
	return db
}

// The size cap must drop the oldest bodies first and stop as soon as the table
// fits, so a burst of 10MB prompts cannot fill the disk.
func TestTrimRequestDetailsToBytes(t *testing.T) {
	useRequestDetailDB(t)

	const bodySize = 10_000
	for i := 1; i <= 10; i++ {
		summary := &LogRequest{CreatedAt: int64(1_700_000_000 + i)}
		require.NoError(t, RecordLogRequest(summary))
		require.NoError(t, RecordLogRequestBody(&LogRequestBody{
			RequestId: summary.Id,
			Input:     strings.Repeat("a", bodySize),
			Output:    strings.Repeat("b", bodySize),
		}))
	}

	stats, err := GetRequestDetailStats()
	require.NoError(t, err)
	assert.Equal(t, int64(10), stats.Rows)
	assert.Equal(t, int64(10*bodySize*2), stats.Bytes)

	// Keeping 40% of the table means the four oldest rows go.
	deleted, err := TrimRequestDetailsToBytes(4 * bodySize * 2)
	require.NoError(t, err)
	assert.Equal(t, int64(6), deleted)

	stats, err = GetRequestDetailStats()
	require.NoError(t, err)
	assert.Equal(t, int64(4), stats.Rows)
	assert.LessOrEqual(t, stats.Bytes, int64(4*bodySize*2))

	// The survivors are the newest ones.
	var ids []int
	require.NoError(t, detailDB().Model(&LogRequestBody{}).Order("id ASC").Pluck("id", &ids).Error)
	assert.Equal(t, []int{7, 8, 9, 10}, ids)
}

func TestDeleteRequestDetailsBefore(t *testing.T) {
	useRequestDetailDB(t)

	for i := 1; i <= 3; i++ {
		summary := &LogRequest{CreatedAt: int64(1_700_000_000 + i*86_400)}
		require.NoError(t, RecordLogRequest(summary))
		require.NoError(t, RecordLogRequestBody(&LogRequestBody{
			RequestId: summary.Id,
			Input:     "hello",
		}))
	}

	deleted, err := DeleteRequestDetailsBefore(1_700_000_000 + 2*86_400)
	require.NoError(t, err)
	assert.Equal(t, int64(1), deleted)

	stats, err := GetRequestDetailStats()
	require.NoError(t, err)
	assert.Equal(t, int64(2), stats.Rows)
}

func TestPurgeRequestDetails(t *testing.T) {
	useRequestDetailDB(t)

	summary := &LogRequest{CreatedAt: 1_700_000_000}
	require.NoError(t, RecordLogRequest(summary))
	require.NoError(t, RecordLogRequestBody(&LogRequestBody{
		RequestId: summary.Id,
		Input:     "x",
	}))

	deleted, err := PurgeRequestDetails()
	require.NoError(t, err)
	assert.Equal(t, int64(1), deleted)

	stats, err := GetRequestDetailStats()
	require.NoError(t, err)
	assert.Equal(t, int64(0), stats.Rows)
}
