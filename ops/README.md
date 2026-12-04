# SitePilot Deployment

The Compose deployment is the preferred single-host path. It publishes only on `127.0.0.1`, keeps application state in named volumes, and runs the container with a read-only root filesystem and dropped Linux capabilities.

From a checked-out SitePilot copy:

```bash
cp ops/sitepilot.env.example ops/sitepilot.env
${EDITOR:-vi} ops/sitepilot.env
set -a
. ops/sitepilot.env
set +a
npm run deploy:check
docker compose -f compose.yaml config
docker compose -f compose.yaml up --build -d
curl -fsS http://127.0.0.1:3100/health
```

Keep `ops/sitepilot.env` out of Git and backups accessible to application users. Compose persists the project store, component registry, evidence store, worktrees, and quarantine files. Back up consistently before upgrades; stop the service during a file-level backup. Restore by stopping Compose, restoring the named volumes, then starting it again.

Use `SITEPILOT_NODE_IMAGE` with a reviewed Node 24 image digest for release deployments. The default tag is for local smoke testing and is mutable. `docker compose config` validates Compose expansion but does not verify upstream image provenance.

The included Nginx file is a local-only example. Before public exposure, install a TLS vhost, enforce request rate limits, and verify firewall rules. Do not expose port 3100 directly.

This deploys only a single-instance SitePilot control plane. Compose persists project, evidence, registry, and L2 grant state in SQLite. Do not run multiple API processes or treat this as high availability; the current in-memory state cache still requires one writer. Existing JSON deployments need an explicit data migration before switching to this Compose configuration. On a 2 GB-class server, keep builds and browser QA on a separately measured worker.

Set distinct random values of at least 32 characters for `SITEPILOT_API_TOKEN`, `SITEPILOT_REVIEW_TOKEN`, and `SITEPILOT_L2_TOKEN`, plus a server-owned `SITEPILOT_REVIEWER_ID`. `npm run deploy:check` rejects missing, weak, shared, or inconsistent integration configuration without printing credentials. Never place reviewer or L2 tokens in the browser or Agent environment. The L2 token is a temporary service credential for local code generation, not the project-scoped expiring grant model required by the PRD for multi-tenant production use.

Leave all three `CODEATLAS_*` values empty when starting only the control plane; configure URL, token, and repository allowlist together before enabling live retrieval. Compose caps the API container at 384 MB and does not run Payload builds or browser QA.

Docker is not installed in the current local development environment, so the Compose image and runtime have not been exercised here. The existing `ops/install.sh` and systemd deployment remain available for hosts that do not use Compose; populate both registry/evidence paths in the environment file before using that route.

### Payload build cache and preview prerequisites

Payload candidate builds run in a network-disabled container. Prepare the pnpm store once as the non-root SitePilot runtime user, using the fixed Payload checkout and the same digest-pinned sandbox image that SitePilot will use.

    export SITEPILOT_PAYLOAD_SOURCE_ROOT=/opt/sitepilot-runtime/payload-source
    export SITEPILOT_PNPM_STORE_ROOT=/opt/sitepilot-runtime/pnpm-store
    export SITEPILOT_SANDBOX_IMAGE='registry.example/sitepilot-payload@sha256:<reviewed-digest>'
    bash ops/prepare-payload-pnpm-store.sh

The image must contain Node 24.15 or newer and the exact pnpm version declared in the Payload workspace packageManager field. The preparation container mounts source read-only, disables lifecycle scripts, and writes packages only into the dedicated cache. It records the fixed Payload commit, lockfile hash, and pnpm version; candidate builds reject a missing or mismatched manifest and mount the store read-only. Repeat cache preparation only after reviewing a new Payload source lock or image.

After preparing the cache, run `ops/configure-payload-preview.sh` as the administrator who owns the Payload source and Docker daemon. It verifies the exact commit in `sources/payload-website.lock.json`, requires the digest-pinned sandbox image and cache, and creates or validates a dedicated Docker network named by `SITEPILOT_PAYLOAD_PREVIEW_NETWORK`. The network must be `Internal=true` and carry the label `sitepilot.preview=true`.

The script intentionally stops when the Docker socket, fixed Payload source, or reviewed image is missing. It never substitutes a mutable image tag, a host network, or an unpinned source checkout.
