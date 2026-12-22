# Retrieval evaluation report — lexical TF-IDF (burn3, 2026-12-22)

## What was measured, and what was not

Production evidence retrieval (`src/delivery-service.js` → now
`src/lexical-retrieval.js`) is **lexical TF-IDF only**: latin tokens +
CJK unigrams/bigrams over one customer's own evidence records. No
embeddings, no semantic search. Semantic retrieval stays **P2** until a
measured failure proves lexical retrieval is the bottleneck; the
embedding provider is an env-only reservation
(`resolveEmbeddingProvider()`, `SITEATLAS_EMBEDDING_*` in the config
registry) that reports `mode: "lexical"` in every state and never makes
a network call.

In production today retrieval is used by exactly three copy slots
(heroLede / aboutIntro / audienceText), role-filtered, and each slot's
structured base evidence ids are already in its allowed-citation set —
retrieval only supplements ranking. So this eval measures two things
separately and never averages them into a headline:

1. **production-slot** queries: the three slot query strings verbatim,
   with their role filters.
2. **evidence-question** queries: the broader questions a copy slot or
   a future ops agent would ask the same index （质检怎么做 / 交期多久 /
   起订量 / 售后保修 …). This set is a stress test for future use, not a
   description of current production traffic.

## Fixture (frozen)

`test/fixtures/retrieval-eval.json`, SHA-256
`47389599577031217c6494a751a427def6c0060da15af47f616d6107118b27eb`
(pinned in `test/retrieval-eval.test.js`; changing documents, queries
or gold labels requires a version bump + hash update + report re-run).

- 4 fictional Chinese SMB projects （精密五金 / 全屋定制家居 / 食品复合包装 /
  电子线束）, 101 evidence records shaped like `evidenceFields()` output
  (source / role / text), including CMS article/banner/asset-alt
  distractors and long generic intros that repeat 公司/产品/客户/服务.
  All companies, figures and certificates are fictional.
- 81 queries run **per project** (mirroring production's per-customer
  index): 6 production-slot, 71 evidence-question, 4 no-answer (topic
  absent from the materials). 77 queries carry graded gold labels
  (2 = directly answers, 1 = supporting).
- Categories: slot 6, synonym 21, exact 13, paraphrase 6,
  paraphrase-hard 17 (near-zero lexical overlap, e.g. 「装修完味道大不大」
  → E0/甲醛 record), confusable 4, common-noise 4, spec-model 2,
  numeric-unit 2, mixed-en 2.

Reproduce: `npm run eval:retrieval` (table), `-- --json`,
`-- --failures <variant>`.

Metric definitions: Recall@k = share of gold docs in top k; hit@5 =
**any** gold doc in top 5 (not all); MRR@10 = reciprocal rank of first
gold doc inside top 10; nDCG@5 uses the 2/1 grades. Failure = no gold
doc in top 3.

## Ablation (overall, n=77 scored queries)

| variant | R@1 | R@3 | R@5 | hit@5 | MRR@10 | nDCG@5 | slot MRR | question MRR | fail>3 |
|---|---|---|---|---|---|---|---|---|---|
| baseline-47f81ec | 0.5931 | 0.8117 | 0.8701 | 0.9481 | 0.8630 | 0.8192 | 1.0000 | 0.8514 | 6 |
| segment | 0.6320 | 0.8117 | 0.8636 | 0.9481 | 0.8894 | 0.8349 | 1.0000 | 0.8801 | 6 |
| norm | 0.6537 | 0.8485 | 0.8788 | 0.9481 | 0.8994 | 0.8566 | 1.0000 | 0.8908 | 5 |
| field | 0.6537 | 0.8528 | 0.8896 | 0.9481 | 0.9008 | 0.8609 | 1.0000 | 0.8924 | 5 |
| role-label | 0.6515 | 0.8506 | 0.8939 | 0.9481 | 0.8943 | 0.8674 | 1.0000 | 0.8854 | 5 |
| **synonym-nolabel (default)** | 0.6537 | **0.8658** | 0.8961 | 0.9481 | **0.9040** | 0.8681 | 1.0000 | **0.8959** | 4 |
| synonym (with role-label) | 0.6515 | 0.8636 | 0.9004 | 0.9481 | 0.8975 | 0.8746 | 1.0000 | 0.8889 | 4 |
| synonym-prior (candidate) | 0.6515 | 0.8636 | 0.9004 | 0.9481 | 0.8975 | 0.8770 | 1.0000 | 0.8889 | 4 |

Steps, each measured before keeping:

- **segment**: bigrams only inside contiguous CJK runs (the baseline
  stripped punctuation first and fabricated bigrams like 司产 from
  「公司。产品」), small stopword set, unigram weight 0.35.
- **norm**: BM25-style tf saturation + length normalization (b=0.45;
  0.3–0.75 swept, plateau, not a tuned point), stop indexing the
  `source` path (its English tokens were accidentally matching slot
  queries), idf without the baseline's floor of 1.
- **field**: title segment (before `·`) ×2.0, name-like roles ×1.6.
- **role-label**: structured role indexed as label tokens at 0.5 weight
  (productName→产品， qualityCheck→质检…), because a product-name record
  contains no 产品 and a QC record may never say 质检. MRR dips
  (−0.0065 vs field) while R@5/nDCG rise. Adversarial review flagged
  that this confounds the synonym step; the unconfounded ablation
  (synonym-nolabel) beat it on MRR/R@3, so role labels are **not** in
  the production default — they remain a measured candidate.
- **synonym**: query-side expansion, 12 generic SMB groups
  （质检/出厂检验， 交期/交付周期， 起订量/最小订单量， 售后/保修/质保，
  资质/证书/认证， 产能/月产量， 报价/核价， 打样/样品， 量尺/量房， 工厂/厂房，
  定制/按图， 联系方式/电话） plus the bilingual slot terms
  (company/introduction/audience → 公司/简介/服务对象）, discounted ×0.55
  so exact matches outrank synonym matches. Lexical expansion, **not**
  semantic retrieval.
- **synonym-prior** (candidate, not default): ×1.25 prior for product
  roles when the query is explicitly about 产品/主营/品类， on top of
  role labels. nDCG +0.0024 over synonym, MRR flat — not enough to
  ship a special-case rule.

Default (synonym-nolabel = segment+norm+field+synonym) vs baseline:
MRR +0.0411, paired bootstrap 95% CI **[+0.0011, +0.0856]**
(wins/losses/ties 10/4/63), R@3 +0.0541, R@5 +0.0260, nDCG@5 +0.0489.
The CI barely excludes zero and the fixture is self-authored (see
validity threats): treat this as a directional improvement consistent
across metrics, not proof of real-customer gain. Bootstrap resamples
queries, but queries cluster inside 4 projects, so true uncertainty
is wider than the interval shown. Production-slot queries are MRR 1.0
under every variant including the baseline — retrieval is not the
bottleneck for what production does today.

Per-category MRR, baseline → default: synonym 0.893→0.976, exact
0.900→1.000, confusable 0.750→1.000, paraphrase-hard 0.647→0.683,
paraphrase 1.000→0.917, common-noise 1.000→0.625 (see taxonomy),
slot/spec/numeric/mixed-en 1.000→1.000.

## Failure taxonomy

Remaining top-3 failures under the default variant: **4, all
paraphrase-hard with near-zero lexical overlap** —

| query | gold | why lexical fails |
|---|---|---|
| 能不能先做几个看看效果 | 最小订单量/样品 record | no shared content bigram; intent （试做） is implicit |
| 装修完味道大不大 | E0 环保/甲醛 record | 味道↔甲醛释放 is world knowledge, not vocabulary |
| 装吃的东西安全吗 | 食品生产许可 record | 安全↔许可/卫生规范， no overlap beyond 的/东西 |
| 线会不会烧起来 | UL 阻燃线 record | 烧↔阻燃 is a causal inference |

Taxonomy of everything observed, cheapest fix first:

1. **Vocabulary mismatch with known synonyms** （质检/交期/起订量…):
   fixed cheaply by the synonym groups; synonym-category MRR
   0.893→0.976. New groups should be added only from real query logs,
   not invented per-fixture.
2. **Long generic intro swamping** (baseline: intro ranked top for
   equipment/QC questions): fixed by length normalization + idf floor
   removal. The mirror-image cost is common-noise below.
3. **Common-noise / category queries** (「公司主要产品有哪些」): MRR
   1.000→0.625 is partly a metric artifact — baseline "won" by ranking
   the grade-1 intro first while product names (grade 2) sat below
   rank 5 (baseline common-noise nDCG@5 0.185 → default 0.398,
   R@5 0.333→0.583). The real residual: short generic records
   (audience) still outrank product names on 主要/产品 unigrams. The
   A product-role prior was measured as a candidate (nDCG +0.0024 on
   the role-label stack, MRR flat) and not shipped.
4. **CMS distractor records** (article summaries repeating 质检/交期）:
   ranked above gold under baseline (e.g. 交货要多久 → article summary
   first); length norm + role labels demote them. No hard role
   exclusion was added — articles are legitimate evidence for some
   slots, and production role filters already scope the three slots.
5. **No-answer fabrication**: on the 4 absent-topic queries every
   variant returns hits (mean 7.5 of max 10; default mean top score
   3.42, max 7.70). Lexical retrieval has **no abstention**; a scored
   hit is not evidence the topic exists. A `coverage` field (share of
   the query's own token weight matched) is now returned per hit, but
   measured separation is weak: no-answer top-hit coverage
   0.036–0.407 vs evidence-question median 0.426 (min 0.041) — **not**
   a reliable threshold on this fixture, so none is enforced. Callers
   must not cite on score alone; the slot base-id + role-filter design
   is the current guard.
6. **Near-zero-overlap paraphrase / implicit intent** (the 4 remaining
   failures): not fixable by more synonym groups without overfitting
   the fixture. This is the only category where semantic retrieval
   would plausibly help, and it does not occur in today's three
   production slot queries.

Not measured (known gaps): English-only materials, traditional
Chinese, typos, negation （不含/没有）, duplicate/near-duplicate records,
very long single-field materials, >100-record customers, real customer
query distribution. Fixture categories with n≤4 (spec, numeric,
mixed-en, confusable, common-noise) are smoke checks, not estimates.

## Validity threats (read before quoting numbers)

- Gold labels, queries, documents and improvements share one author;
  synonym groups were written knowing the vocabulary gap they close.
  Numbers are an internal regression yardstick, **not** an estimate of
  real-customer performance.
- Fictional materials are cleaner than real SMB intake (no typos, no
  half-filled fields, no copied boilerplate from other companies).
- Per-project corpora (~25 records) match today's intake shape; recall
  will degrade as records per customer grow.
- The evidence-question set invents a query distribution production
  does not have yet. If an ops/QA surface ships, its real queries must
  replace this set before any semantic-retrieval decision.

## Semantic (embedding) P2 trigger — measurable, not yet met

Revisit semantic retrieval when **any** of these is measured on real
materials/queries (not this fixture):

1. A shipped surface asks free-form questions of the index (ops agent,
   customer QA) **and**, on ≥200 real held-out queries from ≥15
   customers (dual-annotated, never used for tuning), lexical Hit@3 on
   answerable queries is <90% or ≥10% of top-3 failures are
   independently labelled expression mismatch (the paraphrase-hard
   pattern at production scale). A semantic candidate must then beat
   lexical Hit@3 by ≥5 percentage points with a project-clustered
   paired 95% CI excluding zero, without raising no-answer false
   answers by >1pp.
2. Slot citation quality is shown to fail because retrieval ranked the
   wrong evidence into a slot's allowed set (today: slot MRR 1.0,
   base ids already included — no such evidence).
3. Records per customer routinely exceed ~100 and lexical R@5 on a
   re-labelled real set drops below 0.85.

Until then: keep lexical, grow synonym groups only from real logs,
and do not describe this system as semantic/RAG-embedding search.
`modules/retrieval` (Python) remains a separate co-deployed module;
nothing here wires it into the delivery core.

## Adversarial review

gpt-6.3-astra (reasoning_effort=max, Jojocode streaming surrogate)
reviewed the design and numbers before the default was chosen:
4,724 input / 11,319 output tokens (8,405 reasoning; 16,043 total).
Its main points: the fixture is a development set, not independent
generalization evidence; queries cluster in 4 projects so query-level
bootstrap understates uncertainty; role-label confounds the synonym
step and should be cut pending an unconfounded ablation — that
ablation (synonym-nolabel) won and became the default; no-answer
abstention is an independent production gap and 4 queries cannot
calibrate a threshold (coverage signal added, measured weak, not
enforced); do not add a common-noise special rule yet (prior measured
as candidate, not shipped); semantic P2 trigger should be ≥200 real
held-out queries from ≥15 customers with dual annotation, lexical
Hit@3 <90% or ≥10% expression-mismatch failures, and semantic must
beat lexical Hit@3 by ≥5pp with project-clustered CI excluding zero.
It concurred semantic retrieval is not justified by this evidence.
