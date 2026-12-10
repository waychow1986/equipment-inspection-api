# 系统现状：equipment-inspection-api（设备巡检记录服务）

本文只记录仓库代码中已有的事实，每条注明出处（文件路径与行号以本分支为准）。截至交付 DLV-20261210-CDBD4FD9B0B6（002，按设备查询时可选“只看异常”）发布后的状态。标注“（002）”的条目为本次交付新增或改动。

## 1. 概览

- 用途：后端 HTTP JSON 服务。巡检员凭访问令牌提交设备巡检结果，管理人员按设备查询历史记录；记录只追加，不能修改或删除。（`README.md:1-4`、`package.json` `description`）
- 没有前端页面或移动端，只有 HTTP 接口。（`src/app.ts:77-79` 只注册健康检查、接口描述、巡检记录三组路由）
- 服务名 `equipment-inspection-api`，版本 `1.0.0`；部署服务名 `inspection-api`。（`package.json`、`docs/deployment.json` `services[0].name`）

## 2. 技术栈与版本

| 项 | 取值 | 出处 |
|---|---|---|
| 运行时 | Node.js 22（`engines.node >=22`，`.nvmrc` 为 `22`，镜像 `node:22-bookworm-slim`） | `package.json`、`.nvmrc`、`Dockerfile:2,9` |
| 语言 | TypeScript 5.9.3（锁定版本），ES2022 目标，`NodeNext` 模块，`strict`、`noUncheckedIndexedAccess` | `package-lock.json`、`tsconfig.json` |
| 模块格式 | ESM（`"type": "module"`，源码导入带 `.js` 后缀） | `package.json`、`src/app.ts:4-10` |
| Web 框架 | Fastify 5.12.8 | `package.json`、`package-lock.json` |
| 数据库驱动 | pg 8.23.1 | 同上 |
| 日志 | pino 9.14.0 | 同上 |
| 数据库 | PostgreSQL（版本不低于 14；容器形态为 `postgres:16-alpine`） | `docs/dependencies.json` `constraints.server-version`、`container.image` |
| 测试 | vitest 3.2.7（unit / integration / functional 三个 project）；端到端用 `node:test`（零依赖） | `vitest.config.ts`、`test/e2e/abnormal-only.e2e.mjs:1-8` |
| 静态检查 | ESLint 9.39.5 + typescript-eslint，`no-console` 为错误（测试目录除外） | `eslint.config.mjs` |

## 3. 目录与模块

| 路径 | 职责 | 出处 |
|---|---|---|
| `src/server.ts` | 进程入口：加载配置 → 执行迁移 → 创建写入角色连接池 → 构建应用并监听 `0.0.0.0:PORT`；SIGTERM/SIGINT 优雅关闭（10 秒强制退出） | `src/server.ts:10-76` |
| `src/app.ts` | 构建 Fastify 实例：请求 ID（UUID，响应头 `X-Request-Id`）、鉴权钩子、访问日志、404 与错误处理、请求体上限 16 KiB | `src/app.ts:12,25-82` |
| `src/config.ts` | 读取并校验环境变量，派生写入角色名 | `src/config.ts:39-127` |
| `src/logger.ts` | pino 日志，按白名单字段输出 | `src/logger.ts:4-19,59-78` |
| `src/auth/token-config.ts` | 解析令牌清单（SHA-256 摘要 → 持有人与角色），按摘要查找 | `src/auth/token-config.ts:48-83` |
| `src/auth/authenticate.ts` | `onRequest` 鉴权钩子：路由 `config.allowedRole` 决定所需角色 | `src/auth/authenticate.ts:30-43` |
| `src/http/errors.ts` | 统一错误码、错误体与“数据库不可用”判定 | `src/http/errors.ts:4-44` |
| `src/inspections/validation.ts` | 提交体校验、`deviceId` 查询参数校验、`abnormalOnly` 查询参数校验（002） | `src/inspections/validation.ts:69-126` |
| `src/inspections/repository.ts` | PostgreSQL 仓储：插入、按设备查询（可只查异常，002） | `src/inspections/repository.ts:18-88` |
| `src/inspections/routes.ts` | `POST`/`GET /v1/inspection-records` 路由 | `src/inspections/routes.ts:6-36` |
| `src/health/routes.ts` | `GET /healthz`，检查 2 秒超时 | `src/health/routes.ts:5,19-24` |
| `src/openapi/document.ts`、`src/openapi/routes.ts` | 静态 OpenAPI 3.0.3 文档与 `GET /openapi.json` | `src/openapi/document.ts:10-195`、`src/openapi/routes.ts:6-13` |
| `src/db/migrate.ts` | 启动迁移（advisory lock）与写入角色授权 | `src/db/migrate.ts:90-128` |
| `src/db/pool.ts` | 所有者连接配置、写入角色请求连接池 | `src/db/pool.ts:14-41` |
| `migrations/001_initial.sql` | 唯一的迁移：巡检记录表、索引、只追加触发器 | `migrations/001_initial.sql` |
| `deploy/probes/inspection-db.sh` | 数据库依赖探测脚本（可达性、认证、三项约束） | `deploy/probes/inspection-db.sh:1-6` |
| `test/` | `unit/`、`integration/`、`functional/`、`e2e/` 与 `support/` | 见第 9 节 |

## 4. 命令

| 用途 | 命令 | 出处 |
|---|---|---|
| 安装依赖 | `npm ci` | `README.md:11`、`.ai-delivery/features/002-v1/runtime/deployment.json` `developerSetupCommands` |
| 静态检查 | `npm run lint`（`eslint .`）、`npm run typecheck`（`tsc --noEmit -p tsconfig.json`） | `package.json` `scripts` |
| 构建 | `npm run build`（`tsc -p tsconfig.build.json`，输出 `dist/`，只编译 `src/`） | `package.json`、`tsconfig.build.json` |
| 启动 | `npm start` / `node dist/server.js` | `package.json`、`Dockerfile:20` |
| 单元测试 | `npm run test:unit`（无需数据库） | `package.json`、`README.md:14` |
| 集成测试 | `npm run test:integration`（真实 PostgreSQL，每次独立 schema，结束后删除） | `package.json`、`README.md:15`、`test/support/db.ts:40-65` |
| 功能测试 | `npm run test:functional`（先构建，再以真实进程 + 真实 PostgreSQL 串行运行） | `package.json` |
| 端到端测试（002） | `node --test 'test/e2e/*.e2e.mjs'`（必须用文件 glob，对已部署服务执行，零依赖，不需要 `npm ci` 与构建） | `README.md:21-31`、`.ai-delivery/features/002-v1/runtime/deployment.json` `functionalTests` |

集成与功能测试缺少数据库变量时直接失败，不跳过（`test/support/db.ts:11-23`、`README.md:19`）。

## 5. 接口

所有业务接口令牌以 `Authorization: Bearer <令牌>` 传递；令牌长度上限 512，超过视为无令牌（`src/auth/authenticate.ts:5,18-25`）。

| 方法与路径 | 身份 | 行为 | 出处 |
|---|---|---|---|
| `POST /v1/inspection-records` | 巡检员（`inspector`） | 提交一条巡检结果；成功返回 201、记录体与 `Location: /v1/inspection-records?deviceId=<URL 编码的设备标识>` | `src/inspections/routes.ts:9-23` |
| `GET /v1/inspection-records?deviceId=…[&abnormalOnly=true\|false]` | 管理人员（`manager`） | 按设备查询，返回 200 `{deviceId, records}`；记录按提交时间从新到旧，同一时间按插入顺序后者在前；无记录时 `records` 为 `[]`；可选 `abnormalOnly=true` 只返回结论为 `ABNORMAL` 的记录（002） | `src/inspections/routes.ts:25-35`、`src/inspections/repository.ts:64-67,79-86` |
| `GET /healthz` | 无 | 数据库 `SELECT 1` 在 2 秒内成功时 200 `{"status":"ok"}`，否则 503 `{"status":"unavailable"}` | `src/health/routes.ts`、`src/server.ts:51-54` |
| `GET /openapi.json` | 无 | 静态 OpenAPI 3.0.3 文档，`Cache-Control: no-cache` | `src/openapi/routes.ts` |
| 其他路径 | — | 404 `NOT_FOUND`（没有修改/删除入口） | `src/app.ts:58` |

### 5.1 提交请求体校验

- 必填 `deviceId`、`storeId`（字符串，去首尾空白后非空，≤128 个 Unicode 码点）、`conclusion`（`NORMAL` 或 `ABNORMAL`，区分大小写）；可选 `note`（字符串或 null，去空白后 ≤2000，空串存为 null）。（`src/inspections/validation.ts:26-27,93-126`）
- 请求体不是对象 → `body MALFORMED`；JSON 畸形 → 400 `body MALFORMED`；超过 16 KiB → 413 `body TOO_LARGE`。（`src/inspections/validation.ts:94`、`src/app.ts:61-68`）
- 巡检员（`inspectorId` = 令牌持有人标识）、记录标识（UUID）与提交时间由服务端决定，请求中同名字段被忽略。（`src/inspections/routes.ts:16-20`、`migrations/001_initial.sql:10`）

### 5.2 查询参数校验

- `deviceId`：缺少、去空白后为空 → `REQUIRED`；超过 128 码点 → `TOO_LONG`；出现多次 → `MULTIPLE_VALUES`。精确匹配，不解释大小写或通配符。（`src/inspections/validation.ts:69-75`、`test/integration/db.test.ts:175`）
- `abnormalOnly`（002）：不带时等同 `false`；只接受 `true`/`false`，ASCII 不区分大小写、不去空白；出现多次 → `MULTIPLE_VALUES`；其他取值（含空值）→ `INVALID_VALUE`。（`src/inspections/validation.ts:77-91`）
- 两项校验都会执行，错误合并在一个 400 中，`fields` 顺序为 `deviceId` 在前、`abnormalOnly` 在后。（`src/inspections/routes.ts:26-31`）
- 其他查询参数被忽略。（`src/inspections/validation.ts:65-68`）

### 5.3 错误与判定次序

- 错误体统一为 `{"error":{"code","message","fields?"}}`，`fields` 每项 `{field, reason}`。（`src/http/errors.ts:15-28`）
- 错误码：`UNAUTHENTICATED` 401“未识别身份”（附 `WWW-Authenticate: Bearer`）、`FORBIDDEN` 403“无权执行该操作”、`VALIDATION_FAILED` 400（或 413）“输入不符合要求”、`NOT_FOUND` 404、`SERVICE_UNAVAILABLE` 503、`INTERNAL_ERROR` 500。（`src/http/errors.ts:4-11`、`src/auth/authenticate.ts:36-39`）
- 鉴权在 `onRequest` 阶段（请求体解析前）执行，次序为 401 → 403 → 400/413。（`src/auth/authenticate.ts:27-43`）
- 数据库网络错误、SQLSTATE `08*`、`57P0*`、`53*`、`57014` 或超时类消息 → 503，其余未处理异常 → 500。（`src/http/errors.ts:30-44`、`src/app.ts:69-75`）

### 5.4 接口描述（OpenAPI）

- `GET /v1/inspection-records` 列出 `deviceId`（必填）与 `abnormalOnly`（可选，`schema.enum: ['true','false']`，描述中说明不区分大小写、重复或其他取值 400）两个查询参数（002）。（`src/openapi/document.ts:70-86`）
- 200 描述注明 `abnormalOnly=true` 时只含 `ABNORMAL` 记录；400 描述包含 `abnormalOnly` 的错误情形（002）。（`src/openapi/document.ts:89,103`）
- `Error.fields[].field` 的 enum 为 `deviceId`、`storeId`、`conclusion`、`note`、`body`、`abnormalOnly`（002 增加 `abnormalOnly`）。（`src/openapi/document.ts:173`）
- 文档不得含凭据、示例令牌、摘要、持有人标识或连接信息。（`src/openapi/document.ts:1-4`）

## 6. 数据模型

表 `<schema>.inspection_record`（schema 默认 `inspection`）：（`migrations/001_initial.sql:2-11`）

| 列 | 类型与约束 | 接口字段 |
|---|---|---|
| `seq` | `bigint` identity 主键（只用于排序，不对外） | — |
| `record_id` | `uuid` 非空唯一 | `recordId` |
| `device_id` | `text` 非空，1～128 字符 | `deviceId` |
| `store_id` | `text` 非空，1～128 字符 | `storeId` |
| `conclusion` | `text` 非空，`NORMAL`/`ABNORMAL` | `conclusion` |
| `note` | `text` 可空，≤2000 字符 | `note`（未填为 `null`） |
| `inspector_id` | `text` 非空，1～128 字符 | `inspectorId` |
| `submitted_at` | `timestamptz` 默认 `clock_timestamp()` | `submittedAt`（UTC，毫秒精度，`YYYY-MM-DDTHH:MM:SS.mmmZ`） |

- 索引 `inspection_record_device_idx (device_id, submitted_at DESC, seq DESC)`。（`migrations/001_initial.sql:13-14`）
- 只追加：`BEFORE UPDATE OR DELETE` 与 `BEFORE TRUNCATE` 触发器抛出 `P0001`，所有者也不能修改。（`migrations/001_initial.sql:16-29`）
- 迁移历史表 `<schema>.schema_migration (version, applied_at)`。（`src/db/migrate.ts:65-70`）
- 查询语句（预备语句，名称带 schema）：全部记录 `list_inspection_records_<schema>`；只看异常（002）`list_abnormal_inspection_records_<schema>`，条件为 `device_id = $1 AND conclusion = 'ABNORMAL'`，排序与全部记录相同。（`src/inspections/repository.ts:64-67,79-86`）
- 仓储接口 `listByDevice(deviceId, options?: { abnormalOnly?: boolean })`，只有 `abnormalOnly === true` 时用只看异常的语句（002）。（`src/inspections/repository.ts:14-25,79-86`）
- 本次交付没有新增迁移，表结构与权限不变。（`migrations/` 只有 `001_initial.sql`；`docs/dependencies.json` `dependencies[0].purpose`）

## 7. 身份与权限

- 角色只有 `inspector`（只能提交）与 `manager`（只能查询，可查任意门店任意设备）；同一令牌只有一个角色。（`src/auth/token-config.ts:3`、`src/inspections/routes.ts:9,25`、`src/auth/authenticate.ts:40`）
- 令牌清单为 JSON 数组，每项只允许 `sha256`（64 位小写十六进制，不得重复）、`holder`（去空白后 1～128 字符，无控制字符）、`role`；只保存摘要，按令牌 UTF-8 的 SHA-256 查找。（`src/auth/token-config.ts:39-83`）
- 清单问题的原因代码：`MISSING`、`INVALID_JSON`、`NOT_ARRAY`、`INVALID_ENTRY`、`UNKNOWN_KEY`、`INVALID_SHA256`、`DUPLICATE_SHA256`、`INVALID_HOLDER`、`INVALID_ROLE`。（`src/auth/token-config.ts:10-19`）
- 清单在启动时加载，新增或收回令牌需重新部署或重启。（`src/server.ts:24`、`README.md:89-91`）
- 数据库最小权限：启动时以连接用户（所有者）迁移，创建 `NOLOGIN` 写入角色 `<数据库名>_<schema>_writer`（转小写，非 `[a-z0-9_]` 替换为 `_`），只授予记录表 `SELECT, INSERT` 与序列 `USAGE`；请求连接池以 `-c role=<写入角色>` 连接。（`src/config.ts:79-83`、`src/db/migrate.ts:90-109`、`src/db/pool.ts:30-36`）

## 8. 配置（环境变量）

| 变量 | 必需 | 默认 | 校验 | 出处 |
|---|---|---|---|---|
| `AIDH_DEP_INSPECTION_DB_ADDRESS` | 是 | — | `主机:端口`，端口 1～65535，支持 `[IPv6]` | `src/config.ts:86-91` |
| `AIDH_DEP_INSPECTION_DB_DATABASE` | 是 | — | 也用于派生写入角色名 | `src/config.ts:93,121` |
| `AIDH_DEP_INSPECTION_DB_USERNAME` | 是 | — | | `src/config.ts:94` |
| `AIDH_DEP_INSPECTION_DB_PASSWORD` | 是 | — | 机密 | `src/config.ts:95` |
| `AIDH_DEP_INSPECTION_DB_SSLMODE` | 否 | `disable` | `disable`/`require`（不校验证书）/`verify-full` | `src/config.ts:97-98`、`src/db/pool.ts:8-12` |
| `AIDH_DEP_INSPECTION_DB_AUTH_MODE` | 否 | `credential` | 只支持 `credential` | `src/config.ts:99-100` |
| `AIDH_SECRET_INSPECTION_ACCESS_TOKENS` | 是 | — | 令牌清单，机密 | `src/config.ts:110-116` |
| `INSPECTION_DB_SCHEMA` | 否 | `inspection` | 标识符 `^[a-z_][a-z0-9_]{0,62}$`；仅测试时覆盖为独立 schema | `src/config.ts:102-103`、`README.md:64` |
| `PORT` | 否 | `8080` | 1～65535 | `src/config.ts:105` |
| `LOG_LEVEL` | 否 | `info` | `fatal`/`error`/`warn`/`info`/`debug`/`trace`/`silent` | `src/config.ts:54,106-107` |
| `DB_POOL_MAX` | 否 | `10` | 1～100 | `src/config.ts:108` |

- 配置无效时记录 `fatal` 日志“配置无效”（事件 `config_invalid`，只含变量名、原因代码、条目序号），进程以退出码 1 结束。（`src/config.ts:24-37`、`src/server.ts:22-35`）
- 令牌清单为空时启动但记录 `warn`（`tokens_empty`）。（`src/server.ts:38`）
- 数据库常量：语句超时 5000 ms、连接超时 5000 ms、连接池空闲 30 秒；迁移连接重试 60 秒，间隔 2 秒。（`src/db/pool.ts:5-6,34`、`src/db/migrate.ts:35`）

## 9. 测试与只供测试的入口

| 层 | 位置 | 说明 | 出处 |
|---|---|---|---|
| 单元 | `test/unit/*.test.ts`（含 002 的 `abnormal-only.test.ts`） | 注入内存仓储与日志，不连数据库 | `vitest.config.ts`、`test/unit/abnormal-only.test.ts` |
| 集成 | `test/integration/*.test.ts`（含 002 的 `abnormal-only-db.test.ts`） | 真实 PostgreSQL，每次随机 schema `inspection_t_<hex>`，结束后删除 schema 与写入角色 | `test/support/db.ts:40-65`、`test/integration/abnormal-only-db.test.ts:55-128` |
| 功能 | `test/functional/*.test.ts`（含 002 的 `abnormal-only.test.ts`） | 启动 `dist/server.js` 真实进程 + 真实 PostgreSQL，自生成令牌清单，收集全部输出做日志零命中检查 | `test/support/service.ts`、`test/functional/abnormal-only.test.ts` |
| 端到端（002 新增） | `test/e2e/abnormal-only.e2e.mjs` | 对已部署服务执行 7 个用例；以随机运行标记 `e2e-ao-…` 造数，不清理（记录只追加）；缺少必需变量时失败并只列出变量名 | `test/e2e/abnormal-only.e2e.mjs:1-30,81-167` |

- 端到端用例的环境变量：`AIDH_SERVICE_INSPECTION_API_URL`、`AIDH_SECRET_QA_MANAGER_TOKEN`、`AIDH_SECRET_QA_INSPECTOR_1_TOKEN`（必需），`AIDH_SECRET_QA_INVALID_TOKEN`（可选，未提供时随机生成）。（`test/e2e/abnormal-only.e2e.mjs:10-15`、`README.md:24-27`）
- 只供测试使用的开关：`INSPECTION_DB_SCHEMA` 覆盖 schema（集成、功能测试用独立 schema）。没有其他测试专用接口或开关。（`README.md:64`、`test/support/db.ts:40-42`）
- 部署声明中的测试身份（002 起）：`QA_MANAGER_TOKEN`、`QA_INSPECTOR_1_TOKEN`、可选 `QA_INVALID_TOKEN`；前两者的摘要须登记在 `INSPECTION_ACCESS_TOKENS` 的 test 值中。（`docs/deployment.json` `testIdentities`、`docs/dependencies.json` `secrets[0].purpose`）
- 冒烟集：仓库中还没有 `.ai-delivery/smoke/`。（仓库文件列表）

## 10. 依赖、部署与运维

- 外部依赖只有 `inspection-db`（PostgreSQL）：dev 与 test 环境都用真实实例；推荐形态为容器 `postgres:16-alpine`，端口 5432，持久卷 2 Gi，以 70:70 运行，`SSLMODE=disable`；约束 `server-version`（≥14）、`schema-privileges`、`role-privileges`，由 `deploy/probes/inspection-db.sh` 探测。（`docs/dependencies.json` `dependencies[0]`）
- 机密：`INSPECTION_ACCESS_TOKENS`（test 环境必需）。002 起 `docs/dependencies.json` 的 `secrets` 只剩这一项，测试令牌改在 `docs/deployment.json` 的 `testIdentities` 中声明。（`docs/dependencies.json` `secrets`、`docs/deployment.json`）
- 部署：`docs/deployment.json` 声明服务 `inspection-api`，构建 `Dockerfile`，端口 8080，健康检查 `/healthz`，对外暴露；错误日志规则 `app-error-log`（`level` 为 `error`/`fatal`）与 `node-uncaught-error`。（`docs/deployment.json`）
- 镜像：多阶段构建，运行阶段只装生产依赖，复制 `dist/` 与 `migrations/`，以用户 `10001` 运行 `node dist/server.js`。（`Dockerfile`）
- 迁移：启动时在 `pg_advisory_lock(72034117, hashtext(schema))` 下按文件名顺序执行未应用的 `migrations/NNN_name.sql`（`{{schema}}` 替换为 schema），每个文件一个事务；随后确保写入角色与授权。多实例并发启动安全。（`src/db/migrate.ts:8-10,58-88,112-128`）
- 回滚：重新部署上一版本镜像，无需数据操作。（`README.md:97`）

## 11. 日志

- JSON 行输出到 stdout，时间为 ISO 格式，级别为文本标签。（`src/logger.ts:59-78`）
- 字段白名单：`event`、`requestId`、`method`、`route`、`statusCode`、`durationMs`、`errorCode`、`errName`、`errCode`、`variable`、`entryIndex`、`reason`、`tokenCount`、`port`；`err`/`error` 只保留错误名与代码；子 logger 的 bindings 也被过滤；另 redact `authorization`、`password`、`token`、`sha256`。（`src/logger.ts:4-57,71-74`）
- 访问日志每请求一条（`event: access`），`route` 为路由模板（不含查询字符串，因此不记录 `deviceId`、`abnormalOnly` 的取值）；5xx 记为 `error`，其余为 `info`。Fastify 自带请求日志关闭。（`src/app.ts:29,44-56`）
- 日志中不出现令牌、摘要、持有人标识、数据库地址或密码，也不出现设备、门店、结论、备注等记录内容。（`README.md:73`、`test/functional/abnormal-only.test.ts:178`）

## 12. 约定

- 记录只追加，任何修改、删除、清空都由数据库拒绝（触发器 + 写入角色权限双重保证）。（`migrations/001_initial.sql:16-29`、`src/db/migrate.ts:94-98`）
- 路由通过 `config.allowedRole` 声明所需角色，未声明的路由公开。（`src/auth/authenticate.ts:8-11,32-33`）
- 输入校验返回 `{ ok, value | fields }`，路由统一用 `sendError(reply, code, { fields })` 返回错误，并把错误码写入访问日志。（`src/inspections/validation.ts:24`、`src/http/errors.ts:25-28`）
- 字符串长度按 Unicode 码点计算，与 PostgreSQL `char_length` 一致。（`src/inspections/validation.ts:29-32`）
- SQL 使用参数化预备语句，schema 标识符经引号转义。（`src/inspections/repository.ts:31-33,60-87`）
- 不分页；单台设备的全部（或全部异常）记录一次返回。（`src/inspections/repository.ts:79-86`）
