# Calibration fixture set (burn4, 2026-12-22)

20 fictional sites generated through the real delivery pipeline so the
visual-review rubric calibration protocol (`README.md`) has a labeled-ready
set waiting for blind human raters. **The rubric is still uncalibrated**:
`humanLabel` is `null` on all 20 sites, no agreement metrics exist, and
nothing here may be quoted as calibration evidence.

## What is in the set

- **Strata** (`fixture-spec.json`): 10 SMB industries × 2 sites (machinery,
  electronics, building-materials, outdoor-gear, auto-parts,
  food-processing, textiles, chemicals, furniture, lighting), following
  `manifest.template.json`. Expected band (selector's prior, never shown
  to raters, never a label): 7 ship / 7 borderline / 6 reject, realized by
  materials completeness — full (intro, audience, 4 products with specs,
  selling points, factory, history, contact, virtual product imagery) /
  partial (short intro, 3 products, few specs, no factory/history) /
  sparse (name + product names, pending panels dominate).
- **Presets**: all 13 console style presets represented (modern, minimal,
  industrial, classic, retail, tech, corporate, clay, catalog, nameplate,
  frost, vista, gallery), palettes copied from `console/server.mjs`
  `STYLE_PRESETS`. 18 Chinese sites, 2 English export-facing sites.
- **Materials** (`fixtures.json`): fictional companies authored by
  gpt-6.3-astra (Jojocode, streaming, reasoning max; usage in
  `token-ledger.json`), sanitized locally — tier emptiness and fictional
  markers enforced in code, not trusted to the model. Every rendered
  company name carries （虚构校准样本） / "(fictional calibration sample)";
  contacts use `example.com` and `0000` numbers; no prices,
  certifications, customer cases, or real brands. Raters should be told
  the fictional suffix is constant across the set and to ignore it for
  the trust dimension. **Known contamination**: the gate model gets no
  such instruction, so astra pre-scores (and any future model results
  on these frames) will score trust low and deliverable=false partly
  because of the fictional markers — site-01 pre-score: trust 2 with
  findings naming the suffix/example email/fictional address. Before a
  human labeling round whose purpose is calibrating trust/pass
  thresholds, decide explicitly whether to regenerate with
  metadata-only fictional labeling (realistic rendered contacts) so
  model and human judge the same stimulus; that regeneration is a new
  candidate set, not a relabel.
- **Generation**: `scripts/calibration-fixtures.mjs` runs
  `runDeliveryPipeline` with `chat=null` (evidence-verbatim copy), so the
  build is deterministic and reproducible without a model. Note this
  differs from production, where model copy must pass evidence
  validation; the visual difference is copy polish, and the manifest
  records the pipeline mode per site. Product imagery is deterministic
  synthetic SVG illustration, asset kind `virtual`, rendered with the
  虚拟产品仅供浏览 label (full tier: all products; partial: first two;
  sparse: none, pending-photo state).
- **Evidence** (`manifest.json`): per site, `candidateHash` (sha256 over
  materials + preset + rendered pages + asset hashes), 12 screenshots
  (5 routes × desktop/mobile full-page + desktop/mobile hero
  first-viewport, captured by the visual-review service's
  `captureScreenshots`, the exact evidence the gate sees), each with
  route/viewport/kind/sha256/bytes, plus desktop+mobile hero motion
  probe results.

## Screenshots: hashes + regeneration, not committed

240 PNGs are too large to commit usefully, so `screenshots/` and
`sites/` are gitignored and the manifest binds labels to sha256 hashes.
Regenerate with:

```sh
node scripts/calibration-fixtures.mjs   # CHROMIUM_BIN if needed
```

Full-page frames are reduced-motion and byte-stable on the same
Chromium. Hero first-viewport frames are motion-enabled, so animation
phase can shift their hash between captures; if a regenerated hash
differs from the manifest, that regenerated set is a new site for
labeling (per protocol), and the manifest must be re-issued before
raters see it — never relabel old frames. The generator refuses to
rebind existing human labels to a changed candidate unless
`--force-new-sites` is passed explicitly.

## Known composition gap: hero types

The template asks for static / video / canvas / css-animation heroes.
The delivery pipeline's hero is a CSS-animated banner on most presets;
the gallery collage declares no hero motion (scroll-driven JS). Hero
type is therefore derived from the motion probe's declared counts:
19 sites record `css-animation`, 1 (gallery) records `static`, none
record video/canvas (the template's aspirational type is kept in
`source.templateHeroType`). The harness's protocol composition
check (every hero type ≥2 sites) will therefore refuse protocol metrics
on this set alone even after labeling. Closing the gap needs
video/canvas/static sites from surfaces that actually produce them
(official-site hero, console pilots) added as further manifest entries —
not relabeling generated CSS heroes as video/canvas.

## Astra pre-scores: model-vs-model only

`astra-prescores.json` holds gpt-6.3-astra scores of the same 12 frames
per site under the exact gate rubric prompt (`prescore-requests.json`),
parsed and thresholded with the gate's own code. Purpose: eyeball
threshold behavior against the expected-band prior and give a future
labeling round a model-vs-model comparison point. They are **not**
human labels, **not** `results.json` (that file deliberately does not
exist), must not be shown to raters, and must not be copied into
`humanLabel`. `scripts/calibration-astra.py` reproduces both the
authoring and pre-score calls; every call's relay-reported usage is in
`token-ledger.json` (26 calls: 4 authoring + 22 pre-score attempts —
site-18 needed 3 attempts before a parseable verdict, findings kept
omitting the `route` field; 463,051 total tokens, 140,026 reasoning).

Pre-score outcome (model-vs-model only, trust contaminated as above):
20/20 scored, **0/20 deliverable, 0/20 passed** gate thresholds+motion.
Overall is compressed to 5–7 across bands (ship mean 6.29, borderline
6.86, reject 5.83 — borderline outscoring ship is the fictional-marker
and hero/placeholder behavior, not evidence about human judgment).
Placeholder separates bands best (ship 6.0 / borderline 5.6 / reject
4.0); hero is weak everywhere (3.8–4.9: empty gradient heroes, low
contrast on some presets, static motion evidence). These are
threshold-behavior observations for the parent, not calibration.

## Bugs the fixtures caught in the pipeline

Generating 20 varied sites through `runDeliveryPipeline` immediately
surfaced two `evidencedCounters` defects (both fixed in this branch with
regression tests in `test/aux-design.test.js`):

1. Product-line counter evidence was a substring match: materials
   containing "42号" / "2.54毫米" rendered a counter of 4 that the
   deterministic evidence review then rejected as untraceable
   (site-03). Now the digit must be a standalone token (English word:
   word boundaries).
2. Spec counters normalized through `Number()`: a supplied "1.0 m"
   rendered as "1", again an untraceable token (site-06). Now the
   supplied numeric text renders verbatim.

Hero motion is a third finding, recorded not fixed here: the generated
CSS banner drift is so subtle that the gate's own frame-difference
probe reads `static` (changedRatio ≈ 0) on 32 of 40 desktop/mobile
probes; only 1 of 20 sites (the gallery site, `not_applicable`) passes
motion on both viewports. That fails the full gate regardless of
rubric scores. Per-site motion entries are in the manifest; whether
the animation or the threshold is wrong is a product decision for the
parent, not a fixture tweak.

## Next step for a human

Recruit two blind raters + adjudicator per `README.md`, regenerate
screenshots, verify hashes against the manifest, label, then run
`scripts/visual-calibration.mjs` — remembering the hero-type gap above
must be closed (or the protocol amended explicitly) before protocol
metrics can be emitted.
