FROM node:24.15.0-bookworm-slim

ARG PNPM_VERSION
RUN test -n "$PNPM_VERSION" \
  && npm install --global "pnpm@${PNPM_VERSION}" \
  && test "$(pnpm --version)" = "$PNPM_VERSION"
