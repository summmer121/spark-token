package model

import (
	"errors"
	"strconv"
	"strings"

	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/setting/identity_setting"
	"gorm.io/gorm"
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

// ListUsersForAdmin 管理端用户列表：按关键字/状态/分组/角色/登录权限筛选。
// AdminUserFilter 管理端用户列表筛选条件（能筛尽筛）。
type AdminUserFilter struct {
	Keyword       string
	Username      string
	DisplayName   string
	Email         string
	Phone         string
	Department    string
	DepartmentId  int
	Group         string
	Source        string
	ExcludeLDAP   bool   // LDAP 功能关闭时始终隐藏 source=ldap 用户（CAS/自建仍显示）
	PlanFilter    string // "" 全部；"none" 未分配；数字为 plan_id
	Status        *int   // 账号状态 1 启用 / 2 禁用
	Role          *int
	LoginDisabled *bool
	Available     *int // 1 可用 / 0 不可用
	CreatedFrom   int64
	CreatedTo     int64
}

func buildAdminUsersQuery(f AdminUserFilter) *gorm.DB {
	query := DB.Model(&User{})
	keyword := strings.TrimSpace(f.Keyword)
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
	likeField := func(field, value string) {
		if v := strings.TrimSpace(value); v != "" {
			query = query.Where(field+" LIKE ?", "%"+v+"%")
		}
	}
	likeField("username", f.Username)
	likeField("display_name", f.DisplayName)
	likeField("email", f.Email)
	likeField("phone", f.Phone)
	likeField("department", f.Department)
	if f.DepartmentId > 0 {
		if ids, err := DepartmentSubtreeIDs(f.DepartmentId); err == nil && len(ids) > 0 {
			query = query.Where("department_id IN ?", ids)
		}
	}
	if f.Status != nil {
		query = query.Where("status = ?", *f.Status)
	}
	if g := strings.TrimSpace(f.Group); g != "" {
		// 精确匹配逗号分隔列表中的分组，避免 vip 命中 svip 这类子串误匹配；未绑定分组不再算 default。
		query = query.Where(
			"auto_groups = ? OR auto_groups LIKE ? OR auto_groups LIKE ? OR auto_groups LIKE ?",
			g, g+",%", "%,"+g, "%,"+g+",%",
		)
	}
	if f.Role != nil {
		query = query.Where("role = ?", *f.Role)
	}
	if f.LoginDisabled != nil {
		query = query.Where("login_disabled = ?", *f.LoginDisabled)
	}
	if src := strings.TrimSpace(f.Source); src != "" {
		if src == "local" {
			query = query.Where("(source = ? OR source = '' OR source IS NULL)", "local")
		} else {
			query = query.Where("source = ?", src)
		}
	}
	if f.ExcludeLDAP {
		query = query.Where("(source IS NULL OR source <> ?)", "ldap")
	}
	now := common.GetTimestamp()
	activeSubCond := "SELECT 1 FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.user_id = users.id AND s.status = ? AND (s.end_at = 0 OR s.end_at > ?) AND p.status = ?"
	if plan := strings.TrimSpace(f.PlanFilter); plan != "" {
		if plan == "none" {
			query = query.Where("NOT EXISTS ("+activeSubCond+")", SubscriptionActive, now, PlanStatusEnabled)
		} else if pid, err := parseIntSafe(plan); err == nil && pid > 0 {
			query = query.Where("EXISTS ("+activeSubCond+" AND s.plan_id = ?)", SubscriptionActive, now, PlanStatusEnabled, pid)
		}
	}
	if f.CreatedFrom > 0 {
		query = query.Where("created_at >= ?", f.CreatedFrom)
	}
	if f.CreatedTo > 0 {
		query = query.Where("created_at <= ?", f.CreatedTo)
	}
	if f.Available != nil {
		cond := "(users.role >= ? OR (users.status = ? AND users.auto_groups IS NOT NULL AND users.auto_groups != '' AND EXISTS (" + activeSubCond + ")))"
		args := []any{common.RoleAdminUser, common.UserStatusEnabled, SubscriptionActive, now, PlanStatusEnabled}
		if *f.Available == 1 {
			query = query.Where(cond, args...)
		} else {
			query = query.Where("NOT "+cond, args...)
		}
	}
	return query
}

// ListUsersForAdmin 管理端用户列表：按关键字/字段/状态/分组/角色/登录权限/来源/套餐/创建时间筛选。
func ListUsersForAdmin(f AdminUserFilter, startIdx, num int) ([]*User, int64, error) {
	query := buildAdminUsersQuery(f).Omit("password", "access_token")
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

// ListUserIdsForAdmin 返回符合筛选条件的全部用户 ID（用于跨页全选后批量操作）。
func ListUserIdsForAdmin(f AdminUserFilter) ([]int, error) {
	var ids []int
	if err := buildAdminUsersQuery(f).Order("id asc").Pluck("id", &ids).Error; err != nil {
		return nil, err
	}
	return ids, nil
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
		"display_name":  user.DisplayName,
		"email":         NormalizeEmail(user.Email),
		"phone":         user.Phone,
		"department":    user.Department,
		"department_id": user.DepartmentId,
		"auto_groups":   newGroups,
		"status":        user.Status,
		"remark":        user.Remark,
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
	if user.Role >= common.RoleRootUser {
		return errors.New("不能删除超级管理员账号")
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
	// 用户删除后停用其名下生效订阅，避免残留 active 订阅被后续统计/重建账号误用。
	if err := DB.Model(&Subscription{}).Where("user_id = ? AND status = ?", id, SubscriptionActive).Update("status", SubscriptionInactive).Error; err != nil {
		return err
	}
	// 用户名有唯一索引且不包含 deleted_at，软删会导致同名账号再也无法创建/CAS 重新登录；这里直接硬删除用户行。
	if err := DB.Unscoped().Delete(&User{}, id).Error; err != nil {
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

// ResetUserPrimaryKeyForAdmin 重置指定用户的主密钥（列表展示的第一把）。
func ResetUserPrimaryKeyForAdmin(userId int) (*Token, error) {
	tokens, err := ListUserTokensForAdmin(userId)
	if err != nil {
		return nil, err
	}
	if len(tokens) == 0 {
		return nil, errors.New("该用户还没有密钥")
	}
	return ResetTokenKey(tokens[0].Id, userId)
}

// SetUserLoginDisabled 设置是否禁止该用户登录平台。禁用时会踢掉其现有登录会话，
// 但不会影响其名下密钥调用模型（密钥走 TokenAuth，不看登录状态）。
func SetUserLoginDisabled(userId int, disabled bool) error {
	if userId <= 0 {
		return errors.New("无效的用户 ID")
	}
	if err := DB.Model(&User{}).Where("id = ?", userId).Update("login_disabled", disabled).Error; err != nil {
		return err
	}
	_ = invalidateUserCache(userId)
	if disabled {
		_, _ = RevokeAllUserSessions(userId, "user_login_disabled")
	}
	return nil
}

// KeyMigrationRow describes one key → user migration result row.
type KeyMigrationRow struct {
	TokenId   int      `json:"token_id"`
	TokenName string   `json:"token_name"`
	Username  string   `json:"username"`
	UserId    int      `json:"user_id"`
	KeyPrefix string   `json:"key_prefix"`
	Groups    []string `json:"groups"`
	Status    string   `json:"status"`
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

// MigrateTokensToUsers 把某个用户名下的密钥迁成「一 Key 一用户」：
// 为每把密钥创建同名用户（username=密钥名，重名自动加后缀），并把 key 改绑到新用户。
// key 内容、名称、分组、套餐订阅都不变；dryRun 时只返回计划，不写库。
func MigrateTokensToUsers(ownerId int, password string, dryRun bool, tokenIds []int) ([]KeyMigrationRow, error) {
	if ownerId <= 0 {
		return nil, errors.New("无效的所属用户")
	}
	query := DB.Where("user_id = ?", ownerId)
	if len(tokenIds) > 0 {
		query = query.Where("id IN ?", tokenIds)
	}
	var tokens []Token
	if err := query.Order("id asc").Find(&tokens).Error; err != nil {
		return nil, err
	}

	reserved := map[string]bool{}
	nameExists := func(name string) bool {
		if reserved[name] {
			return true
		}
		var count int64
		if err := DB.Unscoped().Model(&User{}).Where("username = ?", name).Count(&count).Error; err != nil {
			return true
		}
		return count > 0
	}
	pickName := func(raw string, tokenId int) string {
		base := truncateRunes(strings.TrimSpace(raw), 20)
		if base == "" {
			base = "key-" + strconv.Itoa(tokenId)
		}
		candidate := base
		for suffix := 2; nameExists(candidate); suffix++ {
			tag := "-" + strconv.Itoa(suffix)
			candidate = truncateRunes(base, 20-len(tag)) + tag
		}
		reserved[candidate] = true
		return candidate
	}
	effectiveGroups := func(token *Token) []string {
		var auto []string
		if strings.TrimSpace(token.AutoGroups) != "" {
			_ = common.Unmarshal([]byte(token.AutoGroups), &auto)
		}
		groups := SplitGroupNames(strings.Join(auto, ","))
		if len(groups) > 0 {
			return groups
		}
		group := strings.TrimSpace(token.Group)
		if group == "" || group == "auto" {
			group = "default"
		}
		return []string{group}
	}

	// 迁移后新用户也要能继续用套餐：优先克隆原用户当前生效订阅；没有则使用系统默认套餐。
	ownerSub, ownerPlan, ownerSubErr := GetActiveSubscriptionByUser(ownerId)
	if ownerSubErr != nil {
		ownerSub, ownerPlan = nil, nil
	}
	defaultPlanId := identity_setting.GetIdentitySetting().DefaultPlanId
	if defaultPlanId > 0 {
		if p, pErr := GetPlanById(defaultPlanId); pErr != nil || p.Status != PlanStatusEnabled {
			defaultPlanId = 0
		}
	}

	var rows []KeyMigrationRow
	var createdUsers []*User
	keysToInvalidate := make([]string, 0, len(tokens))
	var err error
	for attempt := 1; attempt <= 5; attempt++ {
		rows = make([]KeyMigrationRow, 0, len(tokens))
		createdUsers = createdUsers[:0]
		keysToInvalidate = keysToInvalidate[:0]
		reserved = map[string]bool{}
		err = DB.Transaction(func(tx *gorm.DB) error {
			if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
				_ = tx.Exec("PRAGMA busy_timeout = 10000").Error
			}
			for index := range tokens {
				token := &tokens[index]
				username := pickName(token.Name, token.Id)
				groups := effectiveGroups(token)
				row := KeyMigrationRow{
					TokenId:   token.Id,
					TokenName: token.Name,
					Username:  username,
					KeyPrefix: token.GetMaskedKey(),
					Groups:    groups,
					Status:    "created",
				}
				if dryRun {
					rows = append(rows, row)
					continue
				}
				user := &User{
					Username:    username,
					Password:    password,
					DisplayName: truncateRunes(strings.TrimSpace(token.Name), 20),
					Role:        common.RoleCommonUser,
					Status:      common.UserStatusEnabled,
					Group:       "default",
					AutoGroups:  JoinGroupNames(groups),
					Source:      "local",
					Remark:      "由密钥迁移",
				}
				if err := user.InsertWithTx(tx, 0); err != nil {
					return err
				}
				if err := tx.Model(&Token{}).Where("id = ?", token.Id).Update("user_id", user.Id).Error; err != nil {
					return err
				}
				now := common.GetTimestamp()
				planId, startAt, endAt, note := 0, now, int64(0), ""
				if ownerSub != nil && ownerPlan != nil {
					planId, startAt, endAt, note = ownerSub.PlanId, ownerSub.StartAt, ownerSub.EndAt, "由密钥迁移继承原套餐"
				} else if defaultPlanId > 0 {
					planId, startAt, endAt, note = defaultPlanId, now, 0, "密钥迁移默认套餐"
				}
				if planId > 0 {
					sub := Subscription{
						PlanId: planId, UserId: user.Id, Status: SubscriptionActive,
						StartAt: startAt, EndAt: endAt, Note: note, CreatedBy: 0, CreatedAt: now,
					}
					if err := tx.Create(&sub).Error; err != nil {
						return err
					}
				}
				row.UserId = user.Id
				rows = append(rows, row)
				createdUsers = append(createdUsers, user)
				keysToInvalidate = append(keysToInvalidate, token.Key)
			}
			return nil
		})
		if err == nil {
			break
		}
		message := strings.ToLower(err.Error())
		if !strings.Contains(message, "locked") && !strings.Contains(message, "busy") {
			return nil, err
		}
	}
	if err != nil {
		return nil, err
	}
	if !dryRun {
		for _, user := range createdUsers {
			user.FinalizeOAuthUserCreation(0)
		}
	}
	for _, key := range keysToInvalidate {
		if cacheErr := invalidateTokenCacheForMutation(key); cacheErr != nil {
			common.SysLog(common.LogText("failed to invalidate token cache after key migration: %s", cacheErr.Error()))
		}
	}
	return rows, nil
}

// BulkSetUsersAutoGroups 批量设置用户可用分组，并同步各用户名下密钥的分组。
// 超级管理员账号会被跳过，返回实际更新的用户数。
func BulkSetUsersAutoGroups(ids []int, groups []string) (int, error) {
	if len(ids) == 0 {
		return 0, errors.New("未选择用户")
	}
	normalized := JoinGroupNames(SplitGroupNames(strings.Join(groups, ",")))
	var users []User
	if err := DB.Select("id", "role").Where("id IN ?", ids).Find(&users).Error; err != nil {
		return 0, err
	}
	targets := make([]int, 0, len(users))
	for _, user := range users {
		if user.Role >= common.RoleAdminUser {
			continue
		}
		targets = append(targets, user.Id)
	}
	if len(targets) == 0 {
		return 0, nil
	}
	if err := DB.Model(&User{}).Where("id IN ?", targets).Update("auto_groups", normalized).Error; err != nil {
		return 0, err
	}
	for _, id := range targets {
		_ = SyncUserTokensGroups(id)
		_ = invalidateUserCache(id)
	}
	return len(targets), nil
}

// DisableUserByExternalSync 目录同步发现用户已不存在时，彻底停用其访问：
// 账号状态禁用+禁止登录、名下密钥停用并清缓存、生效订阅停用、登录会话踢出。
func DisableUserByExternalSync(userId int, reason string) error {
	if userId <= 0 {
		return errors.New("无效的用户 ID")
	}
	var tokens []Token
	if err := DB.Select("id", "key").Where("user_id = ?", userId).Find(&tokens).Error; err == nil {
		for _, token := range tokens {
			if cacheErr := invalidateTokenCacheForMutation(token.Key); cacheErr != nil {
				common.SysLog(common.LogText("failed to invalidate token cache %d: %v", token.Id, cacheErr))
			}
		}
	}
	if err := DB.Model(&Token{}).Where("user_id = ?", userId).Update("status", common.TokenStatusDisabled).Error; err != nil {
		return err
	}
	if err := DB.Model(&Subscription{}).Where("user_id = ? AND status = ?", userId, SubscriptionActive).Update("status", SubscriptionInactive).Error; err != nil {
		return err
	}
	if err := DB.Model(&User{}).Where("id = ?", userId).Updates(map[string]any{
		"status":         common.UserStatusDisabled,
		"login_disabled": true,
	}).Error; err != nil {
		return err
	}
	if _, err := IncrementUserAuthVersionWithTx(DB, userId); err != nil {
		return err
	}
	_ = invalidateUserCache(userId)
	_, _ = RevokeAllUserSessions(userId, reason)
	return nil
}

// BulkSetUserDepartment 批量把普通用户移动到部门（deptId=0 表示移出部门）。
func BulkSetUserDepartment(userIds []int, deptId int, deptName string) (int64, error) {
	if len(userIds) == 0 {
		return 0, nil
	}
	var ids []int
	if err := DB.Model(&User{}).Where("id IN ? AND role < ?", userIds, common.RoleAdminUser).Pluck("id", &ids).Error; err != nil {
		return 0, err
	}
	if len(ids) == 0 {
		return 0, nil
	}
	joinedAt := int64(0)
	if deptId > 0 {
		joinedAt = common.GetTimestamp()
	}
	res := DB.Model(&User{}).Where("id IN ?", ids).Updates(map[string]any{
		"department_id":        deptId,
		"department":           deptName,
		"department_joined_at": joinedAt,
	})
	if res.Error != nil {
		return 0, res.Error
	}
	for _, id := range ids {
		_ = invalidateUserCache(id)
	}
	return res.RowsAffected, nil
}
