# Linux 内网服务器部署与验收

## 本地查询索引、报告分页和备份恢复

新版本为回答归档、AI口碑记录和报告摘要增加 SQLite 派生索引。原始回答、上游同步分区及冻结报告仍保存在原有表中；新索引可从这些源数据重建。已有数据库会在首次相关查询时按工作区惰性回填，之后的归档写入与索引同事务保存。需要手动重建时，在源码目录执行：

~~~sh
python scripts/rebuild_geo_indexes.py --data-dir /srv/data
~~~

系统设置的「创建完整备份」会在线快照 unicorn.db 和 monitor.db，并复制本地录屏、报告文件及独角兽、判定模型、平台 API 配置。配置文件按标准运行路径放在备份的 `data/` 目录，权限为服务账号可读；备份清单记录文件大小。页面中的「核验最近备份」逐项核对清单、路径和 SQLite 完整性。备份目录在 `MONITOR_DATA_DIR/backups/`。

隔离恢复到一个全新目录，不会覆盖线上数据：

~~~sh
python scripts/restore_geo_backup.py /srv/data/backups/<备份编号> --restore-to /srv/geo-restore/<备份编号>
~~~

恢复脚本兼容旧版备份，会先验证路径和 SQLite，再复制到临时目录，最后切换为完整恢复目录；不会覆盖非空目录、符号链接或在线数据库。

隔离查看时，将 `MONITOR_DATA_DIR` 指向恢复目录中的 `data/`，`MONITOR_REPORTS_DIR` 指向 `reports/`，并设置 `MONITOR_DISABLE_WORKERS=1`。如果原部署为 `MONITOR_DB`、`MONITOR_AI_SETTINGS_FILE` 或 `MONITOR_API_SETTINGS_FILE` 指定了自定义路径，应分别指向恢复目录中的 `data/monitor.db`、`data/ai-settings.json` 和 `data/provider-api-settings.json`。恢复脚本会把旧版 `private-config/` 中的标准配置文件迁移到这些位置。

此模式不启动监测任务、轮询和自动上游同步 worker。恢复实例应仅在隔离网络中用于只读检查，不接公网，也不要调用手动采集、同步或写入接口；检查完成后再单独规划生产切换。

删除品牌或更换上游密钥前创建的操作快照使用 schema 3，包含 SQLite、该操作涉及的录屏和校验清单，不包含密钥配置；它们同样可由 `restore_geo_backup.py` 恢复到隔离目录。系统设置中的「最近完整备份」只列出包含运行配置的完整备份。

`/healthz` 仅检查进程存活；`/readyz` 还返回数据库大小、任务队列数量及最老排队/运行时长、最近成功/失败时间和预期/存活 worker 数量。隔离恢复设为 `MONITOR_DISABLE_WORKERS=1` 时，readiness 会显示 worker 停止，避免把不处理队列的恢复实例误认为可接收任务的生产实例。

报告仓库使用摘要索引和服务端分页，预览仍按需读取冻结报告正文。可见度、引用、回放及口碑筛选优先使用本地日期/问题索引；浏览器保留先回显、再询问 ETag 的缓存流程。

Dockerfile 和 Compose 支持通过 `MONITOR_BASE_IMAGE`、`BROWSER_BASE_IMAGE`、`WEB_BASE_IMAGE` 选择基础镜像，并使用 `GEO_SOURCE_REVISION` 写入 OCI 源码提交标签。为可复现发布，应将三个基础镜像变量设为已登记的版本标签或 digest，并将 `GEO_SOURCE_REVISION` 设为发布源码的 Git commit。默认值仍兼容现有 `geo-monitor-monitor:latest`、`geo-monitor-browser:latest` 和 `node:22-bookworm-slim`；本机目前没有服务器镜像的不可变 digest，所以尚未替发布指定其具体值。

## 当前部署：20261208-workspace-logic-fixes

入口仍为 http://192.168.31.34:3010/。本次发布修复工作区级品牌数据的轮询与归档关联、删除上游问题后的口碑/引用/报告完整性、空增量覆盖旧数据，以及已删除工作区在共享分配列表中的清理状态。不同客户继续使用不同品牌工作区；不新增客户账号或多租户登录体系。

只更新 Web 和 monitor 镜像，browser 保持原镜像、容器与会话。线上当前为免令牌网页访问（`GEO_MONITOR_ACCESS_MODE=open`），新 release 覆盖配置显式保持此行为。继续使用原 `.env`、`geo-aeo` Compose 项目及全部持久卷；不清理工作区、题库、轮询任务、文章、历史、报告或配置。SQLite 在线备份、旧镜像清单及回滚脚本位于 `/opt/geo-aeo-tracker/backups/20261208-workspace-logic-fixes`。本次无数据库表结构迁移。

回滚执行 `/opt/geo-aeo-tracker/backups/20261208-workspace-logic-fixes/rollback.sh`，只切回上一版 Web/monitor 镜像并保留当前数据卷。

## 当前部署：20261208-owned-article-citation-questions

入口 http://192.168.31.34:3010/。「自有文章」的引用次数可点击查看具体监测问题、平台、次数和最近检测日期，支持搜索、平台筛选及每页10条分页。直接使用服务器已同步的近30天引用，按完整文章URL匹配，同题同平台合并，网页/App不再分开；缺少问题的历史汇总单独提示。

只更新Web镜像为 `20261208-owned-article-citation-questions`，monitor与browser保持现有镜像和运行状态。基于当前线上发布目录叠加本次功能文件，保留已有工作区、题库、轮询、文章、历史及配置。发布前镜像清单、SQLite在线备份、回滚脚本位于 `/opt/geo-aeo-tracker/backups/20261208-owned-article-citation-questions`。查看文章明细不产生上游监测任务或检测积分。

## 当前部署：20261203-archived-workspace-remove-fix

入口仍为 http://192.168.31.34:3010/。共享分配表中的工作区已删除品牌，现在会显示监测停止状态和操作反馈。若独角兽已不存在该品牌，且本地轮询任务均已归档/结束，可从列表隐藏；品牌、题库和历史保留，并可恢复显示。隐藏后直接更新分配快照，不再等待AI重算。

Web与monitor使用 `20261203-archived-workspace-remove-fix` 镜像，browser保持不变。部署前在线备份、旧镜像引用与回滚脚本位于 `/opt/geo-aeo-tracker/backups/20261203-archived-workspace-remove-fix`。仅重建Web和monitor，不清理持久卷。

## 当前部署：20261202-local-replay-archive-r2

入口保持 http://192.168.31.34:3010/。检测记录新增录屏本地归档：monitor 从独角兽读取已产生的快照后，立即将可信 OSS 视频下载到 `/srv/data/replay-media` 持久卷；页面通过登录态、品牌归属校验后的本地 Range 播放接口访问，不再暴露上游签名地址。单文件上限 256 MiB、单品牌归档上限 2 GiB，并为服务器保留至少 1 GiB 可用空间。该流程只 GET 已采集数据，不新增监测问题或产生监测积分。

上线前 SQLite 在线备份位于 `/opt/geo-aeo-tracker/backups/20261202-local-replay-archive-r2`。旧快照里的短期签名链接如果已过期，或独角兽接口已不再返回该快照，无法追溯补下载；页面会明确显示过期状态。后续同步拿到有效视频时会自动归档。


## 当前部署：20261201-owned-sources-ai

入口 http://192.168.31.34:3010/ 保持不变。「自有文章」批量导入默认改为AI识别，支持自由文本、任意表头的Excel/CSV/TXT和保存的Excel超链接。先预览标题/完整链接及重复项，再确认加入当前工作区，保留原手动/模板导入。新增可管理的自有域名规则，按已同步引用自动登记匹配文章，并显示域名、文章与引用统计；移除域名保留已登记文章。

Web和monitor使用 `20261201-owned-sources-ai`；browser保持原镜像与容器。源码 `/opt/geo-aeo-tracker/releases/20261201-owned-sources-ai`，校验清单、SQLite在线备份和回滚脚本 `/opt/geo-aeo-tracker/backups/20261201-owned-sources-ai`。保留共享AI分配模式、预算、题库、任务、密钥和现有信源。只验证AI识别预览，不往客户文章清单写入测试文章，也不提交测试监测。

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261201-owned-sources-ai/deploy/compose.yml -f /opt/geo-aeo-tracker/releases/20261201-owned-sources-ai/deploy/release-images.json ps
```

回滚 `/opt/geo-aeo-tracker/backups/20261201-owned-sources-ai/rollback.sh` 恢复上一版Web/monitor镜像，保留数据卷。新增域名记录与标题为兼容字段，无SQLite表结构变更。

## 上一部署：20261201-shared-budget-ai

入口仍为 http://192.168.31.34:3010/。监测问题新增共享预算的公平自动分配和AI智能分配，所有客户在一轮中共同预留份额。AI只接收覆盖统计并建议有限权重，程序控制月度节奏、每日积分、实际余额和名额。新增/暂停客户后重算，已提交任务及题库保留；页面展示所有客户份额及分配依据。旧固定题数模式兼容。服务器切换为AI智能分配，原预算、平台及开关保持原值。

Web和monitor使用 `20261201-shared-budget-ai`，browser继续使用 `20261130-geo-workspace`。源码在 `/opt/geo-aeo-tracker/releases/20261201-shared-budget-ai`，源码校验清单、SQLite在线备份、旧镜像和回滚脚本在 `/opt/geo-aeo-tracker/backups/20261201-shared-budget-ai`。仅更新Web和monitor，不清理数据卷。

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261201-shared-budget-ai/deploy/compose.yml -f /opt/geo-aeo-tracker/releases/20261201-shared-budget-ai/deploy/release-images.json ps
```

回滚运行 `/opt/geo-aeo-tracker/backups/20261201-shared-budget-ai/rollback.sh`，恢复旧Web/monitor镜像；旧版worker继续按保存的客户题数准入。保留预算、题库与任务，无数据库结构变更。

## 上一部署：20261130-ai-import-batch

入口 http://192.168.31.34:3010/，批量添加默认使用AI识别。整段粘贴或上传无固定列名的Excel/CSV/TXT，自动识别原问题、分组和类型；识别结果可预览、批量勾选并确认导入。判定模型401/403会明确提示到系统设置修正配置。原按行/模板入口保留。

已使用用户更新后的判定模型真实验证3题与200题。200题耗时约146秒，原文、顺序、数量全部一致，无漏题或额外问题；仅识别预览，题库、任务未改变。批量识别的服务请求超时为360秒，Web桥和客户端等待上限420秒，路由maxDuration为480秒；其他监测接口的原超时不变。页面提示大量问题可能处理几分钟。

Web和monitor镜像使用 `20261130-ai-import-batch`，browser复用 `20261130-geo-workspace`。源码目录 `/opt/geo-aeo-tracker/releases/20261130-ai-import-batch`；源文件哈希、SQLite在线备份、旧镜像和回滚脚本位于 `/opt/geo-aeo-tracker/backups/20261130-ai-import-batch`。工作区、题库、任务、检测积分设置和用户更新后的模型密钥保留。

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261130-ai-import-batch/deploy/compose.yml -f /opt/geo-aeo-tracker/releases/20261130-ai-import-batch/deploy/release-images.json ps
```

回滚运行 `/opt/geo-aeo-tracker/backups/20261130-ai-import-batch/rollback.sh`，仅恢复上版Web与monitor镜像，保留当前数据卷。本次无数据库结构变更。

## 上一部署：20261130-ai-question-import

入口仍为 http://192.168.31.34:3010/。监测问题的批量添加默认使用AI识别，支持整段清单和无固定列名的Excel/CSV/TXT；识别并建议分组、类型后预览，再由用户确认导入。识别结果逐题核对原文，标出重复与超长项；预览不写题库，不启动监测，不消耗上游监测积分。使用已在系统设置中配置的判定模型，模型调用费用按其服务商规则计费。手动/模板入口保留。

源码目录 `/opt/geo-aeo-tracker/releases/20261130-ai-question-import`。本次Web和monitor镜像使用 `20261130-ai-question-import` 标签，browser复用 `20261130-geo-workspace`。后台题库、任务、归档、模型密钥和数据接口配置保留；激活前在线备份SQLite，备份和回滚脚本在 `/opt/geo-aeo-tracker/backups/20261130-ai-question-import`。

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261130-ai-question-import/deploy/compose.yml -f /opt/geo-aeo-tracker/releases/20261130-ai-question-import/deploy/release-images.json ps
```

回滚运行 `/opt/geo-aeo-tracker/backups/20261130-ai-question-import/rollback.sh`，仅恢复Web和monitor旧镜像，保留当前数据卷。新增识别API不改变SQLite结构，回滚无需恢复数据库。验证包含232项Node测试、8项AI导入Python测试、16项轮换回归、浏览器模拟导入与客户隔离。线上仅做识别预览和页面验收，不提交测试题到客户题库或启动平台监测。

## 上一部署：20261130-workspace-flow

入口为 http://192.168.31.34:3010/，本机源码为 `D:\geo\geo-aeo-tracker`。新增品牌统一从左上角创建独立工作区，额度检查通过、工作区保存成功后切换到监测问题。已有品牌复用其原工作区，兼容未在工作区列表中登记绑定的旧数据。首页为数据大盘；无品牌时引导到左上角选择/新增，而非项目设置。

新增全局「系统设置」，集中管理数据 OpenAPI 和判定模型；项目设置仅保留当前品牌资料及已有本地问题，已关闭平台登录入口和重复的品牌创建入口。原工作区、服务端密钥、题库、任务、会话和报告保留。

此次只重建 Web 镜像 `geo-aeo-web:20261130-workspace-flow`；monitor 继续使用 `geo-aeo-monitor:20261130-question-rotation`，browser 继续使用 `geo-aeo-browser:20261130-geo-workspace`，不重启后台监测线程。源码目录为 `/opt/geo-aeo-tracker/releases/20261130-workspace-flow`，源码哈希清单、旧镜像及回滚脚本保存在 `/opt/geo-aeo-tracker/backups/20261130-workspace-flow`。

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261130-workspace-flow/deploy/compose.yml -f /opt/geo-aeo-tracker/releases/20261130-workspace-flow/deploy/release-images.json ps
```

回滚执行 `/opt/geo-aeo-tracker/backups/20261130-workspace-flow/rollback.sh`，仅回滚 Web，不改数据卷或重启 monitor/browser。浏览器回归使用 API 拦截模拟新增、额度不足、保存失败重试和工作区隔离；线上只读检查服务、原品牌与题库/任务，不创建测试品牌、不提交付费检测。

## 上一部署：20261130-question-rotation

入口仍为 http://192.168.31.34:3010/。本次release为 `/opt/geo-aeo-tracker/releases/20261130-question-rotation`，Web和monitor统一镜像标签 `20261130-question-rotation`，browser复用已验收的 `20261130-geo-workspace` 镜像，三个原持久卷不变。源码清单及部署前镜像、monitor-data备份位于 `/opt/geo-aeo-tracker/backups/20261130-question-rotation`。

“监测问题”默认展示轮换题库，每个客户可批量粘贴或Excel导入200题；导入保存在服务器，不占上游问题名额、不自动扣积分。默认自动轮换关闭，首轮测试2题，预览实际积分及名额后再提交真实检测。上游原有问题仍从“现有每日监测计划”管理，不会被轮换程序擅自删除。月报按钮同时在轮换页和导出报告栏目。详细流程和限制见 `docs/question-rotation.md`。

测试含两客户400题的本地模拟流程、共享预算/名额、超时及重启核对、先归档后删除、冷却和隔离。线上只读验收不创建客户题库、不提交真实检测、不改变现有监测开关。客户录入后可自行在页面发起首轮真实检测。

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261130-question-rotation/deploy/compose.yml -f /opt/geo-aeo-tracker/releases/20261130-question-rotation/deploy/release-images.json ps
```

回滚执行 `/opt/geo-aeo-tracker/backups/20261130-question-rotation/rollback.sh`，保留当前数据卷。切换前需确认没有已安排的轮换任务；旧服务不管理这些任务，不能在后台仍需停用/回收任务时直接回滚。

## 上一部署：20261130-geo-workspace

入口为 http://192.168.31.34:3010/，直接使用品牌工作区界面，无需 `/geo` 前缀。源码目录为 `/opt/geo-aeo-tracker/releases/20261130-geo-workspace`，本机源码为 `D:\geo\geo-aeo-tracker`。Web、monitor、browser 镜像统一为 `geo-aeo-<服务名>:20261130-geo-workspace`；`/opt/geo-aeo-tracker/current-release` 记录当前源码目录。

侧栏按行业洞察、品牌洞察、资产管理、采集与报告分组，包含数据大盘、信源分布、竞品分析、可见度分析、AI口碑、引用来源、监测问题、自有文章、检测记录和导出报告。已有品牌在左上角工作区菜单中选择；浏览器保存的本地品牌背景和工作区不随服务升级清空。项目设置配置 OpenAPI，密钥仅在 monitor 数据卷中保存。此次只迁移缺失的连接配置，保留服务器任务数据库、报告、平台会话和原环境配置。

`Dockerfile.monitor` 显式安装 `httpx>=0.27,<1`，避免旧基础镜像缺少 OpenAPI 适配器依赖。安装后、切换前可用下列命令验证导入：

```sh
docker run --rm --network none --entrypoint python geo-aeo-monitor:20261130-geo-workspace -c 'import httpx, monitor_service.unicorn; print(httpx.__version__)'
```

当前版本的状态和只读接口验收：

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261130-geo-workspace/deploy/compose.yml -f /opt/geo-aeo-tracker/releases/20261130-geo-workspace/deploy/release-images.json ps
python3 /opt/geo-aeo-tracker/deploy-20261130-verify.py
```

验收读取服务健康、连接状态、真实品牌/问题、五个分析视图、口碑分页和历史任务，不提交付费检测。结果写入 `/opt/geo-aeo-tracker/backups/20261130-geo-workspace/verification.json`。上游没有返回完整问题原文、且当前服务没有对应回放或创建记录时，界面按现有逻辑显示关键词，不自行拼接问题。

备份位于 `/opt/geo-aeo-tracker/backups/20261130-geo-workspace`，包含原环境文件、三个持久卷快照和旧容器镜像引用。需要回滚时执行其中的 `rollback.sh`；这会切换到已保存的旧镜像并保留现有卷，不自动覆盖升级后的数据。环境文件和连接配置包含密钥，禁止将其加入源码包或输出到日志。

## 历史部署说明

AI 表格导入 release 为 `/opt/geo-aeo-tracker/releases/20261112-excel-agent`：AI 按需读取/检索各工作表，识别任意布局的公司和业务，预览显示原文单元格证据及工具轨迹，确认后应用；不再按固定品牌列字符串去重拒绝。此前 Excel 导入 release 为 `/opt/geo-aeo-tracker/releases/20261112-excel-import`，支持 `.xlsx`、`.xls` 和 `.csv`，项目设置可下载 Excel 模板。此前 API 配置入口 release 为 `/opt/geo-aeo-tracker/releases/20261109-api-settings`；此前 release 为 `/opt/geo-aeo-tracker/releases/20261106-api-mode`。旧 release 为 `/opt/geo-aeo-tracker/releases/20261105`，主流程 release 为 `/opt/geo-aeo-tracker/releases/20261105-mainflow`，联合达标看板 release 为 `/opt/geo-aeo-tracker/releases/20261106-joint-report`。部署继续复用 `geo-aeo` Compose 项目与原持久卷。

## 容器与持久化

`deploy/compose.yml` 使用 `geo-aeo` 项目，web 发布 `3010:3000`，monitor/browser 仅 Docker 私网可见，均设置 `restart: unless-stopped`。`monitor-data`、`monitor-reports`、`browser-data` 保存任务、报告、模型配置和平台会话。升级时保留项目名和卷名。旧 18080 geo-monitor 服务使用另一套卷。

此部署默认复用 `geo-monitor-monitor:latest`、`geo-monitor-browser:latest` 作为 Python / 浏览器基础镜像；生产发布请在 `.env` 中记录实际的版本标签或 digest，并设置 `GEO_SOURCE_REVISION` 为发布 commit。Linux 远程授权设置 `MONITOR_REMOTE_AUTH=1`，截图与输入通过 Next 同源鉴权桥转发。

服务器 `/opt/geo-aeo-tracker/.env` 由首次部署的 `initialize.py` 生成，权限 0600。已有实例升级复用此文件。Compose 默认启用访问令牌保护，且缺少 `GEO_MONITOR_ACCESS_TOKEN` 时拒绝启动；令牌在项目设置登录后保存为 HttpOnly Cookie。只有明确设置 `GEO_MONITOR_ACCESS_MODE=open` 才会关闭网页令牌校验，应仅用于可信的隔离内网。同源校验、内部 JWT / admin 认证和 Python 私网边界在两种模式下都保留。主流程仍采用单运营身份，共享平台会话和判定配置。

## 升级准备与命令

以下命令仅在目标源代码通过构建、批准部署后运行。历史部署使用 root + 本机专用 SSH 身份文件，文件内容始终留在本机。

```powershell
$identity = "$env:USERPROFILE\.ssh\geo-monitor-server"
$release = '/opt/geo-aeo-tracker/releases/20261105-mainflow'
tar -czf D:\geo\geo-aeo-mainflow.tar.gz --exclude=node_modules --exclude=.next --exclude=.git --exclude='.env*' --exclude=runtime --exclude=.venv --exclude=__pycache__ --exclude='*.pyc' --exclude='*.log' --exclude='*.sqlite*' --exclude='*.db' -C D:\geo\geo-aeo-tracker .
# 每一步检查退出码后再继续。
ssh -i $identity -o IdentitiesOnly=yes -o BatchMode=yes root@192.168.31.34 "mkdir -p $release"
scp -i $identity -o IdentitiesOnly=yes D:\geo\geo-aeo-mainflow.tar.gz root@192.168.31.34:/opt/geo-aeo-tracker/mainflow.tar.gz
# .env.example 仅示例配置，单独同步以与真实凭据区分。
scp -i $identity -o IdentitiesOnly=yes D:\geo\geo-aeo-tracker\.env.example root@192.168.31.34:/opt/geo-aeo-tracker/releases/20261105-mainflow/.env.example
ssh -i $identity -o IdentitiesOnly=yes -o BatchMode=yes root@192.168.31.34 "tar -xzf /opt/geo-aeo-tracker/mainflow.tar.gz -C $release"
ssh -i $identity -o IdentitiesOnly=yes -o BatchMode=yes root@192.168.31.34 "docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f $release/deploy/compose.yml up -d --build"
ssh -i $identity -o IdentitiesOnly=yes -o BatchMode=yes root@192.168.31.34 "python3 $release/deploy/verify.py"
```

`GEO_MONITOR_PUBLIC_ORIGIN` 必须与访问地址含端口一致。首页采用动态渲染，从 Compose 运行时环境判定 GEO 是否配置；构建阶段没有 GEO 环境变量也不应把生产首页固定成 demo。

回滚时使用旧 release 的 Compose 路径重新 `up -d --build`；保留同一 `-p geo-aeo` 和 env 文件。操作会短暂重建 Web 容器。不要执行删除持久卷的命令。

## 官方模型 API 采集

每个平台卡片可选择“网页登录 / 扫码”或“官方模型 API”。官方 API 是开发者模型接口，不等同 DeepSeek/豆包/元宝/文心/千问网页产品，也不自动代表联网搜索。当前 API 采集保存模型回答，不提供可核验网页引用；因此引用判定保持 uncertain，不会仅凭回答正文中的 URL 记为平台引用。腾讯“元宝 API”实际接入腾讯混元 API，百度接入千帆，豆包接入火山方舟，千问接入阿里云百炼。

API Key 与模型名可直接在项目设置的对应平台卡片中配置，写入 monitor 持久卷 `/srv/data/provider-api-settings.json`（权限 0600）；密钥只经同源桥接发送到 monitor，不回传浏览器，也不进入任务数据。也可通过 Compose 环境变量 `GEO_API_DEEPSEEK_KEY` / `_MODEL`、`GEO_API_DOUBAO_KEY` / `_MODEL`、`GEO_API_YUANBAO_KEY` / `_MODEL`、`GEO_API_WENXIN_KEY` / `_MODEL`、`GEO_API_QWEN_KEY` / `_MODEL` 预置。设置页面保存值优先于环境变量，留空 Key 表示保留现值。默认官方端点写在 `services/geo-monitor/tools/provider_api.py`；实际模型 ID/账号权限由各家控制台提供。采集来源选择保存在浏览器 workspace，API 模式在该平台配置成功后解锁。

可选用服务端环境变量 `GEO_COLLECTION_DEEPSEEK=api`（其余四个平台同理，默认 `browser`）设定初始模式，但界面工作区选择会覆盖每次任务请求。

## 分层验收

Excel 导入专项验收使用 `deploy/excel-import-smoke.py --base http://192.168.31.34:3010`：真实 Chrome 下载模板、上传非模板多工作表 `.xlsx`、验证证据/轨迹、项目选择、预览编辑与确认应用；默认仅模拟 `/api/geo-monitor/import/analyze` 响应，不提交采集任务。追加 `--real-ai` 使用部署中已配置的判定模型驱动只读表格 Agent（会调用模型，但不发起五平台采集）。`deploy/import-agent-live-check.py` 可在 monitor 容器中独立验证纵向公司全称/简称与仅公司名单元格两例，使用 `PYTHONPATH=/srv/tools:/srv`，同样不提交采集或修改配置。脚本需要 Playwright、openpyxl 和本机 Google Chrome。模板由 `scripts/create_geo_import_template.py` 生成。

表格支持 `.xlsx/.xls/.csv`，文件上限 5 MB、20 个工作表、合计1000个非空行、50列、每单元格2000字符，解析JSON上限180000字节；超过限制明确报错，不静默丢弃。原始文本和坐标发送到服务端并按模型所选只读工具提供给已配置的 AI 模型；只在本次请求内处理工作簿，不落盘、不运行模型生成代码、不自动访问表内链接。检索是工作簿内字面匹配，检索词、读取范围与公司/业务语义由模型决定。每次最多24个动作、总模型时间预算125秒；可能仍因服务商延迟、信息不明确或超出预算返回需重试提示。工具轨迹记录实际动作与校验结果，不展示模型隐藏推理。主体及文章URL必须有已读单元格支持，证据逐字校验；事实归属仍需用户在预览中确认。仅公司名允许导入，业务与监测字段留空并提示补充。

实现继续使用开源 [SheetJS CE](https://github.com/SheetJS/sheetjs)（项目现有 `@e965/xlsx` 0.20.3）读取文件格式，参考 [SheetAgent](https://github.com/cybisolated/SheetAgent) 的模型规划/检索思路；未引入外部 Agent 服务或执行器、未复制其代码。模型驱动的 JSON 动作循环复用现有 Chat/Responses 客户端和同源认证桥。

现有 Python 虚拟环境包含 Playwright，需安装 Google Chrome。

```powershell
# MOCK：所有API在浏览器端被拦截，不发送真实采集请求。
.\services\geo-monitor\.venv\Scripts\python.exe deploy/browser-smoke.py --base http://127.0.0.1:3010 --mock
# REAL UI：实际部署网页只读布局核对，不提交监测任务。
.\services\geo-monitor\.venv\Scripts\python.exe deploy/browser-smoke.py --base http://192.168.31.34:3010
# REAL UI 登录后检查设置：令牌文件仅在本机读取，内容不输出。
.\services\geo-monitor\.venv\Scripts\python.exe deploy/browser-smoke.py --base http://192.168.31.34:3010 --token-file <本地令牌文件>
# 可选保存截图：追加 --screenshot <输出PNG路径>
```

Mock 验收检查默认项目设置、五平台选择、设置中的登录/模型配置和无独立 GEO Monitor tab。通过真实按钮提交提示词，精确验证 brand/questions/articles/engines，使用 DeepSeek+千问子集验证选择传递；标记 MOCK 的结果进入回答列表和可见度分析。输出中的 mock 数据不构成真实平台与模型验收。

`verify.py` 在服务器从 env 本地读取令牌，检查 access/status/jobs/model/platforms；不输出令牌。`remote-smoke.py` 位于 browser 容器内使用 8091，启动千问远程授权、获取截图、发送 Escape 并取消；这是有会话副作用的远程授权生命周期检查。`browser-smoke.py` 的只读模式不启动此检查。

真实五平台采集验收还需平台登录、配置可用判定模型、运行明确的品牌/文章/问题并检查服务端报告中的原始回答与AI引用证据。健康检查、mock UI测试、远程授权截图通过分别记录。

```sh
# 状态/日志（替换为实际使用的release）
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261105-mainflow/deploy/compose.yml ps
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f /opt/geo-aeo-tracker/releases/20261105-mainflow/deploy/compose.yml logs --tail=80
```

PNG报告需要同时更新web、monitor、browser三个镜像：browser新增内部静态报告渲染与Noto CJK字体，需保持相同MONITOR_ADMIN_TOKEN和browser-data卷。渲染不使用平台登录会话，也不访问外部资源。更新服务前备份SQLite与当前镜像，并保留客户轮询题库、计划、信源及历史报告。


2026-12-08 AI口碑归档修复：本次更新 monitor 镜像，前端读取契约保持兼容。部署前在线备份 SQLite；补回真实备份中的缺失标注时仅合并同账号/租户/品牌的记录，不覆盖当前已存在的记录或旧版同步检查点。详情见 [AI口碑本地归档](../docs/sentiment-archive.md)。
