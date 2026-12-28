package controller

import (
	"crypto/tls"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-ldap/ldap/v3"
	"github.com/summmer121/spark-token/common"
	"github.com/summmer121/spark-token/model"
	"github.com/summmer121/spark-token/service"
	"github.com/summmer121/spark-token/setting/identity_setting"
	"github.com/summmer121/spark-token/setting/system_setting"
	"gorm.io/gorm"
)

type ldapLoginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// LoginLDAP 使用 LDAP 用户名密码登录：bind 校验通过后按用户名/邮箱匹配本地用户，
// 开启自动创建时首次登录会建用户（并建默认密钥）。
func LoginLDAP(c *gin.Context) {
	cfg := identity_setting.GetIdentitySetting()
	if !cfg.LDAPEnabled {
		common.ApiErrorT(c, "LDAP 登录未启用")
		return
	}
	var req ldapLoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	username := strings.TrimSpace(req.Username)
	if username == "" || req.Password == "" {
		common.ApiErrorT(c, "请输入用户名和密码")
		return
	}
	attrs, err := ldapAuthenticate(cfg, username, req.Password)
	if err != nil {
		common.SysLog(common.LogText("ldap login failed for %s: %v", username, err))
		common.ApiErrorT(c, "用户名或密码错误")
		return
	}
	displayName := attrs[strings.ToLower(cfg.LDAPNameAttr)]
	if displayName == "" {
		displayName = username
	}
	email := attrs[strings.ToLower(cfg.LDAPEmailAttr)]
	phone := attrs[strings.ToLower(cfg.LDAPPhoneAttr)]
	dept := attrs[strings.ToLower(cfg.LDAPDeptAttr)]

	user, err := findOrCreateExternalUser(username, displayName, email, phone, dept, "ldap")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if user.Status != common.UserStatusEnabled {
		common.ApiErrorT(c, "User has been banned")
		return
	}
	c.Set("login_method", "ldap")
	setupLogin(user, c)
}

// normalizeLDAPHost 兼容后台误填 http(s):// 前缀或带路径的 host。
func normalizeLDAPHost(raw string) (host, scheme string) {
	h := strings.TrimSpace(raw)
	if i := strings.Index(h, "://"); i >= 0 {
		scheme = strings.ToLower(strings.TrimSpace(h[:i]))
		h = strings.TrimSpace(h[i+3:])
	}
	if i := strings.Index(h, "/"); i >= 0 {
		h = h[:i]
	}
	return strings.TrimSpace(h), scheme
}

func ldapBaseDN(cfg *identity_setting.IdentitySetting) string {
	if base := strings.TrimSpace(cfg.LDAPBaseDN); base != "" {
		return base
	}
	// 未填 base dn 时从 bind dn 推导：去掉第一个 RDN（例如 cn=admin,dc=school,dc=local -> dc=school,dc=local）
	dn := strings.TrimSpace(cfg.LDAPBindDN)
	if i := strings.Index(dn, ","); i >= 0 {
		return strings.TrimSpace(dn[i+1:])
	}
	return ""
}

// dialLDAP 建立 LDAP 连接：规范化 host、按配置选择 ldap/ldaps；TLS 失败时自动回退明文再试一次。
func dialLDAP(cfg *identity_setting.IdentitySetting) (*ldap.Conn, error) {
	host, hint := normalizeLDAPHost(cfg.LDAPHost)
	if host == "" {
		return nil, errors.New("ldap host 未配置")
	}
	port := cfg.LDAPPort
	if port <= 0 {
		port = 389
	}
	useTLS := cfg.LDAPUseTLS
	switch hint {
	case "ldaps", "https":
		useTLS = true
	case "ldap", "http":
		useTLS = false
	}
	dial := func(tlsOn bool) (*ldap.Conn, error) {
		scheme := "ldap"
		if tlsOn {
			scheme = "ldaps"
		}
		addr := fmt.Sprintf("%s://%s:%d", scheme, host, port)
		conn, err := ldap.DialURL(addr, ldap.DialWithTLSConfig(&tls.Config{
			InsecureSkipVerify: cfg.LDAPSkipVerify,
		}))
		if err != nil {
			return nil, err
		}
		conn.SetTimeout(10 * time.Second)
		return conn, nil
	}
	// 显式启用 TLS/LDAPS 时绝不回退明文，避免绑定密码与用户密码被明文发送。
	conn, err := dial(useTLS)
	return conn, err
}

// ldapAuthenticate 执行 LDAP 绑定校验，返回用户属性 map（key 为小写 attr 名）。
func ldapAuthenticate(cfg *identity_setting.IdentitySetting, username, password string) (map[string]string, error) {
	conn, err := dialLDAP(cfg)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	if cfg.LDAPStartTLS && !cfg.LDAPUseTLS {
		if err := conn.StartTLS(&tls.Config{InsecureSkipVerify: cfg.LDAPSkipVerify}); err != nil {
			return nil, err
		}
	}

	// 服务账号 bind（未配置 BindDN 时匿名搜索）
	if cfg.LDAPBindDN != "" {
		if err := conn.Bind(cfg.LDAPBindDN, cfg.LDAPBindPassword); err != nil {
			return nil, err
		}
	}
	filterTemplate := strings.TrimSpace(cfg.LDAPUserFilter)
	if filterTemplate == "" {
		filterTemplate = "(uid=%s)"
	}
	if !strings.Contains(filterTemplate, "%s") {
		return nil, errors.New("ldap 用户过滤器缺少 %s 占位符")
	}
	filter := fmt.Sprintf(filterTemplate, ldap.EscapeFilter(username))
	attrList := []string{"dn", "cn", "mail", "uid"}
	for _, a := range []string{cfg.LDAPEmailAttr, cfg.LDAPNameAttr, cfg.LDAPPhoneAttr, cfg.LDAPDeptAttr} {
		if strings.TrimSpace(a) != "" {
			attrList = append(attrList, a)
		}
	}
	baseDN := ldapBaseDN(cfg)
	if baseDN == "" {
		return nil, errors.New("ldap base dn 未配置")
	}
	searchReq := ldap.NewSearchRequest(
		baseDN,
		ldap.ScopeWholeSubtree, ldap.NeverDerefAliases, 2, 10, false,
		filter, attrList, nil,
	)
	sr, err := conn.Search(searchReq)
	if err != nil {
		return nil, err
	}
	if len(sr.Entries) != 1 {
		return nil, fmt.Errorf("ldap 用户不唯一或不存在: %d", len(sr.Entries))
	}
	entry := sr.Entries[0]
	// 用用户 DN + 密码重新 bind 验密
	userConn, err := dialLDAP(cfg)
	if err != nil {
		return nil, err
	}
	defer userConn.Close()
	if cfg.LDAPStartTLS && !cfg.LDAPUseTLS {
		if err := userConn.StartTLS(&tls.Config{InsecureSkipVerify: cfg.LDAPSkipVerify}); err != nil {
			return nil, err
		}
	}
	if err := userConn.Bind(entry.DN, password); err != nil {
		return nil, err
	}
	attrs := make(map[string]string)
	for _, a := range entry.Attributes {
		if len(a.Values) > 0 {
			attrs[strings.ToLower(a.Name)] = a.Values[0]
		}
	}
	attrs["dn"] = entry.DN
	return attrs, nil
}

// findOrCreateExternalUser 按用户名找本地用户；没有时按设置自动创建（LDAP/CAS 共用）。
func findOrCreateExternalUser(username, displayName, email, phone, dept, source string) (*model.User, error) {
	username = strings.TrimSpace(username)
	if username == "" {
		return nil, errors.New("用户名不能为空")
	}
	var user model.User
	err := model.DB.Where("username = ?", username).First(&user).Error
	if err == nil {
		// 防止外部身份源账号与本地/其他来源同名账号串号（例如 CAS uid=admin 直接登入本地管理员）。
		if user.Source != source && user.Source != "" {
			return nil, fmt.Errorf("用户名 %s 已被其他来源账号占用", username)
		}
		if user.Source == source {
			updates := map[string]interface{}{}
			if v := strings.TrimSpace(displayName); v != "" && user.DisplayName != v {
				updates["display_name"] = v
			}
			if v := strings.TrimSpace(email); v != "" && user.Email != v {
				updates["email"] = v
			}
			if v := strings.TrimSpace(phone); v != "" && user.Phone != v {
				updates["phone"] = v
			}
			if v := strings.TrimSpace(dept); v != "" && user.Department != v {
				updates["department"] = v
			}
			if len(updates) > 0 {
				if err := model.DB.Model(&user).Updates(updates).Error; err != nil {
					common.SysError(common.LogText("failed to sync external user attributes: %s", err.Error()))
				}
			}
		}
		return &user, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	cfg := identity_setting.GetIdentitySetting()
	if !cfg.AutoCreateUser {
		return nil, errors.New("用户不存在")
	}
	defaultGroups := strings.TrimSpace(cfg.DefaultGroups)
	user = model.User{
		Username:    username,
		DisplayName: displayName,
		Email:       email,
		Phone:       phone,
		Department:  dept,
		Source:      source,
		AutoGroups:  model.JoinGroupNames(model.SplitGroupNames(defaultGroups)),
		Role:        common.RoleCommonUser,
	}
	if _, err := model.CreateUserForAdmin(&user, common.GetRandomString(24)); err != nil {
		return nil, err
	}
	assignDefaultPlanToNewUser(user.Id)
	return &user, nil
}

// assignDefaultPlanToNewUser 在自动创建外部用户后，按配置分配默认套餐（永久，days=0）。
func assignDefaultPlanToNewUser(userId int) {
	cfg := identity_setting.GetIdentitySetting()
	if userId <= 0 || cfg.DefaultPlanId <= 0 {
		return
	}
	plan, err := model.GetPlanById(cfg.DefaultPlanId)
	if err != nil || plan.Status != model.PlanStatusEnabled {
		return
	}
	if _, err := model.AssignSubscription(userId, plan.Id, 0, "首次登录自动分配默认套餐", 0); err != nil {
		common.SysLog(common.LogText("assign default plan failed user=%d plan=%d: %v", userId, plan.Id, err))
	}
}

// GetLoginProviders 返回当前开启的第三方登录方式，供登录页渲染按钮。
func GetLoginProviders(c *gin.Context) {
	cfg := identity_setting.GetIdentitySetting()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"ldap_enabled":  cfg.LDAPEnabled,
			"cas_enabled":   cfg.CASEnabled,
			"cas_login_url": "/api/user/login/cas",
		},
	})
}

// ---- CAS ----

// LogoutCASRedirect 退出登录后清掉 CAS 服务端 TGT（单点退出），再回到平台登录页。
// 不这样做的话 CAS 浏览器端 cas_tgt 仍有效，再次点「CAS 登录」会直接免密登录成功。
func LogoutCASRedirect(c *gin.Context) {
	cfg := identity_setting.GetIdentitySetting()
	frontendBase := strings.TrimRight(strings.TrimSpace(system_setting.ServerAddress), "/")
	if !cfg.CASEnabled || strings.TrimSpace(cfg.CASServerURL) == "" {
		c.Redirect(http.StatusFound, "/sign-in")
		return
	}
	service := frontendBase + "/sign-in"
	if frontendBase == "" {
		scheme := "http"
		if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
			scheme = "https"
		}
		if host := strings.TrimSpace(c.Request.Host); host != "" {
			service = scheme + "://" + host + "/sign-in"
		} else {
			service = "/sign-in"
		}
	}
	target := strings.TrimRight(cfg.CASServerURL, "/") + "/logout?service=" + url.QueryEscape(service)
	c.Redirect(http.StatusFound, target)
}

// LoginCASRedirect 跳转到 CAS 登录页。
func LoginCASRedirect(c *gin.Context) {
	cfg := identity_setting.GetIdentitySetting()
	if !cfg.CASEnabled || strings.TrimSpace(cfg.CASServerURL) == "" || strings.TrimSpace(cfg.CASServiceURL) == "" {
		common.ApiErrorT(c, "CAS 登录未启用")
		return
	}
	target := strings.TrimRight(cfg.CASServerURL, "/") + "/login?service=" + url.QueryEscape(cfg.CASServiceURL)
	c.Redirect(http.StatusFound, target)
}

var casUserRegexp = regexp.MustCompile(`(?s)<cas:user>\s*(.*?)\s*</cas:user>`)

type casValidateResponse struct {
	ServiceResponse struct {
		AuthenticationSuccess struct {
			User       string `json:"user"`
			Attributes struct {
				Email       string `json:"email"`
				DisplayName string `json:"displayName"`
				Phone       string `json:"phone"`
				Department  string `json:"department"`
			} `json:"attributes"`
		} `json:"authenticationSuccess"`
		AuthenticationFailure struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"authenticationFailure"`
	} `json:"serviceResponse"`
}

type casXMLAttributes struct {
	UID              string `xml:"uid"`
	CN               string `xml:"cn"`
	DisplayName      string `xml:"displayName"`
	Mail             string `xml:"mail"`
	Mobile           string `xml:"mobile"`
	TelephoneNumber  string `xml:"telephoneNumber"`
	DepartmentNumber string `xml:"departmentNumber"`
	OU               string `xml:"ou"`
	Title            string `xml:"title"`
}

type casXMLSuccess struct {
	User       string           `xml:"user"`
	Attributes casXMLAttributes `xml:"attributes"`
}

type casXMLResponse struct {
	Success *casXMLSuccess `xml:"authenticationSuccess"`
}

// parseCASXMLResponse 解析 CAS 2.0/3.0 XML 响应中的用户名与用户属性（姓名/邮箱/手机/部门）。
func parseCASXMLResponse(body []byte) (username, displayName, email, phone, dept string, ok bool) {
	var resp casXMLResponse
	if err := xml.Unmarshal(body, &resp); err != nil || resp.Success == nil {
		return "", "", "", "", "", false
	}
	username = strings.TrimSpace(resp.Success.User)
	if username == "" {
		return "", "", "", "", "", false
	}
	a := resp.Success.Attributes
	displayName = firstNonEmpty(a.DisplayName, a.CN)
	email = strings.TrimSpace(a.Mail)
	phone = firstNonEmpty(a.Mobile, a.TelephoneNumber)
	dept = firstNonEmpty(a.DepartmentNumber, a.OU)
	return username, displayName, email, phone, dept, true
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

// LoginCASCallback CAS 回调：校验 ticket，成功后将 refresh cookie 写入并跳回前端。
func LoginCASCallback(c *gin.Context) {
	cfg := identity_setting.GetIdentitySetting()
	if !cfg.CASEnabled || strings.TrimSpace(cfg.CASServerURL) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "CAS 登录未启用"})
		return
	}
	ticket := strings.TrimSpace(c.Query("ticket"))
	if ticket == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "缺少 ticket"})
		return
	}
	serviceURL := cfg.CASServiceURL
	validateURL := strings.TrimRight(cfg.CASServerURL, "/") + "/serviceValidate?service=" + url.QueryEscape(serviceURL) + "&ticket=" + url.QueryEscape(ticket) + "&format=JSON"
	client := &http.Client{
		Timeout: 10 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: cfg.CASSkipVerify},
		},
	}
	resp, err := client.Get(validateURL)
	if err != nil {
		common.SysLog(common.LogText("cas validate request failed: %v", err))
		c.JSON(http.StatusBadGateway, gin.H{"success": false, "message": "CAS 校验失败"})
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	username := ""
	displayName := ""
	email := ""
	phone := ""
	dept := ""
	parsed := false
	var jsonResp casValidateResponse
	if err := json.Unmarshal(body, &jsonResp); err == nil && jsonResp.ServiceResponse.AuthenticationSuccess.User != "" {
		username = jsonResp.ServiceResponse.AuthenticationSuccess.User
		displayName = jsonResp.ServiceResponse.AuthenticationSuccess.Attributes.DisplayName
		email = jsonResp.ServiceResponse.AuthenticationSuccess.Attributes.Email
		phone = jsonResp.ServiceResponse.AuthenticationSuccess.Attributes.Phone
		dept = jsonResp.ServiceResponse.AuthenticationSuccess.Attributes.Department
		parsed = true
	}
	if !parsed {
		if u, dn, em, ph, dp, ok := parseCASXMLResponse(body); ok {
			username = u
			displayName = dn
			email = em
			phone = ph
			dept = dp
			parsed = true
		} else if m := casUserRegexp.FindSubmatch(body); len(m) == 2 {
			username = strings.TrimSpace(string(m[1]))
			parsed = true
		}
	}
	if !parsed || username == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "CAS 校验未通过"})
		return
	}

	user, err := findOrCreateExternalUser(username, displayName, email, phone, dept, "cas")
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": err.Error()})
		return
	}
	if user.Status != common.UserStatusEnabled {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "code": "AUTH_USER_DISABLED", "message": "User has been banned"})
		return
	}
	if user.LoginDisabled {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "code": "AUTH_LOGIN_DISABLED", "message": "该账号已被禁止登录"})
		return
	}
	c.Set("login_method", "cas")
	if enabled, twoFAErr := model.IsTwoFAEnabled(user.Id); twoFAErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "校验二次验证状态失败"})
		return
	} else if enabled {
		flowToken, flow, flowErr := issueSecondFactorLoginFlow(user, user.AuthVersion)
		if flowErr != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "创建二次验证流程失败"})
			return
		}
		target := cfg.CASFrontendURL
		if strings.TrimSpace(target) == "" {
			target = "/"
		}
		if strings.Contains(target, "#") {
			target = strings.SplitN(target, "#", 2)[0]
		}
		// 使用 URL fragment 传递一次性流程令牌，避免进入服务端访问日志。
		redirect := target + "#login_challenge=" + url.QueryEscape(flowToken) +
			"&login_expires_at=" + strconv.FormatInt(flow.ExpiresAt.Unix(), 10)
		c.Redirect(http.StatusFound, redirect)
		return
	}
	bundle, err := service.CreateLoginSession(user.Id, "cas", c.ClientIP(), c.Request.UserAgent())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "创建登录会话失败"})
		return
	}
	service.WriteRefreshCookie(c, bundle.RefreshToken)
	model.UpdateUserLastLoginAt(user.Id)
	target := cfg.CASFrontendURL
	if strings.TrimSpace(target) == "" {
		target = "/"
	}
	c.Redirect(http.StatusFound, target)
}

// LDAPSyncResult LDAP 用户同步结果。
type LDAPSyncResult struct {
	Total    int      `json:"total"`
	Created  int      `json:"created"`
	Updated  int      `json:"updated"`
	Disabled int      `json:"disabled"`
	Skipped  int      `json:"skipped"`
	Failed   []string `json:"failed"`
}

var ldapSyncMu sync.Mutex

func ldapOptionInt(key string) int64 {
	var opt model.Option
	if err := model.DB.Where("`key` = ?", key).First(&opt).Error; err != nil {
		return 0
	}
	n, _ := strconv.ParseInt(strings.TrimSpace(opt.Value), 10, 64)
	return n
}

func saveLDAPSyncState(result LDAPSyncResult) {
	now := time.Now().Unix()
	_ = model.UpdateOption("identity_setting.ldap_sync_last_at", strconv.FormatInt(now, 10))
	if data, err := json.Marshal(result); err == nil {
		_ = model.UpdateOption("identity_setting.ldap_sync_last_result", string(data))
	}
}

// runLDAPSync 执行一次 LDAP 目录用户同步（手动单次同步与定时同步共用）。
func runLDAPSync() (LDAPSyncResult, error) {
	result := LDAPSyncResult{Failed: []string{}}
	ldapSyncMu.Lock()
	defer ldapSyncMu.Unlock()

	cfg := identity_setting.GetIdentitySetting()
	if !cfg.LDAPEnabled {
		return result, errors.New("请先启用 LDAP")
	}
	conn, err := dialLDAP(cfg)
	if err != nil {
		return result, fmt.Errorf("连接 LDAP 失败：%w", err)
	}
	defer conn.Close()
	if cfg.LDAPStartTLS && !cfg.LDAPUseTLS {
		if err := conn.StartTLS(&tls.Config{InsecureSkipVerify: cfg.LDAPSkipVerify}); err != nil {
			common.SysLog(common.LogText("ldap StartTLS failed: %v", err))
			conn.Close()
			conn, err = dialLDAP(cfg)
			if err != nil {
				return result, fmt.Errorf("连接 LDAP 失败：%w", err)
			}
			defer conn.Close()
		}
	}
	if cfg.LDAPBindDN != "" {
		if err := conn.Bind(cfg.LDAPBindDN, cfg.LDAPBindPassword); err != nil {
			return result, fmt.Errorf("LDAP 绑定失败：%w", err)
		}
	}
	baseDN := ldapBaseDN(cfg)
	if baseDN == "" {
		return result, errors.New("LDAP base dn 未配置")
	}
	filterTemplate := strings.TrimSpace(cfg.LDAPUserFilter)
	if filterTemplate == "" {
		filterTemplate = "(uid=%s)"
	}
	if !strings.Contains(filterTemplate, "%s") {
		return result, errors.New("ldap 用户过滤器缺少 %s 占位符")
	}
	filter := strings.ReplaceAll(filterTemplate, "%s", "*")
	attrList := []string{"uid", "sAMAccountName", "cn", "mail", "telephoneNumber", "department"}
	for _, a := range []string{cfg.LDAPEmailAttr, cfg.LDAPNameAttr, cfg.LDAPPhoneAttr, cfg.LDAPDeptAttr} {
		if strings.TrimSpace(a) != "" {
			attrList = append(attrList, a)
		}
	}
	sr, err := conn.Search(ldap.NewSearchRequest(
		baseDN,
		ldap.ScopeWholeSubtree, ldap.NeverDerefAliases, 0, 60, false,
		filter, attrList, nil,
	))
	if err != nil {
		return result, fmt.Errorf("查询 LDAP 用户失败：%w", err)
	}
	result.Total = len(sr.Entries)
	attrVal := func(entry *ldap.Entry, names ...string) string {
		for _, name := range names {
			name = strings.TrimSpace(name)
			if name == "" {
				continue
			}
			if v := strings.TrimSpace(entry.GetAttributeValue(name)); v != "" {
				return v
			}
		}
		return ""
	}
	defaultGroups := strings.TrimSpace(cfg.DefaultGroups)
	presentUsers := make(map[string]struct{}, len(sr.Entries))
	for _, entry := range sr.Entries {
		username := attrVal(entry, "uid", "sAMAccountName", "cn")
		if username == "" {
			result.Skipped++
			continue
		}
		presentUsers[username] = struct{}{}
		displayName := attrVal(entry, cfg.LDAPNameAttr, "cn")
		email := attrVal(entry, cfg.LDAPEmailAttr, "mail")
		phone := attrVal(entry, cfg.LDAPPhoneAttr, "telephoneNumber")
		dept := attrVal(entry, cfg.LDAPDeptAttr, "department")
		var user model.User
		err := model.DB.Where("username = ?", username).First(&user).Error
		if err == nil {
			if user.Source != "ldap" {
				result.Skipped++
				continue
			}
			updates := map[string]any{}
			if displayName != "" && user.DisplayName != displayName {
				updates["display_name"] = displayName
			}
			if email != "" && user.Email != email {
				updates["email"] = email
			}
			if phone != "" && user.Phone != phone {
				updates["phone"] = phone
			}
			if dept != "" && user.Department != dept {
				updates["department"] = dept
			}
			if len(updates) > 0 {
				if err := model.DB.Model(&model.User{}).Where("id = ?", user.Id).Updates(updates).Error; err != nil {
					result.Failed = append(result.Failed, username+": "+err.Error())
					result.Skipped++
					continue
				}
				result.Updated++
			} else {
				result.Skipped++
			}
			continue
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			result.Failed = append(result.Failed, username+": "+err.Error())
			result.Skipped++
			continue
		}
		nu := model.User{
			Username:    username,
			DisplayName: displayName,
			Email:       email,
			Phone:       phone,
			Department:  dept,
			Source:      "ldap",
			AutoGroups:  model.JoinGroupNames(model.SplitGroupNames(defaultGroups)),
			Role:        common.RoleCommonUser,
		}
		if _, err := model.CreateUserForAdmin(&nu, common.GetRandomString(24)); err != nil {
			result.Failed = append(result.Failed, username+": "+err.Error())
			result.Skipped++
			continue
		}
		assignDefaultPlanToNewUser(nu.Id)
		result.Created++
	}
	// 目录中已不存在的 LDAP 用户：停用账号与密钥、撤销订阅与会话，避免离职/移除后仍可调用。
	// 仅在本次目录确实返回了用户时执行，避免 baseDN/过滤器误配返回 0 条时误停用全部账号。
	if len(presentUsers) > 0 {
		var staleUsers []model.User
		if err := model.DB.Select("id", "username").Where("source = ? AND status = ?", "ldap", common.UserStatusEnabled).Find(&staleUsers).Error; err == nil {
			for _, u := range staleUsers {
				if _, ok := presentUsers[u.Username]; ok {
					continue
				}
				if err := model.DisableUserByExternalSync(u.Id, "ldap_user_removed"); err != nil {
					result.Failed = append(result.Failed, u.Username+": "+err.Error())
					continue
				}
				result.Disabled++
			}
		}
	}
	saveLDAPSyncState(result)
	return result, nil
}

// SyncLDAPUsers 管理员手动单次同步 LDAP 目录用户到本地用户表。
func SyncLDAPUsers(c *gin.Context) {
	result, err := runLDAPSync()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": result})
}

// LDAPSyncSchedule LDAP 定时同步计划：每天 / 每周几 / 每月几号 + 时分。
type LDAPSyncSchedule struct {
	Mode    string `json:"mode"`    // off / daily / weekly / monthly
	Weekday int    `json:"weekday"` // 0=周日, 1=周一 ... 6=周六
	Day     int    `json:"day"`     // 1-31
	Hour    int    `json:"hour"`    // 0-23
	Minute  int    `json:"minute"`  // 0-59
}

func defaultLDAPSyncSchedule() LDAPSyncSchedule {
	return LDAPSyncSchedule{Mode: "off", Weekday: 1, Day: 1, Hour: 3, Minute: 0}
}

func normalizeLDAPSyncSchedule(in LDAPSyncSchedule) (LDAPSyncSchedule, error) {
	out := defaultLDAPSyncSchedule()
	switch in.Mode {
	case "off", "daily", "weekly", "monthly":
		out.Mode = in.Mode
	default:
		return out, errors.New("同步周期类型无效（仅支持 off/daily/weekly/monthly）")
	}
	if in.Hour < 0 || in.Hour > 23 || in.Minute < 0 || in.Minute > 59 {
		return out, errors.New("同步时间需为 00:00 ~ 23:59")
	}
	if in.Weekday < 0 || in.Weekday > 6 {
		return out, errors.New("星期需在 0 ~ 6 之间")
	}
	if in.Day < 1 || in.Day > 31 {
		return out, errors.New("每月日期需在 1 ~ 31 之间")
	}
	out.Weekday = in.Weekday
	out.Day = in.Day
	out.Hour = in.Hour
	out.Minute = in.Minute
	return out, nil
}

func getLDAPSyncSchedule() LDAPSyncSchedule {
	out := defaultLDAPSyncSchedule()
	var opt model.Option
	if err := model.DB.Where("`key` = ?", "ldap_sync_schedule").First(&opt).Error; err != nil {
		return out
	}
	if strings.TrimSpace(opt.Value) == "" {
		return out
	}
	var parsed LDAPSyncSchedule
	if err := json.Unmarshal([]byte(opt.Value), &parsed); err != nil {
		return out
	}
	if norm, err := normalizeLDAPSyncSchedule(parsed); err == nil {
		return norm
	}
	return out
}

// GetLDAPSyncConfig 获取 LDAP 同步配置（周期计划 + 上次同步时间/结果）。
func GetLDAPSyncConfig(c *gin.Context) {
	cfg := identity_setting.GetIdentitySetting()
	lastAt := ldapOptionInt("identity_setting.ldap_sync_last_at")
	var lastResult LDAPSyncResult
	var opt model.Option
	if err := model.DB.Where("`key` = ?", "identity_setting.ldap_sync_last_result").First(&opt).Error; err == nil {
		_ = json.Unmarshal([]byte(opt.Value), &lastResult)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"interval_minutes": cfg.LDAPSyncIntervalMinutes,
			"schedule":         getLDAPSyncSchedule(),
			"last_sync_at":     lastAt,
			"last_result":      lastResult,
		},
	})
}

// UpdateLDAPSyncConfig 设置 LDAP 自动同步计划（每天 / 每周几 / 每月几号 + 时分）。
func UpdateLDAPSyncConfig(c *gin.Context) {
	var payload struct {
		Schedule        *LDAPSyncSchedule `json:"schedule"`
		IntervalMinutes *int              `json:"interval_minutes"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if payload.Schedule != nil {
		sched, err := normalizeLDAPSyncSchedule(*payload.Schedule)
		if err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
			return
		}
		encoded, err := json.Marshal(sched)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if err := model.UpdateOption("ldap_sync_schedule", string(encoded)); err != nil {
			common.ApiError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"schedule": sched}})
		return
	}
	// 兼容旧的分钟间隔参数
	if payload.IntervalMinutes == nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "缺少 schedule 参数"})
		return
	}
	if *payload.IntervalMinutes < 0 || *payload.IntervalMinutes > 10080 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "同步周期需在 0 ~ 10080 分钟之间"})
		return
	}
	if err := model.UpdateOption("identity_setting.ldap_sync_interval_minutes", strconv.Itoa(*payload.IntervalMinutes)); err != nil {
		common.ApiError(c, err)
		return
	}
	identity_setting.GetIdentitySetting().LDAPSyncIntervalMinutes = *payload.IntervalMinutes
	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
}

func ldapScheduleMatches(sched LDAPSyncSchedule, now time.Time) bool {
	if sched.Mode == "off" {
		return false
	}
	if now.Hour() != sched.Hour || now.Minute() != sched.Minute {
		return false
	}
	switch sched.Mode {
	case "daily":
		return true
	case "weekly":
		return int(now.Weekday()) == sched.Weekday
	case "monthly":
		day := sched.Day
		lastDay := time.Date(now.Year(), now.Month()+1, 0, 0, 0, 0, 0, now.Location()).Day()
		if day > lastDay {
			day = lastDay
		}
		return now.Day() == day
	}
	return false
}

// StartLDAPScheduler 启动 LDAP 定时同步调度器（每天 / 每周几 / 每月几号 + 时分）。
func StartLDAPScheduler() {
	go func() {
		ticker := time.NewTicker(20 * time.Second)
		defer ticker.Stop()
		lastSlot := ""
		for now := range ticker.C {
			sched := getLDAPSyncSchedule()
			// 兼容旧的 interval_minutes 设置：即使新 schedule 为 off，只要 legacyInterval>0 也要运行。
			cfg := identity_setting.GetIdentitySetting()
			legacyInterval := cfg.LDAPSyncIntervalMinutes
			if sched.Mode == "off" && legacyInterval <= 0 {
				continue
			}
			fire := false
			slot := now.Format("2006-01-02 15:04")
			if ldapScheduleMatches(sched, now) {
				if lastSlot != slot {
					lastSlot = slot
					fire = true
				}
			} else if legacyInterval > 0 {
				lastAt := ldapOptionInt("identity_setting.ldap_sync_last_at")
				if now.Unix()-lastAt >= int64(legacyInterval)*60 {
					fire = true
				}
			}
			if !fire || !cfg.LDAPEnabled {
				continue
			}
			res, err := runLDAPSync()
			if err != nil {
				common.SysError(common.LogText("scheduled ldap sync failed: %v", err))
				continue
			}
			common.SysLog(common.LogText("scheduled ldap sync done: total=%d created=%d updated=%d skipped=%d", res.Total, res.Created, res.Updated, res.Skipped))
		}
	}()
}
