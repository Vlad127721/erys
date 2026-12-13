import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LayoutRows, WidgetMeta } from '@youscan/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from './Dashboard';

const meta = (id: string, type: WidgetMeta['type'], title: string): WidgetMeta => ({
  id,
  type,
  title,
  updatedAt: '2026-01-01T00:00:00.000Z',
});

/** The list response: widgets in a layout of rows of three, unless `rows` is given. */
const dashboard = (widgets: WidgetMeta[], rows?: LayoutRows) => {
  const ids = widgets.map((w) => w.id);
  const chunked = Array.from({ length: Math.ceil(ids.length / 3) }, (_, r) =>
    [0, 1, 2].map((c) => ids[r * 3 + c] ?? null),
  );
  return { widgets, layout: { rows: rows ?? chunked } };
};

const IDS = {
  text: '11111111-1111-4111-8111-111111111111',
  broken: '22222222-2222-4222-8222-222222222222',
  slow: '33333333-3333-4333-8333-333333333333',
};

const json = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

type Route = (init?: RequestInit) => Promise<Response>;

function mockApi(routes: Record<string, Route>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = String(input);
    const key = `${init?.method ?? 'GET'} ${url.slice(url.indexOf('/api'))}`;
    const route = routes[key];
    return route ? route(init) : json(404, { message: `No mock for ${key}` });
  });
}

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Dashboard />
    </QueryClientProvider>,
  );
}

const card = (title: string) => screen.getByRole('article', { name: title });

describe('Dashboard', () => {
  let text: string;

  beforeEach(() => {
    text = 'Hello';
  });
  afterEach(() => vi.restoreAllMocks());

  it('isolates loading and error states per widget', async () => {
    let failBroken = true;
    mockApi({
      'GET /api/widgets': () =>
        json(200, dashboard([meta(IDS.text, 'TEXT', 'Note'), meta(IDS.broken, 'PIE', 'Broken'), meta(IDS.slow, 'BAR', 'Slow')])),
      [`GET /api/widgets/${IDS.text}/data`]: () => json(200, { id: IDS.text, type: 'TEXT', data: { text } }),
      [`GET /api/widgets/${IDS.broken}/data`]: () =>
        failBroken
          ? json(500, { message: 'Widget data is corrupted' })
          : json(200, { id: IDS.broken, type: 'PIE', data: { slices: [{ name: 'A', value: 1 }] } }),
      [`GET /api/widgets/${IDS.slow}/data`]: () => new Promise(() => {}),
    });

    renderDashboard();

    expect(await within(await screen.findByRole('article', { name: 'Note' })).findByText('Hello')).toBeInTheDocument();
    expect(await within(card('Broken')).findByText('Widget data is corrupted')).toBeInTheDocument();
    expect(within(card('Slow')).getByRole('status')).toBeInTheDocument();

    failBroken = false;
    await userEvent.click(within(card('Broken')).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(card('Broken')).queryByRole('alert')).not.toBeInTheDocument());
    expect(within(card('Slow')).getByRole('status')).toBeInTheDocument();
  });

  it('shows a page-level error with retry when the widget list fails', async () => {
    let fail = true;
    mockApi({ 'GET /api/widgets': () => (fail ? json(503, { message: 'Down' }) : json(200, dashboard([]))) });

    renderDashboard();

    expect(await screen.findByText('Couldn’t load the dashboard')).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/No widgets yet/)).toBeInTheDocument();
  });

  it('edits text and keeps the draft when saving fails', async () => {
    let failSave = true;
    mockApi({
      'GET /api/widgets': () => json(200, dashboard([meta(IDS.text, 'TEXT', 'Note')])),
      [`GET /api/widgets/${IDS.text}/data`]: () => json(200, { id: IDS.text, type: 'TEXT', data: { text } }),
      [`PUT /api/widgets/${IDS.text}/text`]: (init) => {
        if (failSave) return json(500, { message: 'Boom' });
        text = (JSON.parse(String(init?.body)) as { text: string }).text;
        return json(200, meta(IDS.text, 'TEXT', 'Note'));
      },
    });

    renderDashboard();
    const note = await screen.findByRole('article', { name: 'Note' });
    await userEvent.click(await within(note).findByRole('button', { name: 'Edit' }));
    const input = within(note).getByRole('textbox');
    await userEvent.clear(input);
    await userEvent.type(input, 'Updated');
    await userEvent.click(within(note).getByRole('button', { name: 'Save' }));

    expect(await within(note).findByText('Could not save: Boom')).toBeInTheDocument();
    expect(within(note).getByRole('textbox')).toHaveValue('Updated');

    failSave = false;
    await userEvent.click(within(note).getByRole('button', { name: 'Save' }));
    expect(await within(note).findByText('Updated')).toBeInTheDocument();
    expect(within(note).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('filters only the clicked chart and clears on a second click', async () => {
    const PIE = '44444444-4444-4444-8444-444444444444';
    const STACKED = '55555555-5555-4555-8555-555555555555';
    mockApi({
      'GET /api/widgets': () => json(200, dashboard([meta(PIE, 'PIE', 'Share'), meta(STACKED, 'STACKED_BAR', 'Sentiment')])),
      [`GET /api/widgets/${PIE}/data`]: () =>
        json(200, { id: PIE, type: 'PIE', data: { slices: [{ name: 'A', value: 1 }, { name: 'B', value: 2 }] } }),
      [`GET /api/widgets/${STACKED}/data`]: () =>
        json(200, {
          id: STACKED,
          type: 'STACKED_BAR',
          data: {
            xAxis: 'category',
            categories: ['A', 'B'],
            series: [
              { name: 'Positive', values: [5, 6] },
              { name: 'Negative', values: [1, 2] },
            ],
          },
        }),
    });

    renderDashboard();
    const pie = await screen.findByRole('article', { name: 'Share' });
    const stacked = await screen.findByRole('article', { name: 'Sentiment' });
    const legendItem = async (card: HTMLElement, name: string) => within(card).findByRole('button', { name });

    await userEvent.click(await legendItem(pie, 'B'));
    expect(await legendItem(pie, 'B')).toHaveAttribute('aria-pressed', 'true');
    expect(await legendItem(pie, 'A')).toHaveAttribute('data-muted', 'true');
    expect(await legendItem(stacked, 'Positive')).toHaveAttribute('data-muted', 'false');

    // Each chart keeps its own filter.
    await userEvent.click(await legendItem(stacked, 'Positive'));
    expect(await legendItem(stacked, 'Negative')).toHaveAttribute('data-muted', 'true');
    expect(await legendItem(pie, 'B')).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(await legendItem(pie, 'B'));
    expect(await legendItem(pie, 'B')).toHaveAttribute('aria-pressed', 'false');
    expect(await legendItem(pie, 'A')).toHaveAttribute('data-muted', 'false');
    expect(await legendItem(stacked, 'Positive')).toHaveAttribute('aria-pressed', 'true');
  });

  describe('layout', () => {
    const N = [
      '66666666-6666-4666-8666-666666666661',
      '66666666-6666-4666-8666-666666666662',
      '66666666-6666-4666-8666-666666666663',
      '66666666-6666-4666-8666-666666666664',
      '66666666-6666-4666-8666-666666666665',
    ] as const;
    const [A, B, C, D, E] = N;
    const widgets = N.map((id, i) => meta(id, 'TEXT', `W${i + 1}`));
    const textRoutes = Object.fromEntries(
      N.map((id): [string, Route] => [`GET /api/widgets/${id}/data`, () => json(200, { id, type: 'TEXT', data: { text } })]),
    );
    const placement = (title: string) => {
      const cell = card(title).parentElement;
      return [cell?.dataset['row'], cell?.dataset['col'], cell?.dataset['span']].map(Number);
    };
    const setWide = (wide: boolean) =>
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: wide && query.includes('min-width'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      }));
    afterEach(() => setWide(false));

    it('places widgets from the matrix: holes stay empty and repeated ids span columns', async () => {
      mockApi({
        ...textRoutes,
        'GET /api/widgets': () => json(200, dashboard(widgets, [[A, B, C], [D, null, null], [E, E, E]])),
      });

      renderDashboard();
      await screen.findByRole('article', { name: 'W5' });

      expect(placement('W1')).toEqual([0, 0, 1]);
      expect(placement('W3')).toEqual([0, 2, 1]);
      expect(placement('W4')).toEqual([1, 0, 1]);
      expect(placement('W5')).toEqual([2, 0, 3]);
      expect(screen.getAllByTestId('empty-cell')).toHaveLength(2);
      // Reading order, which is also the stacking order on narrow screens.
      expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-labelledby'))).toEqual(
        N.map((id) => `title-${id}`),
      );
    });

    it('saves a new width, and rolls it back when saving fails', async () => {
      setWide(true);
      let failSave = true;
      const saved: unknown[] = [];
      mockApi({
        ...textRoutes,
        'GET /api/widgets': () => json(200, dashboard([widgets[0]!, widgets[1]!], [[A, null, null], [B, null, null]])),
        'PUT /api/layout': (init) => {
          saved.push(JSON.parse(String(init?.body)));
          return failSave ? json(500, { message: 'Boom' }) : json(200, { rows: [[A, A, A], [B, null, null]] });
        },
      });

      renderDashboard();
      const width = await within(await screen.findByRole('article', { name: 'W1' })).findByRole('combobox', {
        name: 'Width of “W1”',
      });

      await userEvent.selectOptions(width, 'Full width');
      expect(await screen.findByText('Could not save the layout: Boom')).toBeInTheDocument();
      await waitFor(() => expect(placement('W1')).toEqual([0, 0, 1]));
      expect(saved).toEqual([{ rows: [[A, A, A], [B, null, null]] }]);

      failSave = false;
      await userEvent.selectOptions(within(card('W1')).getByRole('combobox'), 'Full width');
      await waitFor(() => expect(placement('W1')).toEqual([0, 0, 3]));
      expect(screen.queryByText(/Could not save the layout/)).not.toBeInTheDocument();
    });

    it('offers only widths that fit next to other widgets', async () => {
      setWide(true);
      mockApi({ ...textRoutes, 'GET /api/widgets': () => json(200, dashboard([widgets[0]!, widgets[1]!], [[A, B, null]])) });

      renderDashboard();
      const width = await within(await screen.findByRole('article', { name: 'W1' })).findByRole('combobox');
      expect(within(width).getByRole('option', { name: 'Full width' })).toBeDisabled();
      expect(within(card('W2')).getByRole('option', { name: 'Two columns' })).toBeEnabled();
    });

    it('has no layout controls on narrow screens', async () => {
      mockApi({ ...textRoutes, 'GET /api/widgets': () => json(200, dashboard([widgets[0]!])) });

      renderDashboard();
      await screen.findByRole('article', { name: 'W1' });
      expect(within(card('W1')).queryByRole('button', { name: 'Move “W1”' })).not.toBeInTheDocument();
    });
  });
});
