const { sortTravelData } = require('./sort-travel-data.js');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createHash } = require('node:crypto');
const { createRecordApi, readBody } = require('./record-store.js');
const { readAuthConfig } = require('./auth.js');
const { createMediaPreviewStore, MAXIMUM_PREVIEW_BYTES } = require('./media-preview-store.js');
const { createMediaPreviewGenerator } = require('./media-preview-generator.js');
const { CONFIG_FILENAME, LOCAL_CONFIG_FILENAME, loadRuntimeConfig } = require('./runtime-config.js');
const { normalizeBasePath } = require('./deployment-config.js');

const { parseArgs, resolveServerOptions } = require('./server-options.js');

const STATIC_SECURITY_HEADERS = Object.freeze({
  'X-Travel-Media-Cache': 'disk-v1',
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY'
});

function printHelpAndExit() {
  const message = `
Travel Diary server

Usage:
  node js/server.js [--dir PATH] [--port PORT] [--local|--network] [--request-log] [--write-mode=MODE] [--allowed-origin=ORIGIN]

Options:
  ${CONFIG_FILENAME}  从服务目录读取默认配置
  ${LOCAL_CONFIG_FILENAME}  本机覆盖配置，命令行参数优先
  --dir PATH    Directory to serve (default: 项目根目录，TRAVEL_RUNTIME_DIR 可覆盖)
  --port PORT   Starting port (default: 9000)
  --local       Bind to 127.0.0.1 only (default)
  --network     Bind to 0.0.0.0 for LAN access
  --request-log  开启 GET 和 POST 请求日志（默认关闭，--no-request-log 可显式关闭）
  --write-mode  Write policy: local (default) or remote
  --allowed-origin  Exact HTTPS Origin allowed in remote mode (repeatable)
  --help, -h    Show this help

Authentication:
  On first local write, create and confirm the 6-digit password in the browser.
  Run npm run auth:set only to repair or forcibly reset a damaged password configuration.

Examples:
  node js/server.js
  node js/server.js --dir . --port 9000
  node js/server.js --network
  node js/server.js --local --write-mode=remote --allowed-origin=https://diary.example.com
`;

  process.stdout.write(message.trimStart() + '\n');
  process.exit(0);
}

function getLocalIp() {
  const interfaces = os.networkInterfaces();

  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        return entry.address;
      }
    }
  }

  return '127.0.0.1';
}

function guessContentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();

  switch (extension) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.mjs':
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.md':
      return 'text/markdown; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.mp4':
    case '.m4v':
      return 'video/mp4';
    case '.mov':
      return 'video/quicktime';
    case '.webm':
      return 'video/webm';
    case '.ogv':
    case '.ogg':
      return 'video/ogg';
    case '.ico':
      return 'image/x-icon';
    case '.woff':
      return 'font/woff';
    case '.woff2':
      return 'font/woff2';
    case '.ttf':
      return 'font/ttf';
    default:
      return 'application/octet-stream';
  }
}

function parseByteRange(value, size) {
  if (typeof value !== 'string' || !value.startsWith('bytes=') || value.includes(',') || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return null;
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

function safeJoin(rootDir, requestPath) {
  const normalizedPath = requestPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalizedPath.includes('\0') || normalizedPath.includes(':')) return null;
  const resolvedPath = path.resolve(rootDir, normalizedPath);
  if (!isWithinRoot(rootDir, resolvedPath)) {
    return null;
  }

  return resolvedPath;
}

function isWithinRoot(rootDir, targetPath) {
  const relativePath = path.relative(rootDir, targetPath);
  return relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);
}

function isPublicAsset(rootDir, filePath) {
  return ['assets', 'css', 'js'].includes(path.relative(rootDir, filePath).split(path.sep)[0]);
}

function matchesEtag(condition, etag) {
  if (typeof condition !== 'string') return false;
  const tag = etag.replace(/^W\//, '');
  return condition.trim() === '*' || condition.split(',').some(value => value.trim().replace(/^W\//, '') === tag);
}

function isPrivateStaticPath(relativePath) {
  const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.some(part => part.startsWith('.') || /\.(?:zip|bak|tmp)$/i.test(part))
    || parts.some(part => [CONFIG_FILENAME, LOCAL_CONFIG_FILENAME].includes(part.toLowerCase()))
    || ['dist', 'build', 'output', 'tmp', 'temp', 'node_modules', '_site', 'coverage'].includes(parts[0]?.toLowerCase());
}

async function ensureDataStructure(rootDir) {
  const resolvedRoot = await fs.promises.realpath(rootDir);
  const directories = ['.secrets', '.cache', 'data', 'data/travel-diary', 'data/photos', 'data/videos', 'data/profile'];
  let secretsCreated = false;

  for (const relativePath of directories) {
    const directory = path.join(resolvedRoot, ...relativePath.split('/'));
    let created = false;
    try {
      await fs.promises.mkdir(directory);
      created = true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (relativePath === '.secrets') secretsCreated = created;
    const stats = await fs.promises.lstat(directory);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error(`${relativePath} 必须是项目内的普通目录。`);
    }
    const realDirectory = await fs.promises.realpath(directory);
    if (!isWithinRoot(resolvedRoot, realDirectory)) {
      throw new Error(`${relativePath} 不能指向项目目录之外。`);
    }
  }

  const initialFiles = [
    {
      path: path.join(resolvedRoot, 'data', 'travel_data.json'),
      content: Buffer.from('[]\n', 'utf8'),
      label: 'data/travel_data.json'
    },
    {
      path: path.join(resolvedRoot, 'data', 'profile', 'profile-picture.png'),
      content: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5uoAAAAASUVORK5CYII=', 'base64'),
      label: 'data/profile/profile-picture.png'
    }
  ];

  for (const file of initialFiles) {
    let handle;
    let created = false;
    try {
      handle = await fs.promises.open(file.path, 'wx');
      created = true;
      await handle.writeFile(file.content);
      await handle.sync();
    } catch (error) {
      if (error.code !== 'EEXIST') {
        if (handle) await handle.close().catch(() => {});
        if (created) await fs.promises.unlink(file.path).catch(() => {});
        throw error;
      }
    } finally {
      if (handle) await handle.close().catch(() => {});
    }

    const stats = await fs.promises.lstat(file.path);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`${file.label} 必须是项目内的普通文件。`);
    }
  }

  await sortTravelData(resolvedRoot);

  const authFile = path.join(resolvedRoot, '.secrets', 'auth.json');
  let authConfigured = false;
  try {
    const authStat = await fs.promises.lstat(authFile);
    if (authStat.isSymbolicLink() || !authStat.isFile()) {
      throw new Error('.secrets/auth.json 必须是项目内的普通文件。');
    }
    authConfigured = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { authConfigured, secretsCreated };
}

function createHandler(rootDir, options = {}) {
  rootDir = fs.realpathSync(rootDir);
  const config = options.runtimeConfig ?? loadRuntimeConfig(rootDir);
  const basePath = normalizeBasePath(options.basePath ?? config.server.basePath);
  const writeMode = options.writeMode ?? config.server.writeMode;
  const mediaPreviews = createMediaPreviewStore(rootDir);
  let fontCache;
  const generateMediaPreview = (options.generateMediaPreviews ?? config.mediaPreviews.enabled)
    ? createMediaPreviewGenerator(rootDir, undefined, config.mediaPreviews) : null;
  const recordApi = createRecordApi(rootDir, {
    writeMode,
    allowedOrigins: options.allowedOrigins ?? (config.server.publicOrigin && writeMode === 'remote'
      ? [config.server.publicOrigin] : config.server.allowedOrigins),
    basePath
  });
  return async (req, res) => {
    const probe = req.url.split('?')[0];
    if (probe === '/healthz' || probe === '/readyz') {
      let status = 200;
      if (!['GET', 'HEAD'].includes(req.method)) status = 405;
      else if (probe === '/readyz') {
        try {
          if (options.lifecycle?.stopping) throw new Error('正在停止');
          await fs.promises.access(path.join(rootDir, 'data', 'travel_data.json'), fs.constants.R_OK);
          await fs.promises.access(rootDir, fs.constants.W_OK);
          for (const directory of ['data', '.secrets', '.cache']) {
            await fs.promises.access(path.join(rootDir, directory), fs.constants.R_OK | fs.constants.W_OK);
          }
        } catch { status = 503; }
      }
      res.writeHead(status, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store', ...(status === 405 ? { Allow: 'GET, HEAD' } : {}) });
      res.end(req.method === 'HEAD' ? undefined : status === 200 ? 'ok\n' : 'unavailable\n');
      return;
    }
    if (['/api/travel-auth', '/api/travel-auth/setup', '/api/travel-records', '/api/travel-data', '/api/travel-profile'].includes(req.url.split('?')[0])) {
      await recordApi(req, res);
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(200, {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'X-Requested-With, Content-Type'
      });
      res.end('ok');
      return;
    }

    const previewRequest = req.url.split('?')[0].startsWith('/.cache/media-previews/');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !(previewRequest && req.method === 'PUT')) {
      res.writeHead(405, {
        'Content-Type': 'text/plain; charset=utf-8',
        Allow: 'GET, HEAD, OPTIONS'
      });
      res.end('Method Not Allowed');
      return;
    }

    let requestUrl;
    let pathname;
    try {
      requestUrl = new URL(req.url, 'http://localhost');
      pathname = decodeURIComponent(requestUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    if (pathname === '/') {
      pathname = '/index.html';
    }

    if (pathname.startsWith('/.cache/fonts/')) {
      try {
        fontCache ??= import('../scripts/build-fonts.mjs').then(({ createFontCache }) => createFontCache(rootDir, { background: true }))
          .catch(error => { fontCache = undefined; throw error; });
        const data = await (await fontCache).get(pathname.slice('/.cache/fonts/'.length));
        const etag = `"${createHash('sha256').update(data).digest('hex')}"`;
        const headers = { ...STATIC_SECURITY_HEADERS, 'Content-Type': guessContentType(pathname),
          'Cache-Control': 'private, max-age=0, must-revalidate', ETag: etag };
        if (matchesEtag(req.headers['if-none-match'], etag)) {
          res.writeHead(304, headers);
          res.end();
        } else {
          res.writeHead(200, { ...headers, 'Content-Length': data.length });
          res.end(req.method === 'HEAD' ? undefined : data);
        }
      } catch (error) {
        res.writeHead(error.status || 503, { ...STATIC_SECURITY_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : '字体生成失败，请使用回退字体。');
      }
      return;
    }

    if (pathname.startsWith('/.cache/media-previews/')) {
      try {
        if (req.method === 'PUT') {
          // 缓存只接收同源页面生成的小型预览，不修改原文件或个人数据。
          const origin = new URL(req.headers.origin || 'about:blank');
          if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== req.headers.host
              || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
            throw Object.assign(new Error('拒绝跨站缓存写入。'), { status: 403 });
          }
          if (req.headers['content-type'] !== 'image/jpeg') throw Object.assign(new Error('无效的预览类型。'), { status: 415 });
          const image = await readBody(req, MAXIMUM_PREVIEW_BYTES);
          await mediaPreviews.put(pathname, image, req.headers['if-match']);
          res.writeHead(204, { ...STATIC_SECURITY_HEADERS, 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        let { image, etag } = await mediaPreviews.get(pathname);
        if (!image && req.method === 'GET' && requestUrl.searchParams.get('cached') !== '1' && generateMediaPreview) {
          try {
            await generateMediaPreview(pathname);
          } catch {
            // 后端浏览器不可用或解码失败时，交由前端生成并通过 PUT 保存。
          }
          // 生成期间原文件或缓存可能变化，重新读取以返回当前版本与可用预览。
          ({ image, etag } = await mediaPreviews.get(pathname));
        }
        const headers = { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'image/jpeg',
          'Cache-Control': 'private, max-age=0, must-revalidate', ETag: etag };
        if (!image) {
          res.writeHead(204, { ...headers, 'Cache-Control': 'no-store' });
          res.end();
        } else if (matchesEtag(req.headers['if-none-match'], etag)) {
          res.writeHead(304, headers);
          res.end();
        } else {
          res.writeHead(200, { ...headers, 'Content-Length': image.length });
          res.end(req.method === 'HEAD' ? undefined : image);
        }
      } catch (error) {
        const status = error.status || (error.code === 'ENOENT' ? 404 : 403);
        res.writeHead(status, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
          ...(status === 413 ? { Connection: 'close' } : {}) });
        res.end(req.method === 'HEAD' ? undefined : '媒体预览不可用。');
      }
      return;
    }

    if (isPrivateStaticPath(pathname)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const filePath = safeJoin(rootDir, pathname);
    if (!filePath) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      let targetPath = await fs.promises.realpath(filePath);
      if (!isWithinRoot(rootDir, targetPath) || isPrivateStaticPath(path.relative(rootDir, targetPath))) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      let stats = await fs.promises.stat(targetPath);
      if (stats.isDirectory()) {
        if (!pathname.endsWith('/')) {
          res.writeHead(301, { Location: `${basePath === '/' ? '' : basePath}${requestUrl.pathname}/${requestUrl.search}` });
          res.end();
          return;
        }
        targetPath = await fs.promises.realpath(path.join(targetPath, 'index.html'));
        stats = await fs.promises.stat(targetPath);
      }
      if (!isWithinRoot(rootDir, targetPath) || isPrivateStaticPath(path.relative(rootDir, targetPath))) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (!stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      let cacheHeaders = { 'Cache-Control': 'no-cache, no-store, must-revalidate', Pragma: 'no-cache', Expires: '0' };
      let requestedRange = req.headers.range;
      // 公共资源允许重新验证。入口和真实文件同时检查，个人内容继续使用原缓存策略。
      if (isPublicAsset(rootDir, filePath) && isPublicAsset(rootDir, targetPath)) {
        const version = [stats.dev, stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs].join(':');
        const etag = `W/"${createHash('sha256').update(version).digest('base64url')}"`;
        cacheHeaders = { 'Cache-Control': 'private, no-cache', ETag: etag };
        if (matchesEtag(req.headers['if-none-match'], etag)) {
          res.writeHead(304, { ...STATIC_SECURITY_HEADERS, ...cacheHeaders, 'Access-Control-Allow-Origin': '*' });
          res.end();
          return;
        }
        // 文件元数据只能提供弱验证器。分段续传需要强验证器，否则应发送完整文件。
        if (req.headers['if-range']) requestedRange = undefined;
      }
      const range = requestedRange ? parseByteRange(requestedRange, stats.size) : null;
      if (requestedRange && !range) {
        res.writeHead(416, {
          'Content-Range': `bytes */${stats.size}`,
          'Accept-Ranges': 'bytes',
          ...STATIC_SECURITY_HEADERS
        });
        res.end();
        return;
      }
      const responseStatus = range ? 206 : 200;
      const contentLength = range ? range.end - range.start + 1 : stats.size;
      res.writeHead(responseStatus, {
        'Content-Type': guessContentType(targetPath),
        'Content-Length': contentLength,
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${stats.size}` } : {}),
        ...cacheHeaders,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'X-Requested-With, Content-Type',
        ...STATIC_SECURITY_HEADERS
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const stream = fs.createReadStream(targetPath, range ? { start: range.start, end: range.end } : undefined);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch (error) {
      const status = error.code === 'EACCES' || error.code === 'EPERM' ? 403 : 404;
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(status === 403 ? 'Forbidden' : 'Not Found');
    }
  };
}

async function listenWithRetries(rootDir, port, bindAll, options = {}) {
  const config = options.runtimeConfig ?? loadRuntimeConfig(rootDir);
  const maxPortRetries = options.maxPortRetries ?? config.server.maxPortRetries;
  const structure = await ensureDataStructure(rootDir);
  if ((options.writeMode ?? config.server.writeMode) === 'remote') {
    await readAuthConfig(rootDir, { requireProduction: true });
  }
  const host = bindAll ? '0.0.0.0' : '127.0.0.1';
  let currentPort = port;

  return new Promise((resolve, reject) => {
    const tryListen = () => {
      const lifecycle = { stopping: false, pending: new Set() };
      const handler = createHandler(rootDir, { ...options, runtimeConfig: config, lifecycle });
      const server = http.createServer((req, res) => {
        if (options.requestLog && (req.method === 'GET' || req.method === 'POST')) {
          const target = req.url.split('?', 1)[0];
          const pathname = target.startsWith('/') ? target : URL.parse(target)?.pathname || '/';
          res.once('finish', () => console.log(`[HTTP] ${req.method} ${pathname} ${res.statusCode}`));
        }
        if (lifecycle.stopping) {
          res.writeHead(503, { Connection: 'close', 'Cache-Control': 'no-store' });
          res.end('unavailable\n');
          return;
        }
        const task = handler(req, res).catch(error => {
          console.error(`请求失败：${error.message}`);
          if (!res.headersSent) res.writeHead(500);
          res.end();
        }).finally(() => lifecycle.pending.delete(task));
        lifecycle.pending.add(task);
      });
      server.lifecycle = lifecycle;
      server.requestTimeout = 8 * 60 * 60 * 1000;
      server.headersTimeout = 15_000;
      server.keepAliveTimeout = 5_000;
      server.maxHeadersCount = 100;

      server.on('error', (error) => {
        if (error.code === 'EADDRINUSE' || error.code === 'EACCES') {
          // 系统保留的端口也可能拒绝监听，继续尝试后续端口。
          currentPort += 1;
          if (currentPort > 65535 || currentPort >= port + maxPortRetries) {
            reject(new Error(`Unable to find a free port between ${port} and ${currentPort - 1}. Last error: ${error.message}`, { cause: error }));
            return;
          }

          server.close(() => tryListen());
          return;
        }

        reject(error);
      });

      server.listen(currentPort, host, () => resolve({ server, port: currentPort, structure }));
    };

    tryListen();
  });
}

function stopServer(server, timeoutMs = 120_000) {
  if (server.stopTask) return server.stopTask;
  server.lifecycle.stopping = true;
  server.stopTask = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('停止等待已达上限，活动写入可能尚未完成。请保留持久卷中的锁和暂存目录，按维护文档恢复。'));
    }, timeoutMs);
    const closed = new Promise((done, fail) => server.close(error => error ? fail(error) : done()));
    // 响应连接关闭后仍须等待异步校验、提交及回滚结束。
    Promise.all([closed, Promise.allSettled([...server.lifecycle.pending])]).then(() => {
      clearTimeout(timer);
      resolve();
    }, error => { clearTimeout(timer); reject(error); });
  });
  return server.stopTask;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) return printHelpAndExit();
  const { root: rootDir, config, requestLog } = resolveServerOptions(argv);
  const args = { ...config.server, requestLog };

  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Directory does not exist: ${rootDir}`);
  }

  const { server, port, structure } = await listenWithRetries(rootDir, args.port, !args.local, {
    runtimeConfig: config,
    requestLog: args.requestLog
  });
  const localhostUrl = `http://localhost:${port}`;
  const networkUrl = args.local ? 'disabled (local only)' : `http://${getLocalIp()}:${port}`;

  console.log('='.repeat(60));
  console.log('Server started');
  console.log(`Root: ${rootDir}`);
  const configFiles = [CONFIG_FILENAME, LOCAL_CONFIG_FILENAME].filter(name => fs.existsSync(path.join(rootDir, name)));
  console.log(`配置文件：${configFiles.length ? configFiles.map(name => path.join(rootDir, name)).join(' → ') : '内置默认值'}`);
  console.log(`Bind: ${args.local ? '127.0.0.1 (--local)' : '0.0.0.0 (--network)'}`);
  console.log(`Write mode: ${args.writeMode}`);
  console.log(`请求日志：${args.requestLog ? '开启（GET / POST）' : '关闭'}`);
  if (args.writeMode === 'remote') console.log(`Allowed origins: ${args.allowedOrigins.join(', ')}`);
  console.log('Authentication: .secrets/auth.json (scrypt + server session)');
  if (!structure.authConfigured) {
    console.warn(structure.secretsCreated
      ? '未发现 .secrets，已自动创建该目录；首次执行写入操作时可在页面创建访问密码。'
      : '尚未创建 .secrets/auth.json；首次执行写入操作时可在页面创建访问密码。');
  }
  console.log('-'.repeat(60));
  console.log(`Local: ${localhostUrl}`);
  if (!args.local) {
    console.log(`Network: ${networkUrl}`);
  }
  if (args.writeMode === 'remote') {
    console.log('-'.repeat(60));
    console.warn('WARNING: Remote writes are enabled for same-site requests.');
    console.warn('Protect public deployments with a reverse proxy, VPN, Zero Trust, or HTTP authentication.');
  }
  console.log('-'.repeat(60));
  console.log('Tip: refresh the page after file changes. Press Ctrl+C to stop.');
  console.log('='.repeat(60));

  let stopping = false;
  const shutdown = async signal => {
    if (stopping) return;
    stopping = true;
    console.log(`\n收到 ${signal}，等待活动请求完成，最长 120 秒。`);
    try {
      await stopServer(server);
      console.log('服务已停止。');
      process.exit(0);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void shutdown(signal); });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`\nError: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { createHandler, ensureDataStructure, parseArgs, safeJoin, listenWithRetries, parseByteRange, stopServer };
