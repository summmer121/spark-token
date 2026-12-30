package model

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/summmer121/spark-token/common"
	"gorm.io/gorm"
)

const (
	DeptBudgetModeShared = "shared"
	DeptBudgetModeEqual  = "equal"
	DeptBudgetModeCustom = "custom"

	DeptGrantMonthly       = "monthly"
	DeptGrantOneTime       = "one_time"
	DeptGrantParentMonthly = "parent_monthly"
	DeptGrantParentOneTime = "parent_one_time"
	DeptGrantTransferOut   = "transfer_out"
	DeptGrantAdjustment    = "adjustment"
)

// 部门预算配置（每部门一条，当前生效规则；周期值在每月 1 日生成）。
type DepartmentBudgetConfig struct {
	DeptId        int    `json:"dept_id" gorm:"primaryKey"`
	MonthlyAmount int64  `json:"monthly_amount" gorm:"bigint;default:0"`
	Mode          string `json:"mode" gorm:"size:24;default:'shared'"`
	UpdatedBy     int    `json:"updated_by" gorm:"default:0"`
	UpdatedAt     int64  `json:"updated_at" gorm:"bigint;default:0"`
}

// 部门预算周期（自然月，每月 1 日 00:00 重置，不结转）。
type DepartmentBudgetPeriod struct {
	Id            int    `json:"id" gorm:"primaryKey;autoIncrement"`
	DeptId        int    `json:"dept_id" gorm:"uniqueIndex:idx_dept_budget_period;index"`
	Period        string `json:"period" gorm:"size:7;uniqueIndex:idx_dept_budget_period"`
	Mode          string `json:"mode" gorm:"size:24;default:'shared'"`
	MonthlyAmount int64  `json:"monthly_amount" gorm:"bigint;default:0"`
	Status        string `json:"status" gorm:"size:16;default:'active'"`
	CreatedAt     int64  `json:"created_at" gorm:"bigint;default:0"`
	ClosedAt      int64  `json:"closed_at" gorm:"bigint;default:0"`
}

// 部门预算发放/流水（amount 为负表示下发给子部门/调整减少）。
type DepartmentBudgetGrant struct {
	Id           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	DeptId       int    `json:"dept_id" gorm:"index"`
	Period       string `json:"period" gorm:"size:7;index"`
	SourceType   string `json:"source_type" gorm:"size:32"`
	Amount       int64  `json:"amount" gorm:"bigint;default:0"`
	Used         int64  `json:"used" gorm:"bigint;default:0"`
	Note         string `json:"note" gorm:"size:255;default:''"`
	ParentDeptId int    `json:"parent_dept_id" gorm:"default:0"`
	CreatedBy    int    `json:"created_by" gorm:"default:0"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint;default:0"`
}

// 部门成员在周期内的分配额度与部门额度消耗。
type DepartmentMemberAllocation struct {
	Id             int    `json:"id" gorm:"primaryKey;autoIncrement"`
	DeptId         int    `json:"dept_id" gorm:"index"`
	Period         string `json:"period" gorm:"size:7;index"`
	UserId         int    `json:"user_id" gorm:"uniqueIndex:idx_dept_member_period"`
	AllocationType string `json:"allocation_type" gorm:"size:24;default:'shared'"` // shared / equal / custom
	Cap            int64  `json:"cap" gorm:"bigint;default:0"`
	Used           int64  `json:"used" gorm:"bigint;default:0"`
	JoinedAt       int64  `json:"joined_at" gorm:"bigint;default:0"`
	CreatedAt      int64  `json:"created_at" gorm:"bigint;default:0"`
	UpdatedAt      int64  `json:"updated_at" gorm:"bigint;default:0"`
}

// 父部门按月下发给子部门的规则。
type DepartmentBudgetTransferRule struct {
	Id           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	ParentDeptId int    `json:"parent_dept_id" gorm:"index"`
	ChildDeptId  int    `json:"child_dept_id" gorm:"index"`
	TransferType string `json:"transfer_type" gorm:"size:16;default:'monthly'"` // monthly / one_time
	Amount       int64  `json:"amount" gorm:"bigint;default:0"`
	Active       bool   `json:"active" gorm:"default:true"`
	Note         string `json:"note" gorm:"size:255;default:''"`
	CreatedBy    int    `json:"created_by" gorm:"default:0"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint;default:0"`
}

var deptBudgetCST = time.FixedZone("CST", 8*3600)

func DeptBudgetCurrentPeriod(now int64) (period string, startAt, endAt int64, daysInMonth, dayOfMonth int) {
	t := time.Unix(now, 0).In(deptBudgetCST)
	y, m, d := t.Date()
	start := time.Date(y, m, 1, 0, 0, 0, 0, deptBudgetCST)
	next := start.AddDate(0, 1, 0)
	return start.Format("2006-01"), start.Unix(), next.Unix(), next.AddDate(0, 0, -1).Day(), d
}

func normalizeDeptBudgetMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case DeptBudgetModeEqual:
		return DeptBudgetModeEqual
	case DeptBudgetModeCustom:
		return DeptBudgetModeCustom
	default:
		return DeptBudgetModeShared
	}
}

func getDeptBudgetConfig(deptId int) DepartmentBudgetConfig {
	var cfg DepartmentBudgetConfig
	if DB.First(&cfg, deptId).Error != nil {
		cfg = DepartmentBudgetConfig{DeptId: deptId, Mode: DeptBudgetModeShared}
	}
	cfg.Mode = normalizeDeptBudgetMode(cfg.Mode)
	return cfg
}

func ensureDeptBudgetPeriod(deptId int, now int64, depth int) (*DepartmentBudgetPeriod, error) {
	if deptId <= 0 || depth > 6 {
		return nil, errors.New("无效的部门")
	}
	var dept Department
	if err := DB.First(&dept, deptId).Error; err != nil {
		return nil, errors.New("部门不存在")
	}
	if dept.ParentId > 0 {
		_, _ = ensureDeptBudgetPeriod(dept.ParentId, now, depth+1)
	}
	period, startAt, _, daysInMonth, _ := DeptBudgetCurrentPeriod(now)
	var existing DepartmentBudgetPeriod
	if err := DB.Where("dept_id = ? AND period = ?", deptId, period).First(&existing).Error; err == nil {
		return &existing, nil
	}
	cfg := getDeptBudgetConfig(deptId)
	row := DepartmentBudgetPeriod{
		DeptId:        deptId,
		Period:        period,
		Mode:          cfg.Mode,
		MonthlyAmount: cfg.MonthlyAmount,
		Status:        "active",
		CreatedAt:     now,
	}
	if err := DB.Create(&row).Error; err != nil {
		// 并发下另一个请求先创建
		if err2 := DB.Where("dept_id = ? AND period = ?", deptId, period).First(&existing).Error; err2 == nil {
			return &existing, nil
		}
		return nil, err
	}
	_ = DB.Model(&DepartmentBudgetPeriod{}).
		Where("dept_id = ? AND period <> ? AND status = ?", deptId, period, "active").
		Update("status", "closed").Error
	if cfg.MonthlyAmount > 0 {
		_ = DB.Create(&DepartmentBudgetGrant{
			DeptId: deptId, Period: period, SourceType: DeptGrantMonthly,
			Amount: cfg.MonthlyAmount, Note: "包月额度", CreatedAt: now,
		}).Error
	}
	// 父部门按月下发给子部门
	var rules []DepartmentBudgetTransferRule
	if err := DB.Where("parent_dept_id = ? AND active = ? AND transfer_type = ?", deptId, true, "monthly").Find(&rules).Error; err == nil {
		for _, rule := range rules {
			if rule.Amount <= 0 || rule.ChildDeptId <= 0 {
				continue
			}
			avail := deptBudgetRemaining(deptId, period)
			if avail < rule.Amount {
				continue
			}
			_ = DB.Create(&DepartmentBudgetGrant{
				DeptId: deptId, Period: period, SourceType: DeptGrantTransferOut,
				Amount: -rule.Amount, Note: "包月下发子部门 #" + fmt.Sprint(rule.ChildDeptId), CreatedAt: now,
			}).Error
			if childPeriod, err := ensureDeptBudgetPeriod(rule.ChildDeptId, now, depth+1); err == nil && childPeriod != nil {
				_ = DB.Create(&DepartmentBudgetGrant{
					DeptId: rule.ChildDeptId, Period: childPeriod.Period, SourceType: DeptGrantParentMonthly,
					Amount: rule.Amount, Note: "上级部门下发包月额度：" + dept.Name, ParentDeptId: deptId, CreatedAt: now,
				}).Error
				if normalizeDeptBudgetMode(childPeriod.Mode) == DeptBudgetModeEqual {
					_, cStart, _, cDays, _ := DeptBudgetCurrentPeriod(now)
					_ = SyncEqualDepartmentAllocations(rule.ChildDeptId, childPeriod.Period, now, cDays, cStart)
				}
			}
		}
	}
	if cfg.Mode == DeptBudgetModeEqual {
		_ = SyncEqualDepartmentAllocations(deptId, period, now, daysInMonth, startAt)
	}
	return &row, nil
}

// EnsureDepartmentBudgetPeriod 懒初始化当前自然月的部门预算周期（重复调用幂等）。
func EnsureDepartmentBudgetPeriod(deptId int) (*DepartmentBudgetPeriod, error) {
	return ensureDeptBudgetPeriod(deptId, common.GetTimestamp(), 0)
}

func deptBudgetRemaining(deptId int, period string) int64 {
	var total, used int64
	DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ? AND period = ?", deptId, period).
		Select("COALESCE(SUM(amount),0)").Scan(&total)
	DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ? AND period = ?", deptId, period).
		Select("COALESCE(SUM(used),0)").Scan(&used)
	if total < 0 {
		total = 0
	}
	rem := total - used
	if rem < 0 {
		rem = 0
	}
	return rem
}

func deptBudgetMembers(deptId int) []User {
	var users []User
	DB.Where("department_id = ? AND deleted_at IS NULL AND role < ?", deptId, common.RoleAdminUser).
		Order("id asc").Find(&users)
	return users
}

// SyncEqualDepartmentAllocations 均分模式：按当前成员生成/更新成员上限，月中加入按天折算。
func SyncEqualDepartmentAllocations(deptId int, period string, now int64, daysInMonth int, startAt int64) error {
	members := deptBudgetMembers(deptId)
	if len(members) == 0 {
		return nil
	}
	var total int64
	DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ? AND period = ?", deptId, period).
		Select("COALESCE(SUM(amount),0)").Scan(&total)
	if total < 0 {
		total = 0
	}
	share := total / int64(len(members))
	periodStart := startAt
	if startAt == 0 {
		_, periodStart, _, _, _ = DeptBudgetCurrentPeriod(now)
	}
	memberIds := make([]int, 0, len(members))
	for i := range members {
		u := &members[i]
		memberIds = append(memberIds, u.Id)
		cap := share
		if u.DepartmentJoinedAt > periodStart && daysInMonth > 0 {
			joined := time.Unix(u.DepartmentJoinedAt, 0).In(deptBudgetCST)
			remainDays := daysInMonth - joined.Day() + 1
			if remainDays < 1 {
				remainDays = 1
			}
			if remainDays > daysInMonth {
				remainDays = daysInMonth
			}
			cap = share * int64(remainDays) / int64(daysInMonth)
		}
		var alloc DepartmentMemberAllocation
		err := DB.Where("dept_id = ? AND period = ? AND user_id = ?", deptId, period, u.Id).First(&alloc).Error
		if err == nil {
			newCap := cap
			if newCap < alloc.Used {
				newCap = alloc.Used
			}
			_ = DB.Model(&alloc).Updates(map[string]any{
				"cap": newCap, "allocation_type": DeptBudgetModeEqual, "updated_at": now,
			}).Error
		} else {
			_ = DB.Create(&DepartmentMemberAllocation{
				DeptId: deptId, Period: period, UserId: u.Id,
				AllocationType: DeptBudgetModeEqual, Cap: cap, Used: 0,
				JoinedAt: u.DepartmentJoinedAt, CreatedAt: now, UpdatedAt: now,
			}).Error
		}
	}
	if len(memberIds) > 0 {
		_ = DB.Where("dept_id = ? AND period = ? AND allocation_type = ? AND user_id NOT IN ?", deptId, period, DeptBudgetModeEqual, memberIds).
			Delete(&DepartmentMemberAllocation{}).Error
	}
	return nil
}

// EnsureDepartmentMemberAllocation 为成员按当前模式准备分配记录（不存在时创建，均分按天折算）。
func EnsureDepartmentMemberAllocation(deptId int, period, mode string, userId int, now int64) *DepartmentMemberAllocation {
	var alloc DepartmentMemberAllocation
	if err := DB.Where("dept_id = ? AND period = ? AND user_id = ?", deptId, period, userId).First(&alloc).Error; err == nil {
		if mode == DeptBudgetModeEqual && alloc.AllocationType != DeptBudgetModeEqual {
			return &alloc
		}
		return &alloc
	}
	var user User
	if err := DB.First(&user, userId).Error; err != nil {
		return nil
	}
	_, startAt, _, daysInMonth, _ := DeptBudgetCurrentPeriod(now)
	periodStart := startAt
	allocType := mode
	cap := int64(0)
	if mode == DeptBudgetModeEqual {
		members := deptBudgetMembers(deptId)
		var total int64
		DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ? AND period = ?", deptId, period).
			Select("COALESCE(SUM(amount),0)").Scan(&total)
		if total < 0 {
			total = 0
		}
		if len(members) > 0 {
			share := total / int64(len(members))
			cap = share
			if user.DepartmentJoinedAt > periodStart && daysInMonth > 0 {
				joined := time.Unix(user.DepartmentJoinedAt, 0).In(deptBudgetCST)
				remainDays := daysInMonth - joined.Day() + 1
				if remainDays < 1 {
					remainDays = 1
				}
				if remainDays > daysInMonth {
					remainDays = daysInMonth
				}
				cap = share * int64(remainDays) / int64(daysInMonth)
			}
		}
	} else if mode == DeptBudgetModeCustom {
		allocType = "shared"
	} else {
		allocType = "shared"
	}
	alloc = DepartmentMemberAllocation{
		DeptId: deptId, Period: period, UserId: userId,
		AllocationType: allocType, Cap: cap, Used: 0,
		JoinedAt: user.DepartmentJoinedAt, CreatedAt: now, UpdatedAt: now,
	}
	if err := DB.Create(&alloc).Error; err != nil {
		_ = DB.Where("dept_id = ? AND period = ? AND user_id = ?", deptId, period, userId).First(&alloc).Error
	}
	return &alloc
}

func deptCustomReserved(deptId int, period string) int64 {
	members := deptBudgetMembers(deptId)
	if len(members) == 0 {
		return 0
	}
	ids := make([]int, 0, len(members))
	for i := range members {
		ids = append(ids, members[i].Id)
	}
	var reserved int64
	DB.Model(&DepartmentMemberAllocation{}).
		Where("dept_id = ? AND period = ? AND allocation_type = ? AND user_id IN ?", deptId, period, DeptBudgetModeCustom, ids).
		Select("COALESCE(SUM(CASE WHEN cap > used THEN cap - used ELSE 0 END),0)").Scan(&reserved)
	return reserved
}

// DepartmentBudgetAvailability 返回成员当前可用部门额度及相关信息。
func DepartmentBudgetAvailability(userId int, now int64) (deptId int, period string, mode string, available int64, alloc *DepartmentMemberAllocation, ok bool) {
	if userId <= 0 {
		return 0, "", "", 0, nil, false
	}
	var deptID int
	if err := DB.Table("users").Where("id = ?", userId).Pluck("department_id", &deptID).Error; err != nil || deptID <= 0 {
		return 0, "", "", 0, nil, false
	}
	p, err := ensureDeptBudgetPeriod(deptID, now, 0)
	if err != nil || p == nil {
		return 0, "", "", 0, nil, false
	}
	mode = normalizeDeptBudgetMode(p.Mode)
	alloc = EnsureDepartmentMemberAllocation(deptID, p.Period, mode, userId, now)
	remaining := deptBudgetRemaining(deptID, p.Period)
	available = remaining
	switch mode {
	case DeptBudgetModeEqual:
		if alloc != nil {
			available = alloc.Cap - alloc.Used
			if remaining < available {
				available = remaining
			}
		} else {
			available = 0
		}
	case DeptBudgetModeCustom:
		if alloc != nil && alloc.AllocationType == DeptBudgetModeCustom {
			available = alloc.Cap - alloc.Used
			if remaining < available {
				available = remaining
			}
		} else {
			available = remaining - deptCustomReserved(deptID, p.Period)
		}
	}
	if available < 0 {
		available = 0
	}
	return deptID, p.Period, mode, available, alloc, true
}

// HasDepartmentBudgetConfig 部门是否启用了新预算体系（启用后跳过旧的部门硬上限校验，允许降级到个人余额）。
func HasDepartmentBudgetConfig(userId int) bool {
	if userId <= 0 {
		return false
	}
	var deptID int
	if err := DB.Table("users").Where("id = ?", userId).Pluck("department_id", &deptID).Error; err != nil || deptID <= 0 {
		return false
	}
	var cfg DepartmentBudgetConfig
	if err := DB.First(&cfg, deptID).Error; err == nil {
		// 只要保存过部门额度配置就视为启用新预算体系，避免 0 额度时回落到旧硬上限。
		return true
	}
	var cnt int64
	DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ?", deptID).Count(&cnt)
	return cnt > 0
}

// DepartmentBudgetUsage 实际扣减部门预算与成员已用（由消费日志记录调用）。
func RecordDepartmentBudgetUsage(userId int, tokens int64, quota int, fixedPrice bool) {
	if userId <= 0 {
		return
	}
	if tokens <= 0 {
		if fixedPrice && quota > 0 {
			tokens = int64(quota)
		} else {
			return
		}
	}
	now := common.GetTimestamp()
	var deptID int
	if err := DB.Table("users").Where("id = ?", userId).Pluck("department_id", &deptID).Error; err != nil || deptID <= 0 {
		return
	}
	p, err := ensureDeptBudgetPeriod(deptID, now, 0)
	if err != nil || p == nil {
		return
	}
	remaining := tokens
	var grants []DepartmentBudgetGrant
	DB.Where("dept_id = ? AND period = ? AND amount > 0", deptID, p.Period).Order("id asc").Find(&grants)
	for i := range grants {
		if remaining <= 0 {
			break
		}
		g := grants[i]
		avail := g.Amount - g.Used
		if avail <= 0 {
			continue
		}
		take := remaining
		if take > avail {
			take = avail
		}
		DB.Model(&DepartmentBudgetGrant{}).Where("id = ?", g.Id).
			UpdateColumn("used", gorm.Expr("used + ?", take))
		remaining -= take
	}
	if remaining > 0 {
		// 预估值偏低导致的最后一笔超支：只记到第一笔正额度，下一次请求会被拦截或降级。
		var first DepartmentBudgetGrant
		if err := DB.Where("dept_id = ? AND period = ? AND amount > 0", deptID, p.Period).Order("id asc").First(&first).Error; err == nil {
			DB.Model(&DepartmentBudgetGrant{}).Where("id = ?", first.Id).
				UpdateColumn("used", gorm.Expr("used + ?", remaining))
		}
	}
	mode := normalizeDeptBudgetMode(p.Mode)
	alloc := EnsureDepartmentMemberAllocation(deptID, p.Period, mode, userId, now)
	if alloc != nil {
		DB.Model(&DepartmentMemberAllocation{}).Where("id = ?", alloc.Id).
			UpdateColumn("used", gorm.Expr("used + ?", tokens))
	}
}

// ---- 管理操作 ----

func AddDepartmentBudgetGrant(deptId int, amount int64, source, note string, operator int) (*DepartmentBudgetGrant, error) {
	if deptId <= 0 || amount <= 0 {
		return nil, errors.New("额度必须大于 0")
	}
	now := common.GetTimestamp()
	p, err := ensureDeptBudgetPeriod(deptId, now, 0)
	if err != nil || p == nil {
		return nil, err
	}
	if source == "" {
		source = DeptGrantOneTime
	}
	grant := &DepartmentBudgetGrant{
		DeptId: deptId, Period: p.Period, SourceType: source,
		Amount: amount, Note: strings.TrimSpace(note), CreatedBy: operator, CreatedAt: now,
	}
	if err := DB.Create(grant).Error; err != nil {
		return nil, err
	}
	if normalizeDeptBudgetMode(p.Mode) == DeptBudgetModeEqual {
		_, startAt, _, daysInMonth, _ := DeptBudgetCurrentPeriod(now)
		_ = SyncEqualDepartmentAllocations(deptId, p.Period, now, daysInMonth, startAt)
	}
	return grant, nil
}

func SaveDepartmentBudgetConfig(deptId int, monthly int64, mode string, operator int) error {
	if deptId <= 0 {
		return errors.New("无效的部门")
	}
	if monthly < 0 {
		return errors.New("包月额度不能为负数")
	}
	mode = normalizeDeptBudgetMode(mode)
	now := common.GetTimestamp()
	p, err := ensureDeptBudgetPeriod(deptId, now, 0)
	if err != nil || p == nil {
		return err
	}
	oldCfg := getDeptBudgetConfig(deptId)
	diff := monthly - oldCfg.MonthlyAmount
	if diff != 0 {
		var total, used int64
		DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ? AND period = ?", deptId, p.Period).
			Select("COALESCE(SUM(amount),0)").Scan(&total)
		DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ? AND period = ?", deptId, p.Period).
			Select("COALESCE(SUM(used),0)").Scan(&used)
		if total+diff < 0 {
			return errors.New("当前周期额度余额不足，不能将包月额度下调到负数")
		}
		if total+diff < used {
			return fmt.Errorf("当前周期已使用 %d tokens，包月调整后总额度 %d 不能低于已用量", used, total+diff)
		}
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		cfg := DepartmentBudgetConfig{DeptId: deptId, MonthlyAmount: monthly, Mode: mode, UpdatedBy: operator, UpdatedAt: now}
		if err := tx.Save(&cfg).Error; err != nil {
			return err
		}
		if err := tx.Model(&DepartmentBudgetPeriod{}).Where("id = ?", p.Id).
			Updates(map[string]any{"mode": mode, "monthly_amount": monthly}).Error; err != nil {
			return err
		}
		if diff != 0 {
			source := DeptGrantAdjustment
			if oldCfg.MonthlyAmount == 0 && monthly > 0 {
				source = DeptGrantMonthly
			}
			if err := tx.Create(&DepartmentBudgetGrant{
				DeptId: deptId, Period: p.Period, SourceType: source,
				Amount: diff, Note: "包月额度调整", CreatedBy: operator, CreatedAt: now,
			}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	switch mode {
	case DeptBudgetModeEqual:
		_, startAt, _, daysInMonth, _ := DeptBudgetCurrentPeriod(now)
		_ = SyncEqualDepartmentAllocations(deptId, p.Period, now, daysInMonth, startAt)
	case DeptBudgetModeCustom:
		// 切换到自定义模式时，旧的均分/共享记录回到共享池；保留已有 custom 行。
		_ = DB.Model(&DepartmentMemberAllocation{}).
			Where("dept_id = ? AND period = ? AND allocation_type = ?", deptId, p.Period, DeptBudgetModeEqual).
			Updates(map[string]any{"allocation_type": "shared", "cap": 0, "updated_at": now}).Error
	case DeptBudgetModeShared:
		// 切回全员共享时清空所有个人封顶，避免旧上限残留。
		_ = DB.Model(&DepartmentMemberAllocation{}).
			Where("dept_id = ? AND period = ?", deptId, p.Period).
			Updates(map[string]any{"allocation_type": "shared", "cap": 0, "updated_at": now}).Error
	}
	return nil
}

// DepartmentBudgetAvailableForRequest 计算扣减在途预占后的实际可申请额度（按部门池与成员上限分别校验）。
func DepartmentBudgetAvailableForRequest(userId int, now int64) (int, int64, bool) {
	deptID, period, mode, _, alloc, ok := DepartmentBudgetAvailability(userId, now)
	if !ok || deptID <= 0 {
		return 0, 0, false
	}
	remaining := deptBudgetRemaining(deptID, period)
	deptReserved := ReservedBudget(fmt.Sprintf("dept-budget:%d", deptID))
	memberReserved := ReservedBudget(fmt.Sprintf("dept-budget-member:%d", userId))
	var available int64
	switch mode {
	case DeptBudgetModeEqual:
		capAvail := int64(0)
		if alloc != nil {
			capAvail = alloc.Cap - alloc.Used - memberReserved
		}
		poolAvail := remaining - deptReserved
		if capAvail < poolAvail {
			available = capAvail
		} else {
			available = poolAvail
		}
	case DeptBudgetModeCustom:
		if alloc != nil && alloc.AllocationType == DeptBudgetModeCustom {
			capAvail := alloc.Cap - alloc.Used - memberReserved
			poolAvail := remaining - deptReserved
			if capAvail < poolAvail {
				available = capAvail
			} else {
				available = poolAvail
			}
		} else {
			available = remaining - deptCustomReserved(deptID, period) - deptReserved
		}
	default:
		available = remaining - deptReserved
	}
	if available < 0 {
		available = 0
	}
	return deptID, available, true
}

type DeptMemberCapInput struct {
	UserId int   `json:"user_id"`
	Cap    int64 `json:"cap"`
}

func SetDepartmentMemberCaps(deptId int, caps []DeptMemberCapInput, operator int) error {
	if deptId <= 0 {
		return errors.New("无效的部门")
	}
	now := common.GetTimestamp()
	p, err := ensureDeptBudgetPeriod(deptId, now, 0)
	if err != nil || p == nil {
		return err
	}
	var total int64
	DB.Model(&DepartmentBudgetGrant{}).Where("dept_id = ? AND period = ?", deptId, p.Period).
		Select("COALESCE(SUM(amount),0)").Scan(&total)
	memberSet := map[int]bool{}
	for _, u := range deptBudgetMembers(deptId) {
		memberSet[u.Id] = true
	}
	var sumCaps int64
	keep := map[int]DeptMemberCapInput{}
	for _, item := range caps {
		if item.UserId <= 0 || !memberSet[item.UserId] {
			return errors.New("只能给本部门成员设置个人上限")
		}
		if item.Cap < 0 {
			return errors.New("个人上限不能为负数")
		}
		if item.Cap == 0 {
			continue
		}
		keep[item.UserId] = item
		sumCaps += item.Cap
	}
	if sumCaps > total {
		return fmt.Errorf("成员个人上限合计 %d 超过部门本期总额度 %d", sumCaps, total)
	}
	// 校验不能低于已用量
	for uid, item := range keep {
		var existing DepartmentMemberAllocation
		if err := DB.Where("dept_id = ? AND period = ? AND user_id = ?", deptId, p.Period, uid).First(&existing).Error; err == nil {
			if item.Cap < existing.Used {
				return fmt.Errorf("成员 #%d 的个人上限不能低于已使用额度 %d", uid, existing.Used)
			}
		}
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		for uid, item := range keep {
			var existing DepartmentMemberAllocation
			err := tx.Where("dept_id = ? AND period = ? AND user_id = ?", deptId, p.Period, uid).First(&existing).Error
			if err == nil {
				if err := tx.Model(&existing).Updates(map[string]any{
					"allocation_type": DeptBudgetModeCustom, "cap": item.Cap, "updated_at": now,
				}).Error; err != nil {
					return err
				}
			} else {
				if err := tx.Create(&DepartmentMemberAllocation{
					DeptId: deptId, Period: p.Period, UserId: uid,
					AllocationType: DeptBudgetModeCustom, Cap: item.Cap, Used: 0, CreatedAt: now, UpdatedAt: now,
				}).Error; err != nil {
					return err
				}
			}
		}
		// 移除不在本次列表里的自定义上限（这些成员回到共享池）
		for uid := range memberSet {
			if _, ok := keep[uid]; ok {
				continue
			}
			var existing DepartmentMemberAllocation
			if err := tx.Where("dept_id = ? AND period = ? AND user_id = ?", deptId, p.Period, uid).First(&existing).Error; err == nil {
				if existing.AllocationType == DeptBudgetModeCustom || existing.AllocationType == DeptBudgetModeEqual {
					if err := tx.Model(&existing).Updates(map[string]any{"allocation_type": "shared", "cap": 0, "updated_at": now}).Error; err != nil {
						return err
					}
				}
			}
		}
		return tx.Model(&DepartmentBudgetPeriod{}).Where("id = ?", p.Id).
			Updates(map[string]any{"mode": DeptBudgetModeCustom}).Error
	})
	if err != nil {
		return err
	}
	var cfg DepartmentBudgetConfig
	if err := DB.First(&cfg, deptId).Error; err == nil {
		cfg.Mode = DeptBudgetModeCustom
		cfg.UpdatedAt = now
		cfg.UpdatedBy = operator
		_ = DB.Save(&cfg).Error
	} else {
		_ = DB.Create(&DepartmentBudgetConfig{
			DeptId: deptId, Mode: DeptBudgetModeCustom, UpdatedAt: now, UpdatedBy: operator,
		}).Error
	}
	return nil
}

func RecalculateEqualDepartmentAllocations(deptId int) error {
	now := common.GetTimestamp()
	p, err := ensureDeptBudgetPeriod(deptId, now, 0)
	if err != nil || p == nil {
		return err
	}
	if normalizeDeptBudgetMode(p.Mode) != DeptBudgetModeEqual {
		// 重算时如仍为共享/自定义，提示先切换模式
		return errors.New("当前部门不是均分模式，请先切换为均分模式")
	}
	_, startAt, _, daysInMonth, _ := DeptBudgetCurrentPeriod(now)
	return SyncEqualDepartmentAllocations(deptId, p.Period, now, daysInMonth, startAt)
}

func TransferDepartmentBudget(parentId, childId int, transferType string, amount int64, note string, operator int) error {
	if parentId <= 0 || childId <= 0 || amount <= 0 {
		return errors.New("参数不合法")
	}
	var child Department
	if err := DB.First(&child, childId).Error; err != nil {
		return errors.New("子部门不存在")
	}
	if child.ParentId != parentId {
		return errors.New("只能下发给直接子部门")
	}
	now := common.GetTimestamp()
	parentPeriod, err := ensureDeptBudgetPeriod(parentId, now, 0)
	if err != nil || parentPeriod == nil {
		return err
	}
	if strings.ToLower(strings.TrimSpace(transferType)) == "" {
		transferType = "one_time"
	}
	if transferType == "monthly" {
		var parentCfg DepartmentBudgetConfig
		_ = DB.First(&parentCfg, parentId).Error
		var existingSum int64
		DB.Model(&DepartmentBudgetTransferRule{}).
			Where("parent_dept_id = ? AND active = ? AND transfer_type = ?", parentId, true, "monthly").
			Select("COALESCE(SUM(amount),0)").Scan(&existingSum)
		if parentCfg.MonthlyAmount <= 0 {
			return errors.New("父部门未设置包月额度，无法配置包月下发")
		}
		if existingSum+amount > parentCfg.MonthlyAmount {
			return fmt.Errorf("包月下发合计超过父部门包月额度 %d", parentCfg.MonthlyAmount)
		}
		rule := &DepartmentBudgetTransferRule{
			ParentDeptId: parentId, ChildDeptId: childId, TransferType: "monthly",
			Amount: amount, Active: true, Note: strings.TrimSpace(note), CreatedBy: operator, CreatedAt: now,
		}
		return DB.Create(rule).Error
	}
	// 单次下发：立即从父部门剩余额度扣减并加到子部门当前周期
	avail := deptBudgetRemaining(parentId, parentPeriod.Period)
	if avail < amount {
		return fmt.Errorf("父部门当前可用额度不足（剩余 %d）", avail)
	}
	childPeriod, err := ensureDeptBudgetPeriod(childId, now, 0)
	if err != nil || childPeriod == nil {
		return err
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&DepartmentBudgetGrant{
			DeptId: parentId, Period: parentPeriod.Period, SourceType: DeptGrantTransferOut,
			Amount: -amount, Note: "单次下发子部门「" + child.Name + "」" + note, CreatedBy: operator, CreatedAt: now,
		}).Error; err != nil {
			return err
		}
		if err := tx.Create(&DepartmentBudgetGrant{
			DeptId: childId, Period: childPeriod.Period, SourceType: DeptGrantParentOneTime,
			Amount: amount, Note: "上级部门单次下发：" + note, ParentDeptId: parentId, CreatedBy: operator, CreatedAt: now,
		}).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return err
	}
	if normalizeDeptBudgetMode(childPeriod.Mode) == DeptBudgetModeEqual {
		_, startAt, _, daysInMonth, _ := DeptBudgetCurrentPeriod(now)
		_ = SyncEqualDepartmentAllocations(childId, childPeriod.Period, now, daysInMonth, startAt)
	}
	return nil
}
