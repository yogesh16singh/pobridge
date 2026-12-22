import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Loading, Notice } from '../components/ui';
import { ApiError, api } from '../lib/api';
import { when } from '../lib/utils';

type Issue = {
  id: string;
  type: string;
  severity: string;
  status: string;
  expected: unknown;
  actual: unknown;
  suggestedResolution: string;
};

type Run = {
  id: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  posScanned: number;
  omsScanned: number;
  issueCount: number;
  repairsEnqueued: number;
  error: string | null;
  issues: Issue[];
};

export function ReconciliationPage() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['reconciliation'], queryFn: () => api<{ data: Run[] }>('/api/reconciliation/runs') });
  const trigger = useMutation({
    mutationFn: () => api('/api/reconciliation/trigger', { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['reconciliation'] }),
  });
  const repair = useMutation({
    mutationFn: (id: string) => api(`/api/reconciliation/issues/${id}/repair`, { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['reconciliation'] }),
  });
  if (query.isLoading) return <Loading label="Loading reconciliation" />;
  if (query.isError || !query.data) {
    return (
      <ErrorState message={query.error instanceof Error ? query.error.message : 'Reconciliation is unavailable'} onRetry={() => query.refetch()} />
    );
  }
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Reconciliation</h1>
          <p className="text-sm text-muted">Compares marketplace records with OMS responses. Incomplete scans do not repair anything.</p>
        </div>
        <Button onClick={() => trigger.mutate()} disabled={trigger.isPending}>
          {trigger.isPending ? 'Running…' : 'Run reconciliation'}
        </Button>
      </header>
      {trigger.isError ? <ErrorState message={trigger.error instanceof ApiError ? trigger.error.message : 'Run failed'} /> : null}
      {repair.isError ? <ErrorState message={repair.error instanceof ApiError ? repair.error.message : 'Repair failed'} /> : null}
      {query.data.data.length === 0 ? <Notice title="No reconciliation runs">Run a comparison after purchase orders have been discovered.</Notice> : null}
      {query.data.data.map((run) => (
        <Card
          key={run.id}
          title={when(run.startedAt)}
          action={<Badge status={run.status} />}
        >
          <p className="text-sm text-muted">
            Marketplace {run.posScanned} · OMS {run.omsScanned} · issues {run.issueCount} · repairs enqueued {run.repairsEnqueued}
          </p>
          {run.error ? <p className="mt-2 text-sm text-rose-800">{run.error}</p> : null}
          {run.status === 'INCOMPLETE' ? (
            <p className="mt-2 text-sm">This scan did not finish. No automatic repair was applied.</p>
          ) : null}
          <div className="mt-3 space-y-3">
            {run.issues.map((issue) => (
              <article key={issue.id} className="rounded-md border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{issue.type.replaceAll('_', ' ')}</p>
                  <span className="flex gap-2">
                    <Badge status={issue.severity} />
                    <Badge status={issue.status} />
                  </span>
                </div>
                <p className="mt-1 text-sm">{issue.suggestedResolution}</p>
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  <pre className="max-h-40 overflow-auto font-mono text-xs">{JSON.stringify(issue.expected, null, 2)}</pre>
                  <pre className="max-h-40 overflow-auto font-mono text-xs">{JSON.stringify(issue.actual, null, 2)}</pre>
                </div>
                {issue.type === 'MISSING_OMS_ORDER' && issue.status === 'OPEN' && run.status === 'COMPLETE' ? (
                  <Button className="mt-2" size="sm" onClick={() => repair.mutate(issue.id)} disabled={repair.isPending}>
                    Repair through validation
                  </Button>
                ) : null}
              </article>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
