# burn8 worker C：生产部署可验证性（2026-12-23）

> 结论先行：部署链此前**无法证明线上跑的是哪个 build**（healthz 无 releaseId、
> 11 项 unverifiable），且 wildcard nginx 配置（含 HSTS）**没有同步路径**。
> 本分支补齐四件事：releaseId 自动注入、nginx 同步随部署生效、探针作部署
> 门禁（fail 回滚 / unverifiable 红灯不假 pass）、last-good 语义收紧。
> **未部署**（本轮禁止 deploy，集成负责人负责）；部署后复跑探针的预期见 §4。

## 1. 部署链现状（审计，2026-12-23 00:1x 基线 main 0466d1f）

- 控制台链：push main → `main-auto-deploy.yml` 构建不可变镜像
  `sha-<commit>` → SSH 服务器 `git pull --ff-only && ops/deploy-pull.sh
  sha-<commit>` → pull 镜像 → `console/deploy/redeploy.sh` 换容器 +
  本地健康检查 → 成功记 last-good，失败回滚 last-good。
- 官网链（手动）：`ops/deploy-web.sh <tarball>` 同步
  `official-site/deploy/nginx-atcode-{next,legacy}.conf` 到
  `/var/www/atcode-web/conf/`（幂等、备份、nginx -t、reload、回滚）。
  仓库 conf 已含 HSTS；线上缺 HSTS 说明服务器 conf 不是仓库当前版
  （未随最近部署同步，或 active 指向旧 conf）——部署后探针复核。
- 缺口实测（集成负责人探针）：pass 14/27、fail 0、warn 2（官网+控制台
  缺 HSTS）、unverifiable 11（线上旧 build healthz 无 gates/releaseId）。
- 三个结构性缺口：① 没人设置 `SITEATLAS_RELEASE_ID`（healthz 代码已支持）；
  ② `console/deploy/nginx-wildcard.conf` 按 WILDCARD.md 手工装到
  `/etc/nginx/conf.d/wildcard.conf` 后无任何同步路径；③ 部署成功只看
  本地 healthz 200，陈旧容器/门禁未配/配置未生效都报成功。

## 2. 改动

### 2.1 releaseId 自动注入（不靠人工 env）
- `ops/deploy-pull.sh`：把 `SITEATLAS_RELEASE_ID=$TAG` 显式传给 redeploy
  （含回滚时传回滚目标 tag）。tag 白名单校验；**拒绝 `latest`**（mutable
  身份证明不了 build），紧急 override `SITEATLAS_ALLOW_MUTABLE_TAG=1`。
- `console/deploy/redeploy.sh`：docker run 在 `--env-file` **之后**加
  `-e SITEATLAS_RELEASE_ID=...`（覆盖 env 文件里可能残留的旧值）；手动跑
  时从 `CONSOLE_IMAGE` tag 后缀派生，`latest`/无 tag/digest-only 拒绝
  （exit 2，override 同上）。健康检查升级：`/healthz` 必须**精确**回
  本次 releaseId（受限字符集精确比较），陈旧容器 200 = 部署失败。
- workflow 镜像加 OCI `org.opencontainers.image.revision` label；
  deploy-pull 记录两镜像 digest 到日志（tag 本身不是内容证明）。

### 2.2 nginx 配置随部署生效
- 新 `ops/sync-nginx.sh`：`console/deploy/nginx-wildcard.conf` →
  `/etc/nginx/conf.d/wildcard.conf`。cmp 相同 = no-op 不 reload（幂等）；
  不同 = 备份 `.bak-<stamp>` + tmp/mv 原子替换 + `nginx -t`，失败恢复
  旧 conf 且不 reload 坏配置；reload 失败同样恢复。`--restore
  <backup|none>` 供跨组件回滚。目的地/命令 env 可覆盖（stub 测试），
  命令直接 exec 不 eval。
- `deploy-pull.sh` 在换容器**之前**调用同步：同步失败中止部署（旧容器+
  旧配置继续服务）；后续 redeploy/探针失败时回滚**同时恢复 nginx**。
  `SITEATLAS_SYNC_NGINX=0` 紧急跳过（大声告警，部署不算完整）；
  同步脚本缺失 = fail closed。
- 官网 conf 已由 deploy-web.sh 同步，不重复管理（见 §5 未验证项）。

### 2.3 探针作部署门禁
- 探针小改（`scripts/prod-readiness-probe.mjs`，仍只读 GET/HEAD+TLS）：
  `--expect-release <id>` 使 deploy-identity 成为 blocker（缺失/不一致
  = fail，证明期望 build 真正在服务）；退出码拆分 **0 ready / 1 blocker
  fail（实测坏）/ 3 unverifiable blocker（未证明）/ 2 用法错**（原 1
  含 unverifiable，monitor 尚未接探针，语义变更在此记录）；
  `--unreachable-as-unverifiable` 供服务器侧运行（hairpin 使公网名不可达
  ≠ 生产故障；HTTP 状态失败仍 fail；外部运行禁用此 flag）。
- `deploy-pull.sh` 本地健康通过后跑探针 `--expect-release $TAG`：
  - exit 0 → 记 ACTIVE + LAST_GOOD，exit 0；
  - exit 1 → 等 drain 重试一次，仍 fail → 回滚容器+nginx，exit 1；
  - exit 3 / 探针跑不起来（无 node 等）→ 记 ACTIVE（**不提升
    LAST_GOOD**），exit 3 红灯「已部署未验证就绪」，绝不假 pass；
  - `SITEATLAS_PROBE_GATE=warn` 降 unverifiable 为 exit 0+告警；
    `=off` 跳过（verdict=skipped，同样不提升 LAST_GOOD）。
- workflow 部署后在 runner 上再跑外部视角探针 `--expect-release`
  （secrets 未配则跳过；SSH 步 exit 3 时仍跑，外部 verdict 留痕）。
  paths 增加 `ops/sync-nginx.sh`、`console/deploy/nginx-wildcard.conf`
  （只改 conf 也触发）；探针脚本变更不触发应用重部署。

### 2.4 last-good / 回滚保持并收紧
- state 分 **ACTIVE_***（实际在跑，可能未验证）与 **LAST_GOOD_***
  （最近一次探针 exit 0 的版本）。unverifiable 部署不覆盖回滚目标。
  回滚优先 LAST_GOOD，否则上一 ACTIVE（日志标注未验证）。
- state 文件严格解析（已知 key + 值白名单），**不再 source**（注入面）；
  原子写 + 0600。部署互斥 flock（手动与 CI 并发都挡）。
- repo HEAD 与镜像 commit 不一致时大声 WARN（脚本/conf 来自 HEAD、
  镜像来自 CI，漂移可见不静默）。

## 3. 测试

- `test/deploy-verify.test.js`（27 项，stub docker/curl/nginx/probe +
  本地 stub HTTP 表面跑真探针）：releaseId 注入与探针参数、unverifiable
  exit 3 且不提升 last-good、gate warn/off 标注、probe fail 回滚容器+
  nginx、探针缺失不假 pass、latest/非法 tag 拒绝、state 注入惰性、
  nginx 同步幂等/校验失败恢复/reload 失败恢复/restore none、redeploy
  `-e` 覆盖 stale env、healthz releaseId 不符判失败、探针
  `--expect-release` 匹配 exit 3 / 不匹配 exit 1。
- `test/deploy-pull.test.js`（5 项，fixture 更新为探针 pass stub）+
  `test/prod-readiness.test.js`（4 项）全过。

## 4. 部署后复跑探针的预期

集成负责人合并并部署（console 镜像 + 本链）后，
`node scripts/prod-readiness-probe.mjs --expect-release sha-<commit>`：

- `deploy-identity`：unverifiable → **pass**（releaseId = 部署 tag）；
- gates 10 项：unverifiable → pass/fail 实测（哪道门禁没配直接可见，
  fail 按 detail 修服务器 env 后复跑——配置修复不需重部署镜像，
  但需 redeploy 容器读新 env）；
- HSTS warn：官网侧取决于 deploy-web 是否已同步新 conf 并 reload；
  控制台/wildcard 侧随 deploy-pull 的 sync-nginx 生效。两 warn 应消失，
  若官网仍缺 HSTS，先查 `/var/www/atcode-web/conf/` 与 active 软链；
- 预期 verdict：门禁全配 → ready（exit 0）；有门禁未配 → not-ready
  exit 1（实测 fail）或 3（仍有 unverifiable），按报告逐项关。

## 4.1 事故实测（2026-12-23 集成负责人部署 main sha-4dca5fd）

服务器 `~/redeploy.sh` 以 koda 用户运行时，`[ -f
/etc/siteatlas/console.env ]` 因 `/etc/siteatlas` 是 root 0700 而为假，
旧脚本 WARN 后**无 env-file 启动容器**——门禁全 not_configured，差点
打坏生产。集成负责人用 sudo docker 带 `--env-file` +
`-e SITEATLAS_RELEASE_ID=sha-4dca5fd` 重建恢复（releaseId 注入路径
实测可行）。恢复后探针：**pass 22/27、fail 1（notify 未配置，待用户
选通道）、warn 4（HSTS×2、GEO demo、custom-domain off）、
unverifiable 0**——gates/releaseId 已从不可验证变实测，§4 预期成立；
HSTS warn 仍在（官网+控制台 conf 尚未同步到含 HSTS 版，见 §5.3）。

本分支针对该事故模式的修复（`console/deploy/redeploy.sh`）：
- env 文件缺失/非普通文件/不可读 → **fail-closed**：在 pull/rm/run
  之前 exit 2 拒绝，绝不无 env 启动，无 override 开关；错误信息区分
  缺失与不可读（后者提示 root 运行方式）。
- docker 预检（`$DOCKER info`）同样在动容器前；`SITEATLAS_DOCKER_CMD`
  支持 sudo-docker wrapper。手动 root 运行须
  `sudo env CONSOLE_IMAGE=... VISUAL_IMAGE=... sh console/deploy/redeploy.sh`
  （裸 `sudo sh` 会丢镜像 env 变量）；服务器上 `~/redeploy.sh` 是旧
  副本，应改用仓库内脚本，避免再跑无 fail-closed 的旧版。
- stub 测试覆盖：env 缺失拒绝且零 docker rm/run/pull、env 非普通
  文件拒绝、DOCKER_CMD wrapper 路径、docker 不可达拒绝。

## 5. 仍需运营者/集成确认项

1. 服务器是否有 node（探针服务器侧运行前提）；没有则服务器侧 verdict
   恒 unverifiable（exit 3），靠 CI 外部探针给 verdict——或装 node。
2. 服务器 nginx 实际布局：wildcard conf 目的地是否确为
   `/etc/nginx/conf.d/wildcard.conf`、deploy 用户是否有写权限 +
   `nginx -t`/reload 权限（redeploy 以 root 跑；deploy-pull 若非 root，
   需 `NGINX_TEST_CMD`/`NGINX_RELOAD_CMD` 指向 sudo wrapper，并确认
   sudoers 允许）。首次部署前建议服务器上手动
   `sh ops/sync-nginx.sh` 干跑一次看输出。
3. 官网 HSTS：确认最近一次 deploy-web 已同步含 HSTS 的 conf 且 active
   指向 next；否则重跑 deploy-web 或手动同步 conf + reload。
4. 行为变更（有意）：`deploy-pull.sh latest` 与裸跑 `redeploy.sh`
   （默认 latest 镜像）现在会被拒绝——手动部署请用 sha tag，
   紧急 override 见 §2.1。`docs/AUTO-DEPLOY.md` 与
   `docs/PROD-READINESS.md` 的旧语义（last-good 记录条件、探针退出码）
   需集成时同步更新（不在本 worker 文件所有权内）。
5. state 文件格式升级：旧 state 只有 LAST_GOOD_*，新解析兼容
   （ACTIVE 为空，首次部署后补齐）；旧 `LAST_GOOD_AT` 键被忽略。

## 6. Astra 评审采纳记录（gpt-6.3-astra max streaming，2 次）

设计评审采纳：拒 latest/日期后缀、ACTIVE 与 LAST_GOOD 分离
（unverifiable 不提升回滚目标）、state 不 source 严格解析、nginx
跨组件回滚（同步成功后应用失败须恢复 conf）、服务器探针 hairpin
风险（→ `--unreachable-as-unverifiable` + 本地 releaseId 硬校验 +
CI 外部探针）、workflow paths 补 conf 源文件、部署互斥锁、镜像
digest 记录、deploy-web HSTS warn 不做（探针才是门禁，避免分散判断）。

未采纳（记录分歧）：① 服务器 checkout 精确 commit 工作树——detached
HEAD + 恢复脆弱性，改为 HEAD≠tag 时 WARN + concurrency 组 +
ff-only pull 约束漂移；② 探针 deploy profile 只 gate 子集——
`--unreachable-as-unverifiable` + 一次 drain 重试已覆盖主要误回滚源，
全量 blocker fail 回滚保持「实测坏就回滚」的简单语义；③ 外部 CI
探针触发远程回滚的候选/commit 两阶段——复杂度高，服务器侧门禁已能
回滚，CI 探针定位为外部 verdict 留痕。

diff 评审采纳并已修复（附回归测试）：镜像 pull 失败时恢复已同步的
nginx；`sync-nginx --restore` 错误传播（if 上下文 set -e 被抑制）；
回滚用缓存镜像（`SITEATLAS_SKIP_PULL`，仓库故障不挡回滚）；state
锁后重读防并发覆盖；残缺回滚记录不使用（防空引用默认 latest 冒充
旧 release）；探针重试 unverifiable 不清除已观察的 blocker FAIL；
紧急 latest 不晋升 LAST_GOOD；显式 releaseId 与镜像 tag 不符拒绝
（防 latest 冒充 sha）；digest 引用解析顺序；healthz 校验加超时与
ok/service 形状；TLS 协议错误（对端非 TLS）不降级为 unverifiable；
nginx 备份路径含空格可解析；旧 state 的 last-good 标注 legacy
（仅本地健康、非探针验证，`STATE_SCHEMA=2` 区分）；无回滚目标时
state 如实记 failed candidate。

diff 评审未采纳/残留（记录）：① 回滚到 LAST_GOOD 镜像 + 恢复部署前
nginx 时，镜像+conf 组合未曾整对通过探针（已加 WARN；conf 变更以
HSTS 类向后兼容为主，整对追踪留待后续）；② CI 外部探针与服务器
state 无闭环（外部 fail 不撤销已晋升 LAST_GOOD、外部 pass 不清除
SSH exit 3）——两阶段候选/commit 复杂度高，服务器侧门禁已可回滚，
CI 探针为外部 verdict 留痕，集成时若要闭环需单独设计；③ sync
unchanged 只证明磁盘文件相同、不证明运行中配置已 reload（上次在
install 后 reload 前被杀的场景靠下次 conf 变更或手动 reload 收敛，
探针 HSTS warn 可见）。
