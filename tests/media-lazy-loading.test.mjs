import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';

let moduleId = 0;
async function previewModule(t, overrides = {}) {
    const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, globalThis[key]]));
    Object.assign(globalThis, overrides);
    const module = await import(`../js/media-preview.mjs?lazy-test=${++moduleId}`);
    t.after(() => { module.clearMediaPreviewCache(); Object.assign(globalThis, previous); });
    return module;
}

const imageResponse = () => new Response(new Blob(['thumbnail'], { type: 'image/jpeg' }), { headers: { 'Content-Type': 'image/jpeg' } });
const hostResponse = () => new Response(null, { headers: { 'X-Travel-Media-Cache': 'disk-v1' } });
const tick = () => new Promise(resolve => setImmediate(resolve));

test('查看器按视频路径复用封面，未命中只查询缓存，不另开播放器或读取原件', async t => {
    const reads = [];
    const preview = await previewModule(t, {
        Image: class { async decode() {} },
        fetch: async url => {
            reads.push(url);
            return url.includes('missing') ? new Response(null, { status: 204 }) : imageResponse();
        }
    });
    const source = 'data/videos/trip/a.mp4';
    const first = new AbortController();
    const second = new AbortController();
    const warming = preview.prefetchMediaPreview(source, 'video', () => true);
    const url = await preview.getCachedVideoPoster(source, first.signal);
    await warming;
    const next = await preview.getCachedVideoPoster(source, second.signal);
    first.abort();
    assert.equal(resolveObjectURL(url), undefined);
    assert.equal(await resolveObjectURL(next).text(), 'thumbnail');
    assert.equal(await preview.getCachedVideoPoster('data/videos/trip/missing.mp4', second.signal), '');
    assert.equal(await preview.getCachedVideoPoster('blob:upload', second.signal), '');
    assert.deepEqual(reads, ['.cache/media-previews/videos/trip/a.mp4.jpg?cached=1',
        '.cache/media-previews/videos/trip/missing.mp4.jpg?cached=1']);
    second.abort();
    assert.equal(resolveObjectURL(next), undefined);
});

test('封面解码被取消时立即释放地址，损坏时淘汰缓存，下次可重新读取', async t => {
    let decoding;
    let reads = 0;
    const preview = await previewModule(t, {
        fetch: async () => { reads++; return imageResponse(); },
        Image: class {
            decode() { return new Promise((resolve, reject) => decoding.resolve({ url: this.src, resolve, reject })); }
        }
    });
    const start = async signal => {
        decoding = Promise.withResolvers();
        const result = preview.getCachedVideoPoster('data/videos/trip/a.mp4', signal);
        return { result, ...await decoding.promise };
    };
    const first = new AbortController();
    const request = await start(first.signal);
    assert.ok(resolveObjectURL(request.url));
    first.abort();
    await assert.rejects(request.result, { name: 'AbortError' });
    assert.equal(resolveObjectURL(request.url), undefined);
    request.resolve();
    const second = new AbortController();
    const broken = await start(second.signal);
    broken.reject(new DOMException('损坏', 'EncodingError'));
    await assert.rejects(broken.result, { name: 'EncodingError' });
    assert.equal(resolveObjectURL(broken.url), undefined);
    const retry = await start(second.signal);
    retry.resolve();
    assert.equal(await retry.result, retry.url);
    assert.equal(reads, 2);
    second.abort();
});

test('从图片切到视频直接复用列表已解码的封面，卸载行和清空缓存后仍持有到最后一个查看器关闭', async t => {
    let reads = 0;
    const preview = await previewModule(t, { fetch: async () => { reads++; return imageResponse(); } });
    const source = 'data/videos/trip/next.mp4';
    const image = Object.assign(new EventTarget(), { isConnected: true, naturalWidth: 360, async decode() {} });
    await preview.loadMediaPreview(image, source, 'video');
    image.dispatchEvent(new Event('load'));
    const first = new AbortController();
    const second = new AbortController();
    assert.equal(await preview.getCachedVideoPoster(source, first.signal), image.src);
    preview.releaseMediaPreview(image);
    assert.equal(await preview.getCachedVideoPoster(source, second.signal), image.src);
    assert.equal(reads, 1);
    preview.clearMediaPreviewCache();
    first.abort();
    assert.equal(await resolveObjectURL(image.src).text(), 'thumbnail');
    second.abort();
    assert.equal(resolveObjectURL(image.src), undefined);
});

test('缓存读取完成后仍等待显示调度，切页及离开视口的图片不会开始解码', async t => {
    const preview = await previewModule(t, { fetch: async () => imageResponse() });
    let resume;
    const idle = new Promise(resolve => { resume = resolve; });
    const images = Array.from({ length: 3 }, () => Object.assign(new EventTarget(), { isConnected: true }));
    let visible = true;
    const requests = images.map((image, index) => preview.loadMediaPreview(image, `data/photos/idle-${index}.jpg`, 'image', () => index !== 1 || visible, () => idle));
    const outcomes = requests.map(request => request.catch(error => error.name));
    await tick();
    assert.ok(images.every(image => !image.src), '已有缓存也需要等待显示调度');
    visible = false;
    preview.releaseMediaPreview(images[0]);
    resume();
    assert.deepEqual(await Promise.all(outcomes), ['AbortError', 'AbortError', undefined]);
    assert.equal(images[0].src, undefined, '切页取消后不回填');
    assert.equal(images[1].src, undefined, '调度时已经离开视口的图片不解码');
    assert.match(images[2].src, /^blob:/, '当前窗口继续加载');
    images[2].dispatchEvent(new Event('load'));
});

test('虚拟列表最多同时解码两张新图，普通附件不被等待显示的队列堵住', async t => {
    const preview = await previewModule(t, { fetch: async () => imageResponse() });
    const finishes = [];
    let firstBatchReady, secondBatchReady;
    const firstBatch = new Promise(resolve => { firstBatchReady = resolve; });
    const secondBatch = new Promise(resolve => { secondBatchReady = resolve; });
    let active = 0, peak = 0;
    const images = Array.from({ length: 4 }, () => Object.assign(new EventTarget(), {
        isConnected: true,
        decode: () => new Promise(resolve => {
            peak = Math.max(peak, ++active);
            finishes.push(() => { active--; resolve(); });
            if (finishes.length === 2) firstBatchReady();
            if (finishes.length === 4) secondBatchReady();
        })
    }));
    const requests = images.map((image, index) => preview.loadMediaPreview(image, `data/photos/decode-${index}.jpg`, 'image', () => true, async () => {}));
    await firstBatch;
    assert.equal(finishes.length, 2);
    assert.equal(images[2].src, undefined);
    const ordinary = Object.assign(new EventTarget(), { isConnected: true });
    await preview.loadMediaPreview(ordinary, 'data/photos/ordinary.jpg', 'image');
    assert.match(ordinary.src, /^blob:/);
    finishes[0](); finishes[1]();
    await secondBatch;
    assert.equal(finishes.length, 4);
    finishes[2](); finishes[3]();
    await Promise.all(requests);
    assert.equal(peak, 2);
    [...images, ordinary].forEach(image => image.dispatchEvent(new Event('load')));
});

test('屏外预读只读取已有缓存，与可见加载共享请求，缓存缺失不会生成或下载原图', async t => {
    const calls = [];
    let finish;
    const preview = await previewModule(t, { fetch: async url => {
        calls.push(url);
        if (url.includes('missing')) return new Response(null, { status: 204 });
        return new Promise(resolve => { finish = () => resolve(imageResponse()); });
    } });
    const source = 'data/photos/trip/prefetched.png';
    const warming = preview.prefetchMediaPreview(source, 'image', () => true);
    const visible = preview.getMediaPreviewBlob(source, 'image');
    await tick();
    assert.equal(calls.length, 1);
    assert.match(calls[0], /\?cached=1$/);
    finish();
    await Promise.all([warming, visible]);
    await preview.getMediaPreviewBlob(source, 'image');
    assert.equal(calls.length, 1, '滚入视口复用预读结果');
    await preview.prefetchMediaPreview('data/photos/trip/missing.png', 'image', () => true);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(url => url.endsWith('?cached=1')), '预读不进入后台生成入口');
    await preview.prefetchMediaPreview('data/photos/trip/removed.png', 'image', () => false);
    assert.equal(calls.length, 2, '已卸载的虚拟行不预读');
});

test('虚拟列表解码失败向调用方报告，并释放显示队列供后续图片继续加载', async t => {
    const preview = await previewModule(t, { fetch: async () => imageResponse() });
    let errors = 0;
    const failed = Object.assign(new EventTarget(), { isConnected: true, decode: async () => { throw new Error('无法解码缩略图'); } });
    failed.addEventListener('error', () => errors++);
    const next = Object.assign(new EventTarget(), { isConnected: true, decode: async () => {} });
    await assert.rejects(preview.loadMediaPreview(failed, 'data/photos/decode-failed.jpg', 'image', () => true, async () => {}), /无法解码缩略图/);
    assert.equal(errors, 1);
    await preview.loadMediaPreview(next, 'data/photos/decode-next.jpg', 'image', () => true, async () => {});
    assert.match(next.src, /^blob:/);
    next.dispatchEvent(new Event('load'));
});

test('坏缩略图的解码和原生错误都淘汰失败版本，延迟失败不会释放新版本', async t => {
    const source = 'data/photos/trip/decode.jpg';
    let reads = 0;
    const preview = await previewModule(t, { fetch: async (_url, options) => {
        if (options.method) return new Response(null, { status: 204, headers: { ETag: 'version' } });
        reads++;
        return imageResponse();
    } });
    const image = Object.assign(new EventTarget(), { isConnected: true, decode: async () => { throw new Error('损坏'); } });
    await assert.rejects(preview.loadMediaPreview(image, source, 'image'), /损坏/);
    const failedUrl = image.src;
    image.decode = async () => {};
    await preview.loadMediaPreview(image, source, 'image');
    assert.equal(reads, 2);
    assert.notEqual(image.src, failedUrl);
    image.dispatchEvent(new Event('error'));
    let rejectOld, startOld;
    const decoding = new Promise(resolve => { startOld = resolve; });
    image.decode = () => new Promise((_, reject) => { rejectOld = reject; startOld(); });
    const old = preview.loadMediaPreview(image, source, 'image');
    await decoding;
    assert.equal(reads, 3);
    const saved = new Blob(['新版本'], { type: 'image/jpeg' });
    await preview.saveMediaPreview(source, saved);
    rejectOld(new Error('旧版损坏'));
    await assert.rejects(old, /旧版损坏/);
    assert.equal(await preview.getMediaPreviewBlob(source, 'image'), saved);
    assert.equal(reads, 3);
});

test('两项慢媒体生成期间，缓存命中的缩略图仍可完成读取', async t => {
    const finish = [];
    let generating = 0;
    let thirdStarted;
    const third = new Promise(resolve => { thirdStarted = resolve; });
    const preview = await previewModule(t, { fetch: async url => {
        if (url.includes('ready')) return imageResponse();
        if (url.endsWith('?cached=1')) return new Response(null, { status: 204 });
        generating++;
        if (url.includes('slow-2')) thirdStarted();
        return new Promise(resolve => finish.push(() => { generating--; resolve(imageResponse()); }));
    } });
    const slow = Array.from({ length: 3 }, (_, index) => preview.getMediaPreviewBlob(`data/photos/trip/slow-${index}.png`, 'image'));
    await tick();
    assert.equal(generating, 2, '原图生成保持并发上限');
    const ready = await preview.getMediaPreviewBlob('data/photos/trip/ready.png', 'image');
    assert.equal(ready.size, 9, '不必等待慢生成结束');
    finish.shift()();
    await third;
    assert.equal(generating, 2);
    finish.splice(0).forEach(done => done());
    await Promise.all(slow);
});

test('重新挂载缩略图复用 Blob URL，清空缓存后重新读取，同一图片不会重复设置 src', async t => {
    const calls = [];
    const preview = await previewModule(t, { fetch: async url => { calls.push(url); return url === 'index.html' ? hostResponse() : imageResponse(); } });
    const first = { isConnected: true }, second = { isConnected: true };
    const source = 'data/photos/trip/reused.png';
    await preview.loadMediaPreview(first, source, 'image');
    await preview.loadMediaPreview(second, source, 'image');
    assert.equal(first.src, second.src);
    assert.equal(calls.length, 1, '仅首次缩略图读取');
    first.src = 'unchanged';
    await preview.loadMediaPreview(first, source, 'image');
    assert.equal(first.src, 'unchanged');
    preview.clearMediaPreviewCache();
    await preview.loadMediaPreview(first, source, 'image');
    assert.notEqual(first.src, second.src);
    assert.equal(calls.length, 2);
});

test('只有同一份已解码的缩略图可快速回显，预读、失败、替换和清空均不沿用旧状态', async t => {
    const preview = await previewModule(t, { fetch: async (_url, options) => {
        if (options?.method === 'HEAD') return new Response(null, { headers: { ETag: '"1"' } });
        if (options?.method === 'PUT') return new Response(null, { status: 204 });
        return imageResponse();
    } });
    const source = 'data/photos/trip/return.jpg';
    const decoded = () => preview.isMediaPreviewDecoded(source, 'image');
    const wait = Promise.withResolvers();
    const image = Object.assign(new EventTarget(), { isConnected: true, naturalWidth: 640, decode: () => wait.promise });
    await preview.prefetchMediaPreview(source, 'image');
    assert.equal(decoded(), false);
    const load = preview.loadMediaPreview(image, source, 'image');
    await tick();
    assert.equal(decoded(), false);
    wait.resolve();
    await load;
    assert.ok(decoded());
    assert.equal(preview.isMediaPreviewDecoded(source, 'video'), false);
    image.dispatchEvent(new Event('error'));
    assert.equal(decoded(), false);
    await preview.loadMediaPreview(image, source, 'image');
    image.dispatchEvent(new Event('load'));
    preview.releaseMediaPreview(image);
    assert.ok(decoded());
    await preview.saveMediaPreview(source, new Blob(['替换'], { type: 'image/jpeg' }));
    assert.equal(decoded(), false);
    await preview.loadMediaPreview(image, source, 'image');
    image.dispatchEvent(new Event('load'));
    assert.ok(decoded());
    preview.clearMediaPreviewCache();
    assert.equal(decoded(), false);
});

test('排队期间离开视口的预览不发请求，另一个可见使用者仍可共享同一路径', async t => {
    const calls = [], finish = [];
    const preview = await previewModule(t, { fetch: async url => {
        if (url === 'index.html') return hostResponse();
        calls.push(url);
        if (calls.length <= 6) return new Promise(resolve => finish.push(() => resolve(imageResponse())));
        return imageResponse();
    } });
    const first = Array.from({ length: 6 }, (_, index) => preview.getMediaPreviewBlob(`data/photos/trip/first-${index}.png`, 'image'));
    await tick();
    let visible = true;
    const skipped = preview.getMediaPreviewBlob('data/photos/trip/skipped.png', 'image', () => visible);
    const shared = preview.getMediaPreviewBlob('data/photos/trip/shared.png', 'image', () => false);
    const needed = preview.getMediaPreviewBlob('data/photos/trip/shared.png', 'image', () => true);
    visible = false;
    const rejected = assert.rejects(skipped, { name: 'AbortError' });
    finish.forEach(resolve => resolve());
    await Promise.all([...first, rejected]);
    assert.equal(await shared, await needed);
    assert.equal(calls.some(url => url.includes('skipped')), false);
    assert.equal(calls.filter(url => url.includes('shared')).length, 1);
    await preview.getMediaPreviewBlob('data/photos/trip/skipped.png', 'image');
    assert.equal(calls.filter(url => url.includes('skipped')).length, 1, '取消后再次显示仍能读取');
});

test('容量限制按最近使用顺序淘汰，失败请求可以重试，保存新缩略图替换内存旧值', async t => {
    const calls = [];
    const preview = await previewModule(t, { fetch: async (url, options) => {
        if (url === 'index.html') return hostResponse();
        calls.push(url);
        if (options.method === 'HEAD' || options.method === 'PUT') return new Response(null, { status: 204 });
        return imageResponse();
    } });
    const source = index => `data/photos/trip/${index}.png`;
    for (let index = 0; index < 256; index++) await preview.getMediaPreviewBlob(source(index), 'image');
    await preview.getMediaPreviewBlob(source(0), 'image');
    await preview.getMediaPreviewBlob(source(256), 'image');
    const count = calls.length;
    await preview.getMediaPreviewBlob(source(0), 'image');
    assert.equal(calls.length, count, '最近访问的缩略图保留');
    await preview.getMediaPreviewBlob(source(1), 'image');
    assert.equal(calls.length, count + 1, '最久未用的缩略图重新读取');
    const saved = new Blob(['updated'], { type: 'image/jpeg' });
    await preview.saveMediaPreview(source(0), saved);
    assert.equal(await preview.getMediaPreviewBlob(source(0), 'image'), saved);
    globalThis.fetch = async () => new Response(null, { status: 503 });
    await assert.rejects(preview.getMediaPreviewBlob(source('failure'), 'image'));
    globalThis.fetch = async () => imageResponse();
    assert.equal((await preview.getMediaPreviewBlob(source('failure'), 'image')).size, 9);
});

test('缓存失效期间完成的旧请求不会覆盖新一轮缩略图', async t => {
    let finish;
    const preview = await previewModule(t, { fetch: async url => url === 'index.html' ? hostResponse() : new Promise(resolve => { finish = resolve; }) });
    const source = 'data/photos/trip/changed.png';
    const old = preview.getMediaPreviewBlob(source, 'image');
    await tick();
    preview.clearMediaPreviewCache();
    globalThis.fetch = async () => new Response(new Blob(['updated']), { headers: { 'Content-Type': 'image/jpeg' } });
    const updated = await preview.getMediaPreviewBlob(source, 'image');
    finish(imageResponse());
    await old;
    assert.equal(await preview.getMediaPreviewBlob(source, 'image'), updated);
});

test('旧 GET 晚于保存完成时复用新预览，旧 PUT 晚于清空完成时不回填缓存', async t => {
    const source = 'data/photos/trip/out-of-order.jpg';
    let finishRead, finishWrite;
    const response = () => new Response(null, { status: 204, headers: { ETag: 'version' } });
    const preview = await previewModule(t, { fetch: async (_url, options) => {
        if (options.method) return response();
        return new Promise(resolve => { finishRead = () => resolve(imageResponse()); });
    } });
    const reading = preview.getMediaPreviewBlob(source, 'image');
    await tick();
    const saved = new Blob(['new'], { type: 'image/jpeg' });
    await preview.saveMediaPreview(source, saved);
    finishRead();
    assert.equal(await reading, saved);
    assert.equal(await preview.getMediaPreviewBlob(source, 'image'), saved);

    globalThis.fetch = async (_url, options) => options.method === 'PUT'
        ? new Promise(resolve => { finishWrite = () => resolve(response()); }) : response();
    const writing = preview.saveMediaPreview(source, saved);
    await tick();
    preview.clearMediaPreviewCache();
    globalThis.fetch = async () => imageResponse();
    const current = await preview.getMediaPreviewBlob(source, 'image');
    finishWrite();
    await writing;
    assert.equal(await preview.getMediaPreviewBlob(source, 'image'), current);
});

test('清空缓存会跳过尚未出队的旧预读，避免重新读取已离开的列表', async t => {
    const finish = [];
    const preview = await previewModule(t, { fetch: async () => {
        if (finish.length >= 2) { finish.push(null); return imageResponse(); }
        return new Promise(resolve => finish.push(() => resolve(imageResponse())));
    } });
    const warming = Array.from({ length: 10 }, (_, index) => preview.prefetchMediaPreview(`data/photos/prefetch-${index}.jpg`, 'image', () => true));
    await tick();
    assert.equal(finish.length, 2);
    preview.clearMediaPreviewCache();
    finish.forEach(done => done());
    await Promise.all(warming);
    assert.equal(finish.length, 2);
});

test('缩略图缓存检查期间离开视口时，不继续下载原文件生成预览', async t => {
    let visible = true;
    const preview = await previewModule(t, {
        fetch: async url => {
            if (url === 'index.html') return hostResponse();
            visible = false;
            return new Response(null, { status: 204 });
        },
        document: { createElement() { assert.fail('屏外媒体不应读取原文件'); } }
    });
    await assert.rejects(preview.getMediaPreviewBlob('data/photos/trip/no-longer-visible.png', 'image', () => visible), { name: 'AbortError' });
});

test('可见性同时考虑屏幕边界、隐藏祖先和滚动容器裁切', async t => {
    const preview = await previewModule(t, { innerWidth: 1200, innerHeight: 800, getComputedStyle: node => node.style || {} });
    const target = { isConnected: true, closest: () => null,
        getBoundingClientRect: () => ({ width: 80, height: 60, top: 100, bottom: 160, left: 100, right: 180 }) };
    assert.equal(preview.isMediaPreviewVisible(target), true);
    target.parentElement = { style: { overflowY: 'auto' }, getBoundingClientRect: () => ({ top: 200, bottom: 400 }) };
    assert.equal(preview.isMediaPreviewVisible(target), false);
    target.parentElement.style = { visibility: 'hidden' };
    assert.equal(preview.isMediaPreviewVisible(target), false);
    target.parentElement = null;
    target.getBoundingClientRect = () => ({ width: 80, height: 60, top: 800, bottom: 860, left: 100, right: 180 });
    assert.equal(preview.isMediaPreviewVisible(target), false, '仅贴视口边缘不算显示');
    target.getBoundingClientRect = () => ({ width: 80, height: 60, top: 100, bottom: 160, left: 1200, right: 1280 });
    assert.equal(preview.isMediaPreviewVisible(target), false);
});

test('倾斜相纸在边界提前触发相交后，真正进入视口仍能开始加载', async t => {
    let update;
    const preview = await previewModule(t, {
        innerWidth: 390, innerHeight: 844,
        IntersectionObserver: class {
            constructor(callback, { threshold }) {
                let previous = -1;
                update = (target, ratio) => {
                    if (threshold.some(value => previous < value && ratio >= value)) {
                        callback([{ target, isIntersecting: true, intersectionRatio: ratio }]);
                    }
                    previous = ratio;
                };
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    });
    // 旋转后的相交比例有取整误差，实际矩形此时还没有越过上边缘。
    let bottom = -.001;
    const image = { isConnected: true, getBoundingClientRect: () => ({
        width: 146, height: 109, left: 24, right: 170, top: bottom - 109, bottom
    }) };
    let loads = 0;
    const stop = preview.observeMediaVisibility(image, () => loads++);
    update(image, .0024);
    assert.equal(loads, 0);
    bottom = 35;
    update(image, .32);
    assert.equal(loads, 1);
    stop();
});

test('共用观察器只启动可见项，删除旧 DOM 后解除观察，空闲时释放观察器', async t => {
    const observers = [], mutations = [];
    const preview = await previewModule(t, {
        innerWidth: 1200, innerHeight: 800, document: { documentElement: {} },
        IntersectionObserver: class {
            constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this); }
            observe(target) { this.targets.add(target); }
            unobserve(target) { this.targets.delete(target); }
            disconnect() { this.targets.clear(); this.stopped = true; }
        },
        MutationObserver: class {
            constructor(callback) { this.callback = callback; mutations.push(this); }
            observe() {}
            disconnect() { this.stopped = true; }
        }
    });
    const target = { isConnected: true, getBoundingClientRect: () => ({ width: 80, height: 60, top: 900, bottom: 960 }) };
    let loads = 0;
    const stop = preview.observeMediaVisibility(target, () => loads++);
    const removed = { ...target };
    preview.observeMediaVisibility(removed, () => assert.fail('已移除的项目不应加载'));
    assert.equal(observers.length, 1);
    observers[0].callback([{ target, isIntersecting: true }]);
    assert.equal(loads, 0);
    removed.isConnected = false;
    mutations[0].callback();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(observers[0].targets.has(removed), false);
    target.getBoundingClientRect = () => ({ width: 80, height: 60, top: 100, bottom: 160 });
    observers[0].callback([{ target, isIntersecting: true }]);
    assert.equal(loads, 1);
    assert.equal(observers[0].stopped, true);
    assert.equal(mutations[0].stopped, true);
    stop();
});

test('无关图片或菜单的 DOM 更新不重新测量整份待加载附件列表', async t => {
    let mutate;
    let measurements = 0;
    const preview = await previewModule(t, {
        innerWidth: 1200, innerHeight: 800, document: { documentElement: {} },
        IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
        MutationObserver: class {
            constructor(callback) { mutate = callback; }
            observe() {} disconnect() {}
        }
    });
    const stops = Array.from({ length: 1000 }, () => preview.observeMediaVisibility({
        isConnected: true, getBoundingClientRect: () => { measurements++; return { width: 80, height: 60, top: 900, bottom: 960 }; }
    }, () => assert.fail('屏外图片不加载')));
    await new Promise(resolve => setTimeout(resolve, 5));
    measurements = 0;
    mutate([{ type: 'attributes', target: { contains: () => false } }]);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(measurements, 0);
    stops.forEach(stop => stop());
});

test('折叠内容即使有有效布局矩形也不加载，summary 内的预览仍可显示', async t => {
    const preview = await previewModule(t, { innerWidth: 1200, innerHeight: 800, getComputedStyle: () => ({}) });
    const target = { isConnected: true, closest: () => null,
        getBoundingClientRect: () => ({ width: 80, height: 60, top: 100, bottom: 160, left: 100, right: 180 }) };
    let inSummary = false;
    const details = { tagName: 'DETAILS', open: false, querySelector: () => ({ contains: () => inSummary }) };
    target.parentElement = details;
    assert.equal(preview.isMediaPreviewVisible(target), false);
    details.open = true;
    assert.equal(preview.isMediaPreviewVisible(target), true);
    details.open = false;
    inSummary = true;
    assert.equal(preview.isMediaPreviewVisible(target), true);
    details.parentElement = { tagName: 'DETAILS', open: false, querySelector: () => ({ contains: () => false }) };
    assert.equal(preview.isMediaPreviewVisible(target), false, '内层 summary 仍受外层折叠控制');
    target.parentElement = { tagName: 'DIALOG', open: false };
    assert.equal(preview.isMediaPreviewVisible(target), false);
    target.parentElement.open = true;
    assert.equal(preview.isMediaPreviewVisible(target), true);
});

test('折叠时暂停缩略图，展开后恢复，滚动检测不会读取已收起的文件', async t => {
    const events = new EventTarget();
    const preview = await previewModule(t, {
        IntersectionObserver: undefined, innerWidth: 1200, innerHeight: 800, getComputedStyle: () => ({}),
        addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events)
    });
    const details = { tagName: 'DETAILS', open: false, querySelector: () => ({ contains: () => false }) };
    const target = { isConnected: true, parentElement: details,
        getBoundingClientRect: () => ({ width: 80, height: 60, top: 100, bottom: 160, left: 100, right: 180 }) };
    let loads = 0;
    preview.observeMediaVisibility(target, () => loads++);
    await new Promise(resolve => setTimeout(resolve, 5));
    events.dispatchEvent(new Event('scroll'));
    assert.equal(loads, 0);
    details.open = true;
    events.dispatchEvent(new Event('toggle'));
    assert.equal(loads, 1);
    preview.observeMediaVisibility(target, () => loads++);
    details.open = false;
    await new Promise(resolve => setTimeout(resolve, 5));
    events.dispatchEvent(new Event('scroll'));
    assert.equal(loads, 1);
    details.open = true;
    events.dispatchEvent(new Event('toggle'));
    assert.equal(loads, 2);
});

test('不支持 IntersectionObserver 时仍等待滚动显示，不回退为全量加载', async t => {
    const events = new EventTarget();
    const preview = await previewModule(t, {
        IntersectionObserver: undefined, innerWidth: 1200, innerHeight: 800,
        addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events)
    });
    const target = { isConnected: true, getBoundingClientRect: () => ({ width: 80, height: 60, top: 900, bottom: 960 }) };
    let loads = 0;
    preview.observeMediaVisibility(target, () => loads++);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(loads, 0);
    target.getBoundingClientRect = () => ({ width: 80, height: 60, top: 100, bottom: 160 });
    events.dispatchEvent(new Event('scroll'));
    events.dispatchEvent(new Event('scroll'));
    assert.equal(loads, 1);
});

test('异步创建的列表项在挂载前不会被误清理，挂载后正常加载', async t => {
    const preview = await previewModule(t, { IntersectionObserver: undefined, innerWidth: 1200, innerHeight: 800 });
    const target = { isConnected: false, getBoundingClientRect: () => ({ width: 80, height: 60, top: 100, bottom: 160 }) };
    let loads = 0;
    preview.observeMediaVisibility(target, () => loads++);
    await Promise.resolve();
    target.isConnected = true;
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(loads, 1);
});

test('重新观察仍在视口内的媒体，即使没有新的相交回调也会启动', async t => {
    const preview = await previewModule(t, {
        innerWidth: 1200, innerHeight: 800,
        IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} }
    });
    const target = { isConnected: true, getBoundingClientRect: () => ({ width: 80, height: 60, top: 100, bottom: 160 }) };
    let loads = 0;
    preview.observeMediaVisibility(target, () => loads++);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(loads, 1);
    preview.observeMediaVisibility(target, () => loads++);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(loads, 2);
});

test('缓存淘汰保留并发解码使用的 URL，最后一个图片加载或卸载后才释放', async t => {
    const revoked = [];
    const nativeURL = globalThis.URL;
    const preview = await previewModule(t, {
        URL: { createObjectURL: blob => nativeURL.createObjectURL(blob), revokeObjectURL: url => { revoked.push(url); nativeURL.revokeObjectURL(url); } },
        fetch: async url => url === 'index.html' ? hostResponse() : imageResponse()
    });
    const first = Object.assign(new EventTarget(), { isConnected: true });
    const second = Object.assign(new EventTarget(), { isConnected: true });
    await preview.loadMediaPreview(first, 'data/photos/shared.jpg', 'image');
    await preview.loadMediaPreview(second, 'data/photos/shared.jpg', 'image');
    assert.equal(first.src, second.src);
    for (let index = 0; index < 256; index++) await preview.getMediaPreviewBlob(`data/photos/${index}.jpg`, 'image');
    assert.equal(revoked.includes(first.src), false, '淘汰不能提前撤销正在解码的地址');
    preview.releaseMediaPreview(first);
    assert.equal(revoked.includes(first.src), false, '另一个图片仍持有地址');
    second.dispatchEvent(new Event('load'));
    assert.equal(revoked.filter(url => url === first.src).length, 1);
    preview.releaseMediaPreview(second);
    assert.equal(revoked.filter(url => url === first.src).length, 1, '重复清理不会重复释放');
});

test('虚拟行卸载后旧请求不会回填，再挂载可以共享尚未完成的请求', async t => {
    let finish;
    const preview = await previewModule(t, { fetch: async url => url === 'index.html' ? hostResponse() : new Promise(resolve => { finish = resolve; }) });
    const old = Object.assign(new EventTarget(), { isConnected: true });
    const next = Object.assign(new EventTarget(), { isConnected: true });
    const request = preview.loadMediaPreview(old, 'data/photos/recycled.jpg', 'image');
    const cancelled = assert.rejects(request, { name: 'AbortError' });
    await tick();
    preview.releaseMediaPreview(old);
    const replacement = preview.loadMediaPreview(next, 'data/photos/recycled.jpg', 'image');
    finish(imageResponse());
    await Promise.all([cancelled, replacement]);
    assert.equal(old.src, undefined);
    assert.match(next.src, /^blob:/);
    next.dispatchEvent(new Event('load'));
});

test('切页取消预览时不打断浏览器已接手的 Blob 解码，迟到结果不覆盖新图片', async t => {
    const preview = await previewModule(t, { fetch: async () => imageResponse() });
    let enter, finish;
    const decoding = new Promise(resolve => { enter = resolve; });
    const image = Object.assign(new EventTarget(), {
        isConnected: true,
        removeAttribute(name) { delete this[name]; },
        decode() {
            enter();
            return new Promise(resolve => { finish = resolve; });
        }
    });
    const pending = preview.loadMediaPreview(image, 'data/photos/first.jpg', 'image');
    const cancelled = assert.rejects(pending, { name: 'AbortError' });
    await decoding;
    const first = image.src;
    assert.match(first, /^blob:/);
    preview.releaseMediaPreview(image);
    await cancelled;
    assert.equal(image.src, first, '原生解码结束前移除 src 会让 Chromium 保留整张旧书页');
    image.decode = async () => {};
    await preview.loadMediaPreview(image, 'data/photos/next.jpg', 'image');
    const current = image.src;
    assert.notEqual(current, first);
    finish();
    await tick();
    assert.equal(image.src, current);
    image.dispatchEvent(new Event('load'));
    preview.releaseMediaPreview(image);
});

test('卸载卡住的解码会立即释放显示名额，旧排队图片不再等待动画帧', async t => {
    const preview = await previewModule(t, { fetch: async () => imageResponse() });
    let started = 0, frames = 0;
    let startBatch;
    const batch = new Promise(resolve => { startBatch = resolve; });
    const images = Array.from({ length: 8 }, (_, index) => Object.assign(new EventTarget(), {
        isConnected: true,
        decode: () => { if (++started === 2) startBatch(); return index < 2 ? new Promise(() => {}) : Promise.resolve(); }
    }));
    const requests = images.map((image, index) => preview.loadMediaPreview(image, `data/photos/cancel-${index}.jpg`, 'image', () => true, async () => { frames++; }));
    const results = requests.map(request => request.catch(error => error.name));
    await batch;
    assert.equal(started, 2);
    images.slice(0, 7).forEach(image => preview.releaseMediaPreview(image));
    assert.deepEqual(await Promise.all(results), [...Array(7).fill('AbortError'), undefined]);
    assert.equal(frames, 3, '废弃任务直接跳过，只有当前图片再等待一次动画帧');
    assert.match(images[7].src, /^blob:/);
    images[7].dispatchEvent(new Event('load'));
});

test('生成排队时间不占解码时限，等待时卸载仍会立即退出', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const finish = [];
    let start;
    const busy = new Promise(resolve => { start = resolve; });
    const preview = await previewModule(t, { fetch: async url => {
        if (url.endsWith('?cached=1')) return new Response(null, { status: 204 });
        if (finish.length === 2) return imageResponse();
        return new Promise(resolve => {
            finish.push(() => resolve(imageResponse()));
            if (finish.length === 2) start();
        });
    } });
    const images = Array.from({ length: 4 }, () => Object.assign(new EventTarget(), { isConnected: true }));
    const tasks = images.map((image, index) => preview.loadMediaPreview(image, `data/photos/queued-${index}.jpg`, 'image'));
    await busy;
    preview.releaseMediaPreview(images[3]);
    await assert.rejects(tasks[3], { name: 'AbortError' });
    t.mock.timers.tick(20000);
    assert.equal(images[2].src, undefined);
    finish.forEach(done => done());
    await Promise.all(tasks.slice(0, 3));
    assert.match(images[2].src, /^blob:/);
    assert.equal(images[3].src, undefined);
    images.forEach(image => preview.releaseMediaPreview(image));
});

test('解码长时间无结果时显示失败并放行后续图片，避免一直加载中', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const preview = await previewModule(t, { fetch: async () => imageResponse() });
    let errors = 0;
    let start;
    const decoding = new Promise(resolve => { start = resolve; });
    const stuck = Object.assign(new EventTarget(), { isConnected: true, decode: () => new Promise(() => start()) });
    stuck.addEventListener('error', () => errors++);
    const rejected = assert.rejects(preview.loadMediaPreview(stuck, 'data/photos/timeout.jpg', 'image', () => true, async () => {}), { name: 'TimeoutError' });
    await decoding;
    t.mock.timers.tick(19999);
    assert.equal(errors, 0);
    t.mock.timers.tick(1);
    await rejected;
    assert.equal(errors, 1);
    const next = Object.assign(new EventTarget(), { isConnected: true, decode: async () => {} });
    await preview.loadMediaPreview(next, 'data/photos/after-timeout.jpg', 'image', () => true, async () => {});
    assert.match(next.src, /^blob:/);
    next.dispatchEvent(new Event('load'));
});

test('大量慢预读不会占满可见图片的缓存读取名额', async t => {
    const finish = [];
    const preview = await previewModule(t, { fetch: async url => {
        if (url.includes('visible-now')) return imageResponse();
        return new Promise(resolve => finish.push(() => resolve(imageResponse())));
    } });
    const warming = Array.from({ length: 20 }, (_, index) => preview.prefetchMediaPreview(`data/photos/warm-${index}.jpg`, 'image', () => true));
    await tick();
    assert.equal(finish.length, 2);
    const visible = await preview.getMediaPreviewBlob('data/photos/visible-now.jpg', 'image');
    assert.equal(visible.size, 9);
    globalThis.fetch = async () => imageResponse();
    finish.forEach(done => done());
    await Promise.all(warming);
});

test('共享回收预览仅在最后一位使用者离开时停止解码，重开不复用已取消任务', async t => {
    const readers = [];
    const preview = await previewModule(t, {
        caches: undefined,
        document: {
            baseURI: 'https://example.test/',
            createElement(tag) {
                if (tag === 'canvas') return {
                    getContext() { return { drawImage() {}, fillRect() {} }; },
                    toBlob(ready) { ready(new Blob(['预览'])); }
                };
                const image = { naturalWidth: 640, naturalHeight: 480, removeAttribute() { this.released = true; } };
                readers.push(image);
                return image;
            }
        }
    });
    const src = 'api/travel-data?mode=recycle-file&id=sample&path=data%2Fphotos%2Fexample.jpg';
    const first = new AbortController();
    const second = new AbortController();
    const visible = () => true;
    const request = signal => preview.getMediaPreviewBlob(src, 'image', visible, signal);
    const a = request(first.signal).catch(error => error.name);
    const b = request(second.signal).catch(error => error.name);
    await tick();
    assert.equal(readers.length, 1);
    first.abort();
    await tick();
    assert.ok(!readers[0].released);
    second.abort();
    await tick();
    const stopped = readers[0].released;
    if (!stopped) readers[0].onload();
    assert.equal(stopped, true);
    assert.deepEqual(await Promise.all([a, b]), ['AbortError', 'AbortError']);
    await assert.rejects(request(first.signal), { name: 'AbortError' });
    const retry = request();
    await tick();
    assert.equal(readers.length, 2);
    readers[1].onload();
    const blob = await retry;
    assert.equal(await blob.text(), '预览');
    assert.equal(await request(), blob);
    assert.equal(readers.length, 2);
});

test('关闭卡在浏览器缓存读取的回收预览后，两条生成队列立刻可用', async t => {
    const blocked = [];
    let stalled = true;
    const preview = await previewModule(t, {
        caches: { open() {
            if (stalled) return new Promise(resolve => blocked.push(resolve));
            return Promise.resolve({ match: async () => ({ blob: async () => new Blob(['thumbnail']) }) });
        } },
        document: { baseURI: 'https://example.test/' }
    });
    const controller = new AbortController();
    const request = id => preview.getMediaPreviewBlob(`api/travel-data?mode=recycle-file&id=${id}&path=image.jpg`, 'image', undefined, controller.signal);
    const cancelled = Promise.all([request(1), request(2)].map(task => task.catch(error => error.name)));
    await tick();
    assert.equal(blocked.length, 2);
    controller.abort();
    stalled = false;
    const next = preview.getMediaPreviewBlob('api/travel-data?mode=recycle-file&id=3&path=image.jpg', 'image');
    const ready = await Promise.race([next, tick().then(() => null)]);
    for (const resolve of blocked) resolve({ match: async () => imageResponse() });
    assert.deepEqual(await cancelled, ['AbortError', 'AbortError']);
    assert.equal(ready?.size, 9);
});
