import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button, Card, ErrorState, Input, Loading, Notice, Table } from '../components/ui';
import { api } from '../lib/api';
import { when } from '../lib/utils';

type EventRow = {
  id: string;
  action: string;
  actorType: string;
  actorId: string | null;
  entityType: string;
  entityId: string;
  correlationId: string;
  metadata: unknown;
  createdAt: string;
};

type Page = { data: EventRow[]; page: { page: number; pageSize: number; total: number } };

export function AuditPage() {
  const [q, setQ] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['audit', submitted, page],
    queryFn: () => {
      const search = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (submitted) search.set('q', submitted);
      return api<Page>(`/api/audit?${search.toString()}`);
    },
  });

  function apply(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setSubmitted(q);
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Audit log</h1>
        <p className="text-sm text-muted">Append-only events for automated and manual actions.</p>
      </header>
      <Card>
        <form className="flex gap-2" onSubmit={apply}>
          <label className="sr-only" htmlFor="audit-search">
            Search audit events
          </label>
          <Input id="audit-search" placeholder="Action, entity id, or correlation id" value={q} onChange={(event) => setQ(event.target.value)} />
          <Button type="submit">Search</Button>
        </form>
      </Card>
      {query.isLoading ? <Loading label="Loading audit log" /> : null}
      {query.isError ? (
        <ErrorState message={query.error instanceof Error ? query.error.message : 'Audit log is unavailable'} onRetry={() => query.refetch()} />
      ) : null}
      {query.data && query.data.data.length === 0 ? <Notice title="No events">Try a different search.</Notice> : null}
      {query.data && query.data.data.length > 0 ? (
        <Card>
          <Table>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-2 py-2 font-medium">When</th>
                <th className="px-2 py-2 font-medium">Action</th>
                <th className="px-2 py-2 font-medium">Actor</th>
                <th className="px-2 py-2 font-medium">Entity</th>
                <th className="px-2 py-2 font-medium">Correlation</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((row) => (
                <tr key={row.id} className="border-b border-line align-top last:border-0">
                  <td className="px-2 py-2 whitespace-nowrap">{when(row.createdAt)}</td>
                  <td className="px-2 py-2">
                    <p className="font-mono text-xs">{row.action}</p>
                    <pre className="mt-1 max-w-sm overflow-auto font-mono text-xs text-muted">{JSON.stringify(row.metadata)}</pre>
                  </td>
                  <td className="px-2 py-2 text-xs">
                    {row.actorType.toLowerCase()}
                    {row.actorId ? <span className="block font-mono">{row.actorId.slice(0, 8)}</span> : null}
                  </td>
                  <td className="px-2 py-2 text-xs">
                    {row.entityType}
                    <span className="block font-mono">{row.entityId.slice(0, 8)}</span>
                  </td>
                  <td className="px-2 py-2 font-mono text-xs">{row.correlationId}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page * query.data.page.pageSize >= query.data.page.total}
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
