package model

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/summmer121/spark-token/common"
)

// ImageTestTask is one generation from 模型测试 → 生图测试. The images themselves
// live on disk next to the database; the row keeps the prompt, the parameters
// and the file list so the page can show a history that survives reloads.
type ImageTestTask struct {
	Id         int    `json:"id" gorm:"primaryKey"`
	UserId     int    `json:"user_id" gorm:"index;default:0"`
	Model      string `json:"model" gorm:"type:varchar(128);default:''"`
	Prompt     string `json:"prompt" gorm:"type:text"`
	Negative   string `json:"negative_prompt" gorm:"type:text"`
	Size       string `json:"size" gorm:"type:varchar(32);default:''"`
	Count      int    `json:"count" gorm:"default:0"`
	DurationMs int    `json:"duration_ms" gorm:"default:0"`
	Status     string `json:"status" gorm:"type:varchar(16);default:'success'"`
	Error      string `json:"error" gorm:"type:text"`
	// Files is a JSON array of {"index":1,"mime":"image/png","name":"1.png","url":""}.
	Files     string `json:"files" gorm:"type:text"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;index"`
}

// TableName keeps the table name stable.
func (ImageTestTask) TableName() string {
	return "image_test_tasks"
}

// ImageTestFile is one stored picture of a task.
type ImageTestFile struct {
	Index int    `json:"index"`
	Mime  string `json:"mime"`
	Name  string `json:"name,omitempty"`
	URL   string `json:"url,omitempty"`
}

// ImageTestDir is the directory that holds the generated files.
func ImageTestDir() string {
	// Files live next to the database. A bare filename means "the working
	// directory", which is where the container keeps its data volume.
	base := filepath.Dir(common.SQLitePath)
	if base == "." {
		base = ""
	}
	dir := filepath.Join(base, "image-test")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

// ImageTestTaskDir is the per-task directory.
func ImageTestTaskDir(id int) string {
	return filepath.Join(ImageTestDir(), strconv.Itoa(id))
}

// CreateImageTestTask inserts the row and returns it with the id filled in.
func CreateImageTestTask(task *ImageTestTask) error {
	return DB.Create(task).Error
}

// ListImageTestTasks returns the caller's own test tasks, newest first.
func ListImageTestTasks(limit int, userId int) ([]ImageTestTask, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var tasks []ImageTestTask
	err := DB.Where("user_id = ?", userId).Order("id DESC").Limit(limit).Find(&tasks).Error
	return tasks, err
}

// GetImageTestTask loads one platform-test task.
func GetImageTestTask(id int) (*ImageTestTask, error) {
	var task ImageTestTask
	err := DB.Where("id = ?", id).First(&task).Error
	if err != nil {
		return nil, err
	}
	return &task, nil
}

// DeleteImageTestTask removes one of the caller's rows together with its files.
func DeleteImageTestTask(id int, userId int) error {
	task, err := GetImageTestTask(id)
	if err != nil {
		return err
	}
	if task.UserId != userId {
		return errors.New("任务不存在")
	}
	if err := DB.Delete(&ImageTestTask{}, task.Id).Error; err != nil {
		return err
	}
	return os.RemoveAll(ImageTestTaskDir(task.Id))
}

// DecodeImageTestFiles parses the stored file list.
func DecodeImageTestFiles(raw string) []ImageTestFile {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	var files []ImageTestFile
	if err := common.Unmarshal([]byte(raw), &files); err != nil {
		return nil
	}
	return files
}
