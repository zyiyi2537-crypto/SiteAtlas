# main 自动部署（P1，2026-12-18）

## 链路

```
push main（console/src/library/visual-review-service 变更）
  -> GitHub Actions main-auto-deploy：跑控制台+P1 测试
  -> 构建并推送不可变镜像 tag：siteatlas-console:sha-<commit>
                                 siteatlas-visual-review:sha-<commit>
  -> SSH 到服务器：git pull --ff-only && sh ops/deploy-pull.sh sha-<commit>
       -> 经 ghcr.dockerproxy.net 镜像 pull 两个镜像
       -> console/deploy/redeploy.sh 换容器 + 健康检查（console /healthz
          + visual-review /healthz）
       -> 成功：把该 tag 记为 last-good
          （/var/lib/siteatlas-deploy/last-good.env，0600）
       -> 失败：自动用 last-good 镜像重新 redeploy 回滚，workflow 红灯，
          绝不把失败部署报成成功
```

服务器永不编译（1.8 GiB 主机，历史 OOM 教训）；密钥只在
`/etc/siteatlas/console.env`（0600）经 `--env-file` 注入，不进镜像/仓库/日志。

## 启用前置（一次性，人工）

未配置 Secrets 时 workflow 只构建镜像、部署步骤明确跳过并告警，不假装已部署。
在 GitHub 仓库 Settings → Secrets 配置：

| Secret | 说明 |
|---|---|
| `DEPLOY_SSH_HOST` | 服务器地址（建议 Tailscale IP） |
| `DEPLOY_SSH_USER` | 部署用户（需 docker 权限；建议专用受限账号） |
| `DEPLOY_SSH_KEY` | 专用部署私钥（勿用个人主密钥，可随时吊销） |
| `DEPLOY_REPO_DIR` | 服务器上仓库目录（含 `ops/deploy-pull.sh`） |

另建议给 `production` Environment 开 required reviewers，部署前人工确认一次。

## 手动部署 / 回滚

```sh
# 部署指定版本（服务器上执行）
sh ops/deploy-pull.sh sha-<commit>
# 回滚到任意历史版本：部署旧 tag 即可（同样走健康检查）
sh ops/deploy-pull.sh sha-<旧commit>
# 只看计划不执行
SITEATLAS_DEPLOY_DRY_RUN=1 sh ops/deploy-pull.sh sha-<commit>
```

## 验证状态（如实）

- `ops/deploy-pull.sh` 的 pull/健康失败回滚/last-good 记录逻辑有
  stub 测试覆盖（`test/deploy-pull.test.js`：假 docker + 假 redeploy）。
- 真实服务器部署未在本分支验证：需配置上述 Secrets 后由 workflow
  首次运行验证；在此之前生产仍走人工 redeploy。
