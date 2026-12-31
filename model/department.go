package model

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
)

// Department 部门树节点：parent_id + path 支持不限层级；manager_user_id 为部门管理员。
// token_quota 为该部门（含下级）总 token 上限，0 表示不限额；used_tokens 仅累计本部门直属成员消耗。
type Department struct {
	Id            int    `json:"id" gorm:"primaryKey;autoIncrement"`
	Name          string `json:"name" gorm:"size:128;not null"`
	ParentId      int    `json:"parent_id" gorm:"index;default:0"`
	Path          string `json:"path" gorm:"size:512;index;default:''"` // 形如 /1/3/
	ManagerUserId int    `json:"manager_user_id" gorm:"index;default:0"`
	TokenQuota    int64  `json:"token_quota" gorm:"bigint;default:0"`
	UsedTokens    int64  `json:"used_tokens" gorm:"bigint;default:0"`
	Remark        string `json:"remark" gorm:"size:255;default:''"`
	CreatedAt     int64  `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt     int64  `json:"updated_at" gorm:"bigint;default:0"`
}

func (Department) TableName() string { return "departments" }

func ListDepartments() ([]Department, error) {
	var list []Department
	err := DB.Order("path asc, id asc").Find(&list).Error
	return list, err
}

func GetDepartment(id int) (*Department, error) {
	var d Department
	if err := DB.First(&d, id).Error; err != nil {
		return nil, err
	}
	return &d, nil
}

func departmentIDsInSubtree(dept *Department) ([]int, error) {
	var ids []int
	like := dept.Path + "%"
	if err := DB.Model(&Department{}).Where("path LIKE ?", like).Pluck("id", &ids).Error; err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		ids = []int{dept.Id}
	}
	return ids, nil
}

// SaveDepartment 创建或更新部门，自动维护 path 与下级路径。
func SaveDepartment(d *Department) (*Department, error) {
	name := strings.TrimSpace(d.Name)
	if name == "" {
		return nil, errors.New("部门名称不能为空")
	}
	if len([]rune(name)) > 64 {
		return nil, errors.New("部门名称过长")
	}
	if d.TokenQuota < 0 {
		return nil, errors.New("部门总 token 不能为负数")
	}
	if d.ParentId == d.Id && d.Id > 0 {
		return nil, errors.New("不能把部门挂到自己下面")
	}
	var duplicate int64
	if err := DB.Model(&Department{}).
		Where("parent_id = ? AND LOWER(TRIM(name)) = LOWER(?) AND id <> ?", d.ParentId, name, d.Id).
		Count(&duplicate).Error; err != nil {
		return nil, err
	}
	if duplicate > 0 {
		return nil, errors.New("同级部门下已存在同名部门")
	}
	now := time.Now().Unix()
	var saved *Department
	err := DB.Transaction(func(tx *gorm.DB) error {
		parentPath := "/"
		if d.ParentId > 0 {
			var parent Department
			if err := tx.First(&parent, d.ParentId).Error; err != nil {
				return errors.New("上级部门不存在")
			}
			if d.Id > 0 {
				var self Department
				if err := tx.First(&self, d.Id).Error; err != nil {
					return errors.New("部门不存在")
				}
				if strings.HasPrefix(parent.Path, self.Path) {
					return errors.New("不能把部门移动到自己的下级")
				}
			}
			parentPath = parent.Path
		}
		if d.Id > 0 {
			var old Department
			if err := tx.First(&old, d.Id).Error; err != nil {
				return errors.New("部门不存在")
			}
			newPath := fmt.Sprintf("%s%d/", parentPath, d.Id)
			updates := map[string]any{
				"name":            name,
				"parent_id":       d.ParentId,
				"path":            newPath,
				"manager_user_id": d.ManagerUserId,
				"token_quota":     d.TokenQuota,
				"remark":          strings.TrimSpace(d.Remark),
				"updated_at":      now,
			}
			if err := tx.Model(&Department{}).Where("id = ?", d.Id).Updates(updates).Error; err != nil {
				return err
			}
			if old.Path != newPath {
				var children []Department
				if err := tx.Where("path LIKE ?", old.Path+"%").Find(&children).Error; err != nil {
					return err
				}
				for _, child := range children {
					if child.Id == d.Id {
						continue
					}
					suffix := strings.TrimPrefix(child.Path, old.Path)
					if err := tx.Model(&Department{}).Where("id = ?", child.Id).Update("path", newPath+suffix).Error; err != nil {
						return err
					}
				}
			}
			var fresh Department
			if err := tx.First(&fresh, d.Id).Error; err != nil {
				return err
			}
			saved = &fresh
			return nil
		}
		d.CreatedAt = now
		d.UpdatedAt = now
		d.Path = ""
		if err := tx.Create(d).Error; err != nil {
			return err
		}
		d.Path = fmt.Sprintf("%s%d/", parentPath, d.Id)
		if err := tx.Model(&Department{}).Where("id = ?", d.Id).Update("path", d.Path).Error; err != nil {
			return err
		}
		saved = d
		return nil
	})
	if err != nil {
		return nil, err
	}
	return saved, nil
}

func DeleteDepartment(id int) error {
	if id <= 0 {
		return errors.New("无效的部门 ID")
	}
	var children int64
	if err := DB.Model(&Department{}).Where("parent_id = ?", id).Count(&children).Error; err != nil {
		return err
	}
	if children > 0 {
		return errors.New("请先删除下级部门")
	}
	var members int64
	if err := DB.Model(&User{}).Where("department_id = ?", id).Count(&members).Error; err != nil {
		return err
	}
	if members > 0 {
		return errors.New("部门内还有成员，请先移出成员")
	}
	return DB.Delete(&Department{}, id).Error
}

// IsDepartmentAdmin 判断用户是否平台管理员或某部门管理员。
func IsDepartmentAdmin(userId int) bool {
	if userId <= 0 {
		return false
	}
	if IsAdmin(userId) {
		return true
	}
	var count int64
	_ = DB.Model(&Department{}).Where("manager_user_id = ?", userId).Count(&count).Error
	return count > 0
}

// CanManageDepartment 平台管理员可管理全部；部门管理员可管理自己及下级部门。
func CanManageDepartment(userId int, deptId int) bool {
	if userId <= 0 {
		return false
	}
	if IsAdmin(userId) {
		return true
	}
	target, err := GetDepartment(deptId)
	if err != nil {
		return false
	}
	var managed []Department
	if err := DB.Where("manager_user_id = ?", userId).Find(&managed).Error; err != nil {
		return false
	}
	for _, m := range managed {
		if m.Path != "" && strings.HasPrefix(target.Path, m.Path) {
			return true
		}
	}
	return false
}

// VisibleDepartments 返回当前用户可见的部门：管理员全部；部门管理员为自己及下级。
func VisibleDepartments(userId int) ([]Department, error) {
	all, err := ListDepartments()
	if err != nil {
		return nil, err
	}
	if IsAdmin(userId) {
		return all, nil
	}
	var managed []Department
	if err := DB.Where("manager_user_id = ?", userId).Find(&managed).Error; err != nil {
		return nil, err
	}
	out := make([]Department, 0)
	for _, d := range all {
		for _, m := range managed {
			if strings.HasPrefix(d.Path, m.Path) {
				out = append(out, d)
				break
			}
		}
	}
	return out, nil
}

// DepartmentSubtreeIDs 返回部门及所有下级部门 ID。
func DepartmentSubtreeIDs(deptId int) ([]int, error) {
	dept, err := GetDepartment(deptId)
	if err != nil {
		return nil, err
	}
	var ids []int
	if err := DB.Model(&Department{}).Where("path LIKE ?", dept.Path+"%").Pluck("id", &ids).Error; err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		ids = []int{dept.Id}
	}
	return ids, nil
}

// DepartmentSubtreeUsedTokens 统计部门及下级累计使用 token。
func DepartmentSubtreeUsedTokens(dept *Department) int64 {
	if dept == nil {
		return 0
	}
	var used int64
	_ = DB.Model(&Department{}).Where("path LIKE ?", dept.Path+"%").Select("COALESCE(SUM(used_tokens),0)").Scan(&used).Error
	return used
}

// DepartmentSubtreeAllocatedTokens 统计部门及下级已分配 Token 包总额。
func DepartmentSubtreeAllocatedTokens(dept *Department) int64 {
	if dept == nil {
		return 0
	}
	var allocated int64
	_ = DB.Table("users").
		Joins("JOIN departments ON departments.id = users.department_id").
		Where("departments.path LIKE ? AND users.deleted_at IS NULL", dept.Path+"%").
		Select("COALESCE(SUM(users.pack_total),0)").Scan(&allocated).Error
	return allocated
}

// DepartmentDirectMemberCount 统计仅直属本部门的成员数（不含下级部门）。
func DepartmentDirectMemberCount(dept *Department) int64 {
	if dept == nil {
		return 0
	}
	var count int64
	_ = DB.Table("users").Where("department_id = ? AND deleted_at IS NULL", dept.Id).Count(&count)
	return count
}

func DepartmentMemberCount(dept *Department) int64 {
	var count int64
	if dept == nil {
		return 0
	}
	_ = DB.Table("users").
		Joins("JOIN departments ON departments.id = users.department_id").
		Where("departments.path LIKE ? AND users.deleted_at IS NULL", dept.Path+"%").
		Count(&count)
	return count
}

// ListDepartmentUsers 列出部门及下级成员（不含平台管理员）。
func ListDepartmentUsers(deptId int, keyword string) ([]*User, error) {
	dept, err := GetDepartment(deptId)
	if err != nil {
		return nil, err
	}
	query := DB.Table("users").
		Joins("JOIN departments ON departments.id = users.department_id").
		Where("departments.path LIKE ? AND users.deleted_at IS NULL AND users.role < ?", dept.Path+"%", common.RoleAdminUser)
	if kw := strings.TrimSpace(keyword); kw != "" {
		like := containsLikePattern(kw)
		query = query.Where("users.username LIKE ? ESCAPE '!' OR users.display_name LIKE ? ESCAPE '!'", like, like)
	}
	var users []*User
	err = query.Select("users.*").Order("users.id asc").Find(&users).Error
	return users, err
}

// UserInDepartmentSubtree 判断用户是否属于部门及下级。
func UserInDepartmentSubtree(userId int, deptId int) bool {
	dept, err := GetDepartment(deptId)
	if err != nil {
		return false
	}
	var deptID int
	if err := DB.Table("users").Where("id = ?", userId).Pluck("department_id", &deptID).Error; err != nil || deptID <= 0 {
		return false
	}
	var target Department
	if err := DB.First(&target, deptID).Error; err != nil {
		return false
	}
	return strings.HasPrefix(target.Path, dept.Path)
}

// ValidateDepartmentQuota 校验部门额度与子部门分配是否自洽。
func ValidateDepartmentQuota(d *Department) error {
	if d.TokenQuota < 0 {
		return errors.New("部门总 token 不能为负数")
	}
	if d.Id > 0 && d.TokenQuota > 0 {
		var children []Department
		if err := DB.Where("parent_id = ?", d.Id).Find(&children).Error; err != nil {
			return err
		}
		var sum int64
		for _, child := range children {
			sum += child.TokenQuota
		}
		if sum > d.TokenQuota {
			return fmt.Errorf("子部门已分配额度合计 %d 超过本部门总 token %d", sum, d.TokenQuota)
		}
	}
	if d.ParentId > 0 && d.TokenQuota > 0 {
		var parent Department
		if err := DB.First(&parent, d.ParentId).Error; err == nil && parent.TokenQuota > 0 {
			var siblings []Department
			if err := DB.Where("parent_id = ? AND id <> ?", d.ParentId, d.Id).Find(&siblings).Error; err != nil {
				return err
			}
			var sum int64
			for _, s := range siblings {
				sum += s.TokenQuota
			}
			if sum+d.TokenQuota > parent.TokenQuota {
				return fmt.Errorf("下级部门额度合计 %d 超过上级部门总 token %d", sum+d.TokenQuota, parent.TokenQuota)
			}
		}
	}
	return nil
}

// AddDepartmentTokenUsage 把一次消费的 token 计入用户直属部门。
func AddDepartmentTokenUsage(userId int, tokens int64) {
	if userId <= 0 || tokens <= 0 || DB == nil {
		return
	}
	var deptID int
	if err := DB.Table("users").Where("id = ?", userId).Pluck("department_id", &deptID).Error; err != nil || deptID <= 0 {
		return
	}
	if err := DB.Model(&Department{}).Where("id = ?", deptID).
		UpdateColumn("used_tokens", gorm.Expr("used_tokens + ?", tokens)).Error; err != nil {
		common.SysError(common.LogText("update department token usage failed: %v", err))
	}
}

// DepartmentQuotaChain 返回用户所属部门及所有上级中设置了总 token 的节点。
type DepartmentQuotaChain struct {
	Id         int
	Name       string
	Path       string
	TokenQuota int64
	Used       int64
}

func GetUserDepartmentQuotaChain(userId int) ([]DepartmentQuotaChain, error) {
	var deptID int
	if err := DB.Table("users").Where("id = ?", userId).Pluck("department_id", &deptID).Error; err != nil || deptID <= 0 {
		return nil, nil
	}
	var dept Department
	if err := DB.First(&dept, deptID).Error; err != nil {
		return nil, nil
	}
	parts := strings.Split(strings.Trim(dept.Path, "/"), "/")
	ids := make([]int, 0, len(parts))
	for i := len(parts) - 1; i >= 0; i-- {
		var id int
		if _, err := fmt.Sscanf(parts[i], "%d", &id); err == nil && id > 0 {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		ids = []int{dept.Id}
	}
	var chain []DepartmentQuotaChain
	for i := len(ids) - 1; i >= 0; i-- {
		var d Department
		if err := DB.First(&d, ids[i]).Error; err != nil {
			continue
		}
		chain = append(chain, DepartmentQuotaChain{
			Id: d.Id, Name: d.Name, Path: d.Path, TokenQuota: d.TokenQuota,
			Used: DepartmentSubtreeUsedTokens(&d),
		})
	}
	return chain, nil
}

// CanManageUser 判断操作者是否可管理部门成员（平台管理员或目标用户所属部门的上级/本级管理员）。
func CanManageUser(actorId int, targetUserId int) bool {
	if actorId <= 0 || targetUserId <= 0 {
		return false
	}
	if IsAdmin(actorId) {
		return true
	}
	var target User
	if err := DB.Select("id", "role", "department_id").First(&target, targetUserId).Error; err != nil {
		return false
	}
	if target.Role >= common.RoleAdminUser || target.DepartmentId <= 0 {
		return false
	}
	return CanManageDepartment(actorId, target.DepartmentId)
}

// ValidatePackApprovalQuota 校验通过一笔 Token 申请后，各部门累计分配额度是否仍在上限内。
func ValidatePackApprovalQuota(targetUserId int, amount int64) error {
	if amount <= 0 {
		return nil
	}
	var deptID int
	if err := DB.Table("users").Where("id = ?", targetUserId).Pluck("department_id", &deptID).Error; err != nil || deptID <= 0 {
		return nil
	}
	var dept Department
	if err := DB.First(&dept, deptID).Error; err != nil {
		return nil
	}
	parts := strings.Split(strings.Trim(dept.Path, "/"), "/")
	for i := range parts {
		var id int
		if _, err := fmt.Sscanf(parts[i], "%d", &id); err != nil || id <= 0 {
			continue
		}
		var ancestor Department
		if err := DB.First(&ancestor, id).Error; err != nil {
			continue
		}
		if ancestor.TokenQuota <= 0 {
			continue
		}
		allocated := DepartmentSubtreeAllocatedTokens(&ancestor)
		if allocated+amount > ancestor.TokenQuota {
			return fmt.Errorf("部门「%s」总 token 额度不足：已分配 %d / %d，本次申请 %d",
				ancestor.Name, allocated, ancestor.TokenQuota, amount)
		}
	}
	return nil
}
