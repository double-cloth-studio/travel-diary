// 比较首页递归引用的本地脚本与样式。排除图片、字体、日记、响应头和传输协议开销。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHandler } from '../../js/server.js';
import { listenOnFetchSafePort } from '../helpers/http.mjs';

const server = createServer(createHandler(new URL('../../', import.meta.url), { generateMediaPreviews: false }));
const base = await listenOnFetchSafePort(server);
const queue = new Set(['/index.html']);
const scripts = new Map();
let plain = 0;
let encoded = 0;
let compressed = 0;
try {
    for (const path of queue) {
        const original = await readFile(new URL('../..' + path, import.meta.url));
        const response = await fetch(base + path, { headers: { 'Accept-Encoding': 'gzip' } });
        assert.equal(response.status, 200, path);
        const bytes = Number(response.headers.get('content-length'));
        assert.ok(bytes > 0);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), original, path);
        if (path !== '/index.html') {
            plain += original.length;
            encoded += bytes;
            if (response.headers.get('content-encoding') === 'gzip') compressed++;
        }
        const imports = /['"]((?:js\/|css\/|\.\.?\/)[^'"?]+\.(?:m?js|css))(?:\?[^'"]*)?['"]/g;
        const source = original.toString();
        if (/\.m?js$/.test(path)) {
            // 单独计量阅读入口，动态 import 的编辑和管理工具只进入全量统计。
            const dependencies = [...source.matchAll(/(?:from\s*|import\s*)['"](\.\.?\/[^'"?]+\.m?js)(?:\?[^'"]*)?['"]/g)]
                .map(match => new URL(match[1], base + path).pathname);
            scripts.set(path, { plain: original.length, encoded: bytes, dependencies });
        }
        for (const match of source.matchAll(imports)) {
            const url = new URL(match[1], base + path);
            if (/^\/(?:js|css)\//.test(url.pathname)) queue.add(url.pathname);
        }
    }
    const entry = new Set(['/js/app.js']);
    const initial = { plain: 0, encoded: 0 };
    for (const path of entry) {
        const script = scripts.get(path);
        assert.ok(script, path);
        initial.plain += script.plain;
        initial.encoded += script.encoded;
        for (const dependency of script.dependencies) entry.add(dependency);
    }
    console.log('阅读入口静态脚本', { files: entry.size, ...initial });
    console.log('全部脚本与样式', { files: queue.size - 1, compressed, plain, encoded, reduction: (100 * (1 - encoded / plain)).toFixed(1) + '%' });
} finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
}
