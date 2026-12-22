import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    root,
    environment: 'node',
    include: ['packages/**/*.unit.test.ts', 'apps/**/*.unit.test.ts'],
  },
});
