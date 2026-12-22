import type { CustomerOrderAdapter, JobEnqueuer, MarketplaceAdapter, OmsAdapter } from '@pobridge/contracts';
import { AgentService } from './services/agentService';
import { ApprovalService } from './services/approvalService';
import { DemoService } from './services/demoService';
import { DiscoveryService } from './services/discoveryService';
import { OutboxService } from './services/outboxService';
import { QueryService } from './services/queryService';
import { ReconciliationService } from './services/reconciliationService';
import { SyncService } from './services/syncService';
import { ValidationService } from './services/validationService';

export type AdapterFactory = {
  marketplaceFor(integration: { baseUrl: string; credentialToken: string; provider: string }): MarketplaceAdapter;
  omsFor(integration: { baseUrl: string; credentialToken: string; provider: string }): OmsAdapter;
  amazonExample(): CustomerOrderAdapter;
};

export function createRuntime(enqueuer: JobEnqueuer, adapters: AdapterFactory) {
  const discovery = new DiscoveryService(adapters.marketplaceFor);
  const validation = new ValidationService(enqueuer);
  const sync = new SyncService(adapters.omsFor);
  const reconciliation = new ReconciliationService(discovery, adapters.marketplaceFor, adapters.omsFor);
  const outbox = new OutboxService(enqueuer);
  const approvals = new ApprovalService(validation, enqueuer);
  const queries = new QueryService(adapters.omsFor);
  const demo = new DemoService(enqueuer, discovery, reconciliation);
  const agent = new AgentService();
  return { discovery, validation, sync, reconciliation, outbox, approvals, queries, demo, agent, adapters };
}

export type Runtime = ReturnType<typeof createRuntime>;
