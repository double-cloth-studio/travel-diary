# 架构说明

## 启动方式与依赖方向

Travel Diary 的个人站点由一个 Node.js 进程提供页面、静态资源和管理 API。浏览器直接运行 ES modules，服务端使用 Node.js 内置模块。日记保存在文件系统，索引、预览、全文检索与装订位置均可从站点内容派生。

| 模式 | 入口 | 运行边界 |
| --- | --- | --- |
| 本机 | `npm start`、`npm run serve`、`node js/server.js` | 默认回环监听。监听范围与写入授权分别配置 |
| 独立服务器 | `scripts/deploy.sh`、`compose.yaml` | Caddy 终止 HTTPS，应用在持久卷内运行 |
| 共享门户 | `compose.portal.yaml` | 应用加入共享网络，网关剥离公开路径前缀 |
| 离线服务器 | `install.sh`、`compose.offline.yaml` | 导入对应架构的镜像，沿用相同的运行目录和管理命令 |
| 静态示例 | `scripts/example.mjs` | 只分发前端和示例资源，修改保存在当前页面内存 |

`js/server.js` 和 `scripts/` 是进程入口。HTTP 处理器负责协议和授权，业务模块负责校验、索引与文件操作。浏览器和服务端共用的纯逻辑放在 `.mjs` 中，不能依赖 DOM、Node.js 文件系统或进程入口。`package.json` 使用 CommonJS，浏览器的 `.js` 由原生模块加载器执行。

### 运行目录

`command-options.js` 解析运行目录。`server-options.js`、`runtime-config.js` 和 `deployment-config.js` 统一解析监听参数、配置文件、公开路径及写入来源。配置检查和实际服务使用相同规则。容器入口 `deploy/entrypoint.sh` 将程序同步到 `/var/lib/travel-diary`，数据和认证留在持久卷。

| 路径 | 内容与生命周期 |
| --- | --- |
| `index.html`、`css/`、`js/` | 页面入口、分层样式、浏览器模块及服务代码 |
| `assets/` | 公共字体、纹理、插画、目录数据和 WASM |
| `example/` | 仅用于示例手账的头像、明信片和短片 |
| `data/travel_data.json`、`data/travel-diary/` | 日期索引、日记元数据和 Markdown 正文 |
| `data/` 下的媒体与 `data/profile/` | 原附件、署名和头像，随数据备份 |
| `.secrets/` | 认证配置，由写入服务及授权备份管理 |
| `.cache/recycle-bin/` | 可恢复的个人内容，随部署备份迁移 |
| `.cache/fonts/`、`.cache/media-previews/` | 可重建的字体和预览，不作为原件来源 |

`scripts/browser-assets.js` 从页面入口递归收集本地样式、图标及静态和动态模块。`scripts/sync-asset-versions.js` 为资源同步版本。`zip-stream.mjs` 使用固定模块地址，保证浏览器与 Node 字节源的类身份一致。

示例构建器从空目录按允许清单复制公共资源。只有该入口带 `data-edition="example"` 标记。`example.mjs` 按需读取 `example-diary.mjs`，在浏览器中保存变更并管理临时媒体 URL。个人站点无法通过查询参数切换为示例。

## 阅读与导航

`app.js` 管理当前路由、阅读来源、页面位置、焦点与弹窗。加载阶段并行读取署名和日记资料。封面先显示，索引完成前保留一次开书意图。直接访问内页按 URL 渲染目标。资料读取失败时提供可聚焦的重试入口。

| 地址 | 页面状态 |
| --- | --- |
| `#cover` | 合书。当前标签页内再次打开可恢复阅读位置 |
| `#preface` | 扉页与工具箱。`panel=recycle`、`media`、`delete`、`export` 对应回收站、媒体整理、批量删除和部分导出 |
| `#ledger` | 目录。`view=notes` 或 `view=trips` 选择视图，搜索、年份、地点、媒体和排序进入地址 |
| `#archive` | 地点统计、国家与地区索引、全部相册入口 |
| `#place?country=CN&area=…` | 地点档案，可用 `locality` 进一步限定目的地 |
| `#trip?id=…` | 行程摘要、沿途日记与媒体。无标识的 `#trip` 打开目录行程视图 |
| `#entry?id=…` | 日记详情。`from` 可保留媒体、回收站、删除和导出入口 |
| `#photos?all=1` | 全部相册。使用 `id`、`trip` 或地点参数可限定相册范围 |

路由中的键和路径按 URL 编码。旧 `province`、`city` 参数按地点模型归一化。返回目录时优先恢复原记录和链接焦点，宽度与分段匹配时复用已测高度及年份滚动位置。管理窗口从详情页返回时恢复筛选、勾选与焦点。刷新后依 URL 重建可恢复的页面状态。

### 从文件到阅读顺序

1. `data.js` 加载索引和国家目录，检查日期、正文路径类型及记录标识。正文最多八路并发，同一路径在本批只请求一次。加载信号可终止已过期的批次。
2. `location.mjs` 统一国家、行政区和目的地。`record-identity.mjs` 处理稳定标识，`ledger-index.mjs` 保留旧地址映射。字段约定见[元数据与手工维护](CONTENT_GUIDE.md#元数据与手工维护)。
3. 列表加载提取标题与搜索文字，进入日记才用 `recordBodyHtml` 排版正文。编辑预览和单篇重试共用同一套受限 Markdown 转换与转义。单篇正文失效不阻断其他记录，重试成功后同步更新所属区域的搜索文本。
4. `travel-model.js` 在独立数组上按日期稳定排序。`visits.mjs` 按首次出现顺序分组，档案、行程、统计和装订共享同一组记录对象。倒序按日期组反转，同日记录仍按录入顺序显示。`analytics.mjs` 提供概览及未筛选统计快照。
5. 行程键对应固定的相邻位置。日记按当前目录、地点或行程确定阅读范围，页码沿用来源顺序，上一篇与下一篇按日期衔接。同一数据模型只缓存一个来源的阅读顺序。

目录以 64 条为上限分段，首段直接排版，离屏段通过 `content-visibility` 延后布局。只更新筛选条件且结果顺序相同时保留现有列表节点。手机高度不超过 700px 或年份按钮超过九枚时，年份栏允许横向滚动。

### 书本与翻页

`book-model.mjs` 以米、千克、秒和弧度描述封板、纸芯、书脊、封扣和照明，物理步长为 1/120 秒。每篇日记、地点或行程档案及有内容的相册占用跨页。纸量随内容增加，到 666 页封顶。超过时多个位置映射到同一物理纸张，逻辑页数及导航保持完整。筛选、滚动和窗口尺寸不改变装订总量。

| 模块 | 职责 |
| --- | --- |
| `book-cover.mjs`、`book-view.mjs` | 封板开合、视角与书壳。旋转视角只在桌面精细指针设备点按后加载 |
| `bookmark-model.mjs`、`bookmarks.mjs`、`ribbon-model.mjs`、`book-ribbon.mjs` | 章节布签、铆钉、年份纸签及织带的受力、夹持与绘制 |
| `book-drag.mjs` | 主指针方向、抓点、速度、取消和松手后的落页判定 |
| `page-turn.mjs` | 协调单次内页的资源等待、手持、自动播放、折返、连翻和收尾 |
| `book-motion.mjs` | 播放时钟、帧回调、快进、取消句柄和纸带数量预算 |
| `paper-model.mjs`、`page-curl.mjs` | 纸叠运动、双面曲面、阴影和附着物投影 |
| `book-snapshot.mjs`、`book-pages.mjs` | 裁剪可见区域，隔离副本标识，保留阅读位置并在交接后移除副本 |
| `book-mesh.mjs` | 合并正反纸面、回形针和随页布签，上传图集并绘制 WebGL 网格 |

自动翻页先卷起外角。初始画布在获取图形上下文前按视口和像素预算确定大小，空缓冲回收后重建时先给卷角一帧绘制机会。普通翻页最多等可见相纸 24 毫秒，手机正翻、连翻和手持不等相纸。内页必需资源的等待上限是 240 毫秒。封板开合单独处理。

图集提交后，曲面投影和显卡回执并行等待。投影就绪后抵扣部分起手时间，手机回翻从左侧视口以外接入。桌面与手机自动翻页在等待网格超过 210 毫秒时用现有平页完成翻动。手机只旋转可见部分，长文不会建立与全文等高的合成层。无法使用网格的浏览器使用 CSS 纸带，数量按准备耗时在 12、18、24 之间调整。画布像素上限为 240 万，初始画布在同一视口的连续翻动中复用，空闲五秒后释放绘制缓冲。

横拖超过方向阈值才捕获指针，预览期间不写浏览历史，松手确认后提交。取消恢复来源、选中视图和滚动位置。快速连续输入保留最后一个目标，返回起点时沿当前姿态折返。临时副本不参与焦点和可访问性树，结束、异常及取消均释放资源并恢复真实纸面。减少动态效果时直接切换。

桌面左右页独立滚动。手机在 760px 及以下使用连续纸面和顶部书签，固定背景只覆盖视口。日记、地点与行程底栏提供页角、页码和「页首」。距屏幕左右边界 16 至 46px 的非交互纸面支持向内横拖，长文抓点按可见纸面计算。保留外沿、选区、可交互元素、纵向滚动和缩放操作。

### 相册与预览

`media-gallery.js` 按记录和附件顺序构造相册。`photo-sleeve-virtual.mjs` 只挂载视口附近的行。换列、字体就绪或标题高度变化时，以可见附件或分组标题作为滚动锚点。查看器使用完整结果集，因此可以跨渲染窗口切换图片和视频。

`media-preview.mjs` 管理缩略图加载、预取和释放，`media-original.mjs` 独立管理原图。服务端的 `media-preview-store.js` 核对原件指纹、预览尺寸和格式，`media-preview-generator.js` 合并相同预览请求。后端浏览器无法生成时允许前端按原件版本回传 JPEG，写入前复核版本。缓存故障不改变原件。

## 编辑与存储

| 边界 | 实现 |
| --- | --- |
| 写入能力 | `writer-protocol.mjs` 声明协议。`writer-capability.js`、`record-password.js` 探测能力并显示设密、登录及换密窗口。`writer-auth.js` 和 `auth.js` 管理站点会话、限速及认证配置 |
| 编辑与草稿 | `record-editor.js`、`markdown-editor.js`、`record-suggestions.mjs` 管理编辑、预览与地点补全。`draft-archive.mjs` 支持草稿 ZIP 及兼容格式 |
| 输入与媒体 | `record-input.mjs`、`photo-uploads.mjs`、`file-limits.mjs` 和 `slug.mjs` 共用输入、路径与容量约束。`media-time.mjs` 按需读取媒体时间 |
| 写入事务 | `record-store.js` 处理请求，`record-write.js` 实施记录与资料变更。`data-path.js`、`data-lock.js` 和 `data-error.js` 统一路径、锁和错误处理 |
| 数据管理 | `data-api.js` 按方法和模式分派请求。`data-archive.js`、`record-backup.mjs`、`record-diff.mjs` 负责整站归档、部分备份和差异检查 |
| 文件与归档 | `file-stream.js` 提供 Node 文件字节源和请求暂存。`zip-stream.mjs` 处理随机读取、分块 CRC32、ZIP 和 ZIP64 |
| 媒体及回收 | `media-health.js` 检查引用，`recycle-bin.js` 保存并恢复记录、附件及整站内容。管理页面由 `media-manager.js` 和 `recycle-manager.js` 提供 |

首次打开编辑器、备份工具、媒体整理或回收站时才加载相应模块。同一工具共用下载任务。响应到达后检查当前路由和请求身份，避免切页后打开过期窗口。模块下载失败可从原入口重试。

写入请求先做来源、权限和输入检查。涉及共享内容的提交在数据锁内重新检查授权、路径与目标版本，暂存新文件并复核引用，提交失败按事务记录回滚。上传、归档和恢复按块处理。遇到回滚失败或上传结束后连接中断，按[写入故障恢复](MAINTENANCE.md#写入故障恢复)核对磁盘状态。

`operation-progress.js` 负责上传进度、下载预检与浏览器下载交接。传输回执、提交确认和登录会话有独立生命周期。完整导入、部分合并、草稿与回收站的兼容范围见[内容维护指南](CONTENT_GUIDE.md)。请求字段、状态码和兼容约定见 [HTTP 接口](API.md)。

## 资源服务与样式

`asset-handler.js` 同时检查请求路径与真实文件路径。公共脚本、样式和素材支持条件请求，个人内容沿用独立的缓存和访问策略。`asset-compression.js` 合并同版本压缩任务，限制并发与缓存总量。读取时校验文件身份，范围请求传输原始字节。`scripts/build-fonts.mjs` 复用校验摘要作为字体响应的 ETag，服务端字体压缩在 Worker 内执行。

`css/journal.css` 统一加载分层样式。基础排版、书壳、目录、档案、日记和响应式规则按文件分工。拟物材质、手机连续纸面、封板和管理工具在对应样式层中定义。资源清单和字体回退见[资产管理规范](ASSET_MANAGEMENT.md)，交互和性能检查见[验证指南](VERIFICATION.md)。
