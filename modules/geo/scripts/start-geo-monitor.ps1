param([int]$WebPort = 3010, [int]$MonitorPort = 8092, [int]$BrowserPort = 8091, [switch]$Install, [switch]$NoWeb, [switch]$Open)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot
$serviceRoot = Join-Path $projectRoot 'services\geo-monitor'
$python = Join-Path $serviceRoot '.venv\Scripts\python.exe'
$runtime = Join-Path $serviceRoot 'runtime'
New-Item -ItemType Directory -Force $runtime | Out-Null
if (!(Test-Path $python)) { & python -m venv (Join-Path $serviceRoot '.venv'); if ($LASTEXITCODE) { throw 'Python virtualenv creation failed.' }; $Install = $true }
if ($Install) {
    & $python -m pip install -r (Join-Path $serviceRoot 'requirements.txt')
    if ($LASTEXITCODE) { throw 'Python dependency installation failed.' }
}
$secretsPath = Join-Path $runtime 'local-secrets.json'
if (!(Test-Path $secretsPath)) {
    @{ jwt = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)); admin = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) } | ConvertTo-Json | Set-Content -Encoding utf8 $secretsPath
}
$secrets = Get-Content -Raw $secretsPath | ConvertFrom-Json
$env:GEO_MONITOR_URL = "http://127.0.0.1:$MonitorPort"
$env:GEO_BROWSER_URL = "http://127.0.0.1:$BrowserPort"
$env:GEO_MONITOR_JWT_SECRET = $secrets.jwt
$env:MONITOR_JWT_SECRET = $secrets.jwt
$env:MONITOR_ADMIN_TOKEN = $secrets.admin
$env:MONITOR_BROWSER_URL = $env:GEO_BROWSER_URL
$env:MONITOR_DATA_DIR = Join-Path $runtime 'monitor'
$env:MONITOR_REPORTS_DIR = Join-Path $runtime 'reports'
$env:BROWSER_SESSION_DIR = Join-Path $runtime 'browser-sessions'
$env:SNAPSHOT_DIR = Join-Path $runtime 'snapshots'
$env:ENGINE_LIST = 'deepseek,doubao,yuanbao,wenxin,qwen'
$env:MAX_CONCURRENT_QUERIES = '1'
$env:PLAYWRIGHT_HEADLESS = '1'
$env:MONITOR_LOCAL_ACCESS = '0'
$env:NEXT_TELEMETRY_DISABLED = '1'
$arguments = @((Join-Path $serviceRoot 'run.py'), '--web-port', "$WebPort", '--monitor-port', "$MonitorPort", '--browser-port', "$BrowserPort")
if ($NoWeb) { $arguments += '--no-web' }
if ($Open) { Start-Process "http://127.0.0.1:$WebPort" }
& $python @arguments
if ($LASTEXITCODE) { throw 'The GEO monitor launcher exited. Check the runtime logs.' }