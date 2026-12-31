import { seed } from './helpers/database.mjs';
import { PassThrough } from 'node:stream';
import inventory from '../js/record-inventory.js';
import { isWriterRequestAllowed, readBody } from '../js/record-store.js';
import { archiveFailure } from '../js/data-error.js';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listenWithRetries, stopServer } from '../js/server.js';
import { writeAuthConfig } from '../js/auth.js';
import { AUTH_CONFIG, AUTH_PASSWORD, login } from './helpers/auth.mjs';
import { WRITER_FEATURES } from '../js/writer-protocol.mjs';
import { createRecordMatcher, identifyRecords, matchRecord } from '../js/record-identity.mjs';
import { createZip } from './helpers/zip-archive.mjs';

async function site(t) {
    const root = await mkdtemp(join(tmpdir(), 'travel-writer-'));
    let instance;
    t.after(async () => {
        if (instance) await stopServer(instance.server);
        await rm(root, { recursive: true, force: true });
    });
    await writeAuthConfig(root, AUTH_CONFIG);
    instance = await listenWithRetries(root, 0, false, { generateMediaPreviews: false });
    const { server } = instance;
    const base = 'http://127.0.0.1:' + server.address().port;
    const { cookie, token, result } = await login(base);
    assert.ok(token);
    const headers = { Origin: base, Cookie: cookie, 'X-Travel-Token': token };
    return { root, base, result, headers };
}

test('真实 HTTP 登录和匿名探测声明相同的业务能力，注销后禁止旧凭据导出', async t => {
    const { base, result, headers } = await site(t);
    const anonymous = await (await fetch(base + '/api/travel-records')).json();
    const writer = await (await fetch(base + '/api/travel-records', { headers })).json();
    for (const name of WRITER_FEATURES) {
        for (const response of [result, anonymous, writer]) assert.equal(response[name], true, name);
    }
    assert.equal(anonymous.token, undefined);
    assert.equal(writer.token, result.token);
    assert.equal((await fetch(base + '/api/travel-auth', { method: 'DELETE', headers })).status, 200);
    assert.equal((await fetch(base + '/api/travel-data', { headers })).status, 401);
});

test('错误模式、重复参数和方法不匹配均不会清空数据、覆盖全站或导出备份', async t => {
    const { root, base, headers } = await site(t);
    const file = join(root, 'data/profile/owner-name.txt');
    await writeFile(file, '保留已有资料');
    const archive = createZip([{ name: 'data/travel_data.json', data: '[]' }]);
    for (const [method, query, status] of [
        ['DELETE', 'mode=recycle-bin', 405], ['DELETE', 'mode=invalid', 400],
        ['DELETE', 'selection=partial', 400], ['POST', 'mode=merg', 400],
        ['POST', 'mode=merge&mode=merge', 400], ['POST', 'mode=inventory', 405],
        ['POST', 'selection=partial', 400], ['POST', 'mod=merge', 400],
        ['GET', 'selecton=partial', 400], ['HEAD', 'backupReceipt=a&backupReceipt=b', 400],
        ['GET', 'mode=unknown', 400], ['HEAD', 'mode=media-health', 405]
    ]) {
        const response = await fetch(base + '/api/travel-data?' + query, {
            method, headers: { ...headers, 'Content-Type': 'application/zip' },
            body: method === 'POST' ? archive : undefined
        });
        assert.equal(response.status, status, method + ' ' + query);
        if (status === 405) assert.ok(response.headers.get('allow'));
        if (method !== 'HEAD') assert.equal((await response.json()).code, status === 400 ? 'DATA_MODE_INVALID' : 'DATA_METHOD_INVALID');
        assert.equal(await readFile(file, 'utf8'), '保留已有资料');
    }
    assert.equal((await readdir(root)).some(name => name.startsWith('.travel-')), false);
    assert.equal((await fetch(base + '/api/travel-data', { method: 'HEAD', headers })).status, 200);
});

test('拒绝非法 UTF-8 的 JSON，不用替换字符污染署名，下一次合法更新可提交', async t => {
    const { root, base, headers } = await site(t);
    const send = body => fetch(base + '/api/travel-profile', {
        method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body
    });
    const invalid = Buffer.concat([Buffer.from('{"name":"'), Buffer.from([0xff]), Buffer.from('"}')]);
    assert.equal((await send(invalid)).status, 400);
    const file = join(root, 'data/profile/owner-name.txt');
    await assert.rejects(readFile(file), { code: 'ENOENT' });
    assert.equal((await send(JSON.stringify({ name: '旅人' }))).status, 200);
    assert.equal((await readFile(file, 'utf8')).trim(), '旅人');
});

test('换密到最终提交时授权失效，旧配置始终可读并清理临时文件', async t => {
    const { root, base } = await site(t);
    const file = join(root, '.secrets/auth.json');
    const original = await readFile(file, 'utf8');
    await assert.rejects(writeAuthConfig(root, { ...AUTH_CONFIG, hash: Buffer.alloc(32).toString('base64') }, async () => {
        assert.equal(await readFile(file, 'utf8'), original);
        throw new Error('登录过期');
    }), /登录过期/);
    assert.equal(await readFile(file, 'utf8'), original);
    assert.deepEqual(await readdir(join(root, '.secrets')), ['auth.json']);
    assert.equal((await login(base)).response.status, 200);
});

test('首次设密并发只提交一个结果，登录凭据与最终磁盘状态一致', async t => {
    const root = await mkdtemp(join(tmpdir(), 'travel-setup-'));
    let instance;
    t.after(async () => {
        if (instance) await stopServer(instance.server);
        await rm(root, { recursive: true, force: true });
    });
    instance = await listenWithRetries(root, 0, false);
    const { server } = instance;
    const base = 'http://127.0.0.1:' + server.address().port;
    const requests = Array.from({ length: 3 }, () => fetch(base + '/api/travel-auth/setup', {
        method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: AUTH_PASSWORD })
    }));
    const responses = await Promise.all(requests);
    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409, 409]);
    assert.equal((await login(base)).response.status, 200);
});

test('批量身份索引与单条匹配保持一致，包括旧路径、搬迁、缺失和冲突', () => {
    const records = identifyRecords(['a', 'b'].map(name => ({ desc_md: 'data/travel-diary/2026/' + name + '.md' })));
    const match = createRecordMatcher(records);
    for (const item of [records[0], { desc_md: records[1].desc_md }, { ...records[1], desc_md: 'new.md' }, { desc_md: 'missing.md' }]) {
        assert.equal(match(item), matchRecord(item, records));
    }
    assert.throws(() => match({ ...records[0], desc_md: records[1].desc_md }), /不同记录/);
    assert.throws(() => match({ desc_md: records[0].desc_md, record_id: 'r-' + 'a'.repeat(32) }), /另一篇记录/);
});

test('80 端口接受浏览器规范化的回环 Host，其他端口不放宽校验', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
        const request = { remoteAddress: '127.0.0.1', localPort: 80, host, origin: 'http://' + host };
        assert.equal(isWriterRequestAllowed(request), true);
        assert.equal(isWriterRequestAllowed({ ...request, localPort: 9000 }), false);
        assert.equal(isWriterRequestAllowed({ ...request, remoteAddress: '192.168.1.2' }), false);
    }
});

test('请求正文停滞中止后清理监听器，磁盘错误不当作用户格式错误', async () => {
    const request = new PassThrough();
    request.headers = {};
    const times = [];
    request.setTimeout = (ms, callback) => {
        times.push(ms);
        if (callback) request.on('timeout', callback);
    };
    const result = readBody(request, 32, { idleTimeout: 25 });
    request.emit('timeout');
    await assert.rejects(result, { status: 408 });
    assert.deepEqual(times, [25, 0]);
    assert.equal(request.listenerCount('timeout'), 0);
    const io = Object.assign(new Error('临时文件无法写入'), { code: 'ENOSPC' });
    assert.equal(archiveFailure(io), io);
    assert.equal(archiveFailure(new Error('目录损坏')).status, 400);
});

test('下载完立即确认会等待同一次备份状态落盘并解锁，回执仅能消费一次', async t => {
    const { root, base, headers } = await site(t);
    const remember = inventory.rememberBackup;
    const saved = t.mock.method(inventory, 'rememberBackup', async (...args) => {
        await wait(160);
        return remember(...args);
    });
    const url = base + '/api/travel-data';
    const backup = await fetch(url, { headers });
    assert.equal(backup.status, 200);
    await backup.arrayBuffer();
    const response = await fetch(url + '?mode=backup-complete', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt: backup.headers.get('x-travel-backup-receipt') })
    });
    assert.equal(response.status, 200);
    assert.equal(saved.mock.callCount(), 1);
    assert.ok((await inventory.readBackupState(root)).confirmedAt);
    assert.equal((await readdir(root)).includes('.travel-data.lock'), false);
});

test('同一会话下载后立即导入会等待基准提交，认证失效后不能继续复用', async t => {
    const { base, headers } = await site(t);
    const remember = inventory.rememberBackup;
    const saved = t.mock.method(inventory, 'rememberBackup', async (...args) => {
        await wait(200);
        return remember(...args);
    });
    const url = base + '/api/travel-data';
    const backup = await fetch(url, { headers });
    assert.equal(backup.status, 200);
    const body = await backup.arrayBuffer();
    const response = await fetch(url, { method: 'POST', body,
        headers: { ...headers, 'Content-Type': 'application/zip' } });
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    assert.equal(result.imported, true);
    assert.equal(saved.mock.callCount(), 1);
    assert.equal((await fetch(url, { headers })).status, 401);
});

test('等待备份落盘时允许注销，后续管理操作必须重新核验会话', async t => {
    const { base, headers } = await site(t);
    const remember = inventory.rememberBackup;
    const committing = Promise.withResolvers();
    const resume = Promise.withResolvers();
    t.mock.method(inventory, 'rememberBackup', async (...args) => {
        committing.resolve();
        await resume.promise;
        return remember(...args);
    });
    const url = base + '/api/travel-data';
    const backup = await fetch(url, { headers });
    assert.equal(backup.status, 200);
    await backup.arrayBuffer();
    await committing.promise;
    const next = fetch(url + '?mode=recycle-bin', { headers });
    try {
        const logout = await fetch(base + '/api/travel-auth', { method: 'DELETE', headers, signal: AbortSignal.timeout(3000) });
        assert.equal(logout.status, 200);
    } finally { resume.resolve(); }
    assert.equal((await next).status, 401);
});

test('延迟的旧回执不会回退新备份基准，多次 HEAD 不会挤掉下载回执', async t => {
    const { root, base, headers } = await site(t);
    const file = 'data/travel-diary/2026/2026-01-01-a.md';
    await mkdir(join(root, 'data/travel-diary/2026'));
    seed(root, [{ date: '2026-01-01', desc_md: file }]);
    const url = base + '/api/travel-data';
    const get = async title => {
        await writeFile(join(root, file), title);
        const response = await fetch(url, { headers });
        assert.equal(response.status, 200);
        await response.arrayBuffer();
        for (let i = 0; i < 100; i++) {
            if (!(await readdir(root)).includes('.travel-data.lock')) return response.headers.get('x-travel-backup-receipt');
            await wait(10);
        }
        assert.fail('导出后数据锁未释放');
    };
    const first = await get('# 第一次');
    for (let i = 2; i <= 8; i++) await get('# 第' + i + '次');
    const state = async () => JSON.stringify(await (await import('../js/record-inventory.js')).readBackupState(root));
    const latest = await state();
    for (let i = 0; i < 2; i++) assert.equal((await fetch(url, { method: 'HEAD', headers })).status, 200);
    const confirm = () => fetch(url + '?mode=backup-complete', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ receipt: first })
    });
    assert.equal((await confirm()).status, 200);
    assert.equal(await state(), latest);
    assert.equal((await confirm()).status, 409);
});
