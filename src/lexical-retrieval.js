// Lexical evidence retrieval for the delivery core.
//
// Honesty contract (unchanged from the delivery-service header this was
// extracted from): this is a token + CJK-bigram TF-IDF index over the
// customer's own evidence records. There are no embeddings and no
// semantic search here. modules/retrieval is a Python embedding service
// with no in-process JS API; until a measured failure shows lexical
// retrieval is the bottleneck, semantic retrieval stays P2 and the
// embedding provider below is an env-only reservation that reports
// itself as not implemented instead of pretending to run.
//
// Measurement: test/fixtures/retrieval-eval.json (frozen) +
// scripts/retrieval-eval.mjs. The "baseline-47f81ec" variant replicates
// the pre-eval algorithm exactly so every improvement below is an
// ablation against measured numbers, not a claim. See
// docs/retrieval-eval-report.md for the numbers and failure taxonomy.

// ------------------------------------------------------------------
// Tokenization
// ------------------------------------------------------------------

// Baseline tokenizer (47f81ec): latin/digit tokens + every CJK unigram +
// bigrams over the CJK character stream with punctuation, spaces and
// latin text stripped out first. That last part fabricates bigrams
// across segment boundaries (e.g. "公司。产品" yields 司产), which the
// segmented tokenizer fixes.
// Exported for the delivery core's model-copy overlap gate, which must
// keep its exact pre-eval tokenization; retrieval uses the segmented
// tokenizer below.
export function tokenizeBaseline(text) {
  const lower = String(text || "").toLowerCase();
  const tokens = lower.match(/[a-z0-9]+/g) || [];
  const cjk = lower.match(/[一-鿿]/g) || [];
  tokens.push(...cjk);
  for (let i = 0; i + 1 < cjk.length; i += 1) tokens.push(cjk[i] + cjk[i + 1]);
  return tokens;
}

// Common CJK unigrams that carry almost no discriminating signal in SMB
// materials (particles, question words, generic verbs). Dropping them
// only matters because unigrams otherwise let a long generic intro
// match almost any Chinese query.
const STOP_UNIGRAMS = new Set([..."的了和与及是为在有等中上个们这那之也都就而或被把让从到对"]);
const STOP_BIGRAMS = new Set([
  "多久", "多少", "哪些", "什么", "怎么", "如何", "是否", "可以", "有没有",
  "我们", "你们", "公司", // 公司 appears in nearly every record; idf should
  // handle it, but the baseline idf floor of 1 keeps it scoring. Kept in
  // the stoplist only as a bigram; see ablation in the eval report.
]);

// Segmented tokenizer: bigrams only inside a contiguous CJK run, so
// punctuation / "·" / latin / digits break segments instead of being
// silently bridged. Returns tokens with a kind so scoring can weight
// bigrams (specific) above unigrams (noisy).
function tokenizeSegmented(text, { stopwords = true } = {}) {
  const lower = String(text || "").toLowerCase();
  const tokens = [];
  for (const match of lower.matchAll(/[a-z0-9]+|[一-鿿]+/g)) {
    const run = match[0];
    if (/^[a-z0-9]+$/.test(run)) {
      tokens.push({ token: run, kind: "latin" });
      continue;
    }
    const chars = [...run];
    for (const ch of chars) {
      if (stopwords && STOP_UNIGRAMS.has(ch)) continue;
      tokens.push({ token: ch, kind: "unigram" });
    }
    for (let i = 0; i + 1 < chars.length; i += 1) {
      const bigram = chars[i] + chars[i + 1];
      if (stopwords && STOP_BIGRAMS.has(bigram)) continue;
      tokens.push({ token: bigram, kind: "bigram" });
    }
  }
  return tokens;
}

export function tokenizeLexical(text) {
  return tokenizeSegmented(text).map((t) => t.token);
}

// ------------------------------------------------------------------
// Synonym expansion (query side only, discounted weight)
// ------------------------------------------------------------------

// Generic Chinese SMB-materials vocabulary: the words a copy slot or an
// ops question uses vs the words customer materials actually contain
// (质检 vs 出厂检验, 交期 vs 交付周期, 起订量 vs 最小订单量). Groups are
// deliberately small and domain-generic; expansion is discounted so an
// exact match always outranks a synonym match. This is lexical
// expansion, NOT semantic retrieval, and is reported as such.
export const SYNONYM_GROUPS = Object.freeze([
  ["质检", "质量检验", "出厂检验", "检验", "检测"],
  ["交期", "交货", "交付周期", "交付", "出货", "发货"],
  ["售后", "保修", "质保", "维修"],
  ["起订量", "最小订单量", "最小起订", "起订", "起做"],
  ["打样", "样品", "样件"],
  ["资质", "证书", "认证", "许可证"],
  ["产能", "月产量", "产量", "加工能力", "生产能力"],
  ["报价", "核价", "询价", "价格"],
  ["量尺", "量房", "上门测量"],
  ["工厂", "厂房", "生产基地", "车间"],
  ["定制", "按图加工", "来图", "非标"],
  ["联系方式", "联系电话", "电话", "邮箱"],
  // Production slot queries are bilingual ("company introduction
  // audience ..."); map their English terms onto the Chinese labels
  // customer materials actually use.
  ["company", "公司"],
  ["introduction", "简介", "介绍"],
  ["audience", "customers", "服务对象", "客户"],
]);

const SYNONYM_WEIGHT = 0.55;

function expandQueryTokens(query, baseTokens) {
  const lower = String(query || "").toLowerCase();
  const present = new Set(baseTokens.map((t) => t.token));
  const expanded = [];
  for (const group of SYNONYM_GROUPS) {
    const hit = group.some((term) => lower.includes(term));
    if (!hit) continue;
    for (const term of group) {
      if (lower.includes(term)) continue;
      for (const t of tokenizeSegmented(term)) {
        if (present.has(t.token)) continue;
        present.add(t.token);
        expanded.push({ ...t, weight: SYNONYM_WEIGHT, expanded: true });
      }
    }
  }
  return expanded;
}

// ------------------------------------------------------------------
// Index
// ------------------------------------------------------------------

export const RETRIEVAL_VARIANTS = Object.freeze({
  // Exact replication of buildEvidenceIndex at 47f81ec.
  "baseline-47f81ec": Object.freeze({
    segmented: false, stopwords: false, bm25: false,
    fieldWeight: false, synonyms: false, indexSource: true, roleLabels: false, rolePrior: false,
  }),
  segment: Object.freeze({
    segmented: true, stopwords: true, bm25: false,
    fieldWeight: false, synonyms: false, indexSource: true, roleLabels: false, rolePrior: false,
  }),
  norm: Object.freeze({
    segmented: true, stopwords: true, bm25: true,
    fieldWeight: false, synonyms: false, indexSource: false, roleLabels: false, rolePrior: false,
  }),
  field: Object.freeze({
    segmented: true, stopwords: true, bm25: true,
    fieldWeight: true, synonyms: false, indexSource: false, roleLabels: false, rolePrior: false,
  }),
  "role-label": Object.freeze({
    segmented: true, stopwords: true, bm25: true,
    fieldWeight: true, synonyms: false, indexSource: false, roleLabels: true, rolePrior: false,
  }),
  // Ablation requested by adversarial review: synonym expansion on top
  // of field, without role labels, to unconfound the two steps.
  "synonym-nolabel": Object.freeze({
    segmented: true, stopwords: true, bm25: true,
    fieldWeight: true, synonyms: true, indexSource: false, roleLabels: false, rolePrior: false,
  }),
  synonym: Object.freeze({
    segmented: true, stopwords: true, bm25: true,
    fieldWeight: true, synonyms: true, indexSource: false, roleLabels: true, rolePrior: false,
  }),
  // Production default candidate: synonym stack + a small multiplicative
  // prior for product roles when the query is explicitly about products
  // (the common-noise failure: short generic records outranking the
  // product records the query asked for). Kept only if measured.
  "synonym-prior": Object.freeze({
    segmented: true, stopwords: true, bm25: true,
    fieldWeight: true, synonyms: true, indexSource: false, roleLabels: true, rolePrior: true,
  }),
});

export const DEFAULT_RETRIEVAL_VARIANT = "synonym-nolabel";

// Records whose text is "name · label · value" (specs, processes, QC,
// certifications, milestones) carry their discriminating terms in the
// first segment; name-like roles are short and exact. Weighting those
// segments is the field-weighting step measured in the eval.
const NAME_ROLES = new Set(["companyName", "projectName", "productName", "heroTitle", "brand"]);
const TITLE_SEGMENT_WEIGHT = 2.0;
const NAME_ROLE_WEIGHT = 1.6;
const UNIGRAM_WEIGHT = 0.35;

// Structured role metadata as indexable label tokens: a productName
// record ("精密冲压件") contains no 产品, a qualityCheck record may never
// say 质检. The role is known intake metadata, so indexing its label is
// field weighting, not invented content. Labels are generic role names,
// never customer facts.
const ROLE_LABELS = Object.freeze({
  companyName: "公司名称", projectName: "公司名称", intro: "公司简介 介绍",
  audience: "服务对象 目标客户", sellingPoint: "优势 卖点",
  productName: "产品", productDescription: "产品介绍", productSpec: "产品规格参数",
  contact: "联系方式", brand: "品牌", heroTitle: "标题",
  factoryIntro: "工厂介绍", factoryLocation: "工厂地址",
  factoryProcess: "生产工艺", factoryEquipment: "生产设备",
  qualityCheck: "质量检验 质检", certification: "资质证书 认证",
  historyIntro: "公司历程 历史", founded: "成立时间", milestone: "发展历程",
  teamMember: "团队成员", assetAlt: "图片", articleTitle: "文章",
  articleSummary: "文章摘要", bannerTitle: "横幅", friendLink: "友情链接",
});
const ROLE_LABEL_WEIGHT = 0.5;

function docTokenWeights(record, opts) {
  const weights = new Map();
  const add = (token, weight) => weights.set(token, (weights.get(token) || 0) + weight);
  if (!opts.segmented) {
    const text = opts.indexSource ? `${record.source} ${record.text}` : record.text;
    for (const token of tokenizeBaseline(text)) add(token, 1);
    return weights;
  }
  const segments = String(record.text || "").split("·").map((s) => s.trim()).filter(Boolean);
  const roleWeight = opts.fieldWeight && NAME_ROLES.has(record.role) ? NAME_ROLE_WEIGHT : 1;
  segments.forEach((segment, index) => {
    const segmentWeight = opts.fieldWeight && index === 0 && segments.length > 1
      ? TITLE_SEGMENT_WEIGHT : 1;
    for (const { token, kind } of tokenizeSegmented(segment, { stopwords: opts.stopwords })) {
      const kindWeight = kind === "unigram" ? UNIGRAM_WEIGHT : 1;
      add(token, roleWeight * segmentWeight * kindWeight);
    }
  });
  if (opts.indexSource) {
    for (const { token, kind } of tokenizeSegmented(record.source, { stopwords: opts.stopwords })) {
      add(token, kind === "unigram" ? UNIGRAM_WEIGHT : 1);
    }
  }
  if (opts.roleLabels && ROLE_LABELS[record.role]) {
    for (const { token, kind } of tokenizeSegmented(ROLE_LABELS[record.role], { stopwords: opts.stopwords })) {
      add(token, ROLE_LABEL_WEIGHT * (kind === "unigram" ? UNIGRAM_WEIGHT : 1));
    }
  }
  return weights;
}

export function buildLexicalIndex(evidence, { variant = DEFAULT_RETRIEVAL_VARIANT } = {}) {
  const opts = RETRIEVAL_VARIANTS[variant];
  if (!opts) throw new Error(`unknown retrieval variant: ${variant}`);
  const docs = evidence.map((record, order) => {
    const weights = docTokenWeights(record, opts);
    let length = 0;
    for (const w of weights.values()) length += w;
    return { record, order, weights, length: Math.max(length, 1) };
  });
  const df = new Map();
  for (const doc of docs) {
    for (const token of doc.weights.keys()) df.set(token, (df.get(token) || 0) + 1);
  }
  const avgLength = docs.length
    ? docs.reduce((sum, d) => sum + d.length, 0) / docs.length : 1;
  const n = docs.length;

  const idf = (token) => {
    const d = df.get(token) || 0;
    if (!opts.bm25) return 1 + Math.log((n + 1) / (d + 1)); // baseline floor: never below 1
    return Math.log(1 + (n - d + 0.5) / (d + 0.5));
  };

  return {
    size: docs.length,
    variant,
    retrieve(query, { limit = 5, roles = null } = {}) {
      let queryTokens;
      if (!opts.segmented) {
        queryTokens = [...new Set(tokenizeBaseline(query))]
          .map((token) => ({ token, weight: 1, kind: "latin" }));
      } else {
        const seen = new Map();
        for (const { token, kind } of tokenizeSegmented(query, { stopwords: opts.stopwords })) {
          const weight = kind === "unigram" ? UNIGRAM_WEIGHT : 1;
          if (!seen.has(token)) seen.set(token, { token, weight, kind });
        }
        queryTokens = [...seen.values()];
        if (opts.synonyms) queryTokens.push(...expandQueryTokens(query, queryTokens));
      }
      const k1 = 1.2;
      const b = 0.45;
      // Query coverage: share of the query's own (non-expansion) token
      // weight a hit actually matches. Raw scores are not comparable
      // across queries and lexical retrieval has no abstention; coverage
      // is the cheap signal a caller can threshold on for no-answer
      // topics (measured in the eval report, not enforced here).
      const ownTokens = queryTokens.filter((t) => !t.expanded);
      const ownWeight = ownTokens.reduce((sum, t) => sum + t.weight, 0) || 1;
      const productQuery = opts.rolePrior && /产品|主营|品类/.test(String(query || ""));
      return docs
        .filter((doc) => !roles || roles.includes(doc.record.role))
        .map((doc) => {
          let score = 0;
          let matchedOwn = 0;
          for (const qt of queryTokens) {
            const { token, weight } = qt;
            const tf = doc.weights.get(token) || 0;
            if (!tf) continue;
            if (!qt.expanded) matchedOwn += weight;
            if (!opts.bm25) {
              score += weight * tf * idf(token);
            } else {
              // BM25-style saturation + length normalization: a long
              // generic intro repeating 公司/产品/客户 stops outscoring
              // the short record that actually answers the query.
              const norm = tf * (k1 + 1) / (tf + k1 * (1 - b + b * doc.length / avgLength));
              score += weight * norm * idf(token);
            }
          }
          if (productQuery && ["productName", "productDescription", "productSpec"].includes(doc.record.role)) {
            score *= 1.25;
          }
          return {
            evidence: doc.record,
            score: Math.round(score * 1000) / 1000,
            coverage: Math.round((matchedOwn / ownWeight) * 1000) / 1000,
            order: doc.order,
          };
        })
        .filter((hit) => hit.score > 0)
        .sort((a, b2) => (b2.score - a.score)
          || (opts.segmented
            ? String(a.evidence.id).localeCompare(String(b2.evidence.id))
            : a.order - b2.order))
        .slice(0, limit)
        .map(({ evidence: record, score, coverage }) => ({ evidence: record, score, coverage }));
    },
  };
}

// ------------------------------------------------------------------
// Embedding provider reservation (env-only, not implemented)
// ------------------------------------------------------------------

export const EMBEDDING_ENV_VARS = Object.freeze([
  "SITEATLAS_EMBEDDING_PROVIDER",
  "SITEATLAS_EMBEDDING_BASE_URL",
  "SITEATLAS_EMBEDDING_MODEL",
  "SITEATLAS_EMBEDDING_API_KEY",
]);

// Reserved interface only. Semantic retrieval is P2 until the frozen
// lexical eval (or a real customer failure) proves lexical retrieval is
// the bottleneck. This resolver never makes a network call, never
// echoes a secret value, and reports mode "lexical" in every state so
// no caller can claim semantic search is running when it is not.
export function resolveEmbeddingProvider(env = process.env) {
  const present = EMBEDDING_ENV_VARS.filter((name) => String(env?.[name] || "").trim());
  const missing = EMBEDDING_ENV_VARS.filter((name) => !present.includes(name));
  if (present.length === 0) {
    return {
      mode: "lexical", configured: false, status: "not-configured",
      note: "No embedding provider configured; retrieval is lexical TF-IDF only.",
    };
  }
  if (missing.length > 0) {
    return {
      mode: "lexical", configured: false, status: "incomplete-env", missing,
      note: "Embedding env is partially set; retrieval remains lexical TF-IDF only.",
    };
  }
  return {
    mode: "lexical", configured: true, status: "reserved-not-implemented",
    provider: String(env.SITEATLAS_EMBEDDING_PROVIDER).trim(),
    model: String(env.SITEATLAS_EMBEDDING_MODEL).trim(),
    note: "Embedding env is present but no embedding implementation is wired; retrieval remains lexical TF-IDF only. Do not report semantic search.",
  };
}
