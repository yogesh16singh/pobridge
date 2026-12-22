FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
COPY tests ./tests
COPY docs ./docs
COPY deploy ./deploy

RUN pnpm install --frozen-lockfile=false
RUN pnpm --filter @pobridge/database exec prisma generate
RUN pnpm --filter @pobridge/web build

ENV NODE_ENV=production

CMD ["sh", "deploy/render-start.sh"]
