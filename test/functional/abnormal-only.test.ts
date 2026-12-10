/* eslint-disable @typescript-eslint/no-explicit-any -- black-box tests walk arbitrary JSON responses */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deriveWriterRole } from '../../src/config.js';
import { dropTestSchema, requireDbEnv, uniqueSchema, withOwner } from '../support/db.js';
import { freePort, makeToken, startService, tokenList, type RunningService } from '../support/service.js';

/** INT-003 “只看异常”：真实服务进程 + 真实 PostgreSQL（AC-01～AC-08）。 */
const schema = uniqueSchema();
const runTag = randomBytes(4).toString('hex');
const dbEnv = requireDbEnv();
const writerRole = deriveWriterRole(dbEnv.AIDH_DEP_INSPECTION_DB_DATABASE as string, schema);

const I1 = makeToken('inspector', `ao-i1.${runTag}`);
const M1 = makeToken('manager', `ao-m1.${runTag}`);
const X = makeToken('manager', `ao-x.${runTag}`); // never configured → invalid token

/** Every content value sent to the service; the AC-08 zero-hit search uses this list. */
const sensitive: string[] = [...[I1, M1, X].flatMap((t) => [t.token, t.sha256, t.holder])];
function mark(prefix: string): string {
  const v = `${prefix}-${runTag}-${randomBytes(3).toString('hex')}`;
  sensitive.push(v);
  return v;
}

const STORE = mark('AS');
const DM = mark('ADM'); // mixed normal/abnormal
const DN = mark('ADN'); // only normal
const DO = mark('ADO'); // other device with abnormal record
const DE = mark('ADE'); // never submitted
/** Raw abnormalOnly values that are rejected; must not appear in logs either. */
const BAD_VALUE = mark('ture');

type Tok = { token: string };
let svc: RunningService;
let output = '';
const created: Record<string, any>[] = [];

async function get(qs: string, token?: Tok) {
  const res = await fetch(`${svc.baseUrl}/v1/inspection-records${qs}`, {
    headers: token ? { authorization: `Bearer ${token.token}` } : {},
  });
  const text = await res.text();
  return { res, text, json: text ? (JSON.parse(text) as Record<string, any>) : undefined };
}

const dev = (d: string) => `?deviceId=${encodeURIComponent(d)}`;

async function ok(qs: string): Promise<Record<string, any>> {
  const r = await get(qs, M1);
  expect(r.res.status).toBe(200);
  expect(r.res.headers.get('content-type')).toMatch(/^application\/json/);
  return r.json as Record<string, any>;
}

async function submit(deviceId: string, conclusion: 'NORMAL' | 'ABNORMAL', note?: string) {
  const res = await fetch(`${svc.baseUrl}/v1/inspection-records`, {
    method: 'POST',
    headers: { authorization: `Bearer ${I1.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceId, storeId: STORE, conclusion, ...(note ? { note } : {}) }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as Record<string, any>;
}

beforeAll(async () => {
  svc = await startService({
    ...dbEnv,
    INSPECTION_DB_SCHEMA: schema,
    PORT: String(await freePort()),
    LOG_LEVEL: 'debug',
    AIDH_SECRET_INSPECTION_ACCESS_TOKENS: tokenList([I1, M1]),
  });
  for (const [c, withNote] of [
    ['NORMAL', true],
    ['ABNORMAL', true],
    ['NORMAL', false],
    ['ABNORMAL', false],
    ['ABNORMAL', true],
  ] as const) {
    created.push(await submit(DM, c, withNote ? mark('AN') : undefined));
  }
  await submit(DN, 'NORMAL');
  await submit(DN, 'NORMAL', mark('AN'));
  await submit(DO, 'ABNORMAL', mark('AN'));
});

afterAll(async () => {
  if (svc) await svc.stop();
  await dropTestSchema(schema, writerRole);
});

describe('INT-003 只看异常', () => {
  it('AC-01/AC-03/AC-05 abnormalOnly=true 只返回该设备全部异常记录，从新到旧，字段与不选时一致', async () => {
    const all = await ok(dev(DM));
    const abnormal = await ok(`${dev(DM)}&abnormalOnly=true`);
    const expected = created.filter((r) => r.conclusion === 'ABNORMAL').reverse();
    expect(abnormal).toEqual({ deviceId: DM, records: expected });
    expect(abnormal.records).toHaveLength(3);
    expect(abnormal.records).toEqual(all.records.filter((r: any) => r.conclusion === 'ABNORMAL'));
    expect(abnormal.records.every((r: any) => r.deviceId === DM && r.conclusion === 'ABNORMAL')).toBe(true);
    expect(abnormal.records[0].submittedAt >= abnormal.records[1].submittedAt).toBe(true);
    expect(Object.keys(abnormal).sort()).toEqual(['deviceId', 'records']);
  });

  it('AC-02 不带、false、False、FALSE 与未知参数时返回全部记录，与改动前形态一致', async () => {
    const all = await ok(dev(DM));
    expect(all).toEqual({ deviceId: DM, records: [...created].reverse() });
    for (const extra of ['&abnormalOnly=false', '&abnormalOnly=False', '&abnormalOnly=FALSE', '&abnormalonly=true', '&x=1']) {
      expect(await ok(`${dev(DM)}${extra}`)).toEqual(all);
    }
  });

  it('spec.accept 例子：abnormalOnly=True / TRUE 与 true 返回相同', async () => {
    const t = await ok(`${dev(DM)}&abnormalOnly=true`);
    expect(await ok(`${dev(DM)}&abnormalOnly=True`)).toEqual(t);
    expect(await ok(`${dev(DM)}&abnormalOnly=TRUE`)).toEqual(t);
  });

  it('AC-04 只有正常记录或从无记录的设备返回 200 空列表', async () => {
    expect(await ok(`${dev(DN)}&abnormalOnly=true`)).toEqual({ deviceId: DN, records: [] });
    expect(await ok(`${dev(DE)}&abnormalOnly=true`)).toEqual({ deviceId: DE, records: [] });
    expect((await ok(dev(DN))).records).toHaveLength(2);
  });

  it('Q1 取值不合要求或重复时 400 并指明 abnormalOnly，不返回记录', async () => {
    for (const [extra, reason] of [
      ['&abnormalOnly=', 'INVALID_VALUE'],
      ['&abnormalOnly', 'INVALID_VALUE'],
      ['&abnormalOnly=1', 'INVALID_VALUE'],
      ['&abnormalOnly=yes', 'INVALID_VALUE'],
      ['&abnormalOnly=ture', 'INVALID_VALUE'],
      [`&abnormalOnly=${BAD_VALUE}`, 'INVALID_VALUE'],
      ['&abnormalOnly=true&abnormalOnly=true', 'MULTIPLE_VALUES'],
    ] as const) {
      const r = await get(`${dev(DM)}${extra}`, M1);
      expect(r.res.status).toBe(400);
      expect(r.json).toEqual({
        error: { code: 'VALIDATION_FAILED', message: '输入不符合要求', fields: [{ field: 'abnormalOnly', reason }] },
      });
      expect(r.text).not.toContain('records');
      expect(r.text).not.toContain(DM);
    }
    const both = await get('?abnormalOnly=yes', M1);
    expect(both.res.status).toBe(400);
    expect(both.json?.error.fields).toEqual([
      { field: 'deviceId', reason: 'REQUIRED' },
      { field: 'abnormalOnly', reason: 'INVALID_VALUE' },
    ]);
    const devOnly = await get('?deviceId=%20&abnormalOnly=true', M1);
    expect(devOnly.json?.error.fields).toEqual([{ field: 'deviceId', reason: 'REQUIRED' }]);
  });

  it('AC-06 无令牌、无效令牌 401，巡检员 403，先于取值检查，均不含记录', async () => {
    for (const extra of ['&abnormalOnly=true', '&abnormalOnly=yes']) {
      for (const token of [undefined, X]) {
        const r = await get(`${dev(DM)}${extra}`, token);
        expect(r.res.status).toBe(401);
        expect(r.res.headers.get('www-authenticate')).toBe('Bearer');
        expect(r.json).toEqual({ error: { code: 'UNAUTHENTICATED', message: '未识别身份' } });
        expect(r.text).not.toContain(DM);
      }
      const r = await get(`${dev(DM)}${extra}`, I1);
      expect(r.res.status).toBe(403);
      expect(r.json).toEqual({ error: { code: 'FORBIDDEN', message: '无权执行该操作' } });
      expect(r.text).not.toContain(DM);
    }
  });

  it('AC-07 运行中服务的 /openapi.json 列出 abnormalOnly 及其取值', async () => {
    const doc = (await (await fetch(`${svc.baseUrl}/openapi.json`)).json()) as Record<string, any>;
    const params = doc.paths['/v1/inspection-records'].get.parameters as any[];
    const p = params.find((x) => x.name === 'abnormalOnly');
    expect(p).toMatchObject({ in: 'query', required: false, schema: { type: 'string', enum: ['true', 'false'] } });
    expect(p.description).toContain('不区分大小写');
  });

  it('AC-08 服务全部输出中令牌、摘要、持有人、记录内容、记录标识与 abnormalOnly 原始取值零命中', async () => {
    const ids = await withOwner(async (c) =>
      (await c.query<{ record_id: string }>(`SELECT record_id FROM ${c.escapeIdentifier(schema)}.inspection_record`)).rows.map(
        (r) => r.record_id,
      ),
    );
    expect(ids.length).toBe(8);
    expect(await svc.stop()).toBe(0);
    output = svc.output();
    expect(output).toContain('request completed');
    const needles = [...sensitive, ...ids, dbEnv.AIDH_DEP_INSPECTION_DB_PASSWORD as string];
    expect(needles.filter((n) => output.includes(n))).toEqual([]);
    for (const n of ['abnormalOnly=', 'deviceId=', 'ABNORMAL', 'NORMAL']) expect(output).not.toContain(n);
  });
});
