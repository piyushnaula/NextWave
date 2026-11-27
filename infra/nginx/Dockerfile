# Web app (static build) served by Nginx, which also proxies the API, sockets, files and LiveKit.
# Build from the repo root:  docker build -f infra/nginx/Dockerfile -t nextwave-web .

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/canvas-core/package.json packages/canvas-core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @nextwave/web --workspace @nextwave/shared --workspace @nextwave/canvas-core --include-workspace-root --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web
# VITE_* values are public (baked into the bundle); never put secrets here.
ARG VITE_DEMO=0
ENV VITE_DEMO=$VITE_DEMO
RUN npm run build -w @nextwave/web \
 && find apps/web/dist -name '*.map' -delete

FROM nginx:1.27-alpine
# Templates are rendered with envsubst at container start (APP_DOMAIN, FILES_DOMAIN, RTC_DOMAIN).
RUN rm -f /etc/nginx/conf.d/default.conf
COPY infra/nginx/templates /etc/nginx/templates
COPY infra/nginx/snippets /etc/nginx/snippets
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
