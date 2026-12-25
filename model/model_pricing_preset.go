package model

import (
	"errors"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
)

// ModelPricingPreset 可复用的「价格模式」：一份模型计价配置（PricingValues），
// 新建后可批量分配给任意模型，等价于逐个模型写入同一份价格配置。
type ModelPricingPreset struct {
	Id            int           `json:"id" gorm:"primaryKey"`
	Name          string        `json:"name" gorm:"size:64;uniqueIndex;not null"`
	Remark        string        `json:"remark" gorm:"size:255;default:''"`
	Pricing       string        `json:"-" gorm:"type:text"`
	PricingValues PricingValues `json:"pricing" gorm:"-"`
	CreatedAt     int64         `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt     int64         `json:"updated_at" gorm:"bigint;default:0"`
}

func ListModelPricingPresets() ([]ModelPricingPreset, error) {
	var presets []ModelPricingPreset
	if err := DB.Order("id desc").Find(&presets).Error; err != nil {
		return nil, err
	}
	for i := range presets {
		presets[i].PricingValues = PricingValues{}
		if strings.TrimSpace(presets[i].Pricing) != "" {
			_ = common.Unmarshal([]byte(presets[i].Pricing), &presets[i].PricingValues)
		}
	}
	return presets, nil
}

func GetModelPricingPreset(id int) (*ModelPricingPreset, error) {
	if id <= 0 {
		return nil, errors.New("无效的价格模式 ID")
	}
	var preset ModelPricingPreset
	if err := DB.First(&preset, id).Error; err != nil {
		return nil, errors.New("价格模式不存在")
	}
	preset.PricingValues = PricingValues{}
	if strings.TrimSpace(preset.Pricing) != "" {
		_ = common.Unmarshal([]byte(preset.Pricing), &preset.PricingValues)
	}
	return &preset, nil
}

func SaveModelPricingPreset(preset *ModelPricingPreset) error {
	preset.Name = strings.TrimSpace(preset.Name)
	if preset.Name == "" {
		return errors.New("价格模式名称不能为空")
	}
	if len(preset.PricingValues) == 0 {
		return errors.New("价格模式内容不能为空")
	}
	encoded, err := common.Marshal(preset.PricingValues)
	if err != nil {
		return err
	}
	preset.Pricing = string(encoded)
	preset.Remark = strings.TrimSpace(preset.Remark)
	now := time.Now().Unix()
	var dup int64
	if err := DB.Model(&ModelPricingPreset{}).Where("name = ? AND id <> ?", preset.Name, preset.Id).Count(&dup).Error; err != nil {
		return err
	}
	if dup > 0 {
		return errors.New("价格模式名称已存在")
	}
	if preset.Id > 0 {
		var exist ModelPricingPreset
		if err := DB.First(&exist, preset.Id).Error; err != nil {
			return errors.New("价格模式不存在")
		}
		preset.CreatedAt = exist.CreatedAt
		preset.UpdatedAt = now
		return DB.Model(&ModelPricingPreset{}).Where("id = ?", preset.Id).Updates(map[string]any{
			"name":       preset.Name,
			"remark":     preset.Remark,
			"pricing":    preset.Pricing,
			"updated_at": now,
		}).Error
	}
	preset.CreatedAt = now
	preset.UpdatedAt = now
	return DB.Create(preset).Error
}

func DeleteModelPricingPreset(id int) error {
	if id <= 0 {
		return errors.New("无效的价格模式 ID")
	}
	return DB.Delete(&ModelPricingPreset{}, id).Error
}

// AssignPricingPresetToModels 把价格模式批量写入模型价格配置（覆盖这些模型的已配置价格）。
func AssignPricingPresetToModels(presetId int, modelNames []string) ([]string, error) {
	preset, err := GetModelPricingPreset(presetId)
	if err != nil {
		return nil, err
	}
	clean := make([]string, 0, len(modelNames))
	seen := make(map[string]struct{}, len(modelNames))
	for _, name := range modelNames {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		clean = append(clean, name)
	}
	if len(clean) == 0 {
		return nil, errors.New("请选择模型")
	}
	snapshot, err := GetModelPricingSnapshot(clean)
	if err != nil {
		return nil, err
	}
	versionByModel := make(map[string]string, len(snapshot.Entries))
	for _, entry := range snapshot.Entries {
		versionByModel[entry.ModelName] = entry.Version
	}
	changes := make([]ModelPricingChange, 0, len(clean))
	for _, name := range clean {
		version := versionByModel[name]
		if version == "" {
			version = snapshot.EmptyVersion
		}
		changes = append(changes, ModelPricingChange{
			ModelName:       name,
			ExpectedVersion: version,
			Pricing:         preset.PricingValues,
		})
	}
	if err := UpdateModelPricing(changes); err != nil {
		return nil, err
	}
	return clean, nil
}
