import {
  layoutRowsSchema,
  moveWidget,
  placeInFirstEmpty,
  reconcile,
  removeFromRows,
  resizeWidget,
  toPlacements,
  type LayoutRows,
} from '@youscan/shared';
import { describe, expect, it } from 'vitest';

// Valid v4 UUIDs, so the rows also pass `layoutRowsSchema`.
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const [A, B, C, D, E] = [1, 2, 3, 4, 5].map(id) as [string, string, string, string, string];

describe('layoutRowsSchema', () => {
  it('accepts holes and widgets spanning columns', () => {
    expect(layoutRowsSchema.safeParse([[A, B, C], [D, null, null], [E, E, E]]).success).toBe(true);
  });

  it.each([
    ['cells that are not adjacent', [[A, B, A]]],
    ['a widget in two rows', [[A, null, null], [A, null, null]]],
    ['a row that is too short', [[A, B]]],
    ['a row without widgets', [[A, null, null], [null, null, null]]],
    ['an id that is not a uuid', [['a', null, null]]],
  ])('rejects %s', (_case, rows) => {
    expect(layoutRowsSchema.safeParse(rows).success).toBe(false);
  });
});

describe('toPlacements', () => {
  it('lists widgets in reading order with their spans', () => {
    expect(toPlacements([[A, B, C], [D, null, null], [E, E, E]])).toEqual([
      { id: A, row: 0, col: 0, span: 1 },
      { id: B, row: 0, col: 1, span: 1 },
      { id: C, row: 0, col: 2, span: 1 },
      { id: D, row: 1, col: 0, span: 1 },
      { id: E, row: 2, col: 0, span: 3 },
    ]);
  });
});

describe('placeInFirstEmpty', () => {
  it('fills the first hole, row by row', () => {
    expect(placeInFirstEmpty([[A, null, B], [C, null, null]], D)).toEqual([[A, D, B], [C, null, null]]);
  });

  it('adds a row when the layout is full', () => {
    expect(placeInFirstEmpty([[A, B, C]], D)).toEqual([[A, B, C], [D, null, null]]);
    expect(placeInFirstEmpty([], A)).toEqual([[A, null, null]]);
  });
});

describe('removeFromRows', () => {
  it('empties all cells of the widget and drops empty rows', () => {
    expect(removeFromRows([[A, null, null], [B, B, C]], B)).toEqual([[A, null, null], [null, null, C]]);
    expect(removeFromRows([[A, null, null], [B, B, B]], B)).toEqual([[A, null, null]]);
  });
});

describe('reconcile', () => {
  it('removes unknown ids and places missing widgets in the given order', () => {
    expect(reconcile([[A, E, null]], [A, B, C])).toEqual([[A, B, C]]);
    expect(reconcile([[E, E, A]], [A, B])).toEqual([[B, null, A]]);
  });

  it('leaves a consistent layout unchanged', () => {
    const rows: LayoutRows = [[A, null, B], [C, C, C]];
    expect(reconcile(rows, [C, B, A])).toEqual(rows);
  });
});

describe('moveWidget', () => {
  const rows: LayoutRows = [[A, B, null], [C, C, null], [D, D, D]];

  it('moves a widget into an empty cell', () => {
    expect(moveWidget(rows, A, { kind: 'cell', row: 0, col: 2 })).toEqual([[null, B, A], [C, C, null], [D, D, D]]);
  });

  it('shifts a wide widget left so it fits the row', () => {
    expect(moveWidget([[A, null, null], [C, C, B]], C, { kind: 'cell', row: 0, col: 2 })).toEqual([
      [A, C, C],
      [null, null, B],
    ]);
  });

  it('swaps widgets of the same width', () => {
    expect(moveWidget(rows, A, { kind: 'cell', row: 0, col: 1 })).toEqual([[B, A, null], [C, C, null], [D, D, D]]);
  });

  it('refuses a widget of another width, a cell without room, or a move that changes nothing', () => {
    expect(moveWidget(rows, A, { kind: 'cell', row: 2, col: 0 })).toBeNull();
    expect(moveWidget(rows, C, { kind: 'cell', row: 0, col: 2 })).toBeNull();
    expect(moveWidget(rows, A, { kind: 'cell', row: 0, col: 0 })).toBeNull();
    expect(moveWidget(rows, A, { kind: 'cell', row: 5, col: 0 })).toBeNull();
  });

  it('inserts a new row and drops the row it leaves empty', () => {
    expect(moveWidget(rows, D, { kind: 'newRow', row: 0 })).toEqual([[D, D, D], [A, B, null], [C, C, null]]);
    expect(moveWidget(rows, C, { kind: 'newRow', row: 3 })).toEqual([[A, B, null], [D, D, D], [C, C, null]]);
    // Its own row, emptied and recreated in the same place: nothing changes.
    expect(moveWidget(rows, C, { kind: 'newRow', row: 1 })).toBeNull();
  });
});

describe('resizeWidget', () => {
  it('grows to the right, or to the left when the right is taken', () => {
    expect(resizeWidget([[A, null, null]], A, 3)).toEqual([[A, A, A]]);
    expect(resizeWidget([[null, A, B]], A, 2)).toEqual([[A, A, B]]);
  });

  it('shrinks from the right', () => {
    expect(resizeWidget([[A, A, A]], A, 1)).toEqual([[A, null, null]]);
  });

  it('refuses when there is no room or nothing changes', () => {
    expect(resizeWidget([[A, B, null]], A, 3)).toBeNull();
    expect(resizeWidget([[A, null, null]], A, 1)).toBeNull();
    expect(resizeWidget([[A, null, null]], A, 4)).toBeNull();
  });
});
