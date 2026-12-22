import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorState, Loading, Notice, Select } from '../components/ui';
import { ApiError, api } from '../lib/api';
import { when } from '../lib/utils';

type Integration = {
  id: string;
  name: string;
  kind: string;
  provider: string;
  mode: 'SHADOW' | 'ACTIVE' | 'PAUSED';
  health: string;
  baseUrl: string;
  lastHealthAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
};

type History = {
  checkpoint: { watermark: string; updatedAt: string } | null;
  runs: Array<{ id: string; status: string; trigger: string; startedAt: string; posSeen: number; posIngested: number; error: string | null }>;
};

export function IntegrationsPage() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['integrations'], queryFn: () => api<{ data: Integration[] }>('/api/integrations') });
  if (query.isLoading) return <Loading label="Loading integrations" />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={query.error instanceof Error ? query.error.message : 'Integrations are unavailable'}
        onRetry={() => query.refetch()}
      />
    );
  }
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Integrations</h1>
        <p className="text-sm text-muted">Shadow records decisions without writes. Paused blocks writes even for jobs already queued.</p>
      </header>
      {query.data.data.length === 0 ? <Notice title="No integrations">Seed the database to create the demo connections.</Notice> : null}
      {query.data.data.map((integration) => (
        <IntegrationCard key={integration.id} integration={integration} onChanged={() => client.invalidateQueries({ queryKey: ['integrations'] })} />
      ))}
    </div>
  );
}

function IntegrationCard({ integration, onChanged }: { integration: Integration; onChanged: () => void }) {
  const [mode, setMode] = useState(integration.mode);
  const [healthDetail, setHealthDetail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const history = useQuery({
    queryKey: ['integration-history', integration.id],
    queryFn: () => api<History>(`/api/integrations/${integration.id}/history`),
  });
  const saveMode = useMutation({
    mutationFn: () => api(`/api/integrations/${integration.id}/mode`, { method: 'POST', body: JSON.stringify({ mode }) }),
    onSuccess: onChanged,
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : 'Mode change failed'),
  });
  const sync = useMutation({
    mutationFn: () => api(`/api/integrations/${integration.id}/sync`, { method: 'POST' }),
    onSuccess: () => history.refetch(),
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : 'Sync failed'),
  });
  const check = useMutation({
    mutationFn: () => api<{ ok: boolean; detail: string }>(`/api/integrations/${integration.id}/health`),
    onSuccess: (result) => {
      setHealthDetail(result.ok ? `Healthy · ${result.detail}` : `Unavailable · ${result.detail}`);
      onChanged();
    },
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : 'Health check failed'),
  });
  const writable = integration.provider === 'BLINKIT' || integration.provider === 'MOCK_OMS';
  return (
    <Card
      title={integration.name}
      action={
        <span className="flex gap-2">
          <Badge status={integration.health} />
          <Badge status={integration.mode} />
        </span>
      }
    >
      <p className="text-sm text-muted">
        {integration.kind} · {integration.provider} · last success {when(integration.lastSuccessAt)}
      </p>
      <p className="mt-1 font-mono text-xs text-muted">{integration.baseUrl}</p>
      {integration.lastError ? <p className="mt-2 text-sm text-rose-800">{integration.lastError}</p> : null}
      {healthDetail ? <p className="mt-2 text-sm">{healthDetail}</p> : null}
      {integration.provider === 'AMAZON' ? (
        <p className="mt-2 text-sm">Amazon customer orders stay outside the procurement engine. This connection is read-only sample data.</p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Select aria-label={`${integration.name} mode`} value={mode} onChange={(event) => setMode(event.target.value as Integration['mode'])} disabled={!writable}>
          <option value="SHADOW">Shadow</option>
          <option value="ACTIVE">Active</option>
          <option value="PAUSED">Paused</option>
        </Select>
        <Button size="sm" onClick={() => saveMode.mutate()} disabled={!writable || saveMode.isPending}>
          Save mode
        </Button>
        <Button size="sm" variant="secondary" onClick={() => check.mutate()} disabled={check.isPending}>
          Check health
        </Button>
        {integration.provider === 'BLINKIT' ? (
          <Button size="sm" variant="secondary" onClick={() => sync.mutate()} disabled={sync.isPending}>
            Sync now
          </Button>
        ) : null}
      </div>
      {error ? (
        <div className="mt-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      {history.isLoading ? <Loading label="Loading history" /> : null}
      {history.isError ? <ErrorState message="Synchronization history is unavailable" onRetry={() => history.refetch()} /> : null}
      {history.data ? (
        <div className="mt-3 text-sm">
          <p className="text-muted">
            Checkpoint {history.data.checkpoint ? when(history.data.checkpoint.watermark) : 'not advanced'}
          </p>
          <ul className="mt-2 space-y-1">
            {history.data.runs.length === 0 ? <li className="text-muted">No sync runs yet.</li> : null}
            {history.data.runs.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center gap-2">
                <Badge status={run.status} />
                <span>
                  {run.trigger.toLowerCase()} · seen {run.posSeen} · ingested {run.posIngested} · {when(run.startedAt)}
                </span>
                {run.error ? <span className="text-rose-800">{run.error}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
