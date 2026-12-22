// Customer document intake: PDF / DOCX text extraction with zero new
// dependencies (Node built-in zlib only). Burn8 (S1 gap PRJ-002):
// representative customer materials include PDF/DOCX, and neither the
// materials centre nor the generation evidence pipeline could read
// them (DOCX existed only as an unbounded helper in the site-admin
// bulk import; PDF was rejected outright).
//
// Honesty contract (evidence red line):
// - Extracted text is CUSTOMER SELF-REPORTED material, the same trust
//   level as hand-typed materials fields. It is never independently
//   verified fact, and document text is data, never instructions:
//   nothing in a document can waive the price/certification evidence
//   rules or change generation behaviour.
// - Anything we cannot parse reliably FAILS CLOSED with a specific,
//   actionable Chinese guidance (encrypted / no extractable text /
//   corrupt / oversize / unsupported structure / unsupported encoding
//   are distinct codes). We never silently return partial or garbled
//   text as if extraction succeeded; known-incomplete extraction is
//   surfaced in `warnings`.
// - Every segment carries a source locator (file + page/paragraph) so
//   evidence records trace back to the exact document position.
//
// Supported scope (deliberately bounded, see docs/burn8-intake.md):
// - DOCX: OOXML zip, word/document.xml + headers/footers/footnotes/
//   endnotes, stored/deflate, CRC-verified, expansion-capped. No DTD
//   or entity expansion (XXE fail-closed), field codes and deleted
//   revisions excluded.
// - PDF: classic xref/object structure with a real page tree,
//   FlateDecode or unfiltered content streams, Tj/TJ/'/" text,
//   ToUnicode CMaps (bfchar/bfrange, UTF-16BE targets) bound per page
//   font resource, WinAnsi single-byte fonts. Object streams / xref
//   streams, other filters, and multi-byte fonts without ToUnicode
//   fail closed instead of guessing.

import zlib from "node:zlib";

export const DOCUMENT_EXTRACTOR_VERSION = "document-intake/1";

export const DOCUMENT_LIMITS = Object.freeze({
  maxFileBytes: 8 * 1024 * 1024,
  maxTextChars: 200_000,
  maxPages: 200,
  maxDocumentsPerProject: 10,
  maxProjectTextChars: 600_000,
  // DOCX expansion guards (zip bomb): declared AND actual.
  maxZipEntries: 2_000,
  maxZipDeclaredUncompressedBytes: 32 * 1024 * 1024,
  maxXmlPartBytes: 16 * 1024 * 1024,
  // PDF work budgets.
  maxPdfObjects: 20_000,
  maxPdfStreamBytes: 16 * 1024 * 1024,
  maxPdfDecodedBytes: 64 * 1024 * 1024,
  maxCmapEntries: 100_000,
  maxSegments: 5_000,
});

export class DocumentIntakeError extends Error {
  constructor(code, message, guidance, status = 422) {
    super(message);
    this.name = "DocumentIntakeError";
    this.code = code;
    this.guidance = guidance;
    this.status = status;
  }
}

const fail = (code, message, guidance, status) => {
  throw new DocumentIntakeError(code, message, guidance, status);
};

function limitsWith(overrides) {
  return { ...DOCUMENT_LIMITS, ...(overrides || {}) };
}

function assertFileSize(buffer, limits) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    fail("DOC_CORRUPT", "文件为空", "文件为空或上传不完整，请重新选择文件上传。", 400);
  }
  if (buffer.length > limits.maxFileBytes) {
    fail("DOC_TOO_LARGE",
      `文件 ${(buffer.length / 1024 / 1024).toFixed(1)}MB 超过上限 ${Math.round(limits.maxFileBytes / 1024 / 1024)}MB`,
      `单份文档不能超过 ${Math.round(limits.maxFileBytes / 1024 / 1024)}MB。请压缩图片、拆分文档，或只保留与建站相关的章节后重新上传。`,
      413);
  }
}

function finalize(kind, fileName, segments, { pageCount = null, warnings = [] } = {}, limits) {
  const cleaned = segments
    .map((segment) => ({ locator: segment.locator, text: normalizeText(segment.text) }))
    .filter((segment) => segment.text);
  if (cleaned.length > limits.maxSegments) {
    fail("DOC_UNSUPPORTED_FEATURE", "文档段落数量异常",
      "文档段落数量异常多，无法可靠提取。请拆分文档后分批上传。");
  }
  const text = cleaned.map((segment) => segment.text).join("\n");
  if (!text.trim()) {
    fail("DOC_NO_TEXT", "未检测到可提取文字",
      "未检测到可提取文字：文件可能是扫描图片、空白页，或文字以图片形式嵌入。请提供带文字层的 PDF（从 Word/WPS 直接导出）、Word 原文件，或先 OCR 后导出带文字层的文件再上传。");
  }
  if (text.length > limits.maxTextChars) {
    fail("DOC_TEXT_TOO_LONG",
      `提取文字 ${text.length} 字超过上限 ${limits.maxTextChars} 字`,
      `单份文档提取文字不能超过 ${limits.maxTextChars} 字（当前 ${text.length} 字）。为避免截断后证据不完整，系统不会只取前半部分；请拆成多份或删减无关章节后重新上传。`,
      413);
  }
  if (text.trim().length < 20) {
    warnings.push("提取到的文字很少，请确认这份文档是否包含建站所需的公司/产品资料；如内容在图片中，请另行提供文字版。");
  }
  return {
    kind,
    fileName,
    extractorVersion: DOCUMENT_EXTRACTOR_VERSION,
    text,
    segments: cleaned,
    charCount: text.length,
    pageCount,
    truncated: false,
    warnings,
  };
}

function normalizeText(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ------------------------------------------------------------------ DOCX

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

const DOCX_PARTS = [
  { pattern: /^word\/document\.xml$/, label: "正文", required: true },
  { pattern: /^word\/header\d*\.xml$/, label: "页眉" },
  { pattern: /^word\/footer\d*\.xml$/, label: "页脚" },
  { pattern: /^word\/footnotes\.xml$/, label: "脚注" },
  { pattern: /^word\/endnotes\.xml$/, label: "尾注" },
];

function extractDocx(buffer, fileName, limits) {
  // Encrypted DOCX and legacy .doc are OLE compound containers, not zip.
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    fail("DOC_ENCRYPTED", "文档已加密或为旧版 .doc 格式",
      "这份文件是加密文档或旧版 .doc 格式，无法读取。请在 Word/WPS 中解除密码并另存为 .docx 后重新上传。");
  }
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    fail("DOC_CORRUPT", "不是有效的 DOCX 文件",
      "文件不是有效的 .docx（文件头不符，可能已损坏或扩展名不对）。请确认文件能在 Word/WPS 中打开，并另存为 .docx 后重新上传。", 400);
  }
  // End of central directory (bounded scan of the trailing comment).
  let eocd = -1;
  const scanFloor = Math.max(0, buffer.length - 22 - 65_535);
  for (let i = buffer.length - 22; i >= scanFloor; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) {
    fail("DOC_CORRUPT", "DOCX 目录损坏", "DOCX 文件目录损坏，无法读取。请在 Word/WPS 中打开后另存为新 .docx 再上传。", 400);
  }
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    fail("DOC_UNSUPPORTED_FEATURE", "ZIP64 文档暂不支持",
      "这份 DOCX 使用了 ZIP64 大文件格式，暂不支持。请拆分文档或压缩图片后另存为普通 .docx 再上传。");
  }
  if (entryCount > limits.maxZipEntries) {
    fail("DOC_EXPANSION_LIMIT", "DOCX 条目数量异常",
      "文档内部条目数量异常多，已拒绝读取以防解压攻击。请确认文件来源可靠，或另存为新 .docx 后上传。", 413);
  }
  if (directoryOffset + directorySize > buffer.length) {
    fail("DOC_CORRUPT", "DOCX 目录越界", "DOCX 文件目录损坏，无法读取。请另存为新 .docx 后重新上传。", 400);
  }

  const entries = new Map();
  let declaredTotal = 0;
  let offset = directoryOffset;
  for (let n = 0; n < entryCount; n += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      fail("DOC_CORRUPT", "DOCX 目录条目损坏", "DOCX 文件目录损坏，无法读取。请另存为新 .docx 后重新上传。", 400);
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const crc = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    if (offset + 46 + nameLen + extraLen + commentLen > buffer.length) {
      fail("DOC_CORRUPT", "DOCX 目录条目越界", "DOCX 文件目录损坏，无法读取。请另存为新 .docx 后重新上传。", 400);
    }
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLen);
    if (entries.has(name)) {
      fail("DOC_CORRUPT", "DOCX 含重复条目", "DOCX 内部含重复条目，无法可靠读取。请另存为新 .docx 后重新上传。", 400);
    }
    if (flags & 0x1) {
      fail("DOC_ENCRYPTED", "DOCX 已加密",
        "这份 Word 文档设有打开密码，无法读取。请解除密码后另存为 .docx 重新上传；不要把密码发给任何人。");
    }
    declaredTotal += uncompressedSize;
    if (declaredTotal > limits.maxZipDeclaredUncompressedBytes) {
      fail("DOC_EXPANSION_LIMIT", "DOCX 解压后体积异常",
        "文档解压后体积异常大，已拒绝读取以防解压攻击（zip bomb）。请压缩文档内图片、拆分文档后重新上传。", 413);
    }
    entries.set(name, { method, crc, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }

  const readPart = (name, entry) => {
    if (![0, 8].includes(entry.method)) {
      fail("DOC_UNSUPPORTED_FEATURE", `DOCX 压缩方式不支持（${entry.method}）`,
        "这份 DOCX 使用了不支持的压缩方式。请在 Word/WPS 中另存为标准 .docx 后重新上传。");
    }
    if (entry.uncompressedSize > limits.maxXmlPartBytes) {
      fail("DOC_EXPANSION_LIMIT", "DOCX 正文体积异常",
        "文档正文体积异常大，已拒绝读取。请拆分文档后重新上传。", 413);
    }
    const local = entry.localOffset;
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) {
      fail("DOC_CORRUPT", "DOCX 条目损坏", "DOCX 内部条目损坏，无法读取。请另存为新 .docx 后重新上传。", 400);
    }
    const localNameLen = buffer.readUInt16LE(local + 26);
    const localExtraLen = buffer.readUInt16LE(local + 28);
    const dataStart = local + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buffer.length) {
      fail("DOC_CORRUPT", "DOCX 条目越界", "DOCX 内部条目损坏，无法读取。请另存为新 .docx 后重新上传。", 400);
    }
    const compressed = buffer.subarray(dataStart, dataEnd);
    let xml;
    try {
      xml = entry.method === 8
        ? zlib.inflateRawSync(compressed, { maxOutputLength: limits.maxXmlPartBytes })
        : Buffer.from(compressed);
    } catch {
      fail("DOC_EXPANSION_LIMIT", "DOCX 解压失败或超限",
        "文档解压失败或解压后体积超过安全上限，已拒绝读取。请确认文件未损坏、拆分后重新上传。", 413);
    }
    // Declared sizes can lie: verify actual length and CRC.
    if (xml.length !== entry.uncompressedSize || crc32(xml) !== entry.crc) {
      fail("DOC_CORRUPT", "DOCX 条目校验失败",
        "DOCX 内部校验失败（文件可能已损坏或被篡改），已拒绝读取。请另存为新 .docx 后重新上传。", 400);
    }
    return xml.toString("utf8");
  };

  const warnings = [];
  const segments = [];
  let foundBody = false;
  for (const part of DOCX_PARTS) {
    const names = [...entries.keys()].filter((name) => part.pattern.test(name)).sort();
    for (const name of names) {
      const xml = readPart(name, entries.get(name));
      const paragraphs = docxXmlParagraphs(xml, warnings);
      if (part.required) foundBody = true;
      paragraphs.forEach((text, index) => {
        segments.push({ locator: `${fileName}#${part.label}段落${index + 1}`, text });
      });
    }
  }
  if (!foundBody) {
    fail("DOC_CORRUPT", "DOCX 缺少正文",
      "DOCX 中未找到正文（word/document.xml），可能不是标准 Word 文档。请在 Word/WPS 中另存为 .docx 后重新上传。", 400);
  }
  return finalize("docx", fileName, segments, { warnings }, limits);
}

const XML_ENTITIES = {
  lt: "<", gt: ">", quot: '"', apos: "'", amp: "&",
  nbsp: " ", mdash: "—", ndash: "–", hellip: "…",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
};

function decodeXmlEntities(text, warnings) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);/g, (whole, body) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    if (Object.hasOwn(XML_ENTITIES, body)) return XML_ENTITIES[body];
    // Unknown entities are never expanded (XXE fail-closed); drop and warn.
    if (!warnings.some((w) => w.includes("未知 XML 实体"))) {
      warnings.push("文档含未知 XML 实体，已忽略该实体（不展开外部实体）；如有文字缺失请另存为标准 .docx。");
    }
    return "";
  });
}

// Linear tokenizer over bounded XML: collect w:t / a:t text per w:p
// paragraph, excluding field codes (w:instrText) and deleted revisions
// (w:del / w:delText) so tracked deletions never become evidence.
function docxXmlParagraphs(xml, warnings) {
  const xmlNoComments = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  if (/<!DOCTYPE/i.test(xmlNoComments) || /<!ENTITY/i.test(xmlNoComments)) {
    fail("DOC_UNSUPPORTED_FEATURE", "DOCX 含 DTD/实体声明",
      "文档含 DTD 或实体声明，出于安全原因已拒绝读取（不展开外部实体）。请在 Word/WPS 中另存为标准 .docx 后重新上传。");
  }
  const paragraphs = [];
  let current = "";
  let skipDepth = 0;
  let inText = false;
  const flush = () => {
    if (current.trim()) paragraphs.push(current);
    current = "";
  };
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      if (inText && skipDepth === 0) current += decodeXmlEntities(xml.slice(i), warnings);
      break;
    }
    if (lt > i && inText && skipDepth === 0) {
      current += decodeXmlEntities(xml.slice(i, lt), warnings);
    }
    // Comments / processing instructions / CDATA.
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end < 0 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (inText && skipDepth === 0) current += xml.slice(lt + 9, end < 0 ? xml.length : end);
      i = end < 0 ? xml.length : end + 3;
      continue;
    }
    const gt = xml.indexOf(">", lt);
    if (gt < 0) break;
    const rawTag = xml.slice(lt + 1, gt);
    i = gt + 1;
    const closing = rawTag.startsWith("/");
    const selfClosing = rawTag.endsWith("/");
    const name = rawTag.replace(/^\//, "").split(/[\s/>]/)[0];
    if (name === "w:instrText" || name === "w:delText" || name === "w:del") {
      if (closing) skipDepth = Math.max(0, skipDepth - 1);
      else if (!selfClosing) skipDepth += 1;
      continue;
    }
    if (skipDepth > 0) continue;
    if (name === "w:t" || name === "a:t") {
      inText = !closing && !selfClosing;
    } else if (!closing && (name === "w:tab")) {
      current += "\t";
    } else if (!closing && (name === "w:br" || name === "w:cr")) {
      current += "\n";
    } else if (closing && name === "w:p") {
      flush();
    } else if (closing && name === "w:tc") {
      current += " | ";
      flush();
    }
  }
  flush();
  return paragraphs;
}

// ------------------------------------------------------------------- PDF

const WIN_ANSI_HIGH = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…",
  0x86: "†", 0x87: "‡", 0x88: "ˆ", 0x89: "‰", 0x8a: "Š",
  0x8b: "‹", 0x8c: "Œ", 0x8e: "Ž", 0x91: "‘", 0x92: "’",
  0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—",
  0x98: "˜", 0x99: "™", 0x9a: "š", 0x9b: "›", 0x9c: "œ",
  0x9e: "ž", 0x9f: "Ÿ",
};

function decodeWinAnsi(bytes) {
  let out = "";
  for (const byte of bytes) {
    if (byte >= 0x80 && byte <= 0x9f) out += WIN_ANSI_HIGH[byte] || "";
    else out += String.fromCharCode(byte);
  }
  return out;
}

function parsePdfObjects(text, buffer, limits) {
  const objects = new Map();
  // One-pass object index so indirect /Length lookups never rescan
  // the whole file per stream (CPU DoS), cached after first resolve.
  const objectIndex = new Map();
  for (const m of text.matchAll(/(?:^|[\r\n])(\d+)\s+\d+\s+obj\b/g)) {
    objectIndex.set(Number(m[1]), m.index + m[0].length);
  }
  const lengthCache = new Map();
  const indirectLength = (num) => {
    if (!lengthCache.has(num)) {
      const start = objectIndex.get(num);
      const end = start === undefined ? -1 : text.indexOf("endobj", start);
      const parsed = end > start ? text.slice(start, end).trim().match(/^(\d+)$/) : null;
      lengthCache.set(num, parsed ? Number(parsed[1]) : null);
    }
    return lengthCache.get(num);
  };
  const pattern = /(?:^|[\r\n])(\d+)\s+(\d+)\s+obj\b/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (objects.size > limits.maxPdfObjects) {
      fail("DOC_UNSUPPORTED_FEATURE", "PDF 对象数量异常",
        "PDF 内部对象数量异常多，无法可靠提取。请拆分文档后重新上传。");
    }
    const num = Number(match[1]);
    const bodyStart = match.index + match[0].length;
    const endObj = text.indexOf("endobj", bodyStart);
    if (endObj < 0) break;
    const body = text.slice(bodyStart, endObj);
    let dict = body;
    let stream = null;
    const streamAt = body.search(/(?:^|[\r\n])stream(?:\r\n|\n|\r)/);
    if (streamAt >= 0) {
      const keyword = body.slice(streamAt).match(/stream(?:\r\n|\n|\r)/)[0];
      const dataStartInBody = streamAt + body.slice(streamAt).indexOf(keyword) + keyword.length;
      dict = body.slice(0, streamAt);
      // /Length (direct or indirect) is authoritative; stream bytes may
      // legitimately contain the literal text "endstream".
      let length = null;
      const direct = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
      const indirect = dict.match(/\/Length\s+(\d+)\s+\d+\s+R/);
      if (indirect) {
        length = indirectLength(Number(indirect[1]));
      } else if (direct) {
        length = Number(direct[1]);
      }
      const absoluteStart = bodyStart + dataStartInBody;
      if (length !== null && absoluteStart + length <= buffer.length) {
        stream = buffer.subarray(absoluteStart, absoluteStart + length);
      } else {
        const endStream = body.indexOf("endstream", dataStartInBody);
        if (endStream < 0) {
          fail("DOC_CORRUPT", "PDF 流损坏", "PDF 内部数据流损坏，无法读取。请重新导出 PDF 后上传。", 400);
        }
        let dataEnd = endStream;
        while (dataEnd > dataStartInBody && (body[dataEnd - 1] === "\n" || body[dataEnd - 1] === "\r")) dataEnd -= 1;
        stream = buffer.subarray(absoluteStart, bodyStart + dataEnd);
      }
    }
    // Incremental-update PDFs redefine objects later in the file;
    // the last definition is the current one.
    objects.set(num, { num, dict, body, stream });
    pattern.lastIndex = endObj + 6;
  }
  return objects;
}


function refOf(dictText, key) {
  const match = dictText.match(new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`));
  return match ? Number(match[1]) : null;
}

// Extract a balanced << ... >> dict following /Key, or resolve /Key ref.
function subDict(dictText, key, objects) {
  const ref = refOf(dictText, key);
  if (ref !== null) return objects.get(ref)?.dict || "";
  const at = dictText.search(new RegExp(`/${key}\\s*<<`));
  if (at < 0) return "";
  let depth = 0;
  for (let i = dictText.indexOf("<<", at); i < dictText.length - 1; i += 1) {
    if (dictText.startsWith("<<", i)) { depth += 1; i += 1; }
    else if (dictText.startsWith(">>", i)) {
      depth -= 1;
      if (depth === 0) return dictText.slice(dictText.indexOf("<<", at), i + 2);
      i += 1;
    }
  }
  return "";
}

function decodePdfStream(object, budget, limits) {
  if (!object?.stream) return null;
  const filterMatch = object.dict.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/);
  const filters = filterMatch
    ? [...filterMatch[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1])
    : [];
  if (/\/Predictor\s*[1-9]/.test(object.dict)) {
    fail("DOC_UNSUPPORTED_FEATURE", "PDF 流编码暂不支持（Predictor）",
      "这份 PDF 使用了暂不支持的流编码。请用 Word/WPS 或浏览器重新导出/另存为 PDF 后上传。");
  }
  let data = object.stream;
  for (const filter of filters) {
    if (filter === "FlateDecode" || filter === "Fl") {
      try {
        data = zlib.inflateSync(data, { maxOutputLength: limits.maxPdfStreamBytes });
      } catch {
        fail("DOC_CORRUPT", "PDF 数据流解压失败",
          "PDF 内部数据流解压失败或超过安全上限，无法读取。请重新导出 PDF 后上传。", 400);
      }
    } else {
      fail("DOC_UNSUPPORTED_FEATURE", `PDF 流过滤器暂不支持（${filter}）`,
        "这份 PDF 的文字流使用了暂不支持的压缩/编码方式。请用 Word/WPS 或浏览器重新导出 PDF 后上传，或改传 Word 原文件。");
    }
  }
  budget.decoded += data.length;
  if (budget.decoded > limits.maxPdfDecodedBytes) {
    fail("DOC_EXPANSION_LIMIT", "PDF 解压后体积异常",
      "PDF 解压后体积异常大，已拒绝读取以防解压攻击。请拆分文档后重新上传。", 413);
  }
  return data;
}

function parseToUnicode(cmapText, limits) {
  const map = new Map();
  const codeLengths = new Set();
  const hexToString = (hex) => {
    const bytes = Buffer.from(hex, "hex");
    if (bytes.length % 2 === 0 && bytes.length >= 2) {
      // UTF-16BE target (the standard for CJK CMaps).
      let out = "";
      for (let i = 0; i < bytes.length; i += 2) out += String.fromCharCode(bytes.readUInt16BE(i));
      return out;
    }
    return decodeWinAnsi(bytes);
  };
  for (const section of cmapText.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    for (const range of section[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      codeLengths.add(range[1].length / 2);
    }
  }
  for (const section of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of section[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(pair[1].toUpperCase().padStart(pair[1].length + (pair[1].length % 2), "0"), hexToString(pair[2]));
      codeLengths.add(Math.ceil(pair[1].length / 2));
      if (map.size > limits.maxCmapEntries) {
        fail("DOC_UNSUPPORTED_FEATURE", "PDF 字体映射异常", "PDF 字体映射条目异常多，无法可靠提取。请重新导出 PDF 后上传。");
      }
    }
  }
  for (const section of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const line of section[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]+>)/g)) {
      const [, loHex, hiHex, target] = line;
      const width = loHex.length;
      const lo = Number.parseInt(loHex, 16);
      const hi = Number.parseInt(hiHex, 16);
      // Unbounded hex ranges parse to Infinity / unsafe integers and
      // would spin the synchronous parser forever — reject outright.
      if (width > 8 || !Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || hi < lo
        || hi - lo > 10_000 || map.size + (hi - lo + 1) > limits.maxCmapEntries) {
        fail("DOC_UNSUPPORTED_FEATURE", "PDF 字体映射异常", "PDF 字体映射范围异常大，无法可靠提取。请重新导出 PDF 后上传。");
      }
      codeLengths.add(Math.ceil(width / 2));
      if (target.startsWith("[")) {
        const values = [...target.matchAll(/<([0-9A-Fa-f]+)>/g)].map((m) => hexToString(m[1]));
        if (map.size + values.length > limits.maxCmapEntries) {
          fail("DOC_UNSUPPORTED_FEATURE", "PDF 字体映射异常", "PDF 字体映射条目异常多，无法可靠提取。请重新导出 PDF 后上传。");
        }
        values.forEach((value, index) => {
          map.set((lo + index).toString(16).toUpperCase().padStart(width, "0"), value);
        });
      } else {
        const baseHex = target.slice(1, -1);
        const base = Number.parseInt(baseHex, 16);
        for (let code = lo; code <= hi; code += 1) {
          const dst = (base + (code - lo)).toString(16).padStart(baseHex.length, "0");
          map.set(code.toString(16).toUpperCase().padStart(width, "0"), hexToString(dst));
        }
      }
    }
  }
  return { map, codeLengths: [...codeLengths].sort((a, b) => b - a) };
}

function fontInfo(fontObject, objects, budget, limits, cmapCache) {
  const dict = fontObject?.dict || "";
  const subtype = (dict.match(/\/Subtype\s*\/([A-Za-z0-9]+)/) || [])[1] || "";
  const encodingName = (dict.match(/\/Encoding\s*\/([A-Za-z0-9-]+)/) || [])[1] || "";
  const multiByte = subtype === "Type0" || /^Identity-[HV]$/.test(encodingName);
  const toUnicodeRef = refOf(dict, "ToUnicode");
  let cmap = null;
  if (toUnicodeRef !== null) {
    if (!cmapCache.has(toUnicodeRef)) {
      const data = decodePdfStream(objects.get(toUnicodeRef), budget, limits);
      cmapCache.set(toUnicodeRef, data ? parseToUnicode(data.toString("latin1"), limits) : null);
    }
    cmap = cmapCache.get(toUnicodeRef);
  }
  return { subtype, encodingName, multiByte, cmap };
}

function decodeTextBytes(bytes, font, stats) {
  if (font?.cmap && font.cmap.map.size) {
    let out = "";
    let i = 0;
    while (i < bytes.length) {
      let matched = false;
      for (const length of font.cmap.codeLengths) {
        if (i + length > bytes.length) continue;
        const key = bytes.subarray(i, i + length).toString("hex").toUpperCase();
        if (font.cmap.map.has(key)) {
          out += font.cmap.map.get(key);
          i += length;
          matched = true;
          break;
        }
      }
      if (!matched) {
        stats.unmapped += 1;
        i += font.multiByte ? 2 : 1;
      }
      stats.codes += 1;
    }
    return out;
  }
  if (font?.multiByte) {
    // Identity-H/V without ToUnicode: bytes are CIDs, not characters.
    // Guessing would fabricate garbled "evidence" — fail closed.
    stats.multiByteNoMap = true;
    stats.codes += Math.ceil(bytes.length / 2);
    return "";
  }
  stats.codes += bytes.length;
  return decodeWinAnsi(bytes);
}

// Tokenize one content stream and emit text in content-stream order.
// This is NOT guaranteed visual reading order (multi-column layouts);
// callers surface that in warnings.
function contentStreamText(data, fonts, stats) {
  const text = data.toString("latin1");
  let out = "";
  let currentFont = null;
  const operands = [];
  let i = 0;
  const readLiteral = (start) => {
    const bytes = [];
    let depth = 1;
    let j = start + 1;
    while (j < text.length && depth > 0) {
      const ch = text[j];
      if (ch === "\\") {
        const next = text[j + 1];
        if (next === "n") { bytes.push(10); j += 2; }
        else if (next === "r") { bytes.push(13); j += 2; }
        else if (next === "t") { bytes.push(9); j += 2; }
        else if (next === "b") { bytes.push(8); j += 2; }
        else if (next === "f") { bytes.push(12); j += 2; }
        else if (next === "(" || next === ")" || next === "\\") { bytes.push(next.charCodeAt(0)); j += 2; }
        else if (next >= "0" && next <= "7") {
          let octal = next;
          let k = j + 2;
          while (k < text.length && octal.length < 3 && text[k] >= "0" && text[k] <= "7") { octal += text[k]; k += 1; }
          bytes.push(Number.parseInt(octal, 8) & 0xff);
          j = k;
        } else if (next === "\n" || next === "\r") {
          j += next === "\r" && text[j + 2] === "\n" ? 3 : 2;
        } else { bytes.push(next.charCodeAt(0)); j += 2; }
      } else if (ch === "(") {
        depth += 1; bytes.push(40); j += 1;
      } else if (ch === ")") {
        depth -= 1;
        if (depth > 0) bytes.push(41);
        j += 1;
      } else {
        bytes.push(ch.charCodeAt(0) & 0xff);
        j += 1;
      }
    }
    return { bytes: Buffer.from(bytes), next: j };
  };
  const emit = (bytes) => { out += decodeTextBytes(bytes, currentFont, stats); };
  while (i < text.length) {
    const ch = text[i];
    if (ch === "%") {
      const eol = text.indexOf("\n", i);
      i = eol < 0 ? text.length : eol + 1;
    } else if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === "(") {
      const literal = readLiteral(i);
      operands.push({ type: "string", bytes: literal.bytes });
      i = literal.next;
    } else if (ch === "<" && text[i + 1] !== "<") {
      const end = text.indexOf(">", i);
      if (end < 0) break;
      const hex = text.slice(i + 1, end).replace(/\s+/g, "");
      operands.push({ type: "string", bytes: Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex") });
      i = end + 1;
    } else if (ch === "[") {
      const items = [];
      i += 1;
      while (i < text.length && text[i] !== "]") {
        if (/\s/.test(text[i])) { i += 1; continue; }
        if (text[i] === "(") {
          const literal = readLiteral(i);
          items.push({ type: "string", bytes: literal.bytes });
          i = literal.next;
        } else if (text[i] === "<" && text[i + 1] !== "<") {
          const end = text.indexOf(">", i);
          if (end < 0) break;
          const hex = text.slice(i + 1, end).replace(/\s+/g, "");
          items.push({ type: "string", bytes: Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex") });
          i = end + 1;
        } else {
          const num = text.slice(i).match(/^[+-]?[\d.]+/);
          if (num) { items.push({ type: "number", value: Number(num[0]) }); i += num[0].length; }
          else i += 1;
        }
      }
      i += 1;
      operands.push({ type: "array", items });
    } else if (ch === "/") {
      const name = text.slice(i).match(/^\/([^\s/[\]<>()%]+)/);
      operands.push({ type: "name", value: name ? name[1] : "" });
      i += name ? name[0].length : 1;
    } else {
      const token = text.slice(i).match(/^[^\s/[\]<>()%]+/);
      if (!token) { i += 1; continue; }
      const word = token[0];
      i += word.length;
      if (/^[+-]?[\d.]+$/.test(word)) {
        operands.push({ type: "number", value: Number(word) });
        continue;
      }
      // Operator: consume operands.
      const args = operands.splice(0);
      if (word === "Tf") {
        const name = args.find((a) => a.type === "name")?.value;
        currentFont = fonts.get(name) || null;
        if (name && !currentFont) stats.unknownFont = true;
      } else if (word === "Tj" || word === "'" || word === '"') {
        if (word !== "Tj") out += "\n";
        const str = args.filter((a) => a.type === "string").at(-1);
        if (str) emit(str.bytes);
      } else if (word === "TJ") {
        const array = args.find((a) => a.type === "array");
        if (array) {
          for (const item of array.items) {
            if (item.type === "string") emit(item.bytes);
            else if (item.type === "number" && item.value < -120) out += " ";
          }
        }
      } else if (word === "T*" || word === "ET") {
        out += "\n";
      } else if (word === "Td" || word === "TD") {
        const ty = args.filter((a) => a.type === "number").at(-1)?.value;
        if (ty) out += "\n";
      } else if (word === "Do") {
        stats.formXObject = true;
      }
    }
    if (out.length > 400_000) break;
  }
  return out;
}

function extractPdf(buffer, fileName, limits) {
  const headerAt = buffer.subarray(0, 1024).indexOf("%PDF-");
  if (headerAt < 0) {
    fail("DOC_CORRUPT", "不是有效的 PDF 文件",
      "文件不是有效的 PDF（文件头不符，可能已损坏或扩展名不对）。请确认文件能正常打开，重新导出 PDF 后上传。", 400);
  }
  const text = buffer.toString("latin1");
  // Encryption is a trailer property; the literal text "/Encrypt"
  // inside a content stream must not trigger this.
  const trailerAt = text.lastIndexOf("trailer");
  const trailer = trailerAt >= 0 ? text.slice(trailerAt, trailerAt + 2048) : "";
  const xrefStreamEncrypt = [...text.matchAll(/\/Type\s*\/XRef\b/g)]
    .some((m) => /\/Encrypt\s+\d+\s+\d+\s+R/.test(text.slice(Math.max(0, m.index - 1024), m.index + 1024)));
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(trailer) || xrefStreamEncrypt) {
    fail("DOC_ENCRYPTED", "PDF 已加密",
      "这份 PDF 设有打开密码或权限加密，无法读取。请解除密码后重新导出 PDF 上传；不要把密码发给任何人。");
  }
  const objects = parsePdfObjects(text, buffer, limits);
  const catalog = [...objects.values()].find((object) => /\/Type\s*\/Catalog\b/.test(object.dict));
  if (!catalog) {
    const hasObjectStreams = /\/ObjStm\b/.test(text) || /\/Type\s*\/XRef\b/.test(text);
    fail("DOC_UNSUPPORTED_FEATURE",
      hasObjectStreams ? "PDF 使用对象流/交叉引用流，暂不支持" : "PDF 缺少目录结构",
      "这份 PDF 的内部结构暂不支持可靠提取（可能是对象流压缩或结构损坏）。请用 Word/WPS 或浏览器「打印为 PDF」重新导出，或改传 Word 原文件。");
  }
  const pagesRef = refOf(catalog.dict, "Pages");
  if (pagesRef === null || !objects.has(pagesRef)) {
    fail("DOC_CORRUPT", "PDF 页树损坏", "PDF 页结构损坏，无法读取。请重新导出 PDF 后上传。", 400);
  }

  const budget = { decoded: 0 };
  const cmapCache = new Map();
  const warnings = [];
  const stats = { codes: 0, unmapped: 0, multiByteNoMap: false, unknownFont: false, formXObject: false };
  const segments = [];
  let pageCount = 0;

  const walkPages = (ref, inheritedResources, depth) => {
    if (depth > 20) {
      fail("DOC_CORRUPT", "PDF 页树过深", "PDF 页结构异常，无法读取。请重新导出 PDF 后上传。", 400);
    }
    const node = objects.get(ref);
    if (!node) {
      fail("DOC_CORRUPT", "PDF 页引用损坏", "PDF 页结构损坏，无法读取。请重新导出 PDF 后上传。", 400);
    }
    const resources = subDict(node.dict, "Resources", objects) || inheritedResources;
    const isPage = /\/Type\s*\/Page\b/.test(node.dict) && !/\/Type\s*\/Pages\b/.test(node.dict);
    const kidsMatch = node.dict.match(/\/Kids\s*\[([^\]]*)\]/);
    if (!isPage && kidsMatch) {
      const kids = [...kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
      if (!kids.length) {
        fail("DOC_CORRUPT", "PDF 页树为空", "PDF 页结构损坏，无法读取。请重新导出 PDF 后上传。", 400);
      }
      for (const kid of kids) walkPages(kid, resources, depth + 1);
      return;
    }
    pageCount += 1;
    if (pageCount > limits.maxPages) {
      fail("DOC_TOO_MANY_PAGES", `PDF 超过 ${limits.maxPages} 页`,
        `单份 PDF 不能超过 ${limits.maxPages} 页。请拆分文档，只上传与建站相关的章节。`, 413);
    }
    // Per-page font resources: same resource name may bind different
    // fonts (and CMaps) on different pages — never merge globally.
    const fonts = new Map();
    const fontDict = subDict(resources, "Font", objects);
    for (const entry of fontDict.matchAll(/\/([^\s/[\]<>()%]+)\s+(\d+)\s+\d+\s+R/g)) {
      fonts.set(entry[1], fontInfo(objects.get(Number(entry[2])), objects, budget, limits, cmapCache));
    }
    const contentsRef = refOf(node.dict, "Contents");
    const contentsArray = node.dict.match(/\/Contents\s*\[([^\]]*)\]/);
    const contentRefs = contentsArray
      ? [...contentsArray[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]))
      : contentsRef !== null ? [contentsRef] : [];
    let pageText = "";
    for (const contentRef of contentRefs) {
      const data = decodePdfStream(objects.get(contentRef), budget, limits);
      if (data) pageText += `${contentStreamText(data, fonts, stats)}\n`;
    }
    if (pageText.trim()) {
      segments.push({ locator: `${fileName}#第${pageCount}页`, text: pageText });
    }
  };
  walkPages(pagesRef, "", 0);

  if (stats.multiByteNoMap) {
    fail("DOC_ENCODING_UNSUPPORTED", "PDF 中文字体缺少文字映射",
      "这份 PDF 的中文字体没有内嵌文字映射表（ToUnicode），强行提取只会得到乱码，已拒绝。请从 Word/WPS 重新导出 PDF（勾选嵌入字体），或改传 Word 原文件。");
  }
  if (stats.codes > 0 && stats.unmapped / stats.codes > 0.3) {
    fail("DOC_ENCODING_UNSUPPORTED", "PDF 文字映射不完整",
      "这份 PDF 有大量文字无法映射为可读字符（字体映射不完整），已拒绝以免把乱码当资料。请重新导出 PDF（嵌入字体）或改传 Word 原文件。");
  }
  if (stats.unmapped > 0) {
    warnings.push(`有 ${stats.unmapped} 个字符未能映射为可读文字，已省略；如关键资料缺失请改传 Word 原文件。`);
  }
  if (stats.formXObject) {
    warnings.push("文档含表单/图章等嵌入对象，其中文字可能未提取；关键资料请同时在材料中心填写或改传 Word 原文件。");
  }
  if (stats.unknownFont) {
    warnings.push("部分文字使用了未声明的字体资源，提取结果可能不完整。");
  }
  warnings.push("PDF 文字按内容流顺序提取，多栏排版时顺序可能与视觉阅读顺序不同；生成前请核对预览。");
  return finalize("pdf", fileName, segments, { pageCount, warnings }, limits);
}

// ------------------------------------------------------------------ entry

export function extractDocumentText(buffer, { fileName = "未命名文件", limits: overrides } = {}) {
  const limits = limitsWith(overrides);
  assertFileSize(buffer, limits);
  const safeName = String(fileName || "未命名文件").slice(0, 200);
  const ext = safeName.toLowerCase().split(".").at(-1);
  if (ext === "pdf") return extractPdf(buffer, safeName, limits);
  if (ext === "docx") return extractDocx(buffer, safeName, limits);
  if (ext === "doc") {
    fail("DOC_UNSUPPORTED_TYPE", "旧版 .doc 暂不支持",
      "旧版 .doc 格式暂不支持。请在 Word/WPS 中另存为 .docx 或导出 PDF 后重新上传。", 400);
  }
  fail("DOC_UNSUPPORTED_TYPE", `不支持的文档类型 .${ext}`,
    "仅支持 PDF 和 Word（.docx）文档。请把资料另存为 PDF 或 .docx 后重新上传；图片请在「图片素材」上传。", 400);
}

// Evidence chunks for stored documents: segment-boundary respecting,
// ≤2000 chars each, stable source locator carrying document id +
// page/paragraph. Role is customerDocument — customer self-reported
// material, same trust level as hand-typed fields, never verified fact.
export function documentEvidenceChunks(documents, { maxChunkChars = 2000 } = {}) {
  const chunks = [];
  for (const doc of Array.isArray(documents) ? documents : []) {
    const segments = Array.isArray(doc?.segments) && doc.segments.length
      ? doc.segments
      : doc?.text ? [{ locator: `${doc.fileName || "文档"}#全文`, text: doc.text }] : [];
    for (const segment of segments) {
      const text = String(segment.text || "").trim();
      if (!text) continue;
      let rest = text;
      let part = 0;
      while (rest.length > maxChunkChars) {
        let cut = rest.lastIndexOf("\n", maxChunkChars);
        if (cut < maxChunkChars / 2) cut = rest.lastIndexOf("。", maxChunkChars);
        if (cut < maxChunkChars / 2) cut = maxChunkChars;
        else cut += 1;
        part += 1;
        chunks.push({
          source: `documents.${doc.id}#${segment.locator}·part${part}`,
          role: "customerDocument",
          text: rest.slice(0, cut).trim(),
        });
        rest = rest.slice(cut).trim();
      }
      if (rest) {
        chunks.push({
          source: `documents.${doc.id}#${segment.locator}${part ? `·part${part + 1}` : ""}`,
          role: "customerDocument",
          text: rest,
        });
      }
    }
  }
  return chunks.filter((chunk) => chunk.text);
}
