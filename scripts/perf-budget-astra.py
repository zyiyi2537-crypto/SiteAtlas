#!/usr/bin/env python3
"""Astra calls for burn7 perf-budget (streaming, reasoning max).

  design  Critique the generated-site performance budget design before coding.
  review  Review the finished diff (reads `git diff HEAD` + untracked list
          from stdin file given as argv[2], or computes it).

Every call appends relay-reported usage to
docs/burn7-perf-token-ledger.json. Credential via the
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
LEDGER = ROOT / "docs" / "burn7-perf-token-ledger.json"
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
        "note": "Jojocode gpt-6.3-astra streaming reasoning_effort=max calls for burn7 perf-budget; usage verbatim from relay.",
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


DESIGN_PROMPT = """你是 SiteAtlas（给中小企业自动生成官网，静态 HTML 交付，零依赖 Node 控制台跑在 1.8GiB 服务器）的性能评审。批判下面「生成站性能预算」方案，给具体取舍，中文，1300字内，不要空话。

已实测现状（main 83461dd，本地生成样本）：
- 每页内联同一份 CSS：modern 等 52.4KB 原始/11.1KB gzip，gallery 62.8KB/13.0KB gzip；整页 HTML 57-73KB/gzip 13-16KB；内联 JS 约 1.2KB（gallery 首页 5.4KB）。CSS 无外链文件、每页重复下载（无跨页缓存），但也无额外请求。
- 图片：上传上限 2MB/张、20 张/站，仅 PNG/JPG/WebP（魔数校验），无转码、无缩略图、无 srcset；asset 记录只有 size/contentType，无宽高。渲染 img 无 width/height（靠 .sp-media/.sp-hero-figure 的 aspect-ratio 容器防 CLS），产品/媒体/横幅/文章卡 lazy 但部分缺 decoding=async；首页 hero 主图与 gallery 首图 eager+fetchpriority=high 但 head 无 preload；文章详情封面 eager 无 fetchpriority。
- QA runQa 无任何性能检查；PRD 只有 Lighthouse 桌面>=85/移动>=70、LCP/CLS 异常须说明，无字节预算。

拟定方案：
1. 新纯模块 src/perf-budget.js：PERF_BUDGET 常量 + parseImageDimensions（零依赖解析 PNG/JPEG/WebP 头）+ auditGeneratedSite({pages,extraPages,assets}) 输出 per-page 指标（html/css/js 原始+gzip 字节、图片数/eager 数/fetchpriority 数、已知图片总字节、LCP 图字节）与 findings（fail/warn，含 rule/page/detail/修复建议）。未知 size/宽高记 warn 不假装通过。
2. 预算分级：结构性 fail（每页 fetchpriority>1、preload 与 fetchpriority 图不一致、非首图 eager 泛滥、lazy 图带 fetchpriority、CSS>75KB 原始或 >16KB gzip、单图>2MB、图片宽>4000px）；体验 warn（hero/LCP 图>500KB、非 WebP 且>300KB 建议转 WebP、宽>2400px 建议按展示位缩放（hero/封面约1600w、卡片约1000w）、缺宽高、整页图片已知总字节>3MB、HTML>90KB）。warn 不阻断发布但进 QA detail 与生成报告；fail 进 runQa 阻断。
3. 渲染改造：asset 归一化保留 size/width/height/contentType（delivery + payload-collections 的 cover/banner/favicon 投影）；所有 img 补 decoding=async，已知宽高时写 width/height；首页 hero/gallery 首图与文章详情封面为唯一 LCP 图：fetchpriority=high + head <link rel=preload as=image fetchpriority=high type=...>，其余 lazy。不伪造不存在的 srcset 变体。
4. 上传改造：console uploadAsset 用 parseImageDimensions 存 width/height；解析出宽或高>6000px 拒绝并提示缩放/WebP；解析不出（存量/伪造头）不拒绝（向后兼容），审计 warn。
5. 审计脚本 scripts/perf-audit.mjs：对已生成站点目录（html 递归 + assets/ 实际文件字节与头解析）跑同一 audit，--json/--strict（warn 也非零退出），默认 fail 才非零。
6. 诚实边界：零依赖控制台无图片转码器，本轮不做 WebP 转码/srcset 变体生成，只做预算+标注+建议；文档写明后续 sharp/cwebp 在上传期生成 480/960/1600 WebP 变体才是根治。CSS 本轮只设预算不拆外链（拆外链涉及发布/预览/回滚/子域名路径与缓存失效，单独立项），但审计量化每页重复 CSS 成本。

请回答：(a) 预算阈值是否合理，哪些该 fail 哪些只 warn，会不会误伤存量客户站（2MB PNG hero）；(b) preload+fetchpriority 双写是否多余/有害，文章页封面是否值得 preload；(c) width/height 与 aspect-ratio 容器并存有无副作用（object-fit cover）；(d) CSS 内联 vs 外链在本产品形态（5页+文章页、子域名、nginx）下哪个对 LCP 真正更好，预算应如何逼近；(e) 还漏了什么 P0/P1（字体、缓存头、gzip/brotli、第三方请求）按优先级。"""

def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "design"
    if mode == "design":
        print(stream_chat("design-review", DESIGN_PROMPT, max_tokens=16000))
    elif mode == "review":
        diff = subprocess.run(["git","-C",str(ROOT),"diff","HEAD","--stat"],capture_output=True,text=True).stdout
        body = subprocess.run(["git","-C",str(ROOT),"diff","HEAD"],capture_output=True,text=True).stdout
        untracked = subprocess.run(["git","-C",str(ROOT),"status","--porcelain"],capture_output=True,text=True).stdout
        # include untracked new files' contents (bounded)
        extra=""
        for line in untracked.splitlines():
            if line.startswith("?? "):
                p=ROOT/line[3:].strip()
                if p.is_file() and p.suffix in {".js",".mjs",".md",".json"} and "ledger" not in p.name:
                    extra+=f"\n--new file {line[3:]}--\n"+p.read_text(errors="replace")[:30000]
        prompt=("你是 SiteAtlas 代码评审。以下是 burn7 perf-budget 的 diff（生成站性能预算：图片尺寸/WebP 建议、CSS 预算、LCP preload/fetchpriority、审计脚本、上传宽高解析、QA 门禁）。"
            "只找真 bug：预算误伤存量站阻断发布、preload 指向不存在/错误深度路径、fetchpriority 多于一处、width/height 写错导致变形、图片头解析崩溃或误判、审计脚本路径穿越/误报、未知尺寸被当通过、向后兼容破坏、把未做的 WebP 转码说成已做。"
            "按严重度列，每条给文件与触发条件；没问题就明说。中文，1200字内。\n\n--stat--\n"+diff+"\n--status--\n"+untracked+"\n--diff（截断）--\n"+body[:60000]+extra[:60000])
        print(stream_chat("diff-review", prompt, max_tokens=16000))
    else:
        raise SystemExit(f"unknown mode {mode}")

if __name__ == "__main__":
    main()
