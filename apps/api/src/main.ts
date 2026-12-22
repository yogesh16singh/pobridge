import { env } from '@pobridge/config';
import { createRuntime } from '@pobridge/core';
import { prisma } from '@pobridge/database';
import { createAdapters } from '@pobridge/integrations';
import { logger } from '@pobridge/observability';
import { createEnqueuer, createQueues, createRedis } from '@pobridge/queue';
import { createApp } from './app';

const redis = createRedis();
const queues = createQueues(redis);
const runtime = createRuntime(createEnqueuer(queues), createAdapters());
const app = createApp(runtime, async () => {
  await prisma.$queryRaw`SELECT 1`;
  return (await redis.ping()) === 'PONG';
});

app.listen(env.API_PORT, () => {
  logger.info({ port: env.API_PORT }, 'api listening');
});
