import { widgetElementId } from '../widgets/WidgetCard';

/**
 * Scrolls a widget into view and briefly outlines it. New widgets go into the first empty cell,
 * which may be far from the "Create widget" button.
 */
export function revealWidget(id: string): void {
  // After React has rendered the refetched dashboard.
  requestAnimationFrame(() => {
    const element = document.getElementById(widgetElementId(id));
    if (!element) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    if (reduceMotion) return;
    element.animate?.(
      [{ boxShadow: '0 0 0 3px var(--accent)' }, { boxShadow: '0 0 0 3px transparent' }],
      { duration: 1600, easing: 'ease-out' },
    );
  });
}
