// 批量生成脚本也会单独加载此模块，静态站点从页面入口注入本页的文件查询函数。
let localBlob;
export function useLocalPreviews(resolveBlob) {
    localBlob = resolveBlob;
}

// 保留原扩展名，避免同名图片或视频的预览互相覆盖；输入为已编码的项目相对 URL。
export function getMediaPreviewUrl(src) {
    if (typeof src !== 'string') return '';
    if (localBlob) return src;
    const path = src.split('?')[0];
    if (!/^data\/(photos|videos)\/.+/.test(path) && path !== 'data/profile/profile-picture.png') return '';
    try {
        if (/[\\#]/.test(path) || !path.split('/').every(part => part && !/[\\/\u0000-\u001f]/.test(decodeURIComponent(part)) && !['.', '..'].includes(decodeURIComponent(part)))) return '';
    } catch { return ''; }
    return path.replace(/^data\//, '.cache/media-previews/') + '.jpg' + src.slice(path.length);
}

const pending = new Map();
const pendingReads = new Map();
const imageRequests = new WeakMap();
const previews = new Map();
const previewUrls = new WeakMap();
const MAXIMUM_PREVIEW_BYTES = 32 * 1024 * 1024;
const MAXIMUM_PREVIEW_COUNT = 256;
let previewBytes = 0;
let cacheGeneration = 0;
const CACHE_NAME = 'travel-media-previews-canvas-v1';
let retryGeneratorAt = 0;

// 只有同一份缩略图已经成功解码，滚回和重筛时才可以省去新图的等待。
export function isMediaPreviewDecoded(source, kind) {
    const blob = previews.get(`${kind}:${source}`);
    return previewUrls.get(blob)?.decoded === true;
}

function releasePreviewUrl(blob) {
    const entry = previewUrls.get(blob);
    if (!entry) return;
    entry.cached = false;
    if (!entry.users) {
        URL.revokeObjectURL(entry.url);
        previewUrls.delete(blob);
    }
}

function releasePreviewUser(blob, entry) {
    entry.users--;
    if (!entry.cached && !entry.users) releasePreviewUrl(blob);
}

function discardPreview(key, blob) {
    // 并发读取或保存后，同一路径可能已指向新版本。只释放确实失败或被淘汰的那一份。
    if (previews.get(key) !== blob) return;
    previews.delete(key);
    previewBytes -= blob.size;
    releasePreviewUrl(blob);
}

// 保留压缩结果和 Blob URL，页面重绘与列表筛选无需再次请求或生成缩略图。
function rememberPreview(key, blob) {
    const previous = previews.get(key);
    if (previous === blob) return blob;
    if (previous) discardPreview(key, previous);
    previews.set(key, blob);
    previewBytes += blob.size;
    while (previewBytes > MAXIMUM_PREVIEW_BYTES || previews.size > MAXIMUM_PREVIEW_COUNT) {
        const [oldest, value] = previews.entries().next().value;
        discardPreview(oldest, value);
    }
    return blob;
}

export function clearMediaPreviewCache() {
    cacheGeneration++;
    retryGeneratorAt = 0;
    for (const request of pending.values()) request.controller?.abort();
    pending.clear();
    pendingReads.clear();
    for (const blob of previews.values()) {
        releasePreviewUrl(blob);
    }
    previews.clear();
    previewBytes = 0;
}

export function isMediaPreviewVisible(target) {
    if (!target.isConnected || target.closest?.('[hidden]')) return false;
    const rect = target.getBoundingClientRect();
    const height = globalThis.innerHeight || globalThis.window?.innerHeight;
    const width = globalThis.innerWidth || globalThis.window?.innerWidth;
    if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= height
        || rect.right <= 0 || rect.left >= width) return false;
    // 独立滚动纸页、折叠区和对话框的裁切也属于不可见区域。
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
        // 折叠内容仍可能返回有效矩形，只有 summary 内的预览保持可见。
        if (parent.tagName === 'DETAILS' && !parent.open && !parent.querySelector(':scope > summary')?.contains(target)) return false;
        if (parent.tagName === 'DIALOG' && !parent.open) return false;
        const style = getComputedStyle(parent);
        if (style.visibility === 'hidden' || style.display === 'none') return false;
        if (/(auto|scroll|hidden|clip)/.test(style.overflowY + style.overflowX)) {
            const bounds = parent.getBoundingClientRect();
            if (/(auto|scroll|hidden|clip)/.test(style.overflowY) && (rect.bottom <= bounds.top || rect.top >= bounds.bottom)) return false;
            if (/(auto|scroll|hidden|clip)/.test(style.overflowX) && (rect.right <= bounds.left || rect.left >= bounds.right)) return false;
        }
    }
    return true;
}

const visibleTasks = new Map();
let visibilityObserver;
let removalObserver;
let fallbackListening = false;
let visibilityCheckTimer;
const visibilityChecks = new Set();

function scheduleVisibilityCheck(target) {
    if (target) visibilityChecks.add(target);
    else for (const target of visibleTasks.keys()) visibilityChecks.add(target);
    if (visibilityCheckTimer !== undefined) return;
    // 列表项可在 async 工厂返回后才挂载，等本轮 DOM 更新结束再清理离开页面的目标。
    visibilityCheckTimer = setTimeout(() => {
        visibilityCheckTimer = undefined;
        const targets = new Set(visibilityChecks);
        visibilityChecks.clear();
        checkVisibleTasks(targets);
    }, 0);
}

function releaseVisibilityObservers() {
    if (visibleTasks.size) return;
    visibilityObserver?.disconnect();
    visibilityObserver = undefined;
    removalObserver?.disconnect();
    removalObserver = undefined;
    clearTimeout(visibilityCheckTimer);
    visibilityCheckTimer = undefined;
    visibilityChecks.clear();
    if (fallbackListening) {
        removeEventListener('scroll', checkVisibleTasks, true);
        removeEventListener('resize', checkVisibleTasks);
        removeEventListener('toggle', checkVisibleTasks, true);
        fallbackListening = false;
    }
}

function checkVisibleTasks(targets) {
    for (const target of targets instanceof Set ? targets : visibleTasks.keys()) {
        const start = visibleTasks.get(target);
        if (!start) continue;
        if (!target.isConnected) {
            visibilityObserver?.unobserve(target);
            visibleTasks.delete(target);
        } else if (isMediaPreviewVisible(target)) start();
    }
    releaseVisibilityObservers();
}

// 所有缩略图共用观察器；DOM 被替换时及时解除观察，旧列表不继续读取。
export function observeMediaVisibility(target, task) {
    if (!visibilityObserver && typeof IntersectionObserver === 'function') {
        // 倾斜的相纸可能在实际矩形仍贴边时就被报告为相交。再进入一小段时复查，已加载项已解除观察。
        visibilityObserver = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (entry.isIntersecting && isMediaPreviewVisible(entry.target)) visibleTasks.get(entry.target)?.();
            }
        }, { rootMargin: '0px', threshold: [0, 0.0001, 0.02] });
    }
    const stop = () => {
        if (visibleTasks.get(target) !== start) return;
        visibleTasks.delete(target);
        visibilityChecks.delete(target);
        visibilityObserver?.unobserve(target);
        releaseVisibilityObservers();
    };
    const start = () => { stop(); void task(); };
    visibleTasks.set(target, start);
    visibilityObserver?.observe(target);
    if (!removalObserver && typeof MutationObserver === 'function') {
        removalObserver = new MutationObserver((records = []) => {
            if (!visibilityObserver) { scheduleVisibilityCheck(); return; }
            // 原生相交观察器负责布局变化，只复查已移除项和显隐发生变化的子树。
            // 一张缩略图就绪或菜单更新不再重新测量其他数千个附件。
            for (const target of visibleTasks.keys()) {
                if (!target.isConnected || records.some(record => record.type === 'attributes' && record.target.contains(target))) {
                    scheduleVisibilityCheck(target);
                }
            }
        });
        removalObserver.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'style'] });
    }
    if (!visibilityObserver && !fallbackListening && globalThis.addEventListener) {
        fallbackListening = true;
        addEventListener('scroll', checkVisibleTasks, true);
        addEventListener('resize', checkVisibleTasks);
        addEventListener('toggle', checkVisibleTasks, true);
    }
    // 取消后重新观察时目标可能一直处于相交状态，主动检查保证它能恢复加载。
    scheduleVisibilityCheck(target);
    return stop;
}

function createPreviewQueue(limit) {
    const queue = [];
    let active = 0;
    return task => new Promise((resolve, reject) => {
        queue.push(async () => {
            active++;
            try { resolve(await task()); } catch (error) { reject(error); }
            finally { active--; queue.shift()?.(); }
        });
        if (active < limit) queue.shift()?.();
    });
}

// 小型缓存读取不被原图解码和后台生成占满，耗时生成仍限制为两个。
const readPreview = createPreviewQueue(6);
const prefetchPreview = createPreviewQueue(2);
const generatePreview = createPreviewQueue(2);
// 虚拟窗口的图片显示单独排队，避免一批缓存同时解码并上传纹理。
const displayPreview = createPreviewQueue(2);

function waitForPreview(task, signal, { releaseLate, timeout = 20000 } = {}) {
    return new Promise((resolve, reject) => {
        let finished = false;
        function finish(done, value) {
            if (finished) {
                if (done === resolve) releaseLate?.(value);
                return;
            }
            finished = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
            done(value);
        }
        const cancel = () => finish(reject, signal.reason);
        const timer = timeout ? setTimeout(() => finish(reject, new DOMException('缩略图处理超时。', 'TimeoutError')), timeout) : undefined;
        signal?.addEventListener('abort', cancel, { once: true });
        Promise.resolve(task).then(value => finish(resolve, value), error => finish(reject, error));
        if (signal?.aborted) cancel();
    });
}

function readCachedPreview(source, kind, isNeeded) {
    const key = `${kind}:${source}`;
    if (previews.has(key)) return Promise.resolve({ blob: previews.get(key) });
    let request = pendingReads.get(key);
    if (!request) {
        const generation = cacheGeneration;
        request = { consumers: new Set([isNeeded]) };
        pendingReads.set(key, request);
        request.promise = readPreview(async () => {
            requirePreview(() => generation === cacheGeneration && [...request.consumers].some(needed => needed()));
            const url = getMediaPreviewUrl(source);
            const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}cached=1`, { cache: 'no-cache', signal: AbortSignal.timeout(20000) });
            if (response.status === 200 && response.headers.get('content-type')?.startsWith('image/jpeg')) {
                const blob = await response.blob();
                return { blob: pendingReads.get(key) === request ? rememberPreview(key, blob) : blob };
            }
            await response.body?.cancel();
            if (response.status !== 204) throw new Error('无法读取预览缓存。');
            return { etag: response.headers.get('etag') };
        }).finally(() => { if (pendingReads.get(key) === request) pendingReads.delete(key); });
    } else request.consumers.add(isNeeded);
    return request.promise;
}

// 仅预读虚拟窗口内已有的缩略图，不为屏外附件读取原文件或启动生成。
export async function prefetchMediaPreview(source, kind, isNeeded) {
    if (localBlob || !getMediaPreviewUrl(source)) return;
    // 屏外预读最多占用两个读取名额，当前视口不必排在整批预读之后。
    const generation = cacheGeneration;
    try {
        await prefetchPreview(() => generation === cacheGeneration && !pending.has(`${kind}:${source}`)
            && readCachedPreview(source, kind, isNeeded));
    }
    catch { /* 可见时沿用正常加载与重试，不将预读失败显示为附件错误。 */ }
}

// 查看器已在读取原视频。只复用已有或正在生成的封面，不能再开一个播放器解码同一原件。
export async function getCachedVideoPoster(source, signal) {
    signal.throwIfAborted();
    const key = `video:${source}`;
    let blob = previews.get(key);
    if (!blob && pending.has(key)) {
        blob = await waitForPreview(pending.get(key).promise, signal);
    } else if (!blob && !localBlob && getMediaPreviewUrl(source)) {
        const cached = await waitForPreview(readCachedPreview(source, 'video', () => !signal.aborted), signal);
        blob = cached.blob;
    }
    if (!blob) return '';
    signal.throwIfAborted();
    // 已看过的封面沿用列表解码过的地址。查看器独立持有引用，虚拟行卸载或缓存淘汰不影响播放。
    const entry = previewUrls.get(blob);
    if (entry?.decoded) {
        entry.users++;
        signal.addEventListener('abort', () => releasePreviewUser(blob, entry), { once: true });
        return entry.url;
    }
    // 相册行可能已卸载，封面地址由当前查看器持有到切换或关闭。
    const url = URL.createObjectURL(blob);
    const release = () => URL.revokeObjectURL(url);
    signal.addEventListener('abort', release, { once: true });
    try {
        const poster = new Image();
        poster.src = url;
        await waitForPreview(poster.decode(), signal);
        return url;
    } catch (error) {
        if (!signal.aborted) {
            signal.removeEventListener('abort', release);
            release();
            if (error.name === 'EncodingError') discardPreview(key, blob);
        }
        throw error;
    }
}

// 列表缓存缺失、本地待上传文件和批量生成共用压缩逻辑。
export async function createMediaPreview(source, kind, { width: limitWidth = 640, height: limitHeight = 640,
    fit = 'contain', quality = 0.78, signal, preferSoftware = false } = {}) {
    signal?.throwIfAborted();
    const video = kind === 'video';
    const media = document.createElement(video ? 'video' : 'img');
    let localUrl;
    let bitmap;
    let canvas;
    if (video) { media.muted = true; media.playsInline = true; media.preload = 'auto'; }
    try {
        // 本地大图优先在解码时缩小，避免多附件编辑时长期保留完整像素缓冲。
        if (!video && source instanceof Blob && typeof createImageBitmap === 'function') {
            try {
                const decoding = fit === 'cover'
                    ? createImageBitmap(source, { resizeWidth: limitWidth, resizeQuality: 'medium' })
                    : createImageBitmap(source);
                // 位图解码不能从外部强制终止。取消后不再等待，迟到的结果就地释放。
                bitmap = await waitForPreview(decoding, signal, { releaseLate: late => late.close() });
            } catch (error) {
                signal?.throwIfAborted();
                if (error?.name === 'TimeoutError') throw error;
                // 部分浏览器或编码不支持时继续使用图片元素解码。
            }
        }
        if (!bitmap) {
            if (source instanceof Blob) localUrl = URL.createObjectURL(source);
            await waitForPreview(new Promise((resolve, reject) => {
                media.onload = media.onloadeddata = () => resolve();
                media.onerror = () => reject(new Error('浏览器无法解码此媒体。'));
                media.src = localUrl || source;
            }), signal);
        }
        signal?.throwIfAborted();
        const width = bitmap ? bitmap.width : video ? media.videoWidth : media.naturalWidth;
        const height = bitmap ? bitmap.height : video ? media.videoHeight : media.naturalHeight;
        if (!width || !height) throw new Error('媒体尺寸无效。');
        const scale = Math.min(1, limitWidth / width, limitHeight / height);
        canvas = document.createElement('canvas');
        canvas.width = fit === 'cover' ? limitWidth : Math.max(1, Math.round(width * scale));
        canvas.height = fit === 'cover' ? limitHeight : Math.max(1, Math.round(height * scale));
        // 相册端编码会与纸面栅格化同时发生。使用软件画布，避免 toBlob 等显卡绘完整张书页才读回像素。
        const context = canvas.getContext('2d', { alpha: false,
            willReadFrequently: !video && (preferSoftware || width * height > 16 * 1024 * 1024) });
        if (!context) throw new Error('无法创建媒体预览。');
        context.fillStyle = '#f3e4bd';
        context.fillRect(0, 0, canvas.width, canvas.height);
        const ratio = canvas.width / canvas.height;
        const cropWidth = fit === 'cover' && width / height > ratio ? height * ratio : width;
        const cropHeight = fit === 'cover' && width / height < ratio ? width / ratio : height;
        context.drawImage(bitmap || media, (width - cropWidth) / 2, (height - cropHeight) / 2, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
        const blob = await waitForPreview(new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality)), signal);
        signal?.throwIfAborted();
        if (!blob) throw new Error('无法压缩媒体。');
        return blob;
    } finally {
        if (canvas) canvas.width = canvas.height = 0;
        media.onload = media.onloadeddata = media.onerror = null;
        if (video) media.pause();
        media.removeAttribute('src');
        if (video) media.load();
        if (localUrl) URL.revokeObjectURL(localUrl);
        bitmap?.close();
    }
}

async function putPreview(url, blob, etag) {
    const saved = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'If-Match': etag }, body: blob, signal: AbortSignal.timeout(20000) });
    if (saved.status === 409) throw Object.assign(new Error('原文件已更新，请刷新重试。'), { status: 409 });
    if (!saved.ok) throw new Error('无法保存缩略图。');
}

function requirePreview(isNeeded) {
    if (!isNeeded()) throw new DOMException('预览已离开可见区域', 'AbortError');
}

async function browserPreview(source, kind, isNeeded, signal) {
    let cache;
    // Cache API 不接受取消信号。窗口关闭后立即腾出生成名额，迟到的读取不再触发原件解码。
    try { if (globalThis.caches) cache = await waitForPreview(caches.open(CACHE_NAME), signal); }
    catch { signal?.throwIfAborted(); /* 缓存禁用时仍显示本次生成的缩略图。 */ }
    const cacheKey = new URL(`.cache/media-previews/recycle/${encodeURIComponent(source)}.jpg`, document.baseURI);
    requirePreview(isNeeded);
    // 回收站 URL 含不可变的项目 ID 与归档路径，无需读取原文件验证版本。
    try {
        const cached = cache && await waitForPreview(cache.match(cacheKey.href), signal);
        if (cached) return await waitForPreview(cached.blob(), signal);
    } catch { signal?.throwIfAborted(); /* 缓存被清理或读取失败时，从原件恢复预览。 */ }
    // 回收站尚未缓存时，才读取原文件生成缩略图。
    requirePreview(isNeeded);
    const blob = await createMediaPreview(source, kind, { signal, preferSoftware: true });
    try {
        if (cache) await waitForPreview(cache.put(cacheKey.href, new Response(blob, { headers: { 'Content-Type': 'image/jpeg' } })), signal);
    } catch { signal?.throwIfAborted(); /* 浏览器配额不足时不阻断阅读。 */ }
    return blob;
}

async function requestGeneratedPreview(url, { kind, etag, repair, signal }) {
    // 只在已确认原图版本时允许提前接手。视频保持原时限，避免慢转码引发大文件下载。
    const canFallback = !repair && kind === 'image' && etag;
    if (canFallback && Date.now() < retryGeneratorAt) return { etag };
    const timeout = AbortSignal.timeout(canFallback ? 3500 : 20000);
    try {
        // JPEG 解码失败时只复核原件版本，不再取回同一份损坏的缓存。
        const response = await fetch(url, { method: repair ? 'HEAD' : 'GET', cache: 'no-cache',
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        if (!repair && response.status === 200 && response.headers.get('content-type')?.startsWith('image/jpeg')) {
            return { blob: await response.blob() };
        }
        await response.body?.cancel();
        if (response.status !== 204 && !(repair && response.status === 200)) throw new Error('无法读取预览缓存。');
        const version = response.headers.get('etag');
        if (repair && !version) throw new Error('无法确认原文件版本。');
        return { etag: version };
    } catch (error) {
        signal?.throwIfAborted();
        if (!canFallback || error.name !== 'TimeoutError') throw error;
        // 后台浏览器卡住时，后续可见图片无需逐批重复等待。
        retryGeneratorAt = Date.now() + 30000;
        return { etag };
    }
}

async function getPreview(source, kind, isNeeded, signal, repair) {
    // 静态示例仅使用当前页面的预览池，不读取或回传磁盘缓存。
    if (localBlob) return generatePreview(() => {
        requirePreview(isNeeded);
        return createMediaPreview(localBlob(source) || source, kind, { signal, preferSoftware: true });
    });
    const url = getMediaPreviewUrl(source);
    if (!url) {
        const target = new URL(source, document.baseURI);
        if (target.origin !== new URL(document.baseURI).origin || !target.pathname.endsWith('/api/travel-data')
            || target.searchParams.get('mode') !== 'recycle-file' || !target.searchParams.get('id') || !target.searchParams.get('path')) throw new Error('无效的媒体路径。');
        return generatePreview(() => browserPreview(source, kind, isNeeded, signal));
    }
    requirePreview(isNeeded);
    const cached = repair ? null : await readCachedPreview(source, kind, isNeeded);
    if (cached?.blob) return cached.blob;
    return generatePreview(async () => {
        requirePreview(isNeeded);
        const result = await requestGeneratedPreview(url, { kind, etag: cached?.etag, repair, signal });
        if (result.blob) return result.blob;
        requirePreview(isNeeded);
        const blob = await createMediaPreview(source, kind, { signal, preferSoftware: true });
        try { await putPreview(url, blob, result.etag); }
        catch (error) {
            if (error.status === 409) throw error;
            // 缓存只读或空间不足时仍显示本次生成结果。
        }
        return blob;
    });
}

export async function getMediaPreviewBlob(source, kind, isNeeded = () => true, signal, repair = false) {
    signal?.throwIfAborted();
    const key = `${kind}:${source}`;
    if (previews.has(key)) {
        const blob = previews.get(key);
        previews.delete(key);
        previews.set(key, blob);
        return blob;
    }
    let request = pending.get(key);
    if (!request) {
        const generation = cacheGeneration;
        request = { consumers: new Set(), controller: signal && new AbortController() };
        pending.set(key, request);
        request.promise = (async () => {
            // 同一轮挂载的重复附件先登记使用者，再决定是否仍需读取。
            await Promise.resolve();
            const needed = () => generation === cacheGeneration && [...request.consumers].some(check => check());
            requirePreview(needed);
            const blob = await getPreview(source, kind, needed, request.controller?.signal, repair);
            if (pending.get(key) === request) return rememberPreview(key, blob);
            return previews.get(key) ?? blob;
        })().finally(() => { if (pending.get(key) === request) pending.delete(key); });
    }
    // 虚拟行离屏后仍可共享正在读取的缓存。对话框销毁则明确退出，每个窗口独立计数。
    const consumer = signal ? () => !signal.aborted && isNeeded() : isNeeded;
    request.consumers.add(consumer);
    if (!signal) return request.promise;
    const release = () => {
        if (!request.consumers.delete(consumer) || request.consumers.size || pending.get(key) !== request) return;
        pending.delete(key);
        request.controller?.abort();
    };
    signal.addEventListener('abort', release, { once: true });
    // 各次网络读写、解码和编码各有时限。排队只监听取消，不占用处理时间。
    try { return await waitForPreview(request.promise, signal, { timeout: 0 }); }
    finally {
        signal.removeEventListener('abort', release);
        release();
    }
}

// 已在本机压缩的待上传文件可直接补齐服务器缓存，不重新读取远端原文件。
export async function saveMediaPreview(source, blob) {
    if (localBlob) throw new Error('当前页面只在内存中生成预览。');
    const url = getMediaPreviewUrl(source);
    if (!url) throw new Error('无效的媒体路径。');
    const generation = cacheGeneration;
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (![200, 204].includes(response.status)) throw new Error('无法保存缩略图。');
    requirePreview(() => generation === cacheGeneration);
    await putPreview(url, blob, response.headers.get('etag'));
    if (generation !== cacheGeneration) return;
    const key = `${source.startsWith('data/videos/') ? 'video' : 'image'}:${source}`;
    // 保存先于旧 GET 返回时，仅使这一路径的旧读任务失效，避免覆盖刚上传的预览。
    pendingReads.delete(key);
    pending.delete(key);
    rememberPreview(key, blob);
}

export function loadMediaPreview(image, source, kind, isNeeded = () => image.isConnected, beforeDisplay, repair = false) {
    const previous = imageRequests.get(image);
    if (previous?.source === source && previous.kind === kind && previous.generation === cacheGeneration) return previous.promise;
    previous?.controller.abort();
    previous?.release?.();
    const request = { source, kind, generation: cacheGeneration, controller: new AbortController() };
    const { signal } = request.controller;
    imageRequests.set(image, request);
    const needed = () => !signal.aborted && image.isConnected && imageRequests.get(image) === request
        && request.generation === cacheGeneration && isNeeded();
    request.promise = (async () => {
        try {
            const blob = await getMediaPreviewBlob(source, kind, needed, signal, repair);
            const display = async () => {
                // 旧窗口在进入队列时就跳过，不再为每张废弃图片占用一个动画帧。
                requirePreview(needed);
                if (beforeDisplay) await waitForPreview(beforeDisplay(), signal);
                requirePreview(needed);
                let entry = previewUrls.get(blob);
                if (!entry) {
                    entry = { url: URL.createObjectURL(blob), users: 0, cached: previews.get(`${kind}:${source}`) === blob };
                    previewUrls.set(blob, entry);
                }
                // 缓存淘汰不能撤销尚未完成解码的 URL，同一路径的并发图片各自持有引用。
                entry.users++;
                let released = false;
                const release = () => {
                    if (released) return;
                    released = true;
                    image.removeEventListener?.('load', release);
                    image.removeEventListener?.('error', failed);
                    releasePreviewUser(blob, entry);
                };
                const failed = () => {
                    release();
                    if (imageRequests.get(image) !== request) return;
                    discardPreview(`${kind}:${source}`, blob);
                    imageRequests.delete(image);
                };
                request.release = release;
                image.addEventListener?.('load', release, { once: true });
                image.addEventListener?.('error', failed, { once: true });
                // 已经通过可见性检测，避免原生 lazy 再延迟 Blob 解码。
                image.loading = 'eager';
                image.src = entry.url;
                // 虚拟列表在双项队列内解码，普通附件独立解码；两者都可取消且有超时保护。
                try {
                    await waitForPreview(image.decode?.(), signal);
                    if (image.naturalWidth > 0) entry.decoded = true;
                } catch (error) {
                    // decode() 可能比原生 error 事件更早失败。下次可见重试需要重新读取字节。
                    if (error.name !== 'AbortError' && !signal.aborted) discardPreview(`${kind}:${source}`, blob);
                    throw error;
                }
            };
            if (beforeDisplay) await displayPreview(display);
            else await display();
        } catch (error) {
            const current = imageRequests.get(image) === request && request.generation === cacheGeneration;
            request.release?.();
            if (current) imageRequests.delete(image);
            if (error.name === 'AbortError') throw error;
            if (current && image.isConnected) image.dispatchEvent(new Event('error'));
            throw error;
        }
    })();
    return request.promise;
}

export function releaseMediaPreview(image) {
    const request = imageRequests.get(image);
    imageRequests.delete(image);
    request?.controller.abort();
    // 此时图片只会引用本地 Blob。解码中拔掉 src 会让 Chromium 持有整棵旧页面。
    // 立即中止等待并释放 URL 引用，让原生解码自行结束，旧请求已不能更新页面。
    request?.release?.();
}

export function observeMediaPreview(image, source, kind, target = image) {
    let stop;
    let active = true;
    const observe = () => {
        stop = observeMediaVisibility(target, async () => {
            try { await loadMediaPreview(image, source, kind, () => active && isMediaPreviewVisible(target)); }
            catch (error) { if (active && error.name === 'AbortError' && target.isConnected) observe(); }
        });
    };
    observe();
    return () => {
        active = false;
        stop?.();
    };
}
