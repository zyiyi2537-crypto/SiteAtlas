# Retrieval module — origin

This directory is the **retrieval module** of SiteAtlas, moved in during
Phase 1 (repo unification, 2026-12-07) from the user's CodeAtlas repo
(`github.com/zyiyi2537-crypto/-CodeAtlas`), which remains unchanged as the
read-only source. The copy is verbatim except for the exclusions below;
**moved code's behavior is unchanged**.

- Governing spec: `docs/PRD-SITEATLAS.md` ch. 5 (module 2, built-in
  retrieval, requirements R-0…R-13) and decisions P-1…P-4 in ch. 3.
- Contents: Python FastAPI backend (`backend/`), Vue console (`frontend/`),
  plus the source repo's `deploy/`, `design/`, `docs/`, `fixtures/` and
  top-level READMEs / DELIVERY_SUMMARY.md.
- Excluded from the move: `.git/`, caches and build artifacts, and most
  of `.github/` (module CI is superseded by the unified repo's
  workflows). Exception: `.github/workflows/ci.yml` is included verbatim
  because `backend/tests/test_deploy_https.py` reads it and asserts the
  module's CI holds no production deployment path and pins every action
  by full SHA. It is inert at this location (GitHub only runs workflows
  from the repo root) — it serves as the test's fixture, exactly as in
  the source repo.
- `blog/` (Astro blog) was initially excluded per merge design §4.5 (out
  of product scope), then included verbatim as a move-scope correction:
  the frontend suite's `mobileLayout.test.ts` reads
  `blog/src/layouts/BaseLayout.astro`, so the suite cannot pass without
  it. It remains out of product scope — present as source material the
  tests depend on, not as a product surface.
- Runtime shape (unchanged): Python service; MySQL 8 + Chroma stay the
  module's own stores (PRD P-3 — databases are not merged).
- Tests: `backend/tests` (pytest) and `frontend` vitest, run by the
  unified repo's `phase1-suites` GitHub Actions workflow.
