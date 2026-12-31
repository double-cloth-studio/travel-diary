# Travel Diary

**一本可以自己托管的旅行手账。** 用 Markdown 记录每天的见闻，把照片和短片放回拍摄地，再沿着行程翻阅。SQLite 管理日记目录与附件关系，Markdown、照片和视频按原文件保存。

[本机启动](#方式一-在本机运行-nodejs) · [服务器部署](#方式二-在-linux-上部署-docker-compose) · [运维命令](#服务器运维命令) · [备份与恢复](#备份与恢复) · [文档](doc/README.md)

![拿起旅行手账后的 3D 视图，书页翻到《岷江边的明信片》。左页展示日期、地点、行程和两张明信片，右页记录从成都经乐山到眉山的见闻。](doc/travel-diary.jpg)

- **写日记**　对照 Markdown 源码和预览编辑正文，拖入图片和视频，调整附件顺序，导出草稿。
- **找回一次旅行**　按年份、地点、正文或媒体筛选，在笔记和行程之间切换。归档页汇总目的地、到访次数与相册。
- **在书页间阅读**　桌面显示双页，手机使用连续纸面。点页角或从纸边向内拖动，键盘可用左右方向键。手机底栏显示页码，点「页首」回到篇首。系统开启减少动态效果时直接切换。
- **管理自己的资料**　按篇或按行程导出，比较后合并记录，检查未引用媒体，从回收站恢复误删内容。

浏览器直接加载 HTML、CSS 和 ES modules。服务使用 Node.js 内置模块，**零 npm 依赖**，使用内置 `node:sqlite`，无需前端构建、独立数据库服务或 CDN。字体、地点目录和字体处理所需的 WASM 随项目分发。

> **访问密码保护写入。** 能打开站点的人也能阅读日记、个人资料和媒体。保存私人旅行记录时，请将整个站点置于可信网络或带访问控制的网关之后。

## 方式一 在本机运行 Node.js

**从 2.x 升级请先停写并备份。** 先在旧版保存站点外完整副本，再更新代码。旧仓库曾跟踪 `data/`，直接检出新版可能移除旧文件。使用 `npm run data:migrate -- --dir /path/to/site /secure/new-backup` 进行备份、隔离演练与正式切换。详见[迁移与回退](doc/SQLITE.md)。旧程序不可直接打开新数据卷。

准备 Node.js 24 和现代浏览器。在源码仓库根目录执行以下命令即可启动个人手账。

```bash
npm run config:check
npm start
```

打开终端给出的地址，默认从 [127.0.0.1:9000](http://127.0.0.1:9000/) 开始尝试。点封面进入扉页，选择「新增旅行日记」，首次写入时按提示设置六位数字密码。按 `Ctrl+C` 停止服务。

**先体验示例**可运行 `npm run example`，打开 [127.0.0.1:9001](http://127.0.0.1:9001/)。示例手账共 600 页，收录 25 趟行程、150 篇日记，附有明信片和短片。修改仅保留在当前标签页，刷新即还原。示例使用独立目录，不读取个人日记。

### 启动服务

| 命令 | 用途 |
| --- | --- |
| `npm start`、`npm run serve`、`node js/server.js` | 启动同一个服务 |
| `npm start -- --local --port 8080` | 仅监听本机，指定起始端口 |
| `npm start -- --network` | 监听所有网卡，允许局域网浏览。远程写入仍需单独配置 |
| `npm start -- --request-log` | 开启请求日志。默认关闭，可用 `--no-request-log` 显式关闭 |
| `npm start -- --dir "/path/to/site"` | 指定包含应用、资源和数据的完整站点目录 |
| `npm run config:check -- --port 8080 --network` | 查看合并后的配置和可用浏览器，不启动服务 |
| `node js/server.js --help` | 查看全部启动参数 |
| `npm run example -- --port 9002` | 在指定端口运行示例手账 |
| `npm run example:build` | 在 `dist/` 下生成可独立托管的静态示例，终端输出发布目录 |

本机反向代理需要远程编辑时，先在本机完成设密。让代理提供 HTTPS，保留外部 Host 和 Origin，再指定完整来源。多个域名重复传入 `--allowed-origin`。

```bash
npm start -- --local --write-mode=remote --allowed-origin=https://diary.example.com
```

### 本机配置

共享设置见 [travel-diary.config.json](travel-diary.config.json)。个人设置写入被 Git 忽略的 `travel-diary.config.local.json`，只填需要覆盖的字段。修改后重启服务。

```json
{
  "$schema": "./travel-diary.config.schema.json",
  "server": { "port": 8080, "local": true },
  "mediaPreviews": { "enabled": true }
}
```

配置优先级从高到低依次为命令行、环境变量、本机配置、共享配置和内置默认值。本机 Node.js 命令不读取 Compose 的 `.env`。

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `server.port` / `server.maxPortRetries` | `9000` / `1000` | 起始端口和最多尝试次数，次数包含起始端口 |
| `server.local` | `true` | 绑定 `127.0.0.1`，设为 `false` 时绑定 `0.0.0.0` |
| `server.writeMode` / `server.allowedOrigins` | `"local"` / `[]` | 本机写入，或 `remote` 与明确允许的 HTTPS 来源 |
| `server.publicOrigin` / `server.basePath` | `""` / `"/"` | 对外来源与门户前缀，来源可含非默认端口且不含路径 |
| `mediaPreviews.enabled` | `true` | 缓存缺失时由后端按需生成缩略图 |
| `mediaPreviews.browserPath` | `""` | 自动查找浏览器，可填写可执行文件或所在目录 |
| `mediaPreviews.progressTimeoutMs` | `70000` | 后端浏览器无进度的最长等待时间，单位为毫秒 |

服务、认证、配置检查、数据归档、数据库维护、缓存、字体及媒体命令共用运行目录。`--dir` 优先于 `TRAVEL_RUNTIME_DIR`，缺省使用程序所在的项目根目录。相对目录从调用命令的位置解析。[配置说明与排障](doc/MAINTENANCE.md)

## 方式二 在 Linux 上部署 Docker Compose

支持 AMD64 和 ARM64。服务器需有 Docker Engine、Compose 插件、Bash、`flock`、`curl`、`tar`、`sha256sum` 等工具。镜像包含 Node.js 和 Chromium。独立部署由 Caddy 提供 HTTPS，应用、认证与回收站使用持久卷。

### 在线安装

将域名解析到服务器，开放 TCP 80 和 443。将 `version` 换成 [Releases](https://github.com/double-cloth-studio/travel-diary/releases) 中的实际标签，将示例域名换成自己的域名。校验失败时停止安装并重新获取文件。以有 Docker 权限的账户在空部署目录执行。

```bash
version='目标 Release Tag'
archive="travel-diary-deploy-$version.tar.gz"
base="https://github.com/double-cloth-studio/travel-diary/releases/download/$version"
mkdir -p /srv/travel-diary
cd /srv/travel-diary
curl -fLO "$base/$archive"
curl -fLO "$base/$archive.sha256"
sha256sum -c "$archive.sha256" && tar -xzf "$archive" || exit 1
bash scripts/deploy.sh init diary.example.com
bash scripts/deploy.sh up
bash scripts/deploy.sh status
bash scripts/deploy.sh doctor
```

`init` 生成 `.env`，准备镜像并提示设密。首次启动默认允许远程阅读。在 HTTPS 和整站访问控制就绪后，如需远程编辑，将 `TRAVEL_WRITE_MODE` 设为 `remote`，再次执行 `bash scripts/deploy.sh up`。打开配置的 HTTPS 网址检查页面和附件。

### 离线安装与共享门户

在联网机器下载对应架构的完整离线包和同名 `.sha256` 文件。将两者复制到服务器，在文件所在目录执行以下命令。示例使用内部 CA 签发 HTTPS 证书，客户端需要信任该 CA。

```bash
docker version --format '{{.Server.Os}}/{{.Server.Arch}}'
archive='travel-diary-offline-linux-amd64-目标标签.tar.gz'
mkdir -p /srv/travel-diary
sha256sum -c "$archive.sha256" && tar -xzf "$archive" -C /srv/travel-diary || exit 1
cd /srv/travel-diary
bash install.sh diary.example.com internal
bash scripts/deploy.sh doctor
```

- [离线部署](doc/OFFLINE_DEPLOYMENT.md)还支持自备证书 `certificate` 和内网只读 `http`。完整包已含应用与 Caddy 镜像。
- [共享门户](doc/PORTAL_DEPLOYMENT.md)使用 `TRAVEL_DEPLOYMENT_MODE=portal`、`TRAVEL_PUBLIC_ORIGIN` 和 `TRAVEL_BASE_PATH`。共享网关剥离路径前缀，自带 Caddy 停用。PageHub 接入和旧卷迁移见同一指南。
- [服务器部署](doc/DEPLOYMENT.md)列出环境变量、依赖版本要求、源码构建、磁盘容量和故障恢复方法。

## 服务器运维命令

在部署目录使用 `scripts/deploy.sh`。脚本读取 `.env`，自动选择独立、门户和离线配置。也可用 `TRAVEL_ENV_FILE` 指定配置文件。将表中的备份名、标签、镜像和路径替换为实际值。

| 操作 | 命令 | 说明 |
| --- | --- | --- |
| 查看帮助 | `bash scripts/deploy.sh --help`、`bash install.sh --help` | 参数和安装模式 |
| 初始化 | `bash scripts/deploy.sh init diary.example.com` | 保留已有配置和密码 |
| 离线分步初始化 | `bash scripts/deploy.sh --offline init diary.example.com internal` | 可在启动前检查设置。`install.sh` 已包含初始化和启动 |
| 启动或应用配置 | `bash scripts/deploy.sh up` | 等待服务就绪 |
| 停止 | `bash scripts/deploy.sh down` | 移除容器，保留数据卷及证书卷 |
| 状态 | `bash scripts/deploy.sh status` | 查看服务和健康状态 |
| 日志 | `bash scripts/deploy.sh logs` | 最近 100 行并持续跟踪，`Ctrl+C` 退出 |
| 诊断 | `bash scripts/deploy.sh doctor` | 检查配置、网络、卷权限和站点入口 |
| 容器命令 | `bash scripts/deploy.sh exec npm run config:check` | 在运行卷执行，自动沿用当前部署模式 |
| 旧卷迁移 | `bash scripts/deploy.sh migrate` | 使用新版维护镜像，停服、备份并演练，成功后用 `up` 启动新版 |
| 备份 | `bash scripts/deploy.sh backup` | 暂停应用，备份并校验，成功后恢复原运行状态 |
| 校验 | `bash scripts/deploy.sh verify travel-diary-备份名` | 检查清单、文件长度、SHA-256 和 ZIP CRC |
| 恢复 | `bash scripts/deploy.sh restore travel-diary-备份名` | 两次确认后先备份现状，再恢复数据、认证和回收站 |
| 在线升级 | `bash scripts/deploy.sh update 标签或完整镜像引用` | 获取目标镜像、备份、切换并检查就绪。省略参数使用已配置镜像 |
| 离线升级 | `bash scripts/deploy.sh --offline update --bundle /srv/packages/new-release` | 从原部署目录指向单独解压并校验的新包 |
| 镜像回滚 | `bash scripts/deploy.sh rollback` | 切回上次升级前保留的镜像，数据保持当前版本 |

应用提供 `GET /healthz` 和 `GET /readyz`。离线部署可在命令名前加 `--offline`，或在 `.env` 设置 `TRAVEL_OFFLINE=1`。请将新部署包解压到独立目录，保留正在使用的配置和备份。

### Docker 中执行 npm 命令

`exec` 使用运行目录 `/var/lib/travel-diary`。自动化脚本加 `-T` 禁用交互终端，设置密码时保留终端。导入大量附件后可以提前生成缓存。

```bash
bash scripts/deploy.sh exec npm run auth:set
bash scripts/deploy.sh exec -T npm run data:sort -- --check
bash scripts/deploy.sh exec -T npm run media:previews
bash scripts/deploy.sh exec -T npm run fonts:core
```

镜像提供运行、认证、配置、数据、缓存、预览和字体命令。更新地点目录、打包和测试请使用源码仓库。

## 备份与恢复

| 需要保留的内容 | 操作 | 恢复范围 |
| --- | --- | --- |
| 指定日记或行程 | 扉页「导出部分记录」或行程详情导出 | 比较后合并所选记录，保留站点密码和个人资料 |
| 整本手账 | 扉页「导出全部数据」或 `npm run data:archive` | 完整 ZIP 包含导出的索引、`data/` 和认证配置。全部导入会替换现有数据和密码 |
| 站点迁移与灾备 | 部署脚本 `backup` 或下方迁移工具 | 同时保留数据、认证和回收站。单独保存 `.env`、证书及网关配置 |

**备份包含敏感资料。** 部分记录 ZIP 也包含密码哈希。将备份存放在站点之外并限制读取权限。恢复前核对目标和可用空间，恢复认证配置后使用备份时的密码登录。镜像回滚和恢复日记是两个独立操作。

| 本机命令 | 用途 |
| --- | --- |
| `npm run auth:set` | 交互设置或强制重置访问密码 |
| `npm run data:archive` | 默认输出 `dist/travel-diary-data.zip` |
| `npm run data:archive -- /secure/diary.zip` | 自定义 ZIP 路径。相对输出路径以运行目录为基准 |
| `npm run data:sort -- --check` | 检查数据库完整性与外键，失败返回非零退出码 |
| `npm run data:sort` | 检查并重建日记表索引。读取按日期及同日序号排序 |

迁移完整站点时，先停止写入端，确认站点已有有效密码。以下命令在源码根目录执行，备份目标使用站点之外的新目录。

```bash
node scripts/deployment-backup.js backup "/path/to/site" "/secure/travel-diary-migration"
node scripts/deployment-backup.js verify "/secure/travel-diary-migration"
```

恢复到本机前停止服务。最后一个目录用于保存恢复前的站点状态。`--confirm` 会执行替换，请先核对三个路径。迁入 Docker 的操作见[迁移已有日记](doc/DEPLOYMENT.md#迁移已有日记)。

```bash
node scripts/deployment-backup.js restore "/path/to/site" "/secure/travel-diary-migration" "/secure/before-restore" --confirm
```

## 媒体预览与缓存

图片、视频和头像缩略图按需生成。后端使用本机 Edge、Chrome 或 Chromium，可通过 `TRAVEL_BROWSER_PATH` 指定位置。后端不可用时，浏览器会尝试本地生成并回传。媒体原件保存在 `data/`。

| 命令 | 用途 |
| --- | --- |
| `npm run media:previews` | 批量补齐预览，跳过有效缓存 |
| `npm run media:previews -- --browser "/path/to/chromium"` | 指定浏览器 |
| `npm run media:previews -- --skip-missing` | 跳过缺失原件，其他失败仍报错 |
| `npm run media:previews -- --help` | 查看预览参数 |
| `npm run cache:clear`、`npm run cache:clear -- --help` | 清理可再生缓存或查看用法，保留回收站 |

`.cache/recycle-bin/` 存放可恢复的个人内容。清理缓存请使用命令，避免手工删除整个 `.cache/`。

## 字体与地点目录

| 命令 | 用途 |
| --- | --- |
| `npm run fonts` | 生成完整 WOFF2、轻量字集和字体 CSS |
| `npm run fonts:core` | 仅生成轻量字集和 CSS |
| `npm run fonts:subset` | 按项目文字生成子集，服务按需恢复完整字库 |
| `npm run countries` | 联网更新国家和地区目录 |
| `npm run china-locations` | 联网更新中国省市区目录 |

字体缓存位于 `.cache/fonts/`，媒体预览位于 `.cache/media-previews/`。公共素材、生成工具及来源见[资产管理规范](doc/ASSET_MANAGEMENT.md)。

## 测试与资源版本

```bash
npm run config:check
npm run data:sort -- --check
npm run assets:version -- --check
npm test
npm run benchmark
git diff --check
```

每次修改都要更新 `package.json` 的 `version`，运行 `npm run assets:version` 写入资源版本。`node scripts/sync-asset-versions.js --check` 仅检查。基准使用合成数据，分别测量大档案、静态资源、归档和预览。浏览器验收与测量口径见[验证指南](doc/VERIFICATION.md)。

### 构建、验证与发布

以下为维护者命令。部署演练使用隔离项目和虚拟数据。离线包与门户演练需在 Linux 上准备同架构镜像。

```bash
revision="$(git rev-parse HEAD)"
docker build --build-arg "VCS_REF=$revision" -t travel-diary:verification .
TRAVEL_TEST_REVISION="$revision" npm run test:deployment
docker pull caddy:2-alpine
docker build -f tests/fixtures/Dockerfile.offline -t travel-diary:offline-test-tools .
node scripts/package-deployment.mjs --offline --local --tag verification --image travel-diary:verification
npm run test:offline -- dist/travel-diary-offline-linux-*-verification.tar.gz
npm run test:portal -- dist/travel-diary-offline-linux-*-verification.tar.gz
```

从已发布的镜像制作部署包时，使用实际 Release 标签。在线包只包含部署文件，离线包同时打包当前平台所需镜像。

```bash
version='目标 Release Tag'
image="ghcr.io/double-cloth-studio/travel-diary:$version"
node scripts/package-deployment.mjs --tag "$version" --image "$image"
node scripts/package-deployment.mjs --offline --tag "$version" --image "$image"
```

有发布权限的维护者可在目标提交已推送、版本号与发布说明核对无误后执行以下命令。创建 Release 会触发[发布工作流](.github/workflows/release.yml)，生成多架构镜像和带校验文件的部署包。

```bash
version="v$(node -p "require('./package.json').version")"
gh release create "$version" --target main --title "$version" --notes-file release-notes.md
gh run list --workflow release.yml
gh run watch 运行编号 --exit-status
```

权限设置与失败重试见[发布指南](doc/DEPLOYMENT.md#release-与-ghcr-发布)。[Pages 工作流](.github/workflows/pages.yml)只发布静态示例。

## 文档与许可

[内容与数据格式](doc/CONTENT_GUIDE.md) · [维护与故障恢复](doc/MAINTENANCE.md) · [界面设计](DESIGN.md) · [模块说明](doc/ARCHITECTURE.md) · [HTTP 接口](doc/API.md) · [全部文档](doc/README.md)

项目代码使用 [MIT 许可证](LICENSE)。字体和 [WASM 工具](assets/wasm/README.md)遵循随文件分发的各自许可。
