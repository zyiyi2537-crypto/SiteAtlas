# GEO module — origin

This directory is the **GEO module** of SiteAtlas, moved in during
Phase 1 (repo unification, 2026-12-07) from the user's geo-monitor repo
(`github.com/zyiyi2537-crypto/geo-monitor`, v1.6.0), which remains
unchanged as the read-only source. The copy is verbatim except for the
exclusions below; **moved code's behavior is unchanged**.

- Governing spec: `docs/PRD-SITEATLAS.md` ch. 6 (module 3, GEO,
  requirements G-1…G-19) and decisions P-1…P-5 in ch. 3. Upstream is the
  独角兽GEO OpenAPI; the data flow is mirror-first (local mirror, then
  local analysis).
- Contents: Next.js web app (`app/`, `components/`, `lib/`, `public/`),
  Python services (`services/geo-monitor/`: monitor-service,
  browser-service, telemetry-service), `tests/`, `scripts/`, `supabase/`,
  `deploy/`, `docs/`, and the root config files (package.json +
  package-lock.json kept so dependency versions stay pinned).
- Excluded from the move: `.git/`, `.github/`, `node_modules/`, `.next/`
  and other generated artifacts.
- Known P-4 debt carried in verbatim (behavior unchanged in Phase 1):
  the monitor service can persist the upstream API key to a plaintext
  settings file (`unicorn-settings.json`, 0600). PRD P-4 requires this to
  migrate into credential storage at integration time; the delivery
  core's `src/config-registry.js` can scan for the pattern.
- Tests: Node suite (`npm test`, tsx --test) and Python suite
  (`services/geo-monitor/tests`, pytest), run by the unified repo's
  `phase1-suites` GitHub Actions workflow.

## Sync 2026-12-16 (geo-monitor 76110ae)

Upstream optimizations synced by three-way merge against the original
base (6332749): connection safety + system backup, sentiment archive,
display cache validators, answer archive + snapshot merge, report
index/PDF, qualification semantics, rotation/report hardening, Next
16.5.1. SiteAtlas integration layers (P-2 tenant mapping, P-4 env-only
credentials, G-18 drafts, G-19 dataset_states, G-5 screenshot archive)
preserved; `snapshot_merge` gained screenshot-archive protection
mirroring video. Deliberate divergence: upstream's read-only press
media catalog (`GET /press/media`, Get Platforms tab) is NOT synced —
PRD G-17 postpones press including media-catalog mirroring; the
adapter allowlist still rejects press paths.
