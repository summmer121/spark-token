package model

import (
	"errors"
	"sort"
	"strings"
	"time"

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
