// Burn8 document intake: real DOCX (zip+XML) and PDF (FlateDecode
// content streams, ToUnicode CJK) fixtures built in-test, plus
// fail-closed negatives (encrypted / scanned / corrupt / oversize /
// zip bomb / XXE). No binary fixtures checked in.
import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";

import {
  extractDocumentText, documentEvidenceChunks, DocumentIntakeError, DOCUMENT_LIMITS,
} from "../src/document-intake.js";
import { EvidenceStore } from "../src/evidence.js";

// ------------------------------------------------------------ zip builder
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
  for (let i = 0; i < buffer.length; i += 1) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function buildZip(entries, { flags = 0, lieUncompressed = null } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, method = 8 } of entries) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const stored = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(lieUncompressed ?? raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, stored);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(lieUncompressed ?? raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + stored.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, eocd]);
}

const DOCX_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
function docxWith(bodyXml, extraParts = {}) {
  return buildZip([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "word/document.xml", data: `<?xml version="1.0"?><w:document ${DOCX_NS}><w:body>${bodyXml}</w:body></w:document>` },
    ...Object.entries(extraParts).map(([name, data]) => ({ name, data })),
  ]);
}
const para = (text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

// ------------------------------------------------------------ pdf builder
function buildPdf(objects, { trailerExtra = "" } = {}) {
  // objects: [{num, body}] body latin1 string; streams pre-embedded.
  let out = "%PDF-1.7\n";
  const offsets = new Map();
  for (const { num, body } of objects) {
    offsets.set(num, Buffer.byteLength(out, "latin1"));
    out += `${num} 0 obj\n${body}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(out, "latin1");
  const maxNum = Math.max(...objects.map((o) => o.num));
  out += `xref\n0 ${maxNum + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= maxNum; n += 1) {
    out += `${String(offsets.get(n) || 0).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${maxNum + 1} /Root 1 0 R ${trailerExtra} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
function streamObject(dict, data) {
  const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, "latin1");
  const compressed = zlib.deflateSync(raw);
  return {
    body: `<< ${dict} /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n${compressed.toString("latin1")}\nendstream`,
  };
}
function simplePdf(contentStream, { fontDict = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", extraObjects = [], trailerExtra = "" } = {}) {
  return buildPdf([
    { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
    { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    { num: 3, body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>" },
    { num: 4, ...streamObject("", contentStream) },
    { num: 5, body: fontDict },
    ...extraObjects,
  ], { trailerExtra });
}

// ------------------------------------------------------------------ DOCX
test("DOCX: paragraphs, table cells, header, entities; field codes and deletions excluded", () => {
  const docx = docxWith(
    para("苏州蓝峰精密制造有限公司")
    + para("主营精密五金 &amp; 模具，成立于 2012 年。")
    + `<w:tbl><w:tr><w:tc>${para("产品")}</w:tc><w:tc>${para("露营灯")}</w:tc></w:tr></w:tbl>`
    + `<w:p><w:r><w:instrText> HYPERLINK "https://evil.example" </w:instrText></w:r><w:r><w:t>联系我们</w:t></w:r></w:p>`
    + `<w:p><w:del><w:r><w:delText>已删除的旧价格 999 元</w:delText></w:r></w:del><w:r><w:t>现行资料以报价单为准</w:t></w:r></w:p>`,
    { "word/header1.xml": `<w:hdr ${DOCX_NS}>${para("蓝峰精密 · 公司介绍")}</w:hdr>` },
  );
  const result = extractDocumentText(docx, { fileName: "公司介绍.docx" });
  assert.equal(result.kind, "docx");
  assert.match(result.text, /苏州蓝峰精密制造有限公司/);
  assert.match(result.text, /精密五金 & 模具/);
  assert.match(result.text, /露营灯/);
  assert.match(result.text, /页眉|蓝峰精密 · 公司介绍/);
  assert.ok(!result.text.includes("evil.example"), "field code must not become evidence");
  assert.ok(!result.text.includes("999"), "deleted revision must not become evidence");
  assert.ok(result.segments.some((s) => s.locator.includes("正文段落1")));
  assert.ok(result.segments.some((s) => s.locator.includes("页眉段落1")));
  assert.equal(result.truncated, false);
});

test("DOCX: stored (uncompressed) entries also extract", () => {
  const docx = buildZip([{
    name: "word/document.xml", method: 0,
    data: `<w:document ${DOCX_NS}><w:body>${para("stored 条目正文内容足够长")}</w:body></w:document>`,
  }]);
  assert.match(extractDocumentText(docx, { fileName: "a.docx" }).text, /stored 条目正文/);
});

test("DOCX negatives: encrypted flag, OLE container, corrupt, XXE, zip bomb, lying sizes", () => {
  const encrypted = buildZip(
    [{ name: "word/document.xml", data: `<w:document ${DOCX_NS}><w:body>${para("secret")}</w:body></w:document>` }],
    { flags: 0x1 },
  );
  assert.throws(() => extractDocumentText(encrypted, { fileName: "a.docx" }),
    (e) => e instanceof DocumentIntakeError && e.code === "DOC_ENCRYPTED" && /密码/.test(e.guidance));

  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(512)]);
  assert.throws(() => extractDocumentText(ole, { fileName: "a.docx" }), { code: "DOC_ENCRYPTED" });

  assert.throws(() => extractDocumentText(Buffer.from("not a zip at all........"), { fileName: "a.docx" }),
    { code: "DOC_CORRUPT" });

  const xxe = docxWith(`<!DOCTYPE w:document [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${para("&xxe;")}`);
  assert.throws(() => extractDocumentText(xxe, { fileName: "a.docx" }),
    { code: "DOC_UNSUPPORTED_FEATURE" });

  // Zip bomb: declared uncompressed total beyond cap.
  const bomb = buildZip(
    [{ name: "word/document.xml", data: `<w:document ${DOCX_NS}><w:body>${para("x")}</w:body></w:document>` }],
    { lieUncompressed: DOCUMENT_LIMITS.maxZipDeclaredUncompressedBytes + 1 },
  );
  assert.throws(() => extractDocumentText(bomb, { fileName: "a.docx" }),
    { code: "DOC_EXPANSION_LIMIT" });

  // Lying small: declared length != actual -> CRC/length verification.
  const lying = buildZip(
    [{ name: "word/document.xml", data: `<w:document ${DOCX_NS}><w:body>${para("正文内容")}</w:body></w:document>` }],
    { lieUncompressed: 10 },
  );
  assert.throws(() => extractDocumentText(lying, { fileName: "a.docx" }), { code: "DOC_CORRUPT" });

  // Empty document -> no text, actionable guidance.
  assert.throws(() => extractDocumentText(docxWith(""), { fileName: "a.docx" }),
    (e) => e.code === "DOC_NO_TEXT" && /文字/.test(e.guidance));
});

// ------------------------------------------------------------------- PDF
test("PDF: FlateDecode content stream Tj/TJ, escapes, WinAnsi, page locator", () => {
  const content = [
    "BT /F1 12 Tf 72 720 Td (Suzhou Lanfeng Precision) Tj T*",
    "[(Camping) 40 ( lamp) -200 (series)] TJ T*",
    "(Price \\(on request\\) \\\\ quote) Tj ET",
  ].join("\n");
  const result = extractDocumentText(simplePdf(content), { fileName: "intro.pdf" });
  assert.equal(result.kind, "pdf");
  assert.equal(result.pageCount, 1);
  assert.match(result.text, /Suzhou Lanfeng Precision/);
  assert.match(result.text, /Camping lamp series/);
  assert.match(result.text, /Price \(on request\) \\ quote/);
  assert.equal(result.segments[0].locator, "intro.pdf#第1页");
});

test("PDF: Chinese via ToUnicode CMap (bfchar + bfrange, UTF-16BE targets)", () => {
  // Codes 0001..0004 -> 苏州蓝峰 (bfchar), 0010..0012 -> 精密制 (bfrange)
  const cmap = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "1 begincodespacerange <0000> <FFFF> endcodespacerange",
    "4 beginbfchar",
    "<0001> <82CF> <0002> <5DDE> <0003> <84DD> <0004> <5CF0>",
    "endbfchar",
    "1 beginbfrange <0010> <0012> <7CBE> endbfrange",
    "endcmap end end",
  ].join("\n");
  const content = "BT /F1 12 Tf 72 720 Td <0001000200030004001000110012> Tj ET";
  const pdf = simplePdf(content, {
    fontDict: "<< /Type /Font /Subtype /Type0 /BaseFont /STSong /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>",
    extraObjects: [
      { num: 6, body: "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /STSong >>" },
      { num: 7, ...streamObject("", cmap) },
    ],
  });
  const result = extractDocumentText(pdf, { fileName: "公司介绍.pdf" });
  // bfrange: 0010->精(U+7CBE) 0011->U+7CBF 0012->U+7CC0 (sequential)
  assert.match(result.text, /苏州蓝峰精/);
  assert.equal(result.pageCount, 1);
});

test("PDF: multi-page tree, per-page same-name fonts bind different CMaps", () => {
  const cmapA = "1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfchar <0001> <7532> endbfchar";
  const cmapB = "1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfchar <0001> <4E59> endbfchar";
  const font = (toUnicode) => `<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode ${toUnicode} 0 R >>`;
  const pdf = buildPdf([
    { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
    { num: 2, body: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>" },
    { num: 3, body: "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>" },
    { num: 4, body: "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 8 0 R >> >> /Contents 6 0 R >>" },
    { num: 5, ...streamObject("", "BT /F1 12 Tf <0001> Tj ET") },
    { num: 6, ...streamObject("", "BT /F1 12 Tf <0001> Tj ET") },
    { num: 7, body: font(9) },
    { num: 8, body: font(10) },
    { num: 9, ...streamObject("", cmapA) },
    { num: 10, ...streamObject("", cmapB) },
  ]);
  const result = extractDocumentText(pdf, { fileName: "two.pdf" });
  assert.equal(result.pageCount, 2);
  assert.equal(result.segments[0].text, "甲");
  assert.equal(result.segments[1].text, "乙");
  assert.equal(result.segments[1].locator, "two.pdf#第2页");
});

test("PDF negatives: encrypted trailer, scanned/no-text, Identity-H without ToUnicode, corrupt, fake /Encrypt in content", () => {
  const encrypted = simplePdf("BT /F1 12 Tf (hello world hello) Tj ET",
    { trailerExtra: "/Encrypt 9 0 R" });
  assert.throws(() => extractDocumentText(encrypted, { fileName: "a.pdf" }),
    (e) => e.code === "DOC_ENCRYPTED" && /密码/.test(e.guidance));

  // The literal text /Encrypt inside page content is not encryption.
  const fake = simplePdf("BT /F1 12 Tf (see /Encrypt 9 0 R note in text) Tj ET");
  assert.match(extractDocumentText(fake, { fileName: "a.pdf" }).text, /Encrypt/);

  // Scanned-image style PDF: content stream draws an image, no text ops.
  const scanned = simplePdf("q 595 0 0 842 0 0 cm /Im1 Do Q");
  assert.throws(() => extractDocumentText(scanned, { fileName: "scan.pdf" }),
    (e) => e.code === "DOC_NO_TEXT" && /OCR|文字层/.test(e.guidance));

  // Chinese CID font without ToUnicode must fail, not emit garbage.
  const noMap = simplePdf("BT /F1 12 Tf <000100020003> Tj ET", {
    fontDict: "<< /Type /Font /Subtype /Type0 /Encoding /Identity-H >>",
  });
  assert.throws(() => extractDocumentText(noMap, { fileName: "a.pdf" }),
    { code: "DOC_ENCODING_UNSUPPORTED" });

  assert.throws(() => extractDocumentText(Buffer.from("hello, not pdf"), { fileName: "a.pdf" }),
    { code: "DOC_CORRUPT" });

  // Object-stream PDF without classic catalog: unsupported, not guessed.
  const objStm = Buffer.from("%PDF-1.5\n5 0 obj\n<< /Type /ObjStm /N 3 /First 20 /Length 10 >>\nstream\n0123456789\nendstream\nendobj\n%%EOF", "latin1");
  assert.throws(() => extractDocumentText(objStm, { fileName: "a.pdf" }),
    { code: "DOC_UNSUPPORTED_FEATURE" });
});

test("limits: oversize file, too many pages, text too long, unsupported type", () => {
  assert.throws(
    () => extractDocumentText(Buffer.alloc(DOCUMENT_LIMITS.maxFileBytes + 1), { fileName: "a.pdf" }),
    { code: "DOC_TOO_LARGE" });
  assert.throws(() => extractDocumentText(Buffer.from("x"), { fileName: "a.doc" }),
    (e) => e.code === "DOC_UNSUPPORTED_TYPE" && /\.docx/.test(e.guidance));
  assert.throws(() => extractDocumentText(Buffer.from("x"), { fileName: "a.xlsx" }),
    { code: "DOC_UNSUPPORTED_TYPE" });

  const longDocx = docxWith(para("长".repeat(DOCUMENT_LIMITS.maxTextChars + 10)));
  assert.throws(() => extractDocumentText(longDocx, { fileName: "long.docx" }),
    (e) => e.code === "DOC_TEXT_TOO_LONG" && /拆/.test(e.guidance));

  // 201-page tree exceeds the page cap.
  const kids = Array.from({ length: 201 }, (_, i) => `${10 + i} 0 R`).join(" ");
  const objects = [
    { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
    { num: 2, body: `<< /Type /Pages /Kids [${kids}] /Count 201 >>` },
    { num: 4, ...streamObject("", "BT /F1 12 Tf (page text here) Tj ET") },
    { num: 5, body: "<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding >>" },
  ];
  for (let i = 0; i < 201; i += 1) {
    objects.push({
      num: 10 + i,
      body: "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    });
  }
  assert.throws(() => extractDocumentText(buildPdf(objects), { fileName: "many.pdf" }),
    { code: "DOC_TOO_MANY_PAGES" });
});

test("evidence chunks: source-marked, segment-boundary, register into EvidenceStore", () => {
  const result = extractDocumentText(
    docxWith(para("公司成立于 2012 年，位于苏州。") + para("主营露营灯与精密五金。")),
    { fileName: "介绍.docx" },
  );
  const doc = { id: "doc_1", fileName: "介绍.docx", kind: "docx", segments: result.segments, text: result.text };
  const chunks = documentEvidenceChunks([doc]);
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every((c) => c.role === "customerDocument"));
  assert.match(chunks[0].source, /^documents\.doc_1#介绍\.docx#正文段落1$/);

  const store = new EvidenceStore();
  const source = store.registerSource({
    projectId: "prj_1", kind: "client", name: "documents:doc_1", content: result.text,
  });
  for (const chunk of chunks) {
    const record = store.addRecord({
      sourceId: source.id, locator: chunk.source, quote: chunk.text,
      sourceType: "client", allowedClaims: [chunk.role], confidence: "confirmed",
    });
    assert.equal(record.locator, chunk.source);
  }
  assert.equal(store.snapshot("prj_1").records.length, 2);

  // Long segment splits with stable part locators, nothing dropped.
  const long = { id: "doc_2", fileName: "x.pdf", segments: [{ locator: "x.pdf#第1页", text: "句。".repeat(3000) }] };
  const parts = documentEvidenceChunks([long]);
  assert.ok(parts.length > 1);
  assert.match(parts[0].source, /part1$/);
  assert.equal(parts.map((p) => p.text).join("").replace(/\s/g, "").length, 6000);
});

// ------------------------------------------------------- console endpoint
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

test("console documents endpoint: upload/extract/list/delete, guidance, tenant isolation", async (t) => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-doc-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir, MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${buffer}`)), 10000);
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const line = buffer.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); }
    });
    child.stderr.on("data", (chunk) => { buffer += chunk; });
  });
  const base = `http://127.0.0.1:${port}`;
  const makeClient = () => {
    let cookie = ""; let csrf = "";
    const request = async (method, pathname, body) => {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
      let payload;
      if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
      const response = await fetch(`${base}${pathname}`, { method, headers, body: payload });
      const setCookie = response.headers.get("set-cookie");
      if (setCookie) cookie = setCookie.split(";")[0];
      const json = await response.json().catch(() => null);
      if (json?.csrfToken) csrf = json.csrfToken;
      return { status: response.status, json };
    };
    return { get: (p) => request("GET", p), post: (p, b) => request("POST", p, b), delete: (p) => request("DELETE", p) };
  };
  const alice = makeClient();
  const registered = await alice.post("/api/auth/register", {
    email: "doc@example.com", password: "password-123", companyName: "文档测试有限公司", identityDeclaration: true,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.json));
  const created = await alice.post("/api/projects", { name: "官网", slug: "doc-test", language: "zh" });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const projectId = created.json.project.id;
  assert.deepEqual(created.json.project.documents, []);

  const docx = docxWith(para("文档测试有限公司成立于 2015 年，主营精密五金。"));
  const uploaded = await alice.post(`/api/projects/${projectId}/documents`, {
    fileName: "公司介绍.docx", dataBase64: docx.toString("base64"),
  });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.json));
  assert.equal(uploaded.json.document.kind, "docx");
  assert.ok(uploaded.json.document.charCount > 10);
  assert.match(uploaded.json.document.preview, /精密五金/);
  assert.equal(uploaded.json.document.text, undefined, "full text stays server-side");
  const checklistItem = uploaded.json.completeness.checklist
    .flatMap((section) => section.items).find((item) => item.code === "company_documents");
  assert.equal(checklistItem.status, "provided");

  const pdf = simplePdf("BT /F1 12 Tf (Product manual text here) Tj ET");
  const uploadedPdf = await alice.post(`/api/projects/${projectId}/documents`, {
    fileName: "manual.pdf", dataBase64: pdf.toString("base64"),
  });
  assert.equal(uploadedPdf.status, 201, JSON.stringify(uploadedPdf.json));
  assert.equal(uploadedPdf.json.document.pageCount, 1);

  // Encrypted PDF: specific code + actionable guidance, nothing stored.
  const encrypted = simplePdf("BT /F1 12 Tf (secret text here) Tj ET", { trailerExtra: "/Encrypt 9 0 R" });
  const rejected = await alice.post(`/api/projects/${projectId}/documents`, {
    fileName: "secret.pdf", dataBase64: encrypted.toString("base64"),
  });
  assert.equal(rejected.status, 422);
  assert.equal(rejected.json.code, "DOC_ENCRYPTED");
  assert.match(rejected.json.error, /密码/);

  const malformed = await alice.post(`/api/projects/${projectId}/documents`, {
    fileName: "x.pdf", dataBase64: "!!!not-base64!!!",
  });
  assert.equal(malformed.status, 400);

  const listed = await alice.get(`/api/projects/${projectId}/documents`);
  assert.equal(listed.json.documents.length, 2);

  // Cross-tenant: another org cannot see or delete the documents.
  const bob = makeClient();
  await bob.post("/api/auth/register", {
    email: "bob@example.com", password: "password-123", companyName: "另一家公司", identityDeclaration: true,
  });
  assert.equal((await bob.get(`/api/projects/${projectId}/documents`)).status, 404);
  assert.equal((await bob.delete(`/api/projects/${projectId}/documents/${uploaded.json.document.id}`)).status, 404);

  const deleted = await alice.delete(`/api/projects/${projectId}/documents/${uploaded.json.document.id}`);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.json.documents.length, 1);
  assert.equal((await alice.delete(`/api/projects/${projectId}/documents/${uploaded.json.document.id}`)).status, 404);
});

import { runDeliveryPipeline } from "../src/delivery-service.js";

test("delivery evidence includes document chunks with source locators", async () => {
  const project = {
    id: "project_doc", slug: "doc-co", name: "Doc Co", language: "zh", style: "modern",
    colors: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" },
    materials: {
      company: { name: "文档公司", intro: "文档公司做精密五金，位于苏州。", contactEmail: "a@b.example", phone: "", address: "苏州" },
      brand: { logoText: "DOC", primaryColor: "" },
      products: [{ name: "露营灯", description: "户外露营灯，铝合金外壳。", specs: [], imageAlt: "", assetId: "" }],
      audience: "海外采购商", sellingPoints: ["小批量"], forbiddenContent: "无",
    },
    assets: [],
    documents: [{
      id: "doc_9", fileName: "公司介绍.pdf", kind: "pdf",
      segments: [{ locator: "公司介绍.pdf#第1页", text: "工厂占地 8000 平方米，拥有数控加工中心 12 台。" }],
      text: "工厂占地 8000 平方米，拥有数控加工中心 12 台。",
    }],
  };
  const { report } = await runDeliveryPipeline({ project, chat: null });
  const evidence = report.evidence || report.delivery?.evidence || [];
  const docEvidence = evidence.filter((record) => record.role === "customerDocument");
  assert.ok(docEvidence.length >= 1, `expected document evidence, got roles: ${evidence.map((r) => r.role).join(",")}`);
  assert.match(docEvidence[0].source, /^documents\.doc_9#公司介绍\.pdf#第1页$/);
  assert.match(docEvidence[0].text, /数控加工中心/);
});

test("diff-review fixes: hostile CMap range, external DOCTYPE, incremental PDF objects", () => {
  // bfrange with an astronomical range must reject, not hang.
  const cmap = "1 begincodespacerange <0000> <FFFF> endcodespacerange "
    + "1 beginbfrange <0000000000000001> <FFFFFFFFFFFFFFFF> <0041> endbfrange";
  const hostile = simplePdf("BT /F1 12 Tf <0001> Tj ET", {
    fontDict: "<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 7 0 R >>",
    extraObjects: [{ num: 7, ...streamObject("", cmap) }],
  });
  assert.throws(() => extractDocumentText(hostile, { fileName: "h.pdf" }),
    { code: "DOC_UNSUPPORTED_FEATURE" });

  // External DOCTYPE (no internal subset) is also rejected.
  const doctype = buildZip([{
    name: "word/document.xml",
    data: `<?xml version="1.0"?><!DOCTYPE w:document SYSTEM "https://evil.example/x.dtd"><w:document ${DOCX_NS}><w:body>${para("正文")}</w:body></w:document>`,
  }]);
  assert.throws(() => extractDocumentText(doctype, { fileName: "x.docx" }),
    { code: "DOC_UNSUPPORTED_FEATURE" });

  // Incremental update: a later redefinition of the content object wins.
  const base = simplePdf("BT /F1 12 Tf (old version text) Tj ET");
  const updatedStream = streamObject("", "BT /F1 12 Tf (new version text) Tj ET");
  const incremental = Buffer.concat([
    base,
    Buffer.from(`4 0 obj\n${updatedStream.body}\nendobj\n%%EOF\n`, "latin1"),
  ]);
  const result = extractDocumentText(incremental, { fileName: "inc.pdf" });
  assert.match(result.text, /new version text/);
  assert.ok(!result.text.includes("old version"));
});
