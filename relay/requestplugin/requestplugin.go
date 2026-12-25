// Package requestplugin is the trimmed no-op form of the upstream request
// plugin pipeline. The plugin runtime (pkg/jsplugin, pluginkit, the request
// plugin settings and their admin UI) has been removed from this build, so
// there is never a plan to run and every stage is a pass-through.
//
// The entry points and their signatures are kept so the relay handlers that
// already carry plugin stage calls stay unchanged; each call simply reports
// "nothing changed" and the handler takes its ordinary path.
package requestplugin

import (
	"github.com/summmer121/spark-token/pkg/requestpatch"
	relaycommon "github.com/summmer121/spark-token/relay/common"
	"github.com/summmer121/spark-token/relaykit/types"

	"github.com/gin-gonic/gin"
)

// Request runs the request stage of a channel attempt. Without plugins there
// is never a reasoning.set effect to apply.
func Request(c *gin.Context, info *relaycommon.RelayInfo, modifierEffort string) (*requestpatch.Effect, *types.GatewayError) {
	return nil, nil
}

// Outbound runs the late ingress and outbound stages on an upstream body and
// returns it untouched.
func Outbound(c *gin.Context, info *relaycommon.RelayInfo, body []byte) ([]byte, *types.GatewayError) {
	return body, nil
}

// Egress runs the egress stage on the final upstream body. It changes
// nothing and never stops the request.
func Egress(c *gin.Context, info *relaycommon.RelayInfo, body []byte) *types.GatewayError {
	return nil
}

// PassThrough runs the attempt stages of a channel attempt whose upstream
// body no plugin can change.
func PassThrough(c *gin.Context, info *relaycommon.RelayInfo, storage any) *types.GatewayError {
	return nil
}

// Report records what the plugins did. With no plugins there is nothing to
// report.
func Report(c *gin.Context, format types.RelayFormat, info *relaycommon.RelayInfo, ingressRecord []relaycommon.RequestPluginRecord, apiErr *types.GatewayError) {
}

// SocketIngress runs the ingress stage of a websocket relay request. It
// reports that the stored body is unpatched.
func SocketIngress(c *gin.Context, format types.RelayFormat) (bool, []relaycommon.RequestPluginStep, []relaycommon.RequestPluginRecord, *types.GatewayError) {
	return false, nil, nil, nil
}

// SocketResponse is the plugin view of a Responses websocket session. The
// trimmed build never creates one.
type SocketResponse struct{}

// ResponsesSocket returns the socket plugin view of a session, or nil when no
// plugin can act on it. This build has no plugins, so it is always nil and
// the caller's nil checks take the plain relay path.
func ResponsesSocket(c *gin.Context, info *relaycommon.RelayInfo, send func([]byte)) *SocketResponse {
	return nil
}

// Event feeds a client message to the socket plugins.
func (s *SocketResponse) Event(message []byte) {}

// Terminal returns the response the socket plugins released for a client
// message, or nil when they released none.
func (s *SocketResponse) Terminal(message []byte) []byte { return nil }

// Finish settles the socket plugins at the end of the session.
func (s *SocketResponse) Finish() {}

// Stopped reports a plugin stop of the session.
func (s *SocketResponse) Stopped() *types.GatewayError { return nil }

// Realtime is the plugin view of a realtime session. The trimmed build never
// creates one.
type Realtime struct{}

// NewRealtime returns the realtime plugin view of a session, or nil when no
// plugin can act on it. This build has no plugins, so it is always nil.
func NewRealtime(c *gin.Context, info *relaycommon.RelayInfo, toClient, toTarget func([]byte)) *Realtime {
	return nil
}

// ClientEvent feeds a client event to the realtime plugins.
func (r *Realtime) ClientEvent(eventType string, message []byte) ([]byte, bool) {
	return nil, false
}

// ServerEvent feeds an upstream event to the realtime plugins.
func (r *Realtime) ServerEvent(eventType string, message []byte, usage any, quota int) {
}

// Close settles the realtime plugins at the end of the session.
func (r *Realtime) Close(info *relaycommon.RelayInfo) {}
