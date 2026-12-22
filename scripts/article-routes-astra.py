#!/usr/bin/env python3
"""Astra calls for burn6 article-routes (streaming, reasoning max).

  design  Critique the article detail + column route design before coding.
  review  Review the finished diff (reads `git diff HEAD` + untracked list
          from stdin file given as argv[2], or computes it).

Every call appends relay-reported usage to
docs/burn6-article-routes-token-ledger.json. Credential via the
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
LEDGER = ROOT / "docs" / "burn6-article-routes-token-ledger.json"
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
        "note": "Jojocode gpt-6.3-astra streaming reasoning_effort=max calls for burn6 article-routes; usage verbatim from relay.",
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


DESIGN_PROMPT = """你是 SiteAtlas（给中小企业自动生成官网的 To B 产品，静态 HTML 交付 + 控制台 CMS）的架构评审。请批判下面「文章详情 + 专栏路由」方案，给具体取舍，不要空话，中文回答，控制在 1200 字内。

已核实现状：
- 生成站固定 5 页 home/about/products/factory-quality/contact，文件 index.html/about.html/...，导航 href="./about" 相对链接，发布后子域名 <slug>.atcode.asia 或路径 /sites/<slug>/ 两种形态共存。
- CMS 文章/栏目/标签在 project.cms；src/payload-collections.js buildFrontCollections 已做前台投影：文章仅 status==="published"（draft/scheduled 排除）、栏目仅 visible、封面仅本项目公开资产、租户戳。文章/栏目 slug 字段存在但可空、未校验格式（控制台仅小写截断；API 层 isCmsSlug 校验但存量数据可脏），注释明说 slug 是「for future article routes」。
- 首页 cms-articles section 只渲染前 6 篇卡片（标题/摘要/<details>正文摘录/栏目 chip/标签），无任何文章链接。
- 发布时 console writeSeoArtifacts 硬编码 5 个路径写 sitemap.xml，并给 5 页注入 canonical/OG（base 由发布形态决定，生成期不知道）。SEO 审计 readSeoSiteFiles 只读根目录 html。
- QA runQa：站内链接只认 5 页、跨页 <p> 整段重复（>=40字）判 fail、价格/认证词与禁止词扫描只扫 5 页。delivery deterministicReview 只查 5 页的 section 组件绑定/证据引用/禁止词。

拟定方案：
1. 新纯模块 src/article-routes.js：输入 front 投影，输出路由表。文章详情 /articles/<slug>.html（文件 articles/<slug>.html）、文章总览 /articles.html、专栏 /columns/<slug>.html。slug 非法/为空时用文章 id 净化派生（art_xxx -> art-xxx），仍非法则序号派生；同集合内冲突加 -2/-3；保留字 index。防御性再过滤：带 status 且非 published 的一律丢弃。
2. delivery renderPages 额外产出 extraPages（key=相对文件路径），与 5 页共用 header/footer/theme，深度页相对链接用 ../ 前缀（导航/assets/favicon）。详情页：标题/栏目链接/标签/摘要/封面（虚拟图带标签）/正文按空行分段转义渲染/更新日期/同栏目相关文章/返回总览。专栏页与总览页列已发布文章卡片并链详情。首页卡片标题与「阅读全文」链详情、栏目 chip 链专栏页、加「查看全部」；有已发布文章时主导航加「最新动态」-> ./articles。
3. section 继续带 data-component-id（复用 cms-articles 绑定的 archive 组件）+ 该文证据 ids；deterministicReview 与禁止词扫描扩展到 extraPages。
4. console：生成时把 extraPages 写 staging（路径白名单校验防穿越）、发布时整目录复制 articles/columns 子目录；预览与已发布服务支持 articles/<slug>、columns/<slug>、articles 三种嵌套段（slug 白名单正则，文件不存在 404，草稿天然无文件）；writeSeoArtifacts 改为扫描目录全部 html（含子目录）生成 sitemap（文章带 lastmod=updatedAt）并给每页注入 canonical/OG 指向自身；客户已确认的草稿 sitemap 与扫描结果取并集不丢文章 URL；SEO 审计递归读子目录。
5. runQa 扩展：链接检查认 extraPages 目标；重复段落仍只扫 5 核心页（列表摘要与详情摘要同文是正常编辑形态）；价格/认证/禁止词扫描扩到全部页面。
6. 无已发布文章时 extraPages 为空、导航不变、sitemap 不变（向后兼容）；可见但无已发布文章的专栏不生成页面（避免空页进 sitemap），其 chip 在首页不链。

请回答：(a) 路由形态 /articles/<slug>.html vs 无后缀 /articles/<slug>（服务层剥 .html 现有惯例）哪个更稳，canonical 应写哪种；(b) slug 派生/冲突/保留字还有什么坑（中文 slug、改名后旧链、与栏目同名）；(c) 空专栏不生成页是否对客户诚实；(d) sitemap 并集策略与草稿 SEO 确认流冲突吗；(e) 还漏了什么必须做的（结构化数据 Article JSON-LD？分页？上一篇下一篇？）按 P0/P1 分。"""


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
            "你是 SiteAtlas 代码评审。以下是 burn6 article-routes 的 diff"
            "（文章详情/专栏路由、sitemap、canonical、仅已发布 CMS）。"
            "只找真 bug：草稿/定时文章泄漏、路径穿越、slug 冲突、canonical/"
            "sitemap 与实际文件不一致、相对链接深度错误、发布/预览/回滚漏复制、"
            "向后兼容破坏。按严重度列，每条给文件与触发条件；没问题就明说。"
            "中文，1000 字内。\n\n--stat--\n" + diff
            + "\n--status--\n" + untracked
            + "\n--diff（截断）--\n" + body[:60000])
        print(stream_chat("diff-review", prompt))
    else:
        raise SystemExit(f"unknown mode {mode}")


if __name__ == "__main__":
    main()
