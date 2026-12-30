package controller

import (
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/setting/identity_setting"
	"github.com/xuri/excelize/v2"
)

// adminUserDTO 管理端用户列表返回结构（绝不包含密码哈希）。
type adminUserDTO struct {
	Id                int      `json:"id"`
	Username          string   `json:"username"`
	DisplayName       string   `json:"display_name"`
	Role              int      `json:"role"`
	Status            int      `json:"status"`
	LoginDisabled     bool     `json:"login_disabled"`
	Email             string   `json:"email"`
	Phone             string   `json:"phone"`
	Department        string   `json:"department"`
	DepartmentId      int      `json:"department_id"`
	Remark            string   `json:"remark"`
	AutoGroups        []string `json:"auto_groups"`
	Source            string   `json:"source"`
	PackTotal         int64    `json:"pack_total"`
	PackUsed          int64    `json:"pack_used"`
	BillingMode       string   `json:"billing_mode"`
	WalletBalance     int64    `json:"wallet_balance"`
	WalletBalanceUSD  float64  `json:"wallet_balance_usd"`
	TodayTokens       int64    `json:"today_tokens"`
	CreatedAt         int64    `json:"created_at"`
	LastLoginAt       int64    `json:"last_login_at"`
	TokenCount        int64    `json:"token_count"`
	KeyId             int      `json:"key_id"`
	KeyMasked         string   `json:"key_masked"`
	PlanTitle         string   `json:"plan_title"`
	PlanExpiresAt     int64    `json:"plan_expires_at"`
	SubscriptionId    int      `json:"subscription_id"`
	Available         bool     `json:"available"`
	UnavailableReason string   `json:"unavailable_reason"`
}

func toAdminUserDTO(user *model.User, tokenCount int64) adminUserDTO {
	return toAdminUserDTOWithUsage(user, tokenCount, 0)
}

func toAdminUserDTOWithUsage(user *model.User, tokenCount, todayTokens int64) adminUserDTO {
	return adminUserDTO{
		Id:            user.Id,
		Username:      user.Username,
		DisplayName:   user.DisplayName,
		Role:          user.Role,
		Status:        user.Status,
		LoginDisabled: user.LoginDisabled,
		Email:         user.Email,
		Phone:         user.Phone,
		Department:    user.Department,
		DepartmentId:  user.DepartmentId,
		Remark:        user.Remark,
		AutoGroups:    user.AutoGroupList(),
		Source:        user.Source,
		PackTotal:     user.PackTotal,
		PackUsed:      user.PackUsed,
		BillingMode:   model.NormalizeBillingMode(user.BillingMode),
		WalletBalance: user.WalletBalance,
		WalletBalanceUSD: func() float64 {
			if common.QuotaPerUnit > 0 {
				return float64(user.WalletBalance) / common.QuotaPerUnit
			}
			return 0
		}(),
		TodayTokens: todayTokens,
		CreatedAt:   user.CreatedAt,
		LastLoginAt: user.LastLoginAt,
		TokenCount:  tokenCount,
	}
}

func parseAdminUserFilter(c *gin.Context) model.AdminUserFilter {
	f := model.AdminUserFilter{
		Keyword:     c.Query("keyword"),
		Username:    c.Query("username"),
		DisplayName: c.Query("display_name"),
		Email:       c.Query("email"),
		Phone:       c.Query("phone"),
		Department:  c.Query("department"),
		Group:       c.Query("group"),
		Source:      c.Query("source"),
		PlanFilter:  c.Query("plan"),
	}
	if raw := c.Query("department_id"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v > 0 {
			f.DepartmentId = v
		}
	}
	if raw := c.Query("status"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil {
			f.Status = &v
		}
	}
	if raw := c.Query("role"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil {
			f.Role = &v
		}
	}
	switch c.Query("login_disabled") {
	case "1":
		v := true
		f.LoginDisabled = &v
	case "0":
		v := false
		f.LoginDisabled = &v
	}
	if raw := c.Query("available"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil {
			f.Available = &v
		}
	}
	if v, err := strconv.ParseInt(c.Query("created_from"), 10, 64); err == nil && v > 0 {
		f.CreatedFrom = v
	}
	if v, err := strconv.ParseInt(c.Query("created_to"), 10, 64); err == nil && v > 0 {
		f.CreatedTo = v
	}
	// LDAP 关闭时永久隐藏所有 LDAP 用户：无论筛选来源还是传 include_ldap 都不返回
	if !identity_setting.GetIdentitySetting().LDAPEnabled {
		f.ExcludeLDAP = true
	}
	return f
}

// AdminListUsers 管理端：用户列表（分页 + 能筛尽筛筛选）。
func AdminListUsers(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	filter := parseAdminUserFilter(c)
	users, total, err := model.ListUsersForAdmin(filter, pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	ids := make([]int, 0, len(users))
	for _, u := range users {
		ids = append(ids, u.Id)
	}
	counts := make(map[int]int64, len(users))
	if len(ids) > 0 {
		var rows []struct {
			UserId int
			Count  int64
		}
		model.DB.Model(&model.Token{}).Select("user_id, COUNT(*) AS count").
			Where("user_id IN ?", ids).Group("user_id").Scan(&rows)
		for _, r := range rows {
			counts[r.UserId] = r.Count
		}
	}
	todayUsage := model.GetUsersTodayTokenUsage(ids, common.GetTimestamp())
	tokenInfo, planInfo := buildUserAdminTokenInfo(ids)
	items := make([]adminUserDTO, 0, len(users))
	for _, u := range users {
		dto := toAdminUserDTOWithUsage(u, counts[u.Id], todayUsage[u.Id])
		if tk, ok := tokenInfo[u.Id]; ok {
			dto.KeyId = tk.id
			dto.KeyMasked = tk.masked
		}
		pi, hasPi := planInfo[u.Id]
		if hasPi {
			dto.PlanTitle = pi.title
			dto.PlanExpiresAt = pi.expiresAt
			dto.SubscriptionId = pi.subscriptionId
		}
		now := common.GetTimestamp()
		if dto.Role >= common.RoleAdminUser {
			dto.Available = true
		} else {
			reasons := make([]string, 0, 4)
			if dto.Status != common.UserStatusEnabled {
				reasons = append(reasons, "账号已禁用")
			}
			if len(dto.AutoGroups) == 0 {
				reasons = append(reasons, "未绑定分组")
			}
			switch model.NormalizeBillingMode(u.BillingMode) {
			case model.BillingModeTokenPack:
				if u.PackTotal <= 0 || u.PackUsed >= u.PackTotal {
					reasons = append(reasons, "Token包已用完")
				}
			case model.BillingModeWallet:
				if u.WalletBalance <= 0 {
					reasons = append(reasons, "钱包余额不足")
				}
			default:
				if !hasPi || !pi.hasPlan {
					reasons = append(reasons, "未分配套餐")
				} else if pi.expiresAt > 0 && pi.expiresAt <= now {
					reasons = append(reasons, "套餐已到期")
				}
			}
			dto.Available = len(reasons) == 0
			dto.UnavailableReason = strings.Join(reasons, "、")
		}
		items = append(items, dto)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":        items,
			"total":        total,
			"page":         pageInfo.Page,
			"page_size":    pageInfo.GetPageSize(),
			"ldap_enabled": identity_setting.GetIdentitySetting().LDAPEnabled,
		},
	})
}

// AdminListUserIds 返回当前筛选条件下的全部用户 ID（用户管理跨页全选/批量操作）。
func AdminListUserIds(c *gin.Context) {
	ids, err := model.ListUserIdsForAdmin(parseAdminUserFilter(c))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    gin.H{"ids": ids, "total": len(ids)},
	})
}

type adminCreateUserPayload struct {
	Username     string   `json:"username"`
	Password     string   `json:"password"`
	DisplayName  string   `json:"display_name"`
	Email        string   `json:"email"`
	Phone        string   `json:"phone"`
	Department   string   `json:"department"`
	DepartmentId int      `json:"department_id"`
	AutoGroups   []string `json:"auto_groups"`
	Role         int      `json:"role"`
}

// AdminCreateUser 管理端：新建用户并自动创建一个默认密钥。
func AdminCreateUser(c *gin.Context) {
	var payload adminCreateUserPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	username := strings.TrimSpace(payload.Username)
	if username == "" {
		common.ApiErrorT(c, "请输入用户名")
		return
	}
	password := strings.TrimSpace(payload.Password)
	if password == "" {
		password = common.GetRandomString(12)
	}
	if len(password) < 8 {
		common.ApiErrorT(c, "密码至少 8 位")
		return
	}
	if payload.DepartmentId > 0 {
		dept, deptErr := model.GetDepartment(payload.DepartmentId)
		if deptErr != nil {
			common.ApiErrorT(c, "部门不存在")
			return
		}
		payload.Department = dept.Name
	}
	joinedAt := int64(0)
	if payload.DepartmentId > 0 {
		joinedAt = common.GetTimestamp()
	}
	user := &model.User{
		Username:           username,
		DisplayName:        strings.TrimSpace(payload.DisplayName),
		Email:              strings.TrimSpace(payload.Email),
		Phone:              strings.TrimSpace(payload.Phone),
		Department:         strings.TrimSpace(payload.Department),
		DepartmentId:       payload.DepartmentId,
		DepartmentJoinedAt: joinedAt,
		AutoGroups:         model.JoinGroupNames(payload.AutoGroups),
		Role:               payload.Role,
	}
	if user.Role == 0 {
		user.Role = common.RoleCommonUser
	}
	if user.Role != common.RoleCommonUser && user.Role != common.RoleAdminUser {
		common.ApiErrorT(c, "不支持的角色")
		return
	}
	if !canManageTargetRole(c.GetInt("role"), user.Role) {
		common.ApiErrorT(c, "无权创建同级或更高级别角色")
		return
	}
	token, err := model.CreateUserForAdmin(user, password)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"user":     toAdminUserDTO(user, 1),
			"password": password,
			"token":    gin.H{"id": token.Id, "key": token.Key},
		},
	})
}

type adminUpdateUserPayload struct {
	Id           int       `json:"id"`
	DisplayName  string    `json:"display_name"`
	Email        string    `json:"email"`
	Phone        string    `json:"phone"`
	Department   string    `json:"department"`
	DepartmentId *int      `json:"department_id"`
	AutoGroups   *[]string `json:"auto_groups"`
	Role         *int      `json:"role"`
	Status       int       `json:"status"`
	Remark       *string   `json:"remark"`
	Password     string    `json:"password"`
}

// AdminUpdateUser 管理端：编辑用户信息 / 分组绑定 / 状态。
func AdminUpdateUser(c *gin.Context) {
	var payload adminUpdateUserPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if payload.Id <= 0 {
		common.ApiErrorT(c, "缺少用户 ID")
		return
	}
	user, err := model.GetUserForAdmin(payload.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	myRole := c.GetInt("role")
	if !canManageTargetRole(myRole, user.Role) {
		common.ApiErrorT(c, "无权操作同级或更高级别账号")
		return
	}
	if payload.Status == 0 {
		payload.Status = user.Status
	}
	user.DisplayName = strings.TrimSpace(payload.DisplayName)
	user.Email = strings.TrimSpace(payload.Email)
	user.Phone = strings.TrimSpace(payload.Phone)
	user.Department = strings.TrimSpace(payload.Department)
	oldDeptId := user.DepartmentId
	if payload.DepartmentId != nil {
		user.DepartmentId = *payload.DepartmentId
		if user.DepartmentId != oldDeptId {
			if user.DepartmentId > 0 {
				user.DepartmentJoinedAt = common.GetTimestamp()
			} else {
				user.DepartmentJoinedAt = 0
			}
		}
		if user.DepartmentId > 0 {
			if dept, deptErr := model.GetDepartment(user.DepartmentId); deptErr == nil {
				user.Department = dept.Name
			}
		}
	}
	if payload.Remark != nil {
		user.Remark = *payload.Remark
	}
	user.Status = payload.Status
	if payload.AutoGroups != nil {
		user.AutoGroups = model.JoinGroupNames(*payload.AutoGroups)
	}
	if payload.Role != nil && *payload.Role != user.Role {
		role := *payload.Role
		if role != common.RoleCommonUser && role != common.RoleAdminUser {
			common.ApiErrorT(c, "不支持的角色")
			return
		}
		if !canManageTargetRole(myRole, role) {
			common.ApiErrorT(c, "无权授予同级或更高级别角色")
			return
		}
		if user.Role >= common.RoleRootUser {
			common.ApiErrorT(c, "不能修改超级管理员角色")
			return
		}
		if user.Id == c.GetInt("id") {
			common.ApiErrorT(c, "不能修改自己的角色")
			return
		}
		user.Role = role
	}
	if payload.Password != "" && len(payload.Password) < 8 {
		common.ApiErrorT(c, "密码至少 8 位")
		return
	}
	if err := model.UpdateUserForAdmin(user, payload.Password); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": toAdminUserDTO(user, 0)})
}

// AdminDeleteUser 管理端：删除用户。
func AdminDeleteUser(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的用户 ID")
		return
	}
	if id == c.GetInt("id") {
		common.ApiErrorT(c, "不能删除当前登录账号")
		return
	}
	target, err := model.GetUserForAdmin(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if target.Role >= common.RoleRootUser {
		common.ApiErrorT(c, "不能删除超级管理员账号")
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorT(c, "无权删除同级或更高级别账号")
		return
	}
	if err := model.DeleteUserForAdmin(id); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}

type adminResetPasswordPayload struct {
	Password string `json:"password"`
}

// AdminResetUserPassword 管理端：重置用户密码。
func AdminResetUserPassword(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的用户 ID")
		return
	}
	target, err := model.GetUserForAdmin(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorT(c, "无权重置同级或更高级别账号密码")
		return
	}
	if target.Source == "ldap" || target.Source == "cas" {
		common.ApiErrorT(c, "CAS/LDAP 用户不支持重置密码，仅支持重置密钥")
		return
	}
	var payload adminResetPasswordPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	password := strings.TrimSpace(payload.Password)
	if password == "" {
		password = common.GetRandomString(12)
	}
	if len(password) < 8 {
		common.ApiErrorT(c, "密码至少 8 位")
		return
	}
	if err := model.ResetUserPassword(id, password); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"password": password}})
}

// AdminResetUserKey 管理端：重置用户主密钥（旧密钥立即失效）。
func AdminResetUserKey(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的用户 ID")
		return
	}
	target, err := model.GetUserForAdmin(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorT(c, "无权重置同级或更高级别账号的密钥")
		return
	}
	token, err := model.ResetUserPrimaryKeyForAdmin(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"id":  token.Id,
			"key": token.GetFullKey(),
		},
	})
}

// excelColumnAliases 列名别名（小写匹配）。
var excelColumnAliases = map[string][]string{
	"username":    {"用户名", "账号", "username", "user name", "user_name", "account"},
	"displayName": {"姓名", "名字", "display_name", "displayname", "name"},
	"email":       {"邮箱", "电子邮箱", "email", "mail"},
	"phone":       {"手机", "手机号", "电话", "phone", "mobile"},
	"department":  {"部门", "department", "dept"},
	"groups":      {"分组", "可用分组", "groups", "group", "auto_groups"},
	"role":        {"角色", "是否管理员", "role", "is_admin"},
}

// parseRoleCell 把 Excel 里的角色列解析成角色值（默认普通用户）。
func parseRoleCell(raw string) int {
	v := strings.ToLower(strings.TrimSpace(raw))
	switch v {
	case "管理员", "admin", "administrator", "是", "yes", "true", "1", "10":
		return common.RoleAdminUser
	}
	return common.RoleCommonUser
}

func matchExcelColumn(header string) string {
	normalized := strings.ToLower(strings.TrimSpace(header))
	if normalized == "" {
		return ""
	}
	// 先用精确匹配（避免 "username" 被 "name" 误判成 displayName），
	// 再做包含匹配并优先最长别名。
	bestKey, bestLen := "", 0
	for key, aliases := range excelColumnAliases {
		for _, alias := range aliases {
			a := strings.ToLower(alias)
			if normalized == a {
				return key
			}
			if strings.Contains(normalized, a) && len(a) > bestLen {
				bestKey, bestLen = key, len(a)
			}
		}
	}
	return bestKey
}

// AdminImportUsers 管理端：Excel 批量导入用户（自动生成密码并创建默认密钥）。
func AdminImportUsers(c *gin.Context) {
	file, _, err := c.Request.FormFile("file")
	if err != nil {
		common.ApiErrorT(c, "请上传 Excel 文件")
		return
	}
	defer file.Close()
	raw, err := io.ReadAll(file)
	if err != nil {
		common.ApiErrorT(c, "读取文件失败")
		return
	}
	f, err := excelize.OpenReader(strings.NewReader(string(raw)))
	if err != nil {
		common.ApiErrorT(c, "解析 Excel 失败")
		return
	}
	defer f.Close()
	sheet := f.GetSheetName(0)
	rows, err := f.GetRows(sheet)
	if err != nil || len(rows) == 0 {
		common.ApiErrorT(c, "Excel 内容为空")
		return
	}
	// 尝试从表头识别列
	colIndex := map[string]int{}
	for idx, cell := range rows[0] {
		if key := matchExcelColumn(cell); key != "" {
			if _, exists := colIndex[key]; !exists {
				colIndex[key] = idx
			}
		}
	}
	hasHeader := len(colIndex) > 0
	if !hasHeader {
		// 无表头：按固定列序 [用户名, 姓名, 邮箱, 手机, 部门, 分组]
		colIndex = map[string]int{"username": 0, "displayName": 1, "email": 2, "phone": 3, "department": 4, "groups": 5}
	}
	cell := func(row []string, key string) string {
		idx, ok := colIndex[key]
		if !ok || idx >= len(row) {
			return ""
		}
		return strings.TrimSpace(row[idx])
	}
	start := 1
	if !hasHeader {
		start = 0
	}
	type importRow struct {
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Password    string `json:"password"`
		TokenKey    string `json:"token_key"`
		Error       string `json:"error,omitempty"`
	}
	results := make([]importRow, 0)
	successCount, failCount := 0, 0
	for i := start; i < len(rows); i++ {
		row := rows[i]
		username := cell(row, "username")
		if username == "" {
			continue
		}
		item := importRow{
			Username:    username,
			DisplayName: cell(row, "displayName"),
		}
		password := common.GetRandomString(12)
		role := parseRoleCell(cell(row, "role"))
		if !canManageTargetRole(c.GetInt("role"), role) {
			item.Error = "无权导入同级或更高级别角色"
			failCount++
			results = append(results, item)
			continue
		}
		user := &model.User{
			Username:    username,
			DisplayName: item.DisplayName,
			Email:       cell(row, "email"),
			Phone:       cell(row, "phone"),
			Department:  cell(row, "department"),
			AutoGroups:  model.JoinGroupNames(model.SplitGroupNames(cell(row, "groups"))),
			Role:        role,
			Source:      "import",
		}
		token, createErr := model.CreateUserForAdmin(user, password)
		if createErr != nil {
			item.Error = createErr.Error()
			failCount++
		} else {
			item.Password = password
			item.TokenKey = token.Key
			successCount++
		}
		results = append(results, item)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"items":   results,
			"success": successCount,
			"failed":  failCount,
		},
	})
}

// AdminSetUserLoginAccess 管理端：设置是否允许该用户登录平台（不影响其密钥调用）。
func AdminSetUserLoginAccess(c *gin.Context) {
	var payload struct {
		Id         int   `json:"id"`
		AllowLogin *bool `json:"allow_login"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if payload.Id <= 0 || payload.AllowLogin == nil {
		common.ApiErrorT(c, "缺少参数")
		return
	}
	if payload.Id == c.GetInt("id") {
		common.ApiErrorT(c, "不能修改自己的登录权限")
		return
	}
	target, err := model.GetUserForAdmin(payload.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !canManageTargetRole(c.GetInt("role"), target.Role) {
		common.ApiErrorT(c, "无权修改同级或更高级别账号的登录权限")
		return
	}
	disabled := !*payload.AllowLogin
	if err := model.SetUserLoginDisabled(payload.Id, disabled); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    gin.H{"id": payload.Id, "login_disabled": disabled},
	})
}

// AdminMigrateKeys 管理端：把调用者名下的密钥迁成独立用户（一 Key 一用户）。
// 默认 dry_run 只返回映射计划；dry_run=false 时才真正建用户、改绑密钥。
func AdminMigrateKeys(c *gin.Context) {
	if c.GetInt("role") < common.RoleRootUser {
		common.ApiErrorT(c, "只有超级管理员可以执行密钥迁移")
		return
	}
	var payload struct {
		DryRun         *bool  `json:"dry_run"`
		Password       string `json:"password"`
		TokenIds       []int  `json:"token_ids"`
		CreateAdminKey bool   `json:"create_admin_key"`
	}
	_ = c.ShouldBindJSON(&payload)
	dryRun := true
	if payload.DryRun != nil {
		dryRun = *payload.DryRun
	}
	password := strings.TrimSpace(payload.Password)
	if !dryRun && len(password) < 8 {
		common.ApiErrorT(c, "初始密码至少 8 位")
		return
	}
	ownerId := c.GetInt("id")
	rows, err := model.MigrateTokensToUsers(ownerId, password, dryRun, payload.TokenIds)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var adminToken gin.H
	if !dryRun && payload.CreateAdminKey {
		var count int64
		model.DB.Model(&model.Token{}).Where("user_id = ?", ownerId).Count(&count)
		if count == 0 {
			owner, err := model.GetUserForAdmin(ownerId)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			token, err := model.NewDefaultToken(owner, "admin")
			if err != nil {
				common.ApiError(c, err)
				return
			}
			adminToken = gin.H{"id": token.Id, "key": token.Key, "name": token.Name}
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"dry_run":     dryRun,
			"rows":        rows,
			"admin_token": adminToken,
		},
	})
}

type adminUserTokenBrief struct {
	id     int
	masked string
}

type adminUserPlanBrief struct {
	title          string
	expiresAt      int64
	hasPlan        bool
	subscriptionId int
}

// buildUserAdminTokenInfo 汇总每个用户在列表里需要的密钥（第一把）与套餐信息：
// 生效中的套餐取订阅的套餐名与到期时间；没有订阅时按计费模式回退成
// 「未分配」「Token 包」「钱包余额」，到期时间取密钥自身到期时间。
func buildUserAdminTokenInfo(userIds []int) (map[int]adminUserTokenBrief, map[int]adminUserPlanBrief) {
	tokenMap := make(map[int]adminUserTokenBrief, len(userIds))
	planMap := make(map[int]adminUserPlanBrief, len(userIds))
	if len(userIds) == 0 {
		return tokenMap, planMap
	}
	var tokens []model.Token
	if err := model.DB.Where("user_id IN ?", userIds).Order("id asc").Find(&tokens).Error; err != nil {
		return tokenMap, planMap
	}
	firstToken := make(map[int]model.Token, len(userIds))
	for i := range tokens {
		tk := tokens[i]
		if _, ok := firstToken[tk.UserId]; !ok {
			firstToken[tk.UserId] = tk
			tokenMap[tk.UserId] = adminUserTokenBrief{id: tk.Id, masked: tk.GetMaskedKey()}
		}
	}
	now := common.GetTimestamp()
	subsByUser := make(map[int]model.Subscription, len(userIds))
	{
		var subs []model.Subscription
		if err := model.DB.Where("user_id IN ? AND status = ?", userIds, model.SubscriptionActive).Order("id asc").Find(&subs).Error; err == nil {
			for _, sub := range subs {
				expired := sub.EndAt != 0 && sub.EndAt <= now
				if existing, ok := subsByUser[sub.UserId]; ok {
					existingExpired := existing.EndAt != 0 && existing.EndAt <= now
					if !existingExpired && expired {
						continue // 保留仍生效的那份，展示已到期的最近一份
					}
				}
				subsByUser[sub.UserId] = sub
			}
		}
	}
	planTitleByID := make(map[int]string)
	if plans, err := model.GetAllPlans(); err == nil {
		for _, plan := range plans {
			if plan.Status == model.PlanStatusEnabled {
				planTitleByID[plan.Id] = plan.Title
			}
		}
	}
	usersByID := make(map[int]model.User, len(userIds))
	{
		var users []model.User
		if err := model.DB.Select("id", "billing_mode").Where("id IN ?", userIds).Find(&users).Error; err == nil {
			for _, user := range users {
				usersByID[user.Id] = user
			}
		}
	}
	for _, userId := range userIds {
		tk, hasToken := firstToken[userId]
		title := ""
		expiresAt := int64(-1)
		if hasToken {
			expiresAt = tk.ExpiredTime
			if expiresAt == 0 {
				expiresAt = -1
			}
		}
		hasPlan := false
		subscriptionId := 0
		mode := model.NormalizeBillingMode(usersByID[userId].BillingMode)
		if mode == model.BillingModeTokenPack {
			title = "Token 包"
			expiresAt = -1
		} else if mode == model.BillingModeWallet {
			title = "钱包余额"
			expiresAt = -1
		} else {
			if sub, ok := subsByUser[userId]; ok {
				subscriptionId = sub.Id
				if planTitle, exists := planTitleByID[sub.PlanId]; exists {
					title = planTitle
					hasPlan = true
					expiresAt = sub.EndAt
					if expiresAt == 0 {
						expiresAt = -1
					}
				}
			}
			if title == "" {
				title = "未分配"
			}
		}
		planMap[userId] = adminUserPlanBrief{title: title, expiresAt: expiresAt, hasPlan: hasPlan, subscriptionId: subscriptionId}
	}
	return tokenMap, planMap
}

// AdminBulkSetUserGroups 管理端：批量为用户分配分组（同步其密钥分组）。
func AdminBulkSetUserGroups(c *gin.Context) {
	var payload struct {
		Ids        []int    `json:"ids"`
		AutoGroups []string `json:"auto_groups"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if len(payload.Ids) == 0 {
		common.ApiErrorT(c, "请选择用户")
		return
	}
	updated, err := model.BulkSetUsersAutoGroups(payload.Ids, payload.AutoGroups)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"updated": updated}})
}

// AdminBulkSetUserLoginAccess 管理端：批量设置是否允许用户登录（跳过自己与超级管理员）。
func AdminBulkSetUserLoginAccess(c *gin.Context) {
	var payload struct {
		Ids        []int `json:"ids"`
		AllowLogin *bool `json:"allow_login"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if len(payload.Ids) == 0 || payload.AllowLogin == nil {
		common.ApiErrorT(c, "缺少参数")
		return
	}
	disabled := !*payload.AllowLogin
	updated := 0
	skipped := 0
	for _, id := range payload.Ids {
		if id <= 0 || id == c.GetInt("id") {
			skipped++
			continue
		}
		target, err := model.GetUserForAdmin(id)
		if err != nil {
			skipped++
			continue
		}
		if !canManageTargetRole(c.GetInt("role"), target.Role) {
			skipped++
			continue
		}
		if err := model.SetUserLoginDisabled(id, disabled); err != nil {
			skipped++
			continue
		}
		updated++
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"updated": updated, "skipped": skipped}})
}

type adminBulkDepartmentPayload struct {
	UserIds      []int `json:"user_ids"`
	DepartmentId int   `json:"department_id"`
}

// AdminBulkSetUserDepartment 批量移动用户到部门（department_id=0 移出部门）。
func AdminBulkSetUserDepartment(c *gin.Context) {
	var payload adminBulkDepartmentPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiErrorT(c, "参数不合法")
		return
	}
	if len(payload.UserIds) == 0 {
		common.ApiErrorT(c, "请选择用户")
		return
	}
	deptName := ""
	if payload.DepartmentId > 0 {
		dept, err := model.GetDepartment(payload.DepartmentId)
		if err != nil {
			common.ApiErrorT(c, "部门不存在")
			return
		}
		deptName = dept.Name
	}
	if payload.DepartmentId < 0 {
		common.ApiErrorT(c, "无效的部门")
		return
	}
	count, err := model.BulkSetUserDepartment(payload.UserIds, payload.DepartmentId, deptName)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"updated": count}})
}
