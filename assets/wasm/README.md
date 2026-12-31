# 本地字体构建工具

本目录随 Git 分发，供 Node.js 服务、字体构建命令与测试使用。个人站点从 `.cache/fonts/` 加载 WOFF2。`npm run example` 直接使用 TTF，`npm run example:build` 生成静态示例的 WOFF2 子集并保留 TTF 回退。浏览器无需加载 WASM。字体构建不依赖 npm 包、联网或外部命令。

## 固定来源

| 文件 | 来源与用途 | 许可证 |
| --- | --- | --- |
| `harfbuzz-subset.wasm` | [harfbuzzjs 1.6.4](https://github.com/harfbuzz/harfbuzzjs/tree/3f162fa2c6ba68b40839fe2c11502a26632e20df) 发布包的 `dist/harfbuzz-subset.wasm`，原样保存；HarfBuzz 子集化。 | `harfbuzzjs-LICENSE.txt`、`harfbuzz-COPYING.txt` |
| `woff2-compress.wasm`、`woff2-compress.cjs` | [wawoff2 2.0.1](https://github.com/fontello/wawoff2/tree/2ba75100c9ec6031a5a1d32ddd1120409aa68573) 发布包的 `build/compress_binding.js`；Google WOFF2 编码与 Brotli 压缩。 | `wawoff2-LICENSE.txt`、`brotli-LICENSE.txt`、`emscripten-LICENSE.txt` |
| `woff2-decompress.wasm`、`woff2-decompress.cjs` | 同一发布包的 `build/decompress_binding.js`；测试中解码 WOFF2，核对字符与全部字形轮廓。 | 同上 |

`sources.json` 保存上游提交、发布包 URL、包的 SHA-512 integrity，以及本地 WASM 和加载器的 SHA-256。维护时校验发布包 integrity，测试校验本地文件哈希。HarfBuzz、WOFF2 和 Brotli 的底层提交也固定记录在该文件中。加载代码由 `scripts/font-tools.mjs` 提供，不引入第三方包的 CLI 或依赖。

## 本地加载

wawoff2 的 CommonJS 加载器从同目录读取独立的 WASM 文件。`KIND` 分别为 `compress` 和 `decompress`。

```js
wasmBinaryFile=__dirname+"/woff2-KIND.wasm";wasmBinary=require("node:fs").readFileSync(wasmBinaryFile)
```

目录内 `.gitattributes` 固定加载器为 LF 换行，避免 Windows 检出时改变 SHA-256。显式提供 `wasmBinary` 保证 Emscripten 从本地字节初始化，不使用 Node.js 的 `fetch`。HarfBuzz 子集模块没有导入项，直接用内置 `WebAssembly.instantiate` 加载并调用 `_initialize`。

## 更新与验证

维护时可联网下载 `sources.json` 指定的固定版本发布包，先核对包的 SHA-512，再提取上述文件；更新版本时重新核对上游许可证与底层提交。对 wawoff2 使用 `/wasmBinaryFile="data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)"/` 提取 Base64，以 `Buffer.from(match[1], 'base64')` 写出 WASM，并按上文替换加载器赋值。最后更新 SHA-256，提交二进制、加载器、来源与许可证。

```bash
node scripts/build-fonts.mjs
node --test tests/build-fonts.test.mjs
npm test
```

构建与测试使用 Node.js 24。`--core` 只刷新首屏字体及 CSS；`--subset` 将完整字体输出改为项目文字子集，运行时按需恢复完整字库。有效缓存自动复用，字体请求缺失时先生成，失败后使用 TTF 与系统字体回退。
