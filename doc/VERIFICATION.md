# 验证指南

## 本机回归

使用已安装安全补丁的 Node.js 24，在仓库根目录运行。项目没有 npm 安装步骤。配置检查和两项 `--check` 只验证，不自动修复。字体命令会写入可重建的缓存。若需隔离，请用独立源码副本和合成数据。

```bash
node scripts/check-runtime-config.js
node scripts/sort-travel-data.js --check
node scripts/sync-asset-versions.js --check
npm run fonts
npm test
git diff --check
```

| 变化范围 | 可单独执行的测试 |
| --- | --- |
| 路由、目录、筛选和媒体展示 | `node --test tests/app.test.mjs tests/ledger-index.test.mjs tests/media-lazy-loading.test.mjs` |
| 装订、开合书、曲面与响应式样式 | `node --test tests/app.test.mjs tests/shell.test.mjs tests/performance.test.mjs` |
| 菜单、进度、编辑器与附件排序 | `node --test tests/custom-select.test.mjs tests/operation-progress.test.mjs tests/markdown-editor.test.mjs tests/media-reorder.test.mjs` |
| 相册换列、解码与查看器 | `node --test tests/photo-sleeve-virtual.test.mjs tests/photo-sleeve-loading.test.mjs tests/media-original.test.mjs tests/photo-viewer-transform.test.mjs tests/photo-viewer-caption.test.mjs tests/video-viewer-seek.test.mjs` |
| 权限、会话、输入和持久化 | `node --test tests/writer-integration.test.mjs tests/record-store.test.mjs` |
| 文件、归档、导入导出和恢复 | `node --test tests/data-archive.test.mjs tests/record-backup.test.mjs tests/record-management.test.mjs tests/recycle-bin.test.mjs` |
| 缓存及请求语义 | `node --test tests/assets-http.test.mjs tests/media-preview.test.mjs tests/build-media-previews.test.mjs` |
| 文档相对链接、标题锚点及 CI | `node --test tests/documentation.test.mjs tests/workflow.test.mjs` |

静态资源测试通过目录别名启动站点，验证主页仍可读取。Windows 上也可将 `TEMP` 指向带 `\\?\` 前缀的临时目录，单独运行 `assets-http`、`deployment` 和 `runtime-config` 测试，复核不同路径写法下的行为。

## 浏览器与部署

在独立站点准备一趟包含两个不同地点的行程和一篇无关日记。桌面搜索其中一个地点应只显示匹配项，进入行程仍应看到两篇日记。缩窄到 390 像素，打开详情检查正文、横向溢出、工具箱键盘退出和焦点恢复。另需覆盖空站点、正文缺失、断线重试和有草稿时取消操作。自动化中的 DOM 模拟不能替代设备和浏览器验证。

容器测试全程使用虚拟资料、临时密码和专用卷。先执行[独立部署验证](DEPLOYMENT.md#本地验证)，再运行[断网安装](OFFLINE_DEPLOYMENT.md#断网演练)与[共享门户](PORTAL_DEPLOYMENT.md#验证命令)。后两项需要支持特权容器的隔离测试环境。仅用可信代码和本地验证包，避免把生产目录挂入演练环境。

### 书本与交互回归

在桌面和手机分别从封面进入扉页，按笔记和行程浏览目录，再从归档走到地点、行程、日记和媒体。检查按行程、地点和全部媒体聚合的结果。用合成记录构造同一天的多篇日记、长标题和路径、长正文、60 项、61 项和数百项媒体。保留有内容、空档案、字体未命中、无效图片、请求超时及重试的截图。

- 尺寸覆盖 1920×1080、1440×900、1360×850、1280×720、1024×768、1024×540、820×1180、761×900、760×900、430×932、390×844、375×667、320×568，以及 844×390 和 667×375 横屏。单独验证 125%、150%、200% 浏览器缩放。设备像素比和浏览器缩放应分开记录。
- 从真实页面截取开书、合书、向前与向后翻页的静止画面。等首帧副本撤下，用 Web Animations API 暂停同一组动画，按原时长的 0%、10%、25%、40%、50%、65%、80%、95%、100% 定位。每次等两次绘制回调再截图，最后继续播放并比对真实页面。另按正常速度检查节奏、黑白闪动与结束清理。
- 核对书脊、封扣、页边、环形印字、滚动槽、底角按钮、织带和顶部导航。对照静止画面与首尾帧的文字位置。在中缝两侧取相同宽度，对照静止、准备、起翻和落页的明暗。纸面横越书脊时自然遮挡中缝，单独检查纸背。用临时白纸和红底检查纸带内侧有无透底，重点加密侧转阶段的取样。合书前试一次深链接与窗口缩放。
- 正反快速翻页 30 次，再连点 30 次，开合书 15 次。在动画中切换标签页、失焦、旋转、调整尺寸和切换减少动态效果。检查最后一次目标、返回来源、年栏横向位置、滚动高度和焦点。回到同一页，比较活动动画、监听器、DOM 及回收垃圾后的堆大小。
- 用 Tab、Shift+Tab、Enter、Space、Escape、方向键、触摸及带修饰键的链接分别操作。检查手机夹层与菜单、编辑和预览、附件分组拖动、媒体缩放旋转和全屏、进度、取消、嵌套弹窗与保存失败。确认关闭后解锁且焦点仍在可见入口。

## 性能基准

`npm run benchmark` 可以一次运行四个基准。比较版本时使用同一台机器、同一个 Node.js 可执行文件和相同换行方式，在两个独立的干净源码副本运行。旧版本缺少脚本时，把相同的 `tests/benchmarks/` 复制到旧副本，保留原有业务源码与测试辅助模块。结束高负载构建后再测，保留波动和负收益。不要把机器相关的毫秒数设为 CI 门槛。

| 命令 | 负载与统计口径 |
| --- | --- |
| `node tests/benchmarks/diary.mjs` | 3000 篇日记、1500 个地点、15000 个附件。3 次预热，11 次取中位数。仅计模型和 HTML 生成，不含 DOM 排版与绘制。 |
| `node tests/benchmarks/http.mjs` | 真实回环 HTTP，递归解析入口引用的脚本和样式，含按需加载的模块。请求 gzip 并逐文件核对解压字节，统计正文传输量，不含入口、字体、图片、日记和响应头。 |
| `node tests/benchmarks/archive.mjs` | 一篇日记、一张引用图片及 1000 个未引用文件。一次预热，五次预检和释放锁取中位数，记录最后一轮文件状态调用次数与预计 ZIP 长度，不含实际下载。 |
| `node tests/benchmarks/previews.mjs` | 64 KiB 模拟 JPEG，单路及同路径 16 路并发。5 批预热，81 批取中位数和每批平均文件系统调用次数，不含解码与浏览器启动。 |

### 浏览器翻页基准

命令行基准没有浏览器的样式、排版、绘制和合成成本。用同一台设备和浏览器加载两个隔离版本，固定合成内容、缩放、视口、字体缓存和媒体预览缓存，交替测量。记录浏览器版本、图形后端、显示器刷新率、空闲帧周期和 CPU 降速倍率。单独标识首次运行、追踪采样和热运行。

1. 分别生成 100、1000、3000 篇记录。桌面 1360×850 从扉页到日记目录，手机 390×844 从目录到归档。播放期间只统计 `.book-curl-strip .ledger-entry` 或 `.mobile-page-strip .ledger-entry`，区分真实行、隐藏行和保高占位。回到目录重新数真实链接，滚至末页打开记录再返回。
2. 记录导航开始、首次构造曲面、动画播放与过渡层移除的时间。准备期包括路由渲染、资源等待、创建副本和开始播放前的绘制。两秒限制只覆盖资源等待。把动画播放和清理与准备分开统计。按钮按压到样式首次变化需要独立测量。
3. 统计播放期间相邻 `requestAnimationFrame` 时间戳差值的 P95，以及严格超过空闲中位帧间隔两倍的占比。高刷新屏同时按物理刷新周期核算。用 Performance 面板核对合成帧、长任务和重绘。回调间隔不能直接换算成实际呈现帧率。总计以合并后的帧样本计算，不平均各场景的百分位数。
4. 分开测试 CPU 降速和逻辑处理器数量。后者以 `navigator.hardwareConcurrency` 为准，四核及以下使用 12 条纸带，其余设备在单页宽度小于 520px 时使用 18 条，其他宽度使用 24 条。检查没有持续后台动画、重复解码、滚动锁或临时节点。保留资源不足、异常间隔和慢样本的说明，不将这些机器相关结果设成 CI 门槛。

### 2026 年 12 月 12 日对照

Windows x64、Node.js 24.24.0，同机对比 `dc8e8e3` 和本次改动，两份临时源码统一使用 LF，每组使用相同的基准文件。以下是一次配对运行，绝对时间随磁盘、后台负载和 JIT 变化。

同日 Windows 本机原版通过 758 项测试。重构后 Node.js 24.24.0 与 26.13.0 各通过 810 项，无跳过。最后一次复验前，连续下载后立即导入曾偶发 409。补上同会话提交等待和重新鉴权后，远程写入与会话集成测试连续 5 轮各通过 18 项。Linux AMD64 容器通过独立部署、断网安装及共享门户演练，断网与门户演练在最后一次会话时序修复前完成。桌面 Chrome 和 390 像素视口验证了搜索与行程范围、正文查看、工具箱退出和焦点恢复。该记录不涵盖 ARM64、真实手机、公网证书签发、生产隧道或实际发布。

| 指标 | 原版 | 重构后 |
| --- | ---: | ---: |
| 脚本和样式传输字节 | 1,418,137 | 420,079 |
| 构建档案 | 18.82 ms | 10.33 ms |
| 按地点排序并筛选 | 91.25 ms | 3.27 ms |
| 目录 HTML | 38.86 ms | 17.63 ms |
| 全部媒体 HTML | 36.41 ms | 12.42 ms |
| 部分导出预检 | 97.27 ms、2018 次 stat/lstat | 2.80 ms、13 次 stat/lstat |
| 完整导出预检 | 93.34 ms、2018 次 stat/lstat | 60.53 ms、1015 次 stat/lstat |
| 16 路预览 | 2.526 ms、224 次 lstat、32 次 readFile | 1.047 ms、74 次 lstat、2 次 readFile |
| 单路预览 | 0.889 ms | 0.957 ms |

脚本与样式从 55 个增至 58 个，原始字节增至 1,421,317，其中 54 个响应使用 gzip。传输字节减少约 70.4%，不代表真实首屏时间缩短相同比例。部分和全部归档分别保持 5、1004 个条目，预计长度分别保持 1819、204369 字节。预览增加内容摘要复核，单路仍为 14 次 lstat 和 2 次 readFile，此次多耗时 0.068 ms。

## 依赖检查

项目没有 npm 依赖树。检查运行环境时分别核对 Node.js、容器基础镜像、浏览器、Caddy、[随仓库分发的 WASM](../assets/wasm/README.md) 和拼音模块。比对来源、许可证与摘要，更新后执行对应离线构建和回归。仅查询 npm 公告不能覆盖内嵌原生库、未知版本文件或系统软件包。

2026 年 12 月 12 日核对了 [Node.js 安全公告](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)。建议使用已修补的受支持版本，本次以 Node.js 24.24.0 复验。npm 批量公告查询对清单中的 `harfbuzzjs@1.6.4`、`wawoff2@2.0.1` 未返回匹配项。`js/vendor/pinyin-pro.mjs` 未标明足以核实的版本，不能据此排除风险。
