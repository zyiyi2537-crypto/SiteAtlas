# Burn5 hero-generation subset (2026-12-22)

Model-vs-model only. Not human labels, not calibration evidence; the
burn4 manifest/prescores are untouched and `humanLabel` remains null.
Trust stays contaminated by the fictional markers (see ../FIXTURES.md).

## What changed in the pipeline

Root causes of hero 4.5/10 + motion probe 32/40 static, all verified
in code before fixing:

1. Dark presets hid the hero visual: `.sp-hero-panel, .sp-counter-row
   { display: none }` — first viewport was an empty gradient.
2. Light presets (clay/catalog/nameplate/frost/vista) never re-tinted
   the base dark `.sp-hero-banner::before`, so dark title/lede text
   sat on a dark gradient (hero 2–4, contrast findings).
3. Motion was a 24s gradient scale drift: ~0 changed pixels in the
   probe's 450ms frame gap. Ease-in-out alternate animations also
   start in a velocity dead zone, and a sheen starting off-card is
   invisible for its first seconds — negative animation delays start
   every layer mid-cycle, which is also what a visitor should see.
4. Catalog 88px title / vista image-above-title pushed CTAs out of
   the first viewport (mobile 3–6).

Fix: evidence visual card (supplied/virtual imagery with product
caption + 虚拟产品仅供浏览 labels, second-image overlap card;
product-line index card with one evidenced spec per line when no
imagery; honest Pending otherwise), eyebrow = supplied audience
clause (omitted when absent), evidenced spec strip, glow + sheen +
Ken Burns motion (grid drift only on tech/industrial/modern/
catalog/nameplate), light-preset layer re-tint + footer/counter
contrast, catalog/vista/frost sizing, vista mobile copy-before-image.
Astra design consult in `design-consult.md` (adopted: solid index
card, smaller overlap card, spec strip not KPI counters, grid only
where it fits preset character, vista mobile order; not adopted:
disabling grid wherever an image moves — sparse/no-image heroes
need the background layer).

## Subset re-prescore (same model/rubric/materials)

8 sites: worst heroes + site-13 gallery as unchanged-hero control.
Regenerate: `node scripts/hero-prescore-subset.mjs`, score:
`python3 scripts/hero-astra.py prescore`, finalize:
`node scripts/hero-prescore-subset.mjs --finalize`.
Screenshots gitignored under `screenshots/` (96 PNGs), hashes in
`subset.json`/`comparison.json`. Tokens in `token-ledger.json`
(1 design consult + 8 prescores + 1 HTTP 524 retry on site-13).

| site | preset/tier | hero before→after | overall | motion after |
|---|---|---|---|---|
| site-01 | modern/full | 5→9 | 7→8 | moving/moving |
| site-04 | frost/sparse | 4→6 | 6→6 | moving/moving |
| site-06 | vista/full | 3→6 | 6→7 | moving/moving |
| site-08 | minimal/sparse | 5→7 | 6→7 | moving/moving |
| site-10 | catalog/full | 2→6 | 5→5 | moving/moving |
| site-11 | clay/sparse | 3→6 | 6→7 | moving/moving |
| site-13 | gallery/full CONTROL | 7→8 | 7→7 | n/a (unchanged) |
| site-18 | vista/partial | 3→7 | 6→6 | moving/moving |

Means: hero 4.00→6.88 (excluding control 3.57→6.71; control itself
moved +1 with no hero change, so read ~±1 as scoring variance),
overall 6.13→6.63, motion static 10/16→0/16 probes. Deliverable
still 0/8 and rubric-pass 0/8: trust (mean 2.5) is fictional-marker
contamination, placeholder mean fell 5.63→5.13, catalog mobile stays
3 (narrow feature columns below the hero, out of this scope).
Two findings (site-13/18) cite a `<vktis>` tag that does not exist
in the generated pages (grep-verified) — model error, scores kept
as returned. Hero is no longer the weakest dimension on this subset;
that is a model-vs-model statement, not deliverability.
