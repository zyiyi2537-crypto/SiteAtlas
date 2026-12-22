#!/usr/bin/env python3
"""Lanfeng sandbox MVP acceptance: two-account isolation, AI limit/interval,
reset, forbidden formal actions. Mock model over real HTTP path.
Run: python3 test/lanfeng-sandbox-acceptance.py  (ports 3399/3401 free)
"""
import json, os, shutil, subprocess, sys, threading, time, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, HTTPServer

class Mock(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        prompt = body["messages"][-1]["content"]
        if "INVALID_PRICE" in prompt:
            content = json.dumps({"title": "全网最低价格", "body": "价格优惠，欢迎咨询。"}, ensure_ascii=False)
        else:
            content = json.dumps({"title": "改写后的标题：稳步走向全球市场",
                "body": "这是 AI 改写后的虚构示例正文，语气更简洁，仍为练习内容，不代表真实业务。"}, ensure_ascii=False)
        out = json.dumps({"choices": [{"message": {"content": content}}]}).encode()
        self.send_response(200); self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(out))); self.end_headers(); self.wfile.write(out)

threading.Thread(target=HTTPServer(("127.0.0.1", 3401), Mock).serve_forever, daemon=True).start()
DATA = "/tmp/sandbox-data-accept"; shutil.rmtree(DATA, ignore_errors=True); os.makedirs(DATA)
env = {**os.environ, "PORT": "3399", "HOST": "127.0.0.1", "CONSOLE_DATA_DIR": DATA,
       "SITE_DOMAIN": "", "PUBLIC_BASE_URL": "http://127.0.0.1:3399",
       "MODEL_API_URL": "http://127.0.0.1:3401/v1", "MODEL_API_KEY": "test-key", "MODEL_NAME": "mock",
       "SANDBOX_AI_INTERVAL_MS": "1200"}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
proc = subprocess.Popen(["node", "console/server.mjs"], cwd=ROOT, env=env,
                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
BASE = "http://127.0.0.1:3399"; results = []
def check(name, cond, detail=""):
    results.append(bool(cond)); print(("PASS" if cond else "FAIL"), name, detail)
class Client:
    def __init__(self): self.cookie = ""; self.csrf = ""
    def call(self, method, path, body=None):
        req = urllib.request.Request(BASE + path, method=method,
            data=json.dumps(body).encode() if body is not None else None)
        req.add_header("content-type", "application/json")
        if self.cookie: req.add_header("cookie", self.cookie)
        if self.csrf: req.add_header("x-csrf-token", self.csrf)
        try:
            with urllib.request.urlopen(req) as r: status, headers, raw = r.status, {k.lower(): v for k, v in r.headers.items()}, r.read().decode()
        except urllib.error.HTTPError as e: status, headers, raw = e.code, {k.lower(): v for k, v in e.headers.items()}, e.read().decode()
        if "set-cookie" in headers: self.cookie = headers["set-cookie"].split(";")[0]
        try: data = json.loads(raw)
        except Exception: data = raw
        if isinstance(data, dict) and data.get("csrfToken"): self.csrf = data["csrfToken"]
        return status, headers, data

try:
    for _ in range(50):
        try:
            s, _, _ = Client().call("GET", "/healthz")
            if s == 200: break
        except Exception: time.sleep(0.2)
    check("healthz", s == 200)
    A, B = Client(), Client()
    s, _, _ = A.call("POST", "/api/auth/register", {"email": "a@test.local", "password": "password-a1",
        "companyName": "甲公司", "accountType": "enterprise", "siteType": "foreign-trade", "identityDeclaration": True})
    check("register A", s == 201)
    s, _, _ = B.call("POST", "/api/auth/register", {"email": "b@test.local", "password": "password-b1",
        "companyName": "乙公司", "accountType": "personal", "siteType": "personal-brand", "identityDeclaration": True})
    check("register B", s == 201)
    s, _, d = A.call("GET", "/api/sandbox")
    check("A sandbox lazy (not exists)", s == 200 and d["exists"] is False)
    s, _, d = A.call("POST", "/api/sandbox/enter", {})
    sbA, pidA = d["sandbox"], d["sandbox"]["projectId"]
    check("A enter creates", s == 201 and d["created"] is True)
    check("template+notice+assetRefs", sbA["templateVersion"] == "lanfeng_demo_v1" and "虚构" in sbA["notice"]
          and len(sbA["sections"]) == 5 and all(x["assetRef"].startswith("shared/lanfeng/") for x in sbA["sections"]))
    s, _, d = A.call("POST", "/api/sandbox/enter", {})
    check("A re-enter no duplicate", s == 200 and d["created"] is False and d["sandbox"]["projectId"] == pidA)
    s, _, d = B.call("GET", "/api/sandbox")
    check("B sandbox not exists (isolation)", d["exists"] is False)
    s, _, d = B.call("POST", "/api/sandbox/enter", {})
    check("B own sandbox", d["sandbox"]["projectId"] != pidA)
    s, _, d = A.call("PATCH", "/api/sandbox/sections/hero", {"title": "甲的专属标题 XYZ"})
    check("A edit title + task", s == 200 and d["sandbox"]["tasks"]["editedTitle"])
    s, _, d = B.call("GET", "/api/sandbox")
    check("B cannot see A edit", "XYZ" not in json.dumps(d, ensure_ascii=False))
    s, _, _ = B.call("GET", f"/api/projects/{pidA}")
    check("B cannot read A demo project", s == 404)
    s, _, _ = A.call("PATCH", "/api/sandbox/sections/hero", {"title": "<script>x</script>"})
    check("HTML copy rejected", s == 400)
    s, _, d = A.call("POST", "/api/sandbox/style", {"stylePreset": "industrial"})
    check("A style + task", s == 200 and d["sandbox"]["tasks"]["changedStyle"])
    s, _, _ = A.call("POST", "/api/sandbox/style", {"stylePreset": "nope"})
    check("bad style rejected", s == 400)
    s, _, d = A.call("POST", "/api/sandbox/ai-rewrite", {"sectionId": "about", "instruction": "语气更简洁"})
    check("AI rewrite ok used=1", s == 200 and d["sandbox"]["ai"]["used"] == 1 and d["sandbox"]["tasks"]["aiRewritten"])
    s, _, _ = A.call("POST", "/api/sandbox/ai-rewrite", {"sectionId": "about", "instruction": "再改"})
    check("AI interval 429", s == 429)
    time.sleep(1.4)
    s, _, _ = A.call("POST", "/api/sandbox/ai-rewrite", {"sectionId": "about", "instruction": "INVALID_PRICE"})
    check("AI price output 502", s == 502)
    time.sleep(1.4)
    s, _, d = A.call("GET", "/api/sandbox")
    check("invalid AI not consumed", d["sandbox"]["ai"]["used"] == 1)
    s, _, d = A.call("POST", "/api/sandbox/undo", {})
    about = [x for x in d["sandbox"]["sections"] if x["id"] == "about"][0]
    check("undo restores", s == 200 and "改写后的标题" not in about["title"] and d["sandbox"]["canUndo"] is False)
    for i in range(4):
        time.sleep(1.4)
        s, _, _ = A.call("POST", "/api/sandbox/ai-rewrite", {"sectionId": "hero", "instruction": f"第{i}次"})
        check(f"AI #{i+2}", s == 200)
    time.sleep(1.4)
    s, _, d = A.call("POST", "/api/sandbox/ai-rewrite", {"sectionId": "hero", "instruction": "超限"})
    check("AI limit 5 -> 429", s == 429)
    s, _, _ = A.call("POST", "/api/sandbox/reset", {})
    check("reset needs confirm", s == 400)
    s, _, d = A.call("POST", "/api/sandbox/reset", {"confirm": True})
    sb = d["sandbox"]
    check("reset restores, AI stays 5", s == 200 and sb["stylePreset"] == "classic" and sb["ai"]["used"] == 5
          and sb["tasks"]["doneCount"] == 0 and sb["resetCount"] == 1)
    for sub, method in [("publish","POST"),("domain","POST"),("assets","POST"),("generate","POST"),
                        ("confirm","POST"),("materials","PUT"),("leads","GET")]:
        s, _, _ = A.call(method, f"/api/projects/{pidA}/{sub}", {})
        check(f"demo {sub} 403", s == 403)
    s, _, _ = A.call("DELETE", f"/api/projects/{pidA}")
    check("demo delete 403", s == 403)
    db = json.load(open(f"{DATA}/db.json"))
    demo = [p for p in db["projects"] if p.get("kind") == "demo" and p["id"] == pidA][0]
    check("demo assets empty (shared refs only)", demo["assets"] == [])
    s, _, _ = Client().call("POST", f"/api/sites/{demo['slug']}/inquiry", {"company": "x"})
    check("demo inquiry 403", s == 403)
    s, _, _ = A.call("GET", f"/api/sites/{demo['slug']}/admin")
    check("demo site-admin 403", s == 403)
    s, _, _ = A.call("GET", f"/console/preview/{pidA}")
    check("demo formal preview 403", s == 403)
    s, h, d = A.call("GET", "/api/sandbox/preview")
    check("preview owner+noindex+notice", s == 200 and "noindex" in h.get("x-robots-tag", "")
          and 'name="robots" content="noindex' in d and "虚构" in d)
    check("preview frame-ancestors self", "frame-ancestors 'self'" in h.get("content-security-policy", ""))
    s, _, _ = Client().call("GET", "/api/sandbox/preview")
    check("preview anonymous 401", s == 401)
    s, _, d = A.call("GET", "/api/projects")
    check("projects list excludes demo", len(d["projects"]) == 0)
    s, _, d = A.call("GET", "/api/org/entitlement")
    check("entitlement sitesUsed=0", d["order"]["usage"]["sitesUsed"] == 0)
finally:
    proc.terminate()
print(f"\n{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
