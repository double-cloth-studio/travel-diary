const { ensureDataStructure } = require('./data-init.js');
const { loadRecords, withDatabase } = require('./database.js');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createRecordApi } = require('./record-store.js');
const { createAssetHandler, safeJoin } = require('./asset-handler.js');
const { STATIC_SECURITY_HEADERS, parseByteRange } = require('./http-response.js');
const { listenOnFetchSafePort } = require('./http-listen.js');
const { readAuthConfig } = require('./auth.js');
const { createMediaPreviewGenerator } = require('./media-preview-generator.js');
const { CONFIG_FILENAME, LOCAL_CONFIG_FILENAME, loadRuntimeConfig } = require('./runtime-config.js');
const { normalizeBasePath } = require('./public-url.js');

const { APP_ROOT } = require('./command-options.js');
const { resolveServerOptions } = require('./server-options.js');

function printHelpAndExit() {
  const message = `
Travel Diary server

Usage:
  node js/server.js [--dir PATH] [--port PORT] [--local|--network] [--request-log] [--write-mode=MODE] [--allowed-origin=ORIGIN]

Options:
  ${CONFIG_FILENAME}  从运行目录读取默认配置
  ${LOCAL_CONFIG_FILENAME}  本机覆盖配置，命令行参数优先
  --dir PATH    数据、缓存与配置目录（默认项目根目录，TRAVEL_RUNTIME_DIR 可覆盖）
  --port PORT   Starting port (default: 9000)
  --local       Bind to 127.0.0.1 only (default)
  --network     Bind to 0.0.0.0 for LAN access
  --request-log  开启 GET 和 POST 请求日志（默认关闭，--no-request-log 可显式关闭）
  --write-mode  Write policy: local (default) or remote
  --allowed-origin  Exact HTTPS Origin allowed in remote mode (repeatable)
  --help, -h    Show this help

Authentication:
  On first local write, create and confirm the 6-digit password in the browser.
  容器首次设密和强制重置使用 npm run auth:set。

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

function createHandler(rootDir, options = {}) {
  rootDir = fs.realpathSync(rootDir);
  const config = options.runtimeConfig ?? loadRuntimeConfig(rootDir);
  const basePath = normalizeBasePath(options.basePath ?? config.server.basePath);
  const writeMode = options.writeMode ?? config.server.writeMode;
  const generateMediaPreview = (options.generateMediaPreviews ?? config.mediaPreviews.enabled)
    ? createMediaPreviewGenerator(rootDir, undefined, config.mediaPreviews) : null;
  if (options.lifecycle) options.lifecycle.closeMediaPreviews = generateMediaPreview?.close;
  const serveAsset = createAssetHandler(rootDir, { appRoot: options.appRoot, basePath, generateMediaPreview });
  const recordApi = createRecordApi(rootDir, {
    writeMode,
    allowedOrigins: options.allowedOrigins ?? (options.writeMode === 'remote' && config.server.publicOrigin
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
          withDatabase(rootDir, db => db.prepare('SELECT record_id FROM diary LIMIT 1').get());
          await fs.promises.access(rootDir, fs.constants.W_OK);
          for (const directory of ['data', '.secrets', '.cache', '.diary']) {
            await fs.promises.access(path.join(rootDir, directory), fs.constants.R_OK | fs.constants.W_OK);
          }
        } catch { status = 503; }
      }
      res.writeHead(status, { ...STATIC_SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store', ...(status === 405 ? { Allow: 'GET, HEAD' } : {}) });
      res.end(req.method === 'HEAD' ? undefined : status === 200 ? 'ok\n' : 'unavailable\n');
      return;
    }
    if (probe === '/api/diary') {
      const headers = { ...STATIC_SECURITY_HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { ...headers, Allow: 'GET, HEAD' });
        return res.end();
      }
      try {
        const body = Buffer.from(JSON.stringify(loadRecords(rootDir)));
        res.writeHead(200, { ...headers, 'Content-Length': body.length });
        res.end(req.method === 'HEAD' ? undefined : body);
      } catch {
        res.writeHead(503, headers);
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ error: '日记暂时不可用，请检查数据库。' }));
      }
      return;
    }
    if (['/api/travel-auth', '/api/travel-auth/setup', '/api/travel-records', '/api/travel-data', '/api/travel-profile'].includes(probe)) {
      await recordApi(req, res);
      return;
    }
    return serveAsset(req, res);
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
      const handler = createHandler(rootDir, { appRoot: APP_ROOT, ...options, runtimeConfig: config, lifecycle });
      const server = http.createServer((req, res) => {
        if (options.requestLog && (req.method === 'GET' || req.method === 'POST')) {
          // 仅记录固定的路由类别，避免正文、附件名或查询参数进入日志。
          const route = /^\/(?:api|assets|css|js|data|\.cache|healthz|readyz)(?=[/?]|$)/.exec(req.url)?.[0] || '/';
          res.once('finish', () => console.log(`[HTTP] ${req.method} ${route} ${res.statusCode}`));
        }
        if (lifecycle.stopping) {
          res.writeHead(503, { Connection: 'close', 'Cache-Control': 'no-store' });
          res.end('unavailable\n');
          return;
        }
        const task = handler(req, res).catch(error => {
          console.error('请求处理失败', req.method, error.code || error.name);
          if (res.headersSent) return res.destroy();
          res.writeHead(500, { 'Cache-Control': 'no-store' });
          res.end();
        }).finally(() => lifecycle.pending.delete(task));
        lifecycle.pending.add(task);
      });
      server.lifecycle = lifecycle;
      server.requestTimeout = 8 * 60 * 60 * 1000;
      server.headersTimeout = 15_000;
      server.keepAliveTimeout = 5_000;
      server.maxHeadersCount = 100;

      if (currentPort === 0) {
        listenOnFetchSafePort(server, host).then(() => resolve({ server, port: server.address().port, structure }), reject);
        return;
      }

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
    Promise.all([closed, Promise.allSettled([...server.lifecycle.pending]), server.lifecycle.closeMediaPreviews?.()]).then(() => {
      clearTimeout(timer);
      resolve();
    }, error => { clearTimeout(timer); reject(error); });
  });
  return server.stopTask;
}

async function main() {
  process.umask(0o077);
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
  if (!structure.authConfigured) {
    console.warn('尚未设密。可在本机回环地址首次写入时设密，容器请在终端执行 npm run auth:set。');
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

module.exports = { createHandler, ensureDataStructure, safeJoin, listenWithRetries, parseByteRange, stopServer };
