import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, ErrorState, Input, Loading, Notice, Select, Table } from '../components/ui';
import { api } from '../lib/api';
import { inr, when } from '../lib/utils';

type Row = {
  id: string;
  externalPoId: string;
  status: string;
  marketplaceStatus: string;
  grandTotalPaise: number;
  latestSourceRevision: number;
  updatedAt: string;
  omsLink: { omsOrderId: string } | null;
};

type Page = { data: Row[]; page: { page: number; pageSize: number; total: number } };

const STATUSES = [
  '',
  'DISCOVERED',
  'VALIDATING',
  'NEEDS_APPROVAL',
  'READY_TO_SYNC',
  'SYNCING',
  'SYNCED',
  'RECONCILED',
  'RETRY_PENDING',
  'UNKNOWN_OUTCOME',
  'MANUAL_REVIEW',
  'CANCELLED',
  'REJECTED',
  'SUPERSEDED',
];

export function PurchaseOrdersPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const page = Number(params.get('page') ?? '1');
  const [draft, setDraft] = useState(q);
  const query = useQuery({
    queryKey: ['purchase-orders', q, status, page],
    queryFn: () => {
      const search = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (q) search.set('q', q);
      if (status) search.set('status', status);
      return api<Page>(`/api/purchase-orders?${search.toString()}`);
    },
  });

  function apply(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams(params);
    if (draft) next.set('q', draft);
    else next.delete('q');
    next.set('page', '1');
    setParams(next);
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Purchase orders</h1>
        <p className="text-sm text-muted">Marketplace identity, current revision, and OMS link.</p>
      </header>
      <Card>
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={apply}>
          <label className="sr-only" htmlFor="po-search">
            Search purchase orders
          </label>
          <Input id="po-search" placeholder="Search PO id or reference" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <Select
            aria-label="Status"
            value={status}
            onChange={(event) => {
              const next = new URLSearchParams(params);
              if (event.target.value) next.set('status', event.target.value);
              else next.delete('status');
              next.set('page', '1');
              setParams(next);
            }}
          >
            {STATUSES.map((value) => (
              <option key={value || 'all'} value={value}>
                {value ? value.replaceAll('_', ' ') : 'All statuses'}
              </option>
            ))}
          </Select>
          <Button type="submit">Search</Button>
        </form>
      </Card>
      {query.isLoading ? <Loading label="Loading purchase orders" /> : null}
      {query.isError ? (
        <ErrorState message={query.error instanceof Error ? query.error.message : 'Could not load purchase orders'} onRetry={() => query.refetch()} />
      ) : null}
      {query.data && query.data.data.length === 0 ? <Notice title="No purchase orders">Nothing matches this filter.</Notice> : null}
      {query.data && query.data.data.length > 0 ? (
        <Card>
          <Table>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-2 py-2 font-medium">PO</th>
                <th className="px-2 py-2 font-medium">Status</th>
                <th className="px-2 py-2 font-medium">Marketplace</th>
                <th className="px-2 py-2 font-medium">Total</th>
                <th className="px-2 py-2 font-medium">Rev</th>
                <th className="px-2 py-2 font-medium">OMS</th>
                <th className="px-2 py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((row) => (
                <tr key={row.id} className="border-b border-line last:border-0">
                  <td className="px-2 py-2">
                    <Link className="font-medium text-accent-ink underline-offset-2 hover:underline" to={`/purchase-orders/${row.id}`}>
                      {row.externalPoId}
                    </Link>
                  </td>
                  <td className="px-2 py-2">
                    <Badge status={row.status} />
                  </td>
                  <td className="px-2 py-2">
                    <Badge status={row.marketplaceStatus} />
                  </td>
                  <td className="px-2 py-2 tabular-nums">{inr(row.grandTotalPaise)}</td>
                  <td className="px-2 py-2 tabular-nums">{row.latestSourceRevision}</td>
                  <td className="px-2 py-2 font-mono text-xs">{row.omsLink?.omsOrderId ?? '—'}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{when(row.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-3 flex items-center justify-between text-sm">
            <p className="text-muted">
              {query.data.page.total} orders · page {query.data.page.page}
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.set('page', String(page - 1));
                  setParams(next);
                }}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page * query.data.page.pageSize >= query.data.page.total}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.set('page', String(page + 1));
                  setParams(next);
                }}
              >
                Next
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
