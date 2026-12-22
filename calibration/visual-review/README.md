# Visual-review rubric calibration — 20-site protocol

Purpose: measure whether the rubric (`src/visual-review.js`,
`VISUAL_RUBRIC_VERSION`) and its `VISUAL_PASS` thresholds separate
sites a human would ship to a paying SMB customer from sites they
would reject. The primary safety metric is the **false-pass rate**
(human rejects, gate ships) — that is the failure class that reached
a customer on 2026-12-16/21. Until this protocol has run on real
labels, rubric scores are uncalibrated and must be described that way.

`scripts/visual-calibration.mjs` does the comparison. It never
fabricates labels and refuses to emit agreement metrics below 20
fully labeled, paired sites (exit 2, coverage report only).

A generated fixture set now exists (`manifest.json`, 20 fictional
pipeline-built sites, `humanLabel` still null everywhere) — see
`FIXTURES.md` for its composition, the hero-type gap, and why the
astra pre-scores beside it are model-vs-model only.

## Sampling (20 sites)

Start from `manifest.template.json`. The strata are a sampling plan,
not labels:

- **Industries**: 10 SMB manufacturing/trade verticals × 2 sites.
- **Hero types**: static / video / canvas / css-animation all
  represented — motion evidence interacts with the hero score.
- **Expected band** (selector's prior, recorded before labeling):
  ship / borderline / reject roughly balanced. A set of 20 obvious
  ships calibrates nothing; borderline and reject sites are where
  thresholds earn their keep. The prior is never shown to raters and
  never used as a label.
- **Sources**: generated candidates and labeled pilots only. No real
  customer material, no PII. Record `source.candidateHash` so the
  exact build is reproducible.

For each site, capture the same evidence the gate sees: desktop +
mobile full-page screenshots of every route plus labeled hero
first-viewport frames, and record each frame's `route`, `viewport`,
`kind`, and `sha256` in the manifest. Labels bind to those hashes —
if the site is regenerated, it is a new site, not a relabel.

## Labeling

1. **Two independent raters** score every site blind: screenshots
   only, no model verdict, no expected band, no other rater's scores.
   Each records the 8 rubric dimensions (0–10 integers, same anchors
   as `VISUAL_RUBRIC`), `overall`, `deliverable`, `blind: true`, and
   `labeledAt`.
2. **Adjudication**: a third person, blind to the model verdict and
   the expected band (both anchor decisions), resolves disagreements into
   `humanLabel.adjudicated`, recording `adjudicator`. Dimensions
   differing by ≥3 between raters must be discussed, not averaged
   silently; note the resolution in `humanLabel.notes`.
3. Raters judge presentation, not invented facts: pending/honest-gap
   states follow the same rules as the rubric prompt (a site with few
   supplied facts can still be deliverable if complete and honest).

Train raters first on a separate frozen anchor set (clear ship/reject
and near-cutoff cases per hero type); anchors are never part of the
20. Randomize site order per rater and cap session length — fatigue
and ordering effects are label noise the harness cannot detect.

## Model results

`results.json` (one entry per site, captured from QA report or the
visual-review service, same rubric version):

```json
{
  "rubricVersion": "2026-12-22.2",
  "model": "<model id that produced the verdicts>",
  "generatedAt": "<ISO timestamp>",
  "sites": [
    { "id": "site-01", "scores": { "trust": 0, "hero": 0, "hierarchy": 0,
      "whitespace": 0, "repetition": 0, "placeholder": 0, "mobile": 0,
      "form": 0 }, "overall": 0, "deliverable": false, "findings": [], "passed": false,
      "screenshotHashes": ["<sha256 of every labeled frame>"],
      "motion": [ { "viewport": "desktop", "state": "not_applicable", "pass": true } ] }
  ]
}
```

`screenshotHashes` must exactly match the manifest's labeled frames
(protocol runs refuse unbound results), and protocol composition is
enforced (every hero type ≥2 sites, every expected band ≥3).
`passed` is the full gate result including motion evidence, copied
from the QA report — not recomputed from scores. (Example above is a
schema illustration with placeholder zeros, not data.)

## Running

```sh
node scripts/visual-calibration.mjs \
  --manifest calibration/visual-review/manifest.json \
  --results calibration/visual-review/results.json \
  --out calibration/visual-review/report.json
```

Exit 0 = protocol metrics computed; 3 = provisional (sub-protocol
`--min-sites`, smoke only); 2 = insufficient labels (coverage only);
1 = malformed input. `--min-sites` below 20 exists only to smoke-test
the pipeline; such reports are stamped `provisional: true` and must
not be quoted as calibration evidence.

## Reading the report

- `passConfusion.falsePassRate` first, with its Wilson 95% interval:
  0 false passes in ~10 human-rejected sites is still compatible
  with a true rate above 25%. Quote counts (`falsePassCounts`), not
  just the rate. The sample is stratified/enriched, so pooled rates
  are not production-population rates; check `byExpectedBand`. Any false pass gets a named
  site id; inspect its frames before touching thresholds.
- Per-dimension `mae`/`bias`/`spearman`: bias shows systematic
  leniency/severity (e.g. model +1.5 on placeholder); low Spearman
  means the dimension does not rank sites the way humans do.
- `interRater.dimensionMae` bounds meaningful agreement: if raters
  disagree by 1.5 on a dimension, model MAE of 1.4 is at the noise
  floor, not a defect.
- Human pass = `VISUAL_PASS` thresholds on adjudicated scores
  (finding severity is not labeled). Model pass includes motion.

## Tuning guardrails

- Do not tune thresholds/prompts on these 20 and then claim
  validation on the same 20. Tune if needed, then collect a fresh
  holdout set (another 20, same strata) and report on that.
- Rubric or threshold changes bump `VISUAL_RUBRIC_VERSION`; labels
  and results from the old version cannot calibrate the new one (the
  script rejects version mismatches). Re-labeling is required, or the
  change ships explicitly uncalibrated.
- 20 sites gives coarse rates (one false pass = 5% of the set).
  Treat results as a smoke alarm, not a precision instrument; grow
  the set before making fine threshold claims.
