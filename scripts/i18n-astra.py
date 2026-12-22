#!/usr/bin/env python3
"""Astra calls for burn7 i18n-en (streaming, reasoning max).

  design  Critique the article detail + column route design before coding.
  review  Review the finished diff (reads `git diff HEAD` + untracked list
          from stdin file given as argv[2], or computes it).

Every call appends relay-reported usage to
docs/burn7-i18n-token-ledger.json. Credential via the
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
LEDGER = ROOT / "docs" / "burn7-i18n-token-ledger.json"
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
        "note": "Jojocode gpt-6.3-astra streaming reasoning_effort=max calls for burn7 i18n-en; usage verbatim from relay.",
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


DESIGN_PROMPT = """你是 SiteAtlas（给中小企业自动生成官网的 To B 产品，静态 HTML 交付 + 控制台 CMS，证据红线：客户事实必须可追溯到客户材料，缺失显式 Pending，绝不编造价格/认证/数字）的架构评审。请批判下面「生成站英文版完整性 + 语言切换 + 证据文案翻译守卫」方案，给具体取舍，不要空话，中文回答，1200 字内。

已核实现状（main@83461dd）：
- project.language 二选一 zh/en（默认 zh），单语言生成 5 页 + 文章/专栏 extraPages。LABELS zh/en 字典已覆盖 nav/form/pending 大部分，但英文页仍漏：themeCss 表单必填角标硬编码中文「必填」、aria-label Primary/Footer/Menu/Breadcrumb 在中文页是英文、gallery 眉标 GALLERY、meta 产品名用「、」连接、contactLines 用全角冒号。
- 客户材料通常中文。language=en + 中文材料时：公司名/简介/产品/规格/卖点原文中文直出英文页（title/meta 也是中文）；模型文案 prompt 要求英文，但 validateModelCopy 用 token 重叠率>=18% + 英文专有名词必须出现在证据里校验——忠实英译必然被误杀，等于翻译被堵死。deterministicReview 与 console final-artifact-guard 对价格/认证词做字面匹配：证据「认证」译成 certification 会被判无证据；中文数字「十年」译成 10 years，数字 10 不在证据里也会被判编造。
- 无双语、无语言切换器、无 hreflang。发布形态子域名 <slug>.atcode.asia 或路径 /sites/<slug>/，站内相对链接 ./ ../ 按深度。extraPages 文件白名单正则只认 articles/columns；console resolveSiteFile 只认核心页+articles/columns；listSiteHtmlFiles 只递归 1 层；writeSeoArtifacts 发布时扫描文件写 sitemap + 注入 canonical/OG（生成期不知道 base）。
- 询盘表单 POST /api/sites/<slug>/inquiry，回跳靠 referer pathname。

拟定方案：
1. project.language 保持主语言，新增 bilingual 布尔（控制台语言选项：简体中文/English/中英双语中文为主/English+中文）。副语言页面进 extraPages：en/index.html、en/about.html...、en/articles.html、en/articles/<slug>.html（主 en 时副 zh/ 同理）。白名单正则、resolveSiteFile、listSiteHtmlFiles 递归深度、publicPathForFile（en/index.html->/en）同步扩展。sitemap 自动含副语言页；hreflang alternate 生成期写相对 href，发布期 writeSeoArtifacts 改写为绝对 URL（与 canonical 同机制），含 x-default 指向主语言。
2. 语言切换器：双语时 header + 移动菜单加 counterpart 链接（同页另一语言，相对路径按深度算），aria-label 本地化，hreflang 属性标注目标语言。单语言不渲染切换器（向后兼容）。
3. 本地化视图 localizedProject(project, lang, translations)：每个客户文本字段按脚本检测判定——已是目标语言或语言中立（邮箱/电话/型号）原文直出；是源语言散文则必须有通过守卫的译文，否则不直出：散文段落换本地化「译文待补充/Translation pending」短标记，卖点/规格行等列表项直接剔除（剔空则该区回落 Pending 面板），公司名/产品名等专有名词无译文时保留原文（PRD 允许专有名词保留）但记入 report.i18n.pendingFields。主语言页同样走本地化视图（修 language=en+中文材料混排）。
4. 翻译字段清单有界（公司名/简介/地址/受众/hero/卖点/产品名描述规格/工厂/历程/团队/文章标题摘要正文/栏目/banner/seo 字段，上限约 120 字段），一次模型调用 TASK: TRANSLATE 带 evidence id，逐字段守卫校验，失败带问题重试一次，仍失败的字段降级为译文待补充（不整站失败），report.i18n 记录 translated/pending/state；无模型时副语言 chrome 完整、事实字段译文待补充，publish 门禁沿用 modelCopy 状态不放行。
5. 翻译守卫 src/i18n.js 纯函数：数字多重集必须与源文一致（中文数字量词 十年/三家 换算阿拉伯数字入集合）；价格/认证/最高级词跨语言等价组（认证<->certification/certified、价格<->price 等）——译文出现必须源文有等价词；英文译文残留中文仅允许源文逐字子串（专有名词保留）；中文译文残留长英文句拦截（源文品牌/型号 token 除外）；长度比边界；禁用词双语；HTML 拦截。validateModelCopy 跨语言时（证据脚本!=文案脚本）改走翻译守卫，跳过重叠率/专有名词字面校验；deterministicReview 与 final-artifact-guard 的价格/认证/数字扫描改用等价组+中文数字换算。
6. Chrome 完整性：LABELS 补 ariaPrimary/ariaFooter/ariaMenu/ariaBreadcrumb/galleryEyebrow/switcher/translationPending/requiredTag，themeCss 必填角标按语言参数化（或生成期 CSS 覆盖 content），meta 连接符与冒号按语言，og:locale 注入，表单加 hidden language 字段且 lead 记录来源语言。确定性审查新增：副语言页 lang 属性、切换器 counterpart 存在、hreflang 配对、表单标签语言。

请回答：(a) 副语言路由 /en/about vs /about?lang=en vs 子域名，哪个与现有相对链接/发布形态最稳；(b) 无译文时「译文待补充标记+列表剔除+专有名词保留」是否诚实，会不会让英文版看起来是半成品而应该整站阻断发布；(c) 翻译守卫还漏什么编造通道（地名拼音、单位换算 mm->inch、公司名音译、认证编号）；(d) hreflang 相对->发布期绝对化的坑；(e) 还漏什么必须做的，按 P0/P1 分。"""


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
            "你是 SiteAtlas 代码评审。以下是 burn7 i18n-en 的 diff"
            "（双语生成/语言切换/hreflang/翻译守卫/chrome 本地化）。"
            "只找真 bug：未译中文直出英文页、译文编造数字/认证绕过守卫、切换器/hreflang 指向不存在页面、相对链接深度错误（assets/nav/文章）、路径穿越、发布/预览/sitemap 漏副语言页、单语言向后兼容破坏、询盘语言记录错误。按严重度列，每条给文件与触发条件；没问题就明说。"
            "中文，1000 字内。\n\n--stat--\n" + diff
            + "\n--status--\n" + untracked
            + "\n--diff（截断）--\n" + body[:60000])
        print(stream_chat("diff-review", prompt))
    else:
        raise SystemExit(f"unknown mode {mode}")


if __name__ == "__main__":
    main()
