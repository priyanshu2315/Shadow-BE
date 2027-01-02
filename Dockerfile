FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./

FROM base AS migrate
RUN npm ci --include=dev --no-audit --no-fund
COPY prisma.config.js ./
COPY prisma ./prisma
RUN npm run db:generate
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

# The speech models of the name alerts and of the call text.
FROM base AS models
RUN apt-get update && apt-get install -y --no-install-recommends bzip2
COPY scripts/install-models.js ./scripts/
RUN node scripts/install-models.js

FROM base AS runtime
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/opt/chromium
RUN npm ci --omit=dev --no-audit --no-fund \
    && ./node_modules/.bin/playwright install --with-deps --no-shell chromium \
    && chmod -R a+rX /opt/chromium \
    && npm cache clean --force && rm -rf /var/lib/apt/lists/*
COPY --from=migrate /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=models /app/models ./models
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY server.js worker.js ./
USER node
EXPOSE 4000
CMD ["node", "server.js"]
