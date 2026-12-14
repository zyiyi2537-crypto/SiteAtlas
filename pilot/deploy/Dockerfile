# LANFENG pilot site — deployment image.
# Builds the exact candidate source tree in ./site (the payload worktree
# content that passed the pilot's sandbox build in GitHub Actions) into a
# runnable Next.js + Payload image. The build mirrors the pipeline's own
# candidate build: pnpm install at the repo root, then the website
# package's production build.
FROM node:24-bookworm-slim AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Domestic mirrors: the deploy server is on Aliyun (Hangzhou), where
# deb.debian.org / registry.npmjs.org crawl at a few KB/s (first build
# sat in apt-get for 40+ min). Point apt at mirrors.aliyun.com (host-only
# rewrite, suites/paths preserved; handles both the deb822
# sources.list.d/debian.sources used by bookworm-slim and the legacy
# sources.list) and npm/pnpm/corepack at registry.npmmirror.com.
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
ENV npm_config_registry=https://registry.npmmirror.com
RUN sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources /etc/apt/sources.list 2>/dev/null; \
    corepack enable && apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY site/ ./
RUN pnpm install --frozen-lockfile --filter website... --ignore-scripts=false
RUN pnpm --filter website build

FROM node:24-bookworm-slim
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NODE_ENV=production
# Same domestic registry as the build stage: corepack fetches pnpm on
# first invocation (container start), so this must not hit npmjs.org.
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
ENV npm_config_registry=https://registry.npmmirror.com
RUN corepack enable
WORKDIR /app
COPY --from=build /app ./
EXPOSE 3000
# Payload website package start (same command the pipeline preview uses).
CMD ["pnpm", "--filter", "website", "exec", "next", "start", "--port", "3000"]
