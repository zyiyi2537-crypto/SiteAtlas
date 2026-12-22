#!/usr/bin/env python3
"""Astra calls for burn6 placeholder-mobile (streaming, reasoning max).

  design    One design-direction consult: diagnosis + proposed pending-state
            presentation / catalog layout, asking for concrete critique. Output:
            calibration/visual-review/burn6-placeholder/design-consult.md
  prescore  Score the regenerated subset fixtures (requests written by
            scripts/placeholder-prescore-subset.mjs) with the exact gate rubric.
            Output: calibration/visual-review/burn6-placeholder/prescores.raw.json
            Model-vs-model only, never human labels.

Every call appends relay-reported usage to
calibration/visual-review/burn6-placeholder/token-ledger.json. Credential via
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
OUT = ROOT / "calibration" / "visual-review" / "burn6-placeholder"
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
            "note": "Every Jojocode gpt-6.3-astra call for burn6 placeholder-mobile, streaming, reasoning_effort=max. Usage is the relay-reported usage object, verbatim.",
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


DESIGN_PROMPT = """你是 SiteAtlas（给中小企业自动生成官网的 To B 产品）的设计顾问。生成站的 placeholder 维度在 burn5 子集预评分均值 5.13/10（hero 修好后反而从 5.63 下跌），catalog 预设 mobile 3/10。请批判诊断与方案，给具体可落地改进（CSS 数值级），不要空话。

现状（已核实代码与评审原话）：
1. 资料缺失时整区是一个虚线边框空面板：Pending 标签 + 「工厂与质量资料待补充」标题 + 一句「尚未提供，请询盘」。sparse 站 about 页两块、factory 页整页只有这一块，评审：「reads as a styled holding page」「no substantive content」。产品卡无图/无介绍/无规格时三处 Pending 叠加（图片占位+介绍 Pending+规格 Pending）。
2. catalog 预设 .sp-card 是 grid 128px+1fr（移动 76px+1fr），但卡片子元素是 media/h3/p/table 逐个落格：正文 p 落进 128px/76px 窄列，一行一两个词；feature 卡只有 p 也进窄列。评审 desktop+mobile 都点名 narrow columns。虚拟图标签 absolute 在 128px 缩略图上被裁切（英文长标签只剩碎片）。
3. factory 页 ledger 表格移动端 th 30% 宽，英文词被拆行（Canister assembly）。

约束（不可违反）：
- 证据安全：不得编造事实/数字/认证/案例；缺失必须诚实标 Pending，不能假装有内容；AI 图必须带清晰可读的「虚拟产品仅供浏览」标签。清单类文案只能是「可通过询盘确认的主题」，不能暗示企业已有该能力。
- Pending 面板内不放 CTA 按钮（页面已有询盘 CTA 区，避免重复）；13 预设性格各异，基底样式要能适配深/浅预设。
- Apple 式简约但不简单：留白层级、内容卡实色、玻璃只在浮动层。移动 390 宽。

拟议方案：
A. Pending 面板改「设计态台账」：实色卡+左侧 accent 竖线，左栏主题标题（如「工厂与品质」而非「待补充」）+诚实说明（资料尚未提供+询盘邀请）+Pending 标签；右栏「询盘可确认」清单台账（生产工艺/质量检验/设备/体系与文件，每行状态 Pending）。桌面双栏、移动堆叠。每种缺失类型（卖点/产品/简介/历程团队/工厂/联系方式）各有对应清单主题。
B. 产品卡三重 Pending 合并为一个「资料确认」小台账（产品介绍/规格参数两行状态），图片占位加产品名锚定+图案底纹。
C. catalog 卡片重排：桌面 220px 缩略图列+正文列（所有非 media 子元素进正文列），feature 纯文卡通栏；移动 96px 缩略图+h3 同行，p/table 通栏到下一行。虚拟标签改图下 caption 条（全预设）保证可读，或只在 catalog 放大换行。
D. ledger 移动端 th 改 auto/minmax 并允许词组不断行、td 占余宽；或移动端表格改堆叠行（th 上 td 下）。

请输出：
1. A-D 每条判断（保留/修改/否决+理由+具体数值：栏宽、字号、间距、行高）；
2. placeholder 从 5.1 拉到 7+ 的另外 3 个动作（证据安全内，不许靠藏 Pending）；
3. 哪些做法会显得像在掩盖缺失/模板感/廉价；
4. catalog 移动端你选哪种排版（通栏堆叠 vs 缩略图行式）及理由。
中文紧凑，不要复述题目。"""


def cmd_design(_args):
    text = stream_chat("design:placeholder-consult",
                       [{"role": "user", "content": DESIGN_PROMPT}],
                       max_tokens=16000)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "design-consult.md").write_text(
        "# Astra design consult (burn6 placeholder-mobile)\n\n"
        "Model-vs-model design input only; implementation decisions and "
        "acceptance remain local. Usage in token-ledger.json.\n\n" + text + "\n")
    print(f"design consult written ({len(text)} chars)")


def cmd_prescore(args):
    requests = json.loads((OUT / "prescore-requests.json").read_text())
    out_path = OUT / "prescores.raw.json"
    raw = json.loads(out_path.read_text()) if out_path.exists() else {
        "note": "Raw gpt-6.3-astra subset pre-scores after burn6 placeholder/catalog change (model-vs-model only, NOT human labels). Finalized by scripts/placeholder-prescore-subset.mjs --finalize.",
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
        text = stream_chat(f"prescore-burn6:{entry['id']}",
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
