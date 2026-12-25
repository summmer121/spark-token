package service

import (
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

// Request-detail recording is hardened here.
//
// Text extraction for one request costs time superlinear in the prompt size
// (see BuildExtractedText), so leaving it on the request path slows the
// response and, under concurrency, pins every core and trips the performance
// guard into answering 503. Three things keep that off the hot path:
//
//  1. Large request bodies are not extracted at all: above
//     requestTextExtractMax the summary and the model answer are still stored,
//     the prompt text is not.
//  2. Writes go through a bounded queue handled by fixed workers, so a slow
//     database never back-pressures the relay.
//  3. A per-second budget keeps a burst from spending the machine on logs:
//     beyond it the text is dropped and only the summary is kept.
const (
	requestDetailQueueSize = 1024
	requestDetailWorkers   = 2
	requestDetailPerSecond = 50

	// requestDetailQueueBytes bounds the bodies held in the queue. Without it a
	// burst of 10MB prompts could pin gigabytes of memory in the channel.
	requestDetailQueueBytes = 256 << 20

	// requestTextExtractMax is the largest request body worth extracting.
	// Extraction is linear after the O(1) bound fix, so even a 10MB prompt costs
	// tens of milliseconds off the relay path; 16MB covers a 1M-token context
	// (roughly 10MB of JSON) with headroom.
	requestTextExtractMax = 16 << 20
)

// RequestTextExtractLimit is the request body size above which text is skipped.
const RequestTextExtractLimit = requestTextExtractMax

// ShouldExtractRequestBody reports whether a request body of this size is
// worth extracting into readable text.
func ShouldExtractRequestBody(bodyBytes int) bool {
	return bodyBytes > 0 && bodyBytes <= requestTextExtractMax
}

type requestDetailJob struct {
	summary *model.LogRequest
	text    *ExtractedText
	// When text is nil the worker extracts it from these bodies, so the parsing
	// cost of a multi-megabyte prompt never runs on the relay's goroutine.
	requestBody  []byte
	responseBody []byte
}

// requestDetailQueuedBytes tracks how much body data is sitting in the queue.
var requestDetailQueuedBytes atomic.Int64

var (
	requestDetailQueue chan requestDetailJob
	requestDetailOnce  sync.Once

	requestDetailSaved    atomic.Int64
	requestDetailDropped  atomic.Int64
	requestDetailBudgeted atomic.Int64

	requestDetailBudgetMu   sync.Mutex
	requestDetailBudgetAt   time.Time
	requestDetailBudgetLeft int
)

// StartRequestDetailSink starts the detail writers. Repeated calls are no-ops.
func StartRequestDetailSink() {
	requestDetailOnce.Do(func() {
		requestDetailQueue = make(chan requestDetailJob, requestDetailQueueSize)
		for i := 0; i < requestDetailWorkers; i++ {
			go func() {
				for job := range requestDetailQueue {
					// Body jobs arrive unparsed; extraction belongs here, off the
					// relay goroutine, and the queue's byte budget is released
					// as soon as the row is written.
					text := job.text
					if text == nil && (len(job.requestBody) > 0 || len(job.responseBody) > 0) {
						extracted := BuildExtractedText(job.requestBody, job.responseBody)
						text = &extracted
					}
					SaveRequestDetail(job.summary, text)
					job.releaseBytes()
					requestDetailSaved.Add(1)
				}
			}()
		}
		common.SysLog(common.LogText("request detail sink started (queue=%d workers=%d budget=%d/s body_limit=%dB)",
			requestDetailQueueSize, requestDetailWorkers, requestDetailPerSecond, requestTextExtractMax))
	})
}

// takeRequestDetailBudget hands out one slot per second of wall clock.
func takeRequestDetailBudget() bool {
	now := time.Now()
	requestDetailBudgetMu.Lock()
	defer requestDetailBudgetMu.Unlock()
	if requestDetailBudgetAt.IsZero() || now.Sub(requestDetailBudgetAt) >= time.Second {
		requestDetailBudgetAt = now
		requestDetailBudgetLeft = requestDetailPerSecond
	}
	if requestDetailBudgetLeft <= 0 {
		return false
	}
	requestDetailBudgetLeft--
	return true
}

// EnqueueRequestDetail records one finished request off the request path.
// It returns false when the detail was dropped (queue full or over budget);
// the caller has nothing to clean up.
func EnqueueRequestDetail(summary *model.LogRequest, text *ExtractedText) bool {
	if summary == nil {
		return false
	}
	StartRequestDetailSink()
	if !takeRequestDetailBudget() {
		requestDetailBudgeted.Add(1)
		// The summary is what the operator needs for accounting; text is the
		// expensive half, so the budget drops text instead of the whole row.
		text = nil
	}
	select {
	case requestDetailQueue <- requestDetailJob{summary: summary, text: text}:
		return true
	default:
		requestDetailDropped.Add(1)
		return false
	}
}

// EnqueueRequestDetailBodies is EnqueueRequestDetail for callers that still hold
// the raw bodies: the transcript is built inside the worker, off the request
// path. Bodies are copied because the request storage may be recycled.
func EnqueueRequestDetailBodies(summary *model.LogRequest, requestBody, responseBody []byte) bool {
	if summary == nil {
		return false
	}
	StartRequestDetailSink()
	job := requestDetailJob{summary: summary}
	if takeRequestDetailBudget() {
		if len(requestBody) > 0 {
			job.requestBody = slices.Clone(requestBody)
		}
		if len(responseBody) > 0 {
			job.responseBody = slices.Clone(responseBody)
		}
	} else {
		requestDetailBudgeted.Add(1)
	}
	size := int64(len(job.requestBody) + len(job.responseBody))
	if size > 0 && requestDetailQueuedBytes.Load()+size > requestDetailQueueBytes {
		// Too much untranscribed text waiting: keep the summary, drop the bodies.
		job.requestBody, job.responseBody = nil, nil
		requestDetailBudgeted.Add(1)
		size = 0
	}
	select {
	case requestDetailQueue <- job:
		if size > 0 {
			requestDetailQueuedBytes.Add(size)
		}
		return true
	default:
		requestDetailDropped.Add(1)
		return false
	}
}

// release queued bytes once a job has been written.
func (j requestDetailJob) releaseBytes() {
	size := int64(len(j.requestBody) + len(j.responseBody))
	if size > 0 {
		requestDetailQueuedBytes.Add(-size)
	}
}

// RequestDetailStats reports the recorder counters for health checks.
func RequestDetailStats() map[string]int64 {
	return map[string]int64{
		"saved":            requestDetailSaved.Load(),
		"dropped_queue":    requestDetailDropped.Load(),
		"dropped_budget":   requestDetailBudgeted.Load(),
		"queue_len":        int64(len(requestDetailQueue)),
		"queue_capacity":   int64(cap(requestDetailQueue)),
		"body_extract_max": requestTextExtractMax,
	}
}
