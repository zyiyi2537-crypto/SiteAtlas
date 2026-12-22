# Article detail + column routes (burn6 B, 2026-12-22)

Base: main@6158d71. Branch: `burn6/article-routes`.

## What shipped

Generated customer sites now route published CMS articles instead of
only showing cards (with a `<details>` body excerpt) on the home page:

| Public URL (extensionless) | File | Content |
|---|---|---|
| `/articles` | `articles.html` | All published articles, newest first, column chips |
| `/articles/<slug>` | `articles/<slug>.html` | Detail: breadcrumb, title, column/date/tags, cover (virtual labelled), summary, verbatim body paragraphs, same-column related, back link |
| `/columns/<slug>` | `columns/<slug>.html` | One column's published articles |

One route table (`src/article-routes.js` `buildArticleRoutes`) drives
delivery rendering, console file writing/copying/serving, QA link
checks, sitemap and canonical, so the surfaces cannot drift.

- **Published only.** Input is the `buildFrontCollections` projection
  (articles `status==="published"`, columns visible); the route builder
  re-drops any doc carrying a non-published status or `visible:false`.
  Draft/scheduled articles have no file, no route, no sitemap entry,
  and 404 in preview and on the published site.
- **Slug allocation.** Explicit valid slugs (`[a-z0-9]+(-[a-z0-9]+)*`,
  ≤80, not reserved like `index`) are reserved first; missing/invalid
  (incl. Chinese) slugs derive deterministically from the doc id
  (`art_xxx` → `art-xxx`, else a stable hash) — never list order,
  never transliteration. Collisions get `-2/-3` in their own
  namespace (articles vs columns may share a slug).
- **Empty columns get no page.** A visible column with no published
  article renders no route and no linked chip: CMS "visible" means
  "may label published articles", not "publish an empty page".
- **Links.** Home cards link title + 阅读全文 to the detail, column
  chips to the column route, plus 查看全部文章； with ≥1 published
  article the main nav gains 最新动态 → `./articles`. Depth-1 pages
  link with `../`, so subdomain and `/sites/<slug>/` forms both work.
- **Sitemap.** Publish (and lazy backfill) scans the actual site
  directory (core + article/column files) and writes extensionless
  URLs, articles with `<lastmod>` from `updatedAt`. A confirmed draft
  sitemap list can no longer resurrect a deleted/draft URL or drop a
  live article — the published file set is authoritative; draft
  pageMeta/robots fixes still apply.
- **Canonical.** Every published page (core, index, column, detail)
  gets a canonical + OG pointing at its own extensionless URL on the
  real publish base; stale `.html`-form canonicals are rewritten.
  This also fixes the pre-existing core inconsistency (nav `./about`
  vs canonical/sitemap `/about.html`). `.html` URLs still serve;
  canonical dedupes them. Article details get `og:type=article`.
- **Review/QA coverage.** Deterministic delivery review (component
  binding, evidence ids, price/cert, numbers, forbidden terms) and
  console QA (links resolved by depth, meta, evidence red line,
  final-artifact guard) cover extra pages. Verbatim-repetition stays
  core-pages-only: listing summaries legitimately repeat across
  index/column/detail. Article `updatedAt` joined the evidence set so
  the rendered date traces.
- **No articles → no change.** `extraPages` is empty, nav and sitemap
  keep the 5-page shape (canonical/sitemap URLs become extensionless).

## Honest limits / deferred

- Renaming an article/column slug changes its URL; the old URL 404s
  after the next publish and leaves the sitemap. No CMS slug-alias
  history yet (project-slug aliases exist; article aliases are a
  follow-up if customers rename often).
- No Article JSON-LD (author/datePublished would need real supplied
  values; `og:type=article` + lastmod shipped instead), no index
  pagination (front projection caps articles at 200), no prev/next.
- Visual-review gate still screenshots the 5 core pages only; article
  pages share the same shell/theme and are QA/review-checked, but are
  not visually scored.
- GEO module-event `pages` payload still lists core pages only.

## Astra burn

`scripts/article-routes-astra.py` (gpt-6.3-astra, streaming,
reasoning_effort=max): design review before coding, diff review
after. Usage verbatim in `docs/burn6-article-routes-token-ledger.json`.
Adopted: extensionless canonical/sitemap, explicit-slug-first
allocation, sitemap = published files only, empty-column no page.
Not adopted: 301 from `.html` (kept serving for existing links;
canonical dedupes), slug-rename aliases (deferred above).
