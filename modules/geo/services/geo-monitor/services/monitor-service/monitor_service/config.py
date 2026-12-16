"""Runtime configuration for the embeddable GEO monitor service.

Everything is environment-driven so one image serves every deployment:
the subscription site signs user tokens with MONITOR_JWT_SECRET, operators
manage platform logins with MONITOR_ADMIN_TOKEN, and the judge model is a
service-wide asset configured once through GEO_AI_* variables.
"""
from __future__ import annotations

import os
from pathlib import Path

def _find_root() -> Path:
    """Locate the directory that contains tools/geo_record.py.

    Walks up from this file so both layouts work: the repo checkout
    (new geo/services/monitor-service/monitor_service/) and the flattened
    Docker image (/srv/monitor_service/).
    """
    for parent in Path(__file__).resolve().parents:
        if (parent / "tools" / "geo_record.py").is_file():
            return parent
    raise RuntimeError("cannot locate pipeline root (tools/geo_record.py)")


ROOT = _find_root()

MONITOR_JWT_SECRET = os.environ.get("MONITOR_JWT_SECRET", "")
MONITOR_ADMIN_TOKEN = os.environ.get("MONITOR_ADMIN_TOKEN", "")
# Local deployments may enable direct LAN access without a parent-site JWT.
# Keep disabled for public/embedded deployments.
MONITOR_LOCAL_ACCESS = os.environ.get("MONITOR_LOCAL_ACCESS", "0") == "1"
MONITOR_LOCAL_TENANT = os.environ.get("MONITOR_LOCAL_TENANT", "local-lan")

BROWSER_SERVICE_URL = os.environ.get("MONITOR_BROWSER_URL", "http://127.0.0.1:8091")
REPORTS_DIR = Path(os.environ.get("MONITOR_REPORTS_DIR") or ROOT / "reports" / "monitor")
DATA_DIR = Path(os.environ.get("MONITOR_DATA_DIR") or ROOT / "services" / "monitor-service" / "data")
DB_PATH = Path(os.environ.get("MONITOR_DB") or DATA_DIR / "monitor.db")

MONITOR_WORKERS = int(os.environ.get("MONITOR_WORKERS", "1"))
MONITOR_JOB_TIMEOUT = float(os.environ.get("MONITOR_JOB_TIMEOUT", "330"))
MONITOR_MAX_QUESTIONS = int(os.environ.get("MONITOR_MAX_QUESTIONS", "50"))
# Recovery and forensic copies can serve read-only diagnostics without waking
# queued jobs, scheduled rotation, or upstream synchronization.
DISABLE_BACKGROUND_WORKERS = os.environ.get("MONITOR_DISABLE_WORKERS", "0") == "1"

# Optional quota bridge to the subscription site. When set, the service POSTs
# {tenant_id, questions} and expects {"allowed": true} before a job starts.
MONITOR_QUOTA_URL = os.environ.get("MONITOR_QUOTA_URL", "")
MONITOR_QUOTA_TOKEN = os.environ.get("MONITOR_QUOTA_TOKEN", "")
MONITOR_QUOTA_FAIL_MODE = os.environ.get("MONITOR_QUOTA_FAIL_MODE", "deny")  # deny | allow

# Judge model (operator asset). Same variable names as the tools/geo_record CLI.
AI_BASE_URL = os.environ.get("GEO_AI_BASE_URL", "")
AI_MODEL = os.environ.get("GEO_AI_MODEL", "")
AI_API_KEY = os.environ.get("GEO_AI_API_KEY", "")
AI_WIRE_API = os.environ.get("GEO_AI_WIRE_API", "chat")
AI_SETTINGS_FILE = Path(os.environ.get("MONITOR_AI_SETTINGS_FILE") or DATA_DIR / "ai-settings.json")


def ai_settings() -> dict[str, str]:
    settings = {
        "base_url": AI_BASE_URL,
        "model": AI_MODEL,
        "api_key": AI_API_KEY,
        "wire_api": AI_WIRE_API,
    }
    try:
        import json
        stored = json.loads(AI_SETTINGS_FILE.read_text(encoding="utf-8"))
        if isinstance(stored, dict):
            settings.update({key: str(stored[key]) for key in ("base_url", "model", "api_key", "wire_api")
                             if stored.get(key)})
    except (OSError, ValueError, TypeError):
        pass
    return settings


def save_ai_settings(settings: dict[str, str]) -> None:
    import json
    AI_SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    temp = AI_SETTINGS_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(temp, 0o600)
    except OSError:
        pass
    temp.replace(AI_SETTINGS_FILE)
    try:
        os.chmod(AI_SETTINGS_FILE, 0o600)
    except OSError:
        pass


def validate() -> list[str]:
    """Return configuration problems that must be fixed before serving."""
    problems: list[str] = []
    if not MONITOR_JWT_SECRET:
        problems.append("MONITOR_JWT_SECRET is required (shared with the subscription site)")
    if len(MONITOR_JWT_SECRET) < 16:
        problems.append("MONITOR_JWT_SECRET must be at least 16 characters")
    if not MONITOR_ADMIN_TOKEN:
        problems.append("MONITOR_ADMIN_TOKEN is required for operator endpoints")
    if MONITOR_MAX_QUESTIONS < 1:
        problems.append("MONITOR_MAX_QUESTIONS must be positive")
    if MONITOR_QUOTA_FAIL_MODE not in {"deny", "allow"}:
        problems.append("MONITOR_QUOTA_FAIL_MODE must be deny or allow")
    return problems
