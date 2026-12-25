package model

import (
	"time"

	"github.com/summmer121/spark-token/common"
)

// Notification 站内通知（按用户投递）：叠加包申请/审批结果等平台通知。
type Notification struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	UserId    int    `json:"user_id" gorm:"index;not null;default:0"`
	Category  string `json:"category" gorm:"size:32;default:''"`
	Title     string `json:"title" gorm:"size:200;default:''"`
	Content   string `json:"content" gorm:"type:text"`
	Link      string `json:"link" gorm:"size:255;default:''"`
	ReadAt    int64  `json:"read_at" gorm:"bigint;default:0"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;index;default:0"`
}

func CreateNotification(userId int, category, title, content, link string) {
	if userId <= 0 {
		return
	}
	item := &Notification{
		UserId:    userId,
		Category:  category,
		Title:     title,
		Content:   content,
		Link:      link,
		CreatedAt: time.Now().Unix(),
	}
	if err := DB.Create(item).Error; err != nil {
		common.SysError("failed to create notification: " + err.Error())
	}
}

// NotifyAdmins 给所有管理员/超级管理员投递站内通知。
func NotifyAdmins(category, title, content, link string) {
	var ids []int
	if err := DB.Model(&User{}).Where("role >= ?", common.RoleAdminUser).Pluck("id", &ids).Error; err != nil {
		return
	}
	for _, id := range ids {
		CreateNotification(id, category, title, content, link)
	}
}

func ListNotifications(userId, limit int) ([]Notification, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	items := make([]Notification, 0, limit)
	if err := DB.Where("user_id = ?", userId).Order("id desc").Limit(limit).Find(&items).Error; err != nil {
		return nil, 0, err
	}
	var unread int64
	DB.Model(&Notification{}).Where("user_id = ? AND read_at = 0", userId).Count(&unread)
	return items, unread, nil
}

func UnreadNotificationCount(userId int) int64 {
	var unread int64
	DB.Model(&Notification{}).Where("user_id = ? AND read_at = 0", userId).Count(&unread)
	return unread
}

func MarkNotificationRead(userId, id int) error {
	return DB.Model(&Notification{}).
		Where("id = ? AND user_id = ? AND read_at = 0", id, userId).
		Update("read_at", time.Now().Unix()).Error
}

func MarkAllNotificationsRead(userId int) error {
	return DB.Model(&Notification{}).
		Where("user_id = ? AND read_at = 0", userId).
		Update("read_at", time.Now().Unix()).Error
}
