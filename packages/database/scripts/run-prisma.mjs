import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.resolve(packageRoot, '../../.env');

// Values already present in the environment win over the local .env file.
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(separator + 1).trim();
  }
}

const [command, ...args] = process.argv.slice(2);
const result =
  command === 'seed'
    ? spawnSync('pnpm', ['exec', 'tsx', 'prisma/seed.ts', ...args], { cwd: packageRoot, stdio: 'inherit', env: process.env })
    : spawnSync('pnpm', ['exec', 'prisma', command, ...args], { cwd: packageRoot, stdio: 'inherit', env: process.env });

process.exit(result.status ?? 1);
