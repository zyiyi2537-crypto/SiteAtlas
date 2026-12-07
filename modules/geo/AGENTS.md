# AGENTS.md

GEO/AEO Tracker is deployable server source: Next.js 16 App Router, React 19, TypeScript, Tailwind 4, Python monitor/browser services. The primary engines are `deepseek`, `doubao`, `yuanbao`, `wenxin`, `qwen` (DeepSeek、豆包、元宝、文心一言、千问). Node package name `geo-monitor`.

## Main workflow and source of truth

- The dashboard defaults to Data Dashboard. The top-left menu is the only brand creation entry: validate remote quota, create the brand, persist a fresh isolated workspace, switch to it, then open Monitoring Questions. Selecting an existing remote brand opens/reuses its workspace (legacy bindings are recovered from stored state), never rebinds the current workspace or copies its questions/articles.
- System Settings is a separate global navigation tab for OpenAPI credentials, service access and judge configuration. Project Settings keeps the current brand's background and legacy local question data. Platform login/provider controls are not mounted and must not be reintroduced into this flow. Preserve backend sessions/history for compatibility; the current monitoring flow uses OpenAPI.
- The `Prompt Hub` navigation key renders Monitoring Questions. The default rotation view uses a server-persisted library, budget/capacity reservations and daily admission; the existing upstream daily plans remain accessible for managing unmanaged plans. This split is required by the user's 400-question library and 200 upstream slots. Question text is always exact; never rewrite it or add brand names. Upstream frequency remains fixed daily; rotation explicitly creates managed topics and stops/deletes them only after archiving response text for all selected platforms.
- `components/sovereign-dashboard.tsx` owns orchestration and adds verified results to the shared runs used by Responses, Visibility Analytics and Citations.
- `lib/shared/geo-results.ts` validates and maps AI verdicts. Collection/judge failures remain explicit errors. Do not infer sentiment or brand mention using string matching. The display index is 50 points for AI-confirmed mention plus 50 for confirmed citation.
- `services/geo-monitor/tools/ai_verifier.py` and the collector remain the AI-verification source of truth. Avoid replacing verdicts with regular expressions.
- Live brand workspace state is authoritative in Python SQLite (`brand_workspaces`); existing browser drafts migrate by exact brand ID with create-only semantics. Optimistic versions prevent an old tab overwriting newer edits. Workspace removal requires the brand master switch to be confirmed stopped, hides the brand on every device, and preserves upstream brands, archived answers, articles and reports. Unbound local drafts and demo retain the original storage abstraction.
- `data_mirror.py` owns the durable analytics replica: initial 180-day aggregates where available, recent seven-day replay capture, then overlapping three-day incremental reads every five minutes. It leases work across processes and pins each pass to its account. Page/filter/report reads never call the external analytics API; missing datasets and partial sync stay explicit. Live balances/admission/task mutations still verify upstream state.
- `lib/client/geo-upstream.ts` and `geo-cache.ts` implement authenticated account-scoped IndexedDB reads followed by server revalidation, request deduplication, bounded eviction and cross-tab invalidation. Only display GETs are cacheable; credentials, budget decisions, switches and workspace edit versions stay live. Browser cache is optional and never the sole copy of analytics. A page refresh does not resubmit a server job.

## Commands

```sh
npm install
npm test
npx tsc --noEmit
npm run lint
npm run build
```

`npm run dev` starts only Next. For a complete Windows development environment use `pwsh -File scripts/start-geo-monitor.ps1 -Open`; see `services/geo-monitor/README.md`. For the existing Linux deployment use `deploy/compose.yml` and `deploy/README.md`.

## Configuration and demo behavior

`.env.example`, service config code and Compose are configuration references. Never commit secrets, runtime databases, browser cookies or reports.

- `app/page.tsx` decides live/demo from valid `GEO_MONITOR_URL` plus `GEO_MONITOR_JWT_SECRET`; production also requires `GEO_MONITOR_ACCESS_TOKEN` unless `GEO_MONITOR_ACCESS_MODE=open` is explicitly set. Service health is not a demo-mode switch.
- Explicit `NEXT_PUBLIC_DEMO_ONLY=true` forces read-only demo; `proxy.ts` blocks APIs there. `/demo` always shows sample data. Build-time `NEXT_PUBLIC_*` changes require rebuilding.
- Bright Data presence does not decide main GEO live mode.
- Next bridge requires `GEO_BROWSER_URL`, matching `GEO_MONITOR_JWT_SECRET` / Python `MONITOR_JWT_SECRET`, matching admin tokens, and a production access token unless explicit open mode is selected. `GEO_MONITOR_ACCESS_MODE=open` removes only the webpage password; preserve origin validation and internal service authentication. `GEO_MONITOR_PUBLIC_ORIGIN` must match the browser-facing URL, including port.
- Python `MONITOR_BROWSER_URL` points to browser-service. Keep Python ports private behind Next. Linux remote authorization uses `MONITOR_REMOTE_AUTH=1` with Xvfb; only Web publishes a port.
- Current identity is single-operator with shared sessions/model configuration; there is no subscriber tenancy or billing integration.
- Optional Supabase workspace sync uses `SUPABASE_URL`/`NEXT_PUBLIC_SUPABASE_URL`, server-only `SUPABASE_SERVICE_ROLE_KEY`, `STATE_SYNC_SECRET`, and build-time `NEXT_PUBLIC_CLOUD_STORAGE_ENABLED`.
- Historical SRO/analysis routes use their own Bright Data/OpenRouter/Gemini keys. Their costs and failures are independent of the domestic GEO collector.

## Architecture

- `app/page.tsx`: configuration-based live/demo choice.
- `components/dashboard/types.ts`: provider union, labels and navigation tabs.
- `components/dashboard/tabs/project-settings-tab.tsx`: brand/site inputs.
- `components/dashboard/tabs/monitoring-questions-tab.tsx`: brand-scoped daily monitoring plans. `lib/shared/monitoring-questions.ts` normalizes platform aliases and computes prices, including existing platform selections outside the five-product catalog. Missing prices stay unavailable; frozen plans are distinct from user-disabled plans. Groups persist in brand metadata without replacing competitor follows.
- `components/dashboard/tabs/question-ai-import.tsx` defaults question intake to AI preview from free-form text or arbitrary Excel/CSV/TXT layouts. The brand-scoped `/rotation/analyze` endpoint calls the saved judge model through `tools/question_import.py`; it verifies extracted questions against source text and flags duplicates/length limits without writing the library or starting monitoring. Only explicit confirmation calls the existing library import. Model credentials remain server-side. The manual/template mode remains available.
- Owned Articles defaults batch intake to `article-ai-import.tsx` and brand-scoped `/sources/analyze`; `tools/article_import.py` verifies full source URLs (including article IDs/queries) and supplied titles, then previews duplicates and invalid rows. Confirmation updates the existing workspace URL list plus optional `brand.articleTitles`; syncing sources remains explicit. `lib/client/import-material.ts` is shared with question intake, supports arbitrary sheets and saved hyperlink targets, and never executes formulas. Remount intake on workspace changes.
- Owned article intake supports 500 articles per workspace (`OWNED_ARTICLE_LIMIT` / `MAX_OWNED_ARTICLES`), separately from question quotas and owned domain limits. Normalize and bound optional AI warnings without rejecting validated articles. Invalid or invented article URLs/titles still fail closed; over-capacity imports must report an error without silently saving a prefix.
- `owned-domains-panel.tsx` and `monitor_service/owned_sources.py` implement persistent brand-scoped domain rules. Citation bundle reads register matching article URLs in the existing source store and mark ownership without changing citation counts. Match exact DNS boundaries and optional subdomains; never infer ownership from a third-party platform name, crawl a whole domain, or delete recorded articles when a rule is removed. Read the source list after citation processing finishes.
- `components/dashboard/tabs/question-rotation-panel.tsx` and `monitor_service/rotation.py`: local question libraries scoped to brand/account; monthly/daily and actual-balance checks, least-recent-first selection, durable mutation reconciliation, 24h+ cooling and SQLite process exclusion. Never retry ambiguous creates/deletes or delete an unmanaged topic. The worker keeps managing admitted tasks when automatic admission is disabled. Reports use `rotation-evidence:<job-id>` and stable local question IDs; deleted upstream IDs are not the history source. Signed media URLs are links, not downloaded permanent evidence.
- Shared rotation supports legacy `manual`, `balanced`, and `ai` allocation. `budget_allocation.py` enforces integer-point daily/monthly pacing, real balance, slots and weighted fair shares; reserve every enabled customer's allocation atomically. Auto modes ignore legacy `daily_limit` (100 new questions/client/day safety cap). Manual runs obey the same shared share. `tools/rotation_advisor.py` receives aggregate coverage only, validates 0.8–1.2 weights and exact customer IDs, caches one attempt per Beijing day/configuration, and falls back visibly to fair sharing. Call the model outside the mutation lease; never let it submit questions or change budgets. Preserve existing reservations when customers change. Global and brand settings save through atomic `/rotation/configuration`.
- `brand-monitoring-control.tsx` is the independent brand master switch in Monitoring Questions. Brand-scoped `/monitoring` persists an admission block before upstream calls, cancels undispatched reservations, and disables managed and daily topics in bounded batches. The worker reconciles fresh upstream state and retries failed stops after restart; only confirmed stop shows closed. Daily create/enable and rotation admission share the mutation lease and enforce this switch. Preserve question participation, original plans, evidence, sources and reports; reopening permits original rotation settings but never silently enables stopped daily topics. Test stop writes with offline provider fixtures, not production customers.
- `report-center-panel.tsx` exports brand-scoped frozen snapshot (one Beijing date) and trend (15–180 days) PNG reports. `monitor_service/reports.py` merges archived replays and stable local rotation question IDs without submitting monitoring; missing/pending/failed observations are never negatives. Trend buckets are at least15days; comparisons use equally weighted common question/platform pairs only. `report-model.ts` and `unicorn-report.ts` render escaped static long-image HTML with explicit sample denominators and missing metrics. The authenticated Next image bridge fetches the owned frozen report and sends only generated HTML to the internal browser `/internal/reports/png`; isolated Chromium blocks scripts/network and uses CJK fonts. No arbitrary URL/HTML renderer is exposed to customers. Legacy frozen reports remain readable. The report library groups by Beijing creation date and filters by saved type; compact frozen summaries (including the AI Reputation score) come from `report_metadata`, never current live queries. `/reports/{id}/preview` uses the same escaped HTML as PNG and verifies the brand/report before rendering. `report-preview.tsx` loads it into a sandboxed iframe with fit/zoom and download; creating a report opens preview without forcing a PNG render.
- `components/dashboard/tabs/geo-monitor-tab.tsx`: global service access and judge configuration only; platform login UI is removed, filename is historical.
- `app/api/geo-monitor/[...path]/route.ts`, `lib/server/geo-monitor.ts`: endpoint allowlist, access cookie/token check, origin validation and server-side short-lived JWT bridge.
- `services/geo-monitor/services/monitor-service/monitor_service`: HTTP API, durable FIFO worker and SQLite jobs.
- `services/geo-monitor/services/browser-service/app`: platform adapters, browser sessions and remote authorization.
- `services/geo-monitor/tools`: collection, AI verdicts and incremental reports.
- `lib/client/sovereign-store.ts`: IndexedDB workspace persistence and optional cloud sync.
- `lib/demo-data.ts`: explicitly simulated five-platform dataset.
- `lib/server/`: historical analysis/SRO providers, HTTP deadlines and SSRF utilities.
- `lib/agent-discovery.ts`: demo-only public discovery copy and routes.

## Conventions

- Next 16 uses `proxy.ts`, not `middleware.ts`. Preserve API rate limits and explicit-demo behavior.
- Secret-bearing code belongs in `lib/server/` or route/service code. Client files start with `"use client"`.
- Validate route input using zod; cap prompt and array sizes. Every upstream call needs a deadline.
- Server-fetched user URLs pass `assertPublicHttpUrl` where applicable. Preserve the GEO bridge allowlist; do not turn it into an arbitrary proxy.
- Access tokens are exchanged for HttpOnly SameSite cookies. Judge keys are not returned by settings APIs or stored in browser drafts.
- State writes use `loadSovereignValue` / `saveSovereignValue`; do not bypass storage abstractions.
- Keep the selected-engine subset end-to-end: toolbar, job API schema, stored job, collector and results mapping.
- To add an engine, update dashboard types/labels and demo data, monitor job validation, browser adapter registration, collector validation and `lib/shared/geo-results.ts`. Add meaningful tests. Bright Data dataset IDs apply only to historical scraper routes.
- To add a tab, update `types.ts`, shell icons/metadata/render branch, then add its component.

## Verification

Run the offline Node tests, typecheck, lint and production build for relevant code changes. Browser checks need real Chrome; existing Python virtual environment includes Playwright.

```sh
python deploy/browser-smoke.py --base http://127.0.0.1:3012 --mock
python deploy/browser-smoke.py --base http://192.168.31.34:3010
```

Mock mode intercepts all API calls in the browser, selects a two-engine subset, asserts exact job fields and checks results in Responses/Visibility. It proves UI integration only. Unmocked mode checks the deployed layout without submitting collection jobs. `deploy/verify.py` checks the real access bridge and service state from the server. `deploy/remote-smoke.py` starts/cancels a real browser authorization session and belongs inside the browser container.

Report mocked browser results, real service health and real monitoring acceptance separately. OpenAPI monitoring uses the configured service; legacy browser collection requires existing platform sessions and a configured judge model. Historical paid tests (`test:scraper`, Bright Data/OpenRouter/Gemini routes) make external billable calls; run only with user-approved keys and purpose. Do not claim green health or mock results establish real collection.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
