# Travel Diary 文档

[返回项目首页](../README.md) · [本机启动](../README.md#启动服务) · [Docker 运行](../README.md#docker-运行)

## 使用与维护

| 我想做什么 | 阅读 |
| --- | --- |
| 记录行程、编辑 Markdown、管理附件和草稿 | [内容维护指南](CONTENT_GUIDE.md) |
| 比较备份、清理附件或恢复日记 | [部分记录备份与增量导入](CONTENT_GUIDE.md#部分记录备份与增量导入) · [媒体整理](CONTENT_GUIDE.md#媒体整理) · [回收站](CONTENT_GUIDE.md#回收站) |
| 设置密码、配置浏览器或处理写入中断 | [维护与部署指南](MAINTENANCE.md) · [写入故障恢复](MAINTENANCE.md#写入故障恢复) |
| 选择备份类型、恢复整站或迁移运行卷 | [备份选择](SQLITE.md#备份选择) · [恢复演练](SQLITE.md#恢复演练) · [迁移已有日记](DEPLOYMENT.md#迁移已有日记) |
| 管理公共图片、字体、纹理和地点数据 | [资产管理规范](ASSET_MANAGEMENT.md) |

## 部署

| 环境 | 阅读 |
| --- | --- |
| 自行运行服务、配置探针和持久卷 | [独立容器](DEPLOYMENT.md#独立容器) · [运行配置](DEPLOYMENT.md#配置) |
| HTTPS、子路径或托管应用 | [反向代理与写入](DEPLOYMENT.md#反向代理与写入) · [通用平台接入](DEPLOYMENT.md#通用平台接入) |

## 开发

| 主题 | 阅读 |
| --- | --- |
| 视觉元素、页面布局、控件与交互 | [界面设计规范](../DESIGN.md) |
| 运行库表结构、备份范围、完整性校验与故障恢复 | [SQLite 存储与恢复](SQLITE.md) |
| 运行边界、数据模型、翻页和存储 | [架构说明](ARCHITECTURE.md) |
| 请求与响应、认证、错误和兼容性 | [HTTP 接口](API.md) |
| 单元测试、浏览器验收、性能基准和隔离演练 | [验证指南](VERIFICATION.md) |
| 字体构建工具的来源、许可和校验 | [WASM 工具](../assets/wasm/README.md) |
| 代码风格、数据保护与提交规则 | [项目协作规范](../AGENTS.md) |

日记正文、附件和个人资料位于 `data/`。访问密码控制写入，阅读权限由部署环境控制。
