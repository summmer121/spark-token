package model

import (
	"errors"

	"github.com/summmer121/spark-token/common"
)

const DeptBudgetDeductionOrder = "部门额度优先（包月→单次）→ 成员个人封顶 → 个人套餐 → 个人叠加包 → 钱包余额；每月 1 日 00:00 重置，不结转（东八区）"

type DeptBudgetMemberView struct {
	UserId         int    `json:"user_id"`
	Username       string `json:"username"`
	DisplayName    string `json:"display_name"`
	AllocationType string `json:"allocation_type"`
	Capped         bool   `json:"capped"`
	Cap            int64  `json:"cap"`
	Used           int64  `json:"used"`
	Remaining      int64  `json:"remaining"`
	Department     string `json:"department"`
}

type DeptBudgetSummary struct {
	DeptId             int                            `json:"dept_id"`
	DeptName           string                         `json:"dept_name"`
	Period             string                         `json:"period"`
	PeriodStart        int64                          `json:"period_start"`
	PeriodEnd          int64                          `json:"period_end"`
	Mode               string                         `json:"mode"`
	MonthlyAmount      int64                          `json:"monthly_amount"`
	TotalBudget        int64                          `json:"total_budget"`
	TotalUsed          int64                          `json:"total_used"`
	Remaining          int64                          `json:"remaining"`
	SharedRemaining    int64                          `json:"shared_remaining"`
	CustomReserved     int64                          `json:"custom_reserved_remaining"`
	Grants             []DepartmentBudgetGrant        `json:"grants"`
	Members            []DeptBudgetMemberView         `json:"members"`
	DirectMemberCount  int                            `json:"direct_member_count"`
	SubtreeMemberCount int64                          `json:"subtree_member_count"`
	TransferRules      []DepartmentBudgetTransferRule `json:"transfer_rules"`
	DeductionOrder     string                         `json:"deduction_order"`
}

func GetDepartmentBudgetSummary(deptId int) (*DeptBudgetSummary, error) {
	if deptId <= 0 {
		return nil, errors.New("无效的部门")
	}
	var dept Department
	if err := DB.First(&dept, deptId).Error; err != nil {
		return nil, errors.New("部门不存在")
	}
	now := common.GetTimestamp()
	p, err := ensureDeptBudgetPeriod(deptId, now, 0)
	if err != nil || p == nil {
		return nil, err
	}
	mode := normalizeDeptBudgetMode(p.Mode)
	_, startAt, endAt, daysInMonth, _ := DeptBudgetCurrentPeriod(now)
	if mode == DeptBudgetModeEqual {
		_ = SyncEqualDepartmentAllocations(deptId, p.Period, now, daysInMonth, startAt)
	}
	var grants []DepartmentBudgetGrant
	DB.Where("dept_id = ? AND period = ?", deptId, p.Period).Order("id asc").Find(&grants)
	var total, used int64
	for _, g := range grants {
		total += g.Amount
		used += g.Used
	}
	if total < 0 {
		total = 0
	}
	remaining := total - used
	if remaining < 0 {
		remaining = 0
	}
	members := deptBudgetMembers(deptId)
	memberViews := make([]DeptBudgetMemberView, 0, len(members))
	var customReserved, equalReserved int64
	for i := range members {
		u := &members[i]
		alloc := EnsureDepartmentMemberAllocation(deptId, p.Period, mode, u.Id, now)
		view := DeptBudgetMemberView{
			UserId: u.Id, Username: u.Username, DisplayName: u.DisplayName,
			Department: u.Department, AllocationType: "shared",
		}
		if alloc != nil {
			view.AllocationType = alloc.AllocationType
			view.Cap = alloc.Cap
			view.Used = alloc.Used
			if alloc.AllocationType == DeptBudgetModeCustom || alloc.AllocationType == DeptBudgetModeEqual {
				view.Capped = true
				if alloc.Cap > alloc.Used {
					view.Remaining = alloc.Cap - alloc.Used
					if alloc.AllocationType == DeptBudgetModeCustom {
						customReserved += view.Remaining
					} else {
						equalReserved += view.Remaining
					}
				}
			}
		}
		if !view.Capped {
			view.Remaining = -1 // 走共享池，具体剩余看 shared_remaining
		}
		memberViews = append(memberViews, view)
	}
	sharedRemaining := remaining
	if mode == DeptBudgetModeCustom {
		sharedRemaining = remaining - customReserved
	} else if mode == DeptBudgetModeEqual {
		sharedRemaining = remaining - equalReserved
	}
	if sharedRemaining < 0 {
		sharedRemaining = 0
	}
	var rules []DepartmentBudgetTransferRule
	DB.Where("parent_dept_id = ? AND active = ?", deptId, true).Order("id asc").Find(&rules)
	return &DeptBudgetSummary{
		DeptId: deptId, DeptName: dept.Name, Period: p.Period,
		PeriodStart: startAt, PeriodEnd: endAt, Mode: mode,
		MonthlyAmount: p.MonthlyAmount, TotalBudget: total, TotalUsed: used,
		Remaining: remaining, SharedRemaining: sharedRemaining,
		CustomReserved: customReserved, Grants: grants, Members: memberViews,
		DirectMemberCount: len(memberViews), SubtreeMemberCount: DepartmentMemberCount(&dept),
		TransferRules: rules, DeductionOrder: DeptBudgetDeductionOrder,
	}, nil
}

func GetMyDepartmentBudget(userId int) (map[string]any, error) {
	if userId <= 0 {
		return nil, errors.New("用户不存在")
	}
	var deptId int
	if err := DB.Table("users").Where("id = ?", userId).Pluck("department_id", &deptId).Error; err != nil || deptId <= 0 {
		return map[string]any{"has_department": false}, nil
	}
	summary, err := GetDepartmentBudgetSummary(deptId)
	if err != nil {
		return nil, err
	}
	now := common.GetTimestamp()
	_, _, mode, _, alloc, _ := DepartmentBudgetAvailability(userId, now)
	my := map[string]any{
		"has_department":   true,
		"dept_id":          deptId,
		"dept_name":        summary.DeptName,
		"period":           summary.Period,
		"period_end":       summary.PeriodEnd,
		"mode":             mode,
		"total_budget":     summary.TotalBudget,
		"total_used":       summary.TotalUsed,
		"remaining":        summary.Remaining,
		"shared_remaining": summary.SharedRemaining,
		"deduction_order":  summary.DeductionOrder,
	}
	if alloc != nil {
		my["allocation_type"] = alloc.AllocationType
		my["cap"] = alloc.Cap
		my["used"] = alloc.Used
		if alloc.AllocationType == DeptBudgetModeEqual || alloc.AllocationType == DeptBudgetModeCustom {
			rem := alloc.Cap - alloc.Used
			if rem < 0 {
				rem = 0
			}
			my["capped"] = true
			my["my_remaining"] = rem
		} else {
			my["capped"] = false
			my["my_remaining"] = summary.SharedRemaining
		}
	}
	return my, nil
}
