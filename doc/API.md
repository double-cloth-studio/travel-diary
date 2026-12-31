# HTTP 接口

以下路径以 Node.js 站点根目录为准。浏览器使用同源相对 URL，子路径部署时外部地址加上[公开前缀](DEPLOYMENT.md#反向代理与写入)，网关转发时剥离一次前缀。请求正文按下表使用 UTF-8 编码的 `application/json` 或二进制的 `application/zip`、`application/vnd.sqlite3`。成功响应通常为 JSON，健康检查、文件与 ZIP 下载除外。

## 访问边界

- `npm run example` 和 GitHub Pages 只提供静态示例。预览服务仅接受 GET 和 HEAD，示例在浏览器内完成编辑，不调用以下接口。
- `/healthz` 和 `/readyz` 只接受 GET、HEAD，其他方法返回 405。`/healthz` 返回 200 表示进程可响应。`/readyz` 检查 SQLite 版本、日记表可读、运行目录可写和各业务子目录读写权限。就绪返回 200，停止中或检查失败返回 503。探针不逐篇校验日记内容。
- 入口、`data/` 和预览可直接读取。限制阅读需保护整个站点。管理 API 先校验 Host 和来源，local 仅限本机，remote 仅限已配置的 HTTPS 来源。首次设密和登录需要 Origin。
- 登录建立与 Host 关联的 `travel_session` 会话，Cookie 为 HttpOnly、SameSite=Strict，remote 加 Secure。路径为公开前缀下的 `/api`，服务端有效期最长 8 小时。退出、重启或换密后重新探测。不要持久化或记录密码、令牌和 Cookie。
- 登录后管理请求携带会话，写入还需把能力响应的 `token` 放入 `X-Travel-Token`。设密、登录和退出走认证专用流程。服务会在关键提交点再次核验权限。
- `/.cache/media-previews/` 下的预览支持 GET、HEAD，`?cached=1` 仅查询现有缓存。同源页面可用 PUT 回传至多 2 MiB 的 `image/jpeg`，使用读到的 ETag 作为 `If-Match`，只更新派生预览。

静态资源的 GET 和 HEAD 支持条件请求。公共文本按请求协商 gzip，范围请求使用原始字节。压缩读取期间若文件持续变化，服务返回 503、`Retry-After: 1` 和 `Cache-Control: no-store`。客户端可在资源稳定后重试。字体接口的 ETag 对应实际响应字节。

## 阅读

`GET /api/diary` 公开返回同一数据库读事务内的记录数组，按 `date, ordinal` 升序，保留同日顺序和附件混排。`HEAD` 返回同样的长度，无正文。响应设置 `Cache-Control: no-store`。空站返回 `[]`，数据库缺失或损坏返回 503，其他方法返回 405。数据库目录、辅助文件、链接别名和旧索引均禁止静态访问。静态示例不调用此接口。

## 会话、记录与个人资料

| 方法与路径 | 请求与结果 |
| --- | --- |
| GET `/api/travel-records` | 探测 `travel-diary-writer-v2`。local 未设密返回 409 和 `AUTH_SETUP_REQUIRED`。未登录通常返回 200、`authenticated: false`、空 `methods` 和 `AUTH_REQUIRED`。登录后读取令牌与功能标志，逐项检查服务能力。 |
| POST `/api/travel-auth/setup` | 本机首次设密，JSON 含字符串 `password`，6 位数字，成功 201。 |
| POST / PUT / DELETE `/api/travel-auth` | POST 用 `password` 登录。PUT 用新 `password` 换密，需要有效会话与令牌。DELETE 退出并清除 Cookie。认证 JSON 上限 4 KiB。 |
| POST `/api/travel-records` | 创建日记，只接受本版草稿 ZIP。成功 201，同一份已保存内容重试可返回 200 和 `alreadySaved`。 |
| PUT `/api/travel-records` | 修改请求使用 ZIP，包含 `originalDescMd` 及草稿。建议通过 `createDraftBlob` 传 `expected: { record, markdown }`，分别使用读取时的原始索引项和正文。先核对固定标识。若目标内容与磁盘已一致且没有上传文件，可按重复保存返回成功。实际变更前核对字段及正文。正文比较允许浏览器去除开头的 UTF-8 BOM。暂存完成并复核授权后，服务再核对实际移走的正文或原地保留的正文。内容变化时返回 409，保留外部版本与草稿，需重新打开后再保存。数据锁只协调本服务的操作，不能阻止其他程序在文件替换瞬间继续写盘。`syncMediaFiles` 默认为 true。 |
| DELETE `/api/travel-records` | JSON 单篇用 `desc_md`，批量用不重复的 `paths`，建议同时传 `expectedRecords`（依请求路径排列的原始索引项数组）。单篇已读到正文时可传字符串 `expectedMarkdown`。快照不符或预期存在的正文已丢失返回 409。旧客户端可省略快照。成功返回 `deleted: true`。 |
| PUT `/api/travel-profile` | 单次 JSON 只传 `name` 或 `data`。头像使用不带 URL 前缀的 PNG Base64，图片上限 6 MiB，整个请求上限 8 MiB。返回 `saved` 和相对 `path`。暂存期间目标文件出现、消失或版本改变时返回 409。 |

草稿与附件封装见 [draft-archive.mjs](../js/draft-archive.mjs)，字段、文件与回收规则见[内容维护指南](CONTENT_GUIDE.md)。跨记录重复媒体可能返回 409、`MEDIA_DUPLICATE_WARNING`、`duplicates` 和 `confirmation`。经用户确认后才可用同一请求携带 `X-Travel-Media-Confirmation` 重试。其他冲突不能用该字段解除。

## 数据管理

下表均相对 `/api/travel-data`。仅 GET 盘点允许在已配置认证且来源合法时不带会话。所有 ZIP 操作使用未压缩存储格式。

| 方法与查询 | 用途 |
| --- | --- |
| GET `?mode=inventory` | 返回记录盘点与备份状态，追加 `&scope=changes` 对比上次备份。 |
| POST `?mode=select` | JSON 的 `paths` 指定日记正文路径，获得当前会话内的 `selection`，最多保留最近 8 份选择。 |
| HEAD / GET 无参数或 `?selection=…` | 预检或下载完整、部分 ZIP。HEAD 检查记录、路径、正文编码与容量，返回预计长度，不更新备份状态。GET 在服务端传输完成后按锁内快照更新基准，无法判断浏览器最终是否写盘。同一会话紧接着访问数据时会等待提交和解锁，再次核验会话。 |
| POST `?mode=preview&type=full` 或 `type=selection` | `application/vnd.sqlite3`，仅上传 ZIP 内对应的数据库，最多 512 MiB。结构与内容校验成功返回 `records`，不写入站点库。 |
| POST `?mode=plan` | JSON 对象以所选正文路径为键、当前内容指纹或新增标志 `null` 为值，返回本会话的 `id`。新计划替代上一次选择。 |
| POST `?mode=verify-backup` | JSON 含备份的 `auth`，上限 4 KiB。返回 `verified`，正式导入仍会验证 ZIP 内配置。 |
| POST `?mode=merge` | 上传 ZIP，携带 `X-Travel-Merge-Plan` 时按计划复核指纹并合并所选记录，成功后消费计划。空标识、跨会话、已用或提交前被替换的计划返回 409。省略该请求头可合并独立记录包中的全部记录。保留当前站点认证、会话和资料。 |
| POST 无参数 | **整站导入**，提交完整 ZIP。必须包含 `diary.sqlite` 和认证配置，恢复备份密码。成功后原会话失效。 |
| DELETE 无参数 | **清空日记与个人资料**。保留访问密码，清空前的内容留在回收站。操作前先备份并确认范围。 |
| GET / POST `?mode=recycle-bin` | 读取报告，提交 JSON 的 `revision`、`action` 及目标。支持 `preview`、`restore`、`restore-selected`、`purge`、`purge-selected` 和 `clear`。 |
| GET `?mode=recycle-file&id=…&path=…` | 按回收项目和文件相对路径预览，参数分别编码。支持 `.md`、`.txt`、图片和视频，允许单段字节 Range。 |
| GET / POST `?mode=media-health` | 读取媒体报告，提交 `revision` 与 `action`。用 `paths` 执行 `trash` 或 `remove-missing`，用 `id` 执行 `restore` 或 `purge`。 |

完整与部分记录 ZIP 均须包含有效的 `.secrets/auth.json`，其中有密码哈希。限制下载文件的读取权限。

回收站批量恢复先对各项执行 `preview`，再向 `restore-selected` 提交 `selections`。每项含 `id`、`previewToken`，指定目标或部分恢复时附上与预览一致的 `targetDescMd`、`parts`。部分恢复保留原批次。`purge-selected` 接收整项 `ids`，不可撤销。选择范围及覆盖规则见[回收站](CONTENT_GUIDE.md#回收站)。

部分导入只安装所选记录涉及的文件，改名时移除原正文，未引用的旧媒体留给媒体整理。整站导入和清空会替换 `data/` 目录。三种操作在暂存和回收留存后都检查路径、文件身份、大小和时间戳。部分导入逐个核对待替换文件，整站切换后核对移走的原目录。Windows 逐文件清空时在移动前逐项核对。发现版本冲突时撤回替换并返回 409。外部程序不参与服务的数据锁，导入与清空时应避免同时编辑目录。

导入密码使用请求头 `X-Travel-Current-Password` 和 `X-Travel-Backup-Password`。会话已验证且备份凭据相同时可复用当前认证，若显式提供密码则必须正确。格式与恢复步骤见[备份与恢复](MAINTENANCE.md#备份与恢复)。

## 失败处理

JSON 失败响应含可显示的 `error`，部分错误另有稳定的 `code`。根据 HTTP 状态处理未识别的错误，避免匹配中文文案。

| 状态 | 调用方处理 |
| --- | --- |
| 400 / 405 | 检查请求和方法。未知或重复的 `mode` 不会退回整站操作。全量 POST、DELETE 不接受任何查询参数。下载仅接受单个 `selection`。 |
| 401 / 403 | 重新探测会话、检查来源与令牌。导入时区分 `CURRENT_PASSWORD_INVALID` 和 `BACKUP_PASSWORD_INVALID`。 |
| 409 | 先检查具体代码。快照、文件或回收版本冲突时保留草稿，重新获取最新内容并由用户核对。达到记录上限时返回 `RECORD_LIMIT_REACHED`。 |
| 413 / 415 / 416 | 减小请求、核对媒体类型或纠正 Range。 |
| 429 | 按 `Retry-After` 等待，登录和导入密码分别限速。 |
| 500 且 `code` 为 `DATA_ROLLBACK_INCOMPLETE` | 文件或目录未能完全还原。停止写入并按[维护指南](MAINTENANCE.md#写入故障恢复)保留现场、核对副本。 |
| 5xx、超时或断线 | 检查权限、剩余空间和站点状态。先重读记录或核对备份，再决定是否重试。不要自动重放覆盖、删除与导入。 |

文件服务的错误可能为纯文本。传输中断后可能直接断开连接，下载方需验证长度和归档完整性。
