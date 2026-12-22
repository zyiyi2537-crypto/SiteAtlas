# Burn6 placeholder/mobile subset (2026-12-22)

Model-vs-model only. Not human labels, not calibration evidence; the
burn4 manifest/prescores and burn5-hero comparison are untouched and
`humanLabel` remains null. Trust stays contaminated by the fictional
markers (see ../FIXTURES.md). Before-scores are the burn5 subset
after-scores (the main@6158d71 state); same 8 sites, same model
(gpt-6.3-astra, streaming, reasoning max), same rubric prompt shape.

## What changed in the pipeline

Root causes of placeholder 5.13/10 + catalog mobile 3, verified in
code before fixing:

1. A missing-material section was one empty dashed panel
   (Pending tag + "…待补充" + one boilerplate sentence). Sparse sites
   stacked them into whole routes that read as styled holding pages.
2. Product cards stacked three Pending marks (photo placeholder +
   description Pending + specs Pending).
3. Catalog `.sp-card` is a 128px/76px + 1fr grid, but card children
   (media/h3/p/table) each took the next grid cell, so body copy
   landed in the thumbnail-width column on desktop and mobile.
   The virtual-product label was clipped on the 128px thumbnail.
4. Ledger label cells (`overflow-wrap: anywhere`, 30% mobile) split
   English process names mid-word; light-preset CTA ledes were
   cream text on light CTA backgrounds (nearly invisible).

Fix: pending sections render as designed topic ledgers — solid card,
amber status rail, topic title + honest body left, a
"询盘可确认 · 尚未披露" (confirm via inquiry, not yet disclosed)
checklist right, per-topic layout variants (selling/contact
horizontal, history/team mirrored) and per-topic inquiry guidance so
stacked panels do not read as one repeated card; no CTA button inside
(the page inquiry section owns the ask). Product-card missing detail
consolidates into one 资料确认 mini-ledger; the photo placeholder
gets a monogram + dashed inset pattern. A sparse hero no longer
headlines a Pending lede (the intro gap stays Pending on About).
Catalog rows pin every non-media child to the text column (220px
thumbnail desktop; mobile 112px thumbnail + title row, body/spec
full width below; text-only feature cards full width), virtual
labels wrap inside their media, ledger rows stack label-over-value
on phones, light-preset CTA ledes use muted text. Pending-panel
exclusion in the repetition/QA scans is now section-level (the panel
nests divs; the old first-`</div>` regex also missed the new
`data-pending-topic` attribute and failed the console QA gate).

Astra design consult in `design-consult.md` (adopted: topic ledger
with not-yet-disclosed framing, one consolidated product pending
state, thumbnail-row mobile catalog, stacked mobile ledger;
not adopted: merging the two About panels — the plan/gap contract
counts them separately, layout variants differentiate them instead;
virtual-label caption restructure — the wrapped in-media label is
readable in the captured frames). One earlier design attempt timed
out at 600s before any usage was recorded; the retry is the ledger
entry.

## Subset re-prescore (same model/rubric/materials)

Regenerate: `node scripts/placeholder-prescore-subset.mjs`, score:
`python3 scripts/placeholder-astra.py prescore`, finalize:
`node scripts/placeholder-prescore-subset.mjs --finalize`.
Screenshots gitignored under `screenshots/` (96 PNGs), hashes in
`subset.json`/`comparison.json`. Tokens in `token-ledger.json`:
17 recorded calls, 316,091 total tokens (1 design consult + two
8-site prescore rounds; the first round exposed a repetition drop
on sparse sites, 7.75→7.00 mean, which the per-topic variants and
distinct guidance then addressed).

| site | preset/tier | placeholder before→after | mobile | overall |
|---|---|---|---|---|
| site-01 | modern/full CONTROL-ish | 8→9 | 9→9 | 8→8 |
| site-04 | frost/sparse | 3→4 | 8→8 | 6→6 |
| site-06 | vista/full | 5→6 | 8→7 | 7→7 |
| site-08 | minimal/sparse | 5→3 | 8→9 | 7→7 |
| site-10 | catalog/full | 3→9 | 3→6 | 5→7 |
| site-11 | clay/sparse | 7→5 | 8→8 | 7→7 |
| site-13 | gallery/full | 6→5 | 8→8 | 7→7 |
| site-18 | vista/partial | 4→7 | 8→9 | 6→7 |

Means: placeholder 5.13→6.00 (excluding site-01, the nearest
control, 4.71→5.57; site-01 itself swung 8→5→9 across the two
rounds with no placeholder-relevant change between them, so read
±1–2 per site as scoring variance), mobile 7.50→8.00 (catalog
3→6, the narrow-column defect is gone from the findings),
repetition 7.75→8.00, overall 6.63→7.00, motion static 0/16→0/16.
Deliverable still 0/8 and rubric-pass 0/8: trust (mean 2.88) is
fictional-marker contamination, and sparse sites still score
placeholder 3–5 — findings now call the states "designed and
honest" / "polished" but penalize the missing substance itself,
which no presentation change can supply. That is a model-vs-model
statement, not deliverability.
