import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMediaPreviewStore } from '../../js/media-preview-store.js';

// 仅测同一路径命中磁盘缓存，不含浏览器、网络、原图解码和预览生成。
const parent = path.resolve(os.tmpdir());
const root = await fs.mkdtemp(path.join(parent, 'travel-preview-bench-'));
const store = createMediaPreviewStore(root);
const url = '/.cache/media-previews/photos/trip/image.png.jpg';
const image = Buffer.alloc(64 * 1024, 10);
image.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
image.set([0xff, 0xd9], image.length - 2);
const { lstat, readFile } = fs;
const calls = { lstat: 0, readFile: 0 };

async function measure(concurrency, etag) {
    const times = [];
    for (let run = -5; run < 81; run++) {
        if (run === 0) calls.lstat = calls.readFile = 0;
        const start = performance.now();
        const results = await Promise.all(Array.from({ length: concurrency }, () => store.get(url)));
        if (run >= 0) times.push(performance.now() - start);
        assert.ok(results.every(result => result.etag === etag && result.image?.equals(image)));
    }
    return {
        并发数: concurrency,
        '每批 lstat': calls.lstat / times.length,
        '每批 readFile': calls.readFile / times.length,
        '每批中位数（毫秒）': times.sort((a, b) => a - b)[40].toFixed(3)
    };
}

try {
    await fs.mkdir(path.join(root, 'data/photos/trip'), { recursive: true });
    await fs.writeFile(path.join(root, 'data/photos/trip/image.png'), 'placeholder');
    const { etag } = await store.get(url);
    await store.put(url, image, etag);
    for (const [name, method] of Object.entries({ lstat, readFile })) {
        fs[name] = (...args) => {
            calls[name]++;
            return method(...args);
        };
    }
    console.log(`Node ${process.version}，64 KiB 模拟预览，预热 5 批后测量 81 批`);
    console.table([await measure(1, etag), await measure(16, etag)]);
} finally {
    Object.assign(fs, { lstat, readFile });
    if (path.dirname(root) === parent && path.basename(root).startsWith('travel-preview-bench-')) {
        await fs.rm(root, { recursive: true, force: true });
    }
}
