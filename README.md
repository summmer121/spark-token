<div align="center">

# newapi-lite

**自用轻量 AI 网关** · fork of [QuantumNous/new-api](https://github.com/QuantumNous/new-api) (AGPL-3.0)

`Go + Gin + React` · 单二进制 · SQLite · 单管理员

> **spark-token 定制版** · 生产部署分支 `main` · 当前线上版本 `593c627-lite264`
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

### 2026-12-10

- **正文记录不再吃 CPU**：`service/log_request_text.go` 原先按 rune 逐个重编码拼接，长 prompt 上呈超线性（66 KB ≈ 276 s/条，可把 CPU 打满并触发 `common/system_monitor.go` 的 503 性能熔断）。改为按字节截断并回退到 UTF-8 边界，O(1) 完成；实测 66 KB 0.3 s、2.9 MB 0.08 s CPU。
- **详情写入异步化**：新增 `service/log_request_async.go`，有界队列 + 每秒预算 + 采样门；超过 64 KB 的请求只记摘要，正文截断点由 256 KB 降到 32 KB（可配置）。
- **数据看板增加 token 维度**：`processChartData` 增加 `metric` 参数（`quota` / `tokens` / `requests`），默认 `quota` 与原行为逐字节一致；前端在三张图表上方提供指标切换。
- **新增「用户 Token 总览」**：`GET /api/usage-overview/`（管理员），按密钥 / 模型 / 渠道聚合，含每日序列、缓存命中率与费用；密钥即用户，不再有 admin 租户维度。
- **使用日志详情改为对话框**：原来从右侧滑出的 Sheet 换成 96vw × 90dvh 的居中对话框，输入与输出左右并排、各自滚动、可一键复制，元数据压成一行 chip。
- **品牌图标**：极光渐变圆角方块 + 玻璃六边形 + 霓虹闪电（`web/public/logo.png`、`favicon.svg`、`favicon.ico`）。

### 2026-12-11

- 详情不再"空输出"：流式 agent 请求常以 `finish_reason=tool_calls` 结束、`content` 为空（实测 205 条空输出里 92% 是这种情况）。提取器现在同时收集 `delta.reasoning` 与 `delta.tool_calls`，按 `[thinking] / [tool] / [answer]` 分节落库，前端渲染为「思考（琥珀）/ 工具调用（紫）/ 回答（绿）」气泡。

- 详情正文上限提到 **12 MB 输入 / 4 MB 输出**，提取门限 16 MB，支持 1M 上下文的请求完整留存。
- 详情弹窗按角色分气泡：system 左/灰、user 右/蓝、assistant 左/紫、tool 左/琥珀、回答 左/绿；正文首屏渲染 8000 字，可展开到 12 万字。
- 新增保留策略：`log_setting.detail_retention_days`（默认 30 天）与 `log_setting.detail_max_storage_mb`（默认 2048 MB），每小时执行一次，按最旧优先清理；超过上限同样从最旧开始删。
- 新增管理接口：`GET /api/log/detail/storage`（条数/字节/时间跨度）、`DELETE /api/log/detail/storage`（清空正文）、`POST /api/log/detail/retention`（立即执行策略）。

### 2026-12-16

- **模型路由稳定性与生命周期**：路由目标的上游模型名沿渠道 `model_mapping` 解析；`abilities` 增加 `route_id`/`alias_id` 归属标记，路由停用/删除/改名/别名变更只清理路由自建行；保存前校验后端渠道启用、上游模型非空、主备唯一主；路由请求的额外重试次数改为按启用后端数量放宽，不再被全局 `RetryTimes` 截断；修正 `deepseek-v4.1-flash` 主用上游 404。
- **统计口径统一到密钥**：`GetConsumeByUserModel` 改用 `billing_model`；`quota_data` 增加 `model_route_id` 维度；日志统计排除平台测试与已删除密钥；日志列表/统计按当前密钥名及历史快照名匹配；套餐模型匹配先解析模型别名。
- **套餐与无钱包路径**：套餐到期同步失效令牌缓存；`/api/usage/token/` 与 `/v1/dashboard/billing/*` 按套餐窗口返回用量；创建/更新密钥强制 `unlimited_quota=1, remain_quota=0`；`ValidateUserToken` 移除额度拦截。

### 2026-12-17

- **彻底移除用户/钱包概念**：日志、请求记录、图片/视频任务、配额数据不再写入或依赖 `user_id`/`username`；生产库删除历史列及引用索引（含 `logs.user_id/username`、`quota_data.user_id/username`、`users.quota/used_quota/request_count`、`tokens.remain_quota/used_quota/allow_user_quota_query` 等），迁移前备份并校验数据库完整性。
- **删除死代码与界面**：移除后端用户管理/钱包/签到/充值相关死接口与 model 函数，移除前端用户、订阅、钱包、概览、签到日历等无效页面与组件；`AllowUserQuotaQuery` 从接口、缓存、结构体与前端彻底移除。
- **无钱包保护补齐**：`PreWssConsumeQuota` 免费计费判断补齐；用户额度写入、钱包预留/扣费/回滚、令牌额度写入全部在免费计费模式下跳过；`TokenAuth`/`TokenAuthReadOnly` 去除管理员 owner 耦合。
- **日志查询完善**：`limitLogTimeRange` 全链路生效，`GetLogsStat` 补充时间范围限制；日志模型名改为包含式模糊匹配；新增 `call_kind`/`is_stream` 过滤并联动顶部统计。
- **看板上下文分布**：扇形图按调用次数升序排列，右侧图例保持原分档顺序，悬停联动按档位保持对应；模型列表新增「渠道」列（真实渠道名，多渠道路由标签展示），模型名去重；列顺序调整为 渠道 → 模型 → 定价 → 分组 → 标签 → 同步策略 → 操作 → 状态，原「渠道与分组」改为「分组」，展示该模型可用于哪些分组。
- **表格检索统一升级**：全站表格检索改为列头交互（默认仅显文字，悬停出现搜索图标，点击原地展开输入框/下拉，已启用时高亮并带圆点），支持模糊匹配；覆盖使用日志、审计日志、渠道、密钥、模型、厂商、部署、套餐订阅/报表、请求详情、模型价格、上游价格同步、渠道选择器、元数据同步向导等；保留列排序菜单入口。
- **任务插件兼容**：补充 `GET /api/task_plugin_options` 空列表兼容接口，前端请求失败时静默返回空列表，消除无插件子系统时的 `Invalid URL` 报错。
- **仓库地址迁移**：旧仓库网页持续被 GitHub 返回 404（API/推送正常），迁移至新仓库 `https://github.com/summmer121/spark-token`；迁移时用当前代码重新初始化干净历史，旧完整历史保留在本地 `archive/main-full-history` 分支。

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
