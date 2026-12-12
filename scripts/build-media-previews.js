const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const childProcess = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { createAssetHandler } = require('../js/asset-handler.js');
const { readBody } = require('../js/http-body.js');
const { findBrowser } = require('../js/browser-path.js');
const { parseDirectoryArgs } = require('../js/command-options.js');
const { createMediaPreviewStore, sourceForPreview } = require('../js/media-preview-store.js');
const { CONFIG_FILENAME, LOCAL_CONFIG_FILENAME, loadRuntimeConfig } = require('../js/runtime-config.js');

function encodePath(value) {
    return value.split('/').map(encodeURIComponent).join('/');
}

function previewItems(previews) {
    return [...new Set(previews)].map(preview => {
        const source = sourceForPreview(preview);
        if (!source) throw new Error(`无效的媒体预览路径：${preview}`);
        return { source: `/${encodePath(source)}`, preview: encodePath(preview), kind: source.startsWith('data/videos/') ? 'video' : 'image' };
    });
}

function collectMedia(records) {
    if (!Array.isArray(records)) throw new Error('旅行索引必须是数组。');
    const previews = new Set();
    for (const record of records) {
        for (const type of ['photo', 'video']) {
            const folder = record[`${type}_folder`];
            if (!folder) continue;
            for (const name of record[`${type}s`] || []) {
                const source = `${folder}/${name}`;
                const preview = source.replace(/^data\/(photos|videos)\//, '/.cache/media-previews/$1/') + '.jpg';
                if (sourceForPreview(preview) !== source) throw new Error(`无效的媒体路径：${source}`);
                previews.add(preview);
            }
        }
    }
    return previewItems(previews);
}

// 批量预热常用于重复检查。按小批次验证已有缓存，遇到第一批未命中就交给浏览器，
// 既不为全命中启动进程，也不在冷启动时预扫整份媒体库。
async function countCachedPrefix(root, items, log, onProgress) {
    const store = createMediaPreviewStore(root);
    const concurrency = 6;
    for (let offset = 0; offset < items.length; offset += concurrency) {
        const batch = items.slice(offset, offset + concurrency);
        const hits = await Promise.all(batch.map(async item => {
            try { return Boolean((await store.get(decodeURIComponent(item.preview))).image); }
            catch { return false; } // 交由逐项生成流程报告缺失、权限等错误并汇总失败数。
        }));
        for (const [index, item] of batch.entries()) {
            if (!hits[index]) return offset + index;
            log(`[${offset + index + 1}/${items.length}] 缓存有效：${decodeURIComponent(item.source)}`);
            onProgress?.(decodeURIComponent(item.preview));
        }
    }
    return items.length;
}

async function collectPreviewItems(root, options, log) {
    const items = options.previews ? previewItems(options.previews)
        : collectMedia(JSON.parse(await fs.readFile(path.join(root, 'data/travel_data.json'), 'utf8')));
    try {
        if (!options.previews && (await fs.stat(path.join(root, 'data/profile/profile-picture.png'))).isFile()) {
            items.push({ source: '/data/profile/profile-picture.png', preview: '/.cache/media-previews/profile/profile-picture.png.jpg', kind: 'image' });
        }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (options.skipMissing) {
        let available = 0;
        for (const item of items) {
            try { await fs.access(path.join(root, decodeURIComponent(item.source))); }
            catch (error) {
                if (error.code !== 'ENOENT') throw error;
                log(`跳过未随项目提供的原文件：${decodeURIComponent(item.source)}`);
                continue;
            }
            items[available++] = item;
        }
        items.length = available;
    }
    return items;
}

// 浏览器可在滚动中长时间复用。只保存未报告的两项，不保留后续批次的历史路径。
function createPreviewBatch(items, result, nextBatch, log) {
    let dispatched = result.cached, fetching = false;
    const active = new Map();

    async function claim(limit, signal) {
        if (fetching || !Number.isInteger(limit) || limit < 1 || active.size + limit > 2) throw new Error('生成并发数无效。');
        let batch = items.slice(dispatched, dispatched + limit);
        if (!batch.length && nextBatch) {
            fetching = true;
            try { batch = previewItems(await nextBatch(signal, limit)); }
            finally { fetching = false; }
            if (signal.aborted) return [];
            if (batch.length > limit) throw new Error('生成并发数无效。');
        }
        return batch.map(item => {
            const index = dispatched++;
            active.set(index, item);
            return { ...item, index };
        });
    }

    function finish({ index, status, message }) {
        const item = active.get(index);
        if (!item || typeof status !== 'string' || !Object.hasOwn(result, status)) throw new Error('生成进度无效。');
        result[status] += 1;
        active.delete(index);
        const label = status === 'generated' ? '已生成' : status === 'cached' ? '缓存有效' : '失败';
        log(`[${dispatched - active.size}/${Math.max(items.length, dispatched)}] ${label}：${decodeURIComponent(item.source)}${message ? `；${message}` : ''}`);
        return decodeURIComponent(item.preview);
    }

    return {
        claim, finish,
        get complete() { return !fetching && !active.size && dispatched >= items.length; },
        serves(url) { return [...active.values()].some(item => item.source === url || item.preview === url); }
    };
}

async function buildMediaPreviews(root, options = {}) {
    options.signal?.throwIfAborted();
    root = await fs.realpath(root);
    const config = loadRuntimeConfig(root).mediaPreviews;
    const progressTimeoutMs = options.progressTimeoutMs ?? config.progressTimeoutMs;
    if (!Number.isInteger(progressTimeoutMs) || progressTimeoutMs < 1000 || progressTimeoutMs > 2147483647) {
        throw new Error('生成进度超时必须是 1000 到 2147483647 之间的整数毫秒数。');
    }
    const log = options.log || console.log;
    const items = await collectPreviewItems(root, options, log);
    const cached = options.previews ? 0 : await countCachedPrefix(root, items, log, options.onProgress);
    const result = { generated: 0, cached, failed: 0 };
    if (cached === items.length) return result;
    const selectedBrowser = options.browser || process.env.TRAVEL_BROWSER_PATH || config.browserPath;
    const browserPath = await findBrowser(selectedBrowser);
    options.signal?.throwIfAborted();
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'travel-preview-browser-'));
    const session = `/__media-preview-${randomBytes(16).toString('hex')}/`;
    // 回环服务只提供本批次的媒体与缓存，不挂载日记 API 或递归生成器。
    const handler = createAssetHandler(root);
    const controller = new AbortController();
    let browser, timer, resolveDone, rejectDone;
    const batch = createPreviewBatch(items, result, options.nextBatch, log);
    const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
    const heartbeat = () => {
        clearTimeout(timer);
        timer = setTimeout(() => rejectDone(new Error(`浏览器超过 ${progressTimeoutMs / 1000} 秒没有报告进度，已停止生成。`)), progressTimeoutMs);
    };
    const server = http.createServer(async (req, res) => {
        try {
            if (req.url === session && req.method === 'GET') {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'" });
                res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>生成媒体缩略图</title><script type="module" src="./batch.mjs"></script></html>');
            } else if (req.url.startsWith(session + 'manifest?') && req.method === 'GET') {
                const limit = Number(new URL(req.url, 'http://localhost').searchParams.get('limit'));
                const manifest = await batch.claim(limit, controller.signal);
                if (controller.signal.aborted) return;
                res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                res.end(JSON.stringify(manifest));
            } else if (req.url === session + 'complete' && req.method === 'POST') {
                if (!batch.complete) throw new Error('仍有媒体尚未生成完成。');
                res.writeHead(204); res.end();
                resolveDone(result);
            } else if ([session + 'batch.mjs', session + 'preview.mjs'].includes(req.url) && req.method === 'GET') {
                const file = req.url.endsWith('/batch.mjs') ? path.join(__dirname, 'media-preview-batch.mjs') : path.join(__dirname, '../js/media-preview.mjs');
                res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(await fs.readFile(file));
            } else if ([session + 'progress', session + 'error'].includes(req.url) && req.method === 'POST') {
                const body = (await readBody(req, 16 * 1024)).toString('utf8');
                if (controller.signal.aborted) return;
                if (req.url.endsWith('/error')) throw new Error(body);
                const preview = batch.finish(JSON.parse(body));
                res.writeHead(204); res.end();
                heartbeat();
                options.onProgress?.(preview);
            } else if (batch.serves(req.url)) {
                await handler(req, res);
            } else { res.writeHead(404); res.end(); }
        } catch (error) {
            if (!res.headersSent) res.writeHead(500);
            if (!res.writableEnded) res.end('生成任务失败。');
            rejectDone(error);
        }
    });
    const cancel = () => rejectDone(new Error('已取消缩略图生成。'));
    try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
        options.signal?.throwIfAborted();
        options.signal?.addEventListener('abort', cancel, { once: true });
        process.once('SIGINT', cancel);
        process.once('SIGTERM', cancel);
        heartbeat();
        browser = childProcess.spawn(browserPath, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
            `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}${session}`], { windowsHide: true, stdio: 'ignore' });
        browser.once('error', rejectDone);
        browser.once('exit', (code, signal) => rejectDone(new Error(`浏览器提前退出（${signal ?? code}）。`)));
        return await done;
    } finally {
        controller.abort();
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
        process.removeListener('SIGINT', cancel);
        process.removeListener('SIGTERM', cancel);
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        // 被信号终止时 exitCode 仍为 null，此时 exit 已触发，不能再次等待。
        if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
            await new Promise(resolve => {
                const timeout = setTimeout(() => browser.kill('SIGKILL'), 5000);
                browser.once('exit', () => { clearTimeout(timeout); resolve(); });
                browser.kill();
            });
        }
        // 仅清理本命令在系统临时目录创建的独立浏览器配置，不接触用户配置。
        if (path.dirname(profile) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('travel-preview-browser-')) {
            await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
        }
    }
}

async function main() {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) {
        console.log(`用法：npm run media:previews -- [--dir 项目目录] [--browser 浏览器路径或目录] [--skip-missing]\n依次读取项目目录下的 ${CONFIG_FILENAME} 和 ${LOCAL_CONFIG_FILENAME}，本机配置优先。浏览器优先级为 --browser、TRAVEL_BROWSER_PATH、mediaPreviews.browserPath、自动查找。\n使用已有 Edge / Chrome 批量生成图片、视频和头像缩略图；有效缓存自动跳过。--skip-missing 仅跳过未随项目提供的原文件，解码或写入失败仍报错。`);
        return;
    }
    const { root, args } = parseDirectoryArgs(argv);
    const options = {};
    while (args.length) {
        const arg = args.shift();
        if (arg === '--skip-missing') options.skipMissing = true;
        else if (arg === '--browser' && args.length && !args[0].startsWith('--')) options.browser = args.shift();
        else throw new Error(`未知参数或缺少参数值：${arg}`);
    }
    const result = await buildMediaPreviews(root, options);
    console.log(`缩略图生成完成：新生成 ${result.generated} 项，缓存有效 ${result.cached} 项，失败 ${result.failed} 项。`);
    if (result.failed) process.exitCode = 1;
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { buildMediaPreviews, collectMedia, findBrowser };
