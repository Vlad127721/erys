import { layoutRowsSchema, normalizeRows, reconcile, type Layout, type LayoutRows } from '@youscan/shared';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { Logger } from '../http/error-handler.js';

const LAYOUT_ID = 1;

type Db = PrismaClient | Prisma.TransactionClient;

export type ReplaceLayoutResult =
  | { status: 'saved'; layout: Layout }
  /** The rows do not contain exactly the existing widgets. */
  | { status: 'mismatch'; missing: string[]; unknown: string[] };

/**
 * The only place that touches the `dashboard_layout` row. The rows are JSON, so they are
 * validated against the shared schema on every read and write. Ids cannot have a foreign key,
 * so every read is reconciled with the existing widgets: a write that forgot the layout, or two
 * writes that raced, can never hide a widget.
 *
 * Widget writes change the layout in their own transaction: `current` first, then write
 * widgets, then `save`. There is no locking and no versioning; the last save wins.
 */
export class LayoutRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger: Logger = console,
  ) {}

  /** The current layout, with every existing widget placed exactly once. */
  read(): Promise<Layout> {
    return this.current(this.prisma);
  }

  /** Like `read`, inside a transaction (before it writes widgets). */
  async current(db: Db): Promise<Layout> {
    const [row, ids] = await Promise.all([
      db.dashboardLayout.findUnique({ where: { id: LAYOUT_ID }, select: { rows: true } }),
      widgetIds(db),
    ]);
    if (!row) return { rows: reconcile([], ids) };
    const result = layoutRowsSchema.safeParse(row.rows);
    if (result.success) return { rows: reconcile(result.data, ids) };
    // Keep the dashboard usable: fall back to creation order; the next save repairs the row.
    this.logger.error(`Stored dashboard layout is invalid: ${JSON.stringify(result.error.issues)}`);
    return { rows: reconcile([], ids) };
  }

  async save(tx: Prisma.TransactionClient, rows: LayoutRows): Promise<Layout> {
    const valid = layoutRowsSchema.parse(normalizeRows(rows));
    await tx.dashboardLayout.upsert({
      where: { id: LAYOUT_ID },
      create: { id: LAYOUT_ID, rows: valid },
      update: { rows: valid },
    });
    return { rows: valid };
  }

  /** Replaces the whole layout if it places exactly the existing widgets. */
  replace(rows: LayoutRows): Promise<ReplaceLayoutResult> {
    return this.prisma.$transaction(async (tx): Promise<ReplaceLayoutResult> => {
      const existing = new Set(await widgetIds(tx));
      const placed = new Set(rows.flat().filter((id) => id !== null));
      const missing = [...existing].filter((id) => !placed.has(id));
      const unknown = [...placed].filter((id) => !existing.has(id));
      if (missing.length > 0 || unknown.length > 0) return { status: 'mismatch', missing, unknown };

      return { status: 'saved', layout: await this.save(tx, rows) };
    });
  }
}

/** Widget ids in creation order: the order in which unplaced widgets are added to the layout. */
async function widgetIds(db: Db): Promise<string[]> {
  const rows = await db.widget.findMany({ select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  return rows.map((r) => r.id);
}
