# NextWave API + worker image (one image, two commands). Build from the repo root:
#   docker build -f apps/api/Dockerfile -t nextwave-api .
# Stages: build (full toolchain; also used for `prisma migrate deploy`) → runtime (prod deps only).

FROM node:22-alpine AS build
# openssl: Prisma engines on musl. Versions are pinned by package-lock.json.
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/canvas-core/package.json packages/canvas-core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @nextwave/api --workspace @nextwave/shared --workspace @nextwave/canvas-core --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/canvas-core packages/canvas-core
COPY apps/api apps/api
RUN npm run build -w @nextwave/shared -w @nextwave/canvas-core \
 && npx -w @nextwave/api prisma generate \
 && npm run build -w @nextwave/api

FROM build AS prune
RUN npm prune --omit=dev --workspace @nextwave/api --workspace @nextwave/shared --workspace @nextwave/canvas-core --include-workspace-root

FROM node:22-alpine AS runtime
# postgresql16-client: pg_dump / pg_restore / psql for nightly backups and restore tests (worker).
RUN apk add --no-cache openssl postgresql16-client tini
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prune /app/node_modules ./node_modules
COPY --from=prune /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=prune /app/packages/shared/dist ./packages/shared/dist
COPY --from=prune /app/packages/canvas-core/package.json ./packages/canvas-core/package.json
COPY --from=prune /app/packages/canvas-core/dist ./packages/canvas-core/dist
COPY --from=prune /app/apps/api/package.json ./apps/api/package.json
COPY --from=prune /app/apps/api/dist ./apps/api/dist
COPY --from=prune /app/apps/api/prisma ./apps/api/prisma
WORKDIR /app/apps/api
# Never run as root; the dumps go to the system temp dir, which `node` can write.
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
# The worker overrides this with: node dist/main.worker.js
CMD ["node", "dist/main.js"]
