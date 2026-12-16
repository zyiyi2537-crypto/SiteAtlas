# GEO/AEO Tracker — 五平台品牌监测服务器

可自行部署的 Next.js Web 界面、Python 任务服务与浏览器采集服务源代码。监测 DeepSeek、豆包、元宝、文心一言和千问的真实网页回答，使用独立配置的 AI 判定模型核验品牌提及与文章引用。

## 主流程

1. 在「系统设置」配置数据接口 OpenAPI；判定模型也在此统一管理，供所有工作区共用。平台登录入口已关闭。
2. 左上角「新增品牌 / 工作区」检查品牌额度并创建独立工作区，成功后进入「监测问题」。已有品牌选择后打开对应工作区；当前客户的数据不会被改绑或复制。
3. 在「监测问题」整段粘贴或上传现有 Excel/CSV/TXT，让 AI 提取原问题、自动分类，预览后批量导入客户题库。配置共享预算和平台后选择「AI智能分配」，启用全局轮换与客户参与；系统按覆盖情况建议优先级、按共享积分自动计算份额，新增或暂停客户后重算。已有每日计划仍可管理。详见 [轮换监测说明](docs/question-rotation.md)。
4. 「项目设置」维护当前品牌资料。「自有文章」支持AI识别发布清单及Excel/CSV/TXT中的标题和链接，预览确认后保存；「自有域名」可添加官网/博客规则，按已同步引用自动识别并登记匹配文章。创建其他客户始终使用左上角工作区菜单。
5. 首页为「数据大盘」，其他栏目查看可见度、口碑、引用来源和检测记录，并在「导出报告」生成报告。

品牌工作区资料保存在浏览器 IndexedDB；轮换题库、监测任务、OpenAPI 密钥、判定配置与报告保存在服务器。升级保留原工作区和后台任务。旧版本地采集接口及数据仍保留用于兼容，当前 OpenAPI 监测不依赖本平台登录各 AI 网站。

「监测问题」顶部的品牌监测总开关可一键停止当前品牌：阻止新检测，取消未提交的排队任务，并分批停用已存在的轮换和每日监测计划。页面显示停用进度与错误，后台重启后继续核对；题库、文章、证据和报告保留，其他品牌不受影响。重新允许后按原轮换设置调度，已停用的每日计划需手动开启。已开始的采集可能继续返回，已消耗积分不会退回。

## 部署

现有 Linux 内网部署使用三容器 Compose，仅发布 Web 端口，Python 服务保持在 Docker 私网。完整命令、环境配置、升级与验收步骤见 [部署说明](deploy/README.md)。该环境复用现有 Python / 浏览器基础镜像；迁移到新主机时需先准备这些镜像。

```sh
docker compose -p geo-aeo --env-file /opt/geo-aeo-tracker/.env -f deploy/compose.yml up -d --build
```

配置来源见 [.env.example](.env.example)。GEO 主流程需要 `GEO_MONITOR_URL`、`GEO_BROWSER_URL`、匹配服务端的 JWT / admin secret、正确的 `GEO_MONITOR_PUBLIC_ORIGIN` 和 `GEO_MONITOR_ACCESS_TOKEN`。Compose 默认启用访问令牌保护；只有明确设置 `GEO_MONITOR_ACCESS_MODE=open` 才会关闭网页令牌校验，应仅用于可信的隔离内网。同源检查、内部 JWT / admin 认证持续生效。请将 Python 服务留在私网，密钥与会话数据留在服务器。

当前采用单运营身份，共享数据接口与判定配置；品牌工作区提供数据范围隔离，尚未实现独立客户账号与权限体系。

## 本地开发

需要 Node.js、Python 3.10+ 和 Google Chrome。

```powershell
npm install
pwsh -File scripts/start-geo-monitor.ps1 -Open
```

该脚本启动本地 Web、monitor 与 browser 服务；详细端口、持久化目录和采集组件见 [监测服务说明](services/geo-monitor/README.md)。`npm run dev` 可单独启动 Web 界面，完整监测仍需连接 Python 服务。`/demo` 为独立演示数据入口；演示数据与浏览器拦截测试均不代表真实平台采集。

## 验收

```sh
npm test
npx tsc --noEmit
npm run lint
npm run build
python deploy/browser-smoke.py --base http://127.0.0.1:3010 --mock
python deploy/browser-smoke.py --base http://192.168.31.34:3010
```

`--mock` 在浏览器拦截所有 API 请求，用标记为 MOCK 的结果验证主界面提交字段、平台子集和结果展示，不访问采集服务。无 `--mock` 模式只读核对真实页面布局，不提交任务。服务器侧 `deploy/verify.py` 验证鉴权桥和服务状态；健康检查、UI 验收与真实五平台采集验收分别记录。

仓库保留部分 Bright Data / OpenRouter 的历史 SRO、页面审计与分析路由；这些附加功能使用各自服务配置。主品牌监测路径使用上述 GEO 任务服务。

## 许可证

MIT。上游 GEO/AEO Tracker 与迁入监测组件的来源、许可证信息保留在仓库中。

### GEO图片报告

“导出报告 → 生成报告”提供快照型（所选日期）与趋势型（15/30/60/90/180天）PNG长图，历史报告可重复下载。趋势按至少15天的区间汇总，同一本地问题ID与同一APP/网页平台有两期样本才计算变化；未抽中、未完成或缺少判定的回答不算未提及。报告使用已有检测数据，不启动新的监测。内部渲染依赖browser服务的Chromium及Noto CJK字体，访问由服务令牌保护，客户不能提交任意HTML或URL。

报告仓库按生成日期分组，支持全部/快照/趋势筛选，列表展示归档口碑健康分、提及率/前三率/首位率/SOV及问题与平台覆盖。生成后先打开预览，支持适应宽度和缩放，再按需下载PNG；历史报告也可直接预览。摘要、预览和导出均取自该报告的冻结数据，不随当前大盘变化。
