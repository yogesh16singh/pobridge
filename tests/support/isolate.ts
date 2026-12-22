import './load-env';
import { prisma } from '@pobridge/database';

type Isolation = {
  database: string;
  redisDatabase: number;
  simulatorPort: number;
  apiPort: number;
};

/**
 * Integration tests and evaluations reset purchase-order data and inject faults.
 * They use their own database, Redis database, and simulator port so a running
 * development stack keeps its demo data and does not process test jobs.
 */
export async function isolateTestEnvironment(options: Isolation): Promise<void> {
  if (!/^[a-z_]+$/.test(options.database)) throw new Error(`Invalid test database name ${options.database}`);
  const source = process.env.DATABASE_URL;
  if (!source) throw new Error('DATABASE_URL is required');

  const existing = await prisma.$queryRaw<Array<{ datname: string }>>`
    SELECT datname FROM pg_database WHERE datname = ${options.database}
  `;
  if (existing.length === 0) {
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${options.database}"`);
  }
  await prisma.$disconnect();

  const testUrl = new URL(source);
  testUrl.pathname = `/${options.database}`;
  process.env.DATABASE_URL = testUrl.toString();

  const redis = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  redis.pathname = `/${options.redisDatabase}`;
  process.env.REDIS_URL = redis.toString();

  // Tests must be deterministic and must not spend tokens on a configured LLM provider.
  process.env.AI_PROVIDER = 'mock';
  process.env.OPENAI_API_KEY = '';

  process.env.SIMULATOR_PORT = String(options.simulatorPort);
  process.env.API_PORT = String(options.apiPort);
  process.env.BLINKIT_BASE_URL = `http://localhost:${options.simulatorPort}/blinkit`;
  process.env.OMS_BASE_URL = `http://localhost:${options.simulatorPort}/oms`;
}
