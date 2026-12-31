# 运行、部署与迁移

本机写日记请从 [npm start](../README.md#快速开始) 开始。服务器可运行同一个 Node.js 24 进程，或用 Docker 从源码构建。应用只提供 HTTP。域名、TLS、访问控制、容器网络、日志、监控、版本切换和备份调度由管理员或外部平台负责。

## 独立容器

在可信的源码根目录执行以下命令。先检查当前目录及上级环境是否带入旧的 Compose 工程名、文件列表、端口或写入配置。已有站点请先看[迁移已有日记](#迁移已有日记)。

```bash
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:9000/healthz
curl -fsS http://127.0.0.1:9000/readyz
```

`compose.yaml` 仅有 `app` 一个服务。默认只向宿主机 `127.0.0.1` 发布 9000，远程管理可用受控隧道访问。端口占用时显式修改 `TRAVEL_PORT`，例如在 Compose 项目本地的 `.env` 写 `TRAVEL_PORT=9100`，容器内外和探针同步变更。容器端口不会自动顺延。

也可独立构建和启动。以下示例用一个新卷，请勿同时启动占用相同端口的服务。

```bash
docker build -t diary:local .
docker run -d --init --stop-timeout 130 --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:9000:9000 -v diary-data:/var/lib/travel-diary --name diary-local diary:local
```

| 位置 | 职责 |
| --- | --- |
| 镜像 `/opt/travel-diary` | 程序、命令和公共资产，更新镜像时替换 |
| `runtime` | 具名卷挂在 `/var/lib/travel-diary`，包含 `.diary/`、`.secrets/`、`data/`、`.cache/` 和可选运行配置 |
| 卷外受限目录 | 原生备份、配置副本及恢复前备份，另做异地加密保存 |

进程使用 `node` 用户（UID/GID 1000），新具名卷继承空目录的所有者。确认现有目标可由该用户读写。只运行一个实例，使用支持 SQLite 锁和原子重命名的本地文件系统。请勿分别挂载数据库、附件、回收站或暂存区。`.cache/recycle-bin/` 保存原件，禁止直接清空 `.cache/`。

构建需要基础镜像和 Debian 软件源。运行时页面、字体、WASM、目录和图片均来自本地，浏览器需要连接服务。容器内 Chromium 用于生成预览，使用容器隔离且禁用浏览器自身沙箱。保持非特权、最小权限和及时更新，限制不受信任的上传。无需自动生成时可禁用预览生成。

## 配置

服务和维护工具按 `--dir`、`TRAVEL_RUNTIME_DIR`、程序根目录选择运行目录。指定目录须事先创建。服务按内置值、运行目录的 `travel-diary.config.json`、`travel-diary.config.local.json`、环境变量、命令行逐层覆盖。每层均校验，数组整体替换。Node 不自动读取 `.env`。Compose 只向容器传递文件中声明的变量，修改后执行 `docker compose up -d --wait` 重新创建服务。

| 环境变量 | JSON / 参数 | 默认和约束 |
| --- | --- | --- |
| `TRAVEL_LOCAL` | `server.local`、`--local` / `--network` | `true` 监听 `127.0.0.1`，`false` 监听 `0.0.0.0`。镜像为 `false`。不读取通用 `HOST`，避免环境意外扩大监听范围 |
| `TRAVEL_PORT` | `server.port`、`--port` | 1–65535，默认 9000。未定义时可用 `PORT`。镜像预设 `PORT=9000`，容器内更改端口请用环境变量，确保探针与监听端口一致 |
| `TRAVEL_MAX_PORT_RETRIES` | `server.maxPortRetries` | 1–65535，含首个端口，原生默认 1000，镜像 1。尝试到 65535 即停止 |
| `TRAVEL_WRITE_MODE` | `server.writeMode`、`--write-mode` | `local` 仅允许回环客户端通过本机地址管理。`remote` 要求已设密及明确的 HTTPS 来源 |
| `TRAVEL_PUBLIC_ORIGIN` | `server.publicOrigin` | 默认空。HTTPS 来源仅含协议、主机和可选端口 |
| `TRAVEL_ALLOWED_ORIGINS` | `server.allowedOrigins`、`--allowed-origin` | 默认 `[]`，环境值为 JSON 数组。每项是完整规范的 HTTPS Origin，省略默认端口和末尾斜线 |
| `TRAVEL_BASE_PATH` | `server.basePath` | 默认 `/`，未定义时可用 `BASE_PATH`。支持多段字母、数字、短横线及下划线，最多 256 字符 |
| `TRAVEL_MEDIA_PREVIEWS_ENABLED` | `mediaPreviews.enabled` | 默认 `true`，设为 `false` 关闭服务端按需生成 |
| `TRAVEL_BROWSER_PATH` | `mediaPreviews.browserPath`、批量命令 `--browser` | 按参数、环境、配置、自动发现选择，容器预设 `/usr/bin/chromium` |
| — | `mediaPreviews.progressTimeoutMs` | 1000–2147483647 毫秒，默认 70000 毫秒 |

`PORT` 和 `BASE_PATH` 供直接注入环境变量的运行器使用。仓库的 Compose 显式使用 `TRAVEL_PORT` 和 `TRAVEL_BASE_PATH`。布尔值只接受 `true` 或 `false`。运行 `npm run config:check` 或 `docker compose exec app npm run config:check` 核对生效配置，输出只在本机查看。

## 反向代理与写入

1. **先保护阅读入口。** 日记、静态附件和预览可直接读取。用 VPN、访问网关或身份认证保护整站，并限制到上游端口的网络访问。共享同一 Origin 的其他页面也须可信，路径不能隔离恶意同源脚本。
2. 保持默认 `local` 启动。容器网桥下宿主浏览器能阅读，无法借助回环端口获得本机写权限。在交互终端执行 `docker compose exec app npm run auth:set`，按提示设置密码。独立容器可用 `docker exec -it diary-local npm run auth:set`。已有密码无需重设。禁止将密码放进镜像、参数、日志或环境变量。
3. 如需从浏览器管理，配置 HTTPS 网关并填写下表的公开来源和路径。设置 `TRAVEL_WRITE_MODE=remote`，重新创建容器。原生服务可用 `npm start -- --local --write-mode remote --allowed-origin https://example.com`，网关在同机转发。未设密会拒绝远程模式启动。
4. 单站点使用 `TRAVEL_PUBLIC_ORIGIN`，远程模式以它作为唯一允许来源。多个来源时留空并填写 `TRAVEL_ALLOWED_ORIGINS`，例如 `["https://one.example.com","https://two.example.com:8443"]`。显式的 `--allowed-origin` 可重复并替换整个来源列表。切回 `local` 时清空白名单。

| 对外地址 | 公开来源 | 路径 | 转发至上游 |
| --- | --- | --- | --- |
| `https://example.com/` | `https://example.com` | `/` | 保留完整路径 |
| `https://example.com/diary/` | `https://example.com` | `/diary/` | 只剥离 `/diary` |
| `https://example.com:8443/apps/travel/` | `https://example.com:8443` | `/apps/travel/` | 只剥离 `/apps/travel` |

网关将不带末尾斜线的入口重定向到带斜线的目录，保留查询串。按完整路径段匹配，保留原始 Host（含非默认端口）、Origin、Cookie、Range、If-Match、写入令牌和请求体。不要伪造来源或二次改写响应 Location 和 Set-Cookie。上游不信任 `X-Forwarded-*`。例如 `/diary/api/diary` 应转为 `/api/diary`，远程 Cookie 带 `Path=/diary/api`、`Secure`、`HttpOnly`、`SameSite=Strict`。

所有请求交给 Node，包括字体和预览。保持流式传输，按实际备份规模调整网关请求体、缓冲、空闲超时和临时磁盘空间。网页导入上限 100 GiB。检查登录、上传下载、视频拖动、目录跳转和刷新后导航。`GET /healthz` 检查存活，`GET /readyz` 另查数据库和目录权限。探针访问未加前缀的上游，正常返回 200，未就绪返回 503。

## 通用平台接入

平台若支持标准 Compose，复制[唯一的 Compose 文件](../compose.yaml)和构建上下文到独立目录，**删除 `ports: [...]` 这一行**。只通过平台网络转发给 `app` 的容器端口。保留 `runtime` 具名卷、非 root 用户和停止宽限期，无需额外网络、入口脚本或宿主端口。使用 `/readyz` 探测。按平台实际能力提供配置和交互终端。

### PageHub 示例

通用应用包要求根目录有一份 `app.yaml`。以下为 Linux 上使用源码构建的示例。可自选未占用的应用 ID 和路径。先从已审核的提交导出公共文件，在临时目录修改，勿打包整个工作区。

```bash
pkg=$(mktemp -d)
git archive HEAD Dockerfile .dockerignore LICENSE package.json index.html js css assets scripts compose.yaml | tar -x -C "$pkg"
sed -i '/^    ports:/d' "$pkg/compose.yaml"
```

在 `$pkg/compose.yaml` 的 `environment` 中直接填入 `TRAVEL_PORT: "9000"`、`TRAVEL_BASE_PATH: /diary/`、`TRAVEL_PUBLIC_ORIGIN: "https://example.com:8443"` 和 `TRAVEL_WRITE_MODE: local`。将来源换成实际地址。不要依赖平台生成变量。以下 `$pkg/app.yaml` 示例使用应用 ID `my-journal`，`version` 填写该应用包的发布版本。

```yaml
schema_version: 1
id: my-journal
name: 旅行手账
version: 1.0.0
kind: compose
path: /diary/
startup: always
visibility: private
route_mode: strip_prefix
source:
  compose_file: compose.yaml
  web_service: app
  container_port: 9000
health:
  path: /readyz
  interval_seconds: 15
  timeout_seconds: 5
lifecycle:
  allow: [start, stop, restart]
backup:
  mode: volume
```

`private` 会使网关入口返回 403，适合先隔离初始化，不能用它向用户开放阅读。若要从网关访问，须先在外层保护整个站点，确认 Host 与端口转发，再用 `visibility: public` 打包。应用路径不得与现有路由嵌套。平台管理应用网络和工程，只有 Web 服务接入入口网络。不得声明宿主端口、外部卷或网络、特权、额外能力或自定义入口。构建上下文和 Dockerfile 必须在包内。若使用预构建镜像，以固定摘要的 `image` 替换 `build`，使用仓库引用加 `@sha256:` 或本地 `sha256:` 加 64 位小写十六进制摘要，此时只需打包两份 YAML。

```bash
docker compose --project-directory "$pkg" -f "$pkg/compose.yaml" config --quiet
tar -C "$pkg" -czf my-journal.tar.gz app.yaml compose.yaml Dockerfile .dockerignore LICENSE package.json index.html js css assets scripts
sudo pagehub add-app "$PWD/my-journal.tar.gz" --dry-run
```

预检不会启动应用。归档最大 64 MiB，展开最多 256 MiB、10000 项，路径最多 20 个分隔符，压缩比上限 200。不得包含链接、特殊文件、认证、个人数据、`.git`、`.env`、密钥或平台保留文件。核对预检结果后，执行 `sudo pagehub add-app "$PWD/my-journal.tar.gz"` 正式导入。

从平台登记和 Docker 标签确认该应用的唯一 `app` 容器、镜像与卷，执行 `docker exec -it 容器ID npm run auth:set`。若没有交互终端，需要宿主管理员执行这一步。首次启用远程写入和后续更新都使用新版本的包，保留相同 ID、路径、服务和卷名。按需更改公开性和 `TRAVEL_WRITE_MODE`，平台会冻结解析后的配置，单纯重启无法更新配置。

更新前禁止写入，先用 `sudo pagehub stop my-journal` 停服，确认没有其他写者。用相同版本的应用镜像和已核实的卷生成原生备份并做恢复演练，再按平台协议执行卷备份。将下列 `backup_dir` 设为备份命令输出的实际目录。

```bash
sudo pagehub backup my-journal
sudo pagehub backup verify my-journal "$backup_dir"
```

`sudo pagehub restore my-journal "$backup_dir" --dry-run` 也会执行同一隔离演练。按平台规范另存受限维护收据，填写 `id`、当前登记的 `digest`、指向所选备份 `receipt.json` 的 `backup`、`restore_verified: true` 和有效期 `expires_at`。平台还核对同目录的 `verification.json` 和归档摘要。执行 `sudo pagehub update my-journal /srv/uploads/new.tar.gz --maintenance-receipt /srv/approved/maintenance.json`，确认运行状态、就绪、登录和附件。回滚也须按当前登记重新准备维护收据。平台的卷校验无法验证日记引用或写入认证，仍须单独做业务恢复演练。

## 备份与更新

先结束写入和长传输，使用 `docker compose stop app`。服务收到 SIGTERM 后最多等待 120 秒，Compose 预留 130 秒。确认进程已退出。准备卷外、仅管理员及容器用户可访问的备份目录，下例为 UID 1000 可写的 `/secure/diary`，各次备份使用新子目录。

```bash
docker compose run --rm -T -v /secure/diary:/backup app node scripts/deployment-backup.js backup /var/lib/travel-diary /backup/site-v1
docker compose run --rm -T -v /secure/diary:/backup:ro app node scripts/deployment-backup.js verify /backup/site-v1
```

备份包含 `data.zip` 和 `SHA256SUMS`。请同时保留密封的异地副本、原版本源码或镜像和单独保存的配置。通用整卷冷备需在停机时导出完整卷，保留权限和隐藏目录，再还原到独立新卷验证。不要在线复制单个 SQLite 文件。不同备份范围见[存储说明](SQLITE.md)。

常规更新前完成下述恢复演练。确认目标版本支持当前数据格式后，在相同工程和配置下使用已审核的新版源码执行 `docker compose up -d --build --wait`。检查卷身份、探针、密码、日记和附件后才开放写入。保持原工程名和卷名稳定，切换源码目录时显式指定相同的 `-p` 参数。首次迁移含旧程序的卷时请走新卷流程。

## 恢复与回退

先在独立 Compose 工程、未占用的端口和新卷上以 `local` 启动，进入容器执行 `npm run auth:set` 初始化目标认证，随后停服。确认操作目录、工程和目标卷，恢复会替换站点及密码。以下命令在目标工程执行。

```bash
docker compose stop app
docker compose run --rm -T -v /secure/diary:/backup app node scripts/deployment-backup.js restore /var/lib/travel-diary /backup/site-v1 /backup/before-trial --confirm
docker compose run --rm -T app npm run data:sort -- --check
docker compose up -d --wait
```

恢复会先对目标创建 `before-trial`，必须指定新的卷外目录。命令还会在运行目录保留 `.travel-restore-rollback-*`，其中可能有旧正文、附件和认证。按敏感备份保护该目录并预留空间。核对数量、排序、正文、原件字节、回收站、增量基准及原站密码。失败时保持停机，保留现场，按[故障恢复](MAINTENANCE.md#写入故障恢复)处理。需要撤回时用恢复前快照重复验证和恢复，另选新的恢复前目录。版本回退优先切回原镜像与未改动的原卷，禁止让旧程序打开不兼容的新库。切回前单独保存切换后的新增内容。

## 迁移已有日记

1. 确认原站可正常启动、已设密且数据库符合[当前格式](SQLITE.md#一致性与版本)。从 4.0.12 迁入时，核对运行库的 `PRAGMA user_version=2`、应用标识和表结构。异构库需先用匹配版本读取并验证兼容性，禁止强行修改版本号。
2. 停止原服务和写者，保留原卷、原程序与配置。先做完整冷备并还原至隔离副本。在兼容的副本上用 `node scripts/deployment-backup.js backup 运行目录 外部备份目录`，再用 `verify` 校验。容器可将旧卷的**副本**挂为 `/site`，用新镜像执行 `node scripts/deployment-backup.js backup /site /backup/site-v1`，另挂独立备份目录。备份工具需要写锁，副本须可写。
3. 按[恢复与回退](#恢复与回退)迁到新卷。快照带走完整 `data/`、数据库、认证、回收站和增量基准。程序、预览、字体缓存与运行配置不会导入。只迁移仍需要的配置。旧的 `--dir` 只作为运行目录使用，页面、脚本和字体源始终来自当前程序。
4. 单独配置外部 HTTPS、网关和端口。不要复用旧编排配置、域名变量或多文件启动命令。确认新站后再切流量，保留旧卷用于回退。原生站点也可按 [README](../README.md#备份与恢复) 使用同样的快照流程。

## 排查

- 启动失败时检查端口、卷权限、可用空间、认证及 `docker compose logs --tail 50 app`。若服务为空，先核实挂载的卷和工程名。
- 遇到 403 时分别核对入口可见性、来源、主机端口和写入模式。路径跳转异常时检查前缀是否只剥离了一次。
- 预览失败时检查原件、浏览器和资源限制。容量需同时容纳原件、回收站、缓存、恢复暂存和外部备份。长期保留策略由使用者决定。
