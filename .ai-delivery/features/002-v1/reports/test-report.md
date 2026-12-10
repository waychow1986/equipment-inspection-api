# 独立测试报告：按设备查巡检记录时可以只看异常的（002，第 1 轮）

- 测试环境：`inspection-api`，https://cand-cdbd4fd9b0b6.eastus2.cloudapp.azure.com（健康），候选提交 `e31462ac0057`，2026-12-10。
- 范围：`recheck` 第 1 轮、`items` 为空 → 全部条目。本次只交付后端接口，没有页面；规格写明“没有观感检查点”，也没有原型。因此全部经公开接口验证（附请求与响应），并用 Chromium 在 1440 与 390 宽打开 `/openapi.json` 与无令牌的查询截图。
- 风险分级：AC-01～AC-06 与 Q1（FR-009～FR-013）涉及查询结果与权限，按**高风险**测：覆盖界限两侧、各类无效取值、重复、并发查询。AC-07 按中风险测，AC-08 按高风险处理（数据安全）。
- 复现步骤：`evidence/steps.md`；全部请求与响应：`evidence/api-exchanges.json`（令牌已遮盖）；62 项比对：`evidence/api-checks.json`（全部通过）。
- 测试数据：经公开提交接口造数，运行标记 `vtb53c63f9`。产品规则是“只追加”，这些数据不能删除，留在测试环境中（计划 §4）。

## 要判定的条目

| 编号 | 考什么 | 风险 |
| --- | --- | --- |
| AC-01 | 选“只看异常”恰为该设备全部异常记录，不含正常记录 | 高 |
| AC-02 | 不选（不带 / `false` 不区分大小写 / 未知参数）结果与改动前相同 | 高 |
| AC-03 | 选时从新到旧，字段与不选时完全一致 | 高 |
| AC-04 | 只有正常记录 / 从无记录的设备 → 200 空列表 | 高 |
| AC-05 | 不含其他设备的记录 | 高 |
| AC-06 | 401 / 403 规则与不带时相同，不返回记录 | 高 |
| AC-07 | `/openapi.json` 列出 `abnormalOnly` 及取值 | 中 |
| AC-08 | 日志不含令牌与记录内容 | 高 |

人的答案 Q1（取值不合要求或重复时返回 400 并指明 `abnormalOnly`）对应规格 FR-009～FR-012。它不是意图里的验收标准编号，放在 AC-01、AC-02 的相关检查中一起验证，单列一节说明。

## 逐条结论

### AC-01 只看异常恰为该设备全部异常记录 — 达标（met）
- 预期：DM 有 6 条记录，其中 3 条 ABNORMAL，分属门店 S1、S2。带 `abnormalOnly=true` 查询应返回 200，`records` 恰为这 3 条，一条 NORMAL 都没有。`True`/`TRUE`/`tRuE` 应与 `true` 完全相同（spec.accept 例子，FR-009）。
- 实际：200，3 条，全部为 ABNORMAL，recordId 集合与提交时返回的 3 条异常记录一致，并包含两个门店的记录（FR-002“按设备标识，不需要门店条件”）。`True`/`TRUE`/`tRuE` 的响应体与 `true` 逐字节相同。8 个并发查询（交替带 true / 不带）结果一致。
- 证据：`evidence/ac-01-api.json`、`evidence/steps.md`（第 1、5、10 步）。

### AC-02 不选时与改动前相同 — 达标（met）
- 预期：不带选项查 DM → 200，`{deviceId, records}`，6 条，与提交返回的记录倒序逐条相同。`abnormalOnly=false/False/FALSE/fAlSe`（FR-008）与未知参数（FR-015）→ 响应体与不带时完全相同。
- 实际：全部符合。查询后再查一次，结果不变（不变量 2）。
- 说明：测试环境没有改动前的版本可以对照。“与改动前相同”按现有契约判定：返回结构、字段、从新到旧的顺序、全部记录（README / openapi 现状），并与提交接口返回的原始记录逐条比对。
- 证据：`evidence/ac-02-api.json`、`evidence/steps.md`（第 3、4、10 步）。

### AC-03 选时从新到旧、字段一致 — 达标（met）
- 预期：`abnormalOnly=true` 的结果，应等于不带选项结果中 ABNORMAL 的子序列（顺序、字段、取值都相同），并且 `submittedAt` 不升序。
- 实际：严格相等；结构只有 `deviceId`、`records` 两个键（FR-004）。
- 证据：`evidence/ac-03-api.json`、`evidence/ac-01-api.json`。

### AC-04 无异常 / 无记录 → 200 空列表 — 达标（met）
- 预期：DN（只有 2 条正常）与 DE（从未提交）带 `abnormalOnly=true` → 200 `{"deviceId":…,"records":[]}`。
- 实际：两者均符合。对照：DN 不带选项返回 2 条，说明空列表来自筛选，不是因为设备不存在。
- 证据：`evidence/ac-04-api.json`。

### AC-05 不含其他设备的记录 — 达标（met）
- 预期：DO 有 2 条异常记录，它们不应出现在 DM 的结果中；DO 带 true 只返回自己的 2 条。
- 实际：符合。
- 证据：`evidence/ac-05-api.json`。

### AC-06 401 / 403 规则相同 — 达标（met）
- 预期：无令牌、未登记的令牌、格式不对的令牌，各自带 `abnormalOnly=true` / `yes` / 空值 → 401 `UNAUTHENTICATED`，带 `WWW-Authenticate: Bearer`；巡检员令牌 → 403 `FORBIDDEN`。即使取值不合要求，401/403 也先于 400（FR-014）。响应中不含 `records` 与设备标识。
- 实际：15 项全部符合。不带选项的对照同样是 401/403。在浏览器中无令牌打开查询地址，显示 401 JSON（1440 / 390 截图）。
- 证据：`evidence/ac-06-api.json`、`evidence/ac-06-browser-no-token-1440.png`、`evidence/ac-06-browser-no-token-390.png`。

### AC-07 `/openapi.json` 列出选项及取值 — 达标（met）
- 预期（FR-016）：GET 的参数中有 `abnormalOnly`：`in: query`，`required: false`，取值 `true`/`false`；描述应说明 `true` 只返回异常、不带或 `false` 返回全部、不区分大小写、取值不合要求或重复出现时返回 400。
- 实际：符合。`schema.enum` 为 `["true","false"]`，描述包含上述各点；200、400 的描述也已补充；`Error.fields[].field` 的 enum 中有 `abnormalOnly`。文档中没有令牌。
- 证据：`evidence/ac-07-api.json`、`evidence/ac-07-openapi-abnormalOnly-1440.png`、`evidence/ac-07-openapi-abnormalOnly-390.png`、`evidence/ac-07-openapi-raw-1440.png`、`evidence/ac-07-openapi-raw-390.png`。

### AC-08 日志不含令牌与记录内容 — 无法验证（unverifiable，test-gap）
- 预期（FR-017）：带“只看异常”的查询（成功或被拒绝）之后，服务日志中不出现令牌、设备/门店标识、结论、备注、巡检员标识，以及 `abnormalOnly` 的原始取值。
- 能看到的：响应体中没有回显令牌或取值，400 只给出项名与原因（`evidence/q1-api.json`、`evidence/ac-06-api.json`）。
- 无法验证的原因：测试环境的服务日志不通过任何公开入口提供，本会话也没有读日志的途径。按编码计划 §4“AC-08 的证据”与风险 R1，这一条只能由开发者功能测试 `test/functional/abnormal-only.test.ts` 证明（真实进程，检索全部输出零命中）。需要人在验收时确认。
- 证据：`evidence/q1-api.json`、`evidence/steps.md`。

### 人的答案 Q1：取值不合要求或重复时返回 400（FR-009～FR-013）— 符合
- 预期：任何不是 `true`/`false`（不区分大小写）的取值 → 400 `VALIDATION_FAILED`，“输入不符合要求”，`fields=[{abnormalOnly, INVALID_VALUE}]`，不返回记录；重复出现 → `MULTIPLE_VALUES`；与 deviceId 同时不合要求时两项都列出；带选项时 deviceId 的规则不变。
- 实际：以下取值全部返回 400 `INVALID_VALUE`：只写参数名、`=`（空值）、`1`、`yes`、`ture`、前导空格、尾随空格、`0`、`null`、`truee`、`truſe`、`ſalse`（后两个含 U+017F，大小写折叠后会变成 true/false 的形近写法）。`true&true`、`true&false`、`yes&空` → `MULTIPLE_VALUES`。缺少 deviceId + `yes`、deviceId 为 129 字符 + `1`、deviceId 重复 + abnormalOnly 重复 → `fields` 两项都列出，deviceId 在前。带 true 时 deviceId 缺少、空白 → `REQUIRED`，129 字符 → `TOO_LONG`，128 字符 → 200。
- 证据：`evidence/q1-api.json`。

## 未申报的自定事项

没有发现。接受 `fAlSe`/`tRuE` 等混合大小写写法，属于规格 FR-009“不区分大小写”的范围；`fields` 中 deviceId 在前、abnormalOnly 在后，由已批准的编码计划 §3.1 写明。

## 观察（不判不达标）

- 参数名区分大小写：`abnormalonly=true`、`AbnormalOnly=true` 被当作未知参数忽略，返回该设备全部记录（200）。这符合规格 FR-015 与计划风险 R3（规格只规定取值不区分大小写），所以不判不达标。但这正是 Q1 想避免的情形，换成了参数名写错：调用方以为在看异常，实际拿到全部记录。是否也拒绝这类写法，请产品负责人在验收时判断。证据：`evidence/ac-02-api.json`（标签 “AC-02 unknown param &abnormalonly=true”）。
- `/openapi.json` 在浏览器中显示为未格式化的 JSON，在 390 宽下自动换行，没有横向滚动。这是接口文档，没有界面要求的出处。

## 冒烟的挑选与确认

- 候选：本次的端到端用例只有一个文件 `test/e2e/abnormal-only.e2e.mjs`，覆盖只看异常的主路径（选 / 不选 / 空列表 / 400 / 401·403 / openapi），零依赖，单次约 0.2～30 秒，已由平台对测试环境运行通过。选为候选，命令为 `node --test 'test/e2e/*.e2e.mjs'`（当前只匹配这一个文件）。
- 冒烟用例更新：实现报告写“无”，项目还没有冒烟集（`.ai-delivery/smoke/` 不存在），没有需要确认的更新或去掉的用例。

## 汇总

| 编号 | 结论 |
| --- | --- |
| AC-01 | 达标 |
| AC-02 | 达标 |
| AC-03 | 达标 |
| AC-04 | 达标 |
| AC-05 | 达标 |
| AC-06 | 达标 |
| AC-07 | 达标 |
| AC-08 | 无法验证（测试缺口：测试环境日志不可读，由开发者功能测试证明，交验收确认） |

没有发现产品缺陷。人的答案 Q1 相关的 22 项检查全部符合。

## 进度

- 已验：AC-01、AC-02、AC-03、AC-04、AC-05、AC-06、AC-07、AC-08（无法验证）、Q1 相关规格。
- 剩余：无。
- 下一步：提交结果信封（done）。
