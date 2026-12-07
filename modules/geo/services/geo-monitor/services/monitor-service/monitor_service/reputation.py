"""Aggregate only upstream-labelled sentiment records; never classify answer text.

Unified missing-data semantics (PRD-SITEATLAS G-19) — the single canonical
statement every sentiment path (mirror bundle, direct/topic aggregation,
reports) must follow:

- Counts are always concrete integers: 0 means the labelled record set was
  actually read and contained no records of that kind (a verified zero).
- Derived metrics are None when their sample is empty: ``*_ratio``,
  ``health_score`` and ``prev_compare`` are None when there are no records
  to derive them from. None means "no data / not collected / cannot be
  computed" — never a verified zero. A verified zero ratio (records exist,
  none of that kind) is the number 0.0.
- ``health_label`` is '暂无数据' exactly when ``health_score`` is None.
- ``prev_compare`` is present only when BOTH the current and the previous
  period have records; otherwise it is None (comparison unavailable).
- Missing data is never counted as negative, and "not collected" is never
  presented as "not mentioned": no path may infer a zero, a mention state
  or a comparison from an empty collection. Dataset-level availability is
  reported separately by the mirror egress (DataMirror.dataset_state).
"""
from __future__ import annotations

from collections import Counter, defaultdict
from math import isfinite


def sentiment_counts(records):
    values = Counter(row.get("sentiment") for row in records)
    positive, neutral, negative = (values[key] for key in ("positive", "neutral", "negative"))
    return {"positive": positive, "neutral": neutral, "negative": negative, "total": positive + neutral + negative}


def health(counts):
    return (counts["positive"] * 100 + counts["neutral"] * 50) / counts["total"] if counts["total"] else None


def ratio_pct(part, total):
    """Percentage share, or None when the sample is empty (G-19: an empty
    sample is missing data, not a verified zero share)."""
    return part / total * 100 if total else None


def build_prev_compare(current, previous, period_from, period_to):
    """Previous-period comparison shared by every sentiment path (G-19).

    Returns the comparison object only when both periods have records;
    otherwise None — the same None the paths emit when no previous-period
    data was supplied at all, so "cannot compare" has exactly one shape.
    """
    if not current["total"] or not previous["total"]:
        return None
    score, before = health(current), health(previous)
    return {"prev_total": previous["total"], "prev_health_score": before,
            "health_score_delta": score - before, "total_delta": current["total"] - previous["total"],
            "positive_ratio_delta": (current["positive"] / current["total"] - previous["positive"] / previous["total"]) * 100,
            "negative_ratio_delta": (current["negative"] / current["total"] - previous["negative"] / previous["total"]) * 100,
            "period_from": period_from, "period_to": period_to}


def topic_sentiment(overview, records, topic_id, normalize_platform, previous_records=None, previous_window=None):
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
    # G-19 unified semantics (see module docstring): ratios are None on an
    # empty sample — never the number 0 — and prev_compare is computed by
    # the same shared builder the mirror path uses whenever previous-period
    # records were supplied; it stays None when they were not or when
    # either period is empty.
    prev_compare = None
    if previous_records is not None and previous_window is not None:
        prev_compare = build_prev_compare(counts, sentiment_counts(previous_records), previous_window[0], previous_window[1])
    return {
        **overview,
        "filter": {**(overview.get("filter") or {}), "topic_id": topic_id},
        "total": counts,
        **{key + "_ratio": ratio_pct(counts[key], counts["total"]) for key in ("positive", "neutral", "negative")},
        "health_score": score,
        "health_label": "暂无数据" if score is None else "口碑健康" if score >= 80 else "口碑良好" if score >= 60 else "口碑一般" if score >= 40 else "需要关注",
        "prev_compare": prev_compare,
        "trend": [{"date": date, **(stat := sentiment_counts(items)), "health_score": health(stat)} for date, items in sorted(by_date.items())],
        "by_platform": by_platform,
        "by_topic": [topic_row],
        "heatmap": {"topics": [{**topic_meta, **topic_row}], "platforms": [row["platform"] for row in by_platform], "cells": cells},
        "recent_mentions": recent[:30],
        "negative_top": [row for row in recent if row["sentiment"] == "negative"][:8],
        "keyword_cloud": sorted(cloud, key=lambda row: row["weight"], reverse=True),
    }
