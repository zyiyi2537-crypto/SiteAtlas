# GEO monitoring server source

This directory contains a source snapshot of the desktop GEO monitoring pipeline from the sibling `new geo` project. It runs independently: the sibling checkout is not needed at runtime. Only Python source was migrated; no credentials, session exports, reports, or virtual environments were copied.

## Local Windows startup

Install Node dependencies in the project root first (`npm install`). Install Google Chrome and Python 3.10+ (Python 3.13 recommended), then run from the root:

```powershell
pwsh -File scripts/start-geo-monitor.ps1 -Open
```

The first launch creates an ignored virtual environment and installs Python packages. Later launches reuse it; use `-Install` to refresh packages. Stop any existing server on port 3010 before launching, so Next inherits the bridge configuration. The script owns its child services and closes them when it exits.

- Next web UI: http://127.0.0.1:3010
- Python monitor service: http://127.0.0.1:8092
- Python browser service: http://127.0.0.1:8091

All three bind to loopback. Runtime state is under `runtime/` and ignored by Git. This includes randomly generated local JWT/admin secrets, SQLite jobs, reports, browser cookies, model settings and logs. Keep this directory private.

## User flow

The main dashboard opens Project Settings. Set the brand and article/website URLs there; platform login and judge configuration are in the same settings page. Select DeepSeek, 豆包, 元宝, 文心一言 and/or 千问 in the shared platform toolbar. Complete authorization in the local Chrome window or the Linux remote-browser image, then refresh platform status. Closing or cancelling authorization does not create a successful session; sessions expire after ten minutes.

Configure an OpenAI-compatible judge model in Project Settings, save, then test the saved configuration. The key is stored by the local monitor service, never returned by the settings API or included in browser drafts. Model testing and question generation call that configured provider. They are invoked only by explicit user actions.

Add monitoring questions in Prompt Hub and run one or all questions. The main execution flow submits brand, questions, article URLs and selected engines to `/api/geo-monitor/jobs`, polls the durable job and maps AI-verified results into Responses, Visibility Analytics and Citations. The original `verify_question` AI verdict and quote validation remain the source of truth. Collection errors, AI errors and uncertain citations remain distinct from negative findings. Jobs and incremental reports persist in SQLite and report files. Download the HTML report or JSON results from the task list.

The domestic monitor is independent of Bright Data and the existing sample dataset. An explicit public demo deployment (`NEXT_PUBLIC_DEMO_ONLY=true`) still blocks every API route by design.

## Components

- `tools/geo_record.py`: five-platform collection and incremental report persistence.
- `tools/ai_verifier.py`, `model_client.py`, `agent_planner.py`: AI verdicts and optional question generation.
- `services/browser-service/app`: existing browser engine adapters and session verification; `interactive_authorization.py` adds an expiring local interactive login API.
- `services/monitor-service/monitor_service`: durable FIFO worker and HTTP API.
- `services/telemetry-service/app`: report renderer and answer-backed brand mention validation.
- Root `lib/server/geo-monitor.ts`: Next bridge with fixed endpoint allowlist and short-lived server-side JWTs.

Linux server deployment uses `MONITOR_REMOTE_AUTH=1`: Xvfb hosts the browser; screenshot, pointer, text and key actions pass through the same-origin authenticated Next bridge. See [server deployment and acceptance](../../deploy/README.md). Remote authorization lifecycle verification and a green health response do not establish successful account login or real collection.

## Deployment boundary

This integration currently has a fixed `tracker-local` identity and shared platform sessions/model configuration. It is a single-operator application, not a per-subscriber account system. Compose defaults to access-token protection and refuses to start without `GEO_MONITOR_ACCESS_TOKEN`, exchanged in Project Settings for an HttpOnly SameSite cookie. Only explicitly setting `GEO_MONITOR_ACCESS_MODE=open` bypasses the webpage token and should be limited to a trusted isolated network. Origin checks and internal JWT/admin authentication remain active in either mode. Keep both Python services on a private interface behind the bridge; browser endpoints have no independent public authentication.

For an existing service deployment configure `GEO_MONITOR_URL`, `GEO_BROWSER_URL`, and `GEO_MONITOR_JWT_SECRET` (matching Python `MONITOR_JWT_SECRET`). For public HTTPS use HTTPS end-to-end to the browser-facing app. Subscription-site identity, individual tenant browser sessions, quotas and billing require a separate integration.

## Verification

Run root `npm test`, `npm run lint`, `npx tsc --noEmit`, and `npm run build`. The bridge tests run offline and do not send model or platform queries. Python authorization tests use fake pages/contexts and do not log in to real accounts. Full live acceptance requires the user's platform logins and a configured judge model; a green service health response does not prove that a platform account is logged in.

## 每个平台的模型 API 地址

在「项目设置 → 平台登录 → 配置模型 API」中分别设置 DeepSeek、豆包、元宝、文心一言、千问的地址、模型和密钥。默认使用各平台原有官方地址。兼容网关可填公网 HTTPS 基础地址（例如 `https://gateway.example.com/v1`）或完整的 `/chat/completions` 路径；不支持查询参数或 Responses 协议。点击「使用官方地址」再保存即可恢复默认。

配置保存在监测服务中，按平台共享给所有品牌工作区。更改目的地址必须重新输入对应密钥，不会把旧密钥转发给新地址。保存不调用模型；切换采集来源为「模型 API」后，手动运行才会发请求。此处的 API 不改变网页登录地址、判定模型或引用核验规则。自动化入口和网页端定时提交已停用。

### 导出单次 GEO 检测报告

在检测完成后的工具栏，或在「项目设置 → 任务历史与报告恢复」选择对应任务，点击「导出检测报告（HTML）」。任务执行中已生成的结果可导出为阶段报告。在浏览器中打开下载的单个 HTML 文件即可筛选问题、查看图表、展开回答和打印；浏览外部引用需要联网。

总览与证据反映本次任务的全部平台结果。达标清单按问题合并：须有同一平台的有效回答既提及品牌，又有与已登记文章配对的实际引用；其他参测平台显示在同一行。仅提及或无法核验不计为达标。历史任务只要保留了 `results.json` 即可导出，不需要重新检测或调用模型。
