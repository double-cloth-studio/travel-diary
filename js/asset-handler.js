const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { compressible, acceptsGzip, createCompressionCache } = require('./asset-compression.js');
const { isWithinRoot } = require('./data-path.js');
const { readBody } = require('./http-body.js');
const { STATIC_SECURITY_HEADERS, guessContentType, matchesEtag, parseByteRange } = require('./http-response.js');
const { createMediaPreviewStore, MAXIMUM_PREVIEW_BYTES } = require('./media-preview-store.js');
const { CONFIG_FILENAME, LOCAL_CONFIG_FILENAME } = require('./runtime-config.js');

function safeJoin(rootDir, requestPath) {
  const normalizedPath = requestPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalizedPath.includes('\0') || normalizedPath.includes(':')) return null;
  const resolvedPath = path.resolve(rootDir, normalizedPath);
  if (!isWithinRoot(rootDir, resolvedPath)) {
    return null;
  }

  return resolvedPath;
}

function isPublicAsset(rootDir, filePath) {
  return ['assets', 'css', 'js'].includes(path.relative(rootDir, filePath).split(path.sep)[0]);
}

function isPrivateStaticPath(relativePath) {
  const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
  return (parts[0]?.toLowerCase() === 'data' && /\.(json|html?|svg|m?js|css)$/i.test(relativePath))
    || parts.some(part => part.startsWith('.') || /\.(?:zip|bak|tmp|key|pem|pfx|p12|log|(?:sqlite3?|db)(?:-.*)?)$/i.test(part))
    || parts.some(part => [CONFIG_FILENAME, LOCAL_CONFIG_FILENAME].includes(part.toLowerCase()))
    || ['backups', 'deploy', 'logs', 'dist', 'build', 'output', 'tmp', 'temp', 'node_modules', '_site', 'coverage'].includes(parts[0]?.toLowerCase());
}

function sendCachedFile(req, res, type, data, etag) {
  const headers = { ...STATIC_SECURITY_HEADERS, 'Content-Type': type,
    'Cache-Control': 'private, max-age=0, must-revalidate', ETag: etag };
  if (!data) {
    res.writeHead(204, { ...headers, 'Cache-Control': 'no-store' });
    res.end();
  } else if (matchesEtag(req.headers['if-none-match'], etag)) {
    res.writeHead(304, headers);
    res.end();
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': data.length });
    res.end(req.method === 'HEAD' ? undefined : data);
  }
}

// 主站和回环缩略图服务复用资源读取。只有主站注入后端生成器，避免递归启动浏览器。
function createAssetHandler(rootDir, { appRoot, basePath = '/', generateMediaPreview = null } = {}) {
  // 使用与目标文件 realpath 相同的原生解析，统一 Windows 短路径和目录别名。
  rootDir = fs.realpathSync.native(rootDir);
  const program = appRoot && fs.realpathSync.native(appRoot);
  const mediaPreviews = createMediaPreviewStore(rootDir);
  const compressedAsset = createCompressionCache();
  let fontCache;
  return async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(200, {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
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
        fontCache ??= import('../scripts/build-fonts.mjs').then(({ createFontCache }) =>
          createFontCache(rootDir, { appRoot: program, background: true }))
          .catch(error => { fontCache = undefined; throw error; });
        const { data, etag } = await (await fontCache).getAsset(pathname.slice('/.cache/fonts/'.length));
        sendCachedFile(req, res, guessContentType(pathname), data, etag);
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
          const origin = URL.parse(req.headers.origin || '');
          if (!origin || origin.origin !== req.headers.origin || !['http:', 'https:'].includes(origin.protocol) || origin.host !== req.headers.host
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
        sendCachedFile(req, res, 'image/jpeg', image, etag);
      } catch (error) {
        const status = error.status || (error.code === 'ENOENT' ? 404 : 403);
        res.writeHead(status, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
          ...(status === 413 ? { Connection: 'close' } : {}) });
        res.end(req.method === 'HEAD' ? undefined : '媒体预览不可用。');
      }
      return;
    }

    return serveStatic(req, res, requestUrl, pathname);
  };

  async function serveStatic(req, res, requestUrl, pathname, retry = true) {
    // 个人站点只从运行目录提供 data，旧卷中的程序副本不能覆盖镜像。
    const data = /^\/data(?:\/|$)/.test(pathname);
    const root = data || !program ? rootDir : program;
    const allowed = file => {
      const relative = path.relative(root, file);
      if (!isWithinRoot(root, file) || isPrivateStaticPath(relative)) return false;
      if (!program) return true;
      if (data) return relative.split(path.sep)[0] === 'data';
      return relative === 'index.html' || isPublicAsset(root, file);
    };
    const filePath = isPrivateStaticPath(pathname) ? null : safeJoin(root, pathname);
    if (!filePath || !allowed(filePath)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      let targetPath = await fs.promises.realpath(filePath);
      if (!allowed(targetPath)) {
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
      if (!allowed(targetPath)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (stats.nlink > 1 && stats.isFile()) {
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
      // 没有强验证器时，带 If-Range 的请求必须重新取得整个文件。
      const requestedRange = req.headers['if-range'] ? undefined : req.headers.range;
      let compressed;
      // 公共资源允许重新验证。入口和真实文件同时检查，个人内容继续使用原缓存策略。
      if (isPublicAsset(root, filePath) && isPublicAsset(root, targetPath)) {
        const version = [targetPath, stats.dev, stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs].join(':');
        const etag = `W/"${createHash('sha256').update(version).digest('base64url')}"`;
        const canCompress = compressible(targetPath, stats.size);
        cacheHeaders = { 'Cache-Control': 'private, no-cache', ETag: etag, 'Access-Control-Allow-Origin': '*',
          ...(canCompress ? { Vary: 'Accept-Encoding' } : {}) };
        if (matchesEtag(req.headers['if-none-match'], etag)) {
          res.writeHead(304, { ...STATIC_SECURITY_HEADERS, ...cacheHeaders });
          res.end();
          return;
        }
        if (canCompress && !requestedRange && acceptsGzip(req.headers['accept-encoding'])) {
          compressed = await compressedAsset(targetPath, stats, etag);
          // 发布期间文件可能被替换。重新解析路径并验证一次，避免新内容带着旧长度和验证器返回。
          if (compressed === undefined) {
            if (retry) return serveStatic(req, res, requestUrl, pathname, false);
            res.writeHead(503, { ...STATIC_SECURITY_HEADERS, 'Cache-Control': 'no-store', 'Retry-After': '1' });
            res.end();
            return;
          }
        }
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
      const contentLength = range ? range.end - range.start + 1 : compressed?.length ?? stats.size;
      res.writeHead(responseStatus, {
        'Content-Type': guessContentType(targetPath),
        'Content-Length': contentLength,
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${stats.size}` } : {}),
        ...cacheHeaders,
        ...(compressed ? { 'Content-Encoding': 'gzip' } : {}),
        ...STATIC_SECURITY_HEADERS
      });

      if (req.method === 'HEAD' || compressed) {
        res.end(req.method === 'HEAD' ? undefined : compressed);
        return;
      }

      if (res.destroyed) return;
      const stream = fs.createReadStream(targetPath, range ? { start: range.start, end: range.end } : undefined);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const status = ['EACCES', 'EPERM', 'ELOOP'].includes(error.code) ? 403
        : ['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(error.code) ? 404 : 500;
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Internal Server Error');
    }
  }
}

module.exports = { createAssetHandler, safeJoin };
