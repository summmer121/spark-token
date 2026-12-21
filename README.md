<div align="center">

# newapi-lite

**自用轻量 AI 网关** · fork of [QuantumNous/new-api](https://github.com/QuantumNous/new-api) (AGPL-3.0)

`Go + Gin + React` · 单二进制 · SQLite · 单管理员

> **spark-token 定制版** · 生产部署分支 `main` · 当前线上版本 `593c627-lite278`
> 仓库地址：https://github.com/summmer121/spark-token

</div>

把 New API 裁成一个"给自己用"的 key 网关：只保留 **key 接入 / key 接出**、**请求日志与正文查看**、**按 key 的监控**，
注册、支付、订阅、任务平台、模型广场、部署服务等全部删掉。

- **key 即用户** — 建 key 就是建"用户"（内部 1:1 影子映射），没有注册、登录、三方账号、邀请、充值、兑换码。
- **请求内容可回看** — `log_requests` 存摘要，`log_request_bodies` 存请求/响应正文，可按 key 维度查看。
- **按 key 监控** — 概览、用量、日志全部支持按 key 筛选，SSE 实时推送。
- **数据看板可切维度** — 模型调用分析页支持「费用 / Token / 请求数」三种指标，趋势图、消耗分布、占比与排行同步切换。
- **用户 Token 总览** — 以密钥为口径汇总输入、输出、缓存命中、费用与最近活跃，按用户 / 模型 / 渠道下钻。
- **正文详情铺满屏** — 单条请求按角色拆成气泡（system / user / assistant / tool / 回答），各自底色与朝向不同，长 prompt 内部滚动。
- **详情可管** — 设置 → 日志维护里可设保留天数与存储上限（0 为不限），支持关闭采集、立即执行清理、一键清空，并显示当前占用条数与体积。
- **单文件部署** — 前端 `web/dist` 通过 `go:embed` 打进二进制，默认 SQLite（`one-api.db`），拷一个文件就能跑。

## 与上游的差异

| 保留 | 移除 |
| --- | --- |
| OpenAI / Claude / Gemini 等渠道与协议转换 | 注册、登录、OAuth、Passkey、2FA 自助体系 |
| key 接入与 key 接出（额度、限流、模型白名单） | 商店、购买 / 支付 / 充值 / 兑换码 |
| 请求日志 + 请求/响应正文留存 | 邀请返利、订阅、套餐 |
| 按 key 的用量与监控看板 | 任务平台（MJ / 绘图 / 视频 / 插件任务） |
| 渠道、模型、令牌、系统设置（精简为 30 个分区） | 部署服务（vendors / deployments）、排名 |
| `/health` 健康检查、会话持久化、自动备份 | 模型广场与各类公开页面 |

## 快速开始

### Docker

```bash
docker build -t newapi-lite .
docker run -d --name newapi-lite \
  -p 3001:3000 \
  -v "$PWD/data:/data" \
  -e TZ=Asia/Shanghai \
  -e SQLITE_PATH=/data/one-api.db \
  newapi-lite --log-dir /data/logs
```

打开 `http://localhost:3001`，首次进入设置向导创建管理员账号。

### 本地构建

```bash
# 1) 前端（产出 web/dist 供 go:embed 使用）
cd web && bun install --frozen-lockfile && DISABLE_ESLINT_PLUGIN='true' bun run build && cd ..

# 2) 后端（纯 Go，无 CGO）
GOWORK=off CGO_ENABLED=0 go build -o new-api .

# 3) 交叉编译 Linux ARM64（部署机常用）
GOWORK=off CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o new-api-linux-arm64 .
```

Windows 下同理，产物是 `new-api.exe`；`make build-web` 等价于上面的前端步骤。

### 开发

```bash
make dev-api    # docker compose 起 PostgreSQL + api
make dev-web    # vite 开发服务器 :5173
make test       # 各 Go module 测试
```

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `main.go` | 入口：加载配置、初始化 DB、注册路由、拉起 HTTP + 定时任务 |
| `router/` | 路由注册（已按本 fork 的裁剪面精简） |
| `controller/` | HTTP 处理器：key、日志、渠道、模型、监控、系统设置 |
| `relay/` + `relaykit/` | 上游协议适配与转发（OpenAI / Claude / Gemini …） |
| `service/` | 业务逻辑：额度、计费、日志、请求正文捕获 |
| `model/` | 数据模型与存储（SQLite / MySQL / PostgreSQL） |
| `setting/` | 运行期配置项（系统设置页的分区） |
| `middleware/` | 鉴权、限流、日志中间件 |
| `web/` | React + Vite 前端，构建产物 `web/dist` 被打包进二进制 |
| `docs/` | 上游协议/接口文档（`docs/openapi/*.json`） |
| `common/` | 配置加载、环境变量、通用工具 |

## 配置

| 变量 | 说明 |
| --- | --- |
| `PORT` | 监听端口，默认 `3000`（也可 `--port`） |
| `SQLITE_PATH` | SQLite 文件路径，默认 `one-api.db` |
| `SQL_DSN` / `LOG_SQL_DSN` | 改用 MySQL / PostgreSQL 时填写 |
| `SESSION_SECRET` | 会话密钥；未设置时自动生成并落盘到 `session_secret.key` |
| `TZ` | 时区，如 `Asia/Shanghai` |
| `CRITICAL_RATE_LIMIT_ENABLE` | 关键接口限流开关，默认开启 |
| `--log-dir` | 日志目录（启动参数），如 `/data/logs` |

健康检查：`GET /health`。

## 进度

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 | 基线双绿（前端构建 + `go build` + 冒烟），裁剪路由与前端页面 | ✅ |
| M1 | 摘除启动流程中的插件 / OAuth / 订阅 / 任务轮询及对应路由 | ✅ |
| M2 | 级联裁剪 model / service 层对已删功能的依赖，`go build ./...` 通过 | ✅ |
| M3 | key 即用户：计费以 key 额度为准，用户钱包不再阻断请求 | ✅ |
| M4 | 请求内容查看：`log_requests` 摘要 + `log_request_bodies` 正文 + 查询 API | ✅ |
| M5 | 按 key 监控：聚合 API、看板、SSE 实时推送 | ✅ |
| M6 | 正文记录性能：`BoundExtractedText` 改为 O(1) 字节截断，写入走有界队列（1024/2 消费者/50 条每秒） | ✅ |
| M7 | 看板指标维度：费用 / Token / 请求数；新增用户 Token 总览页（密钥即用户） | ✅ |
| M8 | 详情对话框：输入输出并排铺满屏、元数据单行；品牌图标重绘 | ✅ |

M1–M5 之后陆续完成：品牌与会话持久化、健康检查、自动备份、概览页精简、模型广场移除、
使用日志改为以密钥标识用户、系统设置从 39 个分区精简到 30 个。全仓库 Go 测试包与端到端验证通过。

## 变更记录

### 2026-12-17
- **复制连接信息升级**：点击后弹窗填写/选择模型 ID，并可选择 Chat Completions、Responses、Messages 三种协议，生成对应请求体与鉴权头的 curl 命令，支持一键复制直接终端执行。
- **套餐用量报表订阅明细统一**：报表顶部改为订阅明细表，与套餐页「订阅明细」共用 `/api/plan/subscriptions/detail` 和同一查询缓存，补充状态/开始时间/到期时间，表格和图表使用同一份过滤后数据。
- **修复密钥页重复报错**：密钥列表不再每个密钥单独轮询套餐状态，改为整页批量拉取（每 15 秒一次、后台轮询不弹错误提示），消除并发触发的接口限流与登录错误提示。
- **编辑密钥支持计费调整**：编辑一次性 Token 包密钥可修改包总额（保持已用量，相当于扩容/缩容）与缓存比例；编辑钱包余额密钥可充值或扣减余额（正数充值、负数调整）；套餐模式保留提示。
- **新增两种计费模式**：每个密钥同一时间只启用一种模式，可在密钥创建/「设置计费模式」中切换：
  - 一次性 Token 包：固定 token 额度，用完为止；输入/输出 100% 计入，缓存读取按配置比例折算（默认 1，可设 0.05=5%）。
  - 钱包余额：按 key 独立余额，管理员设置/调整余额；请求按模型输入/输出/缓存价格计算额度扣减，余额不足返回 402。
  - 保留原套餐窗口模式；切换模式自动停用旧套餐订阅。新增钱包调整流水表。
- **看板交互优化**：延迟/TTFT 趋势图纵轴改为秒显示；图表悬浮框不再截断模型名称，数值完整显示并自动避让容器边缘。
- **看板图表自适应高度**：用户消耗分布等组合图按容器实际高度拉伸，不再在等高卡片内留下底部空白；增大右侧/顶部留白避免 Y 轴刻度与柱顶数值被裁切。
- **无用代码清理**：删除 22 个无引用前端文件（部署管理旧界面、旧分母模板等）及后端无引用的 `SumUsedToken`、`TryReserveTokenQuota`。
- **日志筛选修复**：使用日志列表的调用类型与流式列头筛选时后端未过滤问题，补齐 `LogFilter` 的 `call_kind`/`is_stream` 条件并让列表/导出读取这两个查询参数。
- **第二轮排查修复**：删除令牌创建中的不可达代码、合并重复导入、修正生图历史查看函数命名、优化上下文分布图 memo 依赖。
- **全量检查清理**：移除渠道操作中的调试 `console.log`，清理多余的用户额度 no-op 函数与批量更新类型。
- **无钱包残留清理**：移除 `Token`/`User` 的 `remain_quota`/`used_quota`/`request_count` 等兼容字段、`/api/usage/token/` 的 `total_*` 兼容字段、令牌审计中的剩余额度/无限额度字段、token/user Redis 缓存中的额度字段与钱包配额缓存 helper；同步清理旧钱包/用户口径的 Go 与前端单测。

- **彻底移除用户/钱包概念**：日志、请求记录、图片/视频任务、配额数据不再写入或依赖 `user_id`/`username`；生产库删除历史列及引用索引（含 `logs.user_id/username`、`quota_data.user_id/username`、`users.quota/used_quota/request_count`、`tokens.remain_quota/used_quota/allow_user_quota_query` 等），迁移前备份并校验数据库完整性。
- **删除死代码与界面**：移除后端用户管理/钱包/签到/充值相关死接口与 model 函数，移除前端用户、订阅、钱包、概览、签到日历等无效页面与组件；`AllowUserQuotaQuery` 从接口、缓存、结构体与前端彻底移除。
- **无钱包保护补齐**：`PreWssConsumeQuota` 免费计费判断补齐；用户额度写入、钱包预留/扣费/回滚、令牌额度写入全部在免费计费模式下跳过；`TokenAuth`/`TokenAuthReadOnly` 去除管理员 owner 耦合。
- **日志查询完善**：`limitLogTimeRange` 全链路生效，`GetLogsStat` 补充时间范围限制；日志模型名改为包含式模糊匹配；新增 `call_kind`/`is_stream` 过滤并联动顶部统计。
- **看板上下文分布**：扇形图按调用次数升序排列，右侧图例保持原分档顺序，悬停联动按档位保持对应；模型列表新增「渠道」列（真实渠道名，多渠道路由标签展示），模型名去重；列顺序调整为 渠道 → 模型 → 定价 → 分组 → 标签 → 同步策略 → 操作 → 状态，原「渠道与分组」改为「分组」，展示该模型可用于哪些分组。
- **表格检索统一升级**：全站表格检索改为列头交互（默认仅显文字，悬停出现搜索图标，点击原地展开输入框/下拉，已启用时高亮并带圆点），支持模糊匹配；覆盖使用日志、审计日志、渠道、密钥、模型、厂商、部署、套餐订阅/报表、请求详情、模型价格、上游价格同步、渠道选择器、元数据同步向导等；保留列排序菜单入口。
- **任务插件兼容**：补充 `GET /api/task_plugin_options` 空列表兼容接口，前端请求失败时静默返回空列表，消除无插件子系统时的 `Invalid URL` 报错。
- **仓库地址迁移**：旧仓库网页持续被 GitHub 返回 404（API/推送正常），迁移至新仓库 `https://github.com/summmer121/spark-token`；迁移时用当前代码重新初始化干净历史，旧完整历史保留在本地 `archive/main-full-history` 分支。
- **代码审计修复**：修复自助流量查询仍按已删除的 `quota_data.user_id` 过滤导致 `/api/data/flow` 报错的问题，改为按用户所属 key 过滤；删除钱包模式遗留的死预留/落库函数。

### 2026-12-16

- **模型路由稳定性与生命周期**：路由目标的上游模型名沿渠道 `model_mapping` 解析；`abilities` 增加 `route_id`/`alias_id` 归属标记，路由停用/删除/改名/别名变更只清理路由自建行；保存前校验后端渠道启用、上游模型非空、主备唯一主；路由请求的额外重试次数改为按启用后端数量放宽，不再被全局 `RetryTimes` 截断；修正 `deepseek-v4.1-flash` 主用上游 404。
- **统计口径统一到密钥**：`GetConsumeByUserModel` 改用 `billing_model`；`quota_data` 增加 `model_route_id` 维度；日志统计排除平台测试与已删除密钥；日志列表/统计按当前密钥名及历史快照名匹配；套餐模型匹配先解析模型别名。
- **套餐与无钱包路径**：套餐到期同步失效令牌缓存；`/api/usage/token/` 与 `/v1/dashboard/billing/*` 按套餐窗口返回用量；创建/更新密钥强制 `unlimited_quota=1, remain_quota=0`；`ValidateUserToken` 移除额度拦截。

- **密钥与套餐到期**：令牌到期列显示完整年月日时分秒，过期返回 `token_expired` 提示；分配套餐时同步写入密钥到期时间并回填历史订阅。
- **触发日志与看板**：模型路由「别名」tab 改为「触发日志」，按单次请求 `request_id` 拆行、折叠显示毫秒时间与摘要、点击展开详细步骤并带描边/发光悬浮效果；主备新增失败阈值/冷却时长与半开重试；看板删除概览页默认进入模型调用分析，新增模型消耗占比环形图、缓存命中率、延迟吞吐趋势，用户消耗分布替换 Token 构成，上下文扇形图恢复原样式并加 TOP3/悬停外凸联动。
- **使用日志与 Playground**：日志合并令牌名/用户名筛选为用户名（密钥）模糊搜索；模型路由 ID 支持按单个勾选框筛选全部路由日志；playground 消息存储保留 usage 与 firstTokenMs，刷新后指标不丢失。

### 2026-12-15

- **模型路由主备与响应改写**：主备模式强制唯一主用、前端自动降级其余为备用并前后端校验；按路由后端（target）记录降级与重试跳过；支持多个备用拖拽排序、失败阈值/冷却时长设置；响应体中的 `model` 统一改写为客户端请求的模型名（含路由名/别名、嵌套与流式响应）。
- **路由与渠道联动**：路由卡片展示主用/备用角色及渠道/模型信息；上游模型下拉同时显示自定义模型 ID 与真实模型名；渠道模型区改为「从上游获取 + 手动添加模型」并以已添加模型表（左别名/右原 ID）维护；模型路由 ID 贯穿日志、请求详情、统计筛选、ClickHouse 列与套餐拒绝记录。
- **日志与套餐修复**：模型列内联展示响应模型；模型路由 ID 筛选最终统一为单个勾选框（勾选=全部路由日志）；订阅明细/额度总览/报表过滤已删除密钥，删除套餐时清理已删密钥的孤儿订阅；顶栏改为显示当前构建版本并移除上游更新公告与检查。

### 2026-12-14

- **模型路由**：模型页新增「模型路由」tab，支持对外模型名对多后端、负载均衡/主备策略与默认会话保持（按 key 稳定映射）；支持路由别名；路由卡片展示渠道/模型（自定义ID与真实ID）；字段说明与策略解释补齐，弹窗加宽。
- **渠道配置**：渠道抽屉简化为「基础/高级」两页，顶部只保留异常自动禁用开关；路由与映射增加白话提示；模型映射默认展示一行空白行并改中文示例。
- **系统设置与密钥**：删除「令牌限额」「额度设置」页面、演示站/自用模式开关及注册/邮箱验证等失效开关；下线「密钥监控」页并重定向到 API 密钥；令牌列表支持批量分配套餐；订阅明细默认生效中并同时提供重置/撤销；API 地址编辑入口并入密钥页。
- **兼容与体验**：补齐 Ollama 兼容探测端点 `/api/version`、`/api/tags`、`/api/show`；playground 三协议统一采集 usage/缓存命中，Token 数改为 K/M/B 自适应；报表新增「最近拒绝记录」与超限次数指标；复制连接信息改为 curl 示例。

### 2026-12-13

- **套餐（订阅额度）P0 上线**：只绑密钥，支持 5h/1d/7d/30d 四窗口周期与严格超限；管理端分配、套餐模板 CRUD、订阅明细、额度总览、用量报表与 CSV 导出；创建密钥强制绑定套餐；有效期支持天/月/年/不限时。
- **套餐规则完善**：周期按订阅时刻起算（每人独立窗口），区间随接口返回并在订阅明细内联展示；缓存 token 折算不再重复累加；首周期宽限最终取消，严格按周期执行；超限提示带密钥名、已用/上限、超出量与重置时间；超限拒绝计数与最近拒绝记录；订阅明细操作提供「重置」与「撤销」；默认筛选「生效中」。
- **无钱包模式**：请求只记日志价格、不再扣减用户/令牌额度，额度只由套餐控制；界面隐藏余额/额度/钱包入口；创建/编辑密钥移除额度设置；套餐列固定展示 5h 窗口并自动刷新；报表页新增四张图表（窗口占用率热力图、按密钥堆叠趋势、Top 消耗排行、用量/请求双轴）。
- **看板与清理**：看板聚合改为按整点重算并补历史与重启回填；上下文区间末段拆分；Token 数据只统计自己的有效 key；清理套餐 3 个未使用接口及 86 个无引用前端模块与测试。

### 2026-12-12

- **看板筛选与布局改版**：时间粒度移到顶部工具条，支持日/周/月/自定义时间范围并常显实际筛选区间；删除偏好设置弹窗；时间范围按自然边界计算。
- **看板图表迭代**：新增「上下文区间分布」竖柱图，删除旧调用趋势图与分流页；柱顶显示该列 Token 合计（K/M/B 自适应）；悬停浮层去掉「总计」只保留 Token 与调用次数；用户分布显示全部真实 key（按令牌当前名称），空数据仍绘制坐标轴，图表铺满卡片宽度。
- **Token 数据与设置**：用户 Token 总览并入数据看板作为第三个 sheet「Token 数据」；「API 地址」编辑移到 API 密钥页弹层；精简系统设置模块。
- **Playground 与连接信息**：生图结果新增删除按钮并支持点空白关闭预览；复制连接信息改为可直接执行的 curl 示例，带 Base URL、可用模型与自动选择端口。

### 2026-12-11

- 详情不再"空输出"：流式 agent 请求常以 `finish_reason=tool_calls` 结束、`content` 为空（实测 205 条空输出里 92% 是这种情况）。提取器现在同时收集 `delta.reasoning` 与 `delta.tool_calls`，按 `[thinking] / [tool] / [answer]` 分节落库，前端渲染为「思考（琥珀）/ 工具调用（紫）/ 回答（绿）」气泡。

- 详情正文上限提到 **12 MB 输入 / 4 MB 输出**，提取门限 16 MB，支持 1M 上下文的请求完整留存。
- 详情弹窗按角色分气泡：system 左/灰、user 右/蓝、assistant 左/紫、tool 左/琥珀、回答 左/绿；正文首屏渲染 8000 字，可展开到 12 万字。
- 新增保留策略：`log_setting.detail_retention_days`（默认 30 天）与 `log_setting.detail_max_storage_mb`（默认 2048 MB），每小时执行一次，按最旧优先清理；超过上限同样从最旧开始删。
- 新增管理接口：`GET /api/log/detail/storage`（条数/字节/时间跨度）、`DELETE /api/log/detail/storage`（清空正文）、`POST /api/log/detail/retention`（立即执行策略）。

### 2026-12-10

- **正文记录不再吃 CPU**：`service/log_request_text.go` 原先按 rune 逐个重编码拼接，长 prompt 上呈超线性（66 KB ≈ 276 s/条，可把 CPU 打满并触发 `common/system_monitor.go` 的 503 性能熔断）。改为按字节截断并回退到 UTF-8 边界，O(1) 完成；实测 66 KB 0.3 s、2.9 MB 0.08 s CPU。
- **详情写入异步化**：新增 `service/log_request_async.go`，有界队列 + 每秒预算 + 采样门；超过 64 KB 的请求只记摘要，正文截断点由 256 KB 降到 32 KB（可配置）。
- **数据看板增加 token 维度**：`processChartData` 增加 `metric` 参数（`quota` / `tokens` / `requests`），默认 `quota` 与原行为逐字节一致；前端在三张图表上方提供指标切换。
- **新增「用户 Token 总览」**：`GET /api/usage-overview/`（管理员），按密钥 / 模型 / 渠道聚合，含每日序列、缓存命中率与费用；密钥即用户，不再有 admin 租户维度。
- **使用日志详情改为对话框**：原来从右侧滑出的 Sheet 换成 96vw × 90dvh 的居中对话框，输入与输出左右并排、各自滚动、可一键复制，元数据压成一行 chip。
- **品牌图标**：极光渐变圆角方块 + 玻璃六边形 + 霓虹闪电（`web/public/logo.png`、`favicon.svg`、`favicon.ico`）。

## 与上游同步

```bash
git remote add upstream https://github.com/QuantumNous/new-api.git
git fetch upstream
git merge upstream/main   # 注意：本 fork 大面积删除过路由与页面，冲突会比较多
```

> 本仓库的提交历史从 `chore: import new-api baseline as repository root` 起算：
> 该根提交的树等于 fork 点上游的快照，上游更早的提交未包含在此仓库中。

## License

[AGPL-3.0](./LICENSE)。上游版权归 QuantumNous 与各贡献者所有，本仓库的改造同样以 AGPL-3.0 发布。
