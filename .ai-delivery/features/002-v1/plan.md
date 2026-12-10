# 编码计划：按设备查巡检记录时可以只看异常的

交付：DLV-20261210-CDBD4FD9B0B6 V1。依据：已确认的意图第 2 版（INT-003，AC-01～AC-08，Q1 人的答案）、`spec.md`（FR-001～FR-018，假设 S1～S4，spec.accept 退回意见）、项目宪章。本项目还没有 `.ai-delivery/system-current.md`，现状以仓库实际内容为准（README、`src/`、`test/`、`docs/`）。原型：无（本次没有界面）。

本计划只写本次改什么；技术栈（TypeScript + Fastify 5 + PostgreSQL、pino 白名单日志、`{"error":{code,message,fields?}}` 失败格式、401→403→400 判定次序、只追加的表与写入角色）全部沿用，不重写。

## 1. 结论与范围

在现有 `GET /v1/inspection-records` 上增加可选查询参数 `abnormalOnly`（规格 S1），不新增接口、不改表、不加迁移、不加依赖。改动集中在 4 个生产文件（校验、仓储、路由、接口描述）与 README。改动量小，一次交付完成，**不需要拆分**。

另有两项为满足平台“部署后对着测试环境执行端到端用例”的要求而做的测试与声明调整（第 6、7 节）：新增零依赖的端到端用例 `test/e2e/`，以及把测试身份从依赖声明的 `secrets` 移到部署声明的 `testIdentities`。

## 2. 改哪些文件与顺序

按 TDD（先写失败的测试，再实现）。每步完成后 `npm run lint && npm run typecheck && npm run test:unit` 通过再进行下一步。

| 序 | 文件 | 改动 | 指回 |
| --- | --- | --- | --- |
| 1 | `test/unit/abnormal-only.test.ts`（新） | 先写：`validateAbnormalOnly` 的取值表（见 3.2）；用内存假仓储 + `buildApp` + `app.inject` 的路由测试：选/不选/`false`/大小写/400 组合/401/403 先于 400/返回结构与记录字段/传给仓储的选项 | FR-001～FR-015 |
| 2 | `src/inspections/validation.ts` | 新增 `validateAbnormalOnly(query)`（3.2）；`validateDeviceQuery` 不改行为，只把注释“other query parameters are ignored”改为“`abnormalOnly` 由 `validateAbnormalOnly` 校验，其他参数被忽略” | FR-009、FR-010、FR-013、FR-015 |
| 3 | `test/integration/abnormal-only-db.test.ts`（新） | 先写：真实 PostgreSQL（独立 schema，结束后删除，沿用 `test/support/db.ts`）上 `listByDevice(d, { abnormalOnly: true })` 的集合、顺序（含同一提交时间按 `seq` 的次序）、跨设备隔离、无异常/无记录为空、与不带选项结果的关系（不变量 1）；不带选项时与现有语句结果相同 | FR-001～FR-003、FR-005、FR-007 |
| 4 | `src/inspections/repository.ts` | `listByDevice(deviceId: string, options?: { abnormalOnly?: boolean })`；`abnormalOnly === true` 时使用新的具名预备语句（3.3），否则使用**原语句，原文不动** | FR-001～FR-003、FR-006、FR-007 |
| 5 | `src/inspections/routes.ts` | GET 处理：同时调用 `validateDeviceQuery` 与 `validateAbnormalOnly`，任一失败则合并 `fields`（`deviceId` 在前、`abnormalOnly` 在后）返回 `VALIDATION_FAILED`；成功时 `repository.listByDevice(deviceId, { abnormalOnly })`；响应体仍为 `{ deviceId, records }` | FR-004、FR-011、FR-012、FR-014 |
| 6 | `test/unit/openapi.test.ts`（改，见第 9 节） + `src/openapi/document.ts` | 先改测试，再在 GET 的 `parameters` 中 `deviceId` 之后追加 `abnormalOnly`（3.4）；400 描述补上 `abnormalOnly`；`Error.fields[].field` 的 `enum` 追加 `abnormalOnly` | FR-016、AC-07 |
| 7 | `test/functional/abnormal-only.test.ts`（新） | 启动真实进程 + 真实 PostgreSQL（沿用 `test/support/service.ts`，自生成令牌清单），覆盖 AC-01～AC-08，最后在服务全部输出中对令牌、摘要、持有人、设备/门店/备注标记、记录标识、`abnormalOnly` 原始取值（含拼错的标记值）及 `abnormalOnly=` 做零命中检索 | AC-01～AC-08、FR-017 |
| 8 | `test/e2e/abnormal-only.e2e.mjs`（新） | 对测试环境执行的端到端用例（第 6 节） | AC-01～AC-07 |
| 9 | `README.md` | “接口”表的查询行补上 `abnormalOnly`（可选；`true`/`false` 不区分大小写；`true` 只返回结论为 `ABNORMAL` 的记录；其他取值或重复出现 400）；“本地开发”补 `node --test test/e2e/` 的用法与所需变量 | FR-016（文档同步） |

部署与依赖声明（`docs/deployment.json`、`docs/dependencies.json`）与开发者命令（`.ai-delivery/features/002-v1/runtime/deployment.json`）已由本计划写出（第 7、8 节），实现中不改。

不改的文件：`src/app.ts`、`src/logger.ts`（不新增任何日志字段或日志语句）、`src/auth/**`、`src/http/errors.ts`（`FieldError.field` 是 `string`，无需改类型）、`migrations/**`、`Dockerfile`、`package.json`/`package-lock.json`（不加依赖、不改脚本）、`vitest.config.ts`、`eslint.config.mjs`、`deploy/probes/**`。

## 3. 接口契约与数据模型（字段级）

### 3.1 查询接口（只列本次变化，其余与现状相同）

`GET /v1/inspection-records?deviceId=<设备标识>[&abnormalOnly=<true|false>]`，`Authorization: Bearer <管理人员令牌>`。

| 查询参数 | 必需 | 规则 |
| --- | --- | --- |
| `deviceId` | 是 | 不变：去首尾空白后 1～128 个字符，只能出现一次 |
| `abnormalOnly` | 否 | 只能出现一次；取值与 `true` 或 `false` 在 ASCII 范围内不区分大小写地完全相等（不去空白）；`true` → 只返回结论为 `ABNORMAL` 的记录；不带或 `false` → 返回全部记录 |

参数名区分大小写（与 `deviceId` 一致，Fastify 查询解析按原样保留键名）：`abnormalonly=true` 属于“其他查询参数”，按 FR-015 被忽略（见风险 R3）。

成功：200，`Content-Type: application/json`，体与现状相同：

```json
{ "deviceId": "<去空白后的设备标识>", "records": [ { "recordId": "uuid", "deviceId": "…", "storeId": "…", "conclusion": "NORMAL|ABNORMAL", "note": "…|null", "inspectorId": "…", "submittedAt": "YYYY-MM-DDTHH:mm:ss.SSSZ" } ] }
```

选择“只看异常”时 `records` 中每条 `conclusion` 均为 `ABNORMAL`，顺序为 `submitted_at DESC, seq DESC`（与现状相同），无符合记录时为 `[]`。不增加回显筛选条件的字段（规格范围外边界）。

失败（判定次序不变：401 → 403 → 400）：

| 情况 | 状态 | 体 |
| --- | --- | --- |
| 无令牌 / 无法识别的令牌 | 401，`WWW-Authenticate: Bearer` | `{"error":{"code":"UNAUTHENTICATED","message":"未识别身份"}}` |
| 巡检员令牌 | 403 | `{"error":{"code":"FORBIDDEN","message":"无权执行该操作"}}` |
| `abnormalOnly` 取值不合要求（含 `abnormalOnly=`、只写 `abnormalOnly` 不带 `=`、`1`、`yes`、`ture`、` true`） | 400 | `{"error":{"code":"VALIDATION_FAILED","message":"输入不符合要求","fields":[{"field":"abnormalOnly","reason":"INVALID_VALUE"}]}}` |
| `abnormalOnly` 出现两次及以上（含取值相同、含其中一个为空） | 400 | 同上，`reason` 为 `MULTIPLE_VALUES` |
| `deviceId` 与 `abnormalOnly` 都不合要求 | 400 | `fields` 依次为 `deviceId` 的项与 `abnormalOnly` 的项，例如 `[{"field":"deviceId","reason":"REQUIRED"},{"field":"abnormalOnly","reason":"INVALID_VALUE"}]` |
| 只有 `deviceId` 不合要求 | 400 | 与现状相同（只含 `deviceId`） |

失败体不回显任何参数取值（沿用现状）。

### 3.2 校验函数（`src/inspections/validation.ts`）

```ts
export function validateAbnormalOnly(query: unknown):
  { ok: true; value: boolean } | { ok: false; fields: FieldError[] }
```

| 输入 `query.abnormalOnly` | 结果 |
| --- | --- |
| `undefined`（参数不存在，或 `query` 不是普通对象） | `{ ok: true, value: false }` |
| 数组（重复出现） | `{ ok: false, fields: [{ field: 'abnormalOnly', reason: 'MULTIPLE_VALUES' }] }` |
| 字符串且匹配 `/^true$/i` | `{ ok: true, value: true }` |
| 字符串且匹配 `/^false$/i` | `{ ok: true, value: false }` |
| 其他任何值（含 `''`） | `{ ok: false, fields: [{ field: 'abnormalOnly', reason: 'INVALID_VALUE' }] }` |

不用 `toLowerCase()` 比较：不带 `u` 标志的 `i` 正则只做简单大小写折叠，非 ASCII 字符（如 `ſ`、`İ`）不会被当成 `s`、`i`，保证只接受规格列出的写法。

### 3.3 数据访问（不改表结构）

- 表 `"<schema>".inspection_record` 与索引 `inspection_record_device_idx (device_id, submitted_at DESC, seq DESC)` 不变；`conclusion` 列已有 `CHECK (conclusion IN ('NORMAL','ABNORMAL'))`。
- 新预备语句，名称 `list_abnormal_inspection_records_${schema}`：

  ```sql
  SELECT <SELECT_COLUMNS> FROM <table>
    WHERE device_id = $1 AND conclusion = 'ABNORMAL'
    ORDER BY submitted_at DESC, seq DESC
  ```

  `SELECT_COLUMNS` 与 `toRecord` 复用现有常量与函数，保证每条记录的字段与取值与不选时完全一致（FR-003）。`'ABNORMAL'` 为代码中的常量字面量，不来自请求。使用现有索引的 `device_id` 前缀，数据量小（假设 A4），不加新索引。
- 写入角色已有 `SELECT` 权限，不需要授权变更。

### 3.4 接口描述（`GET /openapi.json`）

GET `parameters` 追加（`deviceId` 仍是第一个参数，保持现有“依据接口描述可发现查询入口”的功能测试成立）：

```json
{
  "name": "abnormalOnly",
  "in": "query",
  "required": false,
  "description": "只看异常：true 只返回结论为 ABNORMAL（异常）的记录；不带或 false 返回全部记录。取值只接受 true / false（不区分大小写），只能出现一次；其他取值（含空值）或重复出现返回 400。",
  "schema": { "type": "string", "enum": ["true", "false"] }
}
```

`schema` 用 `type: string` + `enum` 而不是 `boolean`：OpenAPI 3.0 的 `boolean` 不表达“不区分大小写”，`enum` 列出规范写法，大小写规则写在 `description` 中（AC-07“列出该选项及其取值”）。400 描述改为 `输入不符合要求（VALIDATION_FAILED：deviceId 缺少、空白、过长或重复；abnormalOnly 取值不是 true/false 或重复）`；`200` 描述改为 `该设备的记录（从新到旧）；abnormalOnly=true 时只含结论为 ABNORMAL 的记录`。`components.schemas.Error…field.enum` 追加 `abnormalOnly`。不出现凭据或示例令牌（沿用现状约束）。

### 3.5 日志

不新增日志语句与字段。访问日志的 `route` 是路由模板 `/v1/inspection-records`（不含查询字符串），`errorCode` 为 `VALIDATION_FAILED` 等错误码；`abnormalOnly` 的原始取值只存在于请求对象中，不进入日志（FR-017）。日志白名单 `ALLOWED_KEYS` 不改。

## 4. 可测性约定

- **接口契约的位置**：运行中服务的 `GET /openapi.json`（无需令牌，`src/openapi/document.ts`）与本计划第 3 节；README“接口”表同步。
- **无障碍角色与可见名称**：本次没有界面，不适用。
- **公开观察点**：本次没有新的业务状态。“是否只看异常”的效果从查询响应观察：`records[].conclusion`（取值 `NORMAL`/`ABNORMAL`）与记录条数；取值不合要求从 400 体的 `error.fields[]`（`field` 取值 `deviceId`/`abnormalOnly`，`reason` 取值 `REQUIRED`/`TOO_LONG`/`MULTIPLE_VALUES`/`INVALID_VALUE`）观察。不在响应中回显筛选条件（规格范围外边界）。
- **造数与清理**：只用公开接口造数：巡检员令牌 `POST /v1/inspection-records` 提交 `NORMAL`/`ABNORMAL` 记录。每次运行生成随机运行标记 `RUN`，设备、门店、备注都带 `RUN`，保证用例互不依赖、可重复执行，且每台设备在本次运行前没有记录。记录按产品规则只追加、不可删除（FR-018），因此**不清理**：留在测试环境中的是带运行标记的测试数据，不影响其他运行。不需要只在测试环境开放的造数入口，不为测试增加端点，也不直接改库。
- **测试身份**：写进部署声明 `docs/deployment.json` 的 `testIdentities`（见第 7 节）：`QA_MANAGER_TOKEN`（管理人员，执行查询）、`QA_INSPECTOR_1_TOKEN`（巡检员，造数；同时用于 403 用例）、`QA_INVALID_TOKEN`（可选，未登记的令牌，用于 401；未提供时用例自行随机生成）。前两者的 SHA-256 摘要必须登记在应用机密 `INSPECTION_ACCESS_TOKENS` 的 test 值中（role 分别为 manager、inspector），`QA_INVALID_TOKEN` 不得登记。测试身份不注入服务。
- **端到端用例怎么运行**：`node --test 'test/e2e/*.e2e.mjs'`（必须用文件 glob，传目录时 Node 找到 0 个用例也会成功退出，见第 10 节实验）。零依赖：只用 Node 内置的 `node:test`、`node:assert`、`node:crypto` 与全局 `fetch`，因此在没有 `node_modules`、没有构建产物的全新检出上可直接执行；不需要 `npm ci`。读取的环境变量：`AIDH_SERVICE_INSPECTION_API_URL`（必需，对外 HTTPS 地址）、`AIDH_SECRET_QA_MANAGER_TOKEN`、`AIDH_SECRET_QA_INSPECTOR_1_TOKEN`（必需）、`AIDH_SECRET_QA_INVALID_TOKEN`（可选）。缺少必需变量时用例**失败**并在断言消息中写出缺少的变量名（不写取值），不跳过。不关闭 TLS 证书校验。用例与断言消息中不输出令牌原文。
- **端到端用例内容**（`test/e2e/abnormal-only.e2e.mjs`）：
  1. 造数：I1 依次提交 `RUN-DM` 设备 5 条（`NORMAL`、`ABNORMAL`、`NORMAL`、`ABNORMAL`、`ABNORMAL`，带备注）、`RUN-DN` 设备 2 条 `NORMAL`、`RUN-DO` 设备 1 条 `ABNORMAL`；`RUN-DE` 不提交。
  2. AC-01/AC-03/AC-05：M1 带 `abnormalOnly=true` 查 `RUN-DM` → 200，`records` 恰为 3 条，与“不带选项查询结果中 `conclusion==='ABNORMAL'` 的子序列”逐条 `deepStrictEqual`（字段与顺序一致），且等于提交返回的 3 条异常记录按提交倒序；不含 `RUN-DO` 的记录。
  3. AC-02：不带选项与带 `abnormalOnly=false`、`abnormalOnly=FALSE` 查 `RUN-DM` → 三者响应体完全相同，5 条按提交倒序，与提交返回逐条一致。
  4. 大小写：`abnormalOnly=True`、`TRUE` 与 `true` 的响应体完全相同（spec.accept 退回意见的验收例子）。
  5. AC-04：`abnormalOnly=true` 查 `RUN-DN`、`RUN-DE` → 200，`{"deviceId":…, "records":[]}`。
  6. Q1：`abnormalOnly=`、只写 `abnormalOnly`、`1`、`yes`、`ture` → 400 `INVALID_VALUE`；`abnormalOnly=true&abnormalOnly=true` → 400 `MULTIPLE_VALUES`；缺 `deviceId` 且 `abnormalOnly=yes` → 400，`fields` 同时含两项；400 体中不含 `records`。
  7. AC-06：不带令牌、无效令牌带 `abnormalOnly=true`（以及带 `abnormalOnly=yes`）→ 401；I1 带 `abnormalOnly=true`（以及 `yes`）→ 403；均不含 `records` 与设备标识。
  8. AC-07：`GET /openapi.json` 的 `paths['/v1/inspection-records'].get.parameters` 含 `abnormalOnly`，`required: false`，`schema.enum` 为 `["true","false"]`，描述提到不区分大小写与 400。
- **AC-08 的证据**：测试环境的服务日志对端到端用例不可读取，AC-08 由开发者功能测试 `test/functional/abnormal-only.test.ts` 证明（真实进程 + 真实 PostgreSQL，检索服务全部 stdout/stderr 零命中，见第 2 节第 7 步）。独立核验若同样无法读取测试环境日志，按 `test-gap` 处理并引用该测试。

## 5. 开发者命令

写入 `.ai-delivery/features/002-v1/runtime/deployment.json`（本计划已写出）：

| 类别 | 命令 | 全量运行一次的大致用时 | 说明 |
| --- | --- | --- | --- |
| `developerSetupCommands` | `npm ci` | 约 30～60 秒 | 与第一版相同 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 15 秒 | 不变 |
| `build` | `npm run build` | 约 10 秒 | 不变 |
| `developerTests` | `npm run test:unit` | 约 10 秒 | 单元测试，无需数据库；含新增 `test/unit/abnormal-only.test.ts` |
| `integrationTests` | `npm run test:integration`、`npm run test:functional` | 约 1.5～3 分钟 | 真实 PostgreSQL（dev 实例）。`test:functional` 自带 `npm run build`，在本机启动真实服务进程并检索其日志；它从第一版的 `functionalTests` 移到这里，原因见下 |
| `functionalTests` | `node --test 'test/e2e/*.e2e.mjs'` | 约 15～30 秒 | 端到端用例，平台部署后对着测试环境执行 |

`test:functional` 移类别的理由：平台按现行约定在**部署后对着测试环境**、在没有依赖目录与构建产物的全新检出上执行 `functionalTests`（`runtime/candidate.md`）；现有 `test:functional` 需要 `node_modules`、要在本机构建并启动服务、自行生成令牌清单，不对着测试环境，放在那里既不能执行也不证明测试环境。它本质上是对真实数据库的集成测试，放进 `integrationTests` 后照旧在部署前以 dev 实例执行。`package.json` 脚本不改。用时为估计值：本会话没有注入数据库变量，未实测；实现报告中写实测值。

## 6. 依赖声明（`docs/dependencies.json`）

- 外部依赖不变：仍只有 `inspection-db`（PostgreSQL，容器），本次不新增依赖、不改约束、不改探测脚本 `deploy/probes/inspection-db.sh`、不加迁移。`purpose` 补一句“本次只增加按结论过滤的只读查询，不改变表结构与权限”。
- 顶层 `secrets` 只保留应用自身需要的 `INSPECTION_ACCESS_TOKENS`；把第一版写在这里的测试用值 `QA_INSPECTOR_1_TOKEN`、`QA_INSPECTOR_2_TOKEN`、`QA_MANAGER_TOKEN`、`QA_INVALID_TOKEN`、`QA_INSPECTOR_1_HOLDER`、`QA_INSPECTOR_2_HOLDER` 移出（平台约定：测试身份不写进依赖声明，不注入服务）。本次端到端用例与核验需要的 `QA_MANAGER_TOKEN`、`QA_INSPECTOR_1_TOKEN`、`QA_INVALID_TOKEN` 以**相同名称**写进部署声明 `testIdentities`，已在项目机密中提供的 test 值沿用。`QA_INSPECTOR_2_TOKEN` 与两个 `HOLDER` 只被第一版的独立测试脚本使用，本次不再需要，不列入（见风险 R2）。
- `INSPECTION_ACCESS_TOKENS` 的 `purpose` 相应改写：test 值必须登记 `QA_INSPECTOR_1_TOKEN`（inspector）与 `QA_MANAGER_TOKEN`（manager）的摘要，不得登记 `QA_INVALID_TOKEN`；值的格式说明不变。

## 7. 部署声明（`docs/deployment.json`）

- `services`（`inspection-api`，`Dockerfile`，端口 8080，`/healthz`，对外）不变。
- 新增 `testIdentities`：`QA_MANAGER_TOKEN`、`QA_INSPECTOR_1_TOKEN`、`QA_INVALID_TOKEN`，各写用途（第 4 节）。
- `operations.errorLogRules` 不变：应用出错时写 pino JSON 行 `level` 为 `error`/`fatal`（`msg` 为消息），未捕获异常为 `…Error: …` 行；本次不新增出错日志写法。被拒绝的查询（400）以 `level: info` 的访问日志记录，不会被识别为错误。
- 不声明 `fullEndToEndCommands`：项目目前没有其他对着测试环境的端到端用例；本次用例经 `functionalTests` 执行。

## 8. 怎么证明做对（验收标准 → 测试）

| 验收 / 规格 | 单元（`test/unit/abnormal-only.test.ts`） | 集成（`test/integration/abnormal-only-db.test.ts`） | 功能（`test/functional/abnormal-only.test.ts`，本机真实进程 + 真实库） | 端到端（`test/e2e/abnormal-only.e2e.mjs`，测试环境） |
| --- | --- | --- | --- | --- |
| AC-01 / FR-001、FR-004 | 路由把 `abnormalOnly: true` 传给仓储，响应结构 | 过滤结果恰为该设备全部异常记录 | 正常与异常混合设备 | 步骤 2 |
| AC-02 / FR-007、FR-008、FR-015 | 不带 / `false` / `FALSE` 传 `false`；未知参数忽略 | 不带选项时结果与原语句一致 | 不带、`false`、`False` 与改动前形态一致 | 步骤 3 |
| AC-03 / FR-003 | — | 顺序（含同一提交时间按 `seq`）、字段一致 | 逐条等于不带选项结果中的异常子序列 | 步骤 2 |
| AC-04 / FR-005 | 仓储返回空时 200 `[]` | 只有正常记录 / 无记录为空 | 同左 | 步骤 5 |
| AC-05 / FR-002 | — | 其他设备的异常记录不出现 | 同左 | 步骤 2 |
| AC-06 / FR-014 | 401/403 先于 `abnormalOnly` 校验 | — | 无令牌、无效令牌、巡检员令牌 | 步骤 7 |
| AC-07 / FR-016 | `openapi.test.ts` 断言参数、enum、描述、Error 字段 enum | — | 运行中服务的 `/openapi.json` | 步骤 8 |
| AC-08 / FR-017 | — | — | 服务全部输出零命中（含 `abnormalOnly` 原始取值与 `abnormalOnly=`） | 不可读日志，见第 4 节 |
| Q1 / FR-009～FR-012 | 取值表全部分支；合并 `fields` 顺序 | — | 400 体完整比较 | 步骤 6 |
| spec.accept 大小写例子 | `True`/`TRUE` 与 `true` 同结果 | — | 同左 | 步骤 4 |
| FR-013 | 现有 `validation.test.ts` 不改仍通过；带 `abnormalOnly=true` 时 deviceId 规则不变 | — | 带选项时 deviceId 400 | 步骤 6 |
| FR-018 | 现有测试不改仍通过 | 现有只追加测试不改仍通过 | 现有 `query.test.ts`、`submit.test.ts` 不改仍通过 | — |

现有全部测试（除第 9 节列出的一个文件）不改且必须继续通过，它们是“不选时与现在一样”的回归证据（AC-02、FR-018）。

## 9. 要修改的已有测试

- `test/unit/openapi.test.ts`：现有断言“查询操作只有 1 个参数”（`expect(params).toHaveLength(1)`）与本次 FR-016/AC-07 直接冲突，必须改为 2 个参数并断言第二个为 `abnormalOnly`（第 3.4 节的字段）；对 `deviceId` 参数、响应码集合、200 结构的现有断言保持不变。只此一处。

其他已有测试文件（`test/unit/validation.test.ts`、`test/unit/app.test.ts`、`test/integration/db.test.ts`、`test/functional/query.test.ts`、`test/functional/submit.test.ts` 等）不改：`validateDeviceQuery` 签名与行为不变；`listByDevice` 的第二个参数可选，`app.test.ts` 中的假仓储无需改动即可通过类型检查。

## 10. 实验与已确认的技术事实

一次性脚本放在仓库外的临时目录，已删除。

- **Fastify 5 查询解析**（安装锁文件中的 fastify 后用 `inject` 实测）：`?abnormalOnly` 与 `?abnormalOnly=` 都解析为 `""`；`%54RUE` 解码为 `"TRUE"`；`abnormalOnly=true&abnormalOnly=true` 与 `abnormalOnly=a&abnormalOnly` 解析为数组；`abnormalonly=true` 键名原样保留（不会匹配 `abnormalOnly`）。据此：空值与只写参数名都按 `INVALID_VALUE` 拒绝（规格 S3），重复按 `MULTIPLE_VALUES` 拒绝（FR-010），参数名区分大小写（风险 R3）。
- **Node 测试运行器**：`node --test test/e2e/`（传目录）找到 0 个用例且成功退出；`node --test 'test/e2e/*.e2e.mjs'` 正确执行。因此命令必须用文件 glob。glob 需要 Node ≥ 21；Agent Pod 镜像实测 Node v26，`.nvmrc` 为 22，均满足。

没有待验证假设。

## 11. 风险

- **R1 AC-08 在测试环境只能间接证明**：端到端用例读不到测试环境服务日志。证据来自本机真实进程的功能测试（与第一版 IQA-019 的做法一致）；独立核验若也读不到，按 `test-gap` 交验收确认。实现不改日志代码，风险低。
- **R2 测试身份移到 `testIdentities`**：名称不变，项目机密中已有的 test 值应继续可用。若平台在移出依赖声明后不再保留这些值，准备测试环境时端到端用例会以“缺少 `AIDH_SECRET_QA_MANAGER_TOKEN`”等明确消息失败，由技术负责人在“项目设置 · 机密”中补上。`INSPECTION_ACCESS_TOKENS` 的 test 值中第一版登记的 I2 条目可保留（只是测试环境中一个有效的测试巡检员令牌），也可由运维删除，本次不要求。
- **R3（规格观察，交技术负责人在批准时判断）**：规格只规定**取值**不区分大小写（FR-009），参数名为 `abnormalOnly`（S1），其他参数一律忽略（FR-015）。因此 `AbnormalOnly=true`、`abnormalonly=true` 这类**参数名**大小写写错的调用会被忽略并返回全部记录（200）——正是人的答案 Q1 想避免的“以为在看异常、实际看到全部”的情形，只是发生在参数名而非取值上。证据：第 10 节实验；`deviceId` 现状同样区分大小写（README）。本计划按规格实现，不自行扩大；如需对参数名大小写不同的写法也拒绝或识别，需退回规格。
- **R4 测试环境数据累积**：端到端用例每次运行在测试环境追加约 8 条带运行标记的记录且无法删除（只追加是产品规则）。数据量很小，不影响其他用例；不为清理增加任何端点或改库。
- **R5 预备语句名称**：新语句名 `list_abnormal_inspection_records_${schema}` 与现有两个名称不同，同一连接上不会冲突；原查询语句原文不动，不选时的 SQL 与执行计划与改动前相同（AC-02）。

## 12. 需要决定的事项与拆分

- 没有需要产品负责人或技术负责人回答才能继续的问题；R3 是供批准时参考的规格观察，不阻塞实现。
- 不拆分：生产代码改动约 4 个文件、数十行。
- 计划没有比规格做窄的地方。
