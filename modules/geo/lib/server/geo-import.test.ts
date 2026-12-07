import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { geoMonitorSchemas, handleGeoMonitorRequest, resolveGeoMonitorRoute } from "./geo-monitor";
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const payload = { filename: "company.xlsx", sheets: [{ name: "资料", rows: [{ row: 4, cells: ["单位", "星海设备有限公司"] }] }] };
function request(body: unknown, origin = "http://localhost:3000") {
  return new Request("http://localhost:3000/api/geo-monitor/import/analyze", {
    method: "POST", headers: { host: "localhost:3000", origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}
test("workbook bridge preserves raw layout and uses authenticated fixed endpoint", async () => {
  const rule = resolveGeoMonitorRoute("POST", ["import", "analyze"], new URL("http://localhost:3000/"));
  assert.equal(rule.path, "/api/import/analyze");
  assert.equal(rule.timeout, 150000);
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url instanceof Request ? url.url : url).pathname, "/api/import/analyze");
    assert.match(new Headers(init!.headers).get("authorization")!, /^Bearer /);
    assert.deepEqual(JSON.parse(String(init!.body)), payload);
    return Response.json({ projects: [], trace: [], model: "test-model" });
  };
  const env = { GEO_MONITOR_JWT_SECRET: "test-internal-secret", GEO_MONITOR_ACCESS_MODE: "open" };
  assert.equal((await handleGeoMonitorRequest(request(payload), ["import", "analyze"], env)).status, 200);
  assert.equal((await handleGeoMonitorRequest(request(payload, "https://other.example"), ["import", "analyze"], env)).status, 403);
});
test("workbook bridge rejects oversize and unexpected caller fields", () => {
  assert.equal(geoMonitorSchemas.importAnalyze.safeParse(payload).success, true);
  for (const invalid of [
    { ...payload, tenant_id: "other" },
    { ...payload, sheets: [{ name: "sheet", rows: [{ row: 1, cells: ["x".repeat(2001)] }] }] },
    { ...payload, sheets: [{ name: "sheet", rows: Array.from({ length: 1001 }, (_, i) => ({ row: i + 1, cells: ["x"] })) }] },
    { ...payload, sheets: [{ name: "sheet", rows: Array.from({ length: 100 }, (_, i) => ({ row: i + 1, cells: ["字".repeat(1000)] })) }] },
  ]) assert.equal(geoMonitorSchemas.importAnalyze.safeParse(invalid).success, false);
});
