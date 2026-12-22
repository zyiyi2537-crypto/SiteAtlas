#!/usr/bin/env python3
"""Astra calls for burn5 hero-generation (streaming, reasoning max).

  design    One design-direction consult: diagnosis + proposed hero
            composition/motion, asking for concrete critique. Output:
            calibration/visual-review/burn5-hero/design-consult.md
  prescore  Score the regenerated subset fixtures (requests written by
            scripts/hero-prescore-subset.mjs) with the exact gate rubric.
            Output: calibration/visual-review/burn5-hero/prescores.raw.json
            Model-vs-model only, never human labels.

Every call appends relay-reported usage to
calibration/visual-review/burn5-hero/token-ledger.json. Credential via
the custom.jojocode surrogate; the real key never appears here.
"""
import argparse
import base64
import json
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "calibration" / "visual-review" / "burn5-hero"
BASE = "https://max2.jojocode.com/v1"
HOST = "max2.jojocode.com"
MODEL = "gpt-6.3-astra"
REASONING = "max"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


_LOCK = threading.Lock()


def ledger_append(entry):
    with _LOCK:
        OUT.mkdir(parents=True, exist_ok=True)
        path = OUT / "token-ledger.json"
        ledger = json.loads(path.read_text()) if path.exists() else {
            "note": "Every Jojocode gpt-6.3-astra call for burn5 hero-generation, streaming, reasoning_effort=max. Usage is the relay-reported usage object, verbatim.",
            "model": MODEL, "reasoningEffort": REASONING, "streaming": True, "calls": []}
        ledger["calls"].append(entry)
        ledger["totals"] = {
            "calls": len(ledger["calls"]),
            "promptTokens": sum(c.get("usage", {}).get("prompt_tokens", 0) for c in ledger["calls"]),
            "completionTokens": sum(c.get("usage", {}).get("completion_tokens", 0) for c in ledger["calls"]),
            "reasoningTokens": sum(c.get("usage", {}).get("completion_tokens_details", {}).get("reasoning_tokens", 0) for c in ledger["calls"]),
            "totalTokens": sum(c.get("usage", {}).get("total_tokens", 0) for c in ledger["calls"]),
        }
        path.write_text(json.dumps(ledger, ensure_ascii=False, indent=2) + "\n")


def stream_chat(purpose, messages, max_tokens):
    payload = {"model": MODEL, "messages": messages, "max_tokens": max_tokens,
               "reasoning_effort": REASONING, "stream": True,
               "stream_options": {"include_usage": True}}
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


DESIGN_PROMPT = """你是 SiteAtlas（给中小企业自动生成官网的 To B 产品）的设计顾问。生成的客户站首页 hero 在校准集 20 站模型预评分中 hero 维度均值 4.5/10（最弱维度），动效帧差探针 32/40 读 static。请批判下面诊断与方案，给出具体、可落地的改进（CSS 数值级），不要空话。

现状诊断（已核实代码）：
1. 8 个深色预设（modern/industrial/tech/classic/retail/minimal/corporate）共用深色渐变 hero，但 .sp-hero-panel{display:none} 把客户产品图面板藏了，evidenced counters 也 display:none。结果首屏只有渐变+标题+lede+双 CTA，评审原话「只有蓝色渐变，未渲染可识别的产品或工厂媒体，主视觉显得空」。
2. 5 个浅色预设（clay/catalog/nameplate/frost/vista）把 hero 背景改浅色、文字改深色，但没关掉基底 .sp-hero-banner::before 的深色渐变层（z-index:-1 盖在浅色背景上），造成深字压深底、对比度崩坏（hero 2-4 分）。
3. 动效只有 24s 渐变 scale/translate 微漂移，450ms 帧差内像素变化≈0，探针阈值 changedRatio>=0.0005、单通道差>12。
4. catalog 标题 88px、vista 图片在标题上方占 8/3 幅面，CTA 被挤出首屏（mobile 3-6 分）。
5. eyebrow 写的是「首页」，无信息量。lede 无材料时是 Pending 占位。

约束（不可违反）：
- 证据安全：文案只能用客户材料（公司名/产品名/规格/卖点/服务对象），不得编造数字、认证、案例；AI 图必须带「虚拟产品仅供浏览」标签；无材料时诚实 Pending，不许假装有内容。
- 预设感知：13 个预设各有性格（深色渐变系 / clay 宋体暖陶 / catalog 黑白目录 / nameplate 铭牌 / frost 紫雾居中 / vista 大图编辑风 / gallery 拼贴已单独实现不动）。
- 动效可见但克制：450ms 内帧差要过阈值，又不能像灯光秀；prefers-reduced-motion 必须全关。
- 移动端 390x844 首屏内双 CTA 必须可见；桌面 1440x1000。
- Apple 式简约但不简单：留白、层级、玻璃只用在浮动功能层、内容卡实色。

拟议方案：
A. 深色系 hero 改双栏：左文案（eyebrow=服务对象短语或产品线标签、标题、lede、双 CTA、evidenced spec counters 一行），右视觉卡：主产品图（Ken Burns 12s alternate scale 1→1.12）+ 底部 caption 条（产品名+虚拟标签）+ 第二张图小卡叠角（桌面）。无图时右栏换「产品线索引卡」：产品名+首条规格逐行列出（证据内），无产品才 Pending 卡。
B. 背景动效三层：深色渐变底 + 径向光晕 blob 缓慢平移（14s alternate，primary 提亮+amber 微光）+ 56px 技术网格线 background-position 16s 线性漂移（白 7% alpha）。浅色预设关深色层，换 primary 12% 浅色光晕+同网格（深色 5% alpha）。
C. 浅色预设修对比度：::before 改浅色、标题/lede/eyebrow/ghost 按钮深色系、footer 次要文字同步修。
D. catalog 标题降到 clamp(40px,5.5vw,64px)，vista 图幅改 21/9 且 max-height 42vh，frost 标题 clamp 化；移动端 hero 上下 padding 收紧、视觉卡在 CTA 之后 16/10。
E. counters 显示（仅 evidenced 规格数字），样式为标题下 spec strip。

请输出：
1. 对 A-E 每条的判断（保留/修改/否决+理由，含具体数值调整建议：时长、幅度、alpha、字号、间距）；
2. 你认为最能把 hero 从 4.5 拉到 7+ 的另外 3 个动作（证据安全内）；
3. 每个预设性格如何差异化 hero 而不是一套模板换色（给每类一句话具体手法）；
4. 风险清单：哪些做法会显得廉价/模板感/像在骗帧差探针。
中文回答，紧凑，不要复述题目。"""


def cmd_design(_args):
    text = stream_chat("design:hero-consult",
                       [{"role": "user", "content": DESIGN_PROMPT}],
                       max_tokens=16000)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "design-consult.md").write_text(
        "# Astra design consult (burn5 hero-generation)\n\n"
        "Model-vs-model design input only; implementation decisions and "
        "acceptance remain local. Usage in token-ledger.json.\n\n" + text + "\n")
    print(f"design consult written ({len(text)} chars)")


def cmd_prescore(args):
    requests = json.loads((OUT / "prescore-requests.json").read_text())
    out_path = OUT / "prescores.raw.json"
    raw = json.loads(out_path.read_text()) if out_path.exists() else {
        "note": "Raw gpt-6.3-astra subset pre-scores after burn5 hero upgrade (model-vs-model only, NOT human labels). Finalized by scripts/hero-prescore-subset.mjs --finalize.",
        "model": MODEL, "sites": {}}
    todo = []
    for entry in requests["sites"]:
        if args.site and entry["id"] != args.site:
            continue
        if entry["id"] in raw["sites"] and not args.force:
            print(f"  {entry['id']}: already scored, skip")
            continue
        todo.append(entry)

    def score_one(entry):
        content = [{"type": "text", "text": entry["prompt"]}]
        for index, shot in enumerate(entry["shots"]):
            png = (ROOT / shot["file"]).read_bytes()
            content.append({"type": "text", "text":
                            f"Screenshot {index + 1}: route={shot['route']} "
                            f"viewport={shot['viewport']} kind={shot['kind']}"})
            content.append({"type": "image_url", "image_url": {
                "url": "data:image/png;base64," + base64.b64encode(png).decode()}})
        text = stream_chat(f"prescore-burn5:{entry['id']}",
                           [{"role": "user", "content": content}], max_tokens=12000)
        with _LOCK:
            raw["sites"][entry["id"]] = {"reply": text, "scoredAt": now_iso(),
                                         "screenshotHashes": [s["sha256"] for s in entry["shots"]]}
            out_path.write_text(json.dumps(raw, ensure_ascii=False, indent=2) + "\n")
        print(f"  {entry['id']}: scored ({len(text)} chars)", flush=True)

    with ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
        list(pool.map(score_one, todo))


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("design")
    prescore = sub.add_parser("prescore")
    prescore.add_argument("--site")
    prescore.add_argument("--force", action="store_true")
    prescore.add_argument("--jobs", type=int, default=2)
    args = parser.parse_args()
    if args.cmd == "design":
        cmd_design(args)
    else:
        cmd_prescore(args)


if __name__ == "__main__":
    main()
