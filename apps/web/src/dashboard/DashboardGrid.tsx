import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  LAYOUT_COLUMNS,
  moveWidget,
  resizeWidget,
  toPlacements,
  type Dashboard,
  type LayoutRows,
  type LayoutTarget,
  type Placement,
  type WidgetMeta,
} from '@youscan/shared';
import { useMemo, useState, type CSSProperties } from 'react';
import { InlineError } from '../components/ui';
import { useSaveLayout } from '../widgets/queries';
import { WidgetCard } from '../widgets/WidgetCard';
import { useMediaQuery } from './useMediaQuery';

/** Tailwind's `lg`: the layout matrix applies from here; narrower screens stack widgets. */
const WIDE = '(min-width: 64rem)';

/**
 * Below `lg`, one column in reading order. From `lg`, every element is placed explicitly from
 * CSS variables. Grid rows alternate: odd rows are thin "insert a new row here" drop zones,
 * which also act as the vertical gap; even rows hold widgets.
 */
export const GRID = 'grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-x-4 lg:gap-y-0';
const PLACED = 'lg:[grid-row:var(--row)] lg:[grid-column:var(--col)/span_var(--span)]';

const place = (gridRow: number, col: number, span: number): CSSProperties => ({
  '--row': gridRow,
  '--col': col + 1,
  '--span': span,
});
const widgetRow = (row: number) => row * 2 + 2;
const zoneRow = (row: number) => row * 2 + 1;

const WIDTH_LABELS: Record<number, string> = { 1: 'One column', 2: 'Two columns', 3: 'Full width' };

interface DropTarget {
  key: string;
  target: LayoutTarget;
}

export function DashboardGrid({ dashboard }: { dashboard: Dashboard }) {
  const { layout, widgets } = dashboard;
  const save = useSaveLayout();
  const wide = useMediaQuery(WIDE);
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  const byId = useMemo(() => new Map(widgets.map((w) => [w.id, w])), [widgets]);
  const placements = toPlacements(layout.rows).filter((p) => byId.has(p.id));
  const emptyCells = layout.rows.flatMap((row, r) =>
    row.flatMap((cell, c) => (cell === null ? [{ key: `cell:${r}:${c}`, row: r, col: c }] : [])),
  );
  const zones = Array.from({ length: layout.rows.length + 1 }, (_, r): DropTarget => ({
    key: `row:${r}`,
    target: { kind: 'newRow', row: r },
  }));
  const targets = new Map<string, LayoutTarget>([
    ...emptyCells.map(({ key, row, col }): [string, LayoutTarget] => [key, { kind: 'cell', row, col }]),
    ...zones.map((t): [string, LayoutTarget] => [t.key, t.target]),
    ...placements.map((p): [string, LayoutTarget] => [`widget:${p.id}`, { kind: 'cell', row: p.row, col: p.col }]),
  ]);

  const canDrop = (target: LayoutTarget) => activeId !== null && moveWidget(layout.rows, activeId, target) !== null;
  const editable = wide && !save.isPending;
  const apply = (rows: LayoutRows | null) => {
    if (rows) save.mutate({ rows });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    const target = over ? targets.get(String(over.id)) : undefined;
    if (target) apply(moveWidget(layout.rows, String(active.id), target));
  };

  const active = activeId ? byId.get(activeId) : undefined;

  return (
    <>
      {save.isError && <InlineError>Could not save the layout: {save.error.message}</InlineError>}
      <DndContext
        sensors={sensors}
        onDragStart={({ active: dragged }) => setActiveId(String(dragged.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
        accessibility={{ announcements: announcements(byId) }}
      >
        <div className={GRID}>
          {zones.map(({ key, target }) => (
            <NewRowZone key={key} id={key} gridRow={zoneRow(target.row)} enabled={canDrop(target)} />
          ))}
          {emptyCells.map(({ key, row, col }) => (
            <EmptyCell key={key} id={key} row={row} col={col} enabled={canDrop({ kind: 'cell', row, col })} />
          ))}
          {placements.map((p) => {
            const widget = byId.get(p.id);
            return widget ? (
              <PlacedWidget
                key={p.id}
                widget={widget}
                placement={p}
                rows={layout.rows}
                editable={editable}
                droppable={canDrop({ kind: 'cell', row: p.row, col: p.col })}
                onResize={(span) => apply(resizeWidget(layout.rows, p.id, span))}
              />
            ) : null;
          })}
        </div>
        <DragOverlay>
          {active ? (
            <div className="rounded-xl border border-accent bg-surface px-4 py-3 font-semibold shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
              {active.title}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </>
  );
}

function PlacedWidget({
  widget,
  placement,
  rows,
  editable,
  droppable,
  onResize,
}: {
  widget: WidgetMeta;
  placement: Placement;
  rows: LayoutRows;
  editable: boolean;
  droppable: boolean;
  onResize: (span: number) => void;
}) {
  const drag = useDraggable({ id: widget.id, disabled: !editable });
  const drop = useDroppable({ id: `widget:${widget.id}`, disabled: !droppable });
  const spans = Array.from({ length: LAYOUT_COLUMNS }, (_, i) => i + 1);

  const controls = editable ? (
    <>
      <select
        className="h-8 cursor-pointer rounded-lg border border-hairline bg-surface px-1.5 text-xs text-ink-secondary"
        aria-label={`Width of “${widget.title}”`}
        value={placement.span}
        onChange={(event) => onResize(Number(event.target.value))}
      >
        {spans.map((span) => (
          <option
            key={span}
            value={span}
            disabled={span !== placement.span && resizeWidget(rows, widget.id, span) === null}
          >
            {WIDTH_LABELS[span] ?? `${span} columns`}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="grid size-8 flex-none cursor-grab touch-none place-items-center rounded-lg text-ink-muted hover:bg-page hover:text-ink active:cursor-grabbing"
        aria-label={`Move “${widget.title}”`}
        title="Drag to move"
        {...drag.attributes}
        {...drag.listeners}
      >
        <GripIcon />
      </button>
    </>
  ) : undefined;

  return (
    <div
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      className={`${PLACED} rounded-xl transition-opacity data-[dragging=true]:opacity-40 data-[over=true]:outline-2 data-[over=true]:outline-offset-2 data-[over=true]:outline-accent`}
      style={place(widgetRow(placement.row), placement.col, placement.span)}
      data-dragging={drag.isDragging}
      data-over={drop.isOver}
      data-row={placement.row}
      data-col={placement.col}
      data-span={placement.span}
    >
      <WidgetCard widget={widget} controls={controls} />
    </div>
  );
}

/** An empty cell: invisible, except as a drop target while a widget that fits is dragged. */
function EmptyCell({ id, row, col, enabled }: { id: string; row: number; col: number; enabled: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !enabled });
  return (
    <div
      ref={setNodeRef}
      aria-hidden="true"
      data-testid="empty-cell"
      className={`${PLACED} hidden rounded-xl border-2 border-dashed border-transparent data-[enabled=true]:border-hairline data-[over=true]:border-accent data-[over=true]:bg-accent/10 lg:block`}
      style={place(widgetRow(row), col, 1)}
      data-enabled={enabled}
      data-over={enabled && isOver}
    />
  );
}

/** The gap between two rows; dropping here inserts a new row. */
function NewRowZone({ id, gridRow, enabled }: { id: string; gridRow: number; enabled: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !enabled });
  return (
    <div
      ref={setNodeRef}
      aria-hidden="true"
      className={`${PLACED} hidden h-4 items-center lg:flex`}
      style={place(gridRow, 0, LAYOUT_COLUMNS)}
    >
      <div className="h-1 w-full rounded-full data-[over=true]:bg-accent" data-over={enabled && isOver} />
    </div>
  );
}

/** Screen reader announcements that name widgets and targets instead of internal ids. */
function announcements(byId: Map<string, WidgetMeta>) {
  const title = (id: string | number) => byId.get(String(id))?.title ?? 'widget';
  const describe = (id: string | number) => {
    const key = String(id);
    if (key.startsWith('widget:')) return `over “${title(key.slice('widget:'.length))}”`;
    if (key.startsWith('row:')) return 'between rows';
    return 'over an empty cell';
  };
  return {
    onDragStart: ({ active }: { active: { id: string | number } }) => `Picked up “${title(active.id)}”.`,
    onDragOver: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? `“${title(active.id)}” is ${describe(over.id)}.` : `“${title(active.id)}” is not over a drop target.`,
    onDragEnd: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? `Dropped “${title(active.id)}” ${describe(over.id)}.` : `“${title(active.id)}” was dropped.`,
    onDragCancel: ({ active }: { active: { id: string | number } }) => `Moving “${title(active.id)}” was cancelled.`,
  };
}

function GripIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor">
      {[6, 12, 18].flatMap((y) => [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" />))}
    </svg>
  );
}
