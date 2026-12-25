package model

import (
	"strings"

	"github.com/summmer121/spark-token/common"
)

// followChannelModelMapping walks one channel's mapping the same way
// ModelMappedHelper does: visited-set cycle detection, self-map stops at
// the current hop, a non-self cycle is reported to the caller.
func followChannelModelMapping(modelMap map[string]string, start string) (string, bool) {
	current := start
	visited := map[string]bool{current: true}
	for {
		mapped, exists := modelMap[current]
		if !exists || mapped == "" {
			return current, false
		}
		if visited[mapped] {
			if mapped == current {
				return current, false
			}
			return "", true
		}
		visited[mapped] = true
		current = mapped
	}
}

// ResolveUpstreamModel applies a channel's model_mapping chain to name and
// returns the final upstream model name. Cycles and empty mappings keep name.
func (channel *Channel) ResolveUpstreamModel(name string) string {
	name = strings.TrimSpace(name)
	if channel == nil || name == "" {
		return name
	}
	raw := strings.TrimSpace(channel.GetModelMapping())
	if raw == "" || raw == "{}" {
		return name
	}
	var mapping map[string]string
	if err := common.UnmarshalJsonStr(raw, &mapping); err != nil || len(mapping) == 0 {
		return name
	}
	resolved, cycle := followChannelModelMapping(mapping, name)
	if cycle || resolved == "" {
		return name
	}
	return resolved
}
