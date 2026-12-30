package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
)

// 用户级 token 叠加包申请：用户提交 → 管理员审批 → 通过后加入该用户共享额度池。
const (
	PackRequestPending  = 0
	PackRequestApproved = 1
	PackRequestRejected = 2
)

// UserPackRequestUnit 叠加包固定申请单位：100M tokens。
const UserPackRequestUnit int64 = 100_000_000

const (
	PackRequestTypePersonal   = "personal"
	PackRequestTypeDepartment = "department"
)

type UserPackRequest struct {
	Id             int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId         int    `json:"user_id" gorm:"index"`
	Amount         int64  `json:"amount"` // 申请的 token 数
	Reason         string `json:"reason" gorm:"type:varchar(255);default:''"`
	RequestType    string `json:"request_type" gorm:"size:32;index;default:'personal'"`
	TargetDeptId   int    `json:"target_dept_id" gorm:"index;default:0"`
	Status         int    `json:"status" gorm:"default:0;index"` // 0 待审批 1 已通过 2 已拒绝
	ReviewNote     string `json:"review_note" gorm:"type:varchar(255);default:''"`
	ReviewerId     int    `json:"reviewer_id" gorm:"default:0"`
	ApproverDeptId int    `json:"approver_dept_id" gorm:"index;default:0"` // 自动路由到的审批部门（0=平台管理员）
	ApproverUserId int    `json:"approver_user_id" gorm:"index;default:0"` // 提交时的审批管理员用户 ID
	CreatedAt      int64  `json:"created_at" gorm:"bigint;default:0"`
	ReviewedAt     int64  `json:"reviewed_at" gorm:"bigint;default:0"`
	// 展示用：申请人用户名 / 审批人信息（不入库）
	Username         string `json:"username" gorm:"-"`
	ApproverDeptName string `json:"approver_dept_name" gorm:"-"`
	ApproverUserName string `json:"approver_user_name" gorm:"-"`
	ReviewerName     string `json:"reviewer_name" gorm:"-"`
	TargetDeptName   string `json:"target_dept_name" gorm:"-"`
}

// PackApprover 申请审批路由结果：最近一层设置了管理员的部门；都没有则为平台管理员。
type PackApprover struct {
	DeptId   int
	DeptName string
	UserId   int
	UserName string
}

// ResolvePackApprover 从用户所属部门向上查找最近一个有有效管理员的部门。
func ResolvePackApprover(userId int) PackApprover {
	return ResolvePackApproverForRequest(userId, PackRequestTypePersonal, 0)
}

// ResolvePackApproverForRequest 解析审批路由：部门申请从目标部门向上找；跳过申请人自己（不自己审批）。
func ResolvePackApproverForRequest(userId int, requestType string, targetDeptId int) PackApprover {
	if userId <= 0 {
		return PackApprover{}
	}
	requestType = strings.ToLower(strings.TrimSpace(requestType))
	var startDept Department
	if requestType == PackRequestTypeDepartment && targetDeptId > 0 {
		if err := DB.First(&startDept, targetDeptId).Error; err != nil {
			return PackApprover{}
		}
	} else {
		var user User
		if err := DB.Select("id", "department_id").First(&user, userId).Error; err != nil || user.DepartmentId <= 0 {
			return PackApprover{}
		}
		if err := DB.First(&startDept, user.DepartmentId).Error; err != nil {
			return PackApprover{}
		}
	}
	parts := strings.Split(strings.Trim(startDept.Path, "/"), "/")
	for i := len(parts) - 1; i >= 0; i-- {
		var id int
		if _, err := fmt.Sscanf(parts[i], "%d", &id); err != nil || id <= 0 {
			continue
		}
		var d Department
		if err := DB.First(&d, id).Error; err != nil || d.ManagerUserId <= 0 {
			continue
		}
		if d.ManagerUserId == userId {
			// 部门管理员申请：不能自己审批自己，继续向上一层找。
			continue
		}
		var manager User
		if err := DB.Select("id", "username", "display_name", "status").First(&manager, d.ManagerUserId).Error; err != nil {
			continue
		}
		if manager.Status != common.UserStatusEnabled {
			continue
		}
		return PackApprover{DeptId: d.Id, DeptName: d.Name, UserId: manager.Id, UserName: userDisplayLabel(&manager)}
	}
	return PackApprover{}
}

// CanApprovePackRequest 判断操作者是否有权审批这笔申请。
func CanApprovePackRequest(actorId int, req *UserPackRequest) bool {
	if actorId <= 0 || req == nil {
		return false
	}
	if IsAdmin(actorId) {
		return true
	}
	if req.ApproverDeptId > 0 {
		return CanManageDepartment(actorId, req.ApproverDeptId)
	}
	if req.ApproverUserId > 0 {
		return actorId == req.ApproverUserId
	}
	// 兼容历史未记录审批人的申请：仍按申请人的所属部门范围判断。
	return CanManageUser(actorId, req.UserId)
}

func enrichPackRequests(list []*UserPackRequest) {
	if len(list) == 0 {
		return
	}
	deptIds := make([]int, 0)
	userIds := make([]int, 0)
	seenD := map[int]bool{}
	seenU := map[int]bool{}
	for _, r := range list {
		if r.ApproverDeptId > 0 && !seenD[r.ApproverDeptId] {
			seenD[r.ApproverDeptId] = true
			deptIds = append(deptIds, r.ApproverDeptId)
		}
		if r.ApproverUserId > 0 && !seenU[r.ApproverUserId] {
			seenU[r.ApproverUserId] = true
			userIds = append(userIds, r.ApproverUserId)
		}
		if r.ReviewerId > 0 && !seenU[r.ReviewerId] {
			seenU[r.ReviewerId] = true
			userIds = append(userIds, r.ReviewerId)
		}
		if r.TargetDeptId > 0 && !seenD[r.TargetDeptId] {
			seenD[r.TargetDeptId] = true
			deptIds = append(deptIds, r.TargetDeptId)
		}
	}
	deptNames := map[int]string{}
	if len(deptIds) > 0 {
		var depts []Department
		DB.Select("id", "name").Where("id IN ?", deptIds).Find(&depts)
		for _, d := range depts {
			deptNames[d.Id] = d.Name
		}
	}
	userNames := map[int]string{}
	if len(userIds) > 0 {
		var users []User
		DB.Select("id", "username", "display_name").Where("id IN ?", userIds).Find(&users)
		for _, u := range users {
			userNames[u.Id] = userDisplayLabel(&u)
		}
	}
	for _, r := range list {
		r.ApproverDeptName = deptNames[r.ApproverDeptId]
		r.ApproverUserName = userNames[r.ApproverUserId]
		r.ReviewerName = userNames[r.ReviewerId]
		r.TargetDeptName = deptNames[r.TargetDeptId]
		if r.RequestType == "" {
			r.RequestType = PackRequestTypePersonal
		}
		if r.ApproverDeptId <= 0 {
			r.ApproverDeptName = "平台管理员"
		}
	}
}

// CreateUserPackRequest 用户提交叠加包申请。
func CreateUserPackRequest(userId int, amount int64, reason, requestType string, targetDeptId int) (*UserPackRequest, error) {
	if amount <= 0 || amount%UserPackRequestUnit != 0 {
		return nil, errors.New("Token 叠加包固定按 100M 申请：请输入 100M 的整数倍（1 = 100M，2 = 200M）")
	}
	requestType = strings.ToLower(strings.TrimSpace(requestType))
	if requestType == "" {
		requestType = PackRequestTypePersonal
	}
	if requestType != PackRequestTypePersonal && requestType != PackRequestTypeDepartment {
		return nil, errors.New("无效的申请类型")
	}
	var account User
	if err := DB.Select("id", "billing_mode").First(&account, userId).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	if UserBillingMode(&account) == BillingModeWallet {
		return nil, errors.New("当前为钱包余额模式，按余额实时扣费，无需申请 Token 叠加包；请联系管理员充值余额")
	}
	reason = strings.TrimSpace(reason)
	if len(reason) > 200 {
		return nil, errors.New("申请理由过长")
	}
	targetDeptName := ""
	if requestType == PackRequestTypeDepartment {
		if targetDeptId <= 0 {
			return nil, errors.New("请选择申请部门")
		}
		var dept Department
		if err := DB.First(&dept, targetDeptId).Error; err != nil {
			return nil, errors.New("部门不存在")
		}
		if dept.ManagerUserId != userId {
			return nil, errors.New("只有该部门管理员可以申请部门总 token 叠加包")
		}
		targetDeptName = dept.Name
	} else {
		targetDeptId = 0
	}
	approver := ResolvePackApproverForRequest(userId, requestType, targetDeptId)
	req := &UserPackRequest{
		UserId:         userId,
		Amount:         amount,
		Reason:         reason,
		RequestType:    requestType,
		TargetDeptId:   targetDeptId,
		Status:         PackRequestPending,
		ApproverDeptId: approver.DeptId,
		ApproverUserId: approver.UserId,
		CreatedAt:      common.GetTimestamp(),
	}
	if err := DB.Create(req).Error; err != nil {
		return nil, err
	}
	userName := ""
	var user User
	if err := DB.Select("username", "display_name").First(&user, userId).Error; err == nil {
		userName = userDisplayLabel(&user)
	}
	content := fmt.Sprintf("%s 申请 %d tokens", userName, req.Amount)
	if requestType == PackRequestTypeDepartment {
		content = fmt.Sprintf("%s 申请部门总 token 叠加包 %d tokens（部门：%s）", userName, req.Amount, targetDeptName)
	}
	if reason != "" {
		content += "，理由：" + reason
	}
	if approver.UserId > 0 {
		CreateNotification(approver.UserId, "pack_request", "新的 Token 叠加包申请", content, "/pack-requests")
	} else {
		NotifyAdmins("pack_request", "新的 Token 叠加包申请", content, "/pack-requests")
	}
	enrichPackRequests([]*UserPackRequest{req})
	return req, nil
}

// ListUserPackRequests 用户的申请记录（最新在前）。
func ListUserPackRequests(userId int, limit int) ([]*UserPackRequest, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var list []*UserPackRequest
	if err := DB.Where("user_id = ?", userId).Order("id desc").Limit(limit).Find(&list).Error; err != nil {
		return nil, err
	}
	enrichPackRequests(list)
	return list, nil
}

// ListAllPackRequests 管理员查看全部申请。
func ListAllPackRequests(status *int, limit, offset int) ([]*UserPackRequest, int64, error) {
	return ListAllPackRequestsFiltered(status, "", limit, offset)
}

func ListAllPackRequestsFiltered(status *int, keyword string, limit, offset int) ([]*UserPackRequest, int64, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	query := DB.Model(&UserPackRequest{})
	if status != nil {
		query = query.Where("status = ?", *status)
	}
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		pattern := containsLikePattern(keyword)
		userSub := DB.Table("users").Select("id").
			Where("username LIKE ? ESCAPE '!' OR display_name LIKE ? ESCAPE '!'", pattern, pattern)
		query = query.Where(
			"CAST(id AS TEXT) LIKE ? ESCAPE '!' OR reason LIKE ? ESCAPE '!' OR user_id IN (?)",
			pattern, pattern, userSub,
		)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var list []*UserPackRequest
	if err := query.Order("status asc, id desc").Limit(limit).Offset(offset).Find(&list).Error; err != nil {
		return nil, 0, err
	}
	// 填充用户名
	ids := make([]int, 0, len(list))
	for _, r := range list {
		ids = append(ids, r.UserId)
	}
	if len(ids) > 0 {
		var users []User
		DB.Select("id", "username", "display_name").Where("id IN ?", ids).Find(&users)
		nameByID := make(map[int]string, len(users))
		for _, u := range users {
			name := u.Username
			if u.DisplayName != "" {
				name = u.DisplayName + " (" + u.Username + ")"
			}
			nameByID[u.Id] = name
		}
		for _, r := range list {
			r.Username = nameByID[r.UserId]
		}
	}
	enrichPackRequests(list)
	return list, total, nil
}

// DeleteUserPackRequest 删除一条申请记录。只删除记录本身，不回滚用户的
// pack_total / pack_used，因此已经生效的叠加包额度不受影响。
func DeleteUserPackRequest(id int) error {
	if id <= 0 {
		return errors.New("无效的申请 ID")
	}
	res := DB.Delete(&UserPackRequest{}, id)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return errors.New("申请记录不存在")
	}
	return nil
}

// ReviewUserPackRequest 管理员审批：通过时把数量加到用户的共享额度池。
func ReviewUserPackRequest(id int, approve bool, note string, reviewerId int) (*UserPackRequest, error) {
	var req UserPackRequest
	var deptPeriod *DepartmentBudgetPeriod
	if err := DB.First(&req, id).Error; err != nil {
		return nil, err
	}
	if approve && req.RequestType == PackRequestTypeDepartment {
		if req.TargetDeptId <= 0 {
			return nil, errors.New("部门申请缺少目标部门")
		}
		deptPeriod, _ = ensureDeptBudgetPeriod(req.TargetDeptId, common.GetTimestamp(), 0)
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&req, id).Error; err != nil {
			return err
		}
		if req.Status != PackRequestPending {
			return errors.New("该申请已处理")
		}
		status := PackRequestRejected
		if approve {
			status = PackRequestApproved
		}
		updates := map[string]any{
			"status":      status,
			"review_note": strings.TrimSpace(note),
			"reviewer_id": reviewerId,
			"reviewed_at": common.GetTimestamp(),
		}
		res := tx.Model(&UserPackRequest{}).
			Where("id = ? AND status = ?", req.Id, PackRequestPending).
			Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return errors.New("该申请已处理")
		}
		if approve {
			if req.RequestType == PackRequestTypeDepartment {
				if req.TargetDeptId <= 0 {
					return errors.New("部门申请缺少目标部门")
				}
				period := ""
				if deptPeriod != nil {
					period = deptPeriod.Period
				}
				if period == "" {
					return errors.New("无法初始化部门预算周期")
				}
				grantNote := "部门审批追加"
				if strings.TrimSpace(req.Reason) != "" {
					grantNote += "：" + req.Reason
				}
				if err := tx.Create(&DepartmentBudgetGrant{
					DeptId: req.TargetDeptId, Period: period, SourceType: DeptGrantOneTime,
					Amount: req.Amount, Note: grantNote, CreatedBy: reviewerId, CreatedAt: common.GetTimestamp(),
				}).Error; err != nil {
					return err
				}
			} else {
				var account User
				if err := tx.Select("id", "billing_mode").First(&account, req.UserId).Error; err != nil {
					return err
				}
				if UserBillingMode(&account) == BillingModeWallet {
					return errors.New("该用户当前为钱包余额模式，叠加包不会生效；请先切换计费模式或改为充值余额")
				}
				if err := tx.Model(&User{}).Where("id = ?", req.UserId).
					UpdateColumn("pack_total", gorm.Expr("pack_total + ?", req.Amount)).Error; err != nil {
					return err
				}
			}
		}
		req.Status = status
		return nil
	})
	if err != nil {
		return nil, err
	}
	if approve && req.RequestType == PackRequestTypeDepartment && req.TargetDeptId > 0 && deptPeriod != nil && normalizeDeptBudgetMode(deptPeriod.Mode) == DeptBudgetModeEqual {
		_, startAt, _, daysInMonth, _ := DeptBudgetCurrentPeriod(common.GetTimestamp())
		_ = SyncEqualDepartmentAllocations(req.TargetDeptId, deptPeriod.Period, common.GetTimestamp(), daysInMonth, startAt)
	}
	if approve {
		if req.RequestType == PackRequestTypeDepartment {
			CreateNotification(req.UserId, "pack_request", "部门总 token 叠加包已通过",
				fmt.Sprintf("你申请的部门总 token 叠加包 %d tokens 已通过，部门额度已增加。", req.Amount), "/pack-requests")
		} else {
			CreateNotification(req.UserId, "pack_request", "叠加包申请已通过",
				fmt.Sprintf("你申请的 %d tokens 叠加包已通过，额度已到账。", req.Amount), "/pack-requests")
		}
	} else {
		msg := fmt.Sprintf("你申请的 %d tokens 叠加包未通过。", req.Amount)
		if note := strings.TrimSpace(note); note != "" {
			msg += "备注：" + note
		}
		CreateNotification(req.UserId, "pack_request", "叠加包申请被拒绝", msg, "/pack-requests")
	}
	return &req, nil
}

// ---- 用户级叠加包额度池 ----

// UserPackRemaining 返回用户叠加包剩余额度。
func UserPackRemaining(userId int) int64 {
	if userId <= 0 {
		return 0
	}
	var user User
	if err := DB.Select("id", "pack_total", "pack_used").First(&user, userId).Error; err != nil {
		return 0
	}
	remaining := user.PackTotal - user.PackUsed
	if remaining < 0 {
		return 0
	}
	return remaining
}

// TokenUserPackRemaining 返回密钥所属用户的叠加包剩余额度。
func TokenUserPackRemaining(tokenId int) int64 {
	token, err := GetTokenById(tokenId)
	if err != nil || token == nil {
		return 0
	}
	return UserPackRemaining(token.UserId)
}

// ConsumeUserPack 从用户叠加包额度池扣除消耗的 token 数。
func ConsumeUserPack(userId int, tokens int64) {
	if userId <= 0 || tokens <= 0 {
		return
	}
	if err := DB.Model(&User{}).Where("id = ?", userId).
		UpdateColumn("pack_used", gorm.Expr("pack_used + ?", tokens)).Error; err != nil {
		common.SysError(common.LogText("failed to record user pack usage: %s", err.Error()))
	}
}

// RecordUserPackUsage 把一次请求的 token 消耗记到用户级叠加包上。
// 直接使用调用方已知的 userId，避免每次请求再查一次密钥表。
func RecordUserPackUsage(userId, promptTokens, completionTokens, cacheTokens, quota int) {
	RecordUserPackUsageWithFixedPrice(userId, promptTokens, completionTokens, cacheTokens, quota, false)
}

func RecordUserPackUsageWithFixedPrice(userId, promptTokens, completionTokens, cacheTokens, quota int, fixedPrice bool) {
	if userId <= 0 {
		return
	}
	// 套餐超额兜底与 token_pack 模式共用用户级 Token 包，缓存计入比例必须一致。
	cacheRatio := 1.0
	var account User
	if err := DB.Select("id", "token_pack_cache_ratio").First(&account, userId).Error; err == nil {
		cacheRatio = account.TokenPackCacheRatio
	}
	weighted := WeightedTokenUsage(promptTokens, completionTokens, cacheTokens, cacheRatio)
	if (fixedPrice || weighted <= 0) && quota > 0 {
		weighted = int64(quota)
	}
	if weighted <= 0 {
		return
	}
	ConsumeUserPack(userId, weighted)
}

// PackApproverDisplay 返回审批路由的展示结构。
func PackApproverDisplay(userId int) map[string]any {
	return PackApproverDisplayFor(userId, PackRequestTypePersonal, 0)
}

// PackApproverDisplayFor 按申请类型返回审批路由展示结构。
func PackApproverDisplayFor(userId int, requestType string, targetDeptId int) map[string]any {
	p := ResolvePackApproverForRequest(userId, requestType, targetDeptId)
	deptName := p.DeptName
	if p.DeptId <= 0 || deptName == "" {
		deptName = "平台管理员"
	}
	return map[string]any{
		"dept_id":   p.DeptId,
		"dept_name": deptName,
		"user_id":   p.UserId,
		"user_name": p.UserName,
	}
}
