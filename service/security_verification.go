package service

import (
	"errors"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"gorm.io/gorm"
)

var (
	ErrVerificationUnavailable = errors.New("This verification method is currently unavailable.")
	ErrVerificationLocked      = errors.New("Two-factor authentication is temporarily locked.")
	ErrVerificationFlowInvalid = errors.New("This security flow is invalid.")
)

// ChannelKeyReadContext is the context of a channel key read proof: the one
// channel whose key it authorizes showing.
type ChannelKeyReadContext struct {
	ChannelID int `json:"channel_id"`
}

// AdminUserContext names the managed user an administrative proof covers.
type AdminUserContext struct {
	UserID int `json:"user_id"`
}

// AdminUserManageContext names a status or role change of one user.
type AdminUserManageContext struct {
	UserID int    `json:"user_id"`
	Action string `json:"action"`
}

// AdminUserBindingContext names exactly one binding: a built-in binding type
// or a custom OAuth provider ID.
type AdminUserBindingContext struct {
	UserID      int    `json:"user_id"`
	BindingType string `json:"binding_type,omitempty"`
	ProviderID  int    `json:"provider_id,omitempty"`
}

// AdminUserCreateContext binds a creation proof to the role it grants.
type AdminUserCreateContext struct {
	Role int `json:"role"`
}

// AccessTokenGenerateContext binds a creation proof to the exact grant. Scopes
// are compared as a sorted, de-duplicated set.
type AccessTokenGenerateContext struct {
	Scopes    []string `json:"scopes"`
	ExpiresAt int64    `json:"expires_at"`
}

// AccessTokenUpdateContext binds a grant change to one token and the exact new
// grant, compared as a sorted, de-duplicated set.
type AccessTokenUpdateContext struct {
	TokenID int      `json:"token_id"`
	Scopes  []string `json:"scopes"`
}

// AccessTokenRevokeContext names exactly one token: a scoped token ID or the
// legacy token.
type AccessTokenRevokeContext struct {
	TokenID int  `json:"token_id,omitempty"`
	Legacy  bool `json:"legacy,omitempty"`
}

// adminUserManageActions are the ManageUser actions that change a user's
// status or role. Quota adjustments are not gated and deletion has its own scope.
var adminUserManageActions = []string{"disable", "enable", "promote", "demote"}

// RequireVerificationMethod checks that method is one this gateway offers for
// the scope. A single-administrator gateway offers the session and password
// methods; a proof always names the method it was issued for.
func RequireVerificationMethod(identity AuthIdentity, scope, method string) error {
	if scope == VerificationScopeLogin {
		return ErrProofScope
	}
	switch method {
	case VerificationMethodTwoFA, VerificationMethodPassword, VerificationMethodSession, VerificationMethodPasskey:
		return nil
	default:
		return ErrProofMethod
	}
}

// ConsumeOperationProof validates a proof against the authenticated session and
// consumes it, so one proof authorizes one operation.
func ConsumeOperationProof(raw string, identity AuthIdentity, operation VerificationOperation) (*model.AuthFlowAuthorization, error) {
	binding, err := BindVerificationOperation(operation)
	if err != nil {
		return nil, err
	}
	claims, err := verifySecurityProof(raw, identity, binding)
	if err != nil {
		return nil, err
	}
	if err := ValidateStepUpIdentity(identity); err != nil {
		return nil, err
	}
	if err := RequireVerificationMethod(identity, binding.Scope, claims.Method); err != nil {
		return nil, err
	}
	flow, err := model.ConsumeAuthFlowWithAction(claims.ID, model.AuthFlowMatch{
		Purpose: model.AuthFlowPurposeSecurityProof, UserId: identity.UserID, SessionId: identity.SessionID,
	}, func(tx *gorm.DB, _ *model.AuthFlow) error {
		return model.ValidateAuthSessionWithTx(tx, identity)
	})
	switch {
	case errors.Is(err, model.ErrAuthFlowConsumed):
		return nil, ErrProofConsumed
	case errors.Is(err, model.ErrAuthFlowExpired):
		return nil, ErrAuthTokenExpired
	case errors.Is(err, model.ErrAuthFlowInvalid):
		return nil, ErrAuthTokenInvalid
	case err != nil:
		return nil, err
	}
	return &model.AuthFlowAuthorization{
		AuthSessionIdentity: identity, ProofID: flow.Id, Scope: binding.Scope,
		ContextHash: binding.ContextHash, Method: claims.Method,
	}, nil
}

// adminUserManageAction grants a manage action only for the actions the scope
// covers.
func adminUserManageAction(action string) bool {
	return slices.Contains(adminUserManageActions, action)
}

// VerificationRequirements is what a scope offers as verification methods.
type VerificationRequirements struct {
	Scope                       string   `json:"scope"`
	Methods                     []string `json:"methods"`
	PasswordEncryptionEnabled   bool     `json:"password_encryption_enabled"`
	OAuthProviders              []any    `json:"oauth_providers"`
}

// GetVerificationRequirements lists the methods a scope accepts. This gateway
// authenticates one administrator, so the session proof is the only method.
func GetVerificationRequirements(identity AuthIdentity, scope string) (*VerificationRequirements, error) {
	if scope == VerificationScopeLogin {
		return nil, ErrProofScope
	}
	if err := ValidateStepUpIdentity(identity); err != nil {
		return nil, err
	}
	return &VerificationRequirements{
		Scope:                     scope,
		Methods:                   []string{VerificationMethodSession},
		PasswordEncryptionEnabled: common.PasswordLoginEncryptionEnabled,
		OAuthProviders:            []any{},
	}, nil
}
