package controller

import "testing"

func TestMatchExcelColumn(t *testing.T) {
	cases := []struct {
		header string
		want   string
	}{
		{"用户名", "username"},
		{"username", "username"},
		{"User Name", "username"},
		{"姓名", "displayName"},
		{"display_name", "displayName"},
		{"邮箱", "email"},
		{"E-Mail", "email"},
		{"手机号", "phone"},
		{"部门", "department"},
		{"分组", "groups"},
		{"可用分组", "groups"},
		{"备注", ""},
		{"", ""},
	}
	for _, tc := range cases {
		if got := matchExcelColumn(tc.header); got != tc.want {
			t.Errorf("matchExcelColumn(%q) = %q, want %q", tc.header, got, tc.want)
		}
	}
}
