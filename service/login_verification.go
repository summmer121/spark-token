package service

import (
	"errors"
	"strings"

	"github.com/summmer121/spark-token/model"
)

// ErrLoginVerificationInvalid reports a second-factor code that did not match.
var ErrLoginVerificationInvalid = errors.New("The verification code is invalid or has expired.")

// VerifyLoginCode completes a login that a second factor guards: it consumes
// the 2FA login flow the challenge opened, checks the code against the
// account's TOTP secret or a backup code, and issues the session.
func VerifyLoginCode(flowToken, code, ip, userAgent string) (*AuthBundle, error) {
	flowToken = strings.TrimSpace(flowToken)
	code = strings.TrimSpace(code)
	if flowToken == "" || code == "" {
		return nil, ErrLoginVerificationInvalid
	}
	flow, err := model.GetAuthFlow(flowToken, model.AuthFlowMatch{Purpose: model.AuthFlowPurposeTwoFALogin})
	if err != nil {
		return nil, ErrLoginVerificationInvalid
	}
	twoFA, err := model.GetTwoFAByUserId(flow.UserId)
	if err != nil {
		return nil, ErrLoginVerificationInvalid
	}
	if twoFA.IsLocked() {
		return nil, ErrLoginVerificationInvalid
	}
	valid, err := twoFA.ValidateTOTPAndUpdateUsage(code)
	if err != nil {
		return nil, err
	}
	if !valid {
		if valid, err = twoFA.ValidateBackupCodeAndUpdateUsage(code); err != nil {
			return nil, err
		}
	}
	if !valid {
		_ = twoFA.IncrementFailedAttempts()
		return nil, ErrLoginVerificationInvalid
	}
	_ = twoFA.ResetFailedAttempts()
	if _, err := model.ConsumeAuthFlow(flowToken, model.AuthFlowMatch{
		Purpose: model.AuthFlowPurposeTwoFALogin, UserId: flow.UserId,
	}); err != nil {
		return nil, ErrLoginVerificationInvalid
	}
	return CreateLoginSession(flow.UserId, VerificationMethodTwoFA, ip, userAgent)
}
