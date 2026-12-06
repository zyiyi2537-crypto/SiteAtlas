FROM node:24.15.0-bookworm-slim

ARG PNPM_VERSION
RUN test -n "$PNPM_VERSION" \
  && npm install --global "pnpm@${PNPM_VERSION}" \
  && test "$(pnpm --version)" = "$PNPM_VERSION"

# Font-egress allowlist proxy (COD-006 fix #11): DockerSandboxRunner starts
# this script as a sidecar during the website-build step only; it is the
# build container's sole network path and CONNECTs only to
# fonts.googleapis.com / fonts.gstatic.com on port 443.
COPY font-proxy.mjs /opt/sitepilot/font-proxy.mjs
