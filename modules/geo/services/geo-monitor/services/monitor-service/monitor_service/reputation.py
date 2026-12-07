"""Aggregate only upstream-labelled sentiment records; never classify answer text."""
from __future__ import annotations

from collections import Counter, defaultdict
from math import isfinite


def sentiment_counts(records):
    values = Counter(row.get("sentiment") for row in records)
    positive, neutral, negative = (values[key] for key in ("positive", "neutral", "negative"))
    return {"positive": positive, "neutral": neutral, "negative": negative, "total": positive + neutral + negative}


def health(counts):
    return (counts["positive"] * 100 + counts["neutral"] * 50) / counts["total"] if counts["total"] else None


def topic_sentiment(overview, records, topic_id, normalize_platform):
    counts = sentiment_counts(records)
    score = health(counts)
    topics = [row for row in overview.get("by_topic", []) if row.get("topic_id") == topic_id]
    heatmap = overview.get("heatmap") or {}
    topic_meta = next((row for row in heatmap.get("topics", []) if row.get("topic_id") == topic_id), {})
    topic_row = dict(topics[0] if topics else topic_meta)
    topic_row.update(counts, topic_id=topic_id, has_brand_mention=bool(counts["total"]))
    cells = [row for row in heatmap.get("cells", []) if row.get("topic_id") == topic_id]
    grouped = defaultdict(list)
    by_date = defaultdict(list)
    for row in records:
        grouped[normalize_platform(row.get("platform", ""))].append(row)
        by_date[row["snapshot_date"][:10]].append(row)
    by_platform = []
    for platform, items in grouped.items():
        stat = {"platform": platform, **sentiment_counts(items)}
        samples = [row for row in cells if normalize_platform(row.get("platform", "")) == platform and row.get("total", 0) > 0 and isinstance(row.get("avg_score"), (float, int)) and isfinite(row["avg_score"])]
        if samples:
            stat["avg_score"] = sum(row["avg_score"] * row["total"] for row in samples) / sum(row["total"] for row in samples)
        by_platform.append(stat)
    cloud = []
    for keyword in overview.get("keyword_cloud", []):
        word = keyword.get("word", "").strip()
        if not word:
            continue
        weights = Counter()
        for row in records:
            weights[row["sentiment"]] += row.get("context_snippet", "").casefold().count(word.casefold())
        weight = sum(weights.values())
        if weight:
            # Sentiment is inherited from the API's annotations, not the words' meaning.
            preferred = keyword.get("sentiment", "neutral")
            sentiment = max(("positive", "neutral", "negative"), key=lambda value: (weights[value], value == preferred))
            cloud.append({"word": word, "weight": weight, "sentiment": sentiment})
    recent = sorted(records, key=lambda row: row["snapshot_date"], reverse=True)
    return {
        **overview,
        "filter": {**(overview.get("filter") or {}), "topic_id": topic_id},
        "total": counts,
        **{key + "_ratio": counts[key] / counts["total"] * 100 if counts["total"] else 0 for key in ("positive", "neutral", "negative")},
        "health_score": score,
        "health_label": "暂无数据" if score is None else "口碑健康" if score >= 80 else "口碑良好" if score >= 60 else "口碑一般" if score >= 40 else "需要关注",
        "prev_compare": None,
        "trend": [{"date": date, **(stat := sentiment_counts(items)), "health_score": health(stat)} for date, items in sorted(by_date.items())],
        "by_platform": by_platform,
        "by_topic": [topic_row],
        "heatmap": {"topics": [{**topic_meta, **topic_row}], "platforms": [row["platform"] for row in by_platform], "cells": cells},
        "recent_mentions": recent[:30],
        "negative_top": [row for row in recent if row["sentiment"] == "negative"][:8],
        "keyword_cloud": sorted(cloud, key=lambda row: row["weight"], reverse=True),
    }
