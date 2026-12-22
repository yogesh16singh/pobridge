import type { OmsAdapter } from '@pobridge/contracts';
import { prisma } from '@pobridge/database';
import { NotFoundError } from '../domain/errors';

type OmsConnection = { baseUrl: string; credentialToken: string; provider: string };

export class QueryService {
  constructor(private readonly omsFor: (integration: OmsConnection) => OmsAdapter) {}

  async overview(brandId: string) {
    const [discovered, synchronized, missing, pendingExceptions, recent, durations] = await Promise.all([
      prisma.purchaseOrder.count({ where: { brandId } }),
      prisma.purchaseOrder.count({ where: { brandId, status: { in: ['SYNCED', 'RECONCILED'] } } }),
      prisma.reconciliationIssue.count({
        where: { brandId, status: 'OPEN', type: 'MISSING_OMS_ORDER' },
      }),
      prisma.exception.count({ where: { brandId, status: 'OPEN' } }),
      prisma.auditEvent.findMany({
        where: { brandId },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
      prisma.purchaseOrder.findMany({
        where: { brandId, syncedAt: { not: null } },
        orderBy: { syncedAt: 'desc' },
        take: 50,
        select: { discoveredAt: true, syncedAt: true },
      }),
    ]);
    const samples = durations
      .map((row) => (row.syncedAt ? (row.syncedAt.getTime() - row.discoveredAt.getTime()) / 1000 : null))
      .filter((value): value is number => value !== null)
      .sort((a, b) => a - b);
    const mid = samples.length === 0 ? null : samples[Math.floor(samples.length / 2)] ?? null;
    return {
      posDiscovered: discovered,
      ordersSynchronized: synchronized,
      missingOmsOrders: missing,
      pendingExceptions,
      medianProcessingSeconds: mid,
      recentActivity: recent,
    };
  }

  async listPurchaseOrders(brandId: string, query: { q?: string; status?: string; page: number; pageSize: number }) {
    const where = {
      brandId,
      ...(query.status ? { status: query.status as never } : {}),
      ...(query.q
        ? {
            OR: [
              { externalPoId: { contains: query.q, mode: 'insensitive' as const } },
              { externalReference: { contains: query.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [total, data] = await Promise.all([
      prisma.purchaseOrder.count({ where }),
      prisma.purchaseOrder.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { omsLink: true },
      }),
    ]);
    return { data, page: { page: query.page, pageSize: query.pageSize, total } };
  }

  async purchaseOrder(brandId: string, id: string) {
    const po = await prisma.purchaseOrder.findFirst({
      where: { id, brandId },
      include: {
        revisions: { orderBy: { sourceRevision: 'asc' }, include: { items: { orderBy: { lineNumber: 'asc' } } } },
        attempts: { orderBy: { startedAt: 'asc' } },
        exceptions: { orderBy: { createdAt: 'desc' } },
        approvals: { orderBy: { requestedAt: 'desc' } },
        omsLink: true,
        integration: { select: { id: true, name: true, provider: true, mode: true, health: true } },
      },
    });
    if (!po) throw new NotFoundError('Purchase order not found');
    const audits = await prisma.auditEvent.findMany({
      where: { brandId, entityType: 'PurchaseOrder', entityId: po.id },
      orderBy: { createdAt: 'asc' },
    });
    let omsOrder: unknown = null;
    let omsError: string | null = null;
    if (po.omsLink) {
      const omsIntegration = await prisma.integration.findFirst({
        where: { brandId, kind: 'OMS', provider: 'MOCK_OMS' },
      });
      if (omsIntegration) {
        try {
          omsOrder = await this.omsFor(omsIntegration).getOrder(po.omsLink.omsOrderId);
        } catch (error) {
          omsError = error instanceof Error ? error.message : 'OMS lookup failed';
        }
      }
    }
    return { ...po, timeline: audits, omsOrder, omsError };
  }

  async listExceptions(brandId: string, status?: string) {
    return prisma.exception.findMany({
      where: { brandId, ...(status ? { status: status as never } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { purchaseOrder: { select: { id: true, externalPoId: true, status: true } } },
    });
  }

  async listApprovals(brandId: string) {
    return prisma.approval.findMany({
      where: { brandId },
      orderBy: { requestedAt: 'desc' },
      take: 200,
      include: { purchaseOrder: { select: { externalPoId: true, grandTotalPaise: true, status: true } } },
    });
  }

  async listReconciliation(brandId: string) {
    return prisma.reconciliationRun.findMany({
      where: { brandId },
      orderBy: { startedAt: 'desc' },
      take: 20,
      include: { issues: { orderBy: { createdAt: 'asc' } } },
    });
  }

  async listIntegrations(brandId: string) {
    const integrations = await prisma.integration.findMany({
      where: { brandId },
      orderBy: { kind: 'asc' },
    });
    return integrations.map((integration) => ({
      id: integration.id,
      name: integration.name,
      kind: integration.kind,
      provider: integration.provider,
      mode: integration.mode,
      health: integration.health,
      baseUrl: integration.baseUrl,
      lastHealthAt: integration.lastHealthAt,
      lastSuccessAt: integration.lastSuccessAt,
      lastError: integration.lastError,
    }));
  }

  async syncHistory(brandId: string, integrationId: string) {
    const integration = await prisma.integration.findFirst({ where: { id: integrationId, brandId } });
    if (!integration) throw new NotFoundError('Integration not found');
    const runs = await prisma.syncRun.findMany({
      where: { integrationId, brandId },
      orderBy: { startedAt: 'desc' },
      take: 20,
    });
    const checkpoint = await prisma.syncCheckpoint.findUnique({ where: { integrationId } });
    return { integration: { id: integration.id, mode: integration.mode, health: integration.health }, checkpoint, runs };
  }

  async listAudit(brandId: string, query: { q?: string; page: number; pageSize: number }) {
    const where = {
      brandId,
      ...(query.q
        ? {
            OR: [
              { action: { contains: query.q, mode: 'insensitive' as const } },
              { entityId: { contains: query.q, mode: 'insensitive' as const } },
              { correlationId: { contains: query.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [total, data] = await Promise.all([
      prisma.auditEvent.count({ where }),
      prisma.auditEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { data, page: { page: query.page, pageSize: query.pageSize, total } };
  }
}
