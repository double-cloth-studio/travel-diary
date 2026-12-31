# 共享门户部署

> 4.0 仅使用当前版本的 [SQLite 运行库与运维备份](SQLITE.md)。先核对卷和镜像版本。不同格式请保留原程序和站点副本，不要原地覆盖。

Travel Diary 独立保存数据、认证和备份。共享 Caddy 与 Portal 由单独的 Compose 项目管理，应用启动无需 Portal 管理后端。以下示例使用 `https://example.com:63445/diary/`，SakuraFrp 终止公网 TLS，转发 HTTP 到共享 Caddy。

容器内运维使用 `bash scripts/deploy.sh exec npm run <脚本>`，与 `up`、`doctor` 共用 `.env` 和门户覆盖文件。例如 `bash scripts/deploy.sh exec npm run config:check` 会检查实际运行卷，避免原生 Compose 命令遗漏共享网络配置。

## 配置约定

| 配置 | 默认值 | 作用 |
| --- | --- | --- |
| `TRAVEL_DEPLOYMENT_MODE` | `standalone` | `deploy.sh` 在 `portal` 模式自动叠加 `compose.portal.yaml` |
| `TRAVEL_BASE_PATH` / `server.basePath` | `/` | 公开路径，非根路径末尾斜杠自动规范化 |
| `TRAVEL_PUBLIC_ORIGIN` / `server.publicOrigin` | 空 | 完整 HTTPS Origin，可含端口。remote 模式作为唯一允许来源 |
| `TRAVEL_PORTAL_NETWORK` | `portal` | 预先创建的外部 Docker 网络 |
| `TRAVEL_PORTAL_ALIAS` | `travel-diary` | 共享网络中的唯一应用 DNS 别名 |
| `COMPOSE_PROJECT_NAME` | 沿用 Compose 推导值 | `init` 将当前解析结果固定到 `.env`，迁移必须沿用原项目名 |

公开路径支持 `/travel`、`/travel/log` 等形式，路径总长最多 256 字符，每段由 ASCII 字母、数字、下划线、短横线组成。拒绝空值、重复斜杠、点段、百分号编码、反斜杠、空白、查询和片段。网关配置使用无末尾斜杠的路径。

`TRAVEL_PUBLIC_ORIGIN` 示例为 `https://example.com:63445`，不能附带 `/`、路径、查询、片段或用户信息。默认 HTTPS 端口会规范化。未设置时，来源由 `SITE_DOMAIN` 生成。`SITE_DOMAIN` 填写无协议、无端口的域名。`SITE_SCHEME` 描述公开入口，SakuraFrp 终止 TLS 时仍填 `https`。

## 全新部署

按[在线部署](DEPLOYMENT.md#首次部署)或[离线部署](OFFLINE_DEPLOYMENT.md#选择与校验安装包)下载、校验并解压部署包，在执行 `init` 前切换到以下步骤。在没有 `.env` 的部署目录执行，按实际入口替换域名、端口、路径、网络和别名。网关需接入同一外部网络。

```bash
docker network inspect portal >/dev/null 2>&1 || docker network create portal
export TRAVEL_DEPLOYMENT_MODE=portal
export TRAVEL_BASE_PATH=/diary
export TRAVEL_PUBLIC_ORIGIN=https://example.com:63445
export TRAVEL_PORTAL_NETWORK=portal
export TRAVEL_PORTAL_ALIAS=travel-diary

# 在线安装
bash scripts/deploy.sh init example.com
# 离线安装时用下一行替代上一行
# bash scripts/deploy.sh --offline init example.com
```

`init` 将以上配置和解析出的 Compose 项目名保存到 `.env`，交互设置密码，已有密码会保留。离线安装会校验文件与架构、导入应用和 Caddy 镜像并核对 ID。Portal 只启动 `app`，运维命令使用独立的 `maintenance` 容器。

若已手动创建 `.env`，`init` 会复用文件并跳过自动导入。请在文件中写入上述配置、`SITE_DOMAIN=example.com`、`SITE_SCHEME=https` 和 `TRAVEL_WRITE_MODE=local`，保留部署包指定的镜像并执行 `chmod 600 .env`。离线安装还需在运行 `--offline init` 前完成以下操作。

1. 在部署目录执行 `sha256sum --strict -c SHA256SUMS`，校验通过后核对 `offline/manifest.env` 中的 `ARCH` 与服务器架构。
2. 执行 `docker load --input offline/images.tar`。对两个镜像标签分别执行 `docker image inspect --format '{{.Id}}' 标签`，核对 `TRAVEL_IMAGE_ID`、`CADDY_IMAGE_ID`。任一检查失败都应停止。
3. 将清单的 `TRAVEL_IMAGE`、`CADDY_IMAGE` 写入 `.env`，设置 `TRAVEL_OFFLINE=1`。

初始化成功后如需远程编辑，将 `.env` 的 `TRAVEL_WRITE_MODE` 改为 `remote`。启动并检查应用。

```bash
bash scripts/deploy.sh up
bash scripts/deploy.sh status
```

手动 Compose 操作需要显式叠加覆盖文件，`.env` 中的部署模式由 `deploy.sh` 读取。

```bash
docker compose -f compose.yaml -f compose.portal.yaml up -d --no-build --wait app
docker compose -f compose.yaml -f compose.portal.yaml ps
# 离线时在以上两个 -f 之间增加 -f compose.offline.yaml，并仅在 up 中增加 --pull never
```

## 共享 Caddy

将 `deploy/Caddyfile.portal.example` 复制为共享网关目录的 `Caddyfile`。已有网关请合并路由，保留其他应用的配置。此模板使用 `handle_path` 剥离应用前缀，应用内部继续接收 `/api/...`、`/data/...` 和资源路径。模板的默认规则可直接用于 `/diary`，可通过网关环境变量更换路径和服务别名。[Caddy 官方前缀处理说明](https://caddyserver.com/docs/caddyfile/directives/handle_path)

共享网关的 Compose 示例保存到单独目录，Portal 文件放在该目录的 `portal/` 中。

```yaml
services:
  gateway:
    image: caddy:2-alpine
    restart: unless-stopped
    environment:
      TRAVEL_BASE_PATH: /diary
      TRAVEL_PORTAL_ALIAS: travel-diary
    ports:
      - "127.0.0.1:8080:80"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./portal:/srv/portal:ro
    networks: [portal]
networks:
  portal:
    external: true
    name: portal
```

```bash
# 在共享网关目录验证与启动
docker compose run --rm --no-deps gateway caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose up -d
# 在 Travel Diary 部署目录检查完整公开子路径
bash scripts/deploy.sh doctor
curl -f https://example.com:63445/diary/readyz
```

SakuraFrp 的目标为 `127.0.0.1:8080`。如果隧道客户端位于其他容器或主机，按实际网络设置受控可达地址。隧道和所有前置代理须原样保留 `Host: example.com:63445` 与浏览器的 `Origin: https://example.com:63445`。Caddy 明确保留 `{hostport}`，应用忽略客户端伪造的 `X-Forwarded-*`。应用容器的 9000 端口仅用于 Docker 内部通信。

模板精确重定向 `/diary` 到 `/diary/`，保留查询参数。浏览器继续处理 Hash 路由。`/diaryevil/` 不匹配 `/diary/*`，其他站点和根路径 `/api/...` 由独立路由处理。`admin off` 关闭示例网关的管理接口。新增 `/blog/*` 等应用时，在兜底 `handle` 前增加互斥规则。

应用基于可信 `TRAVEL_BASE_PATH` 生成目录 `Location` 和 `Set-Cookie Path=/diary/api`，无需响应头改写，不能再给响应添加相同前缀。前端相对资源、模块、API、媒体与缓存 URL 均从 `/diary/` 解析。共享网关须一次性剥离前缀，Node 不接收带公开前缀的请求。根路径部署仍使用 `Path=/api`。

模板的连接超时为 10 秒，等待响应头上限为 300 秒，流式正文沿用默认流转发。Node 上传请求最长 8 小时，停止等待最多 120 秒。隧道与前置代理需允许实际上传下载时长和大小，避免额外的短时限或缓冲限制。图片、视频 Range、字体和缩略图缓存直接经同一路由转发。

同域不同路径共享 Origin，Cookie Path 仅控制浏览器附带 Cookie 的范围。同源其他应用仍能向日记发送请求，必须信任同源应用。远程登录校验访问密码、Host 和 HTTPS 来源。登录后修改日记还需有效会话和写入令牌。改变路径或重建容器后重新登录，旧会话失效。

## PageHub 受管模式

PageHub 通过共享网关发布日记，默认入口为 `/diary/`。公开路径由 PageHub 的应用配置决定，应用和网关接入 `pagehub-ingress`。Travel Diary 提供数据格式、认证和原生备份恢复工具。接管完成后，统一通过 `pagehub` 命令管理启停、更新、回滚、备份和恢复。

PageHub 生成的配置应至少满足以下约束。该配置保存在受管部署目录，不是用户需要维护的第二份应用配置。

```dotenv
SITE_DOMAIN=example.com
SITE_SCHEME=https
COMPOSE_PROJECT_NAME=原安装使用的项目名
TRAVEL_DEPLOYMENT_MODE=portal
TRAVEL_BASE_PATH=/diary
TRAVEL_PUBLIC_ORIGIN=https://example.com:63445
TRAVEL_PORTAL_NETWORK=pagehub-ingress
TRAVEL_PORTAL_ALIAS=travel-diary
TRAVEL_WRITE_MODE=local
TRAVEL_MEDIA_PREVIEWS_ENABLED=true
TRAVEL_IMAGE=pagehub-managed-travel-diary:完整提交SHA
```

`SITE_DOMAIN` 只包含域名；`TRAVEL_PUBLIC_ORIGIN` 是不带路径的完整 Origin；应用内基路径使用无末尾斜杠的 `/diary`。共享网关将 `/diary/api/...` 一次性剥离为 `/api/...`，不得重复添加或剥离前缀。应用只暴露 Docker 内部端口 `9000`，PageHub 不启动本项目的 `caddy` service，也不把 `9000`、`80` 或 `443` 发布到宿主机。网络别名必须在 `pagehub-ingress` 中唯一。

已有独立安装先按下方“从 Standalone 迁移”完成切换，使用 PageHub 网关的 `pagehub-ingress` 作为共享网络。已有 Portal 安装可直接准备接管。在日记部署目录读取原项目名、镜像和挂载，将 PageHub 应用配置的 `deployment.project` 填成同一项目名。PageHub 会检查这个项目的所有容器，包括已停止的容器。列表中应只有 `app`，其 `/var/lib/travel-diary` 应挂载接管前的 `<项目名>_runtime` 具名卷。

```bash
app_id=$(docker compose -f compose.yaml -f compose.portal.yaml ps --all -q app)
project=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$app_id")
docker ps --all --filter "label=com.docker.compose.project=$project" --format '{{.Names}} {{.Status}}'
docker inspect --format '{{.Image}} {{json .Mounts}}' "$app_id"
```

在已安装的 PageHub 上执行以下命令，核对计划中的项目名、原镜像 ID、卷名及公开路径后批准。随平台首次安装一起接管时，在 PageHub 源码目录执行 `sudo bash install.sh --config ./pagehub.yaml --adopt`。切换使用日记原生工具备份并校验数据。完成后查看状态，打开配置的公开路径并核对旧日记、媒体和登录。

```bash
sudo pagehub plan --adopt
sudo pagehub apply --adopt
sudo pagehub status
```

### 从提交 SHA 构建和核验镜像

`Dockerfile` 接受可选的 `VCS_REF`，并将值写入 `org.opencontainers.image.revision`。PageHub 应先固定目标 `main` 的完整提交 SHA，再从该 checkout 构建；构建过程不得自行执行 `git pull`，也不能用 `latest` 代替提交身份。

```bash
revision='固定的四十位完整提交 SHA'
docker build --build-arg "VCS_REF=$revision" -t "pagehub-managed-travel-diary:$revision" .
docker image inspect --format '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}}' \
  "pagehub-managed-travel-diary:$revision"
```

PageHub 应校验输出的 revision 与锁定 SHA 完全一致，并持久化实际镜像 ID、冻结后的受管配置和部署时间；更新与回滚引用已验收的镜像 ID。未传 `VCS_REF` 的本地或离线构建继续可用，标签明确为 `unknown`，不能将其推测成真实提交。

`bash scripts/deploy.sh status` 输出供人工检查。PageHub 通过受信任的适配器和 Docker API 读取容器、镜像与健康状态。

## 从 Standalone 迁移

以下操作在原部署目录执行。先确认部署目录包含 `compose.portal.yaml`，管理脚本支持 `TRAVEL_DEPLOYMENT_MODE=portal`，并检查原入口是否可用。

```bash
bash scripts/deploy.sh backup
# 将上一步输出的名称代入
bash scripts/deploy.sh verify travel-diary-实际备份名称
cp .env .env.before-portal
chmod 600 .env.before-portal
# 在改模式之前记录项目名、卷名和镜像
docker compose config --environment | sed -n 's/^COMPOSE_PROJECT_NAME=//p'
docker inspect "$(docker compose ps -q app)" --format '{{json .Mounts}}'
docker compose config --images
# 在切换配置前停止旧服务，只移除旧网关容器，证书和日记继续保存在原具名卷
docker compose stop caddy app
docker compose rm -f caddy
# 通用共享网关使用 portal，准备接入 PageHub 时改为 pagehub-ingress
network=portal
docker network inspect "$network" >/dev/null 2>&1 || docker network create "$network"
```

编辑 `.env` 的 Portal 配置，`COMPOSE_PROJECT_NAME` 使用刚记录的原项目名，`TRAVEL_PORTAL_NETWORK` 填入上面的网络名。保留 `TRAVEL_IMAGE`、备份目录及其他旧配置。启动后，在共享网关配置对应路径，再执行 `doctor` 验证公开入口。PageHub 在批准接管并建立路由后提供该入口。

```bash
bash scripts/deploy.sh init
bash scripts/deploy.sh up
docker inspect "$(docker compose -f compose.yaml -f compose.portal.yaml ps -q app)" --format '{{json .Mounts}}'
```

核对前后 `/var/lib/travel-diary` 的卷名一致，再检查旧日记、媒体、登录和备份。请保持原部署目录或复制固定后的 `.env`，单独移动部署文件会影响 Compose 项目名推导。使用过自定义 `-p`、`COMPOSE_FILE` 或卷覆盖文件的部署须继续保留原设置。

## 更新、恢复与回滚

以下命令适用于自行管理的 Portal。PageHub 已接管的日记使用 `pagehub backup <应用 ID>`、`pagehub restore <应用 ID> <备份目录>`、`pagehub update <应用 ID>` 和 `pagehub rollback <应用 ID>`。

按需选择操作，将示例参数替换为实际值。

| 操作 | 命令 |
| --- | --- |
| 备份并记录输出的目录名 | `bash scripts/deploy.sh backup` |
| 校验待恢复的备份 | `bash scripts/deploy.sh verify travel-diary-备份名` |
| 恢复已校验的数据、认证与回收站 | `bash scripts/deploy.sh restore travel-diary-备份名` |
| 在线升级 | `bash scripts/deploy.sh update v目标版本` |
| 离线升级，保留模式、项目名和入口 | `bash scripts/deploy.sh --offline update --bundle /srv/packages/新离线包目录` |
| 仅回退应用镜像 | `bash scripts/deploy.sh rollback` |

更新和回滚保留升级前备份与本地回退镜像，恢复操作需两次交互确认。Portal 模式的更新、停止与恢复只操作本项目应用，共享网络与外部网关继续运行。离线包仍携带 Standalone 所需 Caddy 镜像，Portal 不启动它。更新部署脚本和模板时使用新包对应文件，保留 `.env` 和原项目名。

回到 Standalone 时，先在 Portal 模式停止应用，再恢复保存的环境配置，沿用原项目名及镜像。共享网关的 `/diary` 路由由其管理员移除。

```bash
bash scripts/deploy.sh down
cp .env.before-portal .env
bash scripts/deploy.sh up
bash scripts/deploy.sh doctor
```

若还需要恢复迁移前数据，使用已验证的备份执行 `restore`。禁止对生产环境执行 `down -v`。镜像回退保留当前数据，恢复前会先备份现状。格式不兼容时按[隔离回退步骤](DEPLOYMENT.md#数据格式不兼容时回退)操作。

## 排查

| 现象 | 检查命令和方向 |
| --- | --- |
| 403 / 登录失败 | `bash scripts/deploy.sh logs`，核对 remote、HTTPS Origin、Host 及端口，预先设密，重新登录 |
| 404 / 资源跳到根路径 | 核对网关和应用的前缀一致，入口带末尾 `/`，仅剥离一次，路径匹配为 `/diary/*` |
| 502 | `docker network inspect portal`，核对网关及 app 都在共享网络、DNS 别名唯一、app 健康 |
| doctor 内部通过、公开失败 | 检查 DNS、SakuraFrp 目标端口、TLS 终止及服务器对公网入口的回流访问 |
| 登录后仍要求密码 | 检查浏览器 Cookie 的 Secure 和 Path，迁移或换密后重新登录，确认外部确为 HTTPS |
| 旧数据为空 | 先停止 app，比较迁移前卷名与 Compose 项目名，恢复原项目配置后再启动 |

`doctor` 会检查可写持久卷、非 root 用户、未发布的 9000 端口、内部就绪、共享网络 DNS 与公开前缀 `/readyz`。公网回流受限时会明确报告公开 URL 与失败原因，还需从外部客户端验证。

## 验证命令

在源码目录构建测试镜像并导出隔离演练所需的离线包。

```bash
npm test
revision="$(git rev-parse HEAD)"
docker build --build-arg "VCS_REF=$revision" -t travel-diary:portal-verification .
TRAVEL_TEST_IMAGE=travel-diary:portal-verification TRAVEL_TEST_REVISION="$revision" npm run test:deployment
docker pull caddy:2-alpine
docker build -f tests/fixtures/Dockerfile.offline -t travel-diary:offline-test-tools .
node scripts/package-deployment.mjs --offline --local --tag portal-current --image travel-diary:portal-verification
npm run test:offline -- dist/travel-diary-offline-linux-amd64-portal-current.tar.gz
npm run test:portal -- dist/travel-diary-offline-linux-amd64-portal-current.tar.gz
```

ARM64 将包名中的 `amd64` 换为 `arm64`。Portal 演练在 `--network none` 的独立 Docker Engine 中运行共享网关、静态主页、其他应用与日记四个容器，使用临时项目、虚拟密码和独立卷。公网 HTTPS 终止后的请求通过 HTTP 转发，明确保留带端口 Host 和 HTTPS Origin。`doctor` 的公开 URL 在此隔离环境预期失败，并检查诊断中包含正确子路径。Standalone 离线演练使用内部 CA 与已有证书校验真实 HTTPS。

演练还会检查门户接管现有卷、认证、媒体、资料、回收站、备份恢复、升级回退、停止重启与错误配置拒绝。共享网关和其他应用应保持可用，容器标识应保持不变。在线升级分支用已有本地镜像构建，实际镜像仓库、隧道、域名证书和上传时限需在目标环境另行核对。
