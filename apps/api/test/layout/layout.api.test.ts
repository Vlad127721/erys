import { randomUUID } from 'node:crypto';
import { layoutSchema, type LayoutRows } from '@youscan/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createTestApp, describeWithDb, resetDb, type TestApp } from '../db.js';

describeWithDb('Layout API (Postgres)', () => {
  let test: TestApp;
  let prisma: PrismaClient;
  const api = () => request(test.app);

  beforeAll(() => {
    test = createTestApp();
    prisma = test.prisma;
  });
  afterAll(() => test.close());
  beforeEach(() => resetDb(prisma));

  const create = async (type = 'TEXT'): Promise<string> =>
    (await api().post('/api/widgets').send({ type }).expect(201)).body.id;
  const layout = async () => layoutSchema.parse((await api().get('/api/widgets').expect(200)).body.layout);
  const put = (rows: LayoutRows) => api().put('/api/layout').send({ rows });

  it('places new widgets in the first empty cell', async () => {
    const [a, b, c, d] = [await create(), await create(), await create(), await create()];
    expect((await layout()).rows).toEqual([
      [a, b, c],
      [d, null, null],
    ]);

    await put([
      [a, null, c],
      [d, b, b],
    ]).expect(200);
    const e = await create();

    expect((await layout()).rows).toEqual([
      [a, e, c],
      [d, b, b],
    ]);
  });

  it('empties the cells of a deleted widget and drops rows left empty', async () => {
    const [a, b, c, d] = [await create(), await create(), await create(), await create()];
    await api().delete(`/api/widgets/${b}`).expect(204);
    expect((await layout()).rows).toEqual([
      [a, null, c],
      [d, null, null],
    ]);

    await api().delete(`/api/widgets/${d}`).expect(204);
    expect((await layout()).rows).toEqual([[a, null, c]]);
  });

  it('saves a layout with holes and full-width widgets', async () => {
    const [a, b, c, d, e] = [await create(), await create(), await create(), await create(), await create()];
    const rows = [
      [a, b, c],
      [d, null, null],
      [e, e, e],
    ];

    const { body } = await put(rows).expect(200);

    expect(body).toEqual({ rows });
    expect(await layout()).toEqual(body);
  });

  it('keeps the last saved layout', async () => {
    const [a, b] = [await create(), await create()];
    await put([[b, a, null]]).expect(200);
    await put([[a, null, b]]).expect(200);
    expect((await layout()).rows).toEqual([[a, null, b]]);
  });

  it('rejects rows that miss a widget or name an unknown one with 422', async () => {
    const [a, b] = [await create(), await create()];
    const unknown = randomUUID();

    const { body } = await put([[a, unknown, null]]).expect(422);
    expect(body.issues).toEqual({ missing: [b], unknown: [unknown] });
  });

  it.each([
    ['split widget', (a: string, b: string) => [[a, b, a]]],
    ['widget in two rows', (a: string, b: string) => [[a, b, null], [a, null, null]]],
    ['wrong row length', (a: string, b: string) => [[a, b]]],
    ['empty row', (a: string, b: string) => [[a, b, null], [null, null, null]]],
  ] as const)('rejects an invalid matrix (%s) with 400', async (_case, rows) => {
    const [a, b] = [await create(), await create()];
    await put(rows(a, b)).expect(400);
  });

  it('rejects unknown fields with 400', async () => {
    const a = await create();
    await api().put('/api/layout').send({ version: 1, rows: [[a, null, null]] }).expect(400);
  });

  // Without locking, concurrent creates may overwrite each other's placement; reading the
  // layout reconciles it with the widgets, so each one still appears exactly once.
  it('places every concurrently created widget exactly once', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, () => create()));

    const placed = (await layout()).rows.flat();
    expect(placed).toHaveLength(6);
    expect(new Set(placed)).toEqual(new Set(ids));
  });

  it('serves a usable layout when the stored one is corrupted', async () => {
    const error = vi.spyOn(test.logger, 'error');
    const [a, b] = [await create(), await create()];
    await prisma.dashboardLayout.update({ where: { id: 1 }, data: { rows: [[a, 'oops']] } });

    expect((await layout()).rows).toEqual([[a, b, null]]);
    expect(error).toHaveBeenCalled();
  });
});
