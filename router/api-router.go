package router

import (
	"net/http"

	"github.com/summmer121/spark-token/controller"
	"github.com/summmer121/spark-token/middleware"
	"github.com/summmer121/spark-token/service/authz"

	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
)

func SetApiRouter(router *gin.Engine) {
	apiRouter := router.Group("/api")
	apiRouter.Use(middleware.RouteTag("api"))
	apiRouter.Use(gzip.Gzip(gzip.DefaultCompression))
	apiRouter.Use(middleware.AccessTokenAudit())
	apiRouter.Use(middleware.BodyStorageCleanup()) // 清理请求体存储
	apiRouter.Use(middleware.GlobalAPIRateLimit())
	anonymousRequestBodyLimit := middleware.AnonymousRequestBodyLimit()
	{
		apiRouter.GET("/setup", controller.GetSetup)
		apiRouter.POST("/setup", anonymousRequestBodyLimit, controller.PostSetup)
		apiRouter.GET("/status", controller.GetStatus)
		apiRouter.GET("/models", middleware.UserAuth(), controller.DashboardListModels)
		apiRouter.GET("/status/test", middleware.AdminAuth(), controller.TestStatus)
		apiRouter.GET("/notice", controller.GetNotice)
		apiRouter.GET("/user-agreement", controller.GetUserAgreement)
		apiRouter.GET("/privacy-policy", controller.GetPrivacyPolicy)
		apiRouter.GET("/about", controller.GetAbout)
		apiRouter.GET("/home_page_content", controller.GetHomePageContent)
		apiRouter.GET("/pricing", middleware.DisableCache(), middleware.HeaderNavModuleAuth("pricing"), controller.GetPricing)
		perfMetricsRoute := apiRouter.Group("/perf-metrics")
		perfMetricsRoute.Use(middleware.DisableCache(), middleware.HeaderNavModulePublicOrUserAuth("pricing"))
		{
			perfMetricsRoute.GET("/summary", controller.GetPerfMetricsSummary)
			perfMetricsRoute.GET("", controller.GetPerfMetrics)
		}
		apiRouter.GET("/ratio_config", middleware.CriticalRateLimit(), controller.GetRatioConfig)
		apiRouter.GET("/task_plugin_options", middleware.UserAuth(), controller.GetTaskPluginOptions)

		// 安全验证（二次确认）：查询可用验证方式 + 签发一次性验证凭证
		apiRouter.GET("/verify/methods", middleware.DisableCache(), middleware.UserAuth(), controller.GetVerificationMethods)
		apiRouter.POST("/verify", middleware.CriticalRateLimit(), middleware.DisableCache(), middleware.UserAuth(), controller.VerifySecurityOperation)

		userRoute := apiRouter.Group("/user")
		{
			userRoute.POST("/auth/refresh", middleware.SessionCookieOriginGuard(), middleware.CriticalRateLimit(), middleware.DisableCache(), controller.RefreshAuth)
			userRoute.POST("/auth/logout", middleware.SessionCookieOriginGuard(), middleware.CriticalRateLimit(), middleware.DisableCache(), controller.AuthLogout)
			userRoute.GET("/login/encryption-key", middleware.DisableCache(), controller.GetPasswordEncryptionKey)
			userRoute.POST("/login", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, middleware.TurnstileCheck(), controller.Login)
			userRoute.POST("/login/ldap", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.LoginLDAP)
			userRoute.GET("/login/cas", controller.LoginCASRedirect)
			userRoute.GET("/login/cas/callback", controller.LoginCASCallback)
			userRoute.GET("/login/cas/logout", controller.LogoutCASRedirect)
			userRoute.GET("/login/providers", middleware.DisableCache(), controller.GetLoginProviders)
			userRoute.POST("/login/2fa", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.Verify2FALogin)
			userRoute.POST("/login/verify", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.VerifyLogin)
			userRoute.GET("/groups", controller.GetUserGroups)

			selfRoute := userRoute.Group("/")
			selfRoute.Use(middleware.DisableCache(), middleware.UserAuth())
			{
				selfRoute.GET("/sessions", middleware.DisableCache(), controller.GetLoginSessions)
				selfRoute.DELETE("/sessions/:sid", middleware.DisableCache(), controller.DeleteLoginSession)
				selfRoute.POST("/sessions/revoke-others", middleware.DisableCache(), controller.RevokeOtherLoginSessions)
				selfRoute.GET("/self/groups", controller.GetUserGroups)
				selfRoute.GET("/self", controller.GetSelf)
				selfRoute.GET("/models", controller.GetUserModels)
				selfRoute.GET("/stats", controller.GetMyUsageSummary)
				selfRoute.GET("/usage-insights", controller.GetMyUsageInsights)
				selfRoute.PUT("/self", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.UpdateSelf)
				selfRoute.DELETE("/self", middleware.DisableCache(), controller.DeleteSelf)
				selfRoute.PUT("/setting", controller.UpdateUserSetting)

				// 2FA routes (管理员自用保留)
				selfRoute.GET("/2fa/status", controller.Get2FAStatus)
				selfRoute.POST("/2fa/setup", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.Setup2FA)
				selfRoute.POST("/2fa/enable", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.Enable2FA)
				selfRoute.POST("/2fa/disable", middleware.DisableCache(), controller.Disable2FA)
				selfRoute.POST("/2fa/backup_codes", middleware.DisableCache(), controller.RegenerateBackupCodes)
			}
		}

		optionRoute := apiRouter.Group("/option")
		optionRoute.Use(middleware.RootAuth())
		{
			optionRoute.GET("/", controller.GetOptions)
			optionRoute.GET("/request_policy", controller.GetRequestPolicy)
			optionRoute.PATCH("/request_policy", controller.UpdateRequestPolicy)
			optionRoute.PUT("/", controller.UpdateOption)
			optionRoute.GET("/model_pricing", controller.GetModelPricingConfig)
			optionRoute.PATCH("/model_pricing", controller.UpdateModelPricingConfig)
			optionRoute.POST("/model_pricing/preview", controller.PreviewModelPricing)
			optionRoute.GET("/channel_affinity_cache", controller.GetChannelAffinityCacheStats)
			optionRoute.DELETE("/channel_affinity_cache", controller.ClearChannelAffinityCache)
			optionRoute.POST("/rest_model_ratio", controller.ResetModelRatio)
		}

		performanceRoute := apiRouter.Group("/performance")
		performanceRoute.Use(middleware.RootAuth())
		{
			performanceRoute.GET("/stats", controller.GetPerformanceStats)
			performanceRoute.DELETE("/disk_cache", controller.ClearDiskCache)
			performanceRoute.POST("/reset_stats", controller.ResetPerformanceStats)
			performanceRoute.POST("/gc", controller.ForceGC)
			performanceRoute.GET("/logs", controller.GetLogFiles)
			performanceRoute.DELETE("/logs", controller.CleanupLogFiles)
		}
		ratioSyncRoute := apiRouter.Group("/ratio_sync")
		ratioSyncRoute.Use(middleware.RootAuth())
		{
			ratioSyncRoute.GET("/channels", controller.GetSyncableChannels)
			ratioSyncRoute.POST("/fetch", controller.FetchUpstreamRatios)
		}
		registerChannelRoutes(apiRouter)
		registerAuthzRoutes(apiRouter)
		tokenRoute := apiRouter.Group("/token")
		tokenRoute.Use(middleware.UserAuth())
		tokenRoute.Use(middleware.TokenOperationAudit())
		{
			tokenRoute.GET("/", controller.GetAllTokens)
			tokenRoute.GET("/search", middleware.SearchRateLimit(), controller.SearchTokens)
			tokenRoute.GET("/auto-groups", controller.GetTokenAutoGroups)
			tokenRoute.GET("/:id", controller.GetToken)
			tokenRoute.POST("/:id/key", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKey)
			tokenRoute.POST("/", controller.AddToken)
			tokenRoute.PUT("/", controller.UpdateToken)
			tokenRoute.DELETE("/:id", controller.DeleteToken)
			tokenRoute.POST("/batch", controller.DeleteTokenBatch)
			tokenRoute.POST("/:id/reset-key", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.ResetTokenKey)
			tokenRoute.POST("/batch/keys", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKeysBatch)
		}

		// 用户管理（管理员）：用户 CRUD + Excel 导入（创建用户自动建默认密钥）
		adminUserRoute := apiRouter.Group("/user/admin")
		adminUserRoute.Use(middleware.AdminAuth())
		{
			adminUserRoute.GET("/list", controller.AdminListUsers)
			adminUserRoute.GET("/list-ids", controller.AdminListUserIds)
			adminUserRoute.POST("", controller.AdminCreateUser)
			adminUserRoute.POST("/import", controller.AdminImportUsers)
			adminUserRoute.POST("/ldap-sync", controller.SyncLDAPUsers)
			adminUserRoute.GET("/ldap-sync-config", controller.GetLDAPSyncConfig)
			adminUserRoute.POST("/ldap-sync-config", controller.UpdateLDAPSyncConfig)
			adminUserRoute.PUT("", controller.AdminUpdateUser)
			adminUserRoute.DELETE("/:id", controller.AdminDeleteUser)
			adminUserRoute.POST("/:id/password", controller.AdminResetUserPassword)
			adminUserRoute.POST("/:id/reset-key", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.AdminResetUserKey)
			adminUserRoute.GET("/:id/tokens", controller.AdminListUserTokens)
			adminUserRoute.POST("/:id/tokens", controller.AdminCreateUserToken)
			adminUserRoute.PUT("/token", controller.AdminUpdateUserToken)
			adminUserRoute.DELETE("/token/:id", controller.AdminDeleteUserToken)
			adminUserRoute.PUT("/login-access", controller.AdminSetUserLoginAccess)
			adminUserRoute.POST("/bulk-groups", controller.AdminBulkSetUserGroups)
			adminUserRoute.POST("/bulk-login-access", controller.AdminBulkSetUserLoginAccess)
			adminUserRoute.POST("/bulk-department", controller.AdminBulkSetUserDepartment)
			adminUserRoute.POST("/migrate-keys", controller.AdminMigrateKeys)
		}

		// 用户级 token 叠加包：用户申请 / 管理员审批
		notificationRoute := apiRouter.Group("/notification", middleware.UserAuth())
		{
			notificationRoute.GET("/list", controller.ListNotifications)
			notificationRoute.POST("/read", controller.MarkNotificationRead)
		}
		announcementRoute := apiRouter.Group("/announcement")
		{
			announcementRoute.GET("/list", middleware.UserAuth(), controller.ListAnnouncements)
			announcementRoute.POST("/save", middleware.AdminAuth(), controller.SaveAnnouncement)
			announcementRoute.POST("/delete", middleware.AdminAuth(), controller.DeleteAnnouncement)
		}

		packRoute := apiRouter.Group("/pack-request", middleware.UserAuth())
		{
			packRoute.POST("/create", controller.CreateUserPackRequest)
			packRoute.GET("/my", controller.ListMyPackRequests)
			packRoute.GET("/approver", controller.GetMyPackApprover)
			packRoute.GET("/list", middleware.AdminAuth(), controller.AdminListPackRequests)
			packRoute.POST("/:id/approve", middleware.AdminAuth(), controller.AdminApprovePackRequest)
			packRoute.POST("/:id/reject", middleware.AdminAuth(), controller.AdminRejectPackRequest)
			packRoute.DELETE("/:id", middleware.AdminAuth(), controller.AdminDeletePackRequest)
		}

		usageRoute := apiRouter.Group("/usage")
		usageRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			tokenUsageRoute := usageRoute.Group("/token")
			tokenUsageRoute.Use(middleware.TokenAuthReadOnly())
			{
				tokenUsageRoute.GET("/", controller.GetTokenUsage)
			}
		}

		handlePermissionRoute(apiRouter.Group("", middleware.DisableCache(), middleware.AdminAuth()), http.MethodGet, "/audit", authz.AuditRead, controller.GetAuditLogs)
		apiRouter.GET("/audit/self", middleware.DisableCache(), middleware.UserAuth(), controller.GetAuditLogs)
		logRoute := apiRouter.Group("/log")
		logRoute.GET("/", middleware.AdminAuth(), controller.GetAllLogs)
		logRoute.GET("/stat", middleware.AdminAuth(), controller.GetLogsStat)
		logRoute.GET("/self/stat", middleware.UserAuth(), controller.GetLogsSelfStat)
		logRoute.GET("/channel_affinity_usage_cache", middleware.AdminAuth(), controller.GetChannelAffinityUsageCacheStats)
		logRoute.GET("/detail/storage", middleware.AdminAuth(), controller.GetRequestDetailStorage)
		// 模型测试：在网关里试一个上游的生图 / 生视频接口（管理员）
		modelTestRoute := apiRouter.Group("/model-test")
		modelTestRoute.POST("/image", middleware.AdminAuth(), controller.ModelTestImage)
		modelTestRoute.POST("/video/submit", middleware.AdminAuth(), controller.ModelTestVideoSubmit)
		modelTestRoute.GET("/video/status", middleware.AdminAuth(), controller.ModelTestVideoStatus)
		apiRouter.GET("/model-test/video/content", middleware.UserAuth(), controller.ModelTestVideoContent)
		apiRouter.HEAD("/model-test/video/content", middleware.UserAuth(), controller.ModelTestVideoContent)
		videoTaskRoute := apiRouter.Group("/model-test/video/tasks")
		videoTaskRoute.Use(middleware.UserAuth())
		videoTaskRoute.GET("/", controller.PlaygroundVideoTasks)
		videoTaskRoute.DELETE("/:id", controller.PlaygroundVideoTaskDelete)
		imageTaskRoute := apiRouter.Group("/model-test/image/tasks")
		imageTaskRoute.Use(middleware.UserAuth())
		imageTaskRoute.GET("/", controller.ListImageTestTasks)
		imageTaskRoute.DELETE("/:id", controller.DeleteImageTestTask)
		imageTaskRoute.GET("/:id/files/:index", controller.ServeImageTestFile)
		logRoute.DELETE("/detail/storage", middleware.AdminAuth(), controller.PurgeRequestDetailStorage)
		logRoute.POST("/detail/retention", middleware.AdminAuth(), controller.ApplyRequestDetailRetention)
		logRoute.GET("/search", middleware.AdminAuth(), controller.SearchAllLogs)
		logRoute.GET("/self", middleware.UserAuth(), controller.GetUserLogs)
		logRoute.GET("/export", middleware.AdminAuth(), controller.ExportAllLogs)
		logRoute.GET("/self/export", middleware.UserAuth(), controller.ExportUserLogs)
		logRoute.GET("/self/search", middleware.UserAuth(), middleware.SearchRateLimit(), controller.SearchUserLogs)

		// 请求内容查看：管理员看全部，key 持有者看自己 key 的请求。
		requestRoute := logRoute.Group("/request")
		requestRoute.GET("/", middleware.UserAuth(), controller.GetLogRequests)
		requestRoute.GET("/:id", middleware.UserAuth(), controller.GetLogRequestDetail)

		// 按 key 维度的监控：概览看板、逐 key 聚合与 SSE 实时流。
		keyMetricRoute := apiRouter.Group("/key-metrics", middleware.UserAuth())
		keyMetricRoute.GET("/overview", middleware.AdminAuth(), controller.GetKeyMetricsOverview)
		keyMetricRoute.GET("/stream", middleware.DisableCache(), controller.StreamKeyMetrics)
		keyMetricRoute.GET("/", controller.GetKeyMetrics)
		usageOverviewRoute := apiRouter.Group("/usage-overview", middleware.UserAuth())
		usageOverviewRoute.GET("/", middleware.AdminAuth(), controller.GetUsageOverview)

		dataRoute := apiRouter.Group("/data")
		dataRoute.GET("/perf-metrics/summary", middleware.DisableCache(), middleware.AdminAuth(), controller.GetDashboardPerfMetricsSummary)
		dataRoute.GET("/latency-trend", middleware.AdminAuth(), controller.GetLatencyTrend)
		dataRoute.GET("/token-composition", middleware.AdminAuth(), controller.GetTokenComposition)
		dataRoute.GET("/", middleware.AdminAuth(), controller.GetAllQuotaDates)
		dataRoute.GET("/users", middleware.AdminAuth(), controller.GetQuotaDatesByToken)
		// Per-key grouping under its own name, so the console can ask for the
		// key ranking without relying on the legacy /users path.
		dataRoute.GET("/keys", middleware.AdminAuth(), controller.GetQuotaDatesByToken)
		dataRoute.GET("/user-model", middleware.AdminAuth(), controller.GetUserModelUsage)
		dataRoute.GET("/context-distribution", middleware.AdminAuth(), controller.GetContextDistribution)
		dataRoute.POST("/quota-backfill", middleware.AdminAuth(), controller.BackfillQuotaData)
		dataRoute.GET("/self", middleware.UserAuth(), controller.GetUserQuotaDates)
		dataRoute.GET("/flow", middleware.AdminAuth(), controller.GetAllFlowQuotaDates)
		dataRoute.GET("/flow/self", middleware.UserAuth(), controller.GetUserFlowQuotaDates)

		// 套餐（订阅额度）：绑定在密钥上，密钥即用户
		// 价格模式：可复用的一组模型计价配置，可批量分配给模型
		pricingPresetRoute := apiRouter.Group("/model_pricing_preset", middleware.AdminAuth())
		{
			pricingPresetRoute.GET("/list", controller.ListModelPricingPresets)
			pricingPresetRoute.POST("/save", controller.SaveModelPricingPreset)
			pricingPresetRoute.DELETE("/:id", controller.DeleteModelPricingPreset)
			pricingPresetRoute.POST("/assign", controller.AssignModelPricingPreset)
		}

		planRoute := apiRouter.Group("/plan", middleware.UserAuth())
		planRoute.GET("/token-status", controller.GetTokenPlanStatus)
		planRoute.GET("/user-status", middleware.AdminAuth(), controller.GetUserPlanStatus)
		planRoute.GET("/my-status", controller.GetMyPlanStatus)
		planRoute.GET("/plans", middleware.AdminAuth(), controller.ListPlans)
		planRoute.POST("/plans", middleware.AdminAuth(), controller.SavePlan)
		planRoute.DELETE("/plans/:id", middleware.AdminAuth(), controller.DeletePlan)
		planRoute.POST("/assign", middleware.AdminAuth(), controller.AssignPlan)
		planRoute.POST("/assign-billing", middleware.AdminAuth(), controller.AssignTokenBilling)
		planRoute.POST("/revoke", middleware.AdminAuth(), controller.RevokePlanSubscription)
		planRoute.POST("/revoke-bulk", middleware.AdminAuth(), controller.RevokePlanSubscriptions)
		planRoute.POST("/reset", middleware.AdminAuth(), controller.ResetPlanSubscription)
		planRoute.GET("/report", middleware.AdminAuth(), controller.GetPlanUsageReport)

		// 模型路由：对外模型名 → 多后端 + 策略
		modelRoute := apiRouter.Group("/model-route", middleware.AdminAuth())
		modelRoute.GET("/list", controller.ListModelRoutes)
		modelRoute.POST("/save", controller.SaveModelRoute)
		modelRoute.DELETE("/:id", controller.DeleteModelRoute)
		modelRoute.POST("/:id/toggle", controller.ToggleModelRoute)
		modelRoute.GET("/logs", controller.ListModelRouteLogs)
		modelRoute.GET("/aliases", controller.ListModelAliases)
		modelRoute.POST("/aliases/save", controller.SaveModelAlias)
		modelRoute.DELETE("/aliases/:id", controller.DeleteModelAlias)

		// 独立分组管理：分组 → 模型归属
		modelGroup := apiRouter.Group("/model-group", middleware.AdminAuth())
		modelGroup.GET("/list", controller.ListModelGroups)
		modelGroup.POST("/save", controller.SaveModelGroup)
		modelGroup.DELETE("/:id", controller.DeleteModelGroup)
		modelGroup.POST("/sync", controller.SyncModelGroupsFromChannels)

		// 部门架构：平台管理员与部门管理员共用
		departmentRoute := apiRouter.Group("/department", middleware.UserAuth())
		departmentRoute.GET("/tree", controller.DepartmentTree)
		departmentRoute.GET("/budget/me", controller.GetMyDepartmentBudget)
		departmentRoute.GET("/budget", controller.GetDepartmentBudget)
		departmentRoute.POST("/budget/config", controller.SaveDepartmentBudgetConfig)
		departmentRoute.POST("/budget/grant", controller.AddDepartmentBudgetGrant)
		departmentRoute.POST("/budget/transfer", controller.TransferDepartmentBudget)
		departmentRoute.POST("/budget/member-caps", controller.SetDepartmentMemberCaps)
		departmentRoute.POST("/budget/recalculate", controller.RecalculateDepartmentBudget)
		departmentRoute.GET("/user-options", controller.DepartmentUserOptions)
		departmentRoute.POST("/save", controller.DepartmentSave)
		departmentRoute.DELETE("/:id", controller.DepartmentDelete)
		departmentRoute.GET("/:id/users", controller.DepartmentUsers)
		departmentRoute.POST("/user/save", controller.DepartmentUserSave)
		departmentRoute.DELETE("/user/:id", controller.DepartmentUserDelete)
		departmentRoute.GET("/pack-requests", controller.DepartmentPackRequests)
		departmentRoute.POST("/pack-requests/:id/approve", controller.DepartmentPackApprove)
		departmentRoute.POST("/pack-requests/:id/reject", controller.DepartmentPackReject)

		// 模型安全围栏：策略 CRUD、命中日志、试运行（仅管理员）
		guardrailRoute := apiRouter.Group("/guardrail", middleware.AdminAuth())
		guardrailRoute.GET("/policies", controller.ListGuardrailPolicies)
		guardrailRoute.POST("/policies/save", controller.SaveGuardrailPolicy)
		guardrailRoute.DELETE("/policies/:id", controller.DeleteGuardrailPolicy)
		guardrailRoute.GET("/events", controller.ListGuardrailEvents)
		guardrailRoute.GET("/stats", controller.GuardrailStats)
		guardrailRoute.GET("/policies/export", controller.ExportGuardrailPolicies)
		guardrailRoute.POST("/policies/import", controller.ImportGuardrailPolicies)
		guardrailRoute.POST("/dry_run", controller.DryRunGuardrail)

		// 性能压测：渠道直连 + 自动寻优（仅管理员）
		benchmarkRoute := apiRouter.Group("/benchmark", middleware.AdminAuth())
		benchmarkRoute.GET("/", controller.ListBenchmarks)
		benchmarkRoute.GET("/:id", controller.GetBenchmark)
		benchmarkRoute.POST("/", controller.CreateBenchmark)
		benchmarkRoute.POST("/:id/cancel", controller.CancelBenchmark)
		benchmarkRoute.POST("/:id/retry", controller.RetryBenchmark)
		benchmarkRoute.DELETE("/:id", controller.DeleteBenchmark)
		planRoute.GET("/quota-overview", middleware.AdminAuth(), controller.GetPlanQuotaOverview)
		planRoute.GET("/billing-overview", middleware.AdminAuth(), controller.GetBillingOverview)
		planRoute.GET("/subscriptions/detail", middleware.AdminAuth(), controller.GetSubscriptionDetails)
		planRoute.GET("/blocked-logs", middleware.AdminAuth(), controller.GetPlanBlockLogs)

		// System tasks back the log-cleanup control and the task history panel
		// in the system settings and system info pages.
		systemTaskRoute := apiRouter.Group("/system-task", middleware.DisableCache(), middleware.AdminAuth())
		{
			systemTaskRoute.GET("/current", controller.GetCurrentSystemTask)
			systemTaskRoute.GET("/list", controller.ListSystemTasks)
			systemTaskRoute.POST("/log-cleanup", controller.CreateLogCleanupSystemTask)
			systemTaskRoute.DELETE("/history", controller.DeleteSystemTaskHistory)
			systemTaskRoute.GET("/:id", controller.GetSystemTask)
		}

		// Node sync status and instance management back the console's sync
		// indicator and the system instance panel.
		systemInfoRoute := apiRouter.Group("/system-info", middleware.DisableCache(), middleware.AdminAuth())
		systemInfoRoute.GET("/sync", controller.GetNodeSync)
		systemInfoRoute.GET("/instances", controller.ListSystemInstances)
		systemInfoRoute.DELETE("/instances/stale", controller.DeleteStaleSystemInstances)
		systemInfoRoute.DELETE("/instances/:id", controller.DeleteStaleSystemInstance)

		logRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			logRoute.GET("/token", middleware.TokenAuthReadOnly(), controller.GetLogByKey)
		}
		groupRoute := apiRouter.Group("/group")
		groupRoute.Use(middleware.AdminAuth())
		{
			groupRoute.GET("/", controller.GetGroups)
			groupRoute.POST("/create", controller.CreateGroup)
		}

		modelsRoute := apiRouter.Group("/models")
		modelsRoute.Use(middleware.AdminAuth())
		{
			modelsRoute.POST("/delete", controller.BatchDeleteModelMeta)
			modelsRoute.GET("/", controller.GetAllModelsMeta)
			modelsRoute.GET("/search", controller.SearchModelsMeta)
			modelsRoute.GET("/:id", controller.GetModelMeta)
			modelsRoute.POST("/", controller.CreateModelMeta)
			modelsRoute.PUT("/", controller.UpdateModelMeta)
			modelsRoute.DELETE("/:id", controller.DeleteModelMeta)
		}
	}
}
