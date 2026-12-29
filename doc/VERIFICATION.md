# 验证指南

在项目根目录使用 Node.js 24。项目无需安装 npm 包。浏览器演练使用示例手账，涉及写入、备份、删除和恢复时使用独立临时站点及合成数据。

## 本机回归

```bash
node scripts/check-runtime-config.js
node scripts/sort-travel-data.js --check
node scripts/sync-asset-versions.js --check
npm test
git diff --check
```

配置检查会显示本机配置和浏览器路径，不要把输出提交到仓库。字体测试可生成 `.cache/fonts/`。在计时前运行 `npm run fonts` 可以将字库首次构建成本与重复请求分开。

| 改动范围 | 可单独运行的测试 |
| --- | --- |
| 数据、目录与路由 | `node --test tests/data.test.mjs tests/ledger-index.test.mjs tests/app.test.mjs` |
| 装订、卷页与手势 | `node --test tests/book*.test.mjs tests/paper-model.test.mjs tests/page-turn.test.mjs tests/shell.test.mjs` |
| 编辑与附件 | `node --test tests/markdown-editor.test.mjs tests/media-reorder.test.mjs tests/operation-progress.test.mjs` |
| 相册和原图 | `node --test tests/photo-sleeve-virtual.test.mjs tests/photo-sleeve-loading.test.mjs tests/media-original.test.mjs` |
| 会话、写入与冲突 | `node --test tests/writer-integration.test.mjs tests/record-store.test.mjs` |
| 备份、导入与恢复 | `node --test tests/data-archive.test.mjs tests/record-backup.test.mjs tests/record-management.test.mjs tests/recycle-bin.test.mjs` |
| 静态资源和缓存 | `node --test tests/assets-http.test.mjs tests/build-fonts.test.mjs tests/media-preview.test.mjs` |
| 文档、示例和发布 | `node --test tests/documentation.test.mjs tests/example.test.mjs tests/workflow.test.mjs` |

## 浏览器验收

运行 `npm run example`，打开 [示例手账](http://127.0.0.1:9001/)。记录浏览器版本、视口、设备像素比和动态效果设置。检查页面文字、焦点、地址、滚动位置、控制台错误与失败请求。

### 阅读与翻页

| 场景 | 预期结果 |
| --- | --- |
| 从封面进入，或直接访问 `#preface` 和 `#ledger` | 加载时连续打开只执行一次。直接访问内页无多余开合动作 |
| 扉页、目录、归档、日记及相邻篇目 | 等待首帧时旧页平放，整次翻动连贯且只播放一次，布签与纸页落在正确侧。手机不显示拿起书本的控件 |
| 快速连点、反向切换、后台再返回、旋转屏幕 | 最终 URL、书签和正文一致。无残留副本、指针捕获或不可操作的真实页面 |
| 首末篇、单篇、同日多篇、空目录、无搜索结果 | 无越界链接。筛选范围、同日次序和页码正确。空状态有明确的下一步 |
| 目录搜索后打开日记并返回 | 保留中文输入法组合文本、筛选和阅读位置。焦点回到可见入口 |
| 桌面双页，建议 1360 × 850 | 左右页独立滚动。拖书边和页角可以翻页，滚动槽、正文选取和链接可用 |
| 桌面目录滚动后拿起书本，拖动旋转再按 Esc 放回，另试拿起途中直接放回 | 在普通和高像素比下逐帧检查。原页与立体纸带交接时双页图文连续，无棕色竖条或重影。放回后保留滚动位置，焦点留在「拿起书本」 |
| 桌面字体加载缓慢、图片解码失败或显卡回执延迟 300 至 600 毫秒 | 仍使用可用的 WebGL 网格，确认图集后再挂载曲面。主动画从零开始，翻下一页时不会因为本次延迟而改用纸带 |
| 桌面浏览器一秒未交付图集或提交后一秒仍无回执 | 从扉页进入目录并回翻，逐帧检查正面卷起、纸背越过书脊、布签换边和落页。迟到的回执不能触发第二次播放。一次超时后下一页仍尝试网格 |
| 桌面连续两次超时或明确拒绝绘制 | 五秒内连翻直接使用纸带，五秒后可重新使用网格。图形上下文丢失后恢复时可立即重试 |
| 手机竖屏 320 × 568、390 × 844，横屏 667 × 375 | 连续纸面没有横向溢出，底栏不遮住最后一项，年份栏可浏览到两端。点「页首」恢复阅读区焦点 |
| 详情页从距边缘约 24px 处向内横拖 | 可前进和返回。中途取消回到原页及原滚动位置。纵向滑动、双指缩放及可交互元素不触发翻页 |
| 禁用动态效果、键盘操作、跨越 760px 断点 | 关闭动效时直接切页。方向键、Tab、Escape 不抢占输入框和对话框。夹层关闭后焦点可见 |

要模拟部分纸带延迟绘制，在浏览器动画面板将拿起暂停在约 28% 处，放回则暂停在约 72% 处。临时添加 `.binding-page:nth-child(odd) { visibility: hidden; }`，确认双页仍显示完整图文，没有透出封板。移除这条规则后再继续播放。

### 编辑、媒体与故障处理

- 在示例中修改正文、切换预览、导出再导入草稿、调整图片与视频顺序。刷新后示例回到初始内容。
- 打开长相册，快速滚动再改变列数。检查可见锚点、离屏资源释放、查看器跨组切换、视频播放与键盘控制。
- 用临时个人站点检查新增、编辑、删除、部分导出、媒体整理与回收站。确认首次进入工具才加载对应模块，加载期间离开不会弹出过期窗口。模拟一次模块请求失败并重试，确认仍经过认证。
- 模拟索引、单篇正文、字体、预览和原件加载失败。正文重试成功后同时检查目录和地区归档搜索。原件丢失应显示文件路径或可操作提示。
- 在隔离目录中检查登录过期、上传中断、重复保存、并发编辑、导入同名冲突及恢复失败。确认未授权操作不能提交，失败时原数据可读且没有遗留写锁。

## 性能基准

运行 `npm run benchmark`，或分别执行下表命令。使用相同的运行环境、数据规模、换行方式和缓存条件进行比较。时间受 CPU、文件系统和后台负载影响。

| 命令 | 测量范围 |
| --- | --- |
| `node tests/benchmarks/diary.mjs` | 3,000 篇日记、1,500 个地点、15,000 个附件。预热 3 次，取 11 次中位数。涵盖模型、筛选、生成 HTML 与相邻篇目查找 |
| `node tests/benchmarks/http.mjs` | 通过回环 HTTP 请求 gzip 并逐文件核对解压字节。分别统计阅读入口静态脚本、含按需模块的全部脚本与样式。排除 HTML、照片、字体、响应头与协议开销 |
| `node tests/benchmarks/archive.mjs` | 一篇日记、一张引用图片及 1,000 个未引用文件。测量归档预检、释放锁、文件状态调用和预计大小 |
| `node tests/benchmarks/previews.mjs` | 64 KiB 模拟 JPEG，单路与同路径 16 路并发。测量热缓存请求和文件系统调用 |

### 翻页测量

在浏览器性能面板中分别测量首次打开、连续翻动和空闲五秒后的首次翻动。固定视口、刷新率、缩放、图形后端和字体状态，分别使用网格、CSS 纸带及减少动态效果模式。

1. 从输入事件开始计时，记录纸面开始翻动和目标页可操作的时刻。用录屏或逐帧截图确认从静止到落页只有一次连续翻动。插入过渡层的时间不代表纸面开始移动。
2. 检查资源请求、样式计算、布局、长任务、图集上传和显卡等待。记录中位数、慢样本及有无超时降级。命令行生成 HTML 的耗时不包含浏览器绘制。
3. 从扉页依次打开目录、归档、目录、第一篇日记、上一篇、下一篇、目录、扉页。记录每次使用的渲染方式、播放后相邻帧的最大间隔以及主动画时间的最大跳变。全新浏览器首次绘制与同一进程的连续翻动分开统计，计时期间不要插入截图。
4. 切换方向和中断后，核对 `.book-turn-projection` 和 `.mobile-page-transition` 已经移除，纸页恢复原有 `inert` 状态。冷缓冲和失败回调不得影响下一次翻动。

## 部署验收

[构建与验证命令](../README.md#构建验证与发布)使用临时项目、独立卷和测试镜像。禁止将生产目录、认证、备份或卷用于演练。

- [独立部署](DEPLOYMENT.md#本地验证)检查启动、非 root 权限、健康探针、读写许可、停服、持久化和备份恢复。
- [离线部署](OFFLINE_DEPLOYMENT.md#断网演练)在独立环境断网安装、校验证书、升级和回滚。
- [门户部署](PORTAL_DEPLOYMENT.md#验证命令)核对共享网关、路径前缀、公开来源端口和其他应用的可用性。
