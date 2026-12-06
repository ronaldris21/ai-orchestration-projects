# Hourglass app image: Next.js standalone output on Node 24.
# Build:  docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t hourglass:<sha> .
# Run:    docker run --env-file .env.<env> -e DATABASE_URL=<url reachable from the container> -p <port>:3000 hourglass:<sha>
# No .env file is ever copied into the image (.dockerignore); configuration comes from the runtime environment.

FROM node:24-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
ARG GIT_SHA=unknown
ENV GIT_SHA=$GIT_SHA NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/.next/standalone ./
USER app
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "server.js"]
