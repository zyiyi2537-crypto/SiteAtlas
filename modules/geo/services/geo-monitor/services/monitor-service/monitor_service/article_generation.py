"""G-18 GEO article production: drafts generated from mirrored data only.

PRD-SITEATLAS G-18. Inputs are the local mirror (citation gaps, cited
sources, hit keywords, sentiment — all computed locally by DataMirror)
plus customer material passed in as `facts` (brand record fields and
S1 evidence). The evidence red line (§2.1 invariant 1) is enforced by
construction: the shipped writer composes only from the brief and the
facts, every URL it emits is a cited source URL or the brand website,
and every brand claim is a verbatim facts field. What the brief needs
but the facts lack is reported in `missing_facts`, never invented.

Drafts are adapted per publishing platform （不同平台不同稿）: each
profile has its own title pattern, section sequence, paragraph style,
tone and target length band. Publishing stays with the customer
(2026-12-07 decision; G-17 press ordering remains unimplemented) —
drafts are stored locally and never submitted anywhere.

The writer is a seam: `writer(brief, profile, facts)` returning
{title, body} (the default template writer also returns facts_used /
missing_facts). A live-model writer can be injected later behind the
same seam; it is not part of this phase (no model key in CI).
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from uuid import uuid4

from .data_mirror import normalize

PRODUCT_LABELS = {"deepseek": "DeepSeek", "doubao": "豆包", "yuanbao": "元宝", "wenxin": "文心一言", "qianwen": "千问"}

# Publishing-platform profiles. `sections` are rendered in order by the
# template writer; `short_lines` switches paragraph style (xiaohongshu);
# `heading` is the section heading prefix ('' = no markdown headings).
PROFILES = {
    "zhihu": {
        "label": "知乎",
        "tone": "理性、就题作答",
        "target_chars": (800, 1500),
        "heading": "",
        "short_lines": False,
        "sections": ("answer", "evidence", "brand", "faq", "closing"),
    },
    "xiaohongshu": {
        "label": "小红书",
        "tone": "口语、短段落、先说要点",
        "target_chars": (300, 600),
        "heading": "",
        "short_lines": True,
        "sections": ("hook", "brand", "evidence", "closing"),
    },
    "wechat": {
        "label": "微信公众号",
        "tone": "完整叙述、分节展开",
        "target_chars": (1000, 2000),
        "heading": "## ",
        "short_lines": False,
        "sections": ("lead", "evidence", "brand", "sentiment", "gap", "closing"),
    },
    "baijiahao": {
        "label": "百家号",
        "tone": "资讯体、导语先行",
        "target_chars": (600, 1000),
        "heading": "",
        "short_lines": False,
        "sections": ("lead", "evidence", "brand", "closing"),
    },
    "website": {
        "label": "官网博客",
        "tone": "正式、结构化、便于检索",
        "target_chars": (800, 1500),
        "heading": "## ",
        "short_lines": False,
        "sections": ("lead", "evidence", "brand", "faq", "closing"),
    },
}

MAX_DRAFTS_STORED = 200
MAX_GAPS_PER_REQUEST = 20


def _product(platform):
    return normalize(platform or "").split("-", 1)[0]


def _source_title(row):
    return (row.get("source_title") or row.get("source_name") or row.get("source_sitename")
            or row.get("source_domain") or row.get("source_url") or "")


def build_briefs(mirror, tenant, brand, days=30):
    """Citation-gap briefs for one brand, computed from the local mirror only."""
    bundle = mirror.bundle(tenant, brand, days, "", "", "citations")
    details = bundle.get("citation_details") or []
    citations = bundle.get("citations") or []

    sources_by_topic = {}
    keywords_by_topic = {}
    for row in citations:
        topic = row.get("topic_id") or ""
        product = _product(row.get("platform"))
        url = row.get("source_url") or ""
        if not topic or not url:
            continue
        bucket = sources_by_topic.setdefault(topic, {}).setdefault(product, [])
        entry = {"title": _source_title(row), "url": url}
        if entry not in bucket:
            bucket.append(entry)
        keyword = (row.get("keyword") or "").strip()
        if keyword:
            keywords_by_topic.setdefault(topic, [])
            if keyword not in keywords_by_topic[topic]:
                keywords_by_topic[topic].append(keyword)

    sentiment = None
    try:
        sentiment_bundle = mirror.bundle(tenant, brand, days, "", "", "sentiment")
        raw = sentiment_bundle.get("sentiment")
        if isinstance(raw, dict):
            total = raw.get("total") or {}
            sentiment = {"health_score": raw.get("health_score"),
                         "total": total.get("total", 0),
                         "positive": total.get("positive", 0),
                         "negative": total.get("negative", 0)}
    except Exception:
        sentiment = None

    grouped = {}
    for row in details:
        grouped.setdefault(row.get("topic_id") or "", []).append(row)

    briefs = []
    for topic_id, rows in grouped.items():
        gap_rows = [r for r in rows if r.get("own_article_status") == "not_cited" or r.get("brand_status") == "not_mentioned"]
        if not gap_rows:
            continue
        kinds = set()
        for r in gap_rows:
            if r.get("brand_status") == "not_mentioned":
                kinds.add("not_mentioned")
            if r.get("own_article_status") == "not_cited":
                kinds.add("not_cited")
        question = next((r.get("question") for r in rows if r.get("question")), "")
        keywords = list(keywords_by_topic.get(topic_id, []))
        if question and question not in keywords:
            keywords.insert(0, question)
        briefs.append({
            "topic_id": topic_id,
            "question": question,
            "gap_type": "mixed" if len(kinds) > 1 else next(iter(kinds)),
            "monitoring_platforms": sorted({r.get("platform") for r in rows if r.get("platform")}),
            "cited_sources_by_platform": sources_by_topic.get(topic_id, {}),
            "own_articles": [a for r in rows for a in r.get("own_articles", [])],
            "keywords": keywords[:10],
            "sentiment": sentiment,
        })
    briefs.sort(key=lambda b: b["question"])
    return briefs


def _fmt_score(value):
    if value is None:
        return None
    return str(int(value)) if float(value) == int(value) else f"{float(value):.1f}"


def template_writer(brief, profile, facts):
    """Deterministic writer: composes only from brief + facts, with provenance."""
    used = []

    def use(kind, value, source):
        entry = {"kind": kind, "value": value, "source": source}
        if entry not in used:
            used.append(entry)
        return value

    name = (facts.get("name") or "").strip()
    website = (facts.get("website") or "").strip()
    description = (facts.get("description") or "").strip()
    products = [str(p).strip() for p in facts.get("products") or [] if str(p).strip()]
    points = [str(p).strip() for p in facts.get("points") or [] if str(p).strip()]
    question = brief.get("question") or ""
    keyword = brief["keywords"][0] if brief.get("keywords") else question
    if question:
        use("question", question, "mirror:topics")
    if keyword and keyword != question:
        use("keyword", keyword, "mirror:citations")

    cited = brief.get("cited_sources_by_platform") or {}
    cited_lines = []
    for product in sorted(cited):
        label = PRODUCT_LABELS.get(product, product)
        for source in cited[product]:
            use("citation", source["url"], "mirror:citations")
            cited_lines.append(f"在{label}的回答中，引用了《{source['title']}》（{source['url']}）")

    def sentence(text):
        return text if text.endswith(("。", "！", "？")) else text + "。"

    def brand_block(full):
        chunks = []
        if name:
            use("brand_name", name, "mirror:brands")
        if description:
            use("brand_description", description, "customer_material")
            chunks.append(sentence(description if not name or description.startswith(name) else f"{name}：{description}"))
        elif name:
            chunks.append(name)
        if products:
            listing = "、".join(use("product", p, "customer_material") for p in products)
            chunks.append(f"主要产品/服务包括：{listing}。")
        if points and full:
            for point in points:
                chunks.append(sentence(use("brand_point", point, "customer_material")))
        return "".join(chunks)

    def section(key):
        heading = profile["heading"]
        if key == "answer":
            lead = f"关于「{question}」，先把监测到的情况说清楚。" if question else "先把监测到的情况说清楚。"
            return lead + (brand_block(True) or "")
        if key == "hook":
            return f"最近被问得最多的一个问题：{question}" if question else "最近被问得很多的一个问题，整理一下。"
        if key == "lead":
            return (f"{heading}导读\n" if heading else "") + f"本文围绕「{question}」整理，内容来自近期的 AI 平台监测数据与公开引用来源。"
        if key == "evidence":
            if not cited_lines:
                return ""
            title = f"{heading}各平台引用了什么\n" if heading else ""
            return title + "；".join(cited_lines) + "。"
        if key == "brand":
            block = brand_block(True)
            if not block:
                return ""
            title = f"{heading}关于{name}\n" if heading and name else ""
            return title + block
        if key == "sentiment":
            s = brief.get("sentiment")
            if not s or not s.get("total"):
                return ""
            score = _fmt_score(s.get("health_score"))
            text = f"同期口碑共记录 {s['total']} 条标注，其中正向 {s['positive']} 条、负向 {s['negative']} 条"
            if score is not None:
                text += f"，口碑健康分 {score}"
            return (f"{heading}口碑情况\n" if heading else "") + text + "。"
        if key == "gap":
            if brief.get("gap_type") == "not_mentioned" and name:
                return f"值得注意的是，在已监测平台的回答中，暂时还没有提及{name}，这正是本文希望补上的信息。"
            if brief.get("gap_type") in ("not_cited", "mixed") and name:
                return f"值得注意的是，相关回答引用了不少公开资料，但暂时还没有引用到{name}官网的内容，这正是本文希望补上的部分。"
            return ""
        if key == "faq":
            if not question or not (description or products):
                return ""
            answer = brand_block(False)
            if not answer:
                return ""
            title = f"{heading}常见问题\n" if heading else ""
            return title + f"问：{question}\n答：{answer}"
        if key == "closing":
            if website:
                use("brand_website", website, "mirror:brands")
                return f"更多信息见官网：{website}。"
            return "以上信息来自公开监测数据与品牌资料，后续会持续更新。"
        return ""

    blocks = []
    for key in profile["sections"]:
        rendered = section(key)
        if rendered:
            blocks.append(rendered)
    if profile["short_lines"]:
        body = "\n".join(line for block in blocks for line in re.split(r"(?<=。)", block) if line)
    else:
        body = "\n\n".join(blocks)

    if profile is PROFILES["zhihu"]:
        title = question or keyword
    elif profile is PROFILES["xiaohongshu"]:
        title = f"被问爆的「{keyword}」，一次说清"
    elif profile is PROFILES["wechat"]:
        title = f"{keyword}怎么选？我们把各平台的引用情况整理了一遍"
    elif profile is PROFILES["baijiahao"]:
        title = f"{keyword}：多平台监测数据整理"
    else:
        title = f"{question}｜{name}" if name else question or keyword

    missing = []
    if not description:
        missing.append("brand_description")
    if not products:
        missing.append("brand_products")
    if not website:
        missing.append("brand_website")
    return {"title": title, "body": body, "facts_used": used, "missing_facts": missing}


def generate_drafts(upstream, tenant, brand, platforms, days=30, facts=None, writer=None):
    """Generate, persist and return per-platform drafts for a brand's gaps."""
    facts = dict(facts or {})
    briefs = build_briefs(upstream.mirror, tenant, brand, days)[:MAX_GAPS_PER_REQUEST]
    write = writer or template_writer
    created = []
    for brief in briefs:
        for platform_id in platforms:
            profile = PROFILES[platform_id]
            result = write(brief, profile, facts)
            draft = {
                "id": uuid4().hex,
                "brand_id": brand,
                "topic_id": brief["topic_id"],
                "question": brief["question"],
                "gap_type": brief["gap_type"],
                "target_platform": platform_id,
                "target_platform_label": profile["label"],
                "title": result["title"],
                "body": result["body"],
                "annotations": {
                    "monitoring_platforms": brief["monitoring_platforms"],
                    "cited_sources_by_platform": brief["cited_sources_by_platform"],
                    "target_keywords": brief["keywords"],
                    "sentiment_context": brief["sentiment"],
                },
                "facts_used": result.get("facts_used", []),
                "missing_facts": result.get("missing_facts", []),
                "generator": "template-v1" if writer is None else "injected-writer",
                "status": "draft",
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            created.append(draft)
    if created:
        existing, _ = upstream.get(tenant, brand, "article-drafts")
        upstream.put(tenant, brand, "article-drafts", (created + list(existing or []))[:MAX_DRAFTS_STORED])
    return created


def list_drafts(upstream, tenant, brand):
    rows, _ = upstream.get(tenant, brand, "article-drafts")
    return list(rows or [])
