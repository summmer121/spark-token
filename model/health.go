package model

import (
	"context"
	"errors"
	"time"
)

// PingDatabase reports whether the primary database answers within a short
// deadline. It backs the health endpoint, so it must never block for long: a
// hung database should surface as unhealthy rather than hang the probe.
func PingDatabase() error {
	if DB == nil {
		return errors.New("database is not initialised")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	sqlDB, err := DB.DB()
	if err != nil {
		return err
	}
	return sqlDB.PingContext(ctx)
}
