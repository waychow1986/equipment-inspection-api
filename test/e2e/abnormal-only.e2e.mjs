// End-to-end test for INT-003 “只看异常” against a deployed service (plan §4).
// Zero dependencies: node:test, node:assert, node:crypto and global fetch only.
// Run: node --test 'test/e2e/*.e2e.mjs'
// Env: AIDH_SERVICE_INSPECTION_API_URL, AIDH_SECRET_QA_MANAGER_TOKEN, AIDH_SECRET_QA_INSPECTOR_1_TOKEN (required),
//      AIDH_SECRET_QA_INVALID_TOKEN (optional). Token values are never printed.
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

const REQUIRED = ['AIDH_SERVICE_INSPECTION_API_URL', 'AIDH_SECRET_QA_MANAGER_TOKEN', 'AIDH_SECRET_QA_INSPECTOR_1_TOKEN'];
const missing = REQUIRED.filter((n) => !process.env[n]);
const BASE = (process.env.AIDH_SERVICE_INSPECTION_API_URL ?? '').replace(/\/+$/, '');
const MANAGER = process.env.AIDH_SECRET_QA_MANAGER_TOKEN ?? '';
const INSPECTOR = process.env.AIDH_SECRET_QA_INSPECTOR_1_TOKEN ?? '';
const INVALID = process.env.AIDH_SECRET_QA_INVALID_TOKEN || randomBytes(32).toString('base64url');

const RUN = `e2e-ao-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
const STORE = `${RUN}-S`;
const DM = `${RUN}-DM`; // mixed normal / abnormal
const DN = `${RUN}-DN`; // only normal
const DO = `${RUN}-DO`; // other device, abnormal
const DE = `${RUN}-DE`; // never submitted
const PATH = '/v1/inspection-records';
const dev = (d) => `?deviceId=${encodeURIComponent(d)}`;

/** Fails (not skips) when the environment is incomplete, naming only the variables. */
function requireEnv() {
  assert.deepEqual(missing, [], `missing required environment variables: ${missing.join(', ')}`);
}

async function request(method, url, token, body) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, headers: res.headers, text, json };
}

const get = (qs, token) => request('GET', `${PATH}${qs}`, token);

async function ok(qs) {
  const r = await get(qs, MANAGER);
  assert.equal(r.status, 200, `GET ${PATH} expected 200, got ${r.status}`);
  assert.match(r.headers.get('content-type') ?? '', /^application\/json/);
  return r.json;
}

async function submit(deviceId, conclusion, note) {
  const r = await request('POST', PATH, INSPECTOR, { deviceId, storeId: STORE, conclusion, ...(note ? { note } : {}) });
  assert.equal(r.status, 201, `submit expected 201, got ${r.status}`);
  return r.json;
}

const created = [];

describe('INT-003 只看异常（测试环境）', () => {
  before(async () => {
    requireEnv();
    // Data is tagged with RUN; records are append-only by product rule (FR-018), so nothing is deleted.
    for (const [c, note] of [
      ['NORMAL', `${RUN}-n1`],
      ['ABNORMAL', `${RUN}-n2`],
      ['NORMAL', undefined],
      ['ABNORMAL', undefined],
      ['ABNORMAL', `${RUN}-n5`],
    ]) {
      created.push(await submit(DM, c, note));
    }
    await submit(DN, 'NORMAL');
    await submit(DN, 'NORMAL', `${RUN}-n7`);
    await submit(DO, 'ABNORMAL', `${RUN}-n8`);
  });

  it('AC-01/AC-03/AC-05 abnormalOnly=true 只返回该设备全部异常记录，从新到旧，字段一致', async () => {
    const all = await ok(dev(DM));
    const abnormal = await ok(`${dev(DM)}&abnormalOnly=true`);
    const expected = created.filter((r) => r.conclusion === 'ABNORMAL').reverse();
    assert.equal(abnormal.records.length, 3);
    assert.deepStrictEqual(abnormal, { deviceId: DM, records: expected });
    assert.deepStrictEqual(
      abnormal.records,
      all.records.filter((r) => r.conclusion === 'ABNORMAL'),
    );
    assert.ok(abnormal.records.every((r) => r.deviceId === DM && r.conclusion === 'ABNORMAL'));
    assert.ok(!JSON.stringify(abnormal).includes(DO));
  });

  it('AC-02 不带、false、FALSE 时返回全部记录，从新到旧', async () => {
    const all = await ok(dev(DM));
    assert.deepStrictEqual(all, { deviceId: DM, records: [...created].reverse() });
    assert.deepStrictEqual(await ok(`${dev(DM)}&abnormalOnly=false`), all);
    assert.deepStrictEqual(await ok(`${dev(DM)}&abnormalOnly=FALSE`), all);
  });

  it('大小写：abnormalOnly=True、TRUE 与 true 返回相同', async () => {
    const t = await ok(`${dev(DM)}&abnormalOnly=true`);
    assert.deepStrictEqual(await ok(`${dev(DM)}&abnormalOnly=True`), t);
    assert.deepStrictEqual(await ok(`${dev(DM)}&abnormalOnly=TRUE`), t);
  });

  it('AC-04 只有正常记录或从无记录的设备返回 200 空列表', async () => {
    assert.deepStrictEqual(await ok(`${dev(DN)}&abnormalOnly=true`), { deviceId: DN, records: [] });
    assert.deepStrictEqual(await ok(`${dev(DE)}&abnormalOnly=true`), { deviceId: DE, records: [] });
  });

  it('Q1 取值不合要求或重复时 400 并指明 abnormalOnly', async () => {
    requireEnv();
    for (const [extra, reason] of [
      ['&abnormalOnly=', 'INVALID_VALUE'],
      ['&abnormalOnly', 'INVALID_VALUE'],
      ['&abnormalOnly=1', 'INVALID_VALUE'],
      ['&abnormalOnly=yes', 'INVALID_VALUE'],
      ['&abnormalOnly=ture', 'INVALID_VALUE'],
      ['&abnormalOnly=true&abnormalOnly=true', 'MULTIPLE_VALUES'],
    ]) {
      const r = await get(`${dev(DM)}${extra}`, MANAGER);
      assert.equal(r.status, 400, `${extra} expected 400, got ${r.status}`);
      assert.deepStrictEqual(r.json, {
        error: { code: 'VALIDATION_FAILED', message: '输入不符合要求', fields: [{ field: 'abnormalOnly', reason }] },
      });
      assert.ok(!r.text.includes('records'));
    }
    const both = await get('?abnormalOnly=yes', MANAGER);
    assert.equal(both.status, 400);
    assert.deepStrictEqual(both.json?.error?.fields, [
      { field: 'deviceId', reason: 'REQUIRED' },
      { field: 'abnormalOnly', reason: 'INVALID_VALUE' },
    ]);
  });

  it('AC-06 无令牌、无效令牌 401，巡检员 403，均不返回记录', async () => {
    requireEnv();
    for (const extra of ['&abnormalOnly=true', '&abnormalOnly=yes']) {
      for (const token of [undefined, INVALID]) {
        const r = await get(`${dev(DM)}${extra}`, token);
        assert.equal(r.status, 401, `expected 401, got ${r.status}`);
        assert.deepStrictEqual(r.json, { error: { code: 'UNAUTHENTICATED', message: '未识别身份' } });
        assert.ok(!r.text.includes(DM));
      }
      const r = await get(`${dev(DM)}${extra}`, INSPECTOR);
      assert.equal(r.status, 403, `expected 403, got ${r.status}`);
      assert.deepStrictEqual(r.json, { error: { code: 'FORBIDDEN', message: '无权执行该操作' } });
      assert.ok(!r.text.includes(DM));
    }
  });

  it('AC-07 /openapi.json 列出 abnormalOnly 及其取值', async () => {
    requireEnv();
    const r = await request('GET', '/openapi.json');
    assert.equal(r.status, 200);
    const params = r.json?.paths?.['/v1/inspection-records']?.get?.parameters ?? [];
    const p = params.find((x) => x.name === 'abnormalOnly');
    assert.ok(p, 'abnormalOnly parameter missing');
    assert.equal(p.in, 'query');
    assert.equal(p.required, false);
    assert.deepStrictEqual(p.schema?.enum, ['true', 'false']);
    assert.match(p.description, /不区分大小写/);
    assert.match(p.description, /400/);
  });
});
