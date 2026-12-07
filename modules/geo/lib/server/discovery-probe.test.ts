import test from "node:test";
import assert from "node:assert/strict";
import { inspectDiscovery, jsonLdTypes } from "./discovery-probe";
const probe = (text: string, status = 200) => ({ text, status, ok: status === 200 });
test("discovery distinguishes HTML fallback, unavailable, missing and empty files", () => {
  assert.equal(inspectDiscovery(probe(" <!--test--> <!DOCTYPE HTML><html></html>")).value, "软回退");
  assert.equal(inspectDiscovery(probe("", 503)).value, "获取失败");
  assert.equal(inspectDiscovery(probe("", 404)).value, "缺失");
  assert.equal(inspectDiscovery(probe("   ")).pass, false);
  assert.equal(inspectDiscovery(probe("# 项目\n内容")).pass, true);
});
test("sitemap recognizes index and urlset, rejects snippets of markup in HTML", () => {
  assert.equal(inspectDiscovery(probe('<?xml version="1.0"?><sitemapindex><sitemap><loc>a</loc></sitemap></sitemapindex>'), true).value, "1 个子地图");
  assert.equal(inspectDiscovery(probe("<urlset><url><loc>a</loc></url></urlset>"), true).pass, true);
  assert.equal(inspectDiscovery(probe("<html><url/></html>"), true).pass, false);
});

test("JSON-LD accepts nested graph types, not malformed scripts or context aliases", () => {
  assert.deepEqual(jsonLdTypes(['not json', '{"@context":{"q":{"@type":"ignored"}},"@graph":[{"@type":["FAQPage","Organization"]}]}']), ["FAQPage", "Organization"]);
  assert.deepEqual(jsonLdTypes(['<script type="application/ld+json">{bad}</script>']), []);
});
