package identity_setting

import "github.com/summmer121/spark-token/setting/config"

// IdentitySetting 第三方身份源（LDAP / CAS）配置，存在 options 表 identity_setting.* 前缀下。
type IdentitySetting struct {
	// LDAP
	LDAPEnabled      bool   `json:"ldap_enabled"`
	LDAPHost         string `json:"ldap_host"`
	LDAPPort         int    `json:"ldap_port"`
	LDAPUseTLS       bool   `json:"ldap_use_tls"`
	LDAPStartTLS     bool   `json:"ldap_start_tls"`
	LDAPSkipVerify   bool   `json:"ldap_skip_verify"`
	LDAPBindDN       string `json:"ldap_bind_dn"`
	LDAPBindPassword string `json:"ldap_bind_password"`
	LDAPBaseDN       string `json:"ldap_base_dn"`
	// LDAPUserFilter 用 %s 占位用户名，例如 (uid=%s) / (sAMAccountName=%s)
	LDAPUserFilter string `json:"ldap_user_filter"`
	LDAPEmailAttr  string `json:"ldap_email_attr"`
	LDAPNameAttr   string `json:"ldap_name_attr"`
	LDAPPhoneAttr  string `json:"ldap_phone_attr"`
	LDAPDeptAttr   string `json:"ldap_dept_attr"`

	// CAS
	CASEnabled     bool   `json:"cas_enabled"`
	CASServerURL   string `json:"cas_server_url"`
	CASServiceURL  string `json:"cas_service_url"`
	CASFrontendURL string `json:"cas_frontend_url"`
	CASSkipVerify  bool   `json:"cas_skip_verify"`

	// 通用
	AutoCreateUser bool   `json:"auto_create_user"`
	DefaultGroups  string `json:"default_groups"`
	DefaultPlanId  int    `json:"default_plan_id"`

	// LDAP 自动同步周期（分钟，0 = 关闭）
	LDAPSyncIntervalMinutes int `json:"ldap_sync_interval_minutes"`
}

var identitySetting = IdentitySetting{
	LDAPPort:       389,
	LDAPUserFilter: "(uid=%s)",
	LDAPEmailAttr:  "mail",
	LDAPNameAttr:   "cn",
	LDAPPhoneAttr:  "telephoneNumber",
	LDAPDeptAttr:   "department",
	CASFrontendURL: "/dashboard",
}

func init() {
	config.GlobalConfig.Register("identity_setting", &identitySetting)
}

func GetIdentitySetting() *IdentitySetting {
	return &identitySetting
}
