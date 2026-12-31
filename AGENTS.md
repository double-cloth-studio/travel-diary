# Travel Diary 协作规范

## 开始前

1. 默认用中文回复、解释、写注释和文档。标识符、文件名、配置项、命令及第三方 API 保持原文。先判断需求是否合理。遇到不合理要求或有明确更优的方案时，说明原因，拒绝有问题的做法并给出替代方案。
2. 设计、编码或调试前先检查根目录，读本文件、[README](README.md)、[架构说明](doc/ARCHITECTURE.md)和[接口约定](doc/API.md)。从[文档索引](doc/README.md)找到任务相关章节，沿实际调用链阅读实现和测试。
3. 页面、组件、样式和交互必须遵循 [DESIGN.md](DESIGN.md)。冲突按用户当前明确指令、本文件、`DESIGN.md`、`CLAUDE.md`、其他项目文档、行业惯例的顺序处理。说明冲突点，用户未明确覆盖时保持项目约束。`CLAUDE.md` 仅作补充。
4. 用 `git status --short --branch` 和 `git diff` 确认起点，也检查已有暂存内容。保留用户修改、原有换行和有价值的设计意图注释。

## 按任务找入口

| 改动 | 先看 | 重点复核 |
| --- | --- | --- |
| 页面、导航、控件 | [页面骨架](index.html)、[渲染与事件](js/app.js)、[样式加载顺序](css/journal.css) | 核对最终计算样式和容器宽度。保留桌面双页、手机连续纸面及纸张、皮革、布签风格 |
| 目录、归档、翻页 | [目录索引](js/ledger-index.mjs)、[装订模型](js/book-model.mjs)、[翻页](js/page-turn.mjs) | 区分装订位置与筛选顺序。检查返回、取消、滚动位置、焦点和减少动态效果 |
| 相册、图片与视频 | [相册](js/media-gallery.js)、[照片袋](js/photo-sleeve-virtual.mjs)、[查看器变换](js/photo-viewer-transform.mjs) | 跨组切换、缩放、播放和资源释放。横屏查看器可在双页宽度内使用紧凑控件 |
| 记录、草稿、写入 | [内容格式](doc/CONTENT_GUIDE.md)、[能力声明](js/writer-protocol.mjs)、[编辑器](js/record-editor.js)、[写入](js/record-write.js) | 声明、实现和消费方同步。旧记录、草稿与备份仍可读，交代兼容边界 |
| 字体、资源、备份与部署 | [资产规范](doc/ASSET_MANAGEMENT.md)、[维护指南](doc/MAINTENANCE.md)、[部署文档](doc/README.md#部署) | 区分公开示例、个人站点与持久卷。按目标环境选择隔离演练 |
| 配置、容器和代理 | [部署指南](doc/DEPLOYMENT.md)、[配置读取](js/runtime-config.js)、[容器定义](Dockerfile)、[Compose](compose.yaml) | 检查原生默认值、容器权限、前缀、来源、持久化、更新与两种恢复方式 |

## 实现边界

- 沿用原生 HTML、分层 CSS、浏览器 ES modules 和 Node.js 内置模块。保持现有目录、命名、缩进、状态及错误处理方式。优先复用已有能力，不擅自增加依赖、框架、架构或构建步骤。
- 浏览器和服务端共用的纯逻辑放在独立模块中，避免依赖 DOM、文件系统或进程入口。浏览器不导入 Node.js 代码，业务模块不反向加载服务或命令入口。
- `assets/` 是共享资源，`example/` 是公开示例。写入、覆盖、删除与恢复只用临时目录和合成数据演练。保护实际日记、密码、回收站和生产卷，认证、备份及本机配置不写入日志或提交。
- 默认用 Node.js 24 直接运行，容器沿用相同入口。维护一份通用 Compose，程序和公共资产来自镜像，业务目录、回收站、锁和暂存留在同一个运行卷。网关、证书、编排、更新和卷备份调度由外部负责。平台示例只用通用协议，不给应用增加平台判断或专用驱动。
- 卷备份和业务快照分别验证。涉及运行目录或格式变化时，在合成旧站副本上验证迁移与回退。容器变更在独立测试环境执行 `npm run test:deployment`，不挂载原有卷。
- 磁盘写入复用路径校验、数据锁、授权复核、暂存和失败回滚。新建文件也须遵守媒体和归档限制。发布、推送和生产数据操作须有相应授权。

## 验证与提交

1. 补充回归测试并更新对应文档。设计规则变化时，把验证过的结果同步到 [DESIGN.md](DESIGN.md)。不要删除测试、放宽断言或吞掉错误。
2. 每次修改都必须更新 `package.json` 的 `version`，运行 `npm run assets:version` 同步浏览器资源引用。版本号与生成的引用随本次改动一起提交。
3. 在项目根目录执行以下检查。CI 使用 Node.js 24，无需安装 npm 依赖。配置检查结果仅在本机查看。

```bash
node scripts/check-runtime-config.js
node scripts/sort-travel-data.js --check
node scripts/sync-asset-versions.js --check
npm test
git diff --check
```

4. 按[验证指南](doc/VERIFICATION.md)补充浏览器验收、基准或隔离部署演练。界面改动用 `npm run example` 检查桌面和手机，覆盖键盘焦点、空状态、失败重试及受影响的断点。修改源码后重启示例服务，刷新页面会重置示例数据。
5. 验证通过后只暂存本次改动。用 `git diff --cached` 和 `git diff --cached --check` 检查暂存内容，创建本地 Git 提交。格式为 `type(scope): 中文摘要`，类型和范围使用小写英文，例如 `fix(viewer): 合并手机横屏操作栏`。未经明确授权不推送。
6. 交付时说明改动文件、关键逻辑、实测结果、未覆盖项、使用注意事项和本地提交。
