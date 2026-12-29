package model

import "errors"

// ErrModelChannelNotFound is returned when no enabled channel serves a model.
var ErrModelChannelNotFound = errors.New("没有可用渠道提供该模型")

// VideoTestTask is one 生视频 job from 模型测试. The clip itself stays on the
// upstream (MiniMax returns a temporary download URL), so the row keeps the
// task id, the prompt and the resolved URL.
type VideoTestTask struct {
	Id         int    `json:"id" gorm:"primaryKey"`
	UserId     int    `json:"user_id" gorm:"index;default:0"`
	Model      string `json:"model" gorm:"type:varchar(128);default:''"`
	Prompt     string `json:"prompt" gorm:"type:text"`
	Duration   int    `json:"duration" gorm:"default:0"`
	Resolution string `json:"resolution" gorm:"type:varchar(32);default:''"`
	TaskId     string `json:"task_id" gorm:"type:varchar(128);index;default:''"`
	Protocol   string `json:"protocol" gorm:"type:varchar(32);default:''"`
	Mode       string `json:"mode" gorm:"type:varchar(32);default:''"`
	InputCount int    `json:"input_count" gorm:"default:0"`
	Status     string `json:"status" gorm:"type:varchar(32);default:''"`
	VideoURL   string `json:"video_url" gorm:"type:text"`
	Error      string `json:"error" gorm:"type:text"`
	CreatedAt  int64  `json:"created_at" gorm:"bigint;index"`
}

// TableName keeps the table name stable.
func (VideoTestTask) TableName() string {
	return "video_test_tasks"
}

// CreateVideoTestTask inserts one job row.
func CreateVideoTestTask(task *VideoTestTask) error {
	return DB.Create(task).Error
}

// ListVideoTestTasks returns the caller's own video jobs, newest first.
func ListVideoTestTasks(limit int, userId int) ([]VideoTestTask, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	var tasks []VideoTestTask
	err := DB.Where("user_id = ?", userId).Order("id DESC").Limit(limit).Find(&tasks).Error
	return tasks, err
}

// GetVideoTestTask loads one platform-test job.
func GetVideoTestTask(id int) (*VideoTestTask, error) {
	var task VideoTestTask
	if err := DB.Where("id = ?", id).First(&task).Error; err != nil {
		return nil, err
	}
	return &task, nil
}

// GetVideoTestTaskByTaskId finds the row a poll refers to.
func GetVideoTestTaskByTaskId(taskId string) (*VideoTestTask, error) {
	var task VideoTestTask
	if err := DB.Where("task_id = ?", taskId).First(&task).Error; err != nil {
		return nil, err
	}
	return &task, nil
}

// UpdateVideoTestTask saves the polled status back onto the row.
func UpdateVideoTestTask(task *VideoTestTask) error {
	return DB.Save(task).Error
}

// DeleteVideoTestTask removes one of the caller's job rows.
func DeleteVideoTestTask(id int, userId int) error {
	task, err := GetVideoTestTask(id)
	if err != nil {
		return err
	}
	if task.UserId != userId {
		return errors.New("任务不存在")
	}
	return DB.Delete(&VideoTestTask{}, task.Id).Error
}

// FindChannelForModel returns the base URL and key of an enabled channel that
// serves the model. 模型测试 uses it to reach the provider directly, because a
// video job is a multi-request protocol the relay does not speak.
func FindChannelForModel(modelName string) (baseURL string, key string, err error) {
	var channels []Channel
	if e := DB.Where("status = 1").Find(&channels).Error; e != nil {
		return "", "", e
	}
	for _, channel := range channels {
		for _, name := range channel.GetModels() {
			if name == modelName {
				return channel.GetBaseURL(), channel.Key, nil
			}
		}
	}
	return "", "", ErrModelChannelNotFound
}

// VideoChannelInfo 渠道基础信息（模型测试用）。
type VideoChannelInfo struct {
	BaseURL      string
	Key          string
	ChannelName  string
	ChannelType  int
	ModelMapping string
}

// FindVideoChannelForModel 返回提供该模型的启用渠道信息。
func FindVideoChannelForModel(modelName string) (*VideoChannelInfo, error) {
	var channels []Channel
	if e := DB.Where("status = 1").Find(&channels).Error; e != nil {
		return nil, e
	}
	for _, channel := range channels {
		for _, name := range channel.GetModels() {
			if name == modelName {
				return &VideoChannelInfo{
					BaseURL:      channel.GetBaseURL(),
					Key:          channel.Key,
					ChannelName:  channel.Name,
					ChannelType:  channel.Type,
					ModelMapping: channel.GetModelMapping(),
				}, nil
			}
		}
	}
	return nil, ErrModelChannelNotFound
}
