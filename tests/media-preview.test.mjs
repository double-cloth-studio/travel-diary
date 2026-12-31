import { seed } from './helpers/database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { resolveObjectURL } from 'node:buffer';
import { getEventListeners } from 'node:events';
import path from 'node:path';
import fs from 'node:fs/promises';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createMediaPreviewStore, sourceForPreview, isPreviewJpeg, MAXIMUM_PREVIEW_BYTES } from '../js/media-preview-store.js';
import { createHandler } from '../js/server.js';
import previewBuilder from '../scripts/build-media-previews.js';
import { getMediaPreviewUrl, getMediaPreviewBlob, saveMediaPreview, clearMediaPreviewCache, createMediaPreview } from '../js/media-preview.mjs';
import { listenOnFetchSafePort } from './helpers/http.mjs';

async function fixture(t) {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-preview-'));
    t.after(async () => {
        if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('travel-preview-')) {
            await rm(root, { recursive: true, force: true });
        }
    });
    await mkdir(path.join(root, 'data/photos/trip'), { recursive: true });
    await writeFile(path.join(root, 'data/photos/trip/image.png'), 'original');
    return root;
}

// 最小尺寸头用于验证服务端的格式与尺寸边界，真实解码另由浏览器验证。
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xd9]);
const previewPath = '/.cache/media-previews/photos/trip/image.png.jpg';

test('相册和大图使用软件画布缩小，普通上传和视频沿用原路径，保持预览尺寸与 JPEG 质量', async t => {
    const previous = globalThis.document;
    t.after(() => { globalThis.document = previous; });
    let width, height, currentCanvas, contextOptions, encoding;
    globalThis.document = {
        createElement(tag) {
            if (tag === 'canvas') {
                currentCanvas = {
                    getContext(_type, options) {
                        contextOptions = options;
                        return { fillRect() {}, drawImage() {} };
                    },
                    toBlob(callback, type, quality) {
                        encoding = { type, quality, width: this.width, height: this.height };
                        callback(new Blob([jpeg], { type }));
                    }
                };
                return currentCanvas;
            }
            return {
                get naturalWidth() { return width; }, get naturalHeight() { return height; },
                get videoWidth() { return width; }, get videoHeight() { return height; },
                set src(_value) { queueMicrotask(() => this.onload?.()); },
                removeAttribute() {}, pause() {}, load() {}
            };
        }
    };
    for (const [kind, originalWidth, originalHeight, software, options] of [
        ['image', 8000, 6000, true], ['image', 1600, 900, false],
        ['image', 320, 200, false], ['image', 6000, 8000, true], ['video', 8000, 6000, false],
        ['image', 1600, 900, true, { preferSoftware: true }], ['video', 1600, 900, false, { preferSoftware: true }]
    ]) {
        width = originalWidth;
        height = originalHeight;
        await createMediaPreview('data/media', kind, options);
        const scale = Math.min(1, 640 / width, 640 / height);
        assert.equal(encoding.width, Math.round(width * scale));
        assert.equal(encoding.height, Math.round(height * scale));
        assert.equal(currentCanvas.width, 0);
        assert.equal(currentCanvas.height, 0);
        assert.deepEqual(contextOptions, { alpha: false, willReadFrequently: software });
        assert.equal(encoding.type, 'image/jpeg');
        assert.equal(encoding.quality, 0.78);
    }
});

// 模拟时钟已走完超时时间，下一轮事件循环仍未结束就直接报错，避免测试本身永久等待。
function assertPreviewStopped(task, name) {
    return assert.rejects(Promise.race([task, new Promise(resolve => setImmediate(resolve))]), { name });
}

test('预览取消立即停止视频并释放地址，迟到的位图也会关闭', async t => {
    const previous = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
    t.after(() => Object.assign(globalThis, previous));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const media = [];
    globalThis.document = { createElement(tag) {
        const element = { tag, pause() { this.paused = true; }, load() { this.loaded = true; }, removeAttribute() { this.detached = true; } };
        media.push(element);
        return element;
    } };
    const blob = new Blob(['原件']);
    const controller = new AbortController();
    const reading = createMediaPreview(blob, 'video', { signal: controller.signal });
    const url = media[0].src;
    assert.ok(resolveObjectURL(url));
    controller.abort();
    t.mock.timers.tick(20001);
    await assertPreviewStopped(reading, 'AbortError');
    assert.ok(media[0].paused && media[0].loaded && media[0].detached);
    assert.equal(media[0].onloadeddata, null);
    assert.equal(resolveObjectURL(url), undefined);
    await assert.rejects(createMediaPreview(blob, 'image', { signal: controller.signal }), { name: 'AbortError' });
    assert.equal(media.length, 1);

    let finish;
    let closed = 0;
    globalThis.createImageBitmap = () => new Promise(resolve => { finish = resolve; });
    for (const cancel of [true, false]) {
        const waiting = new AbortController();
        const task = createMediaPreview(blob, 'image', { signal: waiting.signal });
        if (cancel) waiting.abort();
        t.mock.timers.tick(20001);
        await assertPreviewStopped(task, cancel ? 'AbortError' : 'TimeoutError');
        finish({ close() { closed++; } });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(closed, cancel ? 1 : 2);
    }
    assert.ok(!media.some(node => node.tag === 'canvas'));
});

test('缩略图编码卡住时可取消或超时，迟到的回调不保留画布和监听器', async t => {
    const previous = globalThis.document;
    t.after(() => { globalThis.document = previous; });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let encode;
    let canvas;
    globalThis.document = { createElement(tag) {
        if (tag !== 'canvas') return {
            set src(_value) { this.onload(); }, naturalWidth: 600, naturalHeight: 800, removeAttribute() {}
        };
        canvas = {
            getContext() { return { fillRect() {}, drawImage() {} }; },
            toBlob(callback) { encode = callback; }
        };
        return canvas;
    } };
    for (const cancel of [false, true]) {
        const controller = new AbortController();
        const task = createMediaPreview('image.png', 'image', { signal: controller.signal });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(canvas.width, 480);
        if (cancel) controller.abort();
        t.mock.timers.tick(20001);
        await assertPreviewStopped(task, cancel ? 'AbortError' : 'TimeoutError');
        assert.equal(canvas.width, 0);
        assert.equal(canvas.height, 0);
        assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
        encode(new Blob([jpeg]));
    }
});

test('预览放到 .cache，保留扩展名与 URL 编码并拒绝路径穿越', () => {
    assert.equal(getMediaPreviewUrl('data/photos/trip/a%20b.png'), '.cache/media-previews/photos/trip/a%20b.png.jpg');
    assert.equal(getMediaPreviewUrl('blob:local'), '');
    assert.equal(getMediaPreviewUrl('data/profile/profile-picture.png?v=updated'), '.cache/media-previews/profile/profile-picture.png.jpg?v=updated');
    for (const invalid of ['data/photos/../secret.png', 'data/photos/%2e%2e/secret.png', 'data/photos/%/x.png', 'data/photos/a%2Fb.png']) assert.equal(getMediaPreviewUrl(invalid), '');
    assert.equal(sourceForPreview(previewPath), 'data/photos/trip/image.png');
    assert.equal(sourceForPreview('/.cache/media-previews/profile/profile-picture.png.jpg'), 'data/profile/profile-picture.png');
    for (const value of ['/.cache/media-previews/photos/../secret.png.jpg', '/.cache/media-previews/videos/a\\b.mp4.jpg',
        '/.cache/media-previews/photos/x.txt.jpg', '/.cache/media-previews/profile/a.png.jpg',
        '/.cache/media-previews/photos/.hidden/image.png.jpg', '/.cache/media-previews/photos/trip/.image.png.jpg']) assert.equal(sourceForPreview(value), null);
});

test('缓存缺失只生成一次并保存，重复列表共享生成任务，再次读取直接复用缩略图', async t => {
    const previousFetch = globalThis.fetch;
    const previousDocument = globalThis.document;
    t.after(() => { globalThis.fetch = previousFetch; globalThis.document = previousDocument; });
    const calls = [], originals = [];
    let stored;
    globalThis.document = {
        createElement(tag) {
            if (tag === 'canvas') return {
                getContext: () => ({ fillRect() {}, drawImage() {} }),
                toBlob: callback => callback(new Blob([jpeg], { type: 'image/jpeg' }))
            };
            return { naturalWidth: 1600, naturalHeight: 900, removeAttribute() {},
                set src(value) { originals.push(value); queueMicrotask(() => this.onload?.()); } };
        }
    };
    globalThis.fetch = async (url, options) => {
        calls.push({ url, method: options.method || 'GET' });
        await new Promise(resolve => setImmediate(resolve));
        if (url === 'index.html') return new Response(null, { headers: { 'X-Travel-Media-Cache': 'disk-v1' } });
        assert.equal(url.split('?')[0], previewPath.slice(1));
        if (options.method === 'PUT') { stored = options.body; return new Response(null, { status: 204 }); }
        return new Response(stored || null, { status: stored ? 200 : 204, headers: { 'Content-Type': 'image/jpeg', ETag: 'source-version' } });
    };
    const results = await Promise.all([getMediaPreviewBlob('data/photos/trip/image.png', 'image'), getMediaPreviewBlob('data/photos/trip/image.png', 'image')]);
    assert.deepEqual(originals, ['data/photos/trip/image.png']);
    assert.equal(calls.filter(call => call.method === 'PUT').length, 1);
    assert.equal(results[0], results[1]);
    assert.deepEqual(Buffer.from(await results[0].arrayBuffer()), jpeg);
    calls.length = 0;
    await getMediaPreviewBlob('data/photos/trip/image.png', 'image');
    assert.deepEqual(calls, [], '已读取的缩略图直接复用内存，不再验证或请求');
    assert.equal(originals.length, 1);
    clearMediaPreviewCache();
    await getMediaPreviewBlob('data/photos/trip/image.png', 'image');
    assert.deepEqual(calls, [{ url: previewPath.slice(1) + '?cached=1', method: 'GET' }], '刷新后直接读取已保存的服务器缩略图');
    assert.equal(originals.length, 1);
    globalThis.fetch = async () => new Response('<html>错误页</html>', { headers: { 'Content-Type': 'text/html' } });
    clearMediaPreviewCache();
    await assert.rejects(getMediaPreviewBlob('data/photos/trip/image.png', 'image'), /无法读取预览缓存/);
});

test('后台生成超时后按已验证的版本压缩，后续图片跳过慢生成，修复损坏预览先复核版本', async t => {
    clearMediaPreviewCache();
    const saved = globalThis.document;
    t.after(() => { globalThis.document = saved; clearMediaPreviewCache(); });
    const originals = [], calls = [];
    globalThis.document = {
        createElement(tag) {
            if (tag === 'canvas') return {
                getContext: () => ({ fillRect() {}, drawImage() {} }),
                toBlob: callback => callback(new Blob([jpeg], { type: 'image/jpeg' }))
            };
            return { naturalWidth: 900, naturalHeight: 600, removeAttribute() {},
                set src(value) { originals.push(value); queueMicrotask(() => this.onload()); } };
        }
    };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const method = options.method || 'GET';
        calls.push(url.endsWith('?cached=1') ? '缓存' : method);
        if (method === 'PUT') {
            assert.equal(options.headers['If-Match'], url.includes('broken') ? 'fresh' : 'original');
            return new Response(null, { status: url.includes('stale') ? 409 : 204 });
        }
        if (method === 'HEAD') return new Response(null, { headers: { ETag: 'fresh' } });
        if (url.endsWith('?cached=1')) return new Response(null, { status: 204, headers: { ETag: 'original' } });
        throw new DOMException('后台无响应', 'TimeoutError');
    });
    const sources = ['slow', 'next', 'stale', 'broken'].map(name => `data/photos/trip/${name}.jpg`);
    for (const source of sources.slice(0, 2)) {
        const blob = await getMediaPreviewBlob(source, 'image');
        assert.equal(blob.size, jpeg.length);
    }
    await assert.rejects(getMediaPreviewBlob(sources[2], 'image'), { status: 409 });
    await getMediaPreviewBlob(sources[3], 'image', () => true, undefined, true);
    assert.deepEqual(calls, ['缓存', 'GET', 'PUT', '缓存', 'PUT', '缓存', 'PUT', 'HEAD', 'PUT']);
    assert.deepEqual(originals, sources);
});

test('上传后的缓存保存只验证缩略图版本并写入本地压缩结果', async t => {
    const previousFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = previousFetch; });
    const calls = [];
    const blob = new Blob([jpeg], { type: 'image/jpeg' });
    globalThis.fetch = async (url, options) => {
        calls.push({ url, ...options });
        return new Response(null, { status: 204, headers: { ETag: 'source-version' } });
    };
    await saveMediaPreview('data/photos/trip/image.png', blob);
    assert.deepEqual(calls.map(call => [call.url, call.method]), [[previewPath.slice(1), 'HEAD'], [previewPath.slice(1), 'PUT']]);
    assert.equal(calls[1].body, blob);
    assert.equal(calls[1].headers['If-Match'], 'source-version');
});

test('服务端缩略图命中时只发一个请求，不校验或下载原文件', async t => {
    const previousFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = previousFetch; clearMediaPreviewCache(); });
    clearMediaPreviewCache();
    const calls = [];
    globalThis.fetch = async (url, options) => {
        calls.push({ url, method: options.method || 'GET' });
        return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } });
    };
    const source = 'data/photos/trip/ready.png';
    await getMediaPreviewBlob(source, 'image');
    assert.deepEqual(calls, [{ url: '.cache/media-previews/photos/trip/ready.png.jpg?cached=1', method: 'GET' }]);
    clearMediaPreviewCache();
    await getMediaPreviewBlob(source, 'image');
    assert.equal(calls.length, 2, '新页面仍直接读取缩略图');
});

test('预览接口返回 404 时提示失败，不额外读取原文件', async t => {
    const previousFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = previousFetch; clearMediaPreviewCache(); });
    clearMediaPreviewCache();
    let calls = 0;
    globalThis.fetch = async () => { calls += 1; return new Response(null, { status: 404 }); };
    await assert.rejects(getMediaPreviewBlob('data/photos/trip/missing.png', 'image'), /无法读取预览缓存/);
    assert.equal(calls, 1);
});

test('缓存缺失不读取原文件，保存后跨实例复用，源变更拒绝旧预览', async t => {
    const root = await fixture(t);
    const store = createMediaPreviewStore(root);
    const empty = await store.get(previewPath);
    assert.equal(empty.image, null);
    await Promise.all(Array.from({ length: 8 }, () => store.put(previewPath, jpeg, empty.etag)));
    const cached = await createMediaPreviewStore(root).get(previewPath);
    assert.deepEqual(cached.image, jpeg);
    assert.equal(cached.etag, empty.etag);
    assert.deepEqual(await readFile(path.join(root, previewPath)), jpeg);
    await assert.rejects(access(path.join(root, 'data/previews')), { code: 'ENOENT' });
    await writeFile(path.join(root, 'data/photos/trip/image.png'), 'updated-original');
    const updated = await store.get(previewPath);
    assert.equal(updated.image, null);
    assert.notEqual(updated.etag, cached.etag);
    const [oldVersion, currentVersion] = await Promise.allSettled([
        store.put(previewPath, jpeg, cached.etag), store.put(previewPath, jpeg, updated.etag)
    ]);
    assert.equal(oldVersion.status, 'rejected');
    assert.equal(oldVersion.reason.status, 409);
    assert.equal(currentVersion.status, 'fulfilled', '同一路径的旧预览失败后，新版本应继续写入');
    assert.deepEqual(await store.get(previewPath), { image: jpeg, etag: updated.etag });
    assert.equal(await readFile(path.join(root, 'data/photos/trip/image.png'), 'utf8'), 'updated-original');
});

test('拒绝超大、非 JPEG 和过大尺寸的缓存，拒绝链接目录', async t => {
    const root = await fixture(t);
    const store = createMediaPreviewStore(root);
    assert.equal(isPreviewJpeg(jpeg), true);
    const oversized = Buffer.from(jpeg);
    oversized.writeUInt16BE(641, 9);
    for (const image of [oversized, Buffer.alloc(2 * 1024 * 1024 + 1), Buffer.from('not jpeg')]) {
        await assert.rejects(store.put(previewPath, image, ''), { status: 422 });
    }
    await assert.rejects(store.get('/.cache/media-previews/photos/trip/missing.png.jpg'), { code: 'ENOENT' });
    await mkdir(path.join(root, '.cache'));
    await symlink(path.join(root, 'data'), path.join(root, '.cache/media-previews'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(store.get(previewPath), { status: 403 });
    await assert.rejects(store.put(previewPath, jpeg, ''), { status: 403 });
});

test('原媒体、预览与元数据都必须是独立文件，拒绝读写有硬链接的文件', async t => {
    for (const relative of ['data/photos/trip/image.png', previewPath, previewPath + '.json']) {
        const root = await fixture(t);
        const store = createMediaPreviewStore(root);
        const { etag } = await store.get(previewPath);
        await store.put(previewPath, jpeg, etag);
        const file = path.join(root, relative);
        const alias = path.join(root, 'alias');
        const original = await readFile(file);
        await fs.link(file, alias);
        await assert.rejects(store.get(previewPath), { status: 403 });
        await assert.rejects(store.put(previewPath, jpeg, etag), { status: 403 });
        assert.deepEqual(await readFile(alias), original);
        await fs.unlink(alias);
        const current = await store.get(previewPath);
        await store.put(previewPath, jpeg, current.etag);
        assert.deepEqual((await store.get(previewPath)).image, jpeg);
    }
});

test('损坏的预览与元数据视为缓存未命中，修复后可以继续读取', async t => {
    const root = await fixture(t);
    const store = createMediaPreviewStore(root);
    const { etag } = await store.get(previewPath);
    await store.put(previewPath, jpeg, etag);
    const metadataPath = path.join(root, `${previewPath}.json`);
    const metadata = await readFile(metadataPath, 'utf8');
    for (const invalid of ['null', '{', '[]', ' '.repeat(4097) + metadata]) {
        await writeFile(metadataPath, invalid);
        assert.equal((await store.get(previewPath)).image, null);
    }
    await writeFile(metadataPath, metadata);
    await writeFile(path.join(root, previewPath), '损坏图片');
    assert.equal((await store.get(previewPath)).image, null);
    await store.put(previewPath, jpeg, etag);
    assert.deepEqual((await store.get(previewPath)).image, jpeg);
});

test('同版本并发请求只读一份元数据和预览，后续读取仍复核源文件与磁盘缓存', async t => {
    const root = await fixture(t);
    const store = createMediaPreviewStore(root);
    const { etag } = await store.get(previewPath);
    await store.put(previewPath, jpeg, etag);
    const source = path.join(root, 'data/photos/trip/image.png');
    const lstat = fs.lstat;
    const readers = 16;
    let loaded = 0, release;
    const gate = new Promise(resolve => { release = resolve; });
    t.mock.method(fs, 'lstat', async file => {
        const stat = await lstat(file);
        // 同时返回源文件检查结果，确保 16 次读取确实重叠，不依赖磁盘调度时序。
        if (file === source && loaded < readers) {
            if (++loaded === readers) release();
            await gate;
        }
        return stat;
    });
    const reads = t.mock.method(fs, 'readFile');
    const results = await Promise.all(Array.from({ length: readers }, () => store.get(previewPath)));
    for (const result of results) assert.deepEqual(result, { image: jpeg, etag });
    assert.equal(reads.mock.callCount(), 2);
    await store.get(previewPath);
    assert.equal(reads.mock.callCount(), 4, '任务结束后不得用旧的内存值掩盖缓存损坏');
    await writeFile(source, 'new source');
    assert.equal((await store.get(previewPath)).image, null);
});

test('批量预热全部命中时不用查找或启动浏览器，源文件变化后恢复正常生成流程', async t => {
    const root = await fixture(t);
    const store = createMediaPreviewStore(root);
    seed(root, [
        { date: '2026-01-01', desc_md: 'data/travel-diary/2026/2026-01-01-a.md', photo_folder: 'data/photos/trip', photos: ['missing.png', 'image.png'] }
    ]);
    const { etag } = await store.get(previewPath);
    await store.put(previewPath, jpeg, etag);
    const completed = [];
    const options = { browser: path.join(root, 'missing-browser'), skipMissing: true, log() {}, onProgress: item => completed.push(item) };
    assert.deepEqual(await previewBuilder.buildMediaPreviews(root, options), { generated: 0, cached: 1, failed: 0 });
    assert.deepEqual(completed, [previewPath]);
    await writeFile(path.join(root, 'data/photos/trip/image.png'), 'changed source');
    await assert.rejects(previewBuilder.buildMediaPreviews(root, options), /未找到 Edge 或 Chrome/);
});

test('JPEG 头尾完好但内容与元数据不符时拒绝复用，旧格式记录仍可读取', async t => {
    const root = await fixture(t);
    const store = createMediaPreviewStore(root);
    const { etag } = await store.get(previewPath);
    await store.put(previewPath, jpeg, etag);
    const destination = path.join(root, previewPath);
    const metadata = JSON.parse(await readFile(destination + '.json', 'utf8'));
    const changed = Buffer.from(jpeg);
    changed[14] = 1;
    assert.ok(isPreviewJpeg(changed));
    await writeFile(destination, changed);
    assert.equal((await store.get(previewPath)).image, null);
    await writeFile(destination, jpeg);
    await writeFile(destination + '.json', JSON.stringify({ signature: metadata.signature }));
    assert.deepEqual((await store.get(previewPath)).image, jpeg);
    const rename = fs.rename;
    const intercepted = t.mock.method(fs, 'rename', async (from, to) => {
        if (to === destination + '.json') throw new Error('模拟元数据替换失败');
        await rename(from, to);
    });
    await assert.rejects(store.put(previewPath, jpeg, etag), /模拟元数据替换失败/);
    assert.deepEqual((await fs.readdir(path.dirname(destination))).sort(), ['image.png.jpg', 'image.png.jpg.json']);
    intercepted.mock.restore();
    await store.put(previewPath, jpeg, etag);
    assert.deepEqual((await store.get(previewPath)).image, jpeg);
});

test('HTTP 自动缓存接口只接受同源小型预览，支持 ETag、HEAD 和源文件失效', async t => {
    const root = await fixture(t);
    await mkdir(path.join(root, 'data/videos/trip'), { recursive: true });
    await writeFile(path.join(root, 'data/videos/trip/video.mp4'), '0123456789');
    const server = http.createServer(createHandler(root, { generateMediaPreviews: false }));
    const base = await listenOnFetchSafePort(server);
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
    const missing = await fetch(base + previewPath);
    assert.equal(missing.status, 204);
    assert.equal(missing.headers.get('cache-control'), 'no-store');
    const headers = { Origin: base, 'Content-Type': 'image/jpeg', 'If-Match': missing.headers.get('etag') };
    const put = (extra = {}, body = jpeg) => fetch(base + previewPath, { method: 'PUT', headers: { ...headers, ...extra }, body });
    assert.equal((await put({ Origin: 'https://example.org' })).status, 403);
    assert.equal((await put({ 'Content-Type': 'text/html' })).status, 415);
    assert.equal((await put({ 'If-Match': 'stale' })).status, 409);
    assert.equal((await put({}, Buffer.from('invalid'))).status, 422);
    assert.equal((await put()).status, 204);
    const response = await fetch(base + previewPath);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
    assert.equal((await fetch(base + previewPath, { headers: { 'If-None-Match': response.headers.get('etag') } })).status, 304);
    const head = await fetch(base + previewPath, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(jpeg.length));
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    await writeFile(path.join(root, 'data/photos/trip/image.png'), 'updated-original');
    assert.equal((await fetch(base + previewPath)).status, 204);
    assert.equal((await fetch(base + '/.cache/tools/private.txt')).status, 403);
    const video = await fetch(base + '/data/videos/trip/video.mp4', { headers: { Range: 'bytes=3-5' } });
    assert.equal(video.status, 206);
    assert.equal(await video.text(), '345');
});

test('预览上传在已声明或分块数据超限时立即返回 413，后续正常上传仍成功', async t => {
    const root = await fixture(t);
    const server = http.createServer(createHandler(root, { generateMediaPreviews: false }));
    const base = await listenOnFetchSafePort(server);
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
    const missing = await fetch(base + previewPath);
    const headers = { Origin: base, 'Content-Type': 'image/jpeg', 'If-Match': missing.headers.get('etag') };
    for (const chunked of [false, true]) {
        const status = await new Promise((resolve, reject) => {
            const req = http.request(base + previewPath, { method: 'PUT', headers: {
                ...headers, ...(chunked ? { 'Transfer-Encoding': 'chunked' } : { 'Content-Length': MAXIMUM_PREVIEW_BYTES + 1 })
            } }, res => {
                res.on('error', reject);
                res.on('end', () => { req.end(); resolve(res.statusCode); });
                res.resume();
            });
            req.on('error', reject);
            req.setTimeout(5000, () => req.destroy(new Error('等待预览大小校验超时。')));
            req.flushHeaders();
            if (chunked) req.write(Buffer.alloc(MAXIMUM_PREVIEW_BYTES + 1));
        });
        assert.equal(status, 413);
    }
    assert.equal((await fetch(base + previewPath)).status, 204);
    assert.equal((await fetch(base + previewPath, { method: 'PUT', headers, body: jpeg })).status, 204);
});

test('后端浏览器缺失时回退前端压缩，保存后跨服务实例直接复用磁盘缩略图', async t => {
    const root = await fixture(t);
    const previousBrowser = process.env.TRAVEL_BROWSER_PATH;
    process.env.TRAVEL_BROWSER_PATH = path.join(root, 'missing-browser.exe');
    t.after(() => {
        if (previousBrowser === undefined) delete process.env.TRAVEL_BROWSER_PATH;
        else process.env.TRAVEL_BROWSER_PATH = previousBrowser;
    });
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
    const missing = await fetch(base + previewPath);
    assert.equal(missing.status, 204);
    assert.equal(missing.headers.get('cache-control'), 'no-store');
    assert.ok(missing.headers.get('etag'));
    assert.equal((await fetch(base + '/data/photos/trip/image.png')).status, 200);
    const saved = await fetch(base + previewPath, {
        method: 'PUT', headers: { Origin: base, 'Content-Type': 'image/jpeg', 'If-Match': missing.headers.get('etag') }, body: jpeg
    });
    assert.equal(saved.status, 204);
    assert.deepEqual(await readFile(path.join(root, previewPath)), jpeg);
    const nextServer = http.createServer(createHandler(root));
    const nextBase = await listenOnFetchSafePort(nextServer);
    t.after(() => new Promise(resolve => { nextServer.closeAllConnections(); nextServer.close(resolve); }));
    const cached = await fetch(nextBase + previewPath);
    assert.equal(cached.status, 200);
    assert.deepEqual(Buffer.from(await cached.arrayBuffer()), jpeg);
});

test('后端解码失败后重读当前版本，允许回传预览并拒绝过时结果', async t => {
    const root = await fixture(t);
    const store = createMediaPreviewStore(root);
    const original = await store.get(previewPath);
    let calls = 0;
    t.mock.method(previewBuilder, 'buildMediaPreviews', async () => {
        await writeFile(path.join(root, 'data/photos/trip/image.png'), `updated-${++calls}`);
        if (calls === 1) throw new Error('浏览器无法解码此媒体。');
        return { generated: 0, cached: 0, failed: 1 };
    });
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
    for (let index = 0; index < 2; index++) {
        assert.equal((await fetch(base + previewPath + '?cached=1')).status, 204);
        assert.equal(calls, index, '屏外缓存预读不会启动后端浏览器');
        const missing = await fetch(base + previewPath);
        assert.equal(missing.status, 204);
        const etag = missing.headers.get('etag');
        assert.equal(etag, (await store.get(previewPath)).etag);
        assert.notEqual(etag, original.etag);
        const headers = { Origin: base, 'Content-Type': 'image/jpeg', 'If-Match': original.etag };
        assert.equal((await fetch(base + previewPath, { method: 'PUT', headers, body: jpeg })).status, 409);
        headers['If-Match'] = etag;
        assert.equal((await fetch(base + previewPath, { method: 'PUT', headers, body: jpeg })).status, 204);
        assert.equal((await fetch(base + previewPath)).status, 200);
        assert.equal((await fetch(base + previewPath + '?cached=1')).status, 200);
        assert.equal(calls, index + 1, '有效缓存命中后不调用后端生成');
        await writeFile(path.join(root, 'data/photos/trip/image.png'), `invalidate-${index}`);
    }
});
