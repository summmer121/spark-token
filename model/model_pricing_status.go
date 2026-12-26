package model

import (
	"strings"

	"github.com/summmer121/spark-token/setting/billing_setting"
	"github.com/summmer121/spark-token/setting/ratio_setting"
)

// IsModelPriced reports whether the model has a usable pricing configuration:
// fixed price, explicit ratio (including built-in defaults), or a non-empty
// tiered expression. Models without pricing are treated as "no-price disabled".
func IsModelPriced(name string) bool {
	name = strings.TrimSpace(name)
	if name == "" {
		return false
	}
	candidates := []string{name}
	if resolved := ResolveModelAlias(name); resolved != "" && resolved != name {
		candidates = append(candidates, resolved)
	}
	for _, candidate := range candidates {
		if _, ok := ratio_setting.GetModelPrice(candidate, false); ok {
			return true
		}
		if ratio_setting.HasConfiguredModelRatio(candidate) {
			return true
		}
		formatted := ratio_setting.FormatMatchingModelName(candidate)
		if _, ok := ratio_setting.GetDefaultModelRatioMap()[formatted]; ok {
			return true
		}
		if billing_setting.GetBillingMode(candidate) == billing_setting.BillingModeTieredExpr {
			if expr, ok := billing_setting.GetBillingExpr(candidate); ok && strings.TrimSpace(expr) != "" {
				return true
			}
		}
	}
	return false
}
