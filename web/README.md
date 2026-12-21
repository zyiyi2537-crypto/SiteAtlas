# 衡图 SiteAtlas · Web

官网与控制台共用的 Next.js 前端工程。

采用 Next.js App Router、TypeScript、Tailwind CSS 4 和 shadcn 本地组件体系。生产环境使用静态导出，由 nginx 提供静态文件，现有 Node 控制台后端继续负责业务与数据。

**生产服务器不执行前端编译，不运行 Next.js 服务进程。**

## 1. 迁移基线

| 项目 | 当前约定 |
| --- | --- |
| 迁移分支 | `feat/next-migration-20261220` |
| 基线提交 | `main` / `d56eee2` |
| 前端工程 | `web/` |
| 旧官网 | `official-site/public/` |
| 旧控制台后端 | `console/server.mjs` |
| 生产后端地址 | `127.0.0.1:3330` |
| 导出目录 | `web/out/` |
| 生产静态服务 | nginx |
| 构建位置 | 开发机或 CI |
| 回滚方式 | nginx 切回旧官网及旧控制台前端 |

完整迁移方案见 [`../docs/next-migration-plan.md`](../docs/next-migration-plan.md)。

第三方组件来源与许可证约束见 [`SOURCES.md`](./SOURCES.md)。

## 2. 技术栈

| 技术 | 基线版本或用途 |
| --- | --- |
| Next.js | `16.5.3`，App Router、静态导出 |
| React | `19.3.1` |
| TypeScript | Strict 模式 |
| Tailwind CSS | `4.3.5` |
| `@tailwindcss/postcss` | Tailwind CSS 4 构建集成 |
| Motion | `15.0.3` |
| Lucide React | `1.94` 系列，界面图标 |
| Base UI React | `1.10` 系列，Cult UI 依赖 |
| shadcn/ui | 本地可维护组件体系 |
| Motion Primitives | 文案与视口入场动效 |
| Cult UI | 重点按钮与局部交互卡片 |
| Libraries.dev | 细边动效、任务进行中状态反馈 |

精确安装版本以 `package.json` 和 `package-lock.json` 为准。

## 3. 当前阶段范围

### 阶段 1：官网首页与控制台入口

| 路由 | 当前实现 |
| --- | --- |
| `/` | Next.js 新官网首页 |
| `/console/` | Next.js 登录、会话检查、项目列表 |
| `/api/` | 原控制台后端，nginx 同源代理 |
| `/sites/` | 原控制台后端，nginx 同源代理 |

首页保留并吸收原 hero2 全屏沉浸式 Hero、背景视频、控制台截图与核心文案。

控制台阶段 1 使用真实 API，不插入虚构项目，不模拟登录成功。

### 阶段 2：官网子页

以下页面逐个迁入 Next.js。在相应页面迁移完成之前，生产 nginx 继续提供旧静态内容。

| 路由 | 页面 |
| --- | --- |
| `/capabilities` | 能力 |
| `/styles` | 风格 |
| `/industries` | 行业 |
| `/process` | 流程 |
| `/compare` | 对比 |
| `/packages` | 服务包 |
| `/faq` | FAQ |
| `/geo` | GEO |

阶段 1 的 `next dev` 不自动提供旧站子页。若需要验收完整导航，使用新旧站并行的 nginx 测试环境。

### 后续控制台迁移

注册、项目详情、材料上传、生成任务、审核、发布、CMS 和 AI 助手等业务按后续迁移阶段逐步接入。

在对应功能通过验收之前，不删除旧控制台前端，不将未完成的控制台入口作为完整业务替代品。

## 4. 工程目录

```text
web/
├── app/
│   ├── console/
│   │   └── page.tsx
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── components/
│   ├── motion-primitives/
│   │   ├── in-view.tsx
│   │   └── text-effect.tsx
│   ├── ui/
│   │   ├── badge.tsx
│   │   ├── button.tsx
│   │   ├── card.tsx
│   │   ├── halo-button.tsx
│   │   ├── input.tsx
│   │   └── shift-card.tsx
│   └── site-header.tsx
├── lib/
│   ├── api.ts
│   └── utils.ts
├── public/
│   ├── favicon.svg
│   ├── hero.mp4
│   ├── hero-poster.jpg
│   ├── lanfeng-shot.webp
│   └── workbench-shot.webp
├── components.json
├── next.config.ts
├── package.json
├── package-lock.json
├── SOURCES.md
└── README.md
```

## 5. 开发环境

建议开发机和 CI 使用相同的 Node.js 22 LTS 版本及匹配的 npm 版本。如仓库另有明确的 Node.js 版本约束，以仓库配置为准。

检查环境：

```bash
node --version
npm --version
```

以下前端命令均在 `web/` 目录执行。

### 5.1 安装依赖

首次进入工程：

```bash
cd web
npm ci
```

如果工程初始化时尚未生成 `package-lock.json`，仅在开发机执行一次：

```bash
npm install
```

随后提交锁文件，CI 统一使用 `npm ci`。

不要在生产服务器执行上述安装命令。

### 5.2 启动开发服务器

```bash
npm run dev
```

默认地址：

```text
http://localhost:3000/
http://localhost:3000/console/
```

直接访问 Next.js 开发端口可以检查页面样式，但不会自动获得旧后端 API。

控制台真实登录与项目列表联调需要同源代理。

## 6. 本地同源联调

### 6.1 请求路径

```text
浏览器
  │
  └── http://localhost:8080
        │
        ├── /api/*    → 旧控制台后端 :3330
        ├── /sites/*  → 旧控制台后端 :3330
        └── 其他路径   → Next.js 开发服务器 :3000
```

使用已有测试环境的控制台后端及测试数据，保持原有会话、CSRF 和租户隔离配置。

不要为前端联调关闭后端身份验证、CSRF 校验或租户隔离。

### 6.2 本地 nginx 示例

以下示例仅用于本机开发，假设 Next.js 监听 `127.0.0.1:3000`，旧后端监听 `127.0.0.1:3330`。

放入 nginx 的 `http` 配置上下文，或由该上下文包含的独立配置文件：

```nginx
map $http_upgrade $siteatlas_connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 127.0.0.1:8080;
    server_name localhost;

    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $siteatlas_connection_upgrade;

    location ^~ /api/ {
        proxy_pass http://127.0.0.1:3330;
        proxy_cache off;
    }

    location ^~ /sites/ {
        proxy_pass http://127.0.0.1:3330;
        proxy_cache off;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
    }
}
```

启动后，从同一个来源访问：

```text
http://localhost:8080/
http://localhost:8080/console/
```

注意：

- `proxy_pass` 的上游地址末尾不加 `/`，保留原请求路径。
- 使用同一个浏览器来源完成登录、会话检查和项目读取。
- 不在前端硬编码生产域名或后端端口。
- 如果后端会话要求 HTTPS 或 Secure Cookie，应使用匹配的 HTTPS 测试环境。
- 不通过放宽生产 Cookie 策略解决本地联调问题。
- 本地配置中的开发服务器代理及 HMR 配置不进入生产环境。

## 7. API 对接

所有控制台业务请求统一调用 `lib/api.ts` 的 `api()`。

页面不自行读写会话 Cookie，不重复实现 CSRF Token 存储，不向浏览器持久化存储写入密码或会话凭据。

### 7.1 阶段 1 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/auth/me` | 检查当前用户及会话状态 |
| POST | `/api/auth/login` | 邮箱、密码登录 |
| GET | `/api/projects` | 获取当前账号可访问的项目 |

登录请求使用 JSON：

```json
{
  "email": "<用户输入的邮箱>",
  "password": "<用户输入的密码>"
}
```

当前页面按 `api(path, RequestInit)` 方式传递请求参数，JSON 请求体由页面序列化一次。

登录字段须在合并前与旧控制台 `app.js` 核对。注册字段尚未完成复核，因此阶段 1 不调用注册接口。

### 7.2 会话流程

```text
访问 /console/
    │
    └── GET /api/auth/me
          │
          ├── 401：显示登录表单
          │           │
          │           └── POST /api/auth/login
          │                 │
          │                 └── GET /api/auth/me
          │
          └── 已登录
                │
                └── GET /api/projects
                      │
                      ├── 成功：项目列表或空状态
                      ├── 401：返回登录表单
                      └── 失败：中文错误提示及重试
```

`lib/api.ts` 负责同源 Cookie 请求及 CSRF Token 的自动捕获与传递。

前端仅展示后端返回的项目，不自行决定租户权限，不以客户端存储的组织或用户标识代替后端授权。

### 7.3 项目状态

| 后端状态 | 界面标签 |
| --- | --- |
| `draft` | 待完善 |
| `generating` | 生成中 |
| `ready` | 待审核 |
| `confirmed` | 已确认 |
| `rejected` | 需修改 |
| `published` | 已发布 |

未知状态显示“状态未知”，不推断为已完成或已发布。

`generating` 使用 `ThinkingOrb` 提供进行中反馈。关闭动态效果后保留文字标签。

阶段 1 支持手动刷新项目列表，不伪造生成进度，不引入未确认契约的轮询接口。

## 8. 设计与组件约定

### 8.1 Variant A

设计令牌统一维护在 `app/globals.css`。

| 令牌 | 基线 |
| --- | --- |
| `--background` | `#f5f5f7` |
| `--foreground` | `#1d1d1f` |
| `--muted-foreground` | `#6e6e73` |
| `--primary` | `#0071e3` |
| `--border` | `#d2d2d7` |
| `--radius` | `1rem` |

约定：

- 毛玻璃仅用于悬浮功能层，例如顶部导航。
- 内容卡片使用纯白背景、发丝边框和克制的阴影。
- 优先使用共享设计令牌，不为单个页面复制整组色值。
- 状态色可使用语义明确的浅色背景与深色文字。
- 官网和控制台共享 `Button`、`Card`、`Input`、`Badge`。
- 交互组件应保留键盘焦点样式。
- 移动端不依赖悬停操作。
- 尊重 `prefers-reduced-motion`。

### 8.2 首页与业务事实

- 保留全屏沉浸 Hero 和浅色等高线背景视频。
- 视频资源使用 `/hero.mp4` 和 `/hero-poster.jpg`。
- 控制台截图使用 `/workbench-shot.webp`，标注示意界面及演示站数据。
- GEO 平台展示必须注明演示数据与接口预留状态。
- GEO 开通前不收费，不承诺排名。
- 岚峰是虚构演示站，不是客户案例。
- 不编造客户数量、建站数量、转化率或其他业务数字。
- 服务包价格未确定前不展示价格。

## 9. 类型检查与生产构建

### 9.1 类型检查

```bash
npx tsc --noEmit
```

不得以关闭 Strict 模式、设置 `ignoreBuildErrors` 或批量跳过类型检查的方式通过构建。

### 9.2 静态导出

```bash
npm run build
```

`next.config.ts` 的关键配置为：

```ts
{
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
}
```

Next.js 构建完成后直接生成静态产物：

```text
out/
├── index.html
├── console/
│   └── index.html
├── _next/
│   └── static/
├── hero.mp4
├── hero-poster.jpg
├── favicon.svg
├── lanfeng-shot.webp
├── workbench-shot.webp
└── 其他 Next.js 静态导出文件
```

部署时必须保留整个 `out/`，包括 Next.js 生成的页面数据文件，不只复制 HTML、CSS 和 JavaScript。

不额外执行 `next export`，不使用 `next start` 提供生产服务。

### 9.3 静态导出限制

不得在当前前端工程引入依赖 Next.js 运行时的能力：

- 需要运行时服务器的业务 API Route。
- Server Actions。
- 依赖服务端实时 Cookie 或请求头的页面渲染。
- 需要 Next.js 图片优化服务器的资源地址。
- 依赖 Next.js 运行时的代理和重写。
- 不能在构建期确定路径的动态页面，除非另有经过验收的静态导出方案。

个人会话、项目列表和任务状态在客户端运行时获取。

所有浏览器交互组件必须正确声明 `"use client"`，并避免在静态预渲染期间直接读取 `window`、`document` 或浏览器存储。

## 10. 静态产物本地预览

构建完成后，可在 `web/` 目录临时启动静态文件服务器：

```bash
python3 -m http.server 4173 --bind 127.0.0.1 --directory out
```

访问：

```text
http://127.0.0.1:4173/
http://127.0.0.1:4173/console/
```

该方式用于检查静态资源和页面导出，不提供控制台后端。

如需验证真实登录，将第 6 节本地 nginx 示例中的前端上游从 `3000` 改为 `4173`，继续通过同源地址访问。

## 11. CI 构建与制品

生产服务器约 1.8 GiB 内存。前端构建固定在 CI 完成，服务器只拉取已构建制品。

### 11.1 CI 示例命令

以下命令从仓库根目录执行，适用于 Linux CI：

```bash
set -eu

RELEASE_ID="$(git rev-parse --short=12 HEAD)"

cd web

npm ci
npm run build
npx tsc --noEmit

for file in \
  index.html \
  console/index.html \
  hero.mp4 \
  hero-poster.jpg \
  favicon.svg \
  lanfeng-shot.webp \
  workbench-shot.webp
do
  test -s "out/$file"
done

test -d out/_next/static

ARTIFACT="siteatlas-web-${RELEASE_ID}.tar.gz"

tar -czf "../${ARTIFACT}" out

cd ..

sha256sum "${ARTIFACT}" > "${ARTIFACT}.sha256"

printf 'Release: %s\n' "${RELEASE_ID}"
printf 'Artifact: %s\n' "${ARTIFACT}"
```

CI 发布制品：

```text
siteatlas-web-<commit>.tar.gz
siteatlas-web-<commit>.tar.gz.sha256
```

制品名称包含对应提交号，禁止不同构建覆盖同名正式制品。

CI 不需要业务会话、客户数据或生产数据库访问权限。

### 11.2 CI 必须通过的检查

- [ ] 锁文件安装成功。
- [ ] TypeScript Strict 检查通过。
- [ ] `next build` 成功生成静态导出。
- [ ] 首页 `index.html` 存在。
- [ ] 控制台 `console/index.html` 存在。
- [ ] Hero 视频、海报和截图资源完整。
- [ ] `_next/static/` 存在。
- [ ] 制品完整打包 `out/`。
- [ ] 制品具有可追溯的提交号。
- [ ] 制品校验文件已生成。

## 12. 生产部署

### 12.1 推荐发布目录

以下为示例目录，实际服务器路径由部署配置确定：

```text
/srv/siteatlas/
├── legacy/
│   ├── official-site/
│   │   └── public/
│   └── 旧控制台前端资源
└── next/
    ├── releases/
    │   ├── <release-id-A>/
    │   │   └── out/
    │   └── <release-id-B>/
    │       └── out/
    └── current -> releases/<release-id-B>
```

旧官网、旧控制台前端和旧控制台后端保持可用，不被新发布目录覆盖。

### 12.2 服务器发布步骤

1. 从可信 CI 制品仓拉取指定提交对应的压缩包及校验文件。
2. 校验制品完整性。
3. 解压至独立的新版本目录。
4. 检查首页、控制台及静态资源是否完整。
5. 保留当前版本目录与现有 nginx 配置。
6. 原子切换 `current` 软链接。
7. 如有 nginx 配置变更，先执行配置测试，再平滑重载。
8. 执行线上冒烟测试。

服务器端示例命令，假设制品已经拉取至当前工作目录：

```bash
set -eu

: "${RELEASE_ID:?请提供本次 CI 制品对应的发布编号}"

BASE="/srv/siteatlas/next"
RELEASE="${BASE}/releases/${RELEASE_ID}"
ARTIFACT="siteatlas-web-${RELEASE_ID}.tar.gz"

sha256sum -c "${ARTIFACT}.sha256"

mkdir -p "${BASE}/releases"

test ! -e "${RELEASE}"
mkdir "${RELEASE}"

tar -xzf "${ARTIFACT}" -C "${RELEASE}"

test -s "${RELEASE}/out/index.html"
test -s "${RELEASE}/out/console/index.html"
test -s "${RELEASE}/out/hero.mp4"
test -d "${RELEASE}/out/_next/static"

ln -s "${RELEASE}" "${BASE}/.current-${RELEASE_ID}"
mv -Tf "${BASE}/.current-${RELEASE_ID}" "${BASE}/current"
```

该示例使用 Linux 的 `mv -T`。发布编号应来自受控 CI 发布流程。

首次切换 nginx 前必须确认新目录权限允许 nginx 读取。

服务器端禁止执行：

```text
npm install
npm ci
npm run build
next build
next start
```

## 13. nginx 路由

### 13.1 固定路由约定

| 请求路径 | 处理方式 |
| --- | --- |
| `/` | 新 `out/index.html` |
| `/console` | 跳转至 `/console/` |
| `/console/` | 新 `out/console/index.html` |
| `/_next/` | 新导出的 Next.js 静态资源 |
| `/api/` | 代理旧后端 `127.0.0.1:3330` |
| `/sites/` | 代理旧后端 `127.0.0.1:3330` |
| 阶段 2 尚未迁移的官网子页 | 旧官网静态资源 |
| 其他真实静态资源 | 按发布目录及旧站兼容规则处理 |
| 不存在的资源 | 返回真实 404 |

不得使用全站 `try_files ... /index.html` 的 SPA 回退规则。该工程是多页面静态导出，不是单一 HTML 的 SPA。

### 13.2 阶段 1 参考配置

以下为现有 HTTPS `server` 内的路由示例，不是完整的生产 nginx 配置。

合并时保留原有域名、证书、安全响应头、上传限制、超时参数及后端特殊代理配置。旧站目录按服务器实际位置替换。

```nginx
root /srv/siteatlas/next/current/out;
index index.html;

# 旧后端：保留原始 URI，不剥离 /api/ 前缀。
location ^~ /api/ {
    proxy_pass http://127.0.0.1:3330;
    proxy_http_version 1.1;

    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    proxy_cache off;
}

# 旧后端：演示站、已发布站点及现有站点资源。
location ^~ /sites/ {
    proxy_pass http://127.0.0.1:3330;
    proxy_http_version 1.1;

    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    proxy_cache off;
}

location = /console {
    return 308 /console/$is_args$args;
}

location ^~ /console/ {
    try_files $uri $uri/ =404;
}

location ^~ /_next/ {
    try_files $uri =404;
}

# 阶段 1：尚未迁移的官网页面继续使用旧静态站。
# 同时兼容旧站常见的 page.html 和 page/index.html 结构。
location ~ ^/(capabilities|styles|industries|process|compare|packages|faq|geo)(?:\.html|/)?$ {
    root /srv/siteatlas/legacy/official-site/public;
    try_files /$1.html /$1/index.html =404;
}

# 新首页、公共媒体、Next.js 页面数据等。
location / {
    try_files $uri $uri/ @legacy_public;
}

# 临时兼容旧官网页面依赖的其他静态资源。
location @legacy_public {
    root /srv/siteatlas/legacy/official-site/public;
    try_files $uri =404;
}
```

使用该配置前需要核对旧站文件布局、静态资源引用及旧控制台的其他有效路径。如果旧控制台仍有未迁移的深层业务路由，应保留其现有 nginx 规则，并明确区分新入口和旧业务路径。

阶段 1 如仅开放验收环境，应将上述新前端路由限制在验收环境，正式业务继续使用旧控制台前端。

每迁移一个官网子页，就从旧静态站匹配名单中移除该路由，并验证新导出的相应目录。

### 13.3 缓存策略

- `/_next/static/` 内带内容哈希的资源可长期缓存。
- HTML 与页面数据文件不能套用长期 immutable 缓存。
- `/api/` 不使用静态页面缓存策略。
- 不缓存用户身份、项目列表等个人业务响应。
- `/sites/` 沿用现有业务要求，不擅自改变缓存语义。
- Hero 视频须支持正常的字节范围请求和正确的媒体类型。
- 发布切换时考虑仍在访问上一版本页面的用户，保留必要的旧版本哈希资源兼容窗口。

nginx 配置变更后执行：

```bash
nginx -t
```

确认通过后平滑重载：

```bash
nginx -s reload
```

使用 systemd 管理 nginx 的服务器，也可以按现有运维规范执行重载。

## 14. 回滚

### 14.1 完整迁移回滚

当首页、导航、控制台登录或项目业务存在阻断性问题时，优先执行完整前端回滚。

1. 切回发布前保存的 nginx 站点配置。
2. 官网恢复旧 `official-site/public/` 静态资源。
3. 控制台恢复旧前端及其原有路径规则。
4. 保持 `/api/`、`/sites/` 及原控制台后端不变。
5. 执行 `nginx -t`。
6. 平滑重载 nginx。
7. 验证旧官网、旧控制台登录、项目列表及现有站点访问。

```bash
nginx -t && nginx -s reload
```

完整回滚不依赖重新构建，不需要启动新的 Node 前端服务，不修改业务数据库，不删除现有会话或项目数据。

### 14.2 新前端版本间回滚

如果仅是某次 Next.js 前端发布引入问题，且此前已有通过验收的新前端版本，可直接将 `current` 指回上一稳定制品目录。

```bash
set -eu

: "${PREVIOUS_RELEASE_ID:?请指定上一稳定发布编号}"

BASE="/srv/siteatlas/next"
PREVIOUS="${BASE}/releases/${PREVIOUS_RELEASE_ID}"

test -s "${PREVIOUS}/out/index.html"
test -s "${PREVIOUS}/out/console/index.html"

ln -s "${PREVIOUS}" "${BASE}/.rollback-${PREVIOUS_RELEASE_ID}"
mv -Tf "${BASE}/.rollback-${PREVIOUS_RELEASE_ID}" "${BASE}/current"
```

若对应版本还伴随 nginx 路由变化，必须同时恢复与该版本匹配的 nginx 配置。

### 14.3 回滚前提

- 新发布不得覆盖旧官网和旧控制台资源。
- 至少保留上一稳定制品。
- 必须保存切换前的 nginx 配置。
- 发布记录包含提交号、制品校验信息及配置版本。
- 旧后端及原有数据保持独立。
- 首次正式切换前实际完成一次回滚演练。

## 15. 阶段 1 验收

### 15.1 构建与静态导出

- [ ] `npm ci` 成功。
- [ ] `npx tsc --noEmit` 成功。
- [ ] `npm run build` 成功。
- [ ] `out/index.html` 可直接访问。
- [ ] `out/console/index.html` 可直接访问。
- [ ] 刷新 `/console/` 不返回 404。
- [ ] 无 Next.js 图片优化服务器依赖。
- [ ] 不需要运行 Next.js 生产服务进程。
- [ ] 浏览器控制台无 hydration 错误。

### 15.2 官网页面

- [ ] 首页保留 hero2 全屏沉浸构图。
- [ ] Hero 主标题为“给材料，AI 建站，你确认上线。”
- [ ] “上线”二字高亮。
- [ ] 副文、两个 CTA 与三个要点完整。
- [ ] Hero 视频自动播放、静音、循环、行内播放。
- [ ] 视频不可用时海报正常展示。
- [ ] 工作台截图及演示数据说明清楚可见。
- [ ] 六张能力卡内容及上线状态准确。
- [ ] GEO 演示平台和免责声明完整。
- [ ] 岚峰明确标注为虚构演示站。
- [ ] 不展示未经确认的价格、客户或业务数字。
- [ ] 桌面导航与移动菜单均可用。
- [ ] 未迁移子页在混合部署环境中仍可访问。

### 15.3 控制台

- [ ] 未登录访问时正常显示登录表单。
- [ ] `/api/auth/me` 返回 401 时不显示虚构用户。
- [ ] 登录请求使用真实后端。
- [ ] 登录失败显示中文提示。
- [ ] 提交期间防止重复提交。
- [ ] 登录成功后重新确认会话。
- [ ] 已登录用户可以直接进入项目列表。
- [ ] 项目列表来自真实 `/api/projects`。
- [ ] 六种已知项目状态映射正确。
- [ ] 生成中项目显示 `ThinkingOrb` 或 reduced-motion 静态文字。
- [ ] 空项目、网络失败、权限不足及会话过期均有对应界面。
- [ ] 项目列表支持手动刷新。
- [ ] 不保存密码到浏览器持久化存储。
- [ ] 不在页面自行维护 CSRF Token。
- [ ] 返回官网按钮可用。
- [ ] 注册未核实前不发送注册请求。
- [ ] 未修改旧后端的认证、会话和租户隔离逻辑。

### 15.4 视觉与可访问性

建议至少检查以下视口：

| 类型 | 视口 |
| --- | --- |
| 小屏手机 | 375 × 812 |
| 常规手机 | 390 × 844 |
| 平板 | 768 × 1024 |
| 笔记本 | 1440 × 900 |
| 大屏桌面 | 1920 × 1080 |

- [ ] 移动端没有横向溢出。
- [ ] 中文标题断行自然。
- [ ] 表单输入和按钮触控区域足够。
- [ ] 键盘可完成登录及刷新操作。
- [ ] 键盘焦点可见。
- [ ] 错误信息不只依赖颜色表达。
- [ ] 关闭动态效果后页面仍可完整使用。
- [ ] 毛玻璃仅用于悬浮功能层。
- [ ] 内容卡统一使用纯白和细边框。
- [ ] 三家已引入组件均有实际业务用途，没有独立演示堆砌。

### 15.5 部署与许可证

- [ ] 生产制品由 CI 构建并可追溯。
- [ ] 生产服务器没有前端编译步骤。
- [ ] `/api/` 与 `/sites/` 代理行为保持一致。
- [ ] 旧官网和旧控制台前端保留。
- [ ] nginx 配置测试通过。
- [ ] 完成发布和回滚演练。
- [ ] 第三方组件来源已记录在 `SOURCES.md`。
- [ ] 已明确官网依赖与客户站分发依赖的许可证边界。
- [ ] 客户站组件发布前单独通过 C-6 许可证门。

阶段 1 验收通过后，再进入官网子页迁移及后续控制台业务迁移。
