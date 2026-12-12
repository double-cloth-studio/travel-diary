const { sourceForPreview } = require('./media-preview-store.js');

// 复用已有浏览器压缩脚本，合并并发请求并限制为一个后台生成进程。
function createMediaPreviewGenerator(root, build = (...args) => require('../scripts/build-media-previews.js').buildMediaPreviews(...args), options = {}) {
    const pending = new Map();
    const queue = [];
    const controller = new AbortController();
    let worker;
    let wake;

    async function run() {
        while (queue.length) {
            const batch = new Map();
            const takeBatch = (limit = 2) => {
                const items = queue.splice(0, limit);
                for (const item of items) batch.set(item.path, item);
                return items.map(item => item.path);
            };
            const previews = takeBatch();
            try {
                await build(root, {
                    browser: process.env.TRAVEL_BROWSER_PATH || options.browserPath,
                    progressTimeoutMs: options.progressTimeoutMs,
                    signal: controller.signal,
                    previews, log() {},
                    onProgress(path) {
                        // 写入完成即交还请求，后续可见项无需等待浏览器退出和目录清理。
                        const item = batch.get(path);
                        if (!item) return;
                        item.resolve();
                        batch.delete(path);
                        pending.delete(path);
                    },
                    async nextBatch(signal, limit = 2) {
                        // 保留空闲浏览器，滚动或切页后的请求可继续使用同一进程。
                        if (!queue.length && !signal.aborted) await new Promise(resolve => {
                            const finish = () => {
                                clearTimeout(timer);
                                signal.removeEventListener('abort', finish);
                                wake = undefined;
                                resolve();
                            };
                            const timer = setTimeout(finish, Math.min(30000, (options.progressTimeoutMs ?? 70000) / 2));
                            wake = finish;
                            signal.addEventListener('abort', finish, { once: true });
                        });
                        return signal.aborted ? [] : takeBatch(limit);
                    }
                });
                for (const item of batch.values()) item.resolve();
            } catch (error) {
                for (const item of batch.values()) item.reject(error);
            } finally {
                for (const item of batch.values()) pending.delete(item.path);
                batch.clear();
            }
        }
        worker = undefined;
    }

    function generate(urlPath) {
        if (controller.signal.aborted) return Promise.reject(controller.signal.reason);
        if (!sourceForPreview(urlPath)) return Promise.reject(new Error('无效的媒体预览路径。'));
        if (pending.has(urlPath)) return pending.get(urlPath);
        if (pending.size >= 16) return Promise.reject(new Error('媒体预览繁忙，请稍后重试。'));
        const task = new Promise((resolve, reject) => queue.push({ path: urlPath, resolve, reject }));
        pending.set(urlPath, task);
        wake?.();
        worker ??= new Promise(resolve => setImmediate(resolve)).then(run);
        return task;
    }

    // 最后一项已响应时浏览器仍可能在等待下一批。停服必须等到其进程和临时目录清理结束。
    generate.close = async () => {
        controller.abort(new Error('媒体预览服务已停止。'));
        for (const item of queue.splice(0)) {
            pending.delete(item.path);
            item.reject(controller.signal.reason);
        }
        wake?.();
        await worker;
    };
    return generate;
}

module.exports = { createMediaPreviewGenerator };
