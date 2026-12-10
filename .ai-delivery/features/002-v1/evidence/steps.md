# 复现步骤（第 9 步独立核验，第 1 轮）

- 测试环境：`AIDH_SERVICE_INSPECTION_API_URL`（https://cand-cdbd4fd9b0b6.eastus2.cloudapp.azure.com），候选提交 e31462ac0057，执行时间 2026-12-10。
- 身份：`AIDH_SECRET_QA_MANAGER_TOKEN`（管理人员）、`AIDH_SECRET_QA_INSPECTOR_1_TOKEN`（巡检员，造数与 403）、`AIDH_SECRET_QA_INVALID_TOKEN`（未登记，401）、字面量 `abc`（格式不对的令牌，401）。证据中的令牌已全部替换为 `<redacted>`，扫描确认 evidence/ 下没有令牌原文。
- 驱动：仓库外的临时 Node 脚本（全局 fetch，未关闭 TLS 校验）与 Playwright Chromium；用完已删除。
- 运行标记 `vtb53c63f9`，设备：`vtb53c63f9-DM`（混合）、`-DN`（只有正常）、`-DO`（另一台有异常的设备）、`-DE`（从未提交）。

## 造数（公开接口 POST /v1/inspection-records，巡检员令牌）
1. DM 依次提交 6 条：S1 NORMAL、S1 ABNORMAL、S2 NORMAL、S1 ABNORMAL、S2 ABNORMAL、S1 NORMAL（门店 `RUN-S1`/`RUN-S2`，奇数条带备注），均 201。
2. DN 提交 2 条 NORMAL；DO 提交 2 条 ABNORMAL（门店 S1、S3）；DE 不提交。

## 查询（管理人员令牌，GET /v1/inspection-records）
3. 不带选项查 DM → 预期 200，6 条，与提交返回的记录倒序逐条完全相同。
4. `abnormalOnly=false/False/FALSE/fAlSe`，以及未知参数 `foo=bar`、`conclusion=ABNORMAL`、`abnormalonly=true`、`AbnormalOnly=true` → 预期与第 3 步响应体完全相同。
5. `abnormalOnly=true` 查 DM → 预期 200，恰为 3 条异常（来自 S1、S2 两个门店），等于第 3 步结果中 ABNORMAL 的子序列（顺序、字段、取值完全相同），结构只有 `deviceId`、`records`；`True/TRUE/tRuE` 与 `true` 响应体完全相同。
6. `abnormalOnly=true` 查 DO → 只含 DO 的 2 条；DM 的结果中没有 DO 的记录。
7. `abnormalOnly=true` 查 DN、DE → 200，`{"deviceId":…,"records":[]}`；对照：DN 不带选项有 2 条。
8. 无令牌 / 未登记令牌 / `abc` 各带 `abnormalOnly=true|yes|（空）` → 401 UNAUTHENTICATED、带 `WWW-Authenticate: Bearer`；巡检员令牌同样三种 → 403 FORBIDDEN；均无 `records`、不含设备标识。不带选项的对照同样 401/403。
9. 取值不合要求：`abnormalOnly`（无 =）、`=`（空）、`1`、`yes`、`ture`、` true`、`true `、`0`、`null`、`truee`、`truſe`（U+017F）、`ſalse` → 400 VALIDATION_FAILED “输入不符合要求”，`fields=[{abnormalOnly, INVALID_VALUE}]`，无 records。重复（true&true、true&false、yes&空）→ `MULTIPLE_VALUES`。deviceId 与 abnormalOnly 同时不合要求 → `fields` 同时列出两项（deviceId 在前）。带 `abnormalOnly=true` 时 deviceId 缺少/空白/129 字符 → 400 指明 deviceId；128 字符 → 200。
10. 全部查询后重新不带选项查 DM → 与第 3 步完全相同（查询不改数据）；8 个并发查询（交替带 true / 不带）结果与单独查询一致。
11. 浏览器（Chromium，1440 与 390 宽）打开 `/openapi.json`，读取 GET 参数截图；无令牌在浏览器打开查询地址 → 401 JSON。

## 证据文件
- `api-exchanges.json`：全部请求与响应（令牌已遮盖）；`api-checks.json`：62 项比对与结果（全部通过）。
- 按条目拆分：`ac-01-api.json` … `ac-07-api.json`、`q1-api.json`。
- 截图：`ac-07-openapi-raw-{1440,390}.png`、`ac-07-openapi-abnormalOnly-{1440,390}.png`、`ac-06-browser-no-token-{1440,390}.png`。
