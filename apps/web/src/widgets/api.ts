import {
  dashboardSchema,
  layoutSchema,
  widgetDataResponseSchema,
  widgetMetaSchema,
  type CreateWidgetRequest,
  type Dashboard,
  type Layout,
  type UpdateLayoutRequest,
  type WidgetDataResponse,
  type WidgetMeta,
} from '@youscan/shared';
import { request, send } from '../api/client';

export const widgetsApi = {
  /** The layout and widget metadata; chart data is fetched per widget. */
  list: (): Promise<Dashboard> => request('/widgets', dashboardSchema),

  saveLayout: (body: UpdateLayoutRequest): Promise<Layout> =>
    request('/layout', layoutSchema, { method: 'PUT', body: JSON.stringify(body) }),

  getData: (id: string, signal?: AbortSignal): Promise<WidgetDataResponse> =>
    request(`/widgets/${id}/data`, widgetDataResponseSchema, { signal }),

  create: (body: CreateWidgetRequest): Promise<WidgetMeta> =>
    request('/widgets', widgetMetaSchema, { method: 'POST', body: JSON.stringify(body) }),

  updateText: (id: string, text: string): Promise<WidgetMeta> =>
    request(`/widgets/${id}/text`, widgetMetaSchema, { method: 'PUT', body: JSON.stringify({ text }) }),

  remove: async (id: string): Promise<void> => {
    await send(`/widgets/${id}`, { method: 'DELETE' });
  },
};
