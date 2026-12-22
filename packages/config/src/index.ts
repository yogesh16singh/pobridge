import { existsSync } from 'node:fs';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

function loadEnvFile(): void {
  let dir = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = path.join(dir, '.env');
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate });
      return;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

loadEnvFile();

const booleanFromString = z
  .string()
  .optional()
  .transform((value) => value === 'true' || value === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  SIMULATOR_PORT: z.coerce.number().int().positive().default(4010),
  WORKER_METRICS_PORT: z.coerce.number().int().positive().default(4002),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  BLINKIT_BASE_URL: z.string().default('http://localhost:4010/blinkit'),
  OMS_BASE_URL: z.string().default('http://localhost:4010/oms'),
  BLINKIT_API_TOKEN: z.string().default('demo-blinkit-token'),
  OMS_API_TOKEN: z.string().default('demo-oms-token'),
  DEMO_ADMIN_TOKEN: z.string().default('demo-admin-token'),
  JWT_SECRET: z.string().min(8).default('dev-only-change-me'),
  DEMO_MODE: booleanFromString,
  DEMO_FAULTS_ENABLED: booleanFromString,
  FAULT_DELAY_MS: z.coerce.number().int().positive().default(4000),
  HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(1500),
  DISCOVERY_SKEW_MS: z.coerce.number().int().nonnegative().default(30_000),
  DISCOVERY_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  DISCOVERY_PAGE_SIZE: z.coerce.number().int().positive().max(100).default(50),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  ENABLE_TEST_HOOKS: booleanFromString,
  AI_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  OPENAI_MODEL: z.string().default('gpt-4.1-mini'),
});

export type AppEnv = z.infer<typeof EnvSchema> & {
  demoMode: boolean;
  demoFaultsEnabled: boolean;
};

export function loadEnv(overrides: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = EnvSchema.parse(overrides);
  return {
    ...parsed,
    demoMode: parsed.DEMO_MODE,
    demoFaultsEnabled: parsed.DEMO_FAULTS_ENABLED && parsed.DEMO_MODE,
  };
}

export const env = loadEnv();
