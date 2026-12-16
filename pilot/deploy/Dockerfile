# LANFENG pilot site — deployment image.
# Builds the exact candidate source tree in ./site (the payload worktree
# content that passed the pilot's sandbox build in GitHub Actions) into a
# runnable Next.js + Payload image. The build mirrors the pipeline's own
# candidate build: pnpm install at the repo root, then the website
# package's production build.
# Base image is a build-arg: CI (GitHub Actions) uses official Docker Hub
# (daocloud mirror TLS-times-out from US runners, 2026-12-16); a domestic
# builder can pass --build-arg BASE_IMAGE=docker.m.daocloud.io/library/node:24-bookworm-slim.
ARG BASE_IMAGE=node:24-bookworm-slim
FROM ${BASE_IMAGE} AS build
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
# sharp@0.32.6 (in the website dependency tree) downloads its libvips
# prebuilt binary + napi prebuild from GitHub releases in its install
# script — unreachable from the domestic server (build died at
# "sharp: Installation error: aborted" after 630s, 2026-12-14).
# Point both at npmmirror's binary mirror (verified serving
# sharp-libvips/v8.14.5/libvips-8.14.5-linux-x64.tar.br and
# sharp/v0.32.6/sharp-v0.32.6-napi-v7-linux-x64.tar.gz).
# No trailing slash: sharp appends /v<libvips-version>/ itself.
# npm_config_disturl likewise keeps node-gyp header downloads
# (better-sqlite3 native build) off nodejs.org.
ENV npm_config_sharp_binary_host=https://registry.npmmirror.com/-/binary/sharp
ENV npm_config_sharp_libvips_binary_host=https://registry.npmmirror.com/-/binary/sharp-libvips
ENV npm_config_disturl=https://registry.npmmirror.com/-/binary/node
RUN sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources /etc/apt/sources.list 2>/dev/null; \
    corepack enable && apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY site/ ./
# Strip the monorepo root's prepare script before installing: it runs
# `husky && pnpm turbo build --filter @payloadcms/typescript-plugin`,
# which cannot work in this sparse tree (no .git for husky, no
# turbo.json) and killed the server build 3x on 2026-12-15. The
# typescript-plugin is an editor-only TS language-service plugin —
# not a website dependency and not referenced by its tsconfig — and
# the pilot CI build that passed QA installed with --ignore-scripts
# entirely, so nothing in the website build needs it. Dependency
# install scripts stay enabled (sharp / better-sqlite3 need them);
# only the root prepare is removed. Scripts are not part of the
# lockfile hash, so --frozen-lockfile is unaffected.
RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));if(p.scripts)delete p.scripts.prepare;fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n')"
RUN pnpm install --frozen-lockfile --filter website... --filter . --ignore-scripts=false
# Mirror the proven candidate build recipe (src/payload-build.js, the
# build that passed pilot QA 6/6 and served the preview) instead of a
# bare `pnpm --filter website build`:
#  - workspace packages ship no dist/ in the sparse tree, so the
#    website's workspace dependencies must be built first
#    (build:swc) — without it `payload build` dies with
#    ERR_MODULE_NOT_FOUND packages/payload/dist/cli/index.js
#    (server build 2026-12-15, attempt 3/3);
#  - link the root typescript into the website package when the
#    filtered install did not create one (Next's dependency probe);
#  - webpack + compile-mode build: Turbopack cannot resolve the
#    pnpm-symlinked next package from templates/website, and full
#    static generation would need a live database the image build
#    does not have — pages render on demand at runtime against the
#    compose Mongo, exactly as the QA preview served them.
RUN if [ ! -e templates/website/node_modules/typescript ] && [ -e node_modules/typescript ]; then \
      ln -s ../../../node_modules/typescript templates/website/node_modules/typescript; \
    fi
RUN pnpm -r --filter 'website^...' --if-present run build:swc
# Cap the Node heap for the website build: the deploy server has only
# 1.8 GiB RAM (+1 GiB swap) shared with nginx and other sites, and the
# uncapped webpack compile OOM-killed nginx on 2026-12-15 (main domain
# down). The website build script sets NODE_OPTIONS itself via
# cross-env, so the cap has to be patched into that script — a plain
# ENV here would be overwritten. 1024 MiB leaves headroom for nginx /
# mongo / OS; the build just GCs more and takes longer.
RUN node -e "const fs=require('fs');const f='templates/website/package.json';const p=JSON.parse(fs.readFileSync(f,'utf8'));p.scripts.build=p.scripts.build.replace('NODE_OPTIONS=--no-deprecation','NODE_OPTIONS=\"--no-deprecation --max-old-space-size=1024\"');fs.writeFileSync(f,JSON.stringify(p,null,2)+'\n');console.log(p.scripts.build)"
RUN pnpm --filter website build -- --webpack --experimental-build-mode compile

FROM ${BASE_IMAGE}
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
