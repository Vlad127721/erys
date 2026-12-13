import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { removeFromRows, type Dashboard, type UpdateLayoutRequest, type WidgetType } from '@youscan/shared';
import { widgetsApi } from './api';

export const widgetKeys = {
  list: ['widgets'] as const,
  data: (id: string) => ['widgets', id, 'data'] as const,
};

/** Dashboard layout and widget metadata only. */
export function useDashboard() {
  return useQuery({ queryKey: widgetKeys.list, queryFn: widgetsApi.list });
}

/** Each widget loads its own data, so it loads, fails and retries independently. */
export function useWidgetData(id: string) {
  return useQuery({
    queryKey: widgetKeys.data(id),
    queryFn: ({ signal }) => widgetsApi.getData(id, signal),
  });
}

const updateDashboard = (client: QueryClient, update: (dashboard: Dashboard) => Dashboard) =>
  client.setQueryData<Dashboard>(widgetKeys.list, (dashboard) => dashboard && update(dashboard));

// `exact`: the list key is a prefix of every widget's data key, which must not refetch.
const refetchDashboard = (client: QueryClient) => client.invalidateQueries({ queryKey: widgetKeys.list, exact: true });

/** The server decides where a new widget goes, so the dashboard is refetched before this resolves. */
export function useCreateWidget() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (type: WidgetType) => widgetsApi.create({ type }),
    onSuccess: () => refetchDashboard(client),
  });
}

export function useDeleteWidget(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => widgetsApi.remove(id),
    onSuccess: () => {
      updateDashboard(client, ({ widgets, layout }) => ({
        widgets: widgets.filter((w) => w.id !== id),
        layout: { ...layout, rows: removeFromRows(layout.rows, id) },
      }));
      client.removeQueries({ queryKey: widgetKeys.data(id) });
    },
  });
}

export function useUpdateText(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => widgetsApi.updateText(id, text),
    onSuccess: (widget, text) => {
      client.setQueryData(widgetKeys.data(id), { id, type: 'TEXT', data: { text } });
      updateDashboard(client, (dashboard) => ({
        ...dashboard,
        widgets: dashboard.widgets.map((w) => (w.id === id ? widget : w)),
      }));
    },
  });
}

/**
 * Saves the whole layout (the last save wins). The new rows show immediately; on failure they
 * roll back and the dashboard is refetched.
 */
export function useSaveLayout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateLayoutRequest) => widgetsApi.saveLayout(body),
    onMutate: async ({ rows }) => {
      await client.cancelQueries({ queryKey: widgetKeys.list, exact: true });
      const previous = client.getQueryData<Dashboard>(widgetKeys.list);
      updateDashboard(client, (dashboard) => ({ ...dashboard, layout: { rows } }));
      return { previous };
    },
    onError: (_error, _body, context) => {
      if (context?.previous) client.setQueryData(widgetKeys.list, context.previous);
      void refetchDashboard(client);
    },
    onSuccess: (layout) => updateDashboard(client, (dashboard) => ({ ...dashboard, layout })),
  });
}
