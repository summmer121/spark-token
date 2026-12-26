package service

import (
	"errors"
	"strconv"
	"strings"

	"github.com/summmer121/spark-token/common"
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
	user, err := model.GetSelfUserById(flow.UserId)
	if err != nil || user.Status != common.UserStatusEnabled || user.LoginDisabled {
		return nil, ErrLoginVerificationInvalid
	}
	expectedVersion, parseErr := strconv.ParseInt(strings.TrimSpace(flow.Payload), 10, 64)
	if parseErr == nil && expectedVersion > 0 && user.AuthVersion != expectedVersion {
		// 密码已修改/账号安全设置已变更后，旧的二次验证流程不能再完成登录。
		return nil, ErrLoginVerificationInvalid
	}
	twoFA, err := model.GetTwoFAByUserId(flow.UserId)
	if err != nil || twoFA == nil || !twoFA.IsEnabled {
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
	if expectedVersion > 0 {
		return CreateLoginSessionAtAuthVersion(flow.UserId, expectedVersion, VerificationMethodTwoFA, ip, userAgent)
	}
	return CreateLoginSession(flow.UserId, VerificationMethodTwoFA, ip, userAgent)
}
