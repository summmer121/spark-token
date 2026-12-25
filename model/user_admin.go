package model

import (
	"errors"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// ---- 用户分组绑定（用户可绑多个分组，其名下密钥使用 auto 分组自动选组）----

// SplitGroupNames 解析逗号分隔的分组名，去空去重（"auto" 不是真实分组，忽略）。
func SplitGroupNames(raw string) []string {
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

// JoinGroupNames 把分组名列表拼成入库格式（逗号分隔，去重去空）。
func JoinGroupNames(groups []string) string {
	return strings.Join(SplitGroupNames(strings.Join(groups, ",")), ",")
}

// AutoGroupList 返回用户绑定的分组列表。
func (user *User) AutoGroupList() []string {
	if user == nil {
		return nil
	}
	return SplitGroupNames(user.AutoGroups)
}

// GetUserAutoGroups 返回用户绑定的分组列表。
func GetUserAutoGroups(userId int) []string {
	if userId <= 0 {
		return nil
	}
	var user User
	if err := DB.Select("id", "auto_groups").First(&user, userId).Error; err != nil {
		return nil
	}
	return user.AutoGroupList()
}

// SyncUserTokensGroups 把用户的分组绑定同步到其名下所有密钥：
// 有分组时密钥 Group=auto + AutoGroups=JSON(分组列表)，无分组时 Group=default。
func SyncUserTokensGroups(userId int) error {
	var user User
	if err := DB.Select("id", "auto_groups").First(&user, userId).Error; err != nil {
		return err
	}
	groups := user.AutoGroupList()
	group := "default"
	payload := ""
	if len(groups) > 0 {
		data, err := common.Marshal(groups)
		if err != nil {
			return err
		}
		group = "auto"
		payload = string(data)
	}
	var tokens []Token
	if err := DB.Select("id", "key").Where("user_id = ?", userId).Find(&tokens).Error; err != nil {
		return err
	}
	for _, t := range tokens {
		if err := invalidateTokenCacheForMutation(t.Key); err != nil {
			common.SysLog(common.LogText("failed to invalidate token cache %d: %v", t.Id, err))
		}
	}
	return DB.Model(&Token{}).Where("user_id = ?", userId).UpdateColumns(map[string]any{
		"group":       group,
		"auto_groups": payload,
	}).Error
}

// NewDefaultToken 为用户名下创建一个默认密钥（分组跟随用户绑定）。
func NewDefaultToken(user *User, name string) (*Token, error) {
	if user == nil {
		return nil, errors.New("用户不存在")
	}
	if strings.TrimSpace(name) == "" {
		name = "默认密钥"
	}
	key, err := common.GenerateKey()
	if err != nil {
		return nil, err
	}
	now := common.GetTimestamp()
	groups := user.AutoGroupList()
	group := "default"
	autoGroups := ""
	if len(groups) > 0 {
		data, marshalErr := common.Marshal(groups)
		if marshalErr != nil {
			return nil, marshalErr
		}
		group = "auto"
		autoGroups = string(data)
	}
	token := &Token{
		UserId:         user.Id,
		Name:           name,
		Key:            key,
		Status:         common.TokenStatusEnabled,
		CreatedTime:    now,
		AccessedTime:   now,
		ExpiredTime:    -1,
		UnlimitedQuota: true,
		Group:          group,
		AutoGroups:     autoGroups,
		BillingMode:    BillingModePlan,
	}
	if err := token.Insert(); err != nil {
		return nil, err
	}
	return token, nil
}

// ---- 管理端用户 CRUD ----

// ListUsersForAdmin 管理端用户列表：按关键字/状态/分组筛选。
func ListUsersForAdmin(keyword string, status *int, group string, startIdx, num int) ([]*User, int64, error) {
	query := DB.Model(&User{}).Omit("password", "access_token")
	keyword = strings.TrimSpace(keyword)
	if keyword != "" {
		like := "%" + keyword + "%"
		condition := "username LIKE ? OR display_name LIKE ? OR email LIKE ? OR phone LIKE ? OR department LIKE ?"
		args := []any{like, like, like, like, like}
		if id, err := parseIntSafe(keyword); err == nil {
			condition = "id = ? OR " + condition
			args = append([]any{id}, args...)
		}
		query = query.Where("("+condition+")", args...)
	}
	if status != nil {
		query = query.Where("status = ?", *status)
	}
	if g := strings.TrimSpace(group); g != "" {
		// 精确匹配逗号分隔列表中的分组，避免 vip 命中 svip 这类子串误匹配。
		query = query.Where(
			"auto_groups = ? OR auto_groups LIKE ? OR auto_groups LIKE ? OR auto_groups LIKE ?",
			g, g+",%", "%,"+g, "%,"+g+",%",
		)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var users []*User
	if err := query.Order("id asc").Limit(num).Offset(startIdx).Find(&users).Error; err != nil {
		return nil, 0, err
	}
	return users, total, nil
}

func parseIntSafe(s string) (int, error) {
	return strconv.Atoi(strings.TrimSpace(s))
}

// GetUserForAdmin 管理端单个用户。
func GetUserForAdmin(id int) (*User, error) {
	var user User
	if err := DB.Omit("password", "access_token").First(&user, id).Error; err != nil {
		return nil, err
	}
	return &user, nil
}

// UpdateUserForAdmin 更新管理端可编辑字段。
func UpdateUserForAdmin(user *User, password string) error {
	var current User
	if err := DB.Select("id", "password", "status", "role", "auto_groups").First(&current, user.Id).Error; err != nil {
		return err
	}
	sensitive := current.Status != user.Status || (user.Role != current.Role && user.Role > 0)
	newGroups := JoinGroupNames(SplitGroupNames(user.AutoGroups))
	groupsChanged := newGroups != current.AutoGroups
	updates := map[string]any{
		"display_name": user.DisplayName,
		"email":        NormalizeEmail(user.Email),
		"phone":        user.Phone,
		"department":   user.Department,
		"auto_groups":  newGroups,
		"status":       user.Status,
		"remark":       user.Remark,
	}
	roleChanged := user.Role != current.Role && user.Role > 0
	if roleChanged {
		updates["role"] = user.Role
	}
	if password != "" {
		hashed, err := common.HashAccountPassword(password)
		if err != nil {
			return err
		}
		updates["password"] = hashed
		if current.Password != hashed {
			sensitive = true
		}
	}
	if err := DB.Model(&User{}).Where("id = ?", user.Id).Updates(updates).Error; err != nil {
		return err
	}
	if sensitive {
		if _, err := IncrementUserAuthVersionWithTx(DB, user.Id); err != nil {
			return err
		}
		_, _ = RevokeAllUserSessions(user.Id, "user_security_changed")
	}
	_ = invalidateUserCache(user.Id)
	// 只有分组绑定变化时才重写各密钥的分组；普通资料修改不动密钥分组（避免覆盖手工配置）。
	if groupsChanged {
		if err := SyncUserTokensGroups(user.Id); err != nil {
			return err
		}
	}
	return nil
}

// ResetUserPassword 管理端重置用户密码。
func ResetUserPassword(userId int, password string) error {
	hashed, err := common.HashAccountPassword(password)
	if err != nil {
		return err
	}
	if err := DB.Model(&User{}).Where("id = ?", userId).Update("password", hashed).Error; err != nil {
		return err
	}
	if _, err := IncrementUserAuthVersionWithTx(DB, userId); err != nil {
		return err
	}
	_, _ = RevokeAllUserSessions(userId, "user_password_reset")
	_ = invalidateUserCache(userId)
	return nil
}

// CreateUserForAdmin 创建一个普通用户，并默认建一个密钥。
// 返回 nil token 表示未创建密钥（极少数失败场景会回滚整个创建）。
func CreateUserForAdmin(user *User, password string) (*Token, error) {
	username := strings.TrimSpace(user.Username)
	if username == "" {
		return nil, errors.New("用户名不能为空")
	}
	var count int64
	if err := DB.Model(&User{}).Where("username = ?", username).Count(&count).Error; err != nil {
		return nil, err
	}
	if count > 0 {
		return nil, errors.New("用户名已存在")
	}
	user.Username = username
	user.Password = password
	if user.Role == 0 {
		user.Role = common.RoleCommonUser
	}
	if user.Status == 0 {
		user.Status = common.UserStatusEnabled
	}
	if strings.TrimSpace(user.Group) == "" {
		user.Group = "default"
	}
	if strings.TrimSpace(user.Source) == "" {
		user.Source = "local"
	}
	user.AutoGroups = JoinGroupNames(SplitGroupNames(user.AutoGroups))
	if err := user.Insert(0); err != nil {
		return nil, err
	}
	token, err := NewDefaultToken(user, "默认密钥")
	if err != nil {
		return nil, err
	}
	return token, nil
}

// DeleteUserForAdmin 删除用户（软删）及其名下密钥。
func DeleteUserForAdmin(id int) error {
	var user User
	if err := DB.First(&user, id).Error; err != nil {
		return err
	}
	if user.Role >= common.RoleAdminUser {
		return errors.New("不能删除管理员账号")
	}
	var tokens []Token
	if err := DB.Select("id", "key").Where("user_id = ?", id).Find(&tokens).Error; err == nil {
		for _, t := range tokens {
			if cacheErr := invalidateTokenCacheForMutation(t.Key); cacheErr != nil {
				common.SysLog(common.LogText("failed to invalidate token cache %d: %v", t.Id, cacheErr))
			}
		}
	}
	if err := DB.Where("user_id = ?", id).Delete(&Token{}).Error; err != nil {
		return err
	}
	if err := DB.Delete(&User{}, id).Error; err != nil {
		return err
	}
	_, _ = RevokeAllUserSessions(id, "user_deleted")
	_ = invalidateUserCache(id)
	return nil
}

// ---- 管理端：按用户维度管理密钥 ----

// ListUserTokensForAdmin 返回指定用户的全部密钥（管理端）。
func ListUserTokensForAdmin(userId int) ([]Token, error) {
	var tokens []Token
	if err := DB.Where("user_id = ?", userId).Order("id asc").Find(&tokens).Error; err != nil {
		return nil, err
	}
	return tokens, nil
}

// GetTokenForAdmin 管理端读取任意密钥。
func GetTokenForAdmin(tokenId int) (*Token, error) {
	var token Token
	if err := DB.First(&token, tokenId).Error; err != nil {
		return nil, err
	}
	return &token, nil
}

// DeleteTokenForAdmin 管理端删除任意密钥（并清理缓存）。
func DeleteTokenForAdmin(tokenId int) error {
	token, err := GetTokenForAdmin(tokenId)
	if err != nil {
		return err
	}
	if cacheErr := invalidateTokenCacheForMutation(token.Key); cacheErr != nil {
		common.SysLog(common.LogText("failed to invalidate token cache %d: %v", token.Id, cacheErr))
	}
	return DB.Delete(&Token{}, tokenId).Error
}
