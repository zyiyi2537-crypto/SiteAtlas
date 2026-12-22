#!/usr/bin/env node
// SiteAtlas production readiness probe (burn round 5, worker C).
//
// Read-only EXTERNAL checks against the live surfaces — GET/HEAD and
// TLS handshakes only. No credentials, no POST, no production writes,
// nothing that creates an account/project/inquiry. It answers the
// blind-test P0-1 question ("are the real production gates actually
// configured?") from outside, via the secret-free presence booleans
// on console /healthz (see healthzBody in console/server.mjs).
//
// Honesty rules:
// - A check that cannot be observed from outside is `unverifiable`,
//   never a pass. In particular, a /healthz without a `gates` object
//   means the deployed build predates gate reporting: every gate
//   check is unverifiable until that build is deployed — this probe
//   does not infer gate state from page copy or status codes.
// - `ok:true` on /healthz is console liveness only; gate readiness is
//   judged from `gates.*` presence + the relayed visual-review
//   service health (rubric version must equal the repo's expected
//   VISUAL_RUBRIC_VERSION, read from src/visual-review.js).
// - Exit code: 0 = ready (no fail, no unverifiable blocker);
//   1 = at least one blocker FAIL (observed broken);
//   3 = no fail but at least one unverifiable blocker (not proven);
//   2 = usage error. Warnings never fail the run but are reported.
//   (burn8 split 1 vs 3 so a deploy gate can roll back on observed
//   breakage without treating unobservability as either pass or fail.)
// - --expect-release <id>: deploy-identity becomes a blocker; a
//   missing or different releaseId is a FAIL (the expected build is
//   not the one serving). Used by ops/deploy-pull.sh + CI.
// - --unreachable-as-unverifiable: transport-unreachable surfaces
//   count as unverifiable instead of fail. For running ON the
//   server, where hairpin DNS/NAT can make the public name
//   unreachable without production being down; HTTP-status failures
//   still fail. External runs must NOT use this flag.
//
// Usage:
//   node scripts/prod-readiness-probe.mjs
//     [--base https://atcode.asia] [--lanfeng https://lanfeng.atcode.asia]
//     [--unknown-slug probe-xxxx] [--expect-rubric 2026-12-22.2]
//     [--timeout 15000] [--out DIR] [--json]
//     [--expect-release sha-<commit>] [--unreachable-as-unverifiable]
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const BASE = opt("base", "https://atcode.asia").replace(/\/+$/, "");
const LANFENG = opt("lanfeng", "https://lanfeng.atcode.asia").replace(/\/+$/, "");
const TIMEOUT = Math.max(2000, Number(opt("timeout", "15000")) || 15000);
const OUT_DIR = opt("out", "");
const JSON_ONLY = args.includes("--json");
const EXPECT_RELEASE = opt("expect-release", "");
const UNREACHABLE_UNVERIFIABLE = args.includes("--unreachable-as-unverifiable");
// Transport error verdict: fail normally; unverifiable from-server.
const unreachableStatus = () => (UNREACHABLE_UNVERIFIABLE ? "unverifiable" : "fail");

function expectedRubric() {
  const fromArg = opt("expect-rubric", "");
  if (fromArg) return fromArg;
  try {
    const src = fs.readFileSync(path.join(repoRoot, "src", "visual-review.js"), "utf8");
    return src.match(/VISUAL_RUBRIC_VERSION\s*=\s*"([^"]+)"/)?.[1] || null;
  } catch { return null; }
}
const EXPECT_RUBRIC = expectedRubric();
const baseHost = new URL(BASE).hostname;
const UNKNOWN_SLUG = opt("unknown-slug", `probe-${crypto.randomBytes(4).toString("hex")}`);
const UNKNOWN_HOST = `${UNKNOWN_SLUG}.${baseHost}`;

const checks = [];
function record(id, status, severity, detail, extra = {}) {
  checks.push({ id, status, severity, detail, ...extra });
}
// status: pass | fail | warn | unverifiable ; severity: blocker | warning | info

async function get(url, { method = "GET" } = {}) {
  // One retry on transport error/timeout only (idempotent read): a
  // single network flake must not read as a production failure, and
  // a real outage still fails after both attempts.
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method, redirect: "manual",
        headers: { "user-agent": "siteatlas-prod-readiness-probe/1 (read-only)" },
        signal: AbortSignal.timeout(TIMEOUT),
      });
      const text = method === "HEAD" ? "" : (await res.text()).slice(0, 512 * 1024);
      return { ok: true, status: res.status, headers: res.headers, text,
        ms: Date.now() - started, attempts: attempt, location: res.headers.get("location") };
    } catch (error) {
      lastError = { ok: false, status: 0, headers: new Headers(), text: "",
        ms: Date.now() - started, attempts: attempt,
        error: String(error?.cause?.code || error?.message || error) };
      if (attempt === 1) await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return lastError;
}
const titleOf = (html) => (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || "").trim().slice(0, 80);

async function surfaceCheck(id, url, { markers = [], minBytes = 1024 } = {}) {
  const r = await get(url);
  if (!r.ok) return record(id, unreachableStatus(), "blocker", `${url} unreachable: ${r.error}`, { ms: r.ms });
  const missing = markers.filter((m) => !r.text.includes(m));
  if (r.status !== 200) {
    return record(id, "fail", "blocker", `${url} -> HTTP ${r.status}`, { ms: r.ms, httpStatus: r.status });
  }
  if (r.text.length < minBytes || missing.length) {
    return record(id, "fail", "blocker",
      `${url} -> 200 but body ${r.text.length}B, missing markers: ${missing.join(",") || "none"} (title: ${titleOf(r.text) || "?"})`,
      { ms: r.ms, httpStatus: 200 });
  }
  record(id, "pass", "blocker", `${url} -> 200, ${r.text.length}B, title "${titleOf(r.text)}"`,
    { ms: r.ms, httpStatus: 200 });
  return r;
}

function securityHeaders(id, r) {
  if (!r?.ok) return record(id, "unverifiable", "warning", "surface unreachable, headers unobserved");
  const h = r.headers;
  const frame = h.get("x-frame-options") || (h.get("content-security-policy") || "").match(/frame-ancestors[^;]*/)?.[0] || "";
  const nosniff = h.get("x-content-type-options") || "";
  const hsts = h.get("strict-transport-security") || "";
  const hstsMaxAge = Number(hsts.match(/max-age=(\d+)/)?.[1] || 0);
  const referrer = h.get("referrer-policy") || "";
  const missing = [
    !frame && "frame-ancestors/x-frame-options",
    nosniff !== "nosniff" && "x-content-type-options: nosniff",
    hstsMaxAge < 15552000 && `HSTS max-age>=15552000 (got "${hsts || "none"}")`,
    !referrer && "referrer-policy",
  ].filter(Boolean);
  record(id, missing.length ? "warn" : "pass", "warning",
    missing.length ? `missing/weak: ${missing.join(", ")}`
      : `frame=${frame}; nosniff=yes; hsts=${hsts}; referrer=${referrer}`);
}

// TLS handshake to host:443, via the egress proxy's CONNECT tunnel
// when HTTPS_PROXY is set (direct 443 from some networks hits the
// proxy itself and fails with WRONG_VERSION_NUMBER — that would be a
// probe-environment artifact, not a production TLS failure). The
// proxy URL is never printed.
function tlsSocket(host) {
  return new Promise((resolve, reject) => {
    const proxyRaw = process.env.HTTPS_PROXY || process.env.https_proxy || "";
    const noProxy = (process.env.NO_PROXY || process.env.no_proxy || "")
      .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    const bypass = noProxy.some((p) => host === p || host.endsWith(p.startsWith(".") ? p : `.${p}`));
    if (!proxyRaw || bypass) {
      const s = tls.connect({ host, port: 443, servername: host, timeout: TIMEOUT });
      s.once("secureConnect", () => resolve(s));
      s.once("timeout", () => { s.destroy(); reject(new Error("TLS handshake timeout")); });
      s.once("error", reject);
      return;
    }
    let proxy;
    try { proxy = new URL(proxyRaw); } catch { return reject(new Error("invalid HTTPS_PROXY")); }
    const raw = net.connect({ host: proxy.hostname, port: Number(proxy.port) || 8080, timeout: TIMEOUT });
    let buf = "";
    raw.once("timeout", () => { raw.destroy(); reject(new Error("proxy CONNECT timeout")); });
    raw.once("error", reject);
    raw.once("connect", () => {
      raw.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`);
    });
    raw.on("data", function onData(chunk) {
      buf += chunk.toString("latin1");
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) return;
      raw.removeListener("data", onData);
      const status = Number(buf.slice(0, buf.indexOf("\r\n")).split(" ")[1]);
      if (status !== 200) { raw.destroy(); return reject(new Error(`proxy CONNECT -> ${status}`)); }
      const s = tls.connect({ socket: raw, servername: host, timeout: TIMEOUT });
      s.once("secureConnect", () => resolve(s));
      s.once("timeout", () => { s.destroy(); reject(new Error("TLS handshake timeout")); });
      s.once("error", reject);
    });
  });
}

async function tlsCheck(id, host) {
  let socket;
  try {
    socket = await tlsSocket(host);
  } catch (e) {
    // From-server downgrade covers transport unreachability only;
    // a peer answering non-TLS on 443 is an observed failure.
    const transport = ["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNRESET"].includes(e.code)
      || /timeout/i.test(e.message || "");
    const status = UNREACHABLE_UNVERIFIABLE && transport ? "unverifiable" : "fail";
    return record(id, status, "blocker", `${host} TLS error: ${e.code || e.message}`);
  }
  const cert = socket.getPeerCertificate();
  const tlsVersion = socket.getProtocol() || "unknown";
  const authorized = socket.authorized;
  const authError = socket.authorizationError;
  socket.end();
  const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
  const days = validTo ? Math.floor((validTo - Date.now()) / 86400000) : null;
  const san = String(cert?.subjectaltname || "").slice(0, 120);
  if (!authorized) record(id, "fail", "blocker", `${host} TLS not authorized: ${authError || "unknown"} (SAN ${san})`);
  else if (days === null) record(id, "unverifiable", "blocker", `${host} TLS ok but cert expiry unreadable`);
  else if (days < 0) record(id, "fail", "blocker", `${host} cert expired ${-days}d ago (${cert.valid_to})`);
  else if (days <= 14) record(id, "warn", "warning", `${host} cert expires in ${days}d (${cert.valid_to})`);
  else if (!["TLSv1.2", "TLSv1.3"].includes(tlsVersion)) record(id, "fail", "blocker", `${host} negotiated ${tlsVersion}, expected TLS 1.2+`);
  else record(id, "pass", "blocker", `${host} ${tlsVersion} authorized, cert ${days}d left (to ${cert.valid_to}), SAN ${san}`);
}

async function main() {
  const startedAt = new Date().toISOString();

  // --- public surfaces -------------------------------------------------
  const official = await surfaceCheck("official-home", `${BASE}/`, { markers: ["衡图"] });
  securityHeaders("official-security-headers", official);
  await surfaceCheck("official-geo-page", `${BASE}/geo/`, { minBytes: 512 });
  const consolePage = await surfaceCheck("console-page", `${BASE}/console/`, { minBytes: 512 });
  securityHeaders("console-security-headers", consolePage);
  await surfaceCheck("lanfeng-home", `${LANFENG}/`, { markers: ["岚峰"] });

  // http -> https redirect (manual, never followed into a write path)
  const httpUrl = BASE.replace(/^https:/, "http:") + "/";
  const redir = await get(httpUrl);
  if (!redir.ok) record("http-redirect", "fail", "warning", `${httpUrl} unreachable: ${redir.error}`);
  else if ([301, 302, 307, 308].includes(redir.status) && String(redir.location || "").startsWith("https://")) {
    record("http-redirect", "pass", "warning", `${httpUrl} -> ${redir.status} ${redir.location}`);
  } else record("http-redirect", "warn", "warning", `${httpUrl} -> HTTP ${redir.status} location=${redir.location || "none"}`);

  // Unknown customer subdomain: wildcard DNS/TLS/routing alive AND
  // fail-closed (404, not a 200 placeholder and not a 5xx).
  const unknown = await get(`https://${UNKNOWN_HOST}/`);
  if (!unknown.ok) record("unknown-subdomain", unreachableStatus(), "blocker", `${UNKNOWN_HOST} unreachable: ${unknown.error} (wildcard DNS/TLS/routing broken or no wildcard cert)`);
  else if (unknown.status === 404) record("unknown-subdomain", "pass", "blocker", `${UNKNOWN_HOST} -> 404 (wildcard routing alive, unknown slug fail-closed)`, { ms: unknown.ms });
  else record("unknown-subdomain", "fail", "blocker", `${UNKNOWN_HOST} -> HTTP ${unknown.status}, expected 404`, { ms: unknown.ms, httpStatus: unknown.status });

  // --- TLS -------------------------------------------------------------
  await tlsCheck("tls-official", baseHost);
  await tlsCheck("tls-lanfeng", new URL(LANFENG).hostname);
  await tlsCheck("tls-wildcard", UNKNOWN_HOST);

  // --- auth boundaries (unauthenticated, read-only) --------------------
  const me = await get(`${BASE}/api/auth/me`);
  if (!me.ok) record("auth-me-boundary", unreachableStatus(), "blocker", `/api/auth/me unreachable: ${me.error}`);
  else if (me.status === 401) record("auth-me-boundary", "pass", "blocker", "/api/auth/me unauthenticated -> 401");
  else record("auth-me-boundary", "fail", "blocker", `/api/auth/me unauthenticated -> HTTP ${me.status}, expected 401`);

  // Platform metrics without a token distinguishes configured (403)
  // from not configured (503) without exposing any secret; 200 would
  // be a critical leak.
  const metrics = await get(`${BASE}/api/platform/metrics`);
  if (!metrics.ok) record("platform-admin-gate", "unverifiable", "warning", `/api/platform/metrics unreachable: ${metrics.error}`);
  else if (metrics.status === 403) record("platform-admin-gate", "pass", "warning", "PLATFORM_ADMIN_TOKEN configured (unauthenticated metrics -> 403)");
  else if (metrics.status === 503) record("platform-admin-gate", "warn", "warning", "PLATFORM_ADMIN_TOKEN not configured (metrics -> 503); platform ops channel closed");
  else record("platform-admin-gate", "fail", "blocker", `/api/platform/metrics unauthenticated -> HTTP ${metrics.status} (200 would leak platform metrics)`);

  // --- healthz + gate configuration presence ---------------------------
  const health = await get(`${BASE}/healthz`);
  let gates = null;
  if (!health.ok) {
    record("healthz", unreachableStatus(), "blocker", `/healthz unreachable: ${health.error}`);
  } else {
    let body = null;
    try { body = JSON.parse(health.text); } catch { /* handled below */ }
    if (health.status === 200 && body?.ok === true && body?.service === "siteatlas-console") {
      record("healthz", "pass", "blocker", `/healthz -> 200 ok (console liveness only)`, { ms: health.ms });
      gates = body.gates && typeof body.gates === "object" ? body.gates : null;
      const cacheControl = health.headers.get("cache-control") || "";
      record("healthz-no-store", /no-store/.test(cacheControl) ? "pass" : "warn", "warning",
        /no-store/.test(cacheControl) ? "healthz Cache-Control: no-store"
          : `healthz Cache-Control "${cacheControl || "none"}" — a cached health result could mask an outage`);
      if (EXPECT_RELEASE) {
        record("deploy-identity", body.releaseId === EXPECT_RELEASE ? "pass" : "fail", "blocker",
          body.releaseId === EXPECT_RELEASE
            ? `deployed releaseId=${body.releaseId} matches expected`
            : `expected releaseId=${EXPECT_RELEASE} but healthz reports ${body.releaseId || "none"}; the expected build is not serving`);
      } else {
        record("deploy-identity", body.releaseId ? "pass" : "unverifiable", "warning",
          body.releaseId ? `deployed releaseId=${body.releaseId}`
            : "healthz carries no releaseId; which build is deployed cannot be confirmed from outside");
      }
      const head = await get(`${BASE}/healthz`, { method: "HEAD" });
      record("healthz-head", head.ok && head.status === 200 ? "pass" : "warn", "warning",
        head.ok ? `HEAD /healthz -> ${head.status}` : `HEAD /healthz unreachable: ${head.error}`);
    } else {
      record("healthz", "fail", "blocker", `/healthz -> HTTP ${health.status}, body=${health.text.slice(0, 160)}`);
    }
  }
  if (!checks.some((c) => c.id === "healthz-no-store")) {
    for (const id of ["healthz-no-store", "deploy-identity", "healthz-head"]) {
      record(id, "unverifiable",
        id === "deploy-identity" && EXPECT_RELEASE ? "blocker" : "warning",
        "healthz not healthy; check unobserved");
    }
  }

  const gateIds = [
    "gate-visual-review-config", "gate-visual-review-service", "gate-rubric-version",
    "gate-model-copy", "gate-model-fallback", "gate-delivery-review",
    "gate-notify-channel", "gate-geo", "gate-site-domain", "gate-custom-domain-routing",
  ];
  if (!gates) {
    // Deployed build does not report gate presence yet. That is the
    // P0 itself: unverifiable, not passed, not inferred.
    for (const id of gateIds) {
      record(id, "unverifiable", id === "gate-model-fallback" || id === "gate-custom-domain-routing" || id === "gate-geo" ? "warning" : "blocker",
        "/healthz has no gates object (deployed build predates gate-presence reporting); production gate configuration cannot be verified from outside until deployed");
    }
  } else {
    const vr = gates.visualReview || {};
    if (vr.urlConfigured && vr.tokenConfigured) {
      record("gate-visual-review-config", "pass", "blocker", "VISUAL_REVIEW_URL + VISUAL_REVIEW_TOKEN configured (presence only)");
    } else {
      record("gate-visual-review-config", "fail", "blocker",
        `visual review not fully configured (url=${Boolean(vr.urlConfigured)}, token=${Boolean(vr.tokenConfigured)}); publish will be blocked fail-closed`);
    }
    const svc = vr.service;
    if (!vr.urlConfigured) {
      record("gate-visual-review-service", "fail", "blocker", "no visual-review URL configured, service unreachable by construction");
      record("gate-rubric-version", "unverifiable", "blocker", "no visual-review service to read rubric version from");
    } else if (!svc || svc.reachable !== true) {
      record("gate-visual-review-service", "fail", "blocker", "visual-review service /healthz unreachable from console (relay reports reachable=false)");
      record("gate-rubric-version", "unverifiable", "blocker", "visual-review service unreachable; deployed rubric version unobserved");
    } else {
      const svcOk = svc.ok === true && svc.chromiumPresent && svc.modelConfigured && svc.tokenConfigured;
      record("gate-visual-review-service", svcOk ? "pass" : "fail", "blocker",
        `visual-review service ok=${svc.ok} chromium=${svc.chromiumPresent} model=${svc.modelConfigured} token=${svc.tokenConfigured} busy=${svc.busy} cached=${svc.cached}`);
      if (!svc.rubricVersion) {
        record("gate-rubric-version", "unverifiable", "blocker", "visual-review service did not report a rubric version");
      } else if (EXPECT_RUBRIC && svc.rubricVersion !== EXPECT_RUBRIC) {
        record("gate-rubric-version", "fail", "blocker",
          `deployed rubric ${svc.rubricVersion} != repo expected ${EXPECT_RUBRIC} (stale visual-review image)`);
      } else {
        record("gate-rubric-version", "pass", "blocker",
          `deployed rubric ${svc.rubricVersion}${EXPECT_RUBRIC ? ` == repo ${EXPECT_RUBRIC}` : " (no repo expectation available)"}`);
      }
    }
    const mc = gates.modelCopy || {};
    record("gate-model-copy", mc.primaryConfigured ? "pass" : "fail", "blocker",
      mc.primaryConfigured ? "model copy primary provider configured (presence only)"
        : "model copy primary NOT configured; publish will be blocked fail-closed");
    record("gate-model-fallback", mc.fallbackConfigured ? "pass" : "warn", "warning",
      mc.fallbackConfigured ? "model fallback provider configured" : "no model fallback provider; primary outage/funds exhaustion blocks generation");
    record("gate-delivery-review", gates.deliveryReview?.configured ? "pass" : "fail", "blocker",
      gates.deliveryReview?.configured ? "delivery review (local pipeline gate) present" : "delivery review gate missing");
    const notify = gates.notify || {};
    record("gate-notify-channel", notify.configured ? "pass" : "fail", "blocker",
      notify.configured ? `notification channel ready (${notify.channel})`
        : `notification channel not ready (state=${notify.state || "unknown"}); inquiry/reset mail will queue, not send`);
    const geo = gates.geo || {};
    record("gate-geo", geo.apiKeyConfigured ? "pass" : "warn", "warning",
      geo.apiKeyConfigured
        ? `GEO API key configured (workspace=${Boolean(geo.workspaceConfigured)})`
        : "GEO in labeled demo mode (no API key); real sync not configured");
    record("gate-site-domain", gates.siteDomainConfigured ? "pass" : "fail", "blocker",
      gates.siteDomainConfigured ? "SITE_DOMAIN configured (subdomain publishing form)" : "SITE_DOMAIN empty; subdomain publishing disabled");
    record("gate-custom-domain-routing", gates.customDomainRouting?.enabled ? "pass" : "warn", "warning",
      gates.customDomainRouting?.enabled ? "custom-domain routing enabled" : "custom-domain routing disabled (CUSTOM_DOMAIN_ROUTING_ENABLED != 1)");
  }

  // --- verdict -----------------------------------------------------------
  const blockersBad = checks.filter((c) => c.severity === "blocker" && (c.status === "fail" || c.status === "unverifiable"));
  const blockerFails = checks.filter((c) => c.severity === "blocker" && c.status === "fail");
  const warnings = checks.filter((c) => c.status === "warn" || (c.severity === "warning" && c.status === "unverifiable"));
  const verdict = blockersBad.length ? "not-ready" : "ready";
  const gateOutcome = blockerFails.length ? "failed" : blockersBad.length ? "unverifiable" : "ready";
  const exitCode = gateOutcome === "ready" ? 0 : gateOutcome === "failed" ? 1 : 3;
  const report = {
    probe: "siteatlas-prod-readiness/1",
    startedAt, finishedAt: new Date().toISOString(),
    target: { base: BASE, lanfeng: LANFENG, unknownHost: UNKNOWN_HOST },
    expectedRubricVersion: EXPECT_RUBRIC,
    expectedReleaseId: EXPECT_RELEASE || null,
    gateOutcome,
    exitCode,
    readOnly: "GET/HEAD + TLS handshake only; no credentials; no production writes",
    verdict,
    summary: {
      total: checks.length,
      pass: checks.filter((c) => c.status === "pass").length,
      fail: checks.filter((c) => c.status === "fail").length,
      warn: checks.filter((c) => c.status === "warn").length,
      unverifiable: checks.filter((c) => c.status === "unverifiable").length,
      blockersBad: blockersBad.map((c) => c.id),
      warnings: warnings.map((c) => c.id),
    },
    checks,
  };

  if (OUT_DIR) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, "prod-readiness-report.json"), JSON.stringify(report, null, 2) + "\n");
    const md = [
      `# Production readiness probe — ${startedAt}`,
      ``,
      `Target: ${BASE} / ${LANFENG} / unknown ${UNKNOWN_HOST} · expected rubric ${EXPECT_RUBRIC || "?"}`,
      `Read-only: GET/HEAD + TLS only, no credentials, no production writes.`,
      ``,
      `**Verdict: ${verdict}** — pass ${report.summary.pass}, fail ${report.summary.fail}, warn ${report.summary.warn}, unverifiable ${report.summary.unverifiable} (of ${report.summary.total})`,
      ``,
      `| check | status | severity | detail |`,
      `|---|---|---|---|`,
      ...checks.map((c) => `| ${c.id} | ${c.status} | ${c.severity} | ${String(c.detail).replace(/\|/g, "\\|")} |`),
      ``,
    ].join("\n");
    fs.writeFileSync(path.join(OUT_DIR, "prod-readiness-report.md"), md);
  }

  if (JSON_ONLY) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const c of checks) console.log(`${c.status.padEnd(12)} ${c.id.padEnd(32)} ${c.detail}`);
    console.log(`\nverdict: ${verdict} gate=${gateOutcome} exit=${exitCode} (pass ${report.summary.pass}/${report.summary.total}, fail ${report.summary.fail}, warn ${report.summary.warn}, unverifiable ${report.summary.unverifiable})`);
    if (blockersBad.length) console.log(`blockers: ${blockersBad.map((c) => `${c.id}:${c.status}`).join(", ")}`);
  }
  process.exit(exitCode);
}

main().catch((error) => { console.error(`probe error: ${error.stack || error}`); process.exit(2); });
