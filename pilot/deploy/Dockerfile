# LANFENG pilot site — deployment image.
# Builds the exact candidate source tree in ./site (the payload worktree
# content that passed the pilot's sandbox build in GitHub Actions) into a
# runnable Next.js + Payload image. The build mirrors the pipeline's own
# candidate build: pnpm install at the repo root, then the website
# package's production build.
FROM node:24-bookworm-slim AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY site/ ./
RUN pnpm install --frozen-lockfile --filter website... --ignore-scripts=false
RUN pnpm --filter website build

FROM node:24-bookworm-slim
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NODE_ENV=production
RUN corepack enable
WORKDIR /app
COPY --from=build /app ./
EXPOSE 3000
# Payload website package start (same command the pipeline preview uses).
CMD ["pnpm", "--filter", "website", "exec", "next", "start", "--port", "3000"]
