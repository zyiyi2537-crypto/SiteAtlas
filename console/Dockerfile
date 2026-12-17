# SiteAtlas customer console — zero-dependency Node 24.
# Build from the REPO ROOT so the shared design system is in context:
#   docker build -f console/Dockerfile -t siteatlas-console .
#   docker run -d --name siteatlas-console -p 127.0.0.1:3330:3330 \
#     -v /var/lib/siteatlas-console:/data siteatlas-console
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    PORT=3330 \
    HOST=0.0.0.0 \
    CONSOLE_DATA_DIR=/data

WORKDIR /app
COPY console ./console
# Delivery core (src/delivery-service.js + its src/ dependencies, no npm deps).
COPY src ./src/
# Reviewed component library catalog (delivery-service binds only these).
COPY library ./library/

RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 3330

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3330)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Heap cap for the 1.8 GiB server.
CMD ["node", "--max-old-space-size=384", "console/server.mjs"]
