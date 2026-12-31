# 资产管理规范

## 目录与用途

`data/` 保存使用者的个人内容，`assets/` 保存共享资源；按用途分类，头像属于个人资料，页面背景属于设计资产。

`example/` 只放公开的演示素材。示例扉页和手机页眉共用[戴旅行帽的小公马头像](../example/traveler.webp)。`js/example-diary.mjs` 引用按行程命名的 WebP 明信片和 `sunrise.webm`。补充示例时请使用可公开分发的素材，不要引用个人目录或其缓存。

```text
.diary/
└── diary.sqlite           # 日记、附件关联、媒体指纹和备份基准
data/
├── travel-diary/YYYY/     # Markdown 正文
├── photos/                # 原始旅行照片
├── videos/                # 原始旅行视频
└── profile/               # profile-picture.png、owner-name.txt
.cache/
├── fonts/                 # 自动生成的 WOFF2、字体 CSS 及校验元数据
├── media-previews/        # 自动生成的压缩图片与视频封面
└── recycle-bin/           # 可恢复的日记、媒体及整站快照，清理缓存时保留
.secrets/
└── auth.json              # 服务端认证哈希
assets/
├── catalogs/              # 国家与中国省市区目录
├── fonts/                 # TTF 源文件及字体许可证
├── wasm/                  # 字体构建工具的本地 WASM、加载器、来源与许可证
├── images/backgrounds/    # 桌面背景
├── images/icons/          # 浏览器标签页和窄屏合书铭牌图标
├── images/pages/          # 封面、纸页及页面图像
└── textures/              # 纸纹等共用材质
```

| 资源 | 用途 |
| --- | --- |
| `travel-diary.svg` | 个人版和示例的标签页、窄屏合书铭牌共用这枚图标。摊开的书页托住雪山与日出，右页垂下红书签。更新时运行 `npm run assets:version`，在浅色和深色背景上检查 16、32px 的标签页图标，再检查黄铜铭牌上的 30px 图标。 |
| `body-background-travel-diary.webp` | 全局桌面背景。 |
| `leather-mountain-cover.webp` | 山景按原图比例铺满封板高度，方背前肩从同一张图的素皮区域取材。压金标题只留在正面，封扣、侧面横筋和缝线由 HTML 与 CSS 绘制。 |
| `left-page-ledger-travel-diary.webp` | 目录、地点、日记及附件页的纸面背景，也是基础纸页的默认背景。 |
| `left-page-profile-travel-diary.webp` | 扉页与归档的纸面背景。 |
| `paper-grain.png` | 共用纸纹。 |
| `paper-worn-edge.svg` | 可沿长边平铺的纸边、暗部和细纤维。桌面按页绘制，手机只沿连续纸面外圈绘制。 |
| `data/profile/profile-picture.png` | 个人头像，替换同路径即可更新。 |
| `data/profile/owner-name.txt` | 扉页署名，缺失时回退默认值。 |

## 命名与引用

通用资源使用小写英文、数字和连字符，名字表达用途，同类资源放在同一子目录。日记、媒体路径由编辑器生成，规则见 [内容指南](CONTENT_GUIDE.md#文件路径与媒体)。新增纹理前先检查可否复用现有纸纹。

浏览器的资源与数据地址相对公开页面解析。Node 从程序目录提供 HTML、CSS、模块和 `assets/`，从运行目录提供 `data/` 与专用缓存接口。`css/` 下图像与纹理引用使用 `../assets/...`。`js/app.js` 以模块地址为基准加载 `../.cache/fonts/diary-kai-core.css`，资源版本由同步脚本维护。头像入口保留 `data-src`，相框进入可见区域后才读取预览并设置 `src`，不要随意改名。封面位图仅在显示封面时由 CSS 加载。运行字体、图片、拼音与目录均保存在本地，不添加运行时 CDN 依赖。

桌面、封面与纸页图像使用 WebP，保留原始像素尺寸与构图，以质量 85 编码并保留透明通道；四张图像合计约 1.56 MB。共用纸纹及个人头像继续使用 PNG。替换资产时同步所有 CSS 引用，不保留重复的 PNG 备用图。

`.secrets/` 存放本机认证配置，整个目录由 Git 忽略。个人内容与认证均不能进入镜像或公开示例。

运行卷包含 `.diary/`、`data/`、`.secrets/` 和 `.cache/`。网页备份携带独立业务库及认证哈希。运维快照包含运行库、原件、认证和回收文件，配置及派生缓存不在其中。详见[备份范围](SQLITE.md#备份选择)。

## 媒体预览

`.cache/media-previews/` 保存派生 JPEG 及元数据。原媒体、预览和元数据须为独立普通文件，路径中不允许符号链接及 junction。每个请求独立检查原文件，同版本的并发请求共享缓存读取。读取时校验源文件签名、JPEG 结构和 SHA-256。没有摘要的既有缓存仍按签名和 JPEG 结构校验。缓存全部有效时，批处理无需启动浏览器。

后端按需生成和批处理使用单独的回环服务，只允许当前任务需要的脚本、原媒体和预览。服务停止时等待后台浏览器退出。缺少浏览器或无法解码时的前端处理见[维护指南](MAINTENANCE.md#媒体预览)。

## 字体

当前使用 LXGW WenKai Mono 常规 / Medium 和 Source Code Pro 常规 / Bold，封面英文副题与扉页印章共用 Cormorant SC Bold。`assets/fonts/` 保留 TTF 源文件与许可证，生成的完整 WOFF2、两种字重的 `*-core.woff2`、`diary-kai-core.css` 和校验元数据统一保存在 `.cache/fonts/`，由 Git 忽略且不进入备份。

印章字体来自 Google Fonts 的 Cormorant SC，采用 SIL Open Font License 1.1，许可保存为 `assets/fonts/CormorantSC-OFL.txt`。

两种轻量字重在一次构建中共用同一份字符集合。服务再次收到字体请求时会检查文字文件的路径、文件标识、大小及时间；文件集合和版本都相同时，直接复用内存中的字集。文字变化后按 UTF-8 分块重新收集，字集变化时重新压缩。调整段落顺序或重复用字可继续使用已有的字体。

服务与 `fonts` 命令共用字体缓存逻辑。分开指定运行目录时，源字体和界面文字来自当前程序，日记文字只从所选运行目录的 `data/` 收集，产物写入该站点的 `.cache/fonts/`。请求只接受预定义字体及 CSS 名称，逐级检查源文件和缓存目录，拒绝符号链接及 junction。服务首次读取某个 TTF 时计算 SHA-256，后续按文件标识、大小和纳秒时间戳复用摘要；源文件改变时重新读取。返回 WOFF2 前仍检查生成内容的 SHA-256。缓存缺失、损坏或输入变化时先生成再响应，临时文件写入后原子替换。同一字体的并发请求共享任务，服务端使用 Node.js 内置 Worker 压缩字体以保持其他请求可响应，失败后允许重新请求。

字体工具通过 Node.js 内置 API 加载 `assets/wasm/` 的 HarfBuzz 与 WOFF2 WASM，无需安装 npm 依赖、外部命令或联网。字体 CSS 优先声明完整字库，再按实际 cmap 声明轻量字集的 `unicode-range`，轻量字体 URL 带内容哈希。新增文字刷新轻量字集，轻量字集以外的字符按需请求完整字库。拼音字典、全国地点目录、缓存、回收站、日志及测试输出不纳入首屏文字收集。

个人站点并行请求字体样式和旅行索引，各字重使用 `font-display: swap`，加载时可用系统字体阅读。翻页时的资源等待与回退见[书本与翻页](ARCHITECTURE.md#书本与翻页)。

示例从自身的 `assets/fonts/diary-kai-core.css` 加载字体。`npm run example` 直接引用 TTF。`npm run example:build` 仅采集公开示例文字，生成 WOFF2 子集并保留 TTF 回退。部署命令输出的整个子目录，保留其中的 HTML、CSS、模块、`assets/` 和 `example/`。

缺失字体先由服务自动生成。轻量字集生成失败时 CSS 仍声明完整字体，字体请求生成失败后浏览器继续尝试完整 WOFF2、同字重 TTF 源文件，最终使用系统字体。字体 CSS 无法落盘时可从内存返回生成的样式。源字体本身没有的字符由字体栈继续回退。

`fonts` 补齐完整字体及轻量字集，`fonts:core` 只补齐轻量字集和 CSS。`fonts:subset` 保留显式子集缓存生成能力，运行时完整字体请求会重新生成完整字库。清理缓存后下次访问自动补齐，生成产物无需提交。源字体或生成器实现变化后会重新校验并按需构建。升级后第一次压缩完整字库可能较慢，可提前运行 `npm run fonts`。

字体命令见 [README](../README.md#字体与地点目录)。工具来源、固定版本、许可证与更新方法见 [WASM 说明](../assets/wasm/README.md)。

## 地点目录

| 文件 | 来源与作用 |
| --- | --- |
| `assets/catalogs/countries.json` | ISO alpha-2 国家目录，名称来自固定的 Unicode CLDR 数据，含中英文名称、别名和行政区标签。 |
| `assets/catalogs/china-locations.json` | 固定的 `cn-division` 数据，提供大陆省级行政区及地级、区县候选，用于中国目的地省份反查。 |

生成文件保存来源信息；以各上游项目的授权说明为准。更新脚本仅在维护时联网，单次请求 30 秒超时，普通启动不会拉取上游。复用项目保留完整目录，不按个人旅行范围裁剪，也不在运行时代码另建一份国家表。

重新生成固定版本的目录并校验，命令见 [README](../README.md#字体与地点目录)。

## 清理与替换

替换图片后检查屏幕裁切、长宽比和移动端纸页叠层。修改字体后运行生成命令和测试。带版本参数的资源通过 `npm run assets:version` 同步引用。

删除公共资源前，检查 `index.html`、`css/`、`js/`、脚本、示例构建清单、测试和文档中的引用，包括动态拼接的路径。保留运行和维护所需的字体源文件、许可证与地点目录。个人媒体使用[媒体整理](CONTENT_GUIDE.md#媒体整理)核对引用。
