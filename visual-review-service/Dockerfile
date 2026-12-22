# SiteAtlas visual-review service: headless Chromium screenshots +
# vision-model rubric scoring. Built in CI; the small production server
# only pulls the image.
#   docker build -f visual-review-service/Dockerfile -t siteatlas-visual-review .
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-noto-cjk ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3340 \
    HOST=0.0.0.0 \
    HOME=/tmp \
    CHROMIUM_BIN=/usr/bin/chromium

WORKDIR /app
# Whole service dir: server.mjs + frame-diff.mjs shim (hero motion evidence).
# Workflow path filters must list every COPY source below.
COPY visual-review-service ./visual-review-service
COPY src/visual-review.js ./src/visual-review.js
COPY src/model-fallback.js ./src/model-fallback.js
COPY src/hero-motion.js ./src/hero-motion.js
COPY src/frame-diff.js ./src/frame-diff.js

RUN chown -R node:node /app
USER node
EXPOSE 3340

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3340)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--max-old-space-size=256", "visual-review-service/server.mjs"]
