package controller

import (
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

// requireAdminUserProof authorizes an administrative user operation. This
// gateway serves a single administrator through an authenticated dashboard
// session, so a live session is the proof: there is no second account whose
// step-up ceremony could be required. It returns nil after writing the error
// response when the session is not usable.
func requireAdminUserProof(c *gin.Context, scope string, context any) *model.AuthFlowAuthorization {
	identity, ok := middleware.GetStepUpIdentity(c)
	if !ok {
		c.JSON(401, gin.H{"success": false, "code": "AUTH_SESSION_REQUIRED", "message": "a dashboard login session is required"})
		return nil
	}
	if err := service.ValidateStepUpIdentity(identity); err != nil {
		writeAuthSessionError(c, err)
		return nil
	}
	return &model.AuthFlowAuthorization{
		AuthSessionIdentity: identity,
		Scope:               scope,
		Method:              service.VerificationMethodSession,
	}
}
