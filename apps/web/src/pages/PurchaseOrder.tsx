import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, Card, ErrorState, Loading, Table } from '../components/ui';
import { ApiError, api } from '../lib/api';
import { inr, when } from '../lib/utils';

type Detail = {
  id: string;
  externalPoId: string;
  externalReference: string;
  status: string;
  marketplaceStatus: string;
  currency: string;
  grandTotalPaise: number;
  subtotalPaise: number;
  taxPaise: number;
  latestSourceRevision: number;
  warehouseExternalId: string;
  orderDate: string;
  deliveryDate: string | null;
  omsLink: { omsOrderId: string; omsStatus: string; externalReference: string; lastSourceRevision: number } | null;
  omsOrder: unknown;
  omsError: string | null;
  revisions: Array<{
    id: string;
    sourceRevision: number;
    payloadHash: string;
    marketplaceStatus: string;
    rawPayload: unknown;
    receivedAt: string;
    items: Array<{ lineNumber: number; marketplaceSku: string; name: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }>;
  }>;
  attempts: Array<{ id: string; operation: string; status: string; attemptNumber: number; idempotencyKey: string; error: string | null; startedAt: string }>;
  timeline: Array<{ id: string; action: string; createdAt: string; correlationId: string; actorType: string }>;
};

export function PurchaseOrderPage() {
  const { id = '' } = useParams();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['purchase-order', id],
    queryFn: () => api<Detail>(`/api/purchase-orders/${id}`),
  });
  const retry = useMutation({
    mutationFn: () => api(`/api/purchase-orders/${id}/retry`, { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['purchase-order', id] }),
  });
  if (query.isLoading) return <Loading label="Loading purchase order" />;
  if (query.isError || !query.data) {
    return <ErrorState message={query.error instanceof Error ? query.error.message : 'Purchase order is unavailable'} onRetry={() => query.refetch()} />;
  }
  const po = query.data;
  const current = po.revisions.at(-1);
  return (
    <div className="space-y-4">
      <Link className="text-sm text-accent-ink hover:underline" to="/purchase-orders">
        Back to purchase orders
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{po.externalPoId}</h1>
          <p className="font-mono text-xs text-muted">{po.externalReference}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge status={po.status} />
          <Button size="sm" onClick={() => retry.mutate()} disabled={retry.isPending}>
            {retry.isPending ? 'Retrying…' : 'Retry processing'}
          </Button>
        </div>
      </header>
      {retry.isError ? <ErrorState message={retry.error instanceof ApiError ? retry.error.message : 'Retry failed'} /> : null}
      <div className="grid gap-3 md:grid-cols-3">
        <Card>
          <p className="text-xs text-muted">Total</p>
          <p className="text-lg font-semibold">{inr(po.grandTotalPaise)}</p>
          <p className="text-xs text-muted">
            Subtotal {inr(po.subtotalPaise)} · tax {inr(po.taxPaise)}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Warehouse</p>
          <p className="font-medium">{po.warehouseExternalId}</p>
          <p className="text-xs text-muted">Revision {po.latestSourceRevision}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Delivery</p>
          <p className="font-medium">{when(po.deliveryDate)}</p>
          <p className="text-xs text-muted">Ordered {when(po.orderDate)}</p>
        </Card>
      </div>
      <Card title="Lines">
        <Table>
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th className="px-2 py-2 font-medium">#</th>
              <th className="px-2 py-2 font-medium">SKU</th>
              <th className="px-2 py-2 font-medium">Item</th>
              <th className="px-2 py-2 font-medium">Qty</th>
              <th className="px-2 py-2 font-medium">Unit</th>
              <th className="px-2 py-2 font-medium">Line</th>
            </tr>
          </thead>
          <tbody>
            {(current?.items ?? []).map((item) => (
              <tr key={item.lineNumber} className="border-b border-line last:border-0">
                <td className="px-2 py-2">{item.lineNumber}</td>
                <td className="px-2 py-2 font-mono text-xs">{item.marketplaceSku}</td>
                <td className="px-2 py-2">{item.name}</td>
                <td className="px-2 py-2 tabular-nums">{item.quantity}</td>
                <td className="px-2 py-2 tabular-nums">{inr(item.unitPricePaise)}</td>
                <td className="px-2 py-2 tabular-nums">{inr(item.lineTotalPaise)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <Card title="Source revisions">
        <Table>
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th className="px-2 py-2 font-medium">Revision</th>
              <th className="px-2 py-2 font-medium">Status</th>
              <th className="px-2 py-2 font-medium">Payload hash</th>
              <th className="px-2 py-2 font-medium">Stored</th>
            </tr>
          </thead>
          <tbody>
            {po.revisions.map((revision) => (
              <tr key={revision.id} className="border-b border-line last:border-0">
                <td className="px-2 py-2">{revision.sourceRevision}</td>
                <td className="px-2 py-2">
                  <Badge status={revision.marketplaceStatus} />
                </td>
                <td className="px-2 py-2 font-mono text-xs">{revision.payloadHash.slice(0, 16)}</td>
                <td className="px-2 py-2">{when(revision.receivedAt)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Raw marketplace payload">
          <pre className="max-h-80 overflow-auto font-mono text-xs">{JSON.stringify(current?.rawPayload ?? null, null, 2)}</pre>
        </Card>
        <Card title="OMS order">
          {po.omsError ? <ErrorState message={po.omsError} /> : null}
          {po.omsLink ? (
            <p className="mb-2 text-sm">
              {po.omsLink.omsOrderId} · <Badge status={po.omsLink.omsStatus} /> · revision {po.omsLink.lastSourceRevision}
            </p>
          ) : (
            <p className="mb-2 text-sm text-muted">No OMS link is stored.</p>
          )}
          <pre className="max-h-80 overflow-auto font-mono text-xs">{JSON.stringify(po.omsOrder, null, 2)}</pre>
        </Card>
      </div>
      <Card title="Processing timeline">
        <ol className="space-y-2">
          {po.timeline.map((event) => (
            <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-2 text-sm last:border-0">
              <span className="font-mono text-xs">{event.action}</span>
              <span className="text-xs text-muted">
                {event.actorType.toLowerCase()} · {when(event.createdAt)} · {event.correlationId.slice(0, 8)}
              </span>
            </li>
          ))}
          {po.attempts.map((attempt) => (
            <li key={attempt.id} className="text-sm">
              <Badge status={attempt.status} /> {attempt.operation} attempt {attempt.attemptNumber}
              {attempt.error ? <span className="text-rose-800"> — {attempt.error}</span> : null}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
