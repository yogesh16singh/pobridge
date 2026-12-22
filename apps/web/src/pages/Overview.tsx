import { useQuery } from '@tanstack/react-query';
import { Badge, Card, ErrorState, Loading, Notice, Table } from '../components/ui';
import { api } from '../lib/api';
import { when } from '../lib/utils';

type Overview = {
  posDiscovered: number;
  ordersSynchronized: number;
  missingOmsOrders: number;
  pendingExceptions: number;
  medianProcessingSeconds: number | null;
  recentActivity: Array<{
    id: string;
    action: string;
    entityId: string;
    correlationId: string;
    createdAt: string;
    actorType: string;
  }>;
};

export function OverviewPage() {
  const query = useQuery({ queryKey: ['overview'], queryFn: () => api<Overview>('/api/overview') });
  if (query.isLoading) return <Loading label="Loading overview" />;
  if (query.isError || !query.data) {
    return <ErrorState message={query.error instanceof Error ? query.error.message : 'Overview is unavailable'} onRetry={() => query.refetch()} />;
  }
  const data = query.data;
  const cards = [
    ['POs discovered', String(data.posDiscovered)],
    ['Orders synchronized', String(data.ordersSynchronized)],
    ['Missing OMS orders', String(data.missingOmsOrders)],
    ['Pending exceptions', String(data.pendingExceptions)],
    ['Median processing', data.medianProcessingSeconds === null ? '—' : `${data.medianProcessingSeconds.toFixed(1)}s`],
  ];
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-semibold">Overview</h1>
        <p className="text-sm text-muted">Morning purchase-order control for the active brand.</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {cards.map(([label, value]) => (
          <Card key={label}>
            <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
          </Card>
        ))}
      </div>
      <Card title="Recent activity">
        {data.recentActivity.length === 0 ? (
          <Notice title="No activity yet">Seed purchase orders from Demo Lab to start a run.</Notice>
        ) : (
          <Table>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-2 py-2 font-medium">When</th>
                <th className="px-2 py-2 font-medium">Action</th>
                <th className="px-2 py-2 font-medium">Actor</th>
                <th className="px-2 py-2 font-medium">Correlation</th>
              </tr>
            </thead>
            <tbody>
              {data.recentActivity.map((event) => (
                <tr key={event.id} className="border-b border-line last:border-0">
                  <td className="px-2 py-2 whitespace-nowrap">{when(event.createdAt)}</td>
                  <td className="px-2 py-2">
                    <Badge status={event.action.includes('fail') ? 'FAILED' : 'OPEN'} />{' '}
                    <span className="font-mono text-xs">{event.action}</span>
                  </td>
                  <td className="px-2 py-2">{event.actorType.toLowerCase()}</td>
                  <td className="px-2 py-2 font-mono text-xs">{event.correlationId.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
