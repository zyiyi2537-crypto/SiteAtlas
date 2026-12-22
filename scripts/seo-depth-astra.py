#!/usr/bin/env python3
"""Astra calls for burn7 seo-depth (streaming, reasoning max).

  design  Critique the article detail + column route design before coding.
  review  Review the finished diff (reads `git diff HEAD` + untracked list
          from stdin file given as argv[2], or computes it).

Every call appends relay-reported usage to
docs/burn7-seo-depth-token-ledger.json. Credential via the
custom.jojocode surrogate; the real key never appears here.
"""
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LEDGER = ROOT / "docs" / "burn7-seo-depth-token-ledger.json"
BASE = "https://max2.jojocode.com/v1"
HOST = "max2.jojocode.com"
MODEL = "gpt-6.3-astra"
REASONING = "max"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def ledger_append(entry):
    LEDGER.parent.mkdir(parents=True, exist_ok=True)
    ledger = json.loads(LEDGER.read_text()) if LEDGER.exists() else {
        "note": "Jojocode gpt-6.3-astra streaming reasoning_effort=max calls for burn7 seo-depth; usage verbatim from relay.",
        "model": MODEL, "reasoningEffort": REASONING, "streaming": True, "calls": []}
    ledger["calls"].append(entry)
    ledger["totals"] = {
        "calls": len(ledger["calls"]),
        "promptTokens": sum(c.get("usage", {}).get("prompt_tokens", 0) for c in ledger["calls"]),
        "completionTokens": sum(c.get("usage", {}).get("completion_tokens", 0) for c in ledger["calls"]),
        "reasoningTokens": sum(c.get("usage", {}).get("completion_tokens_details", {}).get("reasoning_tokens", 0) for c in ledger["calls"]),
        "totalTokens": sum(c.get("usage", {}).get("total_tokens", 0) for c in ledger["calls"]),
    }
    LEDGER.write_text(json.dumps(ledger, ensure_ascii=False, indent=2) + "\n")


def stream_chat(purpose, prompt, max_tokens=12000):
    payload = {"model": MODEL, "messages": [{"role": "user", "content": prompt}],
               "max_tokens": max_tokens, "reasoning_effort": REASONING,
               "stream": True, "stream_options": {"include_usage": True}}
    req = urllib.request.Request(BASE + "/chat/completions",
                                 data=json.dumps(payload).encode(), method="POST")
    req.add_header("Content-Type", "application/json")
    add_surrogate_to_request(req, "custom.jojocode", allowed_hosts=[HOST])
    opener = urllib.request.build_opener(NoRedirect())
    started = time.time()
    text, usage, finish, chunks = "", None, None, 0
    try:
        with opener.open(req, timeout=900) as resp:
            for raw in resp:
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                obj = json.loads(data)
                chunks += 1
                if obj.get("usage"):
                    usage = obj["usage"]
                for choice in obj.get("choices", []):
                    delta = choice.get("delta", {})
                    if delta.get("content"):
                        text += delta["content"]
                    if choice.get("finish_reason"):
                        finish = choice["finish_reason"]
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", "replace")[:500]
        ledger_append({"purpose": purpose, "at": now_iso(), "ok": False,
                       "httpStatus": err.code, "error": body,
                       "latencySeconds": round(time.time() - started, 1)})
        raise
    ledger_append({"purpose": purpose, "at": now_iso(), "ok": True,
                   "usage": usage or {}, "finishReason": finish, "chunks": chunks,
                   "latencySeconds": round(time.time() - started, 1)})
    print(f"[{purpose}] finish={finish} usage={usage} "
          f"{round(time.time() - started, 1)}s", flush=True)
    return text


DESIGN_PROMPT = """你是 SiteAtlas（中小企业自动建站 To B 产品，静态 HTML 交付+控制台 CMS，诚实原则：不编造事实/排名，修复只出草稿待客户确认）的 SEO 架构评审。批判下面「SEO 审计深度」方案，给具体取舍，中文，1400字内。

现状（已核实）：
- src/seo-console.js 纯函数 auditSite/suggestFixes/contentSeoCheck，19项检查。JSON-LD 只查 present/valid/types（@graph 一层）；suggestFixes 对每个缺 LD 的页面都草拟 Organization（name/url/description 来自客户资料）。控制台 console/server.mjs 清洗 seo_fix 时对象只保留 @context/@type/name/url/description 五个字符串键；发布注入 applySeoMetaToHtml 仅当页面无任何 ld+json 时才插入 meta.structuredData（单对象）。
- 文章页 /articles/<slug>（burn6 新增，含 h1/摘要/封面 alt/栏目/日期文本/相关文章），og:type=article，但无 Article JSON-LD。专栏 /columns/<slug>、总览 /articles。
- 站点单语言：project.language 只有 zh/en 二选一，无双语路由、无英文版页面，html lang 已查，无 hreflang 任何处理。
- image-alt 只数缺 alt（空 alt 与缺属性不分）；suggestFixes 用有意义文件名草拟 alt。
- internal-links 只查孤儿页+无出链；相对链接 classifyHref 用占位域名解析（./about、../articles 恰好对，但裸相对 about 从 /articles/x 页解析错误）；无断链/锚文本/深度分析。
- 健康站测试断言 score=100 全 pass，新检查不能让单语言健康站无故扣分。

拟定方案：
1. JSON-LD 深度：parsePageSeo 展开全部节点（数组/@graph 递归），逐节点校验 @context 含 schema.org、@type 存在；Organization 必填 name、url 若有须绝对 http(s)；Article/NewsArticle/BlogPosting 必填 headline，datePublished/dateModified 若有须可解析日期，author/publisher 若有须有 name，image 若有须绝对或可解析；问题清单 structuredData.issues[]。新检查 structured-data-article：文章页（/articles/<slug> 或 og:type=article）缺 Article 节点 warn、节点字段问题 warn/fail；无文章页 pass（不适用）。structured-data 检查升级：Org 缺 name 等字段问题降 warn，无法解析仍 fail。suggestFixes：Organization 只草拟首页（不再每页重复）；文章页草拟 Article（headline=h1/title 去公司后缀、description=meta、datePublished 只用页面已有的 <time datetime> 或 article:published_time meta、publisher=Organization 公司名、mainEntityOfPage=canonical/pageUrl、image=og:image 绝对地址才填，绝不编日期/作者）。控制台清洗放行白名单嵌套字段（headline/date*/image/mainEntityOfPage/author/publisher{name,url}），pageMeta.structuredData 允许数组，发布注入按 @type 去重补缺（已有同类型不重复注入，Org 已有但 Article 缺失时能补 Article）。
2. hreflang zh/en：解析 link[rel=alternate][hreflang]。无 alternates 且单语言 => pass 并明说单语言无需 hreflang、不得编造英文版。出现 alternates 则深查：hreflang 代码合法（zh/zh-CN/en/en-US/x-default 等 BCP47 形态）、href 绝对、同一 hreflang 不重复、含自引用（与 html lang 语言族一致且指向本页 canonical/path）、zh 与 en 互指时对方页在审计集内须回指（reciprocal）、x-default 缺失仅提示不扣分？suggestFixes 仅当客户资料显式提供 alternateLocales=[{lang,baseUrl}]（真实双语站地址）时才草拟 hreflang 修复 op（field=hreflang，after=完整 alternates 清单），控制台存草稿、发布注入 link 标签；无配置绝不草拟。
3. 图片 alt 深度：逐图分类 issues：missing-attr（无 alt 属性）、empty-alt（alt=""，可能是装饰图，仅提示不计缺失？或计 warn）、generic（图片/image/photo/未命名等）、filename-like（alt 等于文件名或含扩展名）、too-long（>125字）、duplicate（不同 src 共用同一 alt）、keyword-stuffing（同一词重复>=3）。pages[].images 明细（src/alt/issues，上限截断）。检查状态：missing 占比逻辑保留，generic/filename/duplicate 出现 warn。草稿：missing/generic/filename 且文件名有意义时草拟文件名 alt（现有逻辑扩展），empty-alt 不草拟（装饰图判断归客户）。
4. 内链建议 draft-only：建图算 indegree/outdegree/BFS 深度（自首页）、孤儿、断链（站内目标不在审计页集，排除 assets/文件扩展名/锚点）、弱锚文本（点击这里/详情/更多/空锚且无 aria-label/img alt）。相对链接按页面路径正确解析。audit.internalLinking={orphans,broken,weakAnchors,depth,suggestions}，suggestions 规则生成：孤儿页优先从首页或同栏目/同前缀页链入，锚文本用目标页 h1/title（真实文本），每页建议上限、去重、不建议已存在链接。suggestFixes 转 field=internalLink 草稿 op；控制台确认后只存 seo.linkSuggestions 草稿清单并明示「未自动插入正文」，发布注入绝不自动改正文（draft-only），不进 materialsHash。
5. UI：seo.tsx FIELD_LABEL 补 hreflang/internalLink；检查项自动渲染（已有通用渲染）。

请回答：(a) 单语言 hreflang pass 是否诚实、会不会掩盖双语需求，x-default 该不该扣分；(b) Article 草稿字段哪些是编造风险（datePublished 用 updatedAt 冒充？publisher 无 logo 是否合格）；(c) empty-alt 不计缺失会不会放过真问题；(d) 内链建议 draft-only 存哪、进不进 hash、客户确认了却不生效是否算欺骗，怎样明示；(e) structuredData 数组化与旧草稿/旧测试兼容坑；(f) 还漏什么 P0/P1。"""


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "design"
    if mode == "design":
        print(stream_chat("design-review", DESIGN_PROMPT))
    elif mode == "review":
        diff = subprocess.run(
            ["git", "-C", str(ROOT), "diff", "HEAD", "--stat"],
            capture_output=True, text=True).stdout
        body = subprocess.run(
            ["git", "-C", str(ROOT), "diff", "HEAD"],
            capture_output=True, text=True).stdout
        untracked = subprocess.run(
            ["git", "-C", str(ROOT), "status", "--porcelain"],
            capture_output=True, text=True).stdout
        prompt = (
            "你是 SiteAtlas 代码评审。以下是 burn7 seo-depth 的 diff"
            "（JSON-LD Article/Org 深查、hreflang zh/en、图片 alt 深查、内链建议 draft-only）。"
            "只找真 bug：编造事实（假日期/假英文版/假 alt）、hreflang 误判、JSON-LD 清洗绕过/注入 XSS、内链建议被自动发布、相对链接深度错误、"
            "向后兼容破坏。按严重度列，每条给文件与触发条件；没问题就明说。"
            "中文，1000 字内。\n\n--stat--\n" + diff
            + "\n--status--\n" + untracked
            + "\n--diff（截断）--\n" + body[:60000])
        print(stream_chat("diff-review", prompt))
    else:
        raise SystemExit(f"unknown mode {mode}")


if __name__ == "__main__":
    main()
