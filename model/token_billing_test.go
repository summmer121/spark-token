package model

import "testing"

func TestWeightedTokenUsage(t *testing.T) {
	cases := []struct {
		name       string
		prompt     int
		completion int
		cache      int
		ratio      float64
		want       int64
	}{
		{name: "no cache", prompt: 100, completion: 50, cache: 0, ratio: 0.05, want: 150},
		{name: "cache all prompt", prompt: 100, completion: 0, cache: 100, ratio: 0.05, want: 5},
		{name: "partial cache", prompt: 100, completion: 20, cache: 60, ratio: 0.05, want: 63},
		{name: "cache clamped to prompt", prompt: 10, completion: 0, cache: 999, ratio: 0.5, want: 5},
		{name: "ratio zero", prompt: 100, completion: 10, cache: 100, ratio: 0, want: 10},
		{name: "ratio one", prompt: 100, completion: 10, cache: 100, ratio: 1, want: 110},
		{name: "rounds fractional cache", prompt: 10, completion: 0, cache: 10, ratio: 0.05, want: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := WeightedTokenUsage(tc.prompt, tc.completion, tc.cache, tc.ratio); got != tc.want {
				t.Fatalf("WeightedTokenUsage() = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestNormalizeBillingMode(t *testing.T) {
	cases := map[string]string{"": BillingModePlan, "plan": BillingModePlan, "token_pack": BillingModeTokenPack, "wallet": BillingModeWallet, "unknown": BillingModePlan}
	for input, want := range cases {
		if got := NormalizeBillingMode(input); got != want {
			t.Fatalf("NormalizeBillingMode(%q) = %q, want %q", input, got, want)
		}
	}
}
