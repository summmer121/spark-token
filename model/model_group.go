package model

import (
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/summmer121/spark-token/setting/ratio_setting"

	"gorm.io/gorm"
)

// ModelGroup 独立分组实体：声明「该分组包含哪些模型」。
// 与渠道自带的 group 解耦，让分组可以独立创建/编辑模型归属，
// 而不是只能从渠道的 group×models 反推。
type ModelGroup struct {
	Id          int    `json:"id" gorm:"primaryKey"`
	Name        string `json:"name" gorm:"size:64;uniqueIndex;not null"`
	Description string `json:"description" gorm:"size:255;default:''"`
	// Models 存储该分组归属的模型ID（逗号分隔）；ModelList 用于 API JSON 输出。
	Models    string   `json:"-" gorm:"type:text"`
	ModelList []string `json:"models" gorm:"-"`
	SortOrder int      `json:"sort_order" gorm:"default:0"`
	CreatedAt int64    `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt int64    `json:"updated_at" gorm:"bigint;default:0"`
}

// parseModelGroupList 解析模型列表，去空去重。
func parseModelGroupList(raw string) []string {
	seen := make(map[string]struct{})
	out := make([]string, 0)
	for _, item := range strings.Split(raw, ",") {
		modelName := strings.TrimSpace(item)
		if modelName == "" {
			continue
		}
		if _, ok := seen[modelName]; ok {
			continue
		}
		seen[modelName] = struct{}{}
		out = append(out, modelName)
	}
	return out
}

func ListModelGroups() ([]ModelGroup, error) {
	var groups []ModelGroup
	if err := DB.Order("sort_order asc, id asc").Find(&groups).Error; err != nil {
		return nil, err
	}
	for i := range groups {
		groups[i].ModelList = parseModelGroupList(groups[i].Models)
	}
	return groups, nil
}

func SaveModelGroup(group *ModelGroup) error {
	group.Name = strings.TrimSpace(group.Name)
	if group.Name == "" {
		return errors.New("分组名称不能为空")
	}
	group.ModelList = parseModelGroupList(strings.Join(group.ModelList, ","))
	group.Models = strings.Join(group.ModelList, ",")
	now := time.Now().Unix()
	if group.SortOrder <= 0 {
		group.SortOrder = 0
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var exist ModelGroup
		if group.Id > 0 {
			if err := tx.Where("id = ?", group.Id).First(&exist).Error; err != nil {
				return err
			}
			var dup int64
			if err := tx.Model(&ModelGroup{}).Where("name = ? AND id <> ?", group.Name, group.Id).Count(&dup).Error; err != nil {
				return err
			}
			if dup > 0 {
				return errors.New("分组名称已存在")
			}
			group.CreatedAt = exist.CreatedAt
			group.UpdatedAt = now
			if err := tx.Model(&ModelGroup{}).Where("id = ?", group.Id).Updates(map[string]any{
				"name":        group.Name,
				"description": group.Description,
				"models":      group.Models,
				"sort_order":  group.SortOrder,
				"updated_at":  now,
			}).Error; err != nil {
				return err
			}
		} else {
			var dup int64
			if err := tx.Model(&ModelGroup{}).Where("name = ?", group.Name).Count(&dup).Error; err != nil {
				return err
			}
			if dup > 0 {
				return errors.New("分组名称已存在")
			}
			group.CreatedAt = now
			group.UpdatedAt = now
			if err := tx.Create(group).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func DeleteModelGroup(id int) error {
	return DB.Delete(&ModelGroup{}, id).Error
}

// SortModelGroups 重新排列分组顺序（按传入 id 顺序）。
func SortModelGroups(ids []int) error {
	if len(ids) == 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		for i, id := range ids {
			if err := tx.Model(&ModelGroup{}).Where("id = ?", id).Update("sort_order", i).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// GroupModelNames 返回指定分组归属的模型集合；分组不存在返回空。
func GroupModelNames(name string) []string {
	var group ModelGroup
	if err := DB.Where("name = ?", name).First(&group).Error; err != nil {
		return nil
	}
	models := parseModelGroupList(group.Models)
	sort.Strings(models)
	return models
}

// ChannelModelInfo 供分组编辑界面按渠道分类展示候选模型。
type ChannelModelInfo struct {
	Id     int      `json:"id"`
	Name   string   `json:"name"`
	Status int      `json:"status"`
	Group  string   `json:"group"`
	Models []string `json:"models"`
}

// GetChannelModelInfos 返回全部渠道及其模型列表（按渠道分类）。
func GetChannelModelInfos() ([]ChannelModelInfo, error) {
	var channels []Channel
	if err := DB.Select("id", "name", "status", "group", "models").Order("id asc").Find(&channels).Error; err != nil {
		return nil, err
	}
	out := make([]ChannelModelInfo, 0, len(channels))
	for _, ch := range channels {
		out = append(out, ChannelModelInfo{
			Id:     ch.Id,
			Name:   ch.Name,
			Status: ch.Status,
			Group:  ch.Group,
			Models: parseModelGroupList(ch.Models),
		})
	}
	return out, nil
}

// GetModelsByGroupNames 返回这些分组在「分组管理」中定义的模型并集。
// defined=false 表示这些分组在分组管理里没有任何记录，调用方应回退旧分组逻辑。
func GetModelsByGroupNames(names []string) ([]string, bool) {
	clean := make([]string, 0, len(names))
	seenName := make(map[string]struct{}, len(names))
	for _, name := range names {
		name = strings.TrimSpace(name)
		if name == "" || name == "auto" {
			continue
		}
		if _, ok := seenName[name]; ok {
			continue
		}
		seenName[name] = struct{}{}
		clean = append(clean, name)
	}
	if len(clean) == 0 {
		return nil, false
	}
	var groups []ModelGroup
	if err := DB.Where("name IN ?", clean).Find(&groups).Error; err != nil {
		// 查询失败按「已定义但无模型」处理，避免调用方按未定义分支放行全部模型。
		return nil, true
	}
	byName := make(map[string]ModelGroup, len(groups))
	for i := range groups {
		byName[groups[i].Name] = groups[i]
	}
	seen := make(map[string]struct{})
	out := make([]string, 0)
	add := func(name string) {
		name = strings.TrimSpace(name)
		if name == "" {
			return
		}
		if _, ok := seen[name]; ok {
			return
		}
		seen[name] = struct{}{}
		out = append(out, name)
	}
	for _, groupName := range clean {
		if g, ok := byName[groupName]; ok {
			for _, m := range parseModelGroupList(g.Models) {
				add(m)
			}
			continue
		}
		// 分组管理尚无该组记录时按通道 abilities 回退，但不再当作「未定义=放行全部模型」。
		for _, m := range GetGroupEnabledModels(groupName) {
			add(m)
		}
	}
	// 模型路由 / 别名的对外名通过 abilities 发布，必须并入分组模型集合，
	// 否则 model_groups 白名单会把它拦截（/v1/models 不显示、调用 403）。
	var routeAbilities []Ability
	if err := DB.Select("model").Where(commonGroupCol+" IN ? AND enabled = ? AND (route_id > 0 OR alias_id > 0)", clean, true).Find(&routeAbilities).Error; err == nil {
		for _, ab := range routeAbilities {
			add(ab.Model)
		}
	}
	return out, true
}

// SeedModelGroupsFromChannels 按当前渠道归属补齐缺失的分组记录：
// 渠道 group 字段里的每个分组 × 该渠道的模型 → 该分组管理的模型清单；
// 同时补上 GroupRatio 里已登记的分组（空清单）。已存在的分组不覆盖。
func SeedModelGroupsFromChannels() (int, error) {
	var channels []Channel
	if err := DB.Select("id", "models", commonGroupCol).Find(&channels).Error; err != nil {
		return 0, err
	}
	groupModels := make(map[string]map[string]struct{})
	ensureGroup := func(name string) {
		name = strings.TrimSpace(name)
		if name == "" || name == "auto" {
			return
		}
		if _, ok := groupModels[name]; !ok {
			groupModels[name] = make(map[string]struct{})
		}
	}
	if ratio := ratio_setting.GetGroupRatioCopy(); ratio != nil {
		for name := range ratio {
			ensureGroup(name)
		}
	}
	ensureGroup("default")
	for i := range channels {
		channelGroupNames := channels[i].GetGroups()
		channelModels := channels[i].GetModels()
		for _, group := range channelGroupNames {
			ensureGroup(group)
			for _, modelName := range channelModels {
				modelName = strings.TrimSpace(modelName)
				if modelName == "" {
					continue
				}
				groupModels[strings.TrimSpace(group)][modelName] = struct{}{}
			}
		}
	}
	now := time.Now().Unix()
	created := 0
	for name, modelSet := range groupModels {
		var count int64
		if err := DB.Model(&ModelGroup{}).Where("name = ?", name).Count(&count).Error; err != nil {
			return created, err
		}
		if count > 0 {
			continue
		}
		list := make([]string, 0, len(modelSet))
		for modelName := range modelSet {
			list = append(list, modelName)
		}
		sort.Strings(list)
		group := &ModelGroup{
			Name:      name,
			Models:    strings.Join(list, ","),
			ModelList: list,
			CreatedAt: now,
			UpdatedAt: now,
		}
		if err := DB.Create(group).Error; err != nil {
			return created, err
		}
		created++
	}
	return created, nil
}

// ModelGroupReferenceCount 统计仍引用该分组名的渠道 / 用户 / 密钥 / 套餐数量；
// 删除分组管理记录前用于阻止误删仍在使用的分组。
func ModelGroupReferenceCount(name string) (int, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return 0, nil
	}
	count := 0
	var channels []Channel
	if err := DB.Select("id", "group").Find(&channels).Error; err != nil {
		return 0, err
	}
	for i := range channels {
		for _, g := range channels[i].GetGroups() {
			if strings.TrimSpace(g) == name {
				count++
				break
			}
		}
	}
	var users []User
	if err := DB.Select("id", "group", "auto_groups").Find(&users).Error; err != nil {
		return 0, err
	}
	for i := range users {
		if strings.TrimSpace(users[i].Group) == name {
			count++
			continue
		}
		for _, g := range users[i].AutoGroupList() {
			if strings.TrimSpace(g) == name {
				count++
				break
			}
		}
	}
	var tokens []Token
	if err := DB.Select("id", "group", "auto_groups").Find(&tokens).Error; err != nil {
		return 0, err
	}
	for i := range tokens {
		if strings.TrimSpace(tokens[i].Group) == name {
			count++
			continue
		}
		if autoGroups, err := tokens[i].GetAutoGroups(); err == nil {
			for _, g := range autoGroups {
				if strings.TrimSpace(g) == name {
					count++
					break
				}
			}
		}
	}
	var plans []Plan
	if err := DB.Select("id", "group_scope").Find(&plans).Error; err != nil {
		return 0, err
	}
	for i := range plans {
		for _, g := range strings.Split(plans[i].GroupScope, ",") {
			if strings.TrimSpace(g) == name {
				count++
				break
			}
		}
	}
	return count, nil
}
