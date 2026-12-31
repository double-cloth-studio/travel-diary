# Travel Diary

**一本可以自己托管的旅行手账。** 用 Markdown 记录每天的见闻，把照片和短片放回拍摄地，再沿着行程翻阅。SQLite 管理日记目录与附件关系，Markdown、照片和视频按原文件保存。

[快速开始](#快速开始) · [Docker](#docker-运行) · [备份与恢复](#备份与恢复) · [部署与迁移](doc/DEPLOYMENT.md) · [文档索引](doc/README.md)

## 功能概览

![拿起旅行手账后的 3D 视图，书页翻到《岷江边的明信片》。左页展示日期、地点、行程和两张明信片，右页记录从成都经乐山到眉山的见闻。](doc/travel-diary.jpg)

- **写日记**　对照 Markdown 源码和预览编辑正文，拖入图片和视频，调整附件顺序，导出草稿。
- **找回一次旅行**　按年份、地点、正文或媒体筛选，在笔记和行程之间切换。归档页汇总目的地、到访次数与相册。
- **在书页间阅读**　桌面显示双页，手机使用连续纸面。点页角或从纸边向内拖动，键盘可用左右方向键。手机底栏显示页码，点「页首」回到篇首。系统开启减少动态效果时直接切换。
- **管理自己的资料**　按篇或按行程导出，比较后合并记录，检查未引用媒体，从回收站恢复误删内容。

浏览器直接加载 HTML、CSS 和 ES modules。服务使用 Node.js 内置模块，**零 npm 依赖**，使用内置 `node:sqlite`，无需前端构建、独立数据库服务或 CDN。字体、地点目录和字体处理所需的 WASM 随项目分发。

> **访问密码保护写入。** 能打开站点的人也能阅读日记、个人资料和媒体。保存私人旅行记录时，请将整个站点置于可信网络或带访问控制的网关之后。

## 快速开始

安装 [Node.js 24](https://nodejs.org/)，在项目根目录运行以下命令，无需安装依赖。

```bash
npm start
```

打开终端显示的地址，默认是 [http://localhost:9000/](http://localhost:9000/)。翻到扉页，打开「日记工具箱」，选择「新增旅行日记」。首次写入时在本机设置 6 位数字密码。用 Ctrl+C 停止服务。

只想先试试翻页、相册和编辑，可以运行 `npm run example`，打开 [示例手账](http://127.0.0.1:9001/)。示例只使用公开素材，修改保存在当前标签页，刷新后还原。

**密码只保护写入和管理操作。** 能连到服务的人可以阅读日记、正文、图片和视频。共享网络或公网部署前，请用防火墙、VPN 或带身份校验的网关保护整个站点。

## Node.js 原生运行

### 启动服务

| 命令 | 用途 |
| --- | --- |
| `npm start -- --local --port 8080` | 只监听本机，自 8080 起尝试可用端口 |
| `npm start -- --dir "/path/to/site"` | 使用已存在的独立运行目录，首次启动自动建立数据结构 |
| `npm start -- --network` | 监听所有 IPv4 网卡，写入仍受本机限制 |
| `npm start -- --request-log` | 记录方法、路由类别和响应状态，默认关闭 |
| `node js/server.js --help` | 查看完整参数 |
| `npm run example -- --port 9002` | 更改示例端口 |
| `npm run example:build` | 在 `dist/` 中生成可独立托管的静态示例 |

命令行维护某个独立站点时也要指定相同目录，例如 `npm run auth:set -- --dir "/path/to/site"`。该命令交互设置或重置密码。不要把密码写在命令行、环境变量或配置文件中。

## Docker 运行

在装有 Docker 和 Compose 的机器上，从源码根目录运行以下命令。首次构建需要联网获取基础镜像和 Chromium。

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail 50 app
```

打开 [http://127.0.0.1:9000/](http://127.0.0.1:9000/)。宿主端口只绑定回环，容器内使用固定端口。容器网桥不具备本机写入权限，默认可浏览。需要从浏览器写入时，先在终端执行 `docker compose exec app npm run auth:set`，再配置[外部 HTTPS 和远程写入](doc/DEPLOYMENT.md#反向代理与写入)。只在本机编辑时推荐原生运行。

`docker compose stop app` 停服，`docker compose down` 移除容器和项目网络，具名卷保留。请勿使用删除数据卷的选项。更新前先备份，保留原版本和卷。已有部署请先看[迁移说明](doc/DEPLOYMENT.md#迁移已有日记)。

## 配置说明

默认无需配置。运行目录按 `--dir`、`TRAVEL_RUNTIME_DIR`、程序根目录依次选择。相对目录从当前工作目录解析。服务配置从高到低依次为命令行、环境变量、运行目录中的 `travel-diary.config.local.json`、`travel-diary.config.json` 和内置值。字段逐项合并，数组整体替换。可参考[配置示例](travel-diary.config.json)和[字段约束](travel-diary.config.schema.json)。

| 常用选项 | 默认行为 |
| --- | --- |
| `TRAVEL_LOCAL`、`TRAVEL_PORT` | 本机 `127.0.0.1:9000`，容器内部 `0.0.0.0:9000` |
| `TRAVEL_WRITE_MODE`、`TRAVEL_ALLOWED_ORIGINS` | `local` 和 `[]`。远程写入须预先设密并限定 HTTPS 来源 |
| `TRAVEL_PUBLIC_ORIGIN`、`TRAVEL_BASE_PATH` | 公开来源留空，路径为 `/` |
| `TRAVEL_MEDIA_PREVIEWS_ENABLED`、`TRAVEL_BROWSER_PATH` | 默认启用预览，自动查找浏览器，镜像内已指定 Chromium |

`npm run config:check` 可在本机核对生效值，请勿公开其输出。端口回退、来源优先级和容器配置见[配置细节](doc/DEPLOYMENT.md#配置)。

## 数据存储

| 运行目录内的路径 | 应如何保管 |
| --- | --- |
| `.diary/` 和 `data/` | SQLite 索引、Markdown 正文、原始附件、头像和署名，一起备份 |
| `.secrets/` | 密码认证配置，限制访问 |
| `.cache/recycle-bin/` | 回收站原件，随站点保存 |
| `.cache/fonts/`、`.cache/media-previews/` | 可重新生成的字体和预览 |

Docker 将这些目录放在同一个 `runtime` 卷内。程序和共享资源来自镜像。请保留完整的[数据结构](doc/SQLITE.md)，不要分开挂载其中的目录。

## 备份与恢复

日常可在工具箱导出全部数据、部分记录或增量，导入时按提示核对范围和密码。`npm run data:archive -- /secure/diary.zip` 导出网页完整包。它不含回收站、未引用文件或增量基准。备份包含私人内容和认证信息，ZIP 未加密，请限制访问并异地加密保存。

迁移整站请先停服，在程序根目录运行以下命令。示例中的 `/srv/diary` 为已初始化并设密的运行目录，备份和恢复前副本各用新的外部目录。

```bash
node scripts/deployment-backup.js backup /srv/diary /secure/site-v1
node scripts/deployment-backup.js verify /secure/site-v1
```

**恢复会替换目标站点及密码。** 先在隔离目录验证，确认目标后才运行恢复命令。

```bash
node scripts/deployment-backup.js restore /srv/trial /secure/site-v1 /secure/before-trial --confirm
npm run data:sort -- --dir /srv/trial --check
```

更多说明见[备份格式](doc/SQLITE.md)、[Docker 恢复与回退](doc/DEPLOYMENT.md#恢复与回退)和[写入故障恢复](doc/MAINTENANCE.md#写入故障恢复)。

## 反向代理与子路径部署

外部网关负责 HTTPS、阅读访问控制和路由。根路径可直接转发。若公开地址为 `https://example.com:8443/apps/travel/`，将 `TRAVEL_PUBLIC_ORIGIN` 设为 `https://example.com:8443`，`TRAVEL_BASE_PATH` 设为 `/apps/travel/`。网关保留原始 Host 和端口，剥离前缀后再转发。健康探针在上游访问 `/healthz` 和 `/readyz`。

[部署指南](doc/DEPLOYMENT.md)说明如何接入普通容器平台、取消宿主端口映射和使用 PageHub 通用清单。

## 开发与测试

### 媒体预览与缓存

`npm run media:previews` 使用已有的 Edge 或 Chrome 批量补齐图片、视频和头像预览，可用 `--browser` 指定可执行文件。`npm run cache:clear` 只清理可再生缓存，保留回收站。各命令可追加 `-- --help` 查看参数。

### 字体与地点目录

| 命令 | 用途 |
| --- | --- |
| `npm run fonts` | 生成完整 WOFF2、轻量字集和字体 CSS |
| `npm run fonts:core` | 仅生成轻量字集和 CSS |
| `npm run fonts:subset` | 按项目文字生成子集，服务按需恢复完整字库 |
| `npm run countries` | 联网更新国家和地区目录 |
| `npm run china-locations` | 联网更新中国省市区目录 |

字体缓存位于 `.cache/fonts/`，媒体预览位于 `.cache/media-previews/`。公共素材、生成工具及来源见[资产管理规范](doc/ASSET_MANAGEMENT.md)。

### 测试与资源版本

```bash
npm run config:check
npm run data:sort -- --check
npm run assets:version -- --check
npm test
npm run benchmark
git diff --check
```

每次修改都要更新 `package.json` 的 `version`，运行 `npm run assets:version` 写入资源版本。`node scripts/sync-asset-versions.js --check` 仅检查。基准使用合成数据，分别测量大档案、静态资源、归档和预览。浏览器验收与测量口径见[验证指南](doc/VERIFICATION.md)。

在具备 Docker、Compose 和 OpenSSL 的 Linux 测试机上执行 `npm run test:deployment`，用合成数据验证容器、HTTPS 代理和两种恢复方式。[Pages 工作流](.github/workflows/pages.yml)只发布静态示例。

## 许可证

[内容与数据格式](doc/CONTENT_GUIDE.md) · [维护与故障恢复](doc/MAINTENANCE.md) · [界面设计](DESIGN.md) · [模块说明](doc/ARCHITECTURE.md) · [HTTP 接口](doc/API.md) · [全部文档](doc/README.md)

项目代码使用 [MIT 许可证](LICENSE)。字体和 [WASM 工具](assets/wasm/README.md)遵循随文件分发的各自许可。
