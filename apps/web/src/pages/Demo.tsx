import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, ErrorState, Notice } from '../components/ui';
import { ApiError, api } from '../lib/api';

type Action = {
  name: string;
  detail: string;
  run: () => Promise<unknown>;
};

const actions: Action[] = [
  {
    name: 'Seed 40 valid purchase orders',
    detail: 'Creates 40 simulated Blinkit POs, discovers them, and queues validation.',
    run: () => api('/api/demo/seed-pos', { method: 'POST' }),
  },
  {
    name: 'Repeat the same batch',
    detail: 'Runs discovery again. Duplicate payloads must not create duplicate OMS orders.',
    run: () => api('/api/demo/repeat-batch', { method: 'POST' }),
  },
  {
    name: 'Simulate two missing orders',
    detail: 'Deletes two OMS orders in the simulator and reconciles. Eligible gaps re-enter validation.',
    run: () => api('/api/demo/missing-orders', { method: 'POST' }),
  },
  {
    name: 'Generate an unknown SKU',
    detail: 'Creates a PO whose marketplace SKU has no approved mapping.',
    run: () => api('/api/demo/unknown-sku', { method: 'POST' }),
  },
  {
    name: 'Generate an invalid quantity',
    detail: 'Creates a PO with a zero quantity so validation rejects it.',
    run: () => api('/api/demo/invalid-quantity', { method: 'POST' }),
  },
  {
    name: 'Inject rate limiting',
    detail: 'The next OMS create returns HTTP 429 with Retry-After.',
    run: () =>
      api('/api/demo/fault', {
        method: 'POST',
        body: JSON.stringify({ target: 'oms', operation: 'create', fault: 'RATE_LIMIT', times: 1, retryAfterSeconds: 1 }),
      }),
  },
  {
    name: 'Inject timeout after remote commit',
    detail: 'The next OMS create commits, then holds the response longer than the client timeout.',
    run: () =>
      api('/api/demo/fault', {
        method: 'POST',
        body: JSON.stringify({ target: 'oms', operation: 'create', fault: 'TIMEOUT_AFTER_COMMIT', times: 1 }),
      }),
  },
  {
    name: 'Amend an existing PO',
    detail: 'Raises the source revision. The amendment waits for approval before the OMS changes.',
    run: () => api('/api/demo/amend', { method: 'POST' }),
  },
  {
    name: 'Cancel an existing PO',
    detail: 'Cancels a synchronized PO in the simulator. The OMS cancel waits for approval.',
    run: () => api('/api/demo/cancel', { method: 'POST' }),
  },
  {
    name: 'Trigger reconciliation',
    detail: 'Compares the simulated marketplace scan with OMS orders.',
    run: () => api('/api/demo/reconcile', { method: 'POST' }),
  },
  {
    name: 'Reset demo data',
    detail: 'Clears simulator orders and application purchase-order state. Users, mappings, and integrations stay.',
    run: () => api('/api/demo/reset', { method: 'POST' }),
  },
];

export function DemoPage() {
  const client = useQueryClient();
  const [result, setResult] = useState<unknown>(null);
  const [active, setActive] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async (action: Action) => {
      setActive(action.name);
      const body = await action.run();
      setResult(body);
      await client.invalidateQueries();
      return body;
    },
  });

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Demo Lab</h1>
        <p className="text-sm text-muted">
          These actions call the simulator and the application API. The Blinkit surface is an exercise simulator, not an official Blinkit API.
        </p>
      </header>
      <Notice title="Demo environment only">Fault injection is refused when DEMO_MODE or DEMO_FAULTS_ENABLED is off.</Notice>
      <div className="grid gap-3 lg:grid-cols-2">
        {actions.map((action) => (
          <Card key={action.name} title={action.name}>
            <p className="text-sm text-muted">{action.detail}</p>
            <Button className="mt-3" onClick={() => mutation.mutate(action)} disabled={mutation.isPending}>
              {mutation.isPending && active === action.name ? 'Running…' : action.name}
            </Button>
          </Card>
        ))}
      </div>
      {mutation.isError ? <ErrorState message={mutation.error instanceof ApiError ? mutation.error.message : 'Demo action failed'} /> : null}
      {result ? (
        <Card title="Latest response">
          <pre className="max-h-96 overflow-auto font-mono text-xs">{JSON.stringify(result, null, 2)}</pre>
        </Card>
      ) : null}
    </div>
  );
}
