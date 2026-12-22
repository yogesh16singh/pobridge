import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Loading, Notice, Table } from '../components/ui';
import { ApiError, api, useSession } from '../lib/api';
import { inr, when } from '../lib/utils';

type Approval = {
  id: string;
  operation: string;
  status: string;
  reason: string;
  payloadHash: string;
  sourceRevision: number;
  requestedAt: string;
  purchaseOrder: { externalPoId: string; grandTotalPaise: number; status: string };
};

export function ApprovalsPage() {
  const session = useSession();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['approvals'], queryFn: () => api<{ data: Approval[] }>('/api/approvals') });
  const decide = useMutation({
    mutationFn: (input: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      api(`/api/approvals/${input.id}/decision`, { method: 'POST', body: JSON.stringify({ decision: input.decision }) }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['approvals'] }),
  });
  const canDecide = session.data?.user.role === 'APPROVER' || session.data?.user.role === 'ADMIN';
  if (query.isLoading) return <Loading label="Loading approvals" />;
  if (query.isError || !query.data) {
    return <ErrorState message={query.error instanceof Error ? query.error.message : 'Approvals are unavailable'} onRetry={() => query.refetch()} />;
  }
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Approvals</h1>
        <p className="text-sm text-muted">Each decision is bound to the operation, payload hash, and source revision.</p>
      </header>
      {!canDecide ? <Notice title="Operator session">You can review requests. An approver or admin has to decide them.</Notice> : null}
      {decide.isError ? <ErrorState message={decide.error instanceof ApiError ? decide.error.message : 'Decision failed'} /> : null}
      {query.data.data.length === 0 ? <Notice title="No approval requests">Financially sensitive changes will appear here.</Notice> : null}
      {query.data.data.length > 0 ? (
        <Card>
          <Table>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-2 py-2 font-medium">PO</th>
                <th className="px-2 py-2 font-medium">Operation</th>
                <th className="px-2 py-2 font-medium">Status</th>
                <th className="px-2 py-2 font-medium">Total</th>
                <th className="px-2 py-2 font-medium">Revision</th>
                <th className="px-2 py-2 font-medium">Requested</th>
                <th className="px-2 py-2 font-medium">Decision</th>
              </tr>
            </thead>
            <tbody>
              {query.data.data.map((row) => (
                <tr key={row.id} className="border-b border-line align-top last:border-0">
                  <td className="px-2 py-2">
                    <p className="font-medium">{row.purchaseOrder.externalPoId}</p>
                    <p className="max-w-xs text-xs text-muted">{row.reason}</p>
                    <p className="font-mono text-xs text-muted">{row.payloadHash.slice(0, 12)}</p>
                  </td>
                  <td className="px-2 py-2">{row.operation.replaceAll('_', ' ')}</td>
                  <td className="px-2 py-2">
                    <Badge status={row.status} />
                  </td>
                  <td className="px-2 py-2 tabular-nums">{inr(row.purchaseOrder.grandTotalPaise)}</td>
                  <td className="px-2 py-2">{row.sourceRevision}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{when(row.requestedAt)}</td>
                  <td className="px-2 py-2">
                    {row.status === 'PENDING' ? (
                      <div className="flex gap-2">
                        <Button size="sm" disabled={!canDecide || decide.isPending} onClick={() => decide.mutate({ id: row.id, decision: 'APPROVED' })}>
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={!canDecide || decide.isPending}
                          onClick={() => decide.mutate({ id: row.id, decision: 'REJECTED' })}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted">Recorded</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}
    </div>
  );
}
