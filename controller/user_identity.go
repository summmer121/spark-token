package controller

import (
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/identity_setting"
	"github.com/gin-gonic/gin"
	"github.com/go-ldap/ldap/v3"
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

// ldapAuthenticate 执行 LDAP 绑定校验，返回用户属性 map（key 为小写 attr 名）。
func ldapAuthenticate(cfg *identity_setting.IdentitySetting, username, password string) (map[string]string, error) {
	host := strings.TrimSpace(cfg.LDAPHost)
	if host == "" {
		return nil, errors.New("ldap host 未配置")
	}
	port := cfg.LDAPPort
	if port <= 0 {
		port = 389
	}
	scheme := "ldap"
	if cfg.LDAPUseTLS {
		scheme = "ldaps"
	}
	addr := fmt.Sprintf("%s://%s:%d", scheme, host, port)
	conn, err := ldap.DialURL(addr, ldap.DialWithTLSConfig(&tls.Config{
		InsecureSkipVerify: cfg.LDAPSkipVerify,
	}))
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	conn.SetTimeout(10 * time.Second)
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
	searchReq := ldap.NewSearchRequest(
		cfg.LDAPBaseDN,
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
	userConn, err := ldap.DialURL(addr, ldap.DialWithTLSConfig(&tls.Config{
		InsecureSkipVerify: cfg.LDAPSkipVerify,
	}))
	if err != nil {
		return nil, err
	}
	defer userConn.Close()
	userConn.SetTimeout(10 * time.Second)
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
		return &user, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	cfg := identity_setting.GetIdentitySetting()
	if !cfg.AutoCreateUser {
		return nil, errors.New("用户不存在")
	}
	user = model.User{
		Username:    username,
		DisplayName: displayName,
		Email:       email,
		Phone:       phone,
		Department:  dept,
		Source:      source,
		AutoGroups:  model.JoinGroupNames(model.SplitGroupNames(cfg.DefaultGroups)),
		Role:        common.RoleCommonUser,
	}
	if _, err := model.CreateUserForAdmin(&user, common.GetRandomString(24)); err != nil {
		return nil, err
	}
	return &user, nil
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
		if m := casUserRegexp.FindSubmatch(body); len(m) == 2 {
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
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "User has been banned"})
		return
	}
	c.Set("login_method", "cas")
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
