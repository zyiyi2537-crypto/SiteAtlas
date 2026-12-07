#!/usr/bin/env python3
"""Local OpenAI-compatible embedding microservice for the SiteAtlas pilot.

Serves BAAI/bge-m3 (open-source, Apache-2.0 code / MIT model license, free)
behind the OpenAI embeddings API shape so the retrieval module's existing
"openai" provider mode can use it unchanged:

    POST /v1/embeddings  {"input": str | [str, ...], "model": "..."}
    -> {"object": "list", "data": [{"object": "embedding", "index": i,
        "embedding": [...1024 floats...]}], "model": ..., "usage": {...}}

GET /health -> {"status": "ok", "model": ..., "dimension": 1024}
"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL_NAME = os.environ.get("EMBEDDING_MODEL_NAME", "BAAI/bge-m3")
PORT = int(os.environ.get("EMBEDDING_PORT", "8321"))

print(f"[embedding-server] loading {MODEL_NAME} ...", flush=True)
import torch
from sentence_transformers import SentenceTransformer

torch.set_num_threads(max(1, int(os.environ.get("EMBEDDING_THREADS", "2"))))
model = SentenceTransformer(MODEL_NAME)
# Cap the sequence length: bge-m3 supports 8192 tokens, but on CPU the
# attention cost of rare very long chunks dominates indexing time. 768
# tokens covers the overwhelming majority of code chunks; longer inputs
# are truncated by the tokenizer (recorded in the pilot run log).
model.max_seq_length = int(os.environ.get("EMBEDDING_MAX_SEQ_LENGTH", "768"))
DIMENSION = model.get_sentence_embedding_dimension()
print(f"[embedding-server] ready: dim={DIMENSION} max_seq_length={model.max_seq_length}", flush=True)


def embed(texts):
    vectors = model.encode(
        texts,
        batch_size=32,
        normalize_embeddings=True,
        show_progress_bar=False,
    )
    return [v.tolist() for v in vectors]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # keep logs terse
        sys.stderr.write("[embedding-server] %s\n" % (fmt % args))

    def _send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "model": MODEL_NAME, "dimension": DIMENSION})
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.path not in ("/v1/embeddings", "/embeddings"):
            self._send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("content-length") or 0)
            payload = json.loads(self.rfile.read(length) or b"{}")
            raw_input = payload.get("input")
            if isinstance(raw_input, str):
                texts = [raw_input]
            elif isinstance(raw_input, list) and all(isinstance(t, str) for t in raw_input):
                texts = raw_input
            else:
                self._send_json(400, {"error": {"message": "input must be a string or list of strings"}})
                return
            vectors = embed(texts)
            self._send_json(200, {
                "object": "list",
                "data": [
                    {"object": "embedding", "index": i, "embedding": vector}
                    for i, vector in enumerate(vectors)
                ],
                "model": payload.get("model") or MODEL_NAME,
                "usage": {"prompt_tokens": 0, "total_tokens": 0},
            })
        except Exception as exc:  # noqa: BLE001 - surface as API error
            self._send_json(500, {"error": {"message": f"{type(exc).__name__}: {exc}"}})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[embedding-server] listening on 127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
