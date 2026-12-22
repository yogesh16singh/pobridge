import { QUEUE_NAMES, type JobEnqueuer, type QueueName } from '@pobridge/contracts';
import { logger } from '@pobridge/observability';
import { prisma } from '../repositories/common';

const MAX_ATTEMPTS = 8;

export class OutboxService {
  constructor(private readonly enqueuer: JobEnqueuer) {}

  async dispatch(): Promise<number> {
    const pending = await prisma.outboxEvent.findMany({
      where: { status: 'PENDING', availableAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    let published = 0;
    for (const event of pending) {
      const claimed = await prisma.outboxEvent.updateMany({
        where: { id: event.id, status: 'PENDING' },
        data: { status: 'PUBLISHED', publishedAt: new Date(), attempts: { increment: 1 } },
      });
      if (claimed.count !== 1) continue;
      try {
        await this.publish(event.id, event.type, event.payload, event.correlationId);
        published += 1;
      } catch (error) {
        logger.warn({ outboxId: event.id, err: error }, 'Outbox publish failed; the event stays pending');
        await prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: event.attempts + 1 >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
            lastError: error instanceof Error ? error.message : 'publish failed',
          },
        });
      }
    }

    const stuckBefore = new Date(Date.now() - 30_000);
    const stuck = await prisma.outboxEvent.findMany({
      where: { status: 'PUBLISHED', processedAt: null, publishedAt: { lt: stuckBefore }, attempts: { lt: MAX_ATTEMPTS } },
      orderBy: { publishedAt: 'asc' },
      take: 20,
    });
    for (const event of stuck) {
      try {
        await this.publish(event.id, event.type, event.payload, event.correlationId, true);
        await prisma.outboxEvent.update({
          where: { id: event.id },
          data: { attempts: { increment: 1 }, publishedAt: new Date(), lastError: null },
        });
        published += 1;
      } catch (error) {
        await prisma.outboxEvent.update({
          where: { id: event.id },
          data: { lastError: error instanceof Error ? error.message : 'replay failed', attempts: { increment: 1 } },
        });
      }
    }
    return published;
  }

  async markProcessed(outboxId: string | undefined): Promise<void> {
    if (!outboxId) return;
    await prisma.outboxEvent.updateMany({
      where: { id: outboxId, processedAt: null },
      data: { status: 'PROCESSED', processedAt: new Date() },
    });
  }

  private async publish(
    outboxId: string,
    type: string,
    payload: unknown,
    correlationId: string,
    replay = false,
  ): Promise<void> {
    const body = (payload ?? {}) as { purchaseOrderId?: string; revisionId?: string; integrationId?: string };
    const data = { ...body, outboxId, correlationId };
    if (type === 'po.revision_received' && body.purchaseOrderId && body.revisionId) {
      await this.enqueuer.enqueue(QUEUE_NAMES.validation, data, {
        jobId: replay
          ? `replay-${outboxId}-${Date.now()}`
          : `validate:${body.purchaseOrderId}:${body.revisionId}`,
      });
      return;
    }
    if (type === 'po.reconcile' && body.integrationId) {
      await this.enqueuer.enqueue(QUEUE_NAMES.reconciliation, data, {
        jobId: `reconcile-${body.integrationId}`,
      });
      return;
    }
    const queue: QueueName = QUEUE_NAMES.deadLetter;
    await this.enqueuer.enqueue(queue, toJsonRecord(data), { jobId: `outbox-unknown-${outboxId}` });
  }
}

function toJsonRecord(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}
