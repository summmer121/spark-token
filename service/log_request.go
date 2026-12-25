package service

import (
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/operation_setting"
)

// MaxCapturedResponseBodyBytes bounds the response body the relay buffers so
// its text can be extracted. Only the extracted answer is stored.
const MaxCapturedResponseBodyBytes = 256 << 10

// RequestCaptureEnabled reports whether request details are recorded. It
// follows the consume log switch and the operator's request-detail setting: no
// log rows means no detail to attach to, and an operator who turned request
// details off does not want the text stored either.
func RequestCaptureEnabled() bool {
	return common.LogConsumeEnabled &&
		common.RequestCaptureEnabled &&
		operation_setting.GetLogSetting().RequestDetailEnabled
}

// SaveRequestDetail stores the summary and, when capture is on, the readable
// input and output of one relay request. A capture failure never fails the
// request: it is logged.
func SaveRequestDetail(summary *model.LogRequest, text *ExtractedText) {
	if summary == nil {
		return
	}
	if err := model.RecordLogRequest(summary); err != nil {
		common.SysError(common.LogText("failed to record request summary: %s", err.Error()))
		return
	}
	if text == nil || !RequestCaptureEnabled() {
		return
	}
	body := &model.LogRequestBody{
		RequestId:       summary.Id,
		Input:           text.Input,
		Output:          text.Output,
		InputTruncated:  text.InputTruncated,
		OutputTruncated: text.OutputTruncated,
	}
	if err := model.RecordLogRequestBody(body); err != nil {
		common.SysError(common.LogText("failed to record request text: %s", err.Error()))
	}
}
