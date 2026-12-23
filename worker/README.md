# 云端同步后端（Cloudflare Worker + D1）

## v1.26.0 迁移

已有数据库先备份，再在 worker 目录执行 `npx wrangler d1 execute workload-cloud --remote --file=./migrate_v126.sql`。随后部署 Worker，确认后发布前端。新库执行完整 schema.sql 即可。修正稿沿用原有审核，正式版仅在通过后更新。

`worker/` 是「606队施工日报」的**可选**云端同步后端：一个 Cloudflare Worker + 一个 D1 数据库（SQLite）。只保存**日报记录**和**团队配置**，不保存 3D 模型文件。部署后前端仍是 GitHub Pages 上的静态页面，通过 JSON API 访问 Worker。

> 不部署云端也能正常使用应用：未配置云端同步时，手机端仍然纯本地离线保存，不会上传数据。

## 当前已部署实例

- Worker 地址：`https://workload-cloud.workload606.workers.dev`（不要带 `/api`）
- 健康检查：`https://workload-cloud.workload606.workers.dev/api/health` → `{"ok":true,"service":"workload-cloud",...}`
- D1 数据库：`workload-cloud`（binding 名 `DB`，表 `teams`、`submissions` 已建好）
- 允许的网页来源：`https://2906492540-afk.github.io`
- 团队码 `606` 已创建并已下发过云端配置；**v1.20.0 正式版/3D审核已上线**（2026-12-20）；**v1.21.0 多队建队密钥/项目配置已上线**（2026-12-21）；**v1.22.0 项目部管理端/项目模板与队级配置分离已上线**（2026-12-21）。
- v1.22.0：新增组织管理端接口 `/api/org/login|logout|password|overview|projects*|teams*|review|records` 与表 `org_projects`、`org_sessions`、`published_records`，`teams` 增加 `project_code / team_config_json / team_config_updated_at`，`submissions` 增加 `allow_org_edit`。升级步骤：① 执行数据库迁移 `cd worker && npx wrangler d1 execute workload-cloud --remote --file=./migrate_v122.sql`（旧库安全重跑，ALTER 报重复列可忽略）；② 设置组织管理员 Secrets：`npx wrangler secret put ORG_ADMIN_USER`、`npx wrangler secret put ORG_ADMIN_PASS`（至少 6 位；未配置时 `/api/org/login` 默认 `project` / `project123` 仅用于本地调试，正式务必设置）；③ `npx wrangler deploy`。管理端打开 `https://2906492540-afk.github.io/workload-daily/admin.html`，用组织账号登录后先在「施工队」里把已有 606 队挂到 PR-12 项目下。本项目 Worker 版本：`v1.22.0`。
- v1.21.0：`POST /api/admin/init` 支持建队密钥——在 Worker → Settings → Variables and Secrets 增加 Secret `TEAM_INIT_KEY`（可选，未设置时保持旧行为任何人都能建队），前端建队时请求头 `X-Team-Init-Key`（encodeURIComponent 后发送）必须匹配；CORS 允许该头。部署命令：`cd worker && npx wrangler deploy`（不需要 D1 迁移）。
- v1.20.0 表结构迁移（已有库执行）：直接运行 `npx wrangler d1 execute workload-cloud --remote --file=./migrate_v120.sql`（加 3 列 + 建 formal_records + 把旧 approved 提交回填为正式版 V1；完整新库表见 worker/schema.sql），迁移后执行 `wrangler deploy`。
- v1.20.0 接口：`GET /api/formal` 返回正式版；`POST /api/review` 支持 `allowConflicts`、`version`（旧版本 409 STALE_REVIEW；冲突未确认 409 REVIEW_CONFLICTS；数据过期 409 STALE_DATA）；`GET /api/records?status=pending|approved|rejected` 筛选审核队列；`POST /api/status` 返回 version/baseVersion/formalVersion。
- v1.19.0 表结构迁移（已有库执行）：`ALTER TABLE submissions ADD COLUMN status TEXT NOT NULL DEFAULT 'pending';`、`ALTER TABLE submissions ADD COLUMN reviewed_at TEXT NOT NULL DEFAULT '';`、`ALTER TABLE submissions ADD COLUMN review_note TEXT NOT NULL DEFAULT '';`（新库直接执行 `worker/schema.sql` 即可）。
- 重新部署：`cd worker && npx wrangler deploy`。

## 需要准备

- 一个 Cloudflare 账号（Workers + D1 免费额度即可；2026 年额度约：Workers 10 万请求/天，D1 500 万读行/天、10 万写行/天、5 GB 存储）。
- Worker 部署后会有地址：`https://<worker名>.<你的子域>.workers.dev`。
- **先在手机/电脑上能打开这个 workers.dev 地址**（`/api/health` 返回 `{"ok":true,...}`）；部分网络可能访问不了 `workers.dev`，那可改用自己的域名路由，或把同样的 API 部署到其他可访问的主机上。

## 方式一：网页控制台部署（不用写代码）

1. 登录 Cloudflare → **Workers & Pages → Create → Worker**，新建一个 Worker（例如命名 `workload-cloud`），进入代码编辑，把 `worker/worker.js` 的内容整段粘贴进去，点 Deploy。
2. 左侧 **Storage & Databases → D1 → Create database**，数据库名例如 `workload-cloud`。
3. 打开该数据库的 Console/Query，把 `worker/schema.sql` 的内容整段粘贴执行（建 `teams`、`submissions` 两张表）。
4. 回到 Worker → **Settings → Bindings → Add binding → D1 database**：变量名必须填 `DB`，选择刚建的数据库，保存。
5. 可选：Worker → **Settings → Variables and Secrets** 增加变量 `ALLOWED_ORIGINS`，填 GitHub Pages 的源（例如 `https://2906492540-afk.github.io`）；填 `*` 允许任意来源（本项目同时用团队码+管理口令+管理员口令校验，但建议收紧到自己的 Pages 源）。保存后重新部署。
6. 浏览器访问 `https://<你的Worker地址>/api/health`，看到 `"ok":true` 即部署成功。

## 方式二：命令行 wrangler 部署

```bash
cd worker
npx wrangler login
npx wrangler d1 create workload-cloud
# 把输出的 database_id 填进 worker/wrangler.toml 的 REPLACE_WITH_YOUR_D1_DATABASE_ID
npx wrangler d1 execute workload-cloud --remote --file=schema.sql
npx wrangler deploy
```

- `wrangler.toml` 里 `ALLOWED_ORIGINS` 默认 `"*"`，可改成 `"https://2906492540-afk.github.io"`（多个用英文逗号分隔）。
- 以后改 Worker 代码后重新 `npx wrangler deploy`；改表结构需执行新的 SQL。
- 自测（可选）：`node worker/test/worker.test.mjs` 会跑 65 项本地测试（使用内存 D1，不需要联网）。

## 在应用里启用

1. 管理端打开 `https://<Pages地址>/admin.html` → 右上角「云同步」。
2. 填 Worker 地址（`https://xxx.workers.dev`，不要带 `/api`）、团队码（如 `606`）、云端管理口令（至少 6 位）→ 首次点「创建云端队伍」。
3. 点「下发当前配置」（把人员名单、模板、机具/任务库、单位、预设等设为团队统一配置）；点「复制邀请链接」发到群里。
4. 工人点邀请链接（`index.html?cloud=...&team=...`）→ 核对地址和团队码 → 点「保存并加入」。
5. 工人每天在「今日」点「保存并生成日报」后自动上传；断网时顶部显示「云·待传N」，联网后自动补传。**上传的日报先进入「待审核」**（工人端顶部显示「云·待审N」，不计入正式历史台账与累计）。
   - 管理端 →「云同步」→「审核云端日报（通过 / 驳回）」：查看每条日报摘要和全文，点「通过」后才会合并到管理端本机历史并计入累计；点「驳回」可填原因，工人端顶部显示「云·退回N」并展示原因；工人修改日报内容后重新保存会自动重新提交审核（再次变为待审核）。
   - 管理端「拉取已审核日报并合并」只拉取 `approved` 的记录（同一条记录按 `updatedAt` 取较新，本地较新不会被旧数据覆盖）；审核已通过的记录无需再拉取（通过时已合并）。
6. 管理端也可用「上传本机日报」把本机记录推到云端。

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| POST | `/api/team/check` | 检查团队码是否存在（`{teamCode}`） |
| POST | `/api/admin/init` | 首次创建团队（`{teamCode, adminPassword(≥6位), teamName?}`），团队码不可重复 |
| POST | `/api/admin/login` | 校验管理员口令（请求头 `X-Team-Code`、`X-Admin-Password`） |
| POST | `/api/admin/password` | 修改管理员口令（请求头 + `{newPassword}`） |
| POST | `/api/admin/team-code` | 修改团队码（请求头 + `{newTeamCode}`，会同步迁移提交记录） |
| POST | `/api/submit` | 工人端上传日报（`X-Team-Code` + `{deviceId, records:[{id, date, updatedAt, payload}]}`，每次 ≤50 条）；新上传/内容有修改的日报状态为 `pending`（待审核），未修改重复上传保留原审核状态 |
| GET | `/api/records?status=pending\|approved\|rejected` | 管理员拉取日报（`X-Team-Code` + `X-Admin-Password`），可按审核状态过滤；返回 `status/reviewedAt/reviewNote/deviceId/counts` |
| POST | `/api/review` | 管理员审核（请求头同上 + `{recordId, decision:'approve'\|'reject', note?}`） |
| POST | `/api/status` | 工人端查询本设备审核状态（`X-Team-Code` + `{deviceId}`），返回 `items[{recordId,date,status,reviewedAt,reviewNote,updatedAt}]` |
| GET | `/api/config` | 读取团队配置（`X-Team-Code`） |
| PUT | `/api/config` | 下发团队配置（`X-Team-Code` + `X-Admin-Password` + `{config}`） |

请求头里团队码/口令由前端 `encodeURIComponent` 编码，支持中文团队码。

## 安全与限制（请知悉）

- 这是轻量团队工具：团队码 + 云端管理口令用于区分团队和防止误传，**不是高安全认证**；能把 Worker 地址给到的人都可以用团队码查询/提交，管理员操作还需要管理口令。请勿在 API 里放敏感个人数据。
- D1 里只存日报 JSON 和配置 JSON；3D 模型仍由每台手机的浏览器缓存下载，不经过这个后端。
- Worker 单请求体限制在代码里设为 512 KB；每条日报 payload 上限 200 KB；一次上传最多 50 条（前端每批 20 条）。一个团队默认最多 5000 条记录（按 id 去重）。
- 云端数据不会自动从 D1 删除；需要清理/备份请在 Cloudflare D1 控制台导出或执行 SQL（`wrangler d1 export workload-cloud --remote --output backup.sql`）。
- 免费额度用完后请求会被 Cloudflare 拒绝；报错会显示在「云同步」面板状态/顶部「云·失败」。

## 部署后排查

- `GET /api/health` 不通：Worker 未部署好、地址写错（不要带 `/api`）、或当前网络访问不了 workers.dev。
- 返回 `DB_NOT_BOUND`：Worker 没有绑定变量名为 `DB` 的 D1 数据库。
- 返回 `TEAM_NOT_FOUND`：团队码未创建（先在管理端「创建云端队伍」）。
- 返回 `BAD_PASSWORD` / `ADMIN_AUTH_FAILED`：云端管理口令不对（与手机后台的本机管理口令不是同一个东西）。
- 网页打开但一直「连接不上云端」：检查 Worker 的 `ALLOWED_ORIGINS` 和浏览器控制台 CORS 报错。
