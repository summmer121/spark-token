package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
)

type departmentView struct {
	model.Department
	MemberCount       int64  `json:"member_count"`
	DirectMemberCount int64  `json:"direct_member_count"`
	SubtreeUsed       int64  `json:"subtree_used"`
	AllocatedTokens   int64  `json:"allocated_tokens"`
	ManagerName       string `json:"manager_name"`
	ManagerUsername   string `json:"manager_username"`
}

func isPlatformAdmin(c *gin.Context) bool {
	return c.GetInt("role") >= common.RoleAdminUser
}

// DepartmentTree 返回当前用户可见部门列表（含统计；前端自行组装树）。
func DepartmentTree(c *gin.Context) {
	userId := c.GetInt("id")
	depts, err := model.VisibleDepartments(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	type managerBrief struct {
		Id          int
		Username    string
		DisplayName string
	}
	managerIds := make([]int, 0)
	seenManager := make(map[int]bool)
	for i := range depts {
		id := depts[i].ManagerUserId
		if id > 0 && !seenManager[id] {
			seenManager[id] = true
			managerIds = append(managerIds, id)
		}
	}
	managers := make(map[int]managerBrief)
	if len(managerIds) > 0 {
		var briefs []managerBrief
		_ = model.DB.Table("users").Select("id, username, display_name").
			Where("id IN ?", managerIds).Scan(&briefs).Error
		for _, b := range briefs {
			managers[b.Id] = b
		}
	}
	views := make([]departmentView, 0, len(depts))
	for i := range depts {
		d := depts[i]
		m := managers[d.ManagerUserId]
		views = append(views, departmentView{
			Department:        d,
			MemberCount:       model.DepartmentMemberCount(&d),
			DirectMemberCount: model.DepartmentDirectMemberCount(&d),
			SubtreeUsed:       model.DepartmentSubtreeUsedTokens(&d),
			AllocatedTokens:   model.DepartmentSubtreeAllocatedTokens(&d),
			ManagerName:       m.DisplayName,
			ManagerUsername:   m.Username,
		})
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": views})
}

type departmentSavePayload struct {
	Id            int    `json:"id"`
	Name          string `json:"name"`
	ParentId      int    `json:"parent_id"`
	ManagerUserId int    `json:"manager_user_id"`
	TokenQuota    int64  `json:"token_quota"`
	Remark        string `json:"remark"`
}

func DepartmentSave(c *gin.Context) {
	var p departmentSavePayload
	if err := c.ShouldBindJSON(&p); err != nil {
		common.ApiErrorT(c, "参数不合法")
		return
	}
	actor := c.GetInt("id")
	admin := isPlatformAdmin(c)
	if !model.IsDepartmentAdmin(actor) {
		common.ApiErrorT(c, "无权管理此部门")
		return
	}
	if p.Id > 0 {
		old, err := model.GetDepartment(p.Id)
		if err != nil {
			common.ApiErrorT(c, "部门不存在")
			return
		}
		if !admin && !model.CanManageDepartment(actor, p.Id) {
			common.ApiErrorT(c, "无权修改此部门")
			return
		}
		if p.ParentId != old.ParentId {
			if !admin && (p.ParentId <= 0 || !model.CanManageDepartment(actor, p.ParentId)) {
				common.ApiErrorT(c, "无权调整到该上级部门")
				return
			}
		}
	} else {
		if !admin {
			if p.ParentId <= 0 || !model.CanManageDepartment(actor, p.ParentId) {
				common.ApiErrorT(c, "部门管理员只能在自己管理的部门下创建下级部门")
				return
			}
		}
	}
	if !admin && p.ManagerUserId > 0 && p.ManagerUserId != actor && !model.CanManageUser(actor, p.ManagerUserId) {
		common.ApiErrorT(c, "只能指定本部门内成员为部门管理员")
		return
	}
	d := &model.Department{
		Id:            p.Id,
		Name:          p.Name,
		ParentId:      p.ParentId,
		ManagerUserId: p.ManagerUserId,
		TokenQuota:    p.TokenQuota,
		Remark:        p.Remark,
	}
	if err := model.ValidateDepartmentQuota(d); err != nil {
		common.ApiError(c, err)
		return
	}
	saved, err := model.SaveDepartment(d)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": saved})
}

func DepartmentDelete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的部门 ID")
		return
	}
	if !model.CanManageDepartment(c.GetInt("id"), id) {
		common.ApiErrorT(c, "无权删除此部门")
		return
	}
	if err := model.DeleteDepartment(id); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

func departmentUserDTO(u *model.User) gin.H {
	return gin.H{
		"id":            u.Id,
		"username":      u.Username,
		"display_name":  u.DisplayName,
		"email":         u.Email,
		"phone":         u.Phone,
		"department":    u.Department,
		"department_id": u.DepartmentId,
		"auto_groups":   model.SplitGroupNames(u.AutoGroups),
		"status":        u.Status,
		"created_at":    u.CreatedAt,
	}
}

func DepartmentUsers(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的部门 ID")
		return
	}
	if !model.CanManageDepartment(c.GetInt("id"), id) {
		common.ApiErrorT(c, "无权查看此部门成员")
		return
	}
	users, err := model.ListDepartmentUsers(id, c.Query("keyword"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	out := make([]gin.H, 0, len(users))
	for _, u := range users {
		out = append(out, departmentUserDTO(u))
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": out})
}

type departmentUserSavePayload struct {
	Id           int      `json:"id"`
	DepartmentId int      `json:"department_id"`
	Username     string   `json:"username"`
	Password     string   `json:"password"`
	DisplayName  string   `json:"display_name"`
	Email        string   `json:"email"`
	Phone        string   `json:"phone"`
	AutoGroups   []string `json:"auto_groups"`
	Status       *int     `json:"status"`
}

func DepartmentUserSave(c *gin.Context) {
	var p departmentUserSavePayload
	if err := c.ShouldBindJSON(&p); err != nil {
		common.ApiErrorT(c, "参数不合法")
		return
	}
	actor := c.GetInt("id")
	dept, err := model.GetDepartment(p.DepartmentId)
	if err != nil {
		common.ApiErrorT(c, "部门不存在")
		return
	}
	if !model.CanManageDepartment(actor, dept.Id) {
		common.ApiErrorT(c, "无权管理此部门成员")
		return
	}
	if p.Id <= 0 {
		username := strings.TrimSpace(p.Username)
		if username == "" {
			common.ApiErrorT(c, "请输入用户名")
			return
		}
		password := strings.TrimSpace(p.Password)
		if password == "" {
			password = common.GetRandomString(12)
		}
		if len(password) < 8 {
			common.ApiErrorT(c, "密码至少 8 位")
			return
		}
		groups := p.AutoGroups
		if len(groups) == 0 {
			groups = []string{"default"}
		}
		user := &model.User{
			Username:     username,
			DisplayName:  strings.TrimSpace(p.DisplayName),
			Email:        strings.TrimSpace(p.Email),
			Phone:        strings.TrimSpace(p.Phone),
			Department:   dept.Name,
			DepartmentId: dept.Id,
			AutoGroups:   model.JoinGroupNames(groups),
			Role:         common.RoleCommonUser,
			Status:       common.UserStatusEnabled,
		}
		token, err := model.CreateUserForAdmin(user, password)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
			"user": departmentUserDTO(user), "password": password,
			"token": gin.H{"id": token.Id, "key": token.Key},
		}})
		return
	}
	target, err := model.GetUserForAdmin(p.Id)
	if err != nil {
		common.ApiErrorT(c, "用户不存在")
		return
	}
	if !model.CanManageUser(actor, target.Id) {
		common.ApiErrorT(c, "无权修改该用户")
		return
	}
	target.DisplayName = strings.TrimSpace(p.DisplayName)
	target.Email = strings.TrimSpace(p.Email)
	target.Phone = strings.TrimSpace(p.Phone)
	target.Department = dept.Name
	target.DepartmentId = dept.Id
	if len(p.AutoGroups) > 0 {
		target.AutoGroups = model.JoinGroupNames(p.AutoGroups)
	}
	if p.Status != nil {
		target.Status = *p.Status
	}
	if p.Password != "" && len(p.Password) < 8 {
		common.ApiErrorT(c, "密码至少 8 位")
		return
	}
	if err := model.UpdateUserForAdmin(target, p.Password); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": departmentUserDTO(target)})
}

func DepartmentUserDelete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的用户 ID")
		return
	}
	if id == c.GetInt("id") {
		common.ApiErrorT(c, "不能删除自己")
		return
	}
	if !model.CanManageUser(c.GetInt("id"), id) {
		common.ApiErrorT(c, "无权删除该用户")
		return
	}
	if err := model.DeleteUserForAdmin(id); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// DepartmentPackRequests 部门内（含下级）用户的 Token 申请列表。
func DepartmentPackRequests(c *gin.Context) {
	userId := c.GetInt("id")
	admin := isPlatformAdmin(c)
	depts, err := model.VisibleDepartments(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	ids := make([]int, 0, len(depts))
	for _, d := range depts {
		ids = append(ids, d.Id)
	}
	query := model.DB.Table("user_pack_requests").
		Joins("JOIN users ON users.id = user_pack_requests.user_id").
		Where("users.deleted_at IS NULL")
	if !admin {
		if len(ids) == 0 {
			c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": []any{}, "total": 0}})
			return
		}
		query = query.Where(
			"(user_pack_requests.approver_dept_id IN ? OR (user_pack_requests.approver_dept_id = 0 AND users.department_id IN ?))",
			ids, ids,
		)
	}
	if raw := c.Query("status"); raw != "" {
		if st, err := strconv.Atoi(raw); err == nil {
			query = query.Where("user_pack_requests.status = ?", st)
		}
	}
	if kw := strings.TrimSpace(c.Query("keyword")); kw != "" {
		like := "%" + kw + "%"
		query = query.Where("users.username LIKE ? OR users.display_name LIKE ? OR user_pack_requests.reason LIKE ?", like, like, like)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	var rows []struct {
		Id               int    `json:"id"`
		UserId           int    `json:"user_id"`
		Amount           int64  `json:"amount"`
		Reason           string `json:"reason"`
		Status           int    `json:"status"`
		RequestType      string `json:"request_type"`
		TargetDeptId     int    `json:"target_dept_id"`
		TargetDeptName   string `json:"target_dept_name"`
		ReviewNote       string `json:"review_note"`
		ReviewerId       int    `json:"reviewer_id"`
		ReviewerName     string `json:"reviewer_name"`
		ApproverDeptId   int    `json:"approver_dept_id"`
		ApproverUserId   int    `json:"approver_user_id"`
		ApproverDeptName string `json:"approver_dept_name"`
		ApproverUserName string `json:"approver_user_name"`
		CreatedAt        int64  `json:"created_at"`
		ReviewedAt       int64  `json:"reviewed_at"`
		Username         string `json:"username"`
		DisplayName      string `json:"display_name"`
		Department       string `json:"department"`
	}
	if err := query.Select("user_pack_requests.*, users.username, users.display_name, users.department").
		Order("user_pack_requests.status asc, user_pack_requests.id desc").Limit(200).Scan(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	deptNameMap := map[int]string{}
	userNameMap := map[int]string{}
	for i := range rows {
		if rows[i].TargetDeptId > 0 {
			if _, ok := deptNameMap[rows[i].TargetDeptId]; !ok {
				var d model.Department
				if err := model.DB.Select("id", "name").First(&d, rows[i].TargetDeptId).Error; err == nil {
					deptNameMap[rows[i].TargetDeptId] = d.Name
				}
			}
			rows[i].TargetDeptName = deptNameMap[rows[i].TargetDeptId]
		}
		if rows[i].RequestType == "" {
			rows[i].RequestType = model.PackRequestTypePersonal
		}
		if rows[i].ApproverDeptId > 0 {
			if _, ok := deptNameMap[rows[i].ApproverDeptId]; !ok {
				var d model.Department
				if err := model.DB.Select("id", "name").First(&d, rows[i].ApproverDeptId).Error; err == nil {
					deptNameMap[rows[i].ApproverDeptId] = d.Name
				}
			}
			rows[i].ApproverDeptName = deptNameMap[rows[i].ApproverDeptId]
		}
		if rows[i].ApproverUserId > 0 {
			if _, ok := userNameMap[rows[i].ApproverUserId]; !ok {
				var u model.User
				if err := model.DB.Select("id", "username", "display_name").First(&u, rows[i].ApproverUserId).Error; err == nil {
					name := u.Username
					if u.DisplayName != "" {
						name = u.DisplayName
					}
					userNameMap[rows[i].ApproverUserId] = name
				}
			}
			rows[i].ApproverUserName = userNameMap[rows[i].ApproverUserId]
		}
		if rows[i].ReviewerId > 0 {
			if _, ok := userNameMap[rows[i].ReviewerId]; !ok {
				var u model.User
				if err := model.DB.Select("id", "username", "display_name").First(&u, rows[i].ReviewerId).Error; err == nil {
					name := u.Username
					if u.DisplayName != "" {
						name = u.DisplayName
					}
					userNameMap[rows[i].ReviewerId] = name
				}
			}
			rows[i].ReviewerName = userNameMap[rows[i].ReviewerId]
		}
		if rows[i].ApproverDeptId <= 0 {
			rows[i].ApproverDeptName = "平台管理员"
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": rows, "total": total}})
}

func DepartmentPackReview(c *gin.Context, approve bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "无效的申请 ID")
		return
	}
	var req model.UserPackRequest
	if err := model.DB.First(&req, id).Error; err != nil {
		common.ApiErrorT(c, "申请不存在")
		return
	}
	if !model.CanApprovePackRequest(c.GetInt("id"), &req) {
		common.ApiErrorT(c, "无权审批该申请（需由当前审批部门管理员或平台管理员处理）")
		return
	}
	if approve && req.RequestType != model.PackRequestTypeDepartment {
		if err := model.ValidatePackApprovalQuota(req.UserId, req.Amount); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	var payload struct {
		Note string `json:"note"`
	}
	_ = c.ShouldBindJSON(&payload)
	updated, err := model.ReviewUserPackRequest(id, approve, payload.Note, c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": updated})
}

func DepartmentPackApprove(c *gin.Context) { DepartmentPackReview(c, true) }
func DepartmentPackReject(c *gin.Context)  { DepartmentPackReview(c, false) }

type departmentUserOption struct {
	Id           int    `json:"id"`
	Username     string `json:"username"`
	DisplayName  string `json:"display_name"`
	Department   string `json:"department"`
	DepartmentId int    `json:"department_id"`
}

// DepartmentUserOptions 返回可选择为部门管理员的用户列表（按可见部门范围）。
func DepartmentUserOptions(c *gin.Context) {
	actor := c.GetInt("id")
	if !model.IsDepartmentAdmin(actor) {
		common.ApiErrorT(c, "无权查看用户列表")
		return
	}
	query := model.DB.Table("users").
		Select("id, username, display_name, department, department_id").
		Where("users.deleted_at IS NULL")
	if !isPlatformAdmin(c) {
		depts, err := model.VisibleDepartments(actor)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		ids := make([]int, 0, len(depts))
		for _, d := range depts {
			ids = append(ids, d.Id)
		}
		if len(ids) == 0 {
			c.JSON(http.StatusOK, gin.H{"success": true, "data": []departmentUserOption{}})
			return
		}
		query = query.Where("users.department_id IN ?", ids)
	}
	if kw := strings.TrimSpace(c.Query("keyword")); kw != "" {
		like := "%" + kw + "%"
		query = query.Where("users.username LIKE ? OR users.display_name LIKE ? OR users.department LIKE ?", like, like, like)
	}
	var rows []departmentUserOption
	if err := query.Order("users.department_id ASC, users.id ASC").Limit(2000).Scan(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": rows})
}
