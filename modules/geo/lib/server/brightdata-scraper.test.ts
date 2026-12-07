import { test } from "node:test";
import assert from "node:assert/strict";
import { runAiScraper } from "./brightdata-scraper";
import { PLATFORMS, scrapeAllPlatforms, scrapePlatform } from "./brightdata-platforms";

test("retired AI collectors direct every provider to monitor jobs without any network call", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error("Unexpected network request from retired collector");
  };
  try {
    const providers = ["chatgpt", "perplexity", "copilot", "gemini", "google_ai", ...PLATFORMS.map((p) => p.id)];
    for (const provider of providers) {
      await assert.rejects(
        runAiScraper({ provider, prompt: "品牌监测", requireSources: true }),
        /已停用.*\/api\/geo-monitor\/jobs/,
      );
    }
    const platform = await scrapePlatform(PLATFORMS[0], "品牌监测", "https://example.com");
    assert.equal(platform.status, "error");
    assert.equal(platform.answer, "");
    assert.match(platform.error ?? "", /\/api\/geo-monitor\/jobs/);
    const results = await scrapeAllPlatforms("品牌监测", "https://example.com");
    assert.deepEqual(results.map((result) => result.platform), ["deepseek", "doubao", "yuanbao", "wenxin", "qwen"]);
    assert.ok(results.every((result) => result.status === "error" && result.answer === "" && result.citations.length === 0));
    assert.equal(calls, 0, "retired collectors must never call fetch");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
