package service

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

var (
	ErrVerificationContextInvalid = errors.New("The action details are invalid.")
	ErrVerificationForbidden      = errors.New("You do not have permission to perform this action.")
)

// VerificationOperation describes the action being authorized, independently of
// its authentication method. Each scope owns a strict, normalized context schema.
type VerificationOperation struct {
	Scope   string          `json:"scope"`
	Context json.RawMessage `json:"context,omitempty"`
}

// AccountBindingContext names the binding an email change binds to.
type AccountBindingContext struct {
	Provider string `json:"provider"`
	Email    string `json:"email,omitempty"`
	Code     string `json:"code,omitempty"`
}

const (
	maxAccessTokenContextScopes   = 128
	maxAccessTokenContextScopeLen = 64
)

// NormalizeAccessTokenScopeList trims, de-duplicates and sorts scope keys. It
// only checks the shape; grantability is checked against the scope catalog.
func NormalizeAccessTokenScopeList(scopes []string) ([]string, bool) {
	if len(scopes) == 0 || len(scopes) > maxAccessTokenContextScopes {
		return nil, false
	}
	normalized := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		scope = strings.TrimSpace(scope)
		if scope == "" || len(scope) > maxAccessTokenContextScopeLen {
			return nil, false
		}
		normalized = append(normalized, scope)
	}
	slices.Sort(normalized)
	return slices.Compact(normalized), true
}

// VerificationBinding contains no original operation parameters. It can safely
// travel through a signed proof or a server-owned interactive verification flow.
type VerificationBinding struct {
	Scope       string `json:"scope"`
	ContextHash string `json:"context_hash"`
}

// BindVerificationOperation turns an operation into the binding a proof or a
// verification flow carries: its scope and a hash of its normalized context.
func BindVerificationOperation(operation VerificationOperation) (VerificationBinding, error) {
	var fields map[string]json.RawMessage
	if len(operation.Context) > 0 {
		if common.GetJsonType(operation.Context) != "object" || common.Unmarshal(operation.Context, &fields) != nil {
			return VerificationBinding{}, ErrVerificationContextInvalid
		}
	}
	contextHash, err := HashVerificationContext(operation.Scope, fields)
	if err != nil {
		return VerificationBinding{}, err
	}
	return VerificationBinding{Scope: operation.Scope, ContextHash: contextHash}, nil
}

// HashVerificationContext hashes the normalized context of a scope. An empty
// context hashes the empty object, so a proof without context is distinct from
// one bound to a specific target.
func HashVerificationContext(scope string, fields map[string]json.RawMessage) (string, error) {
	normalized := make(map[string]any, len(fields))
	for key, raw := range fields {
		var value any
		if err := common.Unmarshal(raw, &value); err != nil {
			return "", ErrVerificationContextInvalid
		}
		normalized[key] = value
	}
	encoded, err := common.Marshal(normalized)
	if err != nil {
		return "", ErrVerificationContextInvalid
	}
	return hex.EncodeToString(common.Sha256Raw(append([]byte(scope+"\n"), encoded...))), nil
}

// ValidateFlowAuthorization checks the authorization a verification flow
// recorded for the operation. The trim of the stored proof is the caller's.
func ValidateFlowAuthorization(identity AuthIdentity, operation VerificationOperation, authorization *model.AuthFlowAuthorization) error {
	if authorization == nil {
		return ErrVerificationContextInvalid
	}
	binding, err := BindVerificationOperation(operation)
	if err != nil {
		return err
	}
	if authorization.Scope != binding.Scope || authorization.ContextHash != binding.ContextHash {
		return ErrVerificationContextInvalid
	}
	if authorization.UserID != 0 && authorization.UserID != identity.UserID {
		return ErrVerificationContextInvalid
	}
	return nil
}
