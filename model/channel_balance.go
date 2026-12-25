package model

import (
	"github.com/summmer121/spark-token/common"
)

// LocalizedText is locale-keyed display copy. It is the trimmed remainder of
// the removed plugin runtime's text type, kept for stored balance payloads.
type LocalizedText map[string]string

// BalanceResult is a channel balance: the amount in currency, null when the
// vendor reports none, unlimited, and the quota windows of the account.
type BalanceResult struct {
	Amount    *float64        `json:"amount"`
	Currency  string          `json:"currency"`
	Unlimited bool            `json:"unlimited"`
	Windows   []BalanceWindow `json:"windows"`
}

// BalanceWindow is one quota window: what is used of the limit in unit, and
// when it resets in unix seconds, 0 when the vendor does not say.
type BalanceWindow struct {
	Name    LocalizedText `json:"name"`
	Used    float64       `json:"used"`
	Limit   float64       `json:"limit"`
	Unit    string        `json:"unit,omitempty"`
	ResetAt int64         `json:"resetAt,omitempty"`
}

// channelBalanceDetailKey is the other_info member of the last balance query.
const channelBalanceDetailKey = "balance_detail"

// ChannelBalanceDetail is the last balance query of a channel, kept in
// other_info: the result in its own currency, the last failure, and for a
// multi-key plugin channel the result of each key by its 0-based index.
type ChannelBalanceDetail struct {
	BalanceResult
	Error string                          `json:"error,omitempty"`
	Keys  map[string]ChannelBalanceDetail `json:"keys,omitempty"`
}

// GetBalanceDetail returns the channel's last balance query, nil before the
// first one.
func (channel *Channel) GetBalanceDetail() *ChannelBalanceDetail {
	value, ok := channel.GetOtherInfo()[channelBalanceDetailKey]
	if !ok || value == nil {
		return nil
	}
	encoded, err := common.Marshal(value)
	if err != nil {
		return nil
	}
	var detail ChannelBalanceDetail
	if err = common.Unmarshal(encoded, &detail); err != nil {
		return nil
	}
	return &detail
}

// UpdateChannelBalanceDetail stores a balance query of a channel. update gets
// the stored detail, nil before the first query, and returns the detail to
// store, or nil to store nothing, and the new USD balance, if any. When
// another writer changes other_info between the read and the write, on any
// node, update runs again on the newer detail (see UpdateChannelOtherInfo).
// The update time moves when the stored detail has no error, so it is the
// time of the last query that returned a balance.
func UpdateChannelBalanceDetail(channelID int, update func(stored *ChannelBalanceDetail) (*ChannelBalanceDetail, *float64)) (*ChannelBalanceDetail, error) {
	var detail *ChannelBalanceDetail
	_, err := UpdateChannelOtherInfo(channelID, func(channel *Channel) (map[string]any, error) {
		var balance *float64
		detail, balance = update(channel.GetBalanceDetail())
		if detail == nil {
			return nil, nil
		}
		if detail.Windows == nil {
			detail.Windows = []BalanceWindow{}
		}
		info := channel.GetOtherInfo()
		info[channelBalanceDetailKey] = detail
		channel.SetOtherInfo(info)
		updates := map[string]any{}
		if detail.Error == "" {
			updates["balance_updated_time"] = common.GetTimestamp()
		}
		if balance != nil {
			updates["balance"] = *balance
		}
		return updates, nil
	})
	return detail, err
}
