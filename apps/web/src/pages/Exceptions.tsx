import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, ErrorState, Loading, Notice, Select, Textarea } from '../components/ui';
import { ApiError, api } from '../lib/api';
import { when } from '../lib/utils';

type ExceptionRow = {
  id: string;
  type: string;
  severity: string;
  status: string;
  message: string;
  expected: unknown;
  actual: unknown;
  operatorNotes: string | null;
  createdAt: string;
  purchaseOrder: { id: string; externalPoId: string; status: string } | null;
};

type Catalog = { data: Array<{ omsProductId: string; omsSku: string; name: string }> };
type Investigation = {
  proposedAction: string;
  reason: string;
  supportingEvidence: string[];
  confidence: number;
  suggestedMapping: { marketplaceSku: string; omsProductId: string; omsSku: string } | null;
  source: 'llm' | 'mock';
};

export function ExceptionsPage() {
  const client = useQueryClient();
  const [status, setStatus] = useState('OPEN');
  const query = useQuery({
    queryKey: ['exceptions', status],
    queryFn: () => api<{ data: ExceptionRow[] }>(`/api/exceptions${status ? `?status=${status}` : ''}`),
  });
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: () => api<Catalog>('/api/catalog') });

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Exceptions</h1>
          <p className="text-sm text-muted">Actionable validation and synchronization problems. Suggestions do not write to the OMS.</p>
        </div>
        <Select aria-label="Exception status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="OPEN">Open</option>
          <option value="RESOLVED">Resolved</option>
          <option value="DISMISSED">Dismissed</option>
          <option value="">All</option>
        </Select>
      </header>
      {query.isLoading ? <Loading label="Loading exceptions" /> : null}
      {query.isError ? (
        <ErrorState message={query.error instanceof Error ? query.error.message : 'Exceptions are unavailable'} onRetry={() => query.refetch()} />
      ) : null}
      {query.data && query.data.data.length === 0 ? <Notice title="No exceptions">This filter has nothing waiting.</Notice> : null}
      <div className="space-y-3">
        {query.data?.data.map((row) => (
          <ExceptionCard
            key={row.id}
            row={row}
            products={catalog.data?.data ?? []}
            onChanged={() => client.invalidateQueries({ queryKey: ['exceptions'] })}
          />
        ))}
      </div>
    </div>
  );
}

function ExceptionCard({
  row,
  products,
  onChanged,
}: {
  row: ExceptionRow;
  products: Array<{ omsProductId: string; omsSku: string; name: string }>;
  onChanged: () => void;
}) {
  const [productId, setProductId] = useState(products[0]?.omsProductId ?? '');
  const [note, setNote] = useState('');
  const [investigation, setInvestigation] = useState<Investigation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const action = useMutation({
    mutationFn: async (kind: 'sku' | 'note' | 'retry' | 'investigate') => {
      setError(null);
      if (kind === 'investigate') {
        setInvestigation(await api<Investigation>(`/api/exceptions/${row.id}/investigate`, { method: 'POST' }));
        return;
      }
      if (kind === 'sku') {
        await api(`/api/exceptions/${row.id}/resolve-sku`, {
          method: 'POST',
          body: JSON.stringify({ omsProductId: productId, note: note || undefined }),
        });
      }
      if (kind === 'note') {
        await api(`/api/exceptions/${row.id}/notes`, { method: 'POST', body: JSON.stringify({ note }) });
      }
      if (kind === 'retry' && row.purchaseOrder) {
        await api(`/api/purchase-orders/${row.purchaseOrder.id}/retry`, { method: 'POST' });
      }
      onChanged();
    },
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : 'Action failed'),
  });

  return (
    <Card
      title={row.type.replaceAll('_', ' ')}
      action={
        <span className="flex gap-2">
          <Badge status={row.severity} />
          <Badge status={row.status} />
        </span>
      }
    >
      <p className="text-sm">{row.message}</p>
      <p className="mt-1 text-xs text-muted">
        {when(row.createdAt)}
        {row.purchaseOrder ? (
          <>
            {' '}
            ·{' '}
            <Link className="text-accent-ink hover:underline" to={`/purchase-orders/${row.purchaseOrder.id}`}>
              {row.purchaseOrder.externalPoId}
            </Link>{' '}
            · <Badge status={row.purchaseOrder.status} />
          </>
        ) : null}
      </p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <p className="text-xs font-medium text-muted">Expected</p>
          <pre className="mt-1 max-h-36 overflow-auto font-mono text-xs">{JSON.stringify(row.expected, null, 2)}</pre>
        </div>
        <div>
          <p className="text-xs font-medium text-muted">Actual</p>
          <pre className="mt-1 max-h-36 overflow-auto font-mono text-xs">{JSON.stringify(row.actual, null, 2)}</pre>
        </div>
      </div>
      {row.operatorNotes ? <p className="mt-3 text-sm">Note: {row.operatorNotes}</p> : null}
      <div className="mt-3 flex flex-col gap-2 lg:flex-row lg:items-end">
        <label className="text-sm">
          OMS product
          <Select className="mt-1 block" aria-label="OMS product" value={productId} onChange={(event) => setProductId(event.target.value)}>
            {products.map((product) => (
              <option key={product.omsProductId} value={product.omsProductId}>
                {product.omsSku} — {product.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="min-w-0 flex-1 text-sm">
          Operator note
          <Textarea className="mt-1" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => action.mutate('sku')} disabled={action.isPending || !productId}>
          Save SKU mapping
        </Button>
        <Button size="sm" variant="secondary" onClick={() => action.mutate('note')} disabled={action.isPending || note.trim().length === 0}>
          Save note
        </Button>
        <Button size="sm" variant="secondary" onClick={() => action.mutate('retry')} disabled={action.isPending || !row.purchaseOrder}>
          Retry PO
        </Button>
        <Button size="sm" variant="ghost" onClick={() => action.mutate('investigate')} disabled={action.isPending}>
          Investigate
        </Button>
      </div>
      {error ? (
        <div className="mt-3">
          <ErrorState message={error} />
        </div>
      ) : null}
      {investigation ? (
        <div className="mt-3 rounded-md bg-slate-50 p-3 text-sm">
          <p className="font-medium">
            {investigation.proposedAction.replaceAll('_', ' ')} · confidence {(investigation.confidence * 100).toFixed(0)}%
          </p>
          <p className="text-xs text-muted">
            {investigation.source === 'llm' ? 'Language model suggestion. Review before acting.' : 'Deterministic investigator.'}
          </p>
          <p className="mt-1">{investigation.reason}</p>
          <ul className="mt-2 list-disc pl-5 text-xs text-muted">
            {investigation.supportingEvidence.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          {investigation.suggestedMapping ? (
            <p className="mt-2 font-mono text-xs">
              Suggested {investigation.suggestedMapping.marketplaceSku} → {investigation.suggestedMapping.omsSku}. An operator must save the mapping.
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
