import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import fs, { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createCompressionCache } from '../js/asset-compression.js';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAssetHandler } from '../js/asset-handler.js';
import { listenOnFetchSafePort } from './helpers/http.mjs';

async function fixture(t) {
    const root = await mkdtemp(join(tmpdir(), 'travel-assets-'));
    const server = createServer(createAssetHandler(root));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await rm(root, { force: true, recursive: true });
    });
    for (const name of ['js', 'data', 'deploy/certs', 'backups']) await mkdir(join(root, name), { recursive: true });
    return { base: await listenOnFetchSafePort(server), root };
}

test('通过目录别名提供静态资源时使用同一个真实根目录', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'travel-assets-alias-'));
    const root = join(directory, 'site');
    const alias = join(directory, 'alias');
    await mkdir(root);
    await writeFile(join(root, 'index.html'), '首页');
    await symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const server = createServer(createAssetHandler(alias));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await rm(directory, { force: true, recursive: true });
    });
    const response = await fetch((await listenOnFetchSafePort(server)) + '/');
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '首页');
});

test('仅公共文本按需压缩，GET、HEAD、缓存重验和替换文件保持一致', async t => {
    const { root, base } = await fixture(t);
    const original = '// 旅行日记\n'.repeat(512);
    const file = join(root, 'js/app.js');
    await writeFile(file, original);
    const headers = { 'Accept-Encoding': 'br, gzip' };
    const url = base + '/js/app.js?v=1';
    const responses = await Promise.all(Array.from({ length: 8 }, () => fetch(url, { headers })));
    for (const response of responses) {
        assert.equal(response.headers.get('content-encoding'), 'gzip');
        assert.equal(response.headers.get('vary'), 'Accept-Encoding');
        assert.ok(Number(response.headers.get('content-length')) < Buffer.byteLength(original));
        assert.equal(await response.text(), original);
    }
    const first = responses[0].headers;
    const head = await fetch(url, { method: 'HEAD', headers });
    assert.equal(head.headers.get('content-length'), first.get('content-length'));
    assert.equal(await head.text(), '');
    const conditional = { ...headers, 'If-None-Match': first.get('etag') };
    const repeat = await fetch(url, { headers: conditional });
    assert.equal(repeat.status, 304);
    assert.equal(repeat.headers.get('vary'), 'Accept-Encoding');
    const plain = await fetch(url, { headers: { 'Accept-Encoding': 'gzip;q=0, identity' } });
    assert.equal(plain.headers.has('content-encoding'), false);
    assert.equal(await plain.text(), original);
    const partial = await fetch(url, { headers: { ...headers, Range: 'bytes=0-1' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.has('content-encoding'), false);
    assert.equal(await partial.text(), '//');
    await writeFile(file, original + 'export {};');
    const changed = await fetch(url, { headers: conditional });
    assert.notEqual(changed.headers.get('etag'), first.get('etag'));
    assert.equal(await changed.text(), original + 'export {};');
});

test('个人文件及其别名不参与公共缓存和跨源读取，部署私钥、日志和备份清单拒绝访问', async t => {
    const { root, base } = await fixture(t);
    const source = '1234567890'.repeat(512);
    await writeFile(join(root, 'data/test.txt'), source);
    await symlink(join(root, 'data'), join(root, 'js/link'), process.platform === 'win32' ? 'junction' : 'dir');
    for (const path of ['/data/test.txt', '/js/link/test.txt']) {
        const response = await fetch(base + path, { headers: {
            Origin: 'https://example.com', 'Accept-Encoding': 'gzip', Range: 'bytes=0-1', 'If-Range': '"old"'
        } });
        assert.equal(response.status, 200);
        assert.equal(await response.text(), source);
        assert.match(response.headers.get('cache-control'), /no-store/);
        for (const header of ['access-control-allow-origin', 'content-encoding', 'etag']) {
            assert.equal(response.headers.has(header), false);
        }
    }
    for (const path of ['deploy/certs/site.key', 'backups/SHA256SUMS', 'data/test.json', 'data/diary.sqlite-journal', 'data/script.js', 'data/site.html', 'report.log', 'test.PEM', 'deploy/entrypoint.sh']) {
        await writeFile(join(root, path), '不可下载');
        assert.equal((await fetch(base + '/' + path)).status, 403);
    }
    assert.equal((await fetch(base + '/api/travel-records')).status, 404);
});

test('公共资源允许分段短读，读取途中变化时重新验证，持续变动不缓存半份内容', async t => {
    const { root, base } = await fixture(t);
    const file = join(root, 'js/page.js');
    let content = 'a'.repeat(3400);
    await writeFile(file, content);
    let changes = 1;
    let reads = 0;
    const open = fs.open;
    t.mock.method(fs, 'open', async (...args) => {
        const handle = await open(...args);
        const read = handle.read.bind(handle);
        handle.read = async (buffer, offset, count, position) => {
            reads++;
            const part = await read(buffer, offset, Math.min(517, count), position);
            if (changes && offset === 0) {
                changes--;
                content += 'b'.repeat(13);
                await writeFile(file, content);
            }
            return part;
        };
        return handle;
    });
    const get = () => fetch(base + '/js/page.js', { headers: { 'Accept-Encoding': 'gzip' } });
    const first = await get();
    assert.equal(first.status, 200);
    assert.equal(await first.text(), content);
    assert.ok(reads > 7);
    assert.equal(first.headers.get('content-encoding'), 'gzip');
    const count = reads;
    const cached = await get();
    assert.equal(await cached.text(), content);
    assert.equal(reads, count);
    changes = 2;
    content += 'c';
    await writeFile(file, content);
    const busy = await get();
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get('cache-control'), 'no-store');
    assert.equal(busy.headers.get('retry-after'), '1');
    assert.equal(await busy.text(), '');
    const stable = await get();
    assert.equal(stable.status, 200);
    assert.notEqual(stable.headers.get('etag'), first.headers.get('etag'));
    assert.equal(await stable.text(), content);
});

test('无收益压缩只尝试一次，条目达到上限后优先保留常读版本', async t => {
    const { root } = await fixture(t);
    const file = join(root, 'js/raw.js');
    await writeFile(file, randomBytes(1024));
    const stats = await stat(file);
    const cache = createCompressionCache();
    const open = t.mock.method(fs, 'open');
    for (let i = 0; i < 128; i++) assert.equal(await cache(file, stats, i), null);
    assert.equal(await cache(file, stats, 0), null);
    assert.equal(open.mock.callCount(), 128);
    const text = '行程'.repeat(1024);
    await writeFile(file, text);
    const updated = await stat(file);
    const data = await cache(file, updated, 128);
    assert.equal(gunzipSync(data).toString(), text);
    assert.equal(await cache(file, stats, 0), null);
    assert.equal(open.mock.callCount(), 129, '最近命中的空标记仍在缓存中');
    assert.equal(await cache(file, stats, 1), undefined, '已淘汰的旧版本重新核对文件身份');
    assert.equal(await cache(file, stats, 1), undefined, '不缓存文件变化导致的失败');
    assert.equal(open.mock.callCount(), 131);
});
