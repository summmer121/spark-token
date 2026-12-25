package controller

import (
	"net/http"
	"regexp"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func GetGroups(c *gin.Context) {
	groupNames := make([]string, 0)
	for groupName := range ratio_setting.GetGroupRatioCopy() {
		groupNames = append(groupNames, groupName)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    groupNames,
	})
}

type createGroupRequest struct {
	Name  string  `json:"name"`
	Ratio float64 `json:"ratio"`
}

var groupNamePattern = regexp.MustCompile(`^[A-Za-z0-9_.\-]{1,32}$`)

// CreateGroup 在渠道/分组选择处快速新建分组：写入 GroupRatio 与 UserUsableGroups 配置。
func CreateGroup(c *gin.Context) {
	var req createGroupRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || !groupNamePattern.MatchString(name) {
		common.ApiErrorT(c, "分组名称不合法（仅支持字母、数字、_ - .，最长 32 位）")
		return
	}
	if name == "auto" {
		common.ApiErrorT(c, "auto 为保留分组名")
		return
	}
	groupRatio := ratio_setting.GetGroupRatioCopy()
	if _, ok := groupRatio[name]; !ok {
		ratio := req.Ratio
		if ratio <= 0 {
			ratio = 1
		}
		groupRatio[name] = ratio
		jsonStr, err := common.Marshal(groupRatio)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if err := model.UpdateOption("GroupRatio", string(jsonStr)); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	usable := setting.GetUserUsableGroupsCopy()
	if _, ok := usable[name]; !ok {
		usable[name] = name
		if jsonStr, err := common.Marshal(usable); err == nil {
			_ = model.UpdateOption("UserUsableGroups", string(jsonStr))
		}
	}
	groupNames := make([]string, 0, len(groupRatio))
	for g := range groupRatio {
		groupNames = append(groupNames, g)
	}
	sort.Strings(groupNames)
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": groupNames})
}

// boundGroupsForRequest 返回普通用户被授权的分组（绑定分组，未绑定则退回用户自身分组）；
// 管理员返回 nil 表示不限制。用于避免普通用户在模型列表/定价/模型测试里看到全量模型。
func boundGroupsForRequest(c *gin.Context) []string {
	if c.GetInt("role") >= common.RoleAdminUser {
		return nil
	}
	userId := c.GetInt("id")
	if userId <= 0 {
		return nil
	}
	if groups := model.GetUserAutoGroups(userId); len(groups) > 0 {
		return groups
	}
	if group, err := model.GetUserGroup(userId, false); err == nil {
		if g := strings.TrimSpace(group); g != "" {
			return []string{g}
		}
	}
	return []string{"default"}
}

func groupInList(list []string, name string) bool {
	for _, g := range list {
		if g == name {
			return true
		}
	}
	return false
}

func GetUserGroups(c *gin.Context) {
	usableGroups := make(map[string]map[string]any)
	userGroup := ""
	// /api/user/groups is public, so anonymous requests have no user id and use the public groups
	if userId := c.GetInt("id"); userId > 0 {
		userGroup, _ = model.GetUserGroup(userId, false)
	}
	userUsableGroups := service.GetUserUsableGroups(userGroup)
	for groupName, _ := range ratio_setting.GetGroupRatioCopy() {
		// UserUsableGroups contains the groups that the user can use
		if desc, ok := userUsableGroups[groupName]; ok {
			usableGroups[groupName] = map[string]any{
				"ratio": service.GetUserGroupRatio(userGroup, groupName),
				"desc":  desc,
			}
		}
	}
	if _, ok := userUsableGroups["auto"]; ok {
		usableGroups["auto"] = map[string]any{
			"ratio": "auto",
			"desc":  setting.GetUsableGroupDescription("auto"),
		}
	}
	if bound := boundGroupsForRequest(c); bound != nil {
		for name := range usableGroups {
			if name == "auto" {
				continue
			}
			if !groupInList(bound, name) {
				delete(usableGroups, name)
			}
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    usableGroups,
	})
}
