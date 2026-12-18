import { test } from "node:test";
import assert from "node:assert/strict";
import { sitemapXml, robotsTxt, seoMetaTags } from "../src/seo-artifacts.js";

test("sitemap lists pages under base url", () => {
  const xml = sitemapXml("https://example.com/sites/demo/", ["/", "/products"]);
  assert.match(xml, /<loc>https:\/\/example\.com\/sites\/demo\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/example\.com\/sites\/demo\/products<\/loc>/);
});
test("robots points at sitemap", () => {
  assert.match(robotsTxt("https://example.com"), /Sitemap: https:\/\/example\.com\/sitemap\.xml/);
});
test("seo meta escapes and includes canonical/og", () => {
  const tags = seoMetaTags({ title: 'A "B"', description: "x<y", url: "https://e.com/" });
  assert.match(tags, /rel="canonical"/);
  assert.match(tags, /og:title/);
  assert.doesNotMatch(tags, /content="A "B""/);
});
