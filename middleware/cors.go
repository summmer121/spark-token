package middleware

import (
	"net/url"
	"os"
	"strings"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
)

// CORS only allows the configured frontend origins (plus localhost for local
// development). The browser console is same-origin so it does not need a CORS
// grant; arbitrary third-party sites must not be able to send credentialed
// cross-origin API requests.
func CORS() gin.HandlerFunc {
	config := cors.DefaultConfig()
	config.AllowAllOrigins = false
	config.AllowCredentials = true
	config.AllowMethods = []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"}
	config.AllowHeaders = []string{"*"}

	allowed := map[string]struct{}{}
	for _, origin := range strings.Split(os.Getenv("CORS_ALLOWED_ORIGINS"), ",") {
		if value := strings.TrimSpace(origin); value != "" {
			allowed[value] = struct{}{}
		}
	}
	for _, origin := range []string{
		"https://nlite.sh.summer121.top",
		"https://nlite.sh.summer121.top:8443",
		"http://localhost:5173",
		"http://127.0.0.1:5173",
	} {
		allowed[origin] = struct{}{}
	}
	config.AllowOriginFunc = func(origin string) bool {
		if _, ok := allowed[origin]; ok {
			return true
		}
		parsed, err := url.Parse(origin)
		if err != nil || parsed.Hostname() == "" {
			return false
		}
		host := strings.ToLower(parsed.Hostname())
		return host == "localhost" || host == "127.0.0.1" || host == "::1"
	}
	return cors.New(config)
}

func Version() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Spark-Token-Version", common.Version)
		c.Next()
	}
}
