// Generated-site i18n guard (burn7 i18n-en, 2026-12-22).
//
// The delivery pipeline renders one primary language (project.language,
// default zh) plus, when the customer asked for bilingual, a secondary
// version under /en/ (or /zh/). Customer materials are usually written
// in ONE language, so the other version's facts can only come from
// model translation of cited evidence. This module is the deterministic
// guard that translation must pass before it may render:
//
//   - numbers are preserved as a multiset (Chinese-numeral quantities
//     like 十年 / 三家工厂 convert to Arabic values, so "10 years" is
//     supported while an invented "20 years" is not); unit conversion
//     is therefore impossible by construction (mm -> inch changes the
//     number and is rejected);
//   - price / certification / superlative language is checked across
//     languages through equivalence groups: evidence saying 认证
//     supports "certification", evidence silent on it does not support
//     either word in either language;
//   - protected tokens (model numbers, dates, URLs, emails, ISO/CE
//     codes, percentages) must survive verbatim;
//   - script residue: an English translation may keep Chinese only as
//     a verbatim substring of the source (a retained proper noun), a
//     Chinese translation may keep Latin only for tokens the source
//     already contained (brand / model names);
//   - length-ratio bounds catch truncation and padding;
//   - forbidden terms are enforced in both languages.
//
// The guard cannot prove semantic equivalence — no regex can. It
// bounds the invention channels that matter for the evidence red line
// (numbers, prices, certifications, superlatives, places-as-proper-
// nouns are additionally checked by validateModelCopy in the delivery
// service) and anything it cannot verify fails the field, which then
// renders as an explicit translation-pending state, never as source
// text silently passed off as the other language.

export const SITE_LANGUAGES = Object.freeze(["zh", "en"]);
export const HTML_LANG = Object.freeze({ zh: "zh-CN", en: "en" });
export const OG_LOCALE = Object.freeze({ zh: "zh_CN", en: "en_US" });

export function otherLanguage(language) {
  return language === "en" ? "zh" : "en";
}

const CJK_RE = /[一-鿿]/g;
const LATIN_WORD_RE = /[A-Za-z][A-Za-z'-]*/g;

export function cjkCount(text) {
  return (String(text || "").match(CJK_RE) || []).length;
}

export function latinWordCount(text) {
  return (String(text || "").match(LATIN_WORD_RE) || []).length;
}

// Which language a customer field is written in, by script mass.
// "neutral" = no prose in either script (email, phone, model number,
// pure digits) — renders verbatim in both versions.
export function detectFieldLanguage(text) {
  // Emails / URLs are language-neutral tokens, not English prose.
  const clean = String(text || "").trim()
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, " ")
    .replace(/https?:\/\/[^\s"'<>）)]+/gi, " ")
    // Numbers with units and model codes are language-neutral spec
    // values ("125 mm", "2 kg", "DN50", "ISO 9001"), not English
    // prose — they render verbatim in both versions.
    .replace(/\b\d+(?:\.\d+)?\s*(?:mm|cm|km|kg|mg|kw|mw|hz|rpm|mpa|kpa|pa|°c|℃|%|m|g|t|w|v|a|l|ml)?\b/gi, " ")
    .replace(/\b[A-Za-z]{1,5}-?\d[A-Za-z0-9-]*\b/g, " ")
    .replace(/\b(?:ISO|CE|FDA|RoHS|UL|CCC)\b/gi, " ");
  if (!clean) return "neutral";
  const cjk = cjkCount(clean);
  const latin = latinWordCount(clean);
  if (cjk === 0 && latin === 0) return "neutral";
  if (cjk === 0) return "en";
  if (latin === 0) return "zh";
  // Mixed: the dominant script wins; a Chinese sentence carrying an
  // English brand/model token is still Chinese prose.
  return cjk >= latin ? "zh" : "en";
}

// A field needs translation for `target` only when it is prose in the
// other language. Short proper nouns (company / product names) are
// still listed as translation fields by the caller, but may fall back
// to verbatim retention — that decision lives in the caller, which
// knows the field role.
export function needsTranslation(text, target) {
  const detected = detectFieldLanguage(text);
  return detected !== "neutral" && detected !== target;
}

// ------------------------------------------------------------ numbers

export function digitNumberTokens(text) {
  return (String(text || "").match(/\d+(?:[.,]\d+)?%?/g) || [])
    .map((token) => token.replace(/,/g, "").replace(/%$/, ""));
}

const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

// Parse a Chinese numeral run （十二， 二十五， 三百， 一万二千） to a value.
// Returns null for runs that are not a well-formed quantity.
export function parseChineseNumeral(run) {
  const text = String(run || "");
  if (!text || !/^[零一二三四五六七八九十百千万两]+$/.test(text)) return null;
  let total = 0;
  let section = 0;
  let pending = null;
  for (const ch of text) {
    if (ch in CN_DIGITS) {
      if (pending !== null) return null; // 一二 is not a quantity
      pending = CN_DIGITS[ch];
    } else if (ch === "万") {
      section = (section + (pending ?? 0)) * CN_UNITS[ch];
      total += section;
      section = 0;
      pending = null;
    } else {
      const unit = CN_UNITS[ch];
      section += (pending ?? 1) * unit;
      pending = null;
    }
  }
  return total + section + (pending ?? 0);
}

// Chinese-numeral quantities with a measure word / time unit are
// facts （十年经验， 三家工厂， 五百平方米）; bare numeral characters inside
// words （一般， 一起） are not. Only the quantity+unit form converts.
const CN_QUANTITY_RE = /([零一二三四五六七八九十百千万两]+)(年|家|个|款|项|人|台|套|条|座|平方米|㎡|%|倍|层|间|亩|吨|公斤|千克|米|毫米|厘米)/g;

export function chineseQuantityValues(text) {
  const values = [];
  for (const match of String(text || "").matchAll(CN_QUANTITY_RE)) {
    const value = parseChineseNumeral(match[1]);
    if (value !== null) values.push(String(value));
  }
  return values;
}

// Every numeric value a text asserts, digits + Chinese quantities.
export function assertedNumbers(text) {
  return [...digitNumberTokens(text), ...chineseQuantityValues(text)];
}

function multiset(values) {
  const map = new Map();
  for (const value of values) map.set(value, (map.get(value) || 0) + 1);
  return map;
}

// ------------------------------------------------- claim equivalence

// Cross-language equivalence groups for the evidence red line. A term
// from a group may appear in rendered/translated text only when the
// evidence contains some term of the same group (either language).
export const CLAIM_GROUPS = Object.freeze([
  { id: "price", terms: ["price", "pricing", "价格", "报价", "售价", "定价"] },
  { id: "certification", terms: ["certified", "certification", "certificate", "认证", "证书", "资质", "检测报告"] },
  { id: "superlative", terms: ["leading", "best", "largest", "biggest", "number one", "world-class", "world class", "top-rated", "top rated", "领先", "最好", "最大", "第一", "唯一", "行业标杆"] },
  { id: "guarantee", terms: ["guarantee", "guaranteed", "guarantees", "保证", "保修", "质保"] },
]);

function groupHits(text) {
  const lower = String(text || "").toLowerCase();
  const hits = new Map(); // groupId -> first matched term
  for (const group of CLAIM_GROUPS) {
    for (const term of group.terms) {
      const found = /^[a-z ]+$/.test(term)
        ? new RegExp(`\\b${term.replace(/ /g, "\\s+")}\\b`).test(lower)
        : lower.includes(term);
      if (found) { hits.set(group.id, term); break; }
    }
  }
  // Currency amounts are price claims in any language.
  const money = lower.match(/[$¥€£]\s?\d/);
  if (money && !hits.has("price")) hits.set("price", money[0]);
  const iso = lower.match(/\biso\s?\d+\b/);
  if (iso && !hits.has("certification")) hits.set("certification", iso[0]);
  return hits;
}

// Claim groups asserted by `text` but not supported by `evidenceText`.
export function unsupportedClaims(text, evidenceText) {
  const evidenceGroups = groupHits(evidenceText);
  const problems = [];
  for (const [groupId, term] of groupHits(text)) {
    if (!evidenceGroups.has(groupId)) {
      problems.push(`unsupported ${groupId} claim "${term}" has no equivalent in the cited evidence`);
    }
  }
  return problems;
}

// --------------------------------------------------- protected tokens

// Tokens a translation must carry over byte-for-byte: URLs, emails,
// ISO/CE/FDA/RoHS codes, dates, model-like alphanumeric codes
// (contains both a letter and a digit, e.g. DN50, 304SS, X200).
export function protectedTokens(text) {
  const src = String(text || "");
  const tokens = new Set();
  for (const match of src.matchAll(/https?:\/\/[^\s"'<>）)]+/gi)) tokens.add(match[0]);
  for (const match of src.matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)) tokens.add(match[0]);
  for (const match of src.matchAll(/\b(?:ISO|CE|FDA|RoHS|UL|CCC)\s?-?\d*\b/gi)) {
    if (/\d/.test(match[0]) || /^(?:CE|FDA|RoHS|UL|CCC)$/i.test(match[0].trim())) {
      tokens.add(match[0].replace(/\s+/g, " ").trim());
    }
  }
  for (const match of src.matchAll(/\b\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?\b/g)) tokens.add(match[0]);
  for (const match of src.matchAll(/\b(?=[A-Za-z0-9-]*\d)(?=[A-Za-z0-9-]*[A-Za-z])[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\b/g)) {
    tokens.add(match[0]);
  }
  return [...tokens];
}

// ------------------------------------------------------ the guard

// validateTranslation({source, translated, target, forbidden})
// -> problems[] (empty = may render). `target` is "en" | "zh".
export function validateTranslation({ source, translated, target, forbidden = [] } = {}) {
  const problems = [];
  const src = String(source || "").trim();
  const out = String(translated || "").trim();
  if (!src) return ["source text is empty"];
  if (!out) return ["translation is empty"];
  if (/<[a-z][^>]*>/i.test(out)) problems.push("translation contains HTML markup");
  if (out === src && needsTranslation(src, target)) {
    problems.push("translation is identical to the source text");
  }

  // Numbers: exact multiset, Chinese quantities converted. A dropped
  // or invented figure is a changed fact, not a translation choice.
  const srcNumbers = multiset(assertedNumbers(src));
  const outNumbers = multiset(assertedNumbers(out));
  for (const [value, count] of outNumbers) {
    if ((srcNumbers.get(value) || 0) < count) {
      problems.push(`number "${value}" in translation is not in the source`);
    }
  }
  for (const [value, count] of srcNumbers) {
    if ((outNumbers.get(value) || 0) < count) {
      problems.push(`source number "${value}" is missing from the translation`);
    }
  }

  problems.push(...unsupportedClaims(out, src));

  for (const token of protectedTokens(src)) {
    if (!out.toLowerCase().includes(token.toLowerCase())) {
      problems.push(`protected token "${token}" was not preserved verbatim`);
    }
  }

  for (const term of forbidden) {
    if (term && out.toLowerCase().includes(String(term).toLowerCase())) {
      problems.push(`translation contains forbidden content "${term}"`);
    }
  }

  // Script residue.
  if (target === "en") {
    for (const run of out.match(/[一-鿿]+/g) || []) {
      if (!src.includes(run)) {
        problems.push(`English translation contains untranslated Chinese "${run.slice(0, 20)}"`);
      }
    }
    if (latinWordCount(out) === 0 && cjkCount(src) > 0) {
      problems.push("English translation contains no English words");
    }
  } else if (target === "zh") {
    const srcLatin = new Set((src.match(LATIN_WORD_RE) || []).map((w) => w.toLowerCase()));
    const foreign = (out.match(LATIN_WORD_RE) || [])
      .filter((word) => word.length > 2 && !srcLatin.has(word.toLowerCase()));
    // A retained brand/model token or two is normal; a sentence of
    // new English on the Chinese page is untranslated residue.
    if (foreign.length > 3) {
      problems.push(`Chinese translation contains untranslated English: ${[...new Set(foreign)].slice(0, 6).join(", ")}`);
    }
    if (cjkCount(out) === 0 && latinWordCount(src) >= 1) {
      problems.push("Chinese translation contains no Chinese characters");
    }
  }

  // Length ratio: zh->en expands (roughly 2-4x characters), en->zh
  // contracts. Bounds are wide; they catch truncation/padding only.
  // Short fields (names, labels) are exempt — ratios are meaningless.
  if (src.length >= 30) {
    const ratio = out.length / src.length;
    const [min, max] = target === "en" ? [0.7, 7] : [0.12, 1.6];
    if (ratio < min || ratio > max) {
      problems.push(`translation length ratio ${ratio.toFixed(2)} is outside [${min}, ${max}] — truncated or padded`);
    }
  }
  return problems;
}
