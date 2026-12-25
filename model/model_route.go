package model

import (
	"errors"
	"fmt"
	"hash/fnv"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/summmer121/spark-token/common"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// 模型路由：以「对外模型名」为主体，挂多个后端（渠道 + 上游模型），
// 按策略（负载均衡 / 主备 / 会话保持）选一个后端转发。
// 与渠道自带的 priority/weight 并存：路由命中时以路由为准。

const (
	RouteStrategyBalance  = "balance"
	RouteStrategyFailover = "failover"
	RouteStrategySticky   = "sticky"

	RouteTargetRolePrimary = "primary"
	RouteTargetRoleBackup  = "backup"

	// 主用连续失败多少次后降级到备用
	routeFailoverThreshold = 3
	// 降级持续时间（秒）
	routeFailoverCooldown = 60
	// 会话保持默认空闲超时（秒）
	routeDefaultStickyWindow = 1800
)

type ModelRoute struct {
	Id              int    `json:"id" gorm:"primaryKey"`
	Name            string `json:"name" gorm:"size:255;uniqueIndex"`
	Strategy        string `json:"strategy" gorm:"size:32;default:'balance'"`
	StickyWindow    int    `json:"sticky_window" gorm:"default:1800"`
	FailThreshold   int    `json:"fail_threshold" gorm:"default:3"`
	CooldownSeconds int    `json:"cooldown_seconds" gorm:"default:60"`
	Enabled         bool   `json:"enabled" gorm:"default:true;index"`
	Remark          string `json:"remark" gorm:"size:255;default:''"`
	// Groups 存储添加到哪些分组（逗号分隔）；GroupList 用于 API JSON 输出。
	Groups    string             `json:"-" gorm:"column:group_scope;size:255;default:''"`
	GroupList []string           `json:"groups" gorm:"-"`
	CreatedAt int64              `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt int64              `json:"updated_at" gorm:"bigint;default:0"`
	Targets   []ModelRouteTarget `json:"targets" gorm:"foreignKey:RouteId"`
}

// parseRouteGroupScope 解析路由分组列表，去空去重。
func parseRouteGroupScope(raw string) []string {
	seen := make(map[string]struct{})
	out := make([]string, 0)
	for _, item := range strings.Split(raw, ",") {
		group := strings.TrimSpace(item)
		if group == "" || group == "auto" {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		out = append(out, group)
	}
	return out
}

func sortedGroupNames(groups map[string]int) []string {
	names := make([]string, 0, len(groups))
	for name := range groups {
		if name == "auto" || name == "" {
			continue
		}
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// AllowsGroup 判断路由是否对指定分组开放；老数据未设置分组时默认跟随后端渠道分组。
func (route *ModelRoute) AllowsGroup(group string) bool {
	if route == nil {
		return false
	}
	selected := parseRouteGroupScope(route.Groups)
	if len(selected) == 0 {
		return true
	}
	group = strings.TrimSpace(group)
	if group == "" || group == "auto" {
		return true
	}
	for _, g := range selected {
		if g == group {
			return true
		}
	}
	return false
}

type ModelRouteTarget struct {
	Id            int    `json:"id" gorm:"primaryKey"`
	RouteId       int    `json:"route_id" gorm:"index"`
	ChannelId     int    `json:"channel_id" gorm:"index"`
	ChannelName   string `json:"channel_name" gorm:"-"`
	UpstreamModel string `json:"upstream_model" gorm:"size:255;default:''"`
	Role          string `json:"role" gorm:"size:16;default:'primary'"`
	Weight        int    `json:"weight" gorm:"default:0"`
	SortOrder     int    `json:"sort_order" gorm:"default:0"`
	Enabled       bool   `json:"enabled" gorm:"default:true"`
}

// ModelAlias 对外别名：别名与正式模型名等价，网关收到别名时改写。
type ModelAlias struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	Alias     string `json:"alias" gorm:"size:255;uniqueIndex"`
	ModelName string `json:"model_name" gorm:"size:255;index"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;default:0"`
}

// ---------- 缓存（低频变更，读多写少） ----------

type routeCacheEntry struct {
	route   *ModelRoute
	expires time.Time
}

var (
	routeCacheMu  sync.RWMutex
	routeCache    = map[string]routeCacheEntry{}
	routeCacheTTL = 30 * time.Second
)

func invalidateRouteCache() {
	routeCacheMu.Lock()
	routeCache = map[string]routeCacheEntry{}
	routeCacheMu.Unlock()
}

// ---------- 查询 ----------

func ListModelRoutes() ([]ModelRoute, error) {
	var routes []ModelRoute
	if err := DB.Order("id asc").Find(&routes).Error; err != nil {
		return nil, err
	}
	for i := range routes {
		var targets []ModelRouteTarget
		if err := DB.Where("route_id = ?", routes[i].Id).Order("sort_order asc, id asc").Find(&targets).Error; err != nil {
			return nil, err
		}
		fillTargetChannelNames(targets)
		routes[i].Targets = targets
		selected := parseRouteGroupScope(routes[i].Groups)
		if len(selected) == 0 {
			selected = sortedGroupNames(routeGroupChannels(DB, &routes[i]))
		}
		routes[i].GroupList = selected
	}
	return routes, nil
}

func fillTargetChannelNames(targets []ModelRouteTarget) {
	if len(targets) == 0 {
		return
	}
	ids := make([]int, 0, len(targets))
	for _, t := range targets {
		ids = append(ids, t.ChannelId)
	}
	var channels []Channel
	if err := DB.Select("id", "name").Where("id IN ?", ids).Find(&channels).Error; err != nil {
		return
	}
	nameByID := make(map[int]string, len(channels))
	for _, c := range channels {
		nameByID[c.Id] = c.Name
	}
	for i := range targets {
		targets[i].ChannelName = nameByID[targets[i].ChannelId]
	}
}

// GetModelRouteByName 带 30 秒缓存的按名查询，供网关选路使用。
func GetModelRouteByName(name string) (*ModelRoute, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, errors.New("模型名为空")
	}
	if DB == nil {
		return nil, gorm.ErrRecordNotFound
	}
	now := time.Now()
	routeCacheMu.RLock()
	if entry, ok := routeCache[name]; ok && entry.expires.After(now) {
		r := entry.route
		routeCacheMu.RUnlock()
		if r == nil {
			return nil, gorm.ErrRecordNotFound
		}
		return r, nil
	}
	routeCacheMu.RUnlock()

	var route ModelRoute
	err := DB.Where("name = ?", name).First(&route).Error
	if err != nil {
		routeCacheMu.Lock()
		routeCache[name] = routeCacheEntry{route: nil, expires: now.Add(routeCacheTTL)}
		routeCacheMu.Unlock()
		return nil, err
	}
	var targets []ModelRouteTarget
	if err := DB.Where("route_id = ?", route.Id).Order("sort_order asc, id asc").Find(&targets).Error; err != nil {
		return nil, err
	}
	route.Targets = targets
	selected := parseRouteGroupScope(route.Groups)
	if len(selected) == 0 {
		selected = sortedGroupNames(routeGroupChannels(DB, &route))
	}
	route.GroupList = selected

	routeCacheMu.Lock()
	routeCache[name] = routeCacheEntry{route: &route, expires: now.Add(routeCacheTTL)}
	routeCacheMu.Unlock()
	return &route, nil
}

func SaveModelRoute(route *ModelRoute) error {
	if strings.TrimSpace(route.Name) == "" {
		return errors.New("模型名不能为空")
	}
	switch route.Strategy {
	case RouteStrategyBalance, RouteStrategyFailover, RouteStrategySticky:
	default:
		return errors.New("策略不合法")
	}
	if route.Strategy == RouteStrategyFailover && len(route.Targets) > 0 {
		primaries := 0
		for _, target := range route.Targets {
			if target.Role != RouteTargetRoleBackup {
				primaries++
			}
		}
		if primaries > 1 {
			return errors.New("主备模式下只能有一个主用后端")
		}
		if primaries == 0 {
			return errors.New("主备模式下必须指定一个主用后端")
		}
	}
	if route.StickyWindow <= 0 {
		route.StickyWindow = routeDefaultStickyWindow
	}
	if route.FailThreshold <= 0 {
		route.FailThreshold = routeFailoverThreshold
	}
	if route.CooldownSeconds <= 0 {
		route.CooldownSeconds = routeFailoverCooldown
	}
	if route.FailThreshold < 1 || route.FailThreshold > 100 {
		return errors.New("失败阈值需在 1-100 之间")
	}
	if route.CooldownSeconds < 1 || route.CooldownSeconds > 86400 {
		return errors.New("冷却时长需在 1-86400 秒之间")
	}
	if len(route.Targets) == 0 {
		return errors.New("至少需要配置一个后端")
	}
	enabledTargets := 0
	coveredGroups := make(map[string]int)
	for i := range route.Targets {
		t := &route.Targets[i]
		t.UpstreamModel = strings.TrimSpace(t.UpstreamModel)
		if t.ChannelId <= 0 {
			return fmt.Errorf("第 %d 个后端未选择渠道", i+1)
		}
		if t.UpstreamModel == "" {
			return fmt.Errorf("第 %d 个后端未填写上游模型", i+1)
		}
		var channel Channel
		if err := DB.Select("id", "status", "\"group\"").Where("id = ?", t.ChannelId).First(&channel).Error; err != nil {
			return fmt.Errorf("第 %d 个后端渠道不存在", i+1)
		}
		if t.Enabled {
			if channel.Status != common.ChannelStatusEnabled {
				return fmt.Errorf("第 %d 个后端渠道未启用", i+1)
			}
			enabledTargets++
			for _, g := range channelGroupNames(&channel) {
				if _, ok := coveredGroups[g]; !ok {
					coveredGroups[g] = channel.Id
				}
			}
		}
	}
	if enabledTargets == 0 {
		return errors.New("至少需要一个启用的后端")
	}
	selectedGroups := parseRouteGroupScope(route.Groups)
	if len(selectedGroups) == 0 {
		// 未显式设置时保持兼容：默认跟随后端渠道所在分组。
		// 显式设置时以路由分组为唯一访问授权，不再要求后端渠道属于这些分组。
		selectedGroups = sortedGroupNames(coveredGroups)
	}
	route.Groups = strings.Join(selectedGroups, ",")
	route.GroupList = selectedGroups
	now := time.Now().Unix()
	err := DB.Transaction(func(tx *gorm.DB) error {
		var exist ModelRoute
		if route.Id > 0 {
			if err := tx.Where("id = ?", route.Id).First(&exist).Error; err != nil {
				return err
			}
			// 名字不能和别的路由重复
			var dup int64
			if err := tx.Model(&ModelRoute{}).Where("name = ? AND id <> ?", route.Name, route.Id).Count(&dup).Error; err != nil {
				return err
			}
			if dup > 0 {
				return errors.New("该模型名已有路由")
			}
			if exist.Name != "" && exist.Name != route.Name {
				if err := tx.Model(&ModelAlias{}).Where("model_name = ?", exist.Name).Update("model_name", route.Name).Error; err != nil {
					return err
				}
			}
			route.CreatedAt = exist.CreatedAt
			route.UpdatedAt = now
			if err := tx.Model(&ModelRoute{}).Where("id = ?", route.Id).Updates(map[string]any{
				"name":             route.Name,
				"strategy":         route.Strategy,
				"sticky_window":    route.StickyWindow,
				"fail_threshold":   route.FailThreshold,
				"cooldown_seconds": route.CooldownSeconds,
				"enabled":          route.Enabled,
				"remark":           route.Remark,
				"group_scope":      route.Groups,
				"updated_at":       now,
			}).Error; err != nil {
				return err
			}
		} else {
			var dup int64
			if err := tx.Model(&ModelRoute{}).Where("name = ?", route.Name).Count(&dup).Error; err != nil {
				return err
			}
			if dup > 0 {
				return errors.New("该模型名已有路由")
			}
			route.CreatedAt = now
			route.UpdatedAt = now
			if err := tx.Create(route).Error; err != nil {
				return err
			}
		}
		if err := tx.Where("route_id = ?", route.Id).Delete(&ModelRouteTarget{}).Error; err != nil {
			return err
		}
		for i := range route.Targets {
			t := &route.Targets[i]
			t.Id = 0
			t.RouteId = route.Id
			if t.Role != RouteTargetRoleBackup {
				t.Role = RouteTargetRolePrimary
			}
			// 持久化时按后端数组顺序重排，保证拖拽后的顺序（尤其是备用顺序）生效
			t.SortOrder = i + 1
			if err := tx.Create(t).Error; err != nil {
				return err
			}
		}
		return syncRouteAbility(tx, route)
	})
	if err == nil {
		invalidateRouteCache()
	}
	return err
}

func DeleteModelRoute(id int) error {
	err := DB.Transaction(func(tx *gorm.DB) error {
		var route ModelRoute
		if err := tx.Where("id = ?", id).First(&route).Error; err == nil && route.Name != "" {
			if err := tx.Where("route_id = ?", route.Id).Delete(&Ability{}).Error; err != nil {
				return err
			}
			var aliases []ModelAlias
			if err := tx.Where("model_name = ?", route.Name).Find(&aliases).Error; err != nil {
				return err
			}
			for _, alias := range aliases {
				if err := tx.Where("alias_id = ?", alias.Id).Delete(&Ability{}).Error; err != nil {
					return err
				}
			}
			if len(aliases) > 0 {
				if err := tx.Where("model_name = ?", route.Name).Delete(&ModelAlias{}).Error; err != nil {
					return err
				}
			}
		}
		if err := tx.Where("route_id = ?", id).Delete(&ModelRouteTarget{}).Error; err != nil {
			return err
		}
		return tx.Delete(&ModelRoute{}, id).Error
	})
	if err == nil {
		invalidateRouteCache()
	}
	return err
}

func SetModelRouteEnabled(id int, enabled bool) error {
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&ModelRoute{}).Where("id = ?", id).Updates(map[string]any{
			"enabled":    enabled,
			"updated_at": time.Now().Unix(),
		}).Error; err != nil {
			return err
		}
		var route ModelRoute
		if err := tx.Where("id = ?", id).First(&route).Error; err != nil {
			return err
		}
		if err := tx.Where("route_id = ?", id).Order("sort_order asc, id asc").Find(&route.Targets).Error; err != nil {
			return err
		}
		route.Enabled = enabled
		return syncRouteAbility(tx, &route)
	})
	if err == nil {
		invalidateRouteCache()
	}
	return err
}

// syncRouteAbility 让路由名在平台里表现为「已有渠道的模型」，
// 这样分组校验、/v1/models、日志都能识别；真正的选路仍由路由策略决定。
// routeGroupChannels resolves a route's enabled target channels to one channel
// per channel group. Route/alias ability rows are owned via route_id/alias_id,
// so syncing never deletes a real model's own channel abilities.
func channelGroupNames(channel *Channel) []string {
	if channel == nil {
		return nil
	}
	groups := channel.GetGroups()
	if len(groups) == 0 {
		return []string{"default"}
	}
	return groups
}

func routeGroupChannels(tx *gorm.DB, route *ModelRoute) map[string]int {
	result := make(map[string]int)
	if route == nil || !route.Enabled {
		return result
	}
	for _, t := range route.Targets {
		if !t.Enabled || t.ChannelId <= 0 {
			continue
		}
		var channel Channel
		if err := tx.Select("id", "status", "\"group\"").Where("id = ?", t.ChannelId).First(&channel).Error; err != nil {
			continue
		}
		if channel.Status != common.ChannelStatusEnabled {
			continue
		}
		for _, group := range channelGroupNames(&channel) {
			if group == "" {
				continue
			}
			if _, exists := result[group]; !exists {
				result[group] = channel.Id
			}
		}
	}
	return result
}

// firstEnabledRouteChannelID 返回路由第一个启用且渠道状态启用的目标渠道，
// 作为路由 ability 行的占位渠道；真正的后端顺序仍由路由策略决定。
func firstEnabledRouteChannelID(tx *gorm.DB, route *ModelRoute) int {
	if route == nil || !route.Enabled {
		return 0
	}
	for _, t := range route.Targets {
		if !t.Enabled || t.ChannelId <= 0 {
			continue
		}
		var channel Channel
		if err := tx.Select("id", "status").Where("id = ?", t.ChannelId).First(&channel).Error; err != nil {
			continue
		}
		if channel.Status == common.ChannelStatusEnabled {
			return channel.Id
		}
	}
	return 0
}

// routeSelectedGroupChannels 生成路由分组 -> 占位渠道 ID 的映射。
// 路由分组独立于后端渠道分组：只要路由显式加入了分组，就在该分组发布路由名，
// 后端渠道本身属于哪个分组不影响路由内部顺序调用；老数据未设置分组时保留旧逻辑。
func routeSelectedGroupChannels(tx *gorm.DB, route *ModelRoute) map[string]int {
	if route == nil || !route.Enabled {
		return map[string]int{}
	}
	selected := parseRouteGroupScope(route.Groups)
	if len(selected) == 0 {
		return routeGroupChannels(tx, route)
	}
	placeholder := firstEnabledRouteChannelID(tx, route)
	if placeholder <= 0 {
		return map[string]int{}
	}
	result := make(map[string]int, len(selected))
	for _, group := range selected {
		result[group] = placeholder
	}
	return result
}

func syncRouteAbility(tx *gorm.DB, route *ModelRoute) error {
	if route == nil {
		return nil
	}
	if route.Id > 0 {
		if err := tx.Where("route_id = ?", route.Id).Delete(&Ability{}).Error; err != nil {
			return err
		}
	}
	if route.Name != "" {
		if err := syncAliasesForRoute(tx, route); err != nil {
			return err
		}
	}
	if route.Name == "" || !route.Enabled || len(route.Targets) == 0 {
		return nil
	}
	groupChannels := routeSelectedGroupChannels(tx, route)
	if len(groupChannels) == 0 {
		return nil
	}
	zero := int64(0)
	for group, channelID := range groupChannels {
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&Ability{
			Group:     group,
			Model:     route.Name,
			ChannelId: channelID,
			Enabled:   true,
			Priority:  &zero,
			Weight:    0,
			RouteId:   route.Id,
		}).Error; err != nil {
			return err
		}
	}
	return nil
}

// syncAliasesForRoute refreshes every alias that points at this route, including
// clearing its abilities when the route is disabled.
func syncAliasesForRoute(tx *gorm.DB, route *ModelRoute) error {
	if route == nil || route.Name == "" {
		return nil
	}
	var aliases []ModelAlias
	if err := tx.Where("model_name = ?", route.Name).Find(&aliases).Error; err != nil {
		return err
	}
	for _, alias := range aliases {
		if err := syncAliasAbilityWithRoute(tx, alias.Id, alias.Alias, alias.ModelName, route); err != nil {
			return err
		}
	}
	return nil
}

func syncAliasAbility(tx *gorm.DB, aliasId int, alias string, modelName string) error {
	return syncAliasAbilityWithRoute(tx, aliasId, alias, modelName, nil)
}

func syncAliasAbilityWithRoute(tx *gorm.DB, aliasId int, alias string, modelName string, route *ModelRoute) error {
	if aliasId > 0 {
		if err := tx.Where("alias_id = ?", aliasId).Delete(&Ability{}).Error; err != nil {
			return err
		}
	}
	if alias == "" || modelName == "" {
		return nil
	}
	if route == nil {
		if r, err := GetModelRouteByName(ResolveModelAlias(modelName)); err == nil && r != nil {
			route = r
		}
	}
	groupChannels := make(map[string]int)
	if route != nil {
		if !route.Enabled {
			return nil
		}
		groupChannels = routeSelectedGroupChannels(tx, route)
	} else {
		var abilities []Ability
		if err := tx.Where("model = ? AND enabled = ? AND route_id = 0 AND alias_id = 0", modelName, true).
			Order("priority desc, weight desc, channel_id asc").Find(&abilities).Error; err != nil {
			return err
		}
		for _, ability := range abilities {
			if _, ok := groupChannels[ability.Group]; !ok {
				groupChannels[ability.Group] = ability.ChannelId
			}
		}
	}
	if len(groupChannels) == 0 {
		return nil
	}
	zero := int64(0)
	for group, channelID := range groupChannels {
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&Ability{
			Group:     group,
			Model:     alias,
			ChannelId: channelID,
			Enabled:   true,
			Priority:  &zero,
			Weight:    0,
			AliasId:   aliasId,
		}).Error; err != nil {
			return err
		}
	}
	return nil
}

// ---------- 别名 ----------

func ListModelAliases() ([]ModelAlias, error) {
	var items []ModelAlias
	err := DB.Order("id asc").Find(&items).Error
	return items, err
}

func SaveModelAlias(item *ModelAlias) error {
	item.Alias = strings.TrimSpace(item.Alias)
	item.ModelName = strings.TrimSpace(item.ModelName)
	if item.Alias == "" || item.ModelName == "" {
		return errors.New("别名和模型名都不能为空")
	}
	if item.Alias == item.ModelName {
		return errors.New("别名不能和模型名相同")
	}
	var exist ModelAlias
	if err := DB.Where("alias = ?", item.Alias).First(&exist).Error; err == nil {
		// 同名别名：原地更新指向，不报错
		item.Id = exist.Id
		if uErr := DB.Model(&ModelAlias{}).Where("id = ?", exist.Id).Updates(map[string]any{
			"model_name": item.ModelName,
		}).Error; uErr != nil {
			return uErr
		}
		if syncErr := syncAliasAbility(DB, item.Id, item.Alias, item.ModelName); syncErr != nil {
			return syncErr
		}
		invalidateAliasCache()
		return nil
	}
	item.CreatedAt = time.Now().Unix()
	if item.Id > 0 {
		if err := DB.Model(&ModelAlias{}).Where("id = ?", item.Id).Updates(map[string]any{
			"alias":      item.Alias,
			"model_name": item.ModelName,
		}).Error; err != nil {
			return err
		}
		if err := syncAliasAbility(DB, item.Id, item.Alias, item.ModelName); err != nil {
			return err
		}
		invalidateAliasCache()
		return nil
	}
	if err := DB.Create(item).Error; err != nil {
		return err
	}
	if err := syncAliasAbility(DB, item.Id, item.Alias, item.ModelName); err != nil {
		return err
	}
	invalidateAliasCache()
	return nil
}

func DeleteModelAlias(id int) error {
	var item ModelAlias
	if err := DB.Where("id = ?", id).First(&item).Error; err == nil && item.Alias != "" {
		_ = DB.Where("alias_id = ?", item.Id).Delete(&Ability{}).Error
	}
	err := DB.Delete(&ModelAlias{}, id).Error
	if err == nil {
		invalidateAliasCache()
	}
	return err
}

func invalidateAliasCache() {
	aliasCacheMu.Lock()
	aliasCache = nil
	aliasExpires = time.Time{}
	aliasCacheMu.Unlock()
}

var (
	aliasCacheMu sync.RWMutex
	aliasCache   map[string]string
	aliasExpires time.Time
)

// ResolveModelAlias 把别名改写成正式模型名；没有别名时原样返回。
func ResolveModelAlias(name string) string {
	name = strings.TrimSpace(name)
	if name == "" || DB == nil {
		return name
	}
	now := time.Now()
	aliasCacheMu.RLock()
	if aliasCache != nil && aliasExpires.After(now) {
		if v, ok := aliasCache[name]; ok {
			aliasCacheMu.RUnlock()
			return v
		}
		aliasCacheMu.RUnlock()
		return name
	}
	aliasCacheMu.RUnlock()

	var items []ModelAlias
	if err := DB.Find(&items).Error; err != nil {
		return name
	}
	m := make(map[string]string, len(items))
	for _, it := range items {
		m[it.Alias] = it.ModelName
	}
	aliasCacheMu.Lock()
	aliasCache = m
	aliasExpires = now.Add(60 * time.Second)
	aliasCacheMu.Unlock()
	if v, ok := m[name]; ok {
		return v
	}
	return name
}

// ---------- 选后端 ----------

// PickRouteTarget 依据策略挑一个后端；返回 nil 表示无可用后端。
func PickRouteTarget(route *ModelRoute, stickyKey string, sessionHash string) *ModelRouteTarget {
	ordered := OrderedRouteTargets(route, stickyKey, sessionHash)
	if len(ordered) == 0 {
		return nil
	}
	first := ordered[0]
	return &first
}

// OrderedRouteTargets 返回按策略排好序的后端列表：
// 第一个是首选，后面是重试时依次尝试的兜底，避免反复打到同一个坏后端。
func OrderedRouteTargets(route *ModelRoute, stickyKey string, sessionHash string) []ModelRouteTarget {
	return OrderedRouteTargetsWithRequest(route, stickyKey, sessionHash, "")
}

// OrderedRouteTargetsWithRequest behaves like OrderedRouteTargets and tags
// cooldown/probe trigger events with the current request id.
func OrderedRouteTargetsWithRequest(route *ModelRoute, stickyKey string, sessionHash string, requestId string) []ModelRouteTarget {
	if route == nil || len(route.Targets) == 0 {
		return nil
	}
	enabled := make([]ModelRouteTarget, 0, len(route.Targets))
	for _, t := range route.Targets {
		if t.Enabled && t.ChannelId > 0 {
			enabled = append(enabled, t)
		}
	}
	if len(enabled) == 0 {
		return nil
	}
	// 未降级的排前面，降级的放最后兜底
	healthy := make([]ModelRouteTarget, 0, len(enabled))
	degraded := make([]ModelRouteTarget, 0)
	for _, t := range enabled {
		if routeTargetDegraded(t.Id, requestId) {
			degraded = append(degraded, t)
		} else {
			healthy = append(healthy, t)
		}
	}
	pool := append(healthy, degraded...)
	key := stickyKey
	if key == "" {
		key = sessionHash
	}

	switch route.Strategy {
	case RouteStrategyFailover:
		// 主备：健康主用 → 健康备用 → 降级主用 → 降级备用
		// 降级的主用必须排在健康备用之后，否则主用挂掉后永远切不到备用。
		healthyPrimary := filterByRole(healthy, RouteTargetRolePrimary)
		healthyBackup := filterByRole(healthy, RouteTargetRoleBackup)
		// 备用严格按 sort_order 顺序依次兜底，不做按 key 轮转。
		ordered := make([]ModelRouteTarget, 0, len(pool))
		ordered = append(ordered, healthyPrimary...)
		ordered = append(ordered, healthyBackup...)
		ordered = append(ordered, filterByRole(degraded, RouteTargetRolePrimary)...)
		ordered = append(ordered, filterByRole(degraded, RouteTargetRoleBackup)...)
		return ordered
	default: // balance / sticky（粘性已是默认行为）
		if key == "" {
			first := pickWeighted(pool)
			if first == nil {
				return pool
			}
			ordered := []ModelRouteTarget{*first}
			for _, t := range pool {
				if t.Id == first.Id && t.ChannelId == first.ChannelId {
					continue
				}
				ordered = append(ordered, t)
			}
			return ordered
		}
		first := pickWeightedByKey(key, pool)
		if first == nil {
			return pool
		}
		ordered := []ModelRouteTarget{*first}
		for _, t := range pool {
			if t.Id == first.Id && t.ChannelId == first.ChannelId {
				continue
			}
			ordered = append(ordered, t)
		}
		return ordered
	}
}

// rotateByKey 按 key 做确定性轮转，保证同一 key 稳定命中同一个后端。
func rotateByKey(list []ModelRouteTarget, key string) []ModelRouteTarget {
	if len(list) <= 1 || key == "" {
		return list
	}
	offset := hashIndex(key, len(list))
	out := make([]ModelRouteTarget, 0, len(list))
	out = append(out, list[offset:]...)
	out = append(out, list[:offset]...)
	return out
}

func filterByRole(targets []ModelRouteTarget, role string) []ModelRouteTarget {
	out := make([]ModelRouteTarget, 0, len(targets))
	for _, t := range targets {
		r := t.Role
		if r == "" {
			r = RouteTargetRolePrimary
		}
		if r == role {
			out = append(out, t)
		}
	}
	return out
}

// pickWeightedByKey 用 key 做确定性映射，同时尊重权重比例。
func pickWeightedByKey(key string, targets []ModelRouteTarget) *ModelRouteTarget {
	total := 0
	for _, t := range targets {
		if t.Weight > 0 {
			total += t.Weight
		}
	}
	if total <= 0 {
		idx := hashIndex(key, len(targets))
		return &targets[idx]
	}
	n := hashIndex(key, total) + 1
	sum := 0
	for i := range targets {
		w := targets[i].Weight
		if w <= 0 {
			continue
		}
		sum += w
		if n <= sum {
			return &targets[i]
		}
	}
	return &targets[0]
}

func pickWeighted(targets []ModelRouteTarget) *ModelRouteTarget {
	total := 0
	for _, t := range targets {
		if t.Weight > 0 {
			total += t.Weight
		}
	}
	if total <= 0 {
		idx := hashIndex(time.Now().Format("20060102150405.000000"), len(targets))
		return &targets[idx]
	}
	n := int(time.Now().UnixNano()%int64(total)) + 1
	sum := 0
	for i := range targets {
		w := targets[i].Weight
		if w <= 0 {
			continue
		}
		sum += w
		if n <= sum {
			return &targets[i]
		}
	}
	return &targets[0]
}

func hashIndex(key string, mod int) int {
	if mod <= 1 {
		return 0
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(key))
	return int(h.Sum32() % uint32(mod))
}

func bucketOf(key string, window int) string {
	if window <= 0 {
		window = routeDefaultStickyWindow
	}
	return time.Now().Truncate(time.Duration(window) * time.Second).Format("20060102150405")
}

// ---------- 失败降级（内存态，重启清零） ----------

type degradeState struct {
	fails     int
	untilUnix int64
	// halfOpen is set when the cooldown has expired. The next failure then
	// immediately re-enters cooldown (effective threshold 1); a success clears
	// the state and restores the configured threshold.
	halfOpen     bool
	bypassLogged bool
	meta         RouteTargetEventMeta
	threshold    int
	cooldown     int
}

func (route *ModelRoute) EffectiveFailThreshold() int {
	if route == nil || route.FailThreshold <= 0 {
		return routeFailoverThreshold
	}
	return route.FailThreshold
}

func (route *ModelRoute) EffectiveCooldownSeconds() int {
	if route == nil || route.CooldownSeconds <= 0 {
		return routeFailoverCooldown
	}
	return route.CooldownSeconds
}

var (
	degradeMu sync.RWMutex
	degrade   = map[int]*degradeState{}
)

func routeTargetDegraded(targetId int, requestId string) bool {
	now := time.Now().Unix()
	var expiredEvent *ModelRouteLog
	degradeMu.Lock()
	st, ok := degrade[targetId]
	if !ok {
		degradeMu.Unlock()
		return false
	}
	if st.untilUnix > now {
		degradeMu.Unlock()
		return true
	}
	if st.untilUnix > 0 {
		// 冷却结束：进入半开状态，保留状态让下一次失败按阈值 1 立即再次冷却。
		st.untilUnix = 0
		st.halfOpen = true
		if st.meta.RouteId > 0 {
			threshold := st.threshold
			if threshold <= 0 {
				threshold = routeFailoverThreshold
			}
			cooldown := st.cooldown
			if cooldown <= 0 {
				cooldown = routeFailoverCooldown
			}
			if requestId == "" {
				requestId = st.meta.RequestId
			}
			expiredEvent = &ModelRouteLog{
				RequestId:      requestId,
				RouteId:        st.meta.RouteId,
				RouteName:      st.meta.RouteName,
				TargetId:       st.meta.TargetId,
				Role:           st.meta.Role,
				ChannelId:      st.meta.ChannelId,
				ChannelName:    st.meta.ChannelName,
				UpstreamModel:  st.meta.UpstreamModel,
				Event:          "cooldown_expired",
				Level:          "info",
				FailCount:      0,
				Threshold:      threshold,
				CooldownSecond: cooldown,
				Message: fmt.Sprintf("冷却 %d 秒结束，下一次请求将试探%s（%s）；试探失败会立即再次冷却，成功则恢复正常阈值 %d 次",
					cooldown,
					routeRoleLabel(st.meta.Role),
					routeBackendLabel(st.meta.ChannelName, st.meta.UpstreamModel),
					threshold,
				),
			}
		}
	}
	degradeMu.Unlock()
	if expiredEvent != nil {
		RecordModelRouteEvent(expiredEvent)
	}
	return false
}

// RouteTargetCooling reports whether a target is currently in cooldown.
func RouteTargetCooling(targetId int) bool {
	if targetId <= 0 {
		return false
	}
	now := time.Now().Unix()
	degradeMu.Lock()
	defer degradeMu.Unlock()
	st, ok := degrade[targetId]
	return ok && st.untilUnix > now
}

// TryMarkRouteTargetCooldownBypass returns true once per cooldown period so a
// request served directly by backup is recorded without flooding the log.
func TryMarkRouteTargetCooldownBypass(targetId int) bool {
	if targetId <= 0 {
		return false
	}
	now := time.Now().Unix()
	degradeMu.Lock()
	defer degradeMu.Unlock()
	st, ok := degrade[targetId]
	if !ok || st.untilUnix <= now || st.bypassLogged {
		return false
	}
	st.bypassLogged = true
	return true
}

// RecordRouteTargetFailure 记录一次失败；达到阈值则降级一段时间。
// 冷却结束后的第一次失败（halfOpen）立即再次进入冷却，等效阈值 1；
// 成功后由 RecordRouteTargetSuccess 清除状态，恢复正常阈值。
func RecordRouteTargetFailure(targetId int, threshold int, cooldownSeconds int, meta RouteTargetEventMeta, statusCode int, errorCode string, errorMessage string) {
	if targetId <= 0 {
		return
	}
	if threshold <= 0 {
		threshold = routeFailoverThreshold
	}
	if cooldownSeconds <= 0 {
		cooldownSeconds = routeFailoverCooldown
	}
	if meta.TargetId == 0 {
		meta.TargetId = targetId
	}
	now := time.Now().Unix()
	errorBrief := routeErrorBrief(statusCode, errorCode, errorMessage)
	errorText := truncateRouteLogText(errorMessage, 500)
	var events []*ModelRouteLog
	degradeMu.Lock()
	st, ok := degrade[targetId]
	if !ok {
		st = &degradeState{}
		degrade[targetId] = st
	}
	if meta.RouteId == 0 {
		meta = st.meta
	}
	if meta.ChannelName == "" {
		meta.ChannelName = st.meta.ChannelName
	}
	if meta.UpstreamModel == "" {
		meta.UpstreamModel = st.meta.UpstreamModel
	}
	if meta.Role == "" {
		meta.Role = st.meta.Role
	}
	st.meta = meta
	st.threshold = threshold
	st.cooldown = cooldownSeconds
	if st.halfOpen {
		st.halfOpen = false
		st.bypassLogged = false
		st.fails = 0
		st.untilUnix = now + int64(cooldownSeconds)
		if meta.RouteId > 0 {
			events = append(events, &ModelRouteLog{
				RouteId:        meta.RouteId,
				RouteName:      meta.RouteName,
				TargetId:       targetId,
				Role:           meta.Role,
				ChannelId:      meta.ChannelId,
				ChannelName:    meta.ChannelName,
				UpstreamModel:  meta.UpstreamModel,
				Event:          "probe_failed",
				Level:          "error",
				FailCount:      1,
				Threshold:      1,
				CooldownSecond: cooldownSeconds,
				StatusCode:     statusCode,
				ErrorCode:      errorCode,
				ErrorMessage:   errorText,
				Message: fmt.Sprintf("冷却后试探失败（%s），立即再次进入冷却 %d 秒（%s %s）",
					errorBrief,
					cooldownSeconds,
					routeRoleLabel(meta.Role),
					routeBackendLabel(meta.ChannelName, meta.UpstreamModel),
				),
			})
		}
	} else {
		st.fails++
		if st.fails >= threshold {
			count := st.fails
			st.fails = 0
			st.halfOpen = false
			st.bypassLogged = false
			st.untilUnix = now + int64(cooldownSeconds)
			if meta.RouteId > 0 {
				events = append(events, &ModelRouteLog{
					RouteId:        meta.RouteId,
					RouteName:      meta.RouteName,
					TargetId:       targetId,
					Role:           meta.Role,
					ChannelId:      meta.ChannelId,
					ChannelName:    meta.ChannelName,
					UpstreamModel:  meta.UpstreamModel,
					Event:          "degraded",
					Level:          "error",
					FailCount:      count,
					Threshold:      threshold,
					CooldownSecond: cooldownSeconds,
					StatusCode:     statusCode,
					ErrorCode:      errorCode,
					ErrorMessage:   errorText,
					Message: fmt.Sprintf("累计失败达到阈值 %d/%d（%s），进入冷却 %d 秒（%s %s）",
						count,
						threshold,
						errorBrief,
						cooldownSeconds,
						routeRoleLabel(meta.Role),
						routeBackendLabel(meta.ChannelName, meta.UpstreamModel),
					),
				})
			}
		} else {
			if meta.RouteId > 0 {
				events = append(events, &ModelRouteLog{
					RouteId:        meta.RouteId,
					RouteName:      meta.RouteName,
					TargetId:       targetId,
					Role:           meta.Role,
					ChannelId:      meta.ChannelId,
					ChannelName:    meta.ChannelName,
					UpstreamModel:  meta.UpstreamModel,
					Event:          "failure",
					Level:          "warn",
					FailCount:      st.fails,
					Threshold:      threshold,
					CooldownSecond: cooldownSeconds,
					StatusCode:     statusCode,
					ErrorCode:      errorCode,
					ErrorMessage:   errorText,
					Message: fmt.Sprintf("调用失败（%s），累计失败 %d/%d，尚未进入冷却（%s %s）",
						errorBrief,
						st.fails,
						threshold,
						routeRoleLabel(meta.Role),
						routeBackendLabel(meta.ChannelName, meta.UpstreamModel),
					),
				})
			}
		}
	}
	degradeMu.Unlock()
	for _, event := range events {
		if event.RequestId == "" {
			event.RequestId = meta.RequestId
		}
		RecordModelRouteEvent(event)
	}
}

// RecordRouteTargetSuccess 成功即清零失败计数，并解除降级。
func RecordRouteTargetSuccess(targetId int, meta RouteTargetEventMeta) {
	if targetId <= 0 {
		return
	}
	var event *ModelRouteLog
	degradeMu.Lock()
	st, ok := degrade[targetId]
	if ok {
		if st.meta.RouteId > 0 {
			threshold := st.threshold
			if threshold <= 0 {
				threshold = routeFailoverThreshold
			}
			message := fmt.Sprintf("调用成功，失败计数清零（%s %s）",
				routeRoleLabel(st.meta.Role),
				routeBackendLabel(st.meta.ChannelName, st.meta.UpstreamModel),
			)
			if st.halfOpen {
				message = fmt.Sprintf("冷却后试探成功，失败计数清零，恢复正常阈值规则 %d 次（%s %s）",
					threshold,
					routeRoleLabel(st.meta.Role),
					routeBackendLabel(st.meta.ChannelName, st.meta.UpstreamModel),
				)
			} else if st.untilUnix > 0 {
				message = fmt.Sprintf("后端调用成功，解除冷却，恢复正常阈值规则 %d 次（%s %s）",
					threshold,
					routeRoleLabel(st.meta.Role),
					routeBackendLabel(st.meta.ChannelName, st.meta.UpstreamModel),
				)
			}
			requestId := meta.RequestId
			if requestId == "" {
				requestId = st.meta.RequestId
			}
			event = &ModelRouteLog{
				RequestId:     requestId,
				RouteId:       st.meta.RouteId,
				RouteName:     st.meta.RouteName,
				TargetId:      targetId,
				Role:          st.meta.Role,
				ChannelId:     st.meta.ChannelId,
				ChannelName:   st.meta.ChannelName,
				UpstreamModel: st.meta.UpstreamModel,
				Event:         "recovered",
				Level:         "info",
				Threshold:     threshold,
				FailCount:     0,
				Message:       message,
			}
		}
		delete(degrade, targetId)
	}
	degradeMu.Unlock()
	if event != nil {
		RecordModelRouteEvent(event)
	}
}
