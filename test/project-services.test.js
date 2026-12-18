// P1 project services: domain binding, export, monthly report, renewal.
import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeDomain, newDomainBinding, dnsInstructions, verifyDomainBinding,
  publicDomain, buildExportBundle, monthlyReport,
  publicRenewal, requestRenewal, confirmRenewal,
} from "../src/project-services.js";

test("domain normalization rejects IPs, platform domains, garbage", () => {
  assert.equal(normalizeDomain("https://WWW.Example.com/").domain, "www.example.com");
  assert.equal(normalizeDomain("example.com").ok, true);
  for (const bad of ["", "1.2.3.4", "atcode.asia", "x.atcode.asia", "no-dot", "-bad.com", "a..com"]) {
    assert.equal(normalizeDomain(bad).ok, false, bad);
  }
});

test("DNS instructions carry TXT proof + CNAME/apex guidance", () => {
  const sub = dnsInstructions(newDomainBinding("www.example.com"));
  assert.equal(sub.records[0].type, "TXT");
  assert.equal(sub.records[0].host, "_siteatlas-verify.www.example.com");
  assert.match(sub.records[0].value, /^siteatlas-verify=[0-9a-f]{32}$/);
  assert.equal(sub.records[1].type, "CNAME");
  const apex = dnsInstructions(newDomainBinding("example.com"));
  assert.match(apex.records[1].type, /ALIAS/);
});

test("verify: missing/wrong TXT stays pending; match verifies honestly", async () => {
  const binding = newDomainBinding("www.example.com");
  const missing = await verifyDomainBinding(binding, {
    resolveTxt: async () => { throw Object.assign(new Error("nx"), { code: "ENOTFOUND" }); },
  });
  assert.equal(missing.verified, false);
  assert.equal(binding.state, "pending_dns");

  const wrong = await verifyDomainBinding(binding, {
    resolveTxt: async () => [["siteatlas-verify=deadbeef"]],
  });
  assert.equal(wrong.verified, false);
  assert.equal(binding.state, "pending_dns");

  const ok = await verifyDomainBinding(binding, {
    resolveTxt: async () => [[`siteatlas-verify=${binding.verifyToken}`]],
  });
  assert.equal(ok.verified, true);
  // Routing not enabled: verified is NOT presented as live.
  assert.equal(binding.state, "verified_dns");
  assert.match(publicDomain(binding).stateLabel, /待服务方开通/);

  const live = newDomainBinding("www.example.com");
  await verifyDomainBinding(live, {
    resolveTxt: async () => [[`siteatlas-verify=${live.verifyToken}`]],
    routingEnabled: true,
  });
  assert.equal(live.state, "active");
});

const project = {
  id: "prj_1", name: "示例公司", slug: "example", language: "zh", style: "modern",
  colors: {}, status: "published", createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z", generatedAt: "2026-12-02T00:00:00Z",
  materials: { company: { name: "示例公司" }, products: [{ name: "产品A" }] },
  assets: [{ id: "ast_1", fileName: "a.png", originalName: "a.png", alt: "图" }],
  publish: { publishedAt: "2026-12-03T00:00:00Z", url: "/sites/example/" },
  siteContent: { draft: { a: 1 }, published: { a: 1 }, draftRevision: 2, publishedRevision: 2 },
  passwordHash: "must-not-export",
};
const leads = [
  { createdAt: "2026-12-05T00:00:00Z", company: "客户甲", email: "a@x.co", countryRegion: "德国", message: "询价" },
  { createdAt: "2026-11-20T00:00:00Z", company: "客户乙", email: "b@x.co", countryRegion: "法国", message: "咨询" },
];

test("export bundle whitelists customer data, embeds assets, no secrets", () => {
  const bundle = buildExportBundle({
    project, leads, order: { status: "active_trial", package: { name: "包" }, createdAt: "2026-12-01T00:00:00Z" },
    assetFiles: [{ id: "ast_1", base64: "aGVsbG8=" }],
  });
  assert.equal(bundle.format, "siteatlas-export-v1");
  assert.equal(bundle.assets[0].base64, "aGVsbG8=");
  assert.equal(bundle.inquiries.length, 2);
  assert.equal(bundle.materials.products[0].name, "产品A");
  assert.ok(!JSON.stringify(bundle).includes("must-not-export"));
});

test("monthly report aggregates real records; GEO honest not_connected", () => {
  const report = monthlyReport({
    project, leads,
    jobs: [
      { createdAt: "2026-12-04T00:00:00Z", state: "ready" },
      { createdAt: "2026-12-06T00:00:00Z", state: "failed" },
      { createdAt: "2026-11-06T00:00:00Z", state: "ready" },
    ],
    health: { status: "live", checkedAt: "2026-12-31T00:00:00Z" },
    month: "2026-12",
  });
  assert.equal(report.inquiries.total, 1);
  assert.equal(report.inquiries.cumulativeTotal, 2);
  assert.equal(report.inquiries.byCountryRegion["德国"], 1);
  assert.equal(report.generation.jobsInMonth, 2);
  assert.equal(report.geo.status, "not_connected");
  assert.ok(!("brandMentions" in report.geo));

  const connected = monthlyReport({
    project, leads, month: "2026-12",
    geoMirror: { syncedAt: "2026-12-30T00:00:00Z", brandMentions: 12, citations: null, queries: 5 },
  });
  assert.equal(connected.geo.status, "connected");
  assert.equal(connected.geo.brandMentions, 12);
  assert.equal(connected.geo.citations, null); // missing stays null, never estimated
});

test("renewal: request does not move expiry; confirm extends it", () => {
  const order = { id: "ord_1", orgId: "org_1", status: "active_trial", createdAt: "2026-12-01T00:00:00Z" };
  assert.equal(publicRenewal(order).status, "trial");
  assert.equal(publicRenewal(order).expiresAt, null); // no fabricated expiry

  assert.equal(requestRenewal(order, { months: 5 }).ok, false);
  const req = requestRenewal(order, { months: 12, by: "c@x.co", at: "2026-12-18T00:00:00Z" });
  assert.equal(req.ok, true);
  assert.equal(req.renewal.status, "pending_confirmation");
  assert.equal(req.renewal.expiresAt, null);
  assert.equal(requestRenewal(order, { months: 12 }).ok, false); // duplicate pending

  const confirmed = confirmRenewal(order, { by: "admin@test.local", at: "2026-12-18T00:00:00Z" });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.renewal.status, "active");
  assert.equal(confirmed.renewal.expiresAt, "2027-12-18T00:00:00.000Z");
  assert.ok(confirmed.renewal.daysRemaining > 300);

  // Second renewal extends from current expiry, not from now.
  requestRenewal(order, { months: 1, at: "2027-01-01T00:00:00Z" });
  const again = confirmRenewal(order, { at: "2027-01-01T00:00:00Z" });
  assert.equal(again.renewal.expiresAt, "2028-01-18T00:00:00.000Z");
});
