#!/usr/bin/env python3
"""Astra calls for the visual-review calibration fixture set (burn4).

Two jobs, both streaming with reasoning_effort=max against the Jojocode
relay (credential via the custom.jojocode surrogate; the real key never
appears here), both appending usage to the token ledger:

  author    Ask gpt-6.3-astra to write fictional customer materials for
            the 20 fixture sites in fixture-spec.json (4 batches of 5),
            at three completeness tiers (full/partial/sparse) realizing
            the expectedBand prior. Output: fixtures.json. Materials are
            validated/sanitized locally; tier emptiness is enforced by
            stripping, never trusted to the model.
  prescore  Ask gpt-6.3-astra to score each generated site's screenshots
            with the exact rubric prompt the gate uses (written by
            scripts/calibration-fixtures.mjs into prescore-requests.json).
            Output: astra-prescores.raw.json. These are MODEL pre-scores
            for model-vs-model comparison only -- they are not human
            labels, must never populate humanLabel, and are deliberately
            not named results.json so the calibration harness cannot
            consume them as gate results paired with labels.

Usage:
  calibration-astra.py author [--batch N] [--site site-01]
  calibration-astra.py prescore [--site site-01] [--force]
"""
import argparse
import base64
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CAL = ROOT / "calibration" / "visual-review"
BASE = "https://max2.jojocode.com/v1"
HOST = "max2.jojocode.com"
MODEL = "gpt-6.3-astra"
REASONING = "max"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


_LEDGER_LOCK = threading.Lock()


def ledger_append(entry):
    with _LEDGER_LOCK:
        _ledger_append_locked(entry)


def _ledger_append_locked(entry):
    path = CAL / "token-ledger.json"
    ledger = json.loads(path.read_text()) if path.exists() else {
        "note": "Every Jojocode gpt-6.3-astra call made for the burn4 calibration fixture set, streaming, reasoning_effort=max. Usage is the relay-reported usage object, verbatim.",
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


def extract_json(text):
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object in model reply")
    return json.loads(text[start:end + 1])


# ------------------------------------------------------------------ author

TIER_RULES = {
    "full": (
        "完整材料：company.intro 180-260字，写清做什么、卖给谁、怎么做（工艺/交付方式），"
        "具体但不夸张；audience 一句具体客户群；products 4个，每个 description 60-100字、"
        "specs 3条（label+value，value 可含虚构规格数字）；sellingPoints 4条，各不相同、"
        "落在具体做法上；factory.intro 80-120字，processes/equipment/qualityChecks 各3项"
        "（name+description各一句），certifications 必须为空数组；history.intro 60-100字，"
        "founded 一个年份，milestones 3条（period/title/description），team 2人"
        "（虚构姓名+role+description一句）；pages.homeHeroTitle 12-24字具体价值主张，"
        "homeHeroIntro 40-70字，aboutIntro 与 company.intro 不同表述的80-120字；"
        "contactEmail/phone/address 齐全（按下方虚构规则）。"
    ),
    "partial": (
        "部分材料（真实中小企业常见的半成品资料）：company.intro 60-100字，只说做什么和卖给谁；"
        "audience 一句或空字符串；products 3个，description 25-50字，specs 每个0-1条；"
        "sellingPoints 2条；factory 与 history 全部为空（intro空字符串、数组为空）；"
        "pages.homeHeroTitle 12-24字，homeHeroIntro 30-50字，aboutIntro 空字符串；"
        "contactEmail 与 phone 有，address 空字符串。"
    ),
    "sparse": (
        "稀疏材料（客户几乎没给资料）：company.intro 空字符串或一句空泛的话（不超过30字）；"
        "audience 空字符串；products 1-2个，只有 name，description 空字符串，specs 为空；"
        "sellingPoints 为空；factory 与 history 全部为空；pages 三个字段全部空字符串；"
        "contactEmail/phone/address 至多保留一个，其余空字符串。"
    ),
}

AUTHOR_SYSTEM = (
    "你为网站视觉评审校准集撰写虚构的中小企业客户材料。每家企业都是虚构样本，"
    "材料将通过真实建站流水线生成站点，供人工盲评校准。要求：\n"
    "1. 企业名虚构，company.name 必须以「（虚构校准样本）」结尾（英文站以 "
    "' (fictional calibration sample)' 结尾）；brand.logoText 为2-6字/字母短名。\n"
    "2. 联系方式明显虚构：邮箱用 @example.com，电话用 0512-0000-00xx 形式"
    "（xx任意两位数），地址写「虚构市虚构路N号」形式；英文站同理用 example.com 与虚构地址英文表述。\n"
    "3. 严禁：价格/报价、认证/证书/资质/ISO/CE/FDA等认证表述、客户案例与客户名、"
    "第一/领先/顶级/最强等最高级、真实品牌名、真实地名（城市名也不要，用虚构市）。\n"
    "4. 同一批次内各企业文案不得复用句子或句式模板；每家用本行业的具体词汇"
    "（工艺、材料、应用场景），避免「品质卓越、服务至上」式空话。\n"
    "5. 只输出一个 JSON 对象，不要 markdown 围栏，不要解释。"
)


def author_prompt(sites):
    lines = ["为以下企业逐家撰写材料，输出 JSON：{\"sites\": {\"<id>\": {materials}, ...}}。",
             "materials 结构（所有字段都必须出现，空缺用空字符串/空数组）：",
             '{"company":{"name":"","intro":"","contactEmail":"","phone":"","address":""},'
             '"brand":{"logoText":""},'
             '"products":[{"name":"","description":"","specs":[{"label":"","value":""}],"imageAlt":""}],'
             '"audience":"","sellingPoints":[""],'
             '"factory":{"intro":"","location":"","processes":[{"name":"","description":""}],'
             '"equipment":[{"name":"","description":""}],"qualityChecks":[{"name":"","description":""}],'
             '"certifications":[]},'
             '"history":{"intro":"","founded":"","milestones":[{"period":"","title":"","description":""}],'
             '"team":[{"name":"","role":"","description":""}]},'
             '"pages":{"homeHeroTitle":"","homeHeroIntro":"","aboutIntro":""}}',
             ""]
    for site in sites:
        lines.append(f"- {site['id']}：行业={site['industryZh']}；语言={site['language']}"
                     f"（{'全部英文' if site['language'] == 'en' else '全部中文'}）；"
                     f"完整度={site['tier']}。{TIER_RULES[site['tier']]}")
    return "\n".join(lines)


FORBIDDEN = re.compile(
    r"价格|报价|认证|证书|资质|检测报告|第一|领先|顶级|最强|最好|"
    r"\b(iso\s?\d+|ce certified|fda|rohs|certified|certification|price|pricing)\b", re.I)


def sanitize(site, materials):
    """Enforce tier emptiness + fictional markers locally; return problems."""
    problems = []
    m = materials if isinstance(materials, dict) else {}
    company = m.setdefault("company", {})
    suffix = " (fictional calibration sample)" if site["language"] == "en" else "（虚构校准样本）"
    name = str(company.get("name") or "").strip()
    if not name:
        problems.append("company.name empty")
        name = f"{site['id']} 企业"
    if not name.endswith(suffix.strip()):
        name = name + suffix
    company["name"] = name
    email = str(company.get("contactEmail") or "").strip()
    if email and not email.endswith("@example.com"):
        company["contactEmail"] = f"sales@{site['id']}.example.com"
    phone = str(company.get("phone") or "").strip()
    if phone and "0000" not in phone:
        company["phone"] = "0512-0000-0000"
    if site["tier"] in ("partial", "sparse"):
        m["factory"] = {"intro": "", "location": "", "processes": [],
                        "equipment": [], "qualityChecks": [], "certifications": []}
        m["history"] = {"intro": "", "founded": "", "milestones": [], "team": []}
    if site["tier"] == "sparse":
        m["sellingPoints"] = []
        m["audience"] = ""
        m["pages"] = {"homeHeroTitle": "", "homeHeroIntro": "", "aboutIntro": ""}
        for product in m.get("products", []):
            product["description"] = ""
            product["specs"] = []
    factory = m.get("factory") or {}
    factory["certifications"] = []
    m["factory"] = factory
    blob = json.dumps(m, ensure_ascii=False)
    hit = FORBIDDEN.search(blob)
    if hit:
        problems.append(f"forbidden term: {hit.group(0)}")
    if not m.get("products"):
        problems.append("no products")
    return m, problems


def cmd_author(args):
    spec = json.loads((CAL / "fixture-spec.json").read_text())
    sites = spec["sites"]
    if args.site:
        sites = [s for s in sites if s["id"] == args.site]
        batches = [sites]
    else:
        batches = [sites[i:i + 5] for i in range(0, len(sites), 5)]
        if args.batch:
            batches = [batches[args.batch - 1]]
    out_path = CAL / "fixtures.json"
    fixtures = json.loads(out_path.read_text()) if out_path.exists() else {
        "note": "Fictional customer materials for the 20 calibration fixture sites, authored by gpt-6.3-astra (see token-ledger.json) and sanitized locally (tier emptiness + fictional markers enforced in scripts/calibration-astra.py). Every company is fictional and labeled as such in its rendered name; contacts use example.com / 0000 numbers. No prices, certifications, customer cases or real brands.",
        "authoredBy": MODEL, "sites": {}}
    for batch in batches:
        ids = [s["id"] for s in batch]
        text = stream_chat(f"author:{','.join(ids)}",
                           [{"role": "system", "content": AUTHOR_SYSTEM},
                            {"role": "user", "content": author_prompt(batch)}],
                           max_tokens=24000)
        parsed = extract_json(text)
        for site in batch:
            raw = (parsed.get("sites") or {}).get(site["id"])
            if raw is None:
                print(f"  {site['id']}: MISSING in reply", flush=True)
                continue
            materials, problems = sanitize(site, raw)
            fixtures["sites"][site["id"]] = {
                "materials": materials, "authoredAt": now_iso(),
                "sanitizeProblems": problems}
            print(f"  {site['id']}: ok problems={problems}", flush=True)
        out_path.write_text(json.dumps(fixtures, ensure_ascii=False, indent=2) + "\n")
    print(f"fixtures.json now holds {len(fixtures['sites'])} sites")


# ---------------------------------------------------------------- prescore

def cmd_prescore(args):
    requests = json.loads((CAL / "prescore-requests.json").read_text())
    out_path = CAL / "astra-prescores.raw.json"
    raw = json.loads(out_path.read_text()) if out_path.exists() else {
        "note": "Raw gpt-6.3-astra pre-scores (model-vs-model only, NOT human labels). Finalized by scripts/calibration-fixtures.mjs --finalize-prescores into astra-prescores.json.",
        "model": MODEL, "sites": {}}
    todo = []
    for entry in requests["sites"]:
        site_id = entry["id"]
        if args.site and site_id != args.site:
            continue
        if site_id in raw["sites"] and not args.force:
            print(f"  {site_id}: already scored, skip")
            continue
        todo.append(entry)
    raw_lock = threading.Lock()

    def score_one(entry):
        site_id = entry["id"]
        content = [{"type": "text", "text": entry["prompt"]}]
        for index, shot in enumerate(entry["shots"]):
            png = (ROOT / shot["file"]).read_bytes()
            content.append({"type": "text", "text":
                            f"Screenshot {index + 1}: route={shot['route']} "
                            f"viewport={shot['viewport']} kind={shot['kind']}"})
            content.append({"type": "image_url", "image_url": {
                "url": "data:image/png;base64," + base64.b64encode(png).decode()}})
        text = stream_chat(f"prescore:{site_id}",
                           [{"role": "user", "content": content}], max_tokens=12000)
        with raw_lock:
            raw["sites"][site_id] = {"reply": text, "scoredAt": now_iso(),
                                     "screenshotHashes": [s["sha256"] for s in entry["shots"]]}
            out_path.write_text(json.dumps(raw, ensure_ascii=False, indent=2) + "\n")
        print(f"  {site_id}: scored ({len(text)} chars)", flush=True)

    # Bounded concurrency: each call is minutes of model reasoning;
    # sequential 20 sites is ~1h. Default 2 (relay limits unknown;
    # a 429 is a hard stop, not a retry signal).
    with ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
        list(pool.map(score_one, todo))


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    author = sub.add_parser("author")
    author.add_argument("--batch", type=int)
    author.add_argument("--site")
    prescore = sub.add_parser("prescore")
    prescore.add_argument("--site")
    prescore.add_argument("--force", action="store_true")
    prescore.add_argument("--jobs", type=int, default=2)
    args = parser.parse_args()
    if args.cmd == "author":
        cmd_author(args)
    else:
        cmd_prescore(args)


if __name__ == "__main__":
    main()
