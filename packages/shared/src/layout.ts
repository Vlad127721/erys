import { z } from 'zod';
import { assertNever } from './assert-never.js';
import { widgetMetaSchema } from './widget.js';

/** Columns of the dashboard grid on wide screens. Stored layouts are rows of exactly this many cells. */
export const LAYOUT_COLUMNS = 3;

/**
 * The dashboard layout: rows of `LAYOUT_COLUMNS` cells, each a widget id or `null` (an empty
 * cell). A widget spans several columns by repeating its id in adjacent cells of one row:
 *
 *   [["a", "b", "c"],
 *    ["d", null, null],
 *    ["e", "e", "e"]]
 */
export type LayoutRows = (string | null)[][];

/** Where a widget sits: zero-based row and column, and how many columns it spans. */
export interface Placement {
  id: string;
  row: number;
  col: number;
  span: number;
}

const MAX_ROWS = 500;

/**
 * Valid layout rows: every id occupies adjacent cells of a single row, and no row is entirely
 * empty (`normalizeRows` removes those). Which ids exist is checked by the API, not here.
 */
export const layoutRowsSchema = z
  .array(z.array(z.uuid().nullable()).length(LAYOUT_COLUMNS))
  .max(MAX_ROWS)
  .superRefine((rows, ctx) => {
    const seenIn = new Map<string, number>();
    rows.forEach((row, r) => {
      if (row.every((cell) => cell === null)) {
        ctx.addIssue({ code: 'custom', path: [r], message: 'A row must contain at least one widget' });
      }
      row.forEach((id, c) => {
        if (id === null || row[c - 1] === id) return;
        // The first cell of a run: the id must not appear anywhere before it.
        const previous = seenIn.get(id);
        if (previous !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [r, c],
            message:
              previous === r
                ? `Widget ${id} must occupy adjacent cells`
                : `Widget ${id} appears in rows ${previous} and ${r}; widgets span columns only`,
          });
        }
        seenIn.set(id, r);
      });
    });
  });

export const layoutSchema = z.object({ rows: layoutRowsSchema });
export type Layout = z.infer<typeof layoutSchema>;

export const updateLayoutSchema = layoutSchema.strict();
export type UpdateLayoutRequest = z.infer<typeof updateLayoutSchema>;

/** `GET /api/widgets`: the layout and every widget's metadata, still without chart data. */
export const dashboardSchema = z.object({
  layout: layoutSchema,
  widgets: z.array(widgetMetaSchema),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

/** Widgets in reading order (row by row, left to right), with their cells. */
export function toPlacements(rows: LayoutRows): Placement[] {
  const placements: Placement[] = [];
  rows.forEach((row, r) => {
    row.forEach((id, c) => {
      if (id === null) return;
      const last = placements.at(-1);
      if (last && last.id === id && last.row === r && last.col + last.span === c) last.span += 1;
      else placements.push({ id, row: r, col: c, span: 1 });
    });
  });
  return placements;
}

const emptyRow = (): (string | null)[] => Array.from({ length: LAYOUT_COLUMNS }, () => null);

/** Drops rows without widgets; holes inside a row are kept, because they are intentional. */
export function normalizeRows(rows: LayoutRows): LayoutRows {
  return rows.filter((row) => row.some((cell) => cell !== null));
}

/** Puts a one-column widget into the first empty cell (row by row), or into a new last row. */
export function placeInFirstEmpty(rows: LayoutRows, id: string): LayoutRows {
  const next = rows.map((row) => [...row]);
  for (const row of next) {
    const c = row.indexOf(null);
    if (c !== -1) {
      row[c] = id;
      return next;
    }
  }
  const row = emptyRow();
  row[0] = id;
  return [...next, row];
}

/** Empties the widget's cells and drops rows left without widgets. */
export function removeFromRows(rows: LayoutRows, id: string): LayoutRows {
  return normalizeRows(rows.map((row) => row.map((cell) => (cell === id ? null : cell))));
}

/**
 * Makes valid rows agree with the set of existing widgets: ids of deleted widgets are removed,
 * and widgets missing from the layout are placed in the first empty cells, in the given order.
 * Guards reads against any write that forgot to update the layout, so no widget is ever hidden.
 */
export function reconcile(rows: LayoutRows, widgetIds: readonly string[]): LayoutRows {
  const existing = new Set(widgetIds);
  let next = normalizeRows(rows.map((row) => row.map((cell) => (cell !== null && existing.has(cell) ? cell : null))));
  const placed = new Set(next.flat());
  for (const id of widgetIds) {
    if (!placed.has(id)) next = placeInFirstEmpty(next, id);
  }
  return next;
}

/** Where a dragged widget can be dropped. */
export type LayoutTarget =
  /** The cell under the pointer: an empty cell, or a widget of the same width to swap with. */
  | { kind: 'cell'; row: number; col: number }
  /** A new row inserted before row `row` (`rows.length` appends). */
  | { kind: 'newRow'; row: number };

const findPlacement = (rows: LayoutRows, id: string) => toPlacements(rows).find((p) => p.id === id);

/**
 * Moves a widget, keeping its width. Returns the new rows, or `null` when the move is not
 * allowed (the target is occupied by a widget of another width, there is no room, or nothing
 * would change). Rules are deliberately strict: nothing else is shuffled around to make room.
 */
export function moveWidget(rows: LayoutRows, id: string, target: LayoutTarget): LayoutRows | null {
  const next = applyMove(rows, id, target);
  return next && !sameRows(next, rows) ? next : null;
}

function applyMove(rows: LayoutRows, id: string, target: LayoutTarget): LayoutRows | null {
  const source = findPlacement(rows, id);
  if (!source) return null;
  const next = rows.map((row) => row.map((cell) => (cell === id ? null : cell)));
  const fill = (row: (string | null)[], col: number, span: number, value: string) => {
    for (let c = col; c < col + span; c++) row[c] = value;
  };

  switch (target.kind) {
    case 'newRow': {
      if (target.row < 0 || target.row > rows.length) return null;
      const row = emptyRow();
      fill(row, 0, source.span, id);
      next.splice(target.row, 0, row);
      return normalizeRows(next);
    }
    case 'cell': {
      const row = next[target.row];
      if (!row || target.col < 0 || target.col >= LAYOUT_COLUMNS) return null;
      const occupant = rows[target.row]?.[target.col] ?? null;
      if (occupant === id) return null;

      if (occupant !== null) {
        const other = findPlacement(rows, occupant);
        if (!other || other.span !== source.span) return null;
        fill(row, other.col, other.span, id);
        const sourceRow = next[source.row];
        if (!sourceRow) return null;
        fill(sourceRow, source.col, source.span, occupant);
        return next;
      }

      // Anchor at the target cell, shifted left if the widget would overflow the row.
      const col = Math.min(target.col, LAYOUT_COLUMNS - source.span);
      for (let c = col; c < col + source.span; c++) if (row[c] !== null) return null;
      fill(row, col, source.span, id);
      return normalizeRows(next);
    }
    default:
      return assertNever(target);
  }
}

/**
 * Changes a widget's width. It grows into empty cells on its right, or on its left when the
 * right is full; it shrinks from the right. Returns `null` when there is no room or no change.
 */
export function resizeWidget(rows: LayoutRows, id: string, span: number): LayoutRows | null {
  const source = findPlacement(rows, id);
  if (!source || span === source.span || span < 1 || span > LAYOUT_COLUMNS) return null;
  const row = rows[source.row];
  if (!row) return null;

  const free = (c: number) => row[c] === null || row[c] === id;
  // Shrinking keeps the left edge. Growing keeps it too if it fits, else the closest start that does.
  let start: number | undefined = span < source.span ? source.col : undefined;
  for (let s = source.col; start === undefined && s >= Math.max(0, source.col + source.span - span); s--) {
    if (s + span > LAYOUT_COLUMNS) continue;
    let fits = true;
    for (let c = s; c < s + span; c++) if (!free(c)) fits = false;
    if (fits) {
      start = s;
      break;
    }
  }
  if (start === undefined) return null;

  const next = rows.map((r) => [...r]);
  const target = next[source.row];
  if (!target) return null;
  for (let c = 0; c < LAYOUT_COLUMNS; c++) {
    if (target[c] === id) target[c] = null;
  }
  for (let c = start; c < start + span; c++) target[c] = id;
  return next;
}

const sameRows = (a: LayoutRows, b: LayoutRows) =>
  a.length === b.length && a.every((row, r) => row.every((cell, c) => cell === b[r]?.[c]));
