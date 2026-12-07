from __future__ import annotations

from pathlib import Path

import pytest

from codeatlas.chunker import chunk_file
from codeatlas.embeddings import EmbeddingClient
from codeatlas.ranking import (
    SCORE_LABEL,
    fuse_and_rerank,
    rerank_across_source_types,
    tokenize,
)
from codeatlas.settings import Settings


@pytest.mark.parametrize(
    ("filename", "source", "symbol"),
    [
        ("Demo.java", "class Demo { int answer() { return 42; } }", "answer"),
        ("demo.py", "class Demo:\n    def answer(self):\n        return 42\n", "answer"),
        ("demo.js", "function answer() { return 42; }", "answer"),
        ("demo.ts", "export function answer(): number { return 42; }", "answer"),
    ],
)
def test_tree_sitter_chunks_supported_languages(
    tmp_path: Path, filename: str, source: str, symbol: str
) -> None:
    path = tmp_path / filename
    path.write_text(source, encoding="utf-8")
    chunks = chunk_file(path, tmp_path, "repo", "generation", "abc123")
    assert chunks
    assert any(symbol in chunk.symbol for chunk in chunks)
    assert all(chunk.path == filename for chunk in chunks)


def test_chunking_redacts_secrets(tmp_path: Path) -> None:
    path = tmp_path / "config.py"
    path.write_text(
        "def settings():\n    password = hunter2\n    return password\n",
        encoding="utf-8",
    )
    content = "\n".join(
        chunk.content
        for chunk in chunk_file(path, tmp_path, "repo", "generation", "abc")
    )
    assert "hunter2" not in content
    assert "[REDACTED]" in content


def test_tree_sitter_objects_remain_alive_for_large_files(tmp_path: Path) -> None:
    path = tmp_path / "serializer.py"
    path.write_text(
        "\n\n".join(
            f"def serialize_{index}(value):\n    return str(value)"
            for index in range(120)
        ),
        encoding="utf-8",
    )
    chunks = chunk_file(path, tmp_path, "repo", "generation", "abc")
    assert any(chunk.symbol == "serialize_119" for chunk in chunks)


def test_hash_embedding_is_deterministic_and_normalized(settings: Settings) -> None:
    embedder = EmbeddingClient(settings)
    first, second = embedder.embed(["Spring request mapping", "Spring request mapping"])
    assert first == second
    assert len(first) == settings.embedding_dimension
    assert sum(value * value for value in first) == pytest.approx(1.0)


def candidate(identifier: str, start: int, source: str) -> dict:
    return {
        "id": identifier,
        "document": f"function searchCode at line {start}",
        "metadata": {
            "repo": "repo",
            "path": "src/search.ts",
            "symbol": "searchCode",
            "language": "typescript",
            "start_line": start,
            "end_line": start + 10,
        },
        f"{source}_score": 0.9,
    }


def test_rrf_marks_hybrid_hits_and_suppresses_overlap() -> None:
    vector = [candidate("same", 10, "vector"), candidate("overlap", 12, "vector")]
    lexical = [candidate("same", 10, "lexical")]
    results = fuse_and_rerank("searchCode", vector, lexical, 10)
    assert results[0]["retrieval"] == "hybrid"
    assert len(results) == 1
    assert "searchcode" in tokenize("searchCode")


def test_minified_single_line_file_is_hard_split_under_the_cap(tmp_path: Path) -> None:
    # R-4 regression shape (1): a minified one-line file used to become a
    # single chunk of arbitrary length. The line must be hard-split so
    # every finished chunk (metadata header + body) stays within the cap,
    # and the slices must partition the line without silent loss.
    path = tmp_path / "bundle.md"
    line = "a" * 20_100
    path.write_text(line, encoding="utf-8")
    chunks = chunk_file(path, tmp_path, "repo", "generation", "abc")
    assert len(chunks) >= 5
    assert all(len(chunk.content) <= 3200 for chunk in chunks)
    assert all(chunk.start_line == 1 and chunk.end_line == 1 for chunk in chunks)
    bodies = [chunk.content.split("\n\n", 1)[1] for chunk in chunks]
    joined = "".join(bodies)
    assert line.startswith(joined)
    # Only a trailing piece shorter than the 20-char minimum chunk size
    # may be dropped (the chunker's pre-existing short-body rule).
    assert len(line) - len(joined) < 20


def test_minified_javascript_line_never_exceeds_the_cap(tmp_path: Path) -> None:
    # R-4 regression shape (1) through the tree-sitter path: one long
    # line of repeated function declarations (a minified bundle's shape).
    path = tmp_path / "bundle.js"
    path.write_text("function f(){return 1;}" * 1000, encoding="utf-8")
    chunks = chunk_file(path, tmp_path, "repo", "generation", "abc")
    assert chunks
    assert all(len(chunk.content) <= 3200 for chunk in chunks)


def test_windows_at_the_cap_count_the_metadata_header(tmp_path: Path) -> None:
    # R-4 regression shape (2): lines sized so windows land exactly at
    # the old body-only cap. The ~100-char metadata header used to be
    # appended after splitting, pushing finished chunks past 3200.
    path = tmp_path / "notes.md"
    lines = [f"line-{index:04d}-" + "x" * 89 for index in range(200)]
    assert all(len(line) == 99 for line in lines)
    path.write_text("\n".join(lines), encoding="utf-8")
    chunks = chunk_file(path, tmp_path, "repo", "generation", "abc")
    assert chunks
    assert all(len(chunk.content) <= 3200 for chunk in chunks)
    # The budget must still be used: windows are packed close to the cap,
    # not shrunk away by an over-conservative header reserve.
    assert max(len(chunk.content) for chunk in chunks) > 3050


def test_presented_scores_are_labeled_ranking_signals() -> None:
    # R-12: wherever a score is presented it carries the ranking-signal
    # label, and cross-type presentation keeps the per-path raw score and
    # rank next to the normalized score instead of comparing raw scales.
    results = fuse_and_rerank(
        "searchCode",
        [candidate("same", 10, "vector")],
        [candidate("same", 10, "lexical")],
        10,
    )
    assert results[0]["score_label"] == SCORE_LABEL
    normalized = rerank_across_source_types(
        [{**results[0], "source_type": "code"}], limit=4
    )
    assert normalized[0]["score_label"] == SCORE_LABEL
    assert normalized[0]["source_rank"] == 1
    assert normalized[0]["source_score"] == results[0]["score"]


def test_cross_source_rrf_does_not_compare_incompatible_raw_scores() -> None:
    results = rerank_across_source_types(
        [
            {"id": "code-1", "source_type": "code", "score": 0.001},
            {"id": "code-2", "source_type": "code", "score": 0.0009},
            {"id": "doc-1", "source_type": "document", "score": 0.99},
            {"id": "wiki-1", "source_type": "wiki", "score": 0.4},
        ],
        limit=4,
    )

    by_id = {item["id"]: item for item in results}
    assert by_id["code-1"]["source_rank"] == 1
    assert by_id["doc-1"]["source_rank"] == 1
    assert by_id["wiki-1"]["source_rank"] == 1
    assert by_id["code-1"]["score"] == by_id["doc-1"]["score"]
    assert by_id["code-2"]["score"] < by_id["code-1"]["score"]
    assert by_id["doc-1"]["source_score"] == 0.99
    assert [item["id"] for item in results[:3]] == ["code-1", "doc-1", "wiki-1"]
