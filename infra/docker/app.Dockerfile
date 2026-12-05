# One runtime image for every Node service, worker and simulator. They consume
# TypeScript packages from source through tsx, so dev dependencies are installed
# deliberately; the final process still runs with NODE_ENV=production.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY services ./services
COPY workers ./workers
COPY simulators ./simulators
COPY scripts ./scripts
COPY apps ./apps
COPY tests ./tests

RUN npm ci --no-audit --no-fund \
  && npm run prisma:generate

ENV NODE_ENV=production
ENV NPM_CONFIG_UPDATE_NOTIFIER=false

CMD ["node", "--version"]
