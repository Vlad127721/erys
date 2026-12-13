import { ErrorState } from '../components/StatusViews';
import { ThemeToggle } from '../components/ThemeToggle';
import { useDashboard } from '../widgets/queries';
import { CARD } from '../widgets/WidgetCard';
import { CreateWidgetMenu } from './CreateWidgetMenu';
import { DashboardGrid, GRID } from './DashboardGrid';

export function Dashboard() {
  const dashboard = useDashboard();

  return (
    <div className="mx-auto max-w-[1440px] px-4 pt-6 pb-12">
      <header className="mb-5 flex items-start justify-between gap-4">
        <h1 className="m-0 text-[22px] font-semibold">Dashboard</h1>
        <div className="flex items-start gap-3">
          <ThemeToggle />
          <CreateWidgetMenu />
        </div>
      </header>

      <main>
        {dashboard.isPending ? (
          <div className={GRID} aria-busy="true" aria-label="Loading dashboard">
            {[0, 1, 2].map((i) => (
              <div key={i} className={`${CARD} animate-pulse`} />
            ))}
          </div>
        ) : dashboard.isError ? (
          // Without the list there is no grid at all, so this is a page-level error.
          <ErrorState
            title="Couldn’t load the dashboard"
            message={dashboard.error.message}
            onRetry={() => void dashboard.refetch()}
            retrying={dashboard.isFetching}
          />
        ) : dashboard.data.widgets.length === 0 ? (
          <p className="px-4 py-12 text-center text-ink-secondary">No widgets yet. Use “Create widget” to add one.</p>
        ) : (
          <DashboardGrid dashboard={dashboard.data} />
        )}
      </main>
    </div>
  );
}
