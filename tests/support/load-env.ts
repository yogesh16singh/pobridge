import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const text = readFileSync(path.join(root, '.env'), 'utf8');

for (const line of text.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const separator = trimmed.indexOf('=');
  if (separator <= 0) continue;
  const key = trimmed.slice(0, separator).trim();
  if (process.env[key] === undefined) process.env[key] = trimmed.slice(separator + 1).trim();
}
