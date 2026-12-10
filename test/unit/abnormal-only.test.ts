import { createHash, randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { parseTokenConfig } from '../../src/auth/token-config.js';
import { createLogger } from '../../src/logger.js';
import type { InspectionRecord, InspectionRepository } from '../../src/inspections/repository.js';
import { validateAbnormalOnly } from '../../src/inspections/validation.js';

const token = () => randomBytes(32).toString('base64url');
const digest = (t: string) => createHash('sha256').update(t).digest('hex');

describe('validateAbnormalOnly (FR-009/FR-010)', () => {
  it.each([
    [{}, false],
    [{ deviceId: 'D' }, false],
    [undefined, false],
    [null, false],
    ['abnormalOnly=true', false],
    [{ abnormalOnly: 'true' }, true],
    [{ abnormalOnly: 'True' }, true],
    [{ abnormalOnly: 'TRUE' }, true],
    [{ abnormalOnly: 'tRuE' }, true],
    [{ abnormalOnly: 'false' }, false],
    [{ abnormalOnly: 'False' }, false],
    [{ abnormalOnly: 'FALSE' }, false],
  ])('accepts %j as %s', (query, value) => {
    expect(validateAbnormalOnly(query)).toEqual({ ok: true, value });
  });

  it.each(['', '1', '0', 'yes', 'no', 'ture', ' true', 'true ', 'on', 'truee', 'ſalse', 'trUE\n', 'truİ'])(
    'rejects %j as INVALID_VALUE',
    (raw) => {
      expect(validateAbnormalOnly({ abnormalOnly: raw })).toEqual({
        ok: false,
        fields: [{ field: 'abnormalOnly', reason: 'INVALID_VALUE' }],
      });
    },
  );

  it.each([[{ abnormalOnly: 1 }], [{ abnormalOnly: true }], [{ abnormalOnly: { a: 'true' } }], [{ abnormalOnly: null }]])(
    'rejects non-string %j as INVALID_VALUE',
    (query) => {
      expect(validateAbnormalOnly(query)).toEqual({
        ok: false,
        fields: [{ field: 'abnormalOnly', reason: 'INVALID_VALUE' }],
      });
    },
  );

  it.each([[['true', 'true']], [['true', 'false']], [['a', '']]])('rejects repeated %j as MULTIPLE_VALUES', (raw) => {
    expect(validateAbnormalOnly({ abnormalOnly: raw })).toEqual({
      ok: false,
      fields: [{ field: 'abnormalOnly', reason: 'MULTIPLE_VALUES' }],
    });
  });
});

describe('GET /v1/inspection-records with abnormalOnly (stub repository)', () => {
  const inspector = token();
  const manager = token();
  const DEVICE = 'DEV-AO';
  const rec = (n: number, conclusion: 'NORMAL' | 'ABNORMAL', deviceId = DEVICE): InspectionRecord => ({
    recordId: `00000000-0000-4000-8000-00000000000${n}`,
    deviceId,
    storeId: 'STORE-AO',
    conclusion,
    note: n % 2 ? `note-${n}` : null,
    inspectorId: 'zhang.san',
    submittedAt: `2026-11-19T08:30:1${n}.000Z`,
  });
  let stored: InspectionRecord[];
  let calls: { deviceId: string; options: unknown }[];
  let logs: string[];
  let app: FastifyInstance;

  beforeEach(async () => {
    stored = [rec(5, 'ABNORMAL'), rec(4, 'NORMAL'), rec(3, 'ABNORMAL'), rec(2, 'NORMAL'), rec(1, 'ABNORMAL', 'OTHER')];
    calls = [];
    logs = [];
    const repository: InspectionRepository = {
      async insert() {
        throw new Error('not used');
      },
      async listByDevice(deviceId, options) {
        calls.push({ deviceId, options });
        return stored.filter(
          (r) => r.deviceId === deviceId && (options?.abnormalOnly !== true || r.conclusion === 'ABNORMAL'),
        );
      },
    };
    app = buildApp({
      tokens: parseTokenConfig(
        JSON.stringify([
          { sha256: digest(inspector), holder: 'zhang.san', role: 'inspector' },
          { sha256: digest(manager), holder: 'wang.wu', role: 'manager' },
        ]),
      ),
      repository,
      healthCheck: async () => true,
      logger: createLogger({
        level: 'debug',
        destination: new Writable({
          write(chunk, _e, cb) {
            logs.push(String(chunk));
            cb();
          },
        }),
      }),
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const query = (headers: Record<string, string>, qs: string) =>
    app.inject({ method: 'GET', url: `/v1/inspection-records${qs}`, headers });

  it('passes abnormalOnly: true to the repository and returns only abnormal records (AC-01/AC-03)', async () => {
    const res = await query(auth(manager), `?deviceId=${DEVICE}&abnormalOnly=true`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.json()).toEqual({ deviceId: DEVICE, records: [stored[0], stored[2]] });
    expect(calls).toEqual([{ deviceId: DEVICE, options: { abnormalOnly: true } }]);
  });

  it.each(['True', 'TRUE', '%54RUE'])('treats abnormalOnly=%s like true', async (v) => {
    const a = await query(auth(manager), `?deviceId=${DEVICE}&abnormalOnly=true`);
    const b = await query(auth(manager), `?deviceId=${DEVICE}&abnormalOnly=${v}`);
    expect(b.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
  });

  it.each(['', '&abnormalOnly=false', '&abnormalOnly=False', '&abnormalOnly=FALSE', '&abnormalonly=true', '&x=1'])(
    'returns all records of the device for %j (AC-02, FR-008, FR-015)',
    async (extra) => {
      const res = await query(auth(manager), `?deviceId=${DEVICE}${extra}`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ deviceId: DEVICE, records: stored.slice(0, 4) });
      expect(calls).toEqual([{ deviceId: DEVICE, options: { abnormalOnly: false } }]);
    },
  );

  it('returns 200 with an empty list when no abnormal record exists (AC-04)', async () => {
    stored = [rec(2, 'NORMAL')];
    const res = await query(auth(manager), `?deviceId=${DEVICE}&abnormalOnly=true`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deviceId: DEVICE, records: [] });
    const never = await query(auth(manager), '?deviceId=NEVER&abnormalOnly=TRUE');
    expect(never.json()).toEqual({ deviceId: 'NEVER', records: [] });
  });

  it.each([
    ['&abnormalOnly=', 'INVALID_VALUE'],
    ['&abnormalOnly', 'INVALID_VALUE'],
    ['&abnormalOnly=1', 'INVALID_VALUE'],
    ['&abnormalOnly=yes', 'INVALID_VALUE'],
    ['&abnormalOnly=ture', 'INVALID_VALUE'],
    ['&abnormalOnly=%20true', 'INVALID_VALUE'],
    ['&abnormalOnly=true&abnormalOnly=true', 'MULTIPLE_VALUES'],
    ['&abnormalOnly=true&abnormalOnly=', 'MULTIPLE_VALUES'],
  ])('returns 400 naming abnormalOnly for %j (Q1, FR-009/FR-010/FR-012)', async (extra, reason) => {
    const res = await query(auth(manager), `?deviceId=${DEVICE}${extra}`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: { code: 'VALIDATION_FAILED', message: '输入不符合要求', fields: [{ field: 'abnormalOnly', reason }] },
    });
    expect(res.body).not.toContain('records');
    expect(calls).toEqual([]);
  });

  it.each([
    ['?abnormalOnly=yes', [{ field: 'deviceId', reason: 'REQUIRED' }, { field: 'abnormalOnly', reason: 'INVALID_VALUE' }]],
    [
      `?deviceId=A&deviceId=B&abnormalOnly=1&abnormalOnly=2`,
      [
        { field: 'deviceId', reason: 'MULTIPLE_VALUES' },
        { field: 'abnormalOnly', reason: 'MULTIPLE_VALUES' },
      ],
    ],
    [`?deviceId=${'d'.repeat(129)}&abnormalOnly=`, [{ field: 'deviceId', reason: 'TOO_LONG' }, { field: 'abnormalOnly', reason: 'INVALID_VALUE' }]],
    ['?deviceId=%20&abnormalOnly=true', [{ field: 'deviceId', reason: 'REQUIRED' }]],
    ['?abnormalOnly=TRUE', [{ field: 'deviceId', reason: 'REQUIRED' }]],
  ])('combines deviceId and abnormalOnly errors for %s (FR-011, FR-013)', async (qs, fields) => {
    const res = await query(auth(manager), qs);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: { code: 'VALIDATION_FAILED', message: '输入不符合要求', fields } });
    expect(calls).toEqual([]);
  });

  it.each(['&abnormalOnly=true', '&abnormalOnly=yes', '&abnormalOnly=true&abnormalOnly=true'])(
    'returns 401/403 before validating abnormalOnly (%s, AC-06)',
    async (extra) => {
      for (const headers of [{}, auth(token())]) {
        const res = await query(headers, `?deviceId=${DEVICE}${extra}`);
        expect(res.statusCode).toBe(401);
        expect(res.headers['www-authenticate']).toBe('Bearer');
        expect(res.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: '未识别身份' } });
      }
      const res = await query(auth(inspector), `?deviceId=${DEVICE}${extra}`);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: { code: 'FORBIDDEN', message: '无权执行该操作' } });
      expect(calls).toEqual([]);
    },
  );

  it('logs neither the device id nor the abnormalOnly raw value (AC-08)', async () => {
    await query(auth(manager), `?deviceId=${DEVICE}&abnormalOnly=true`);
    await query(auth(manager), `?deviceId=${DEVICE}&abnormalOnly=MARKVALUE`);
    await query(auth(inspector), `?deviceId=${DEVICE}&abnormalOnly=true`);
    const all = logs.join('');
    expect(all).toContain('request completed');
    for (const needle of [DEVICE, 'MARKVALUE', 'abnormalOnly=', manager, inspector, 'note-', 'STORE-AO']) {
      expect(all).not.toContain(needle);
    }
  });
});
