#!/bin/sh
# Start sequence for the hosted demo: apply migrations, run the idempotent seed, then start the
# simulator, API, and worker in one process. Docker Compose overrides this command per service.
set -e
pnpm --filter @pobridge/database migrate
pnpm --filter @pobridge/database seed
exec node --import tsx deploy/all-in-one.ts
