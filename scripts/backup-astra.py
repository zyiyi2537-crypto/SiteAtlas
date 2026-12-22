#!/usr/bin/env python3
"""Astra calls for burn7 offsite backup/restore (streaming, reasoning max).

  design  Critique the encrypted S3/OSS offsite-backup design before coding.
  review  Review the finished diff.

Every call appends relay-reported usage to
docs/burn7-backup-token-ledger.json. Credential via the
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
LEDGER = ROOT / "docs" / "burn7-backup-token-ledger.json"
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
        "note": "Jojocode gpt-6.3-astra streaming reasoning_effort=max calls for burn7 offsite backup/restore; usage verbatim from relay.",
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


DESIGN_PROMPT = """你是 SiteAtlas（To B SMB 自动建站，生产在 1.8GiB 阿里云小服务器）的架构评审。请批判下面「异地备份 S3/OSS env 预留加密接口 + 本地恢复演练」方案，给具体取舍，中文，1200 字内。

现状（已核实）：
- ops/backup/siteatlas-backup.sh 每日 systemd timer 打包 /var/lib/siteatlas-console、official inquiries、Lanfeng Mongo mongodump、nginx conf、/opt/siteatlas 与 /etc/siteatlas/*.env（内容进 root-only 归档，日志只记路径）到同盘 /var/backups/siteatlas/siteatlas-YYYYMMDD-HHMMSS.tar.gz（0700/0600 + .sha256，留 7 份）。同盘不防磁盘/主机丢失；ops/OFFSITE-BACKUP.md 只是选项清单，异地目的地与凭据待业主选（推荐同区 OSS，生命周期 30 天）。本次不许编造/索取真实凭据，只做 env 预留接口。
- 仓库 Node 24 ESM、零新增依赖惯例（SMTP 传输是手写 src/smtp-transport.js：env-only、typed honest errors、fake-server 测试）。package.json test=node --test test/*.test.js。

拟定方案：
1. 新 src/offsite-backup.js（纯 Node 内置 crypto/fs/https/fetch）：parseOffsiteConfig(env) 读 SITEATLAS_OFFSITE_PROVIDER(s3|oss)/ENDPOINT/REGION/BUCKET/PREFIX/ACCESS_KEY_ID/SECRET_ACCESS_KEY/SESSION_TOKEN(可选)/ENCRYPTION_PASSPHRASE。未配置时返回 {configured:false, missing:[只报变量名]} 诚实 pending，绝不回显值；endpoint 必须 https（loopback http 仅供测试）；bucket/prefix 严格校验防注入。
2. 上传前客户端加密：AES-256-GCM，scrypt(N=2^15) 从 passphrase 派生，随机 salt/iv，信封格式 magic+header JSON(salt/iv/kdf 参数)+密文+16B tag 尾；流式文件加密到临时文件（不全量进内存，适配小服务器），明文/密文 sha256 都算。解密流式校验 tag，篡改/错口令 fail-closed 且不留半成品明文（写 .tmp 成功才 rename）。
3. 传输：S3 用 SigV4（PUT/GET/HEAD，path-style 与 virtual-hosted 可选，payload hash 用密文 sha256）；OSS 用原生 V1 签名（Authorization: OSS id:base64(HMAC-SHA1)，Date/Content-MD5/x-oss-* canonical）。对象 key=<prefix>/siteatlas-<stamp>.tar.gz.enc + .manifest.json sidecar（明文 sha256/大小/创建时间/格式版本，无秘密）。上传后 HEAD 核对大小/etag 存在才算成功；失败 typed error、不删本地归档。
4. CLI scripts/offsite-backup.mjs：status（只报缺哪些变量名）/upload <archive>/download <key> <dest>/drill。凭据只从环境或 SITEATLAS_OFFSITE_ENV_FILE（默认 /etc/siteatlas/offsite-backup.env，0600，解析不 eval shell）读，仓库只放 .example 空占位。backup.sh 在本地打包成功后若 env 文件存在则调用 upload，异地失败使退出码非零（monitor 能告警）但本地归档保留；未配置则明确 log pending 不算失败（否则每天误报）。
5. 本地恢复演练 drill：给定本地 .tar.gz（或 --fixture 生成合成 MANIFEST+console db.json+published 文件）→ 加密 → 解密 → sha256 与原归档一致 → tar 清单校验（拒绝对路径/../穿越/软硬链接条目）→ 解到隔离空目录（非空拒绝，绝不覆盖生产路径）→ 校验 MANIFEST.txt 存在、文件计数与逐文件 hash 报告 JSON，任一步失败退出非零。演练不碰生产目录、不需要任何云凭据。
6. 测试 test/offsite-backup.test.js：config 缺失只报名不泄值、http 非 loopback 拒绝、加密往返/篡改/错口令、fake S3 server 验 SigV4 头与收到的是密文、fake OSS 验 V1 签名、upload→download 往返、drill fixture 通过/穿越 tar 拒绝/非空目标拒绝。

请回答：(a) scrypt 参数与信封格式对小服务器与未来轮换口令是否够（要不要 key id/多口令）；(b) SigV4 path-style vs virtual-hosted、OSS V1 vs OSS 的 S3 兼容 SigV4 哪个更稳，Content-MD5/etag 核对坑；(c) manifest sidecar 先传还是后传、半成品对象如何避免被当成可用备份；(d) drill 校验深度够不够证明「能恢复」（mongo archive/nginx/env 只查存在？）；(e) 还漏什么 P0/P1（保留策略/生命周期、时钟偏移、重试、断点续传大文件 multipart 阈值）。"""


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "design"
    if mode == "design":
        print(stream_chat("design-review", DESIGN_PROMPT))
    elif mode == "review":
        diff = subprocess.run(
            ["git", "-C", str(ROOT), "diff", "HEAD", "--stat"],
            capture_output=True, text=True).stdout
        body = subprocess.run(
            ["git", "-C", str(ROOT), "diff", "HEAD"],
            capture_output=True, text=True).stdout
        untracked = subprocess.run(
            ["git", "-C", str(ROOT), "status", "--porcelain"],
            capture_output=True, text=True).stdout
        # Include untracked new files' contents (diff HEAD misses them).
        extra = ""
        for line in untracked.splitlines():
            path = line[3:].strip()
            p = ROOT / path
            if p.is_file() and p.suffix in (".js", ".mjs", ".md", ".sh", ".example", ".json"):
                extra += f"\n--- untracked {path} ---\n" + p.read_text(errors="replace")[:20000]
        prompt = (
            "你是 SiteAtlas 代码评审。以下是 burn7 offsite backup/restore 的 diff"
            "（S3 SigV4 / OSS V1 env 预留加密上传下载、AES-256-GCM+scrypt 信封、"
            "本地恢复演练 drill、backup.sh 挂钩）。只找真 bug：凭据/口令泄漏到日志或"
            "manifest、签名 canonical 错误、加密篡改不 fail-closed、半成品明文残留、"
            "tar 穿越/链接逃逸、演练覆盖非空目录、未配置时误报或误成功、上传半成品"
            "被当可用备份、向后兼容破坏。按严重度列，每条给文件与触发条件；没问题就明说。"
            "中文，1000 字内。\n\n--stat--\n" + diff
            + "\n--status--\n" + untracked
            + "\n--diff（截断）--\n" + body[:40000]
            + "\n--untracked contents（截断）--\n" + extra[:40000])
        print(stream_chat("diff-review", prompt))
    else:
        raise SystemExit(f"unknown mode {mode}")


if __name__ == "__main__":
    main()
