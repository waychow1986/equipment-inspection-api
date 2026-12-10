import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deriveWriterRole, type DbConfig } from '../../src/config.js';
import { runMigrations } from '../../src/db/migrate.js';
import { createWriterPool } from '../../src/db/pool.js';
import { createPgRepository, type InspectionRecord, type InspectionRepository } from '../../src/inspections/repository.js';
import { createLogger } from '../../src/logger.js';
import { dropTestSchema, ownerClientConfig, uniqueSchema, withOwner } from '../support/db.js';

const schema = uniqueSchema();
let db: DbConfig;
let writerRole: string;
let pool: pg.Pool;
let repo: InspectionRepository;

const silentLogger = () =>
  createLogger({
    level: 'debug',
    destination: new Writable({
      write(_c, _e, cb) {
        cb();
      },
    }),
  });

beforeAll(async () => {
  const cfg = ownerClientConfig();
  db = {
    host: cfg.host as string,
    port: cfg.port as number,
    database: cfg.database as string,
    user: cfg.user as string,
    password: cfg.password as string,
    sslMode: (process.env.AIDH_DEP_INSPECTION_DB_SSLMODE as DbConfig['sslMode'] | undefined) ?? 'disable',
  };
  writerRole = deriveWriterRole(db.database, schema);
  await runMigrations({ db, schema, writerRole, logger: silentLogger() });
  pool = createWriterPool({ db, writerRole, max: 2, logger: silentLogger() });
  repo = createPgRepository(pool, schema);
});

afterAll(async () => {
  await pool?.end();
  await dropTestSchema(schema, writerRole);
});

const base = { storeId: 'IT-STORE-AO', note: null, inspectorId: 'it.ao' };

async function add(deviceId: string, conclusion: 'NORMAL' | 'ABNORMAL', note: string | null = null): Promise<InspectionRecord> {
  return repo.insert({ ...base, recordId: randomUUID(), deviceId, conclusion, note });
}

describe('listByDevice with abnormalOnly (INT-003)', () => {
  it('returns exactly the device abnormal records, newest first, equal to the abnormal subsequence of the full list', async () => {
    const device = `IT-AO-${randomUUID()}`;
    const other = `IT-AO-OTHER-${randomUUID()}`;
    const n1 = await add(device, 'NORMAL');
    const a1 = await add(device, 'ABNORMAL', '异响');
    await add(other, 'ABNORMAL');
    const n2 = await add(device, 'NORMAL', '正常');
    const a2 = await add(device, 'ABNORMAL');
    const a3 = await add(device, 'ABNORMAL', '漏水');

    const all = await repo.listByDevice(device);
    expect(all).toEqual([a3, a2, n2, a1, n1]);

    const abnormal = await repo.listByDevice(device, { abnormalOnly: true });
    expect(abnormal).toEqual([a3, a2, a1]);
    // invariant 1: abnormal-only result is the ABNORMAL subsequence of the unfiltered result, field-for-field
    expect(abnormal).toEqual(all.filter((r) => r.conclusion === 'ABNORMAL'));
    expect(abnormal.every((r) => r.deviceId === device)).toBe(true);
  });

  it('returns the same as before when the option is absent or false (AC-02)', async () => {
    const device = `IT-AO-ALL-${randomUUID()}`;
    const n = await add(device, 'NORMAL');
    const a = await add(device, 'ABNORMAL');
    expect(await repo.listByDevice(device)).toEqual([a, n]);
    expect(await repo.listByDevice(device, {})).toEqual([a, n]);
    expect(await repo.listByDevice(device, { abnormalOnly: false })).toEqual([a, n]);
  });

  it('returns an empty list for a device with only normal records or without records (AC-04)', async () => {
    const device = `IT-AO-N-${randomUUID()}`;
    await add(device, 'NORMAL');
    await add(device, 'NORMAL');
    expect(await repo.listByDevice(device, { abnormalOnly: true })).toEqual([]);
    expect(await repo.listByDevice(`IT-AO-NONE-${randomUUID()}`, { abnormalOnly: true })).toEqual([]);
  });

  it('does not return abnormal records of other devices (AC-05)', async () => {
    const device = `IT-AO-X-${randomUUID()}`;
    await add(`${device}-OTHER`, 'ABNORMAL');
    await add(device.toUpperCase(), 'ABNORMAL'); // uuid is lower-case hex, so this differs only in case
    const mine = await add(device, 'ABNORMAL');
    expect(await repo.listByDevice(device, { abnormalOnly: true })).toEqual([mine]);
    expect(await repo.listByDevice(`${device.slice(0, -2)}%`, { abnormalOnly: true })).toEqual([]);
  });

  it('orders abnormal records with identical submission times by insertion order, latest first (AC-03)', async () => {
    const device = `IT-AO-TIE-${randomUUID()}`;
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const conclusions = ['ABNORMAL', 'NORMAL', 'ABNORMAL', 'ABNORMAL'];
    await withOwner(async (c) => {
      const t = `${c.escapeIdentifier(schema)}.inspection_record`;
      for (const [i, id] of ids.slice(0, 4).entries()) {
        await c.query(
          `INSERT INTO ${t} (record_id, device_id, store_id, conclusion, note, inspector_id, submitted_at)
           VALUES ($1, $2, 'S', $3, NULL, 'h', '2026-11-19T09:00:00.001Z')`,
          [id, device, conclusions[i]],
        );
      }
      await c.query(
        `INSERT INTO ${t} (record_id, device_id, store_id, conclusion, note, inspector_id, submitted_at)
         VALUES ($1, $2, 'S', 'ABNORMAL', NULL, 'h', '2026-11-19T10:00:00.000Z')`,
        [ids[4], device],
      );
    });
    const list = await repo.listByDevice(device, { abnormalOnly: true });
    expect(list.map((r) => r.recordId)).toEqual([ids[4], ids[3], ids[2], ids[0]]);
    expect(list[0]?.submittedAt).toBe('2026-11-19T10:00:00.000Z');
    expect(list[1]?.submittedAt).toBe('2026-11-19T09:00:00.001Z');
    const all = await repo.listByDevice(device);
    expect(list).toEqual(all.filter((r) => r.conclusion === 'ABNORMAL'));
  });
});
