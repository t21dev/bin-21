# Production image. Railway builds this (railway.json: builder DOCKERFILE); Railpack stalled pulling its own
# frontend image, and a Dockerfile builds the same way for every deployer.
FROM node:24-slim AS build
WORKDIR /app
# better-sqlite3 compiles from source when no prebuilt binary matches this Node version.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The public URL is inlined at build time (vite.config.ts). Railway passes service variables as build args.
ARG NEXT_PUBLIC_APP_URL
ARG RAILWAY_PUBLIC_DOMAIN
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
# .output is self-contained: server bundle, traced node_modules (better-sqlite3, shiki, @vercel/og), public assets.
COPY --from=build /app/.output ./.output
COPY --from=build /app/lib/db/migrations ./lib/db/migrations
EXPOSE 3000
CMD ["node", "--max-old-space-size=256", ".output/server/index.mjs"]
