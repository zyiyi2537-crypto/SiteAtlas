import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  EVENT_SCHEMAS,
  MODULE_EVENT_TYPES,
  ModuleEventBus,
  SITE_ASSETS_FOR_GEO,
  SITE_READY_FOR_PUBLISH,
  createJsonlOutbox,
  createMemoryOutbox,
  createModuleEvent,
  createModuleEventBus,
  validateEventPayload,
  validateModuleEvent,
} from "../src/module-events.js";

const readyPayload = () => ({
  projectId: "proj_lanfeng",
  orgId: "org_001",
  versionHash: "a".repeat(64),
  evidenceRefs: ["ev_company_name", "ev_product_1"],
  siteSlug: "lanfeng",
  domain: "Lanfeng.Example.COM",
  components: [{ id: "hyperui--hero", commit: "01d8d6d95a86c2a854d1cec2818bdfd5890b2380" }],
  pages: ["/", "/products", "/"],
  visualReview: { overall: 8, trust: 8, deliverable: true },
});

const geoPayload = () => ({
  projectId: "proj_lanfeng",
  orgId: "org_001",
  domain: "lanfeng.example.com",
  versionHash: "a".repeat(64),
  geoBrandId: "brand_1",
  pages: [
    { path: "/", title: "首页", keywords: ["工业设备", "工业设备"] },
    { path: "/products", title: "产品中心", keywords: ["产品"] },
  ],
  products: [{ id: "p1", name: "示例产品", path: "/products/p1", keywords: ["示例"] }],
  keywords: ["工业设备", "制造商", "工业设备"],
});

test("D-I2 envelope: typed, normalized, frozen, deterministic idempotency key", () => {
  const event = createModuleEvent(SITE_READY_FOR_PUBLISH, readyPayload(), {
    occurredAt: "2026-12-18T00:00:00.000Z",
  });
  assert.equal(event.type, "site.ready_for_publish");
  assert.equal(event.schemaVersion, 1);
  assert.equal(event.source, "delivery-core");
  assert.equal(event.idempotencyKey, `site.ready_for_publish:proj_lanfeng:${"a".repeat(64)}`);
  assert.equal(event.payload.domain, "lanfeng.example.com");
  assert.equal(event.payload.locale, "zh-CN"); // Chinese default
  assert.deepEqual(event.payload.pages, ["/", "/products"]); // deduped
  assert.ok(Object.isFrozen(event) && Object.isFrozen(event.payload));
  assert.equal(validateModuleEvent(event), event);
});

test("D-I2 validation fails closed: missing identity, empty evidence, unknown + secret fields, failed visual gate", () => {
  const bad = (mutate) => {
    const payload = readyPayload();
    mutate(payload);
    assert.throws(() => validateEventPayload(SITE_READY_FOR_PUBLISH, payload), (error) => error.code === "EVENT_INVALID" && error.issues.length > 0);
  };
  bad((p) => delete p.projectId);
  bad((p) => delete p.orgId);
  bad((p) => { p.versionHash = "short"; });
  bad((p) => { p.evidenceRefs = []; });
  bad((p) => { p.evidenceRefs = ["ok", ""]; });
  bad((p) => { p.surprise = true; });
  bad((p) => { p.actor = "x"; p.buildIdentity = { apiKey: "nope" }; });
  bad((p) => { p.visualReview = { overall: 4, trust: 3, deliverable: false }; });
  bad((p) => { p.previewUrl = "https://user:pass@example.com/"; });
  assert.throws(() => validateEventPayload("site.unknown", {}), (error) => error.code === "EVENT_UNKNOWN_TYPE");
});

test("D-I3 envelope + validation: site identity, pages, dedupe, keyword normalization", () => {
  const event = createModuleEvent(SITE_ASSETS_FOR_GEO, geoPayload());
  assert.equal(event.source, "ops");
  assert.deepEqual(event.payload.keywords, ["工业设备", "制造商"]);
  assert.deepEqual(event.payload.pages[0].keywords, ["工业设备"]);
  assert.equal(event.payload.locale, "zh-CN");

  const bad = (mutate) => {
    const payload = geoPayload();
    mutate(payload);
    assert.throws(() => validateEventPayload(SITE_ASSETS_FOR_GEO, payload), (error) => error.code === "EVENT_INVALID");
  };
  bad((p) => { delete p.domain; }); // no siteUrl either
  bad((p) => { p.pages = []; });
  bad((p) => { p.pages = [{ title: "no path or url" }]; });
  bad((p) => { p.pages = [{ path: "relative" }]; });
  bad((p) => { p.pages = [{ path: "/" }, { path: "/" }]; });
  bad((p) => { p.products = [{ path: "/x" }]; }); // product without name
  bad((p) => { p.pages = Array.from({ length: 501 }, (_, i) => ({ path: `/p${i}` })); }); // G-14 cap
});

test("schema descriptors match enforcement for required fields", () => {
  for (const type of MODULE_EVENT_TYPES) {
    for (const field of EVENT_SCHEMAS[type].required) {
      const payload = type === SITE_READY_FOR_PUBLISH ? readyPayload() : geoPayload();
      delete payload[field];
      assert.throws(() => validateEventPayload(type, payload), new RegExp(field), `${type} must enforce ${field}`);
    }
  }
});

test("bus: publish persists before dispatch, subscribers in order, failures reported not hidden", async () => {
  const outbox = createMemoryOutbox();
  const bus = createModuleEventBus({ outbox });
  const seen = [];
  bus.subscribe(SITE_READY_FOR_PUBLISH, async (event) => {
    // Outbox-first: the event is already recorded when handlers run.
    assert.equal((await outbox.list()).length, 1);
    seen.push(`ops:${event.payload.projectId}`);
  }, { name: "ops" });
  bus.subscribe("*", () => { throw new Error("geo bridge down"); }, { name: "broken" });
  bus.subscribe(SITE_ASSETS_FOR_GEO, () => seen.push("geo"), { name: "geo" });
  const off = bus.subscribe(SITE_READY_FOR_PUBLISH, () => seen.push("never"), { name: "temp" });
  off();

  const result = await bus.publishSiteReadyForPublish(readyPayload());
  assert.equal(result.duplicate, false);
  assert.deepEqual(seen, ["ops:proj_lanfeng"]);
  assert.deepEqual(result.deliveries, [
    { subscriber: "ops", status: "delivered" },
    { subscriber: "broken", status: "failed", error: "geo bridge down" },
  ]);
  assert.equal((await bus.history(SITE_READY_FOR_PUBLISH)).length, 1);
  assert.equal((await bus.history(SITE_ASSETS_FOR_GEO)).length, 0);
});

test("bus idempotency: same key+payload is a no-redispatch duplicate, different payload conflicts", async () => {
  const bus = new ModuleEventBus();
  let calls = 0;
  bus.subscribe("*", () => { calls += 1; });
  const first = await bus.publishSiteAssetsForGeo(geoPayload());
  const again = await bus.publishSiteAssetsForGeo(geoPayload());
  assert.equal(again.duplicate, true);
  assert.equal(again.event.id, first.event.id);
  assert.equal(calls, 1);
  const changed = geoPayload();
  changed.keywords = ["别的词"];
  await assert.rejects(
    () => bus.publishSiteAssetsForGeo(changed),
    (error) => error.code === "IDEMPOTENCY_CONFLICT",
  );
  // Explicit key frees the caller from the derived-key semantics.
  const explicit = await bus.publishSiteAssetsForGeo(changed, { idempotencyKey: "geo:lanfeng:v2" });
  assert.equal(explicit.duplicate, false);
  assert.equal(calls, 2);
});

test("JSONL outbox: append/list round-trip, 0600, restart idempotency + replay, corrupt line fails loud", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "module-events-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "nested", "outbox.jsonl");

  const bus = createModuleEventBus({ outbox: createJsonlOutbox(file) });
  await bus.publishSiteReadyForPublish(readyPayload());
  await bus.publishSiteAssetsForGeo(geoPayload());
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(file, "utf8").trim().split("\n").length, 2);

  // Fresh process view: same file, duplicate publish does not re-dispatch.
  const restarted = createModuleEventBus({ outbox: createJsonlOutbox(file) });
  let replayed = [];
  restarted.subscribe("*", (event) => replayed.push(event.type));
  const dup = await restarted.publishSiteReadyForPublish(readyPayload());
  assert.equal(dup.duplicate, true);
  assert.deepEqual(replayed, []);
  const results = await restarted.replay();
  assert.deepEqual(replayed, [SITE_READY_FOR_PUBLISH, SITE_ASSETS_FOR_GEO]);
  assert.ok(results.every((r) => r.deliveries[0].status === "delivered"));

  fs.appendFileSync(file, "{not json\n");
  await assert.rejects(
    () => createJsonlOutbox(file).list(),
    (error) => error.code === "EVENT_OUTBOX_CORRUPT" && /line 3/.test(error.message),
  );
  assert.deepEqual(await createJsonlOutbox(path.join(dir, "missing.jsonl")).list(), []);
});
