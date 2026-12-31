import { readBackupRecords, selectionEntries } from './helpers/backup.mjs';
import { seed, loadRecords, snapshot } from './helpers/database.mjs';
import { identifyRecords } from '../js/record-identity.mjs';
import { MAXIMUM_RECORDS } from '../js/file-limits.mjs';
import { DRAFT_FORMAT } from '../js/record-input.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { installAuth, AUTH_CONFIG, AUTH_PASSWORD, login } from './helpers/auth.mjs';
import { listenOnFetchSafePort } from './helpers/http.mjs';
import { readZipSource, createZipBlob } from '../js/zip-stream.mjs';
import { selectedEntries, selectBackupRecords, sortBackupRecords, SELECTION_DATABASE } from '../js/record-backup.mjs';

const require = createRequire(import.meta.url);
const { exportDataArchive, importDataArchive } = require('../js/data-archive.js');
const { createHandler } = require('../js/server.js');
const { createAuthConfig } = require('../js/auth.js');
const { readRecycleBin, manageRecycleBin } = require('../js/recycle-bin.js');
const record = name => ({ date: '2026-11-03', country: '中国', country_code: 'CN', locality: name,
    desc_md: `data/travel-diary/2026/2026-11-03-${name}.md`, photo_folder: 'data/photos/trip', photos: ['lake.png'],
    video_folder: 'data/videos/trip', videos: ['walk.mp4'] });
const first = record('first');
const second = record('second');

async function fixture(t, records = [first, second]) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'travel-record-backup-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const files = [
        ...records.map(item => ({ name: item.desc_md, data: `# ${item.locality}\n正文` })),
        { name: 'data/photos/trip/lake.png', data: 'photo' },
        { name: 'data/videos/trip/walk.mp4', data: 'video' },
        { name: 'data/profile/owner-name.txt', data: '当前署名' },
        { name: 'data/photos/orphan.png', data: '未引用文件' }
    ];
    for (const file of files) {
        await fs.mkdir(path.dirname(path.join(root, file.name)), { recursive: true });
        await fs.writeFile(path.join(root, file.name), file.data);
    }
    seed(root, records);
    await installAuth(root);
    return root;
}

async function exported(root, paths) {
    const archive = await exportDataArchive(root, paths);
    try {
        const parts = [];
        for await (const part of archive.stream) parts.push(part);
        return Buffer.concat(parts);
    } finally { await archive.release(); }
}

async function selectedArchive(records, extra = []) {
    const entries = [
        ...records.map(item => ({ name: item.desc_md, data: `# 更新 ${item.locality}` })),
        { name: 'data/photos/trip/lake.png', data: 'photo' },
        { name: 'data/videos/trip/walk.mp4', data: 'video' }
    ];
    return new Uint8Array(await (await createZipBlob([...selectionEntries(entries, records), ...extra])).arrayBuffer());
}

test('日记达到备份上限时允许幂等重试，阻止新增或恢复超限，旧站仍能分批导出', async t => {
    const { saveRecord } = require('../js/record-write.js');
    const { captureRecycle } = require('../js/recycle-bin.js');
    const { rememberBackup, readBackupState } = require('../js/record-inventory.js');
    const root = await fixture(t, [first]);
    const records = Array.from({ length: MAXIMUM_RECORDS - 1 }, (_, i) => ({
        date: first.date, desc_md: `data/travel-diary/2026/2026-11-03-${i}.md`
    }));
    seed(root, records);
    await fs.mkdir(path.join(root, 'assets/catalogs'), { recursive: true });
    await fs.writeFile(path.join(root, 'assets/catalogs/countries.json'), JSON.stringify({ countries: [{ code: 'CN', name_zh: '中国' }] }));
    const draft = {
        format: DRAFT_FORMAT, requestId: 'b'.repeat(32), uploads: [],
        input: { date: '2026-11-04', locality: '苏州', country_code: 'CN', country: '', admin_area: '', admin_area_type: '',
            locality_type: '', trip_id: '', desc_md: '', title: '最后一篇', body: '正文', photo_folder: '', photos: [] }
    };
    const result = await saveRecord(root, draft);
    assert.equal(result.alreadySaved, false);
    assert.equal((await saveRecord(root, draft)).alreadySaved, true);
    const full = loadRecords(root);
    assert.equal(full.length, MAXIMUM_RECORDS);
    assert.equal(selectBackupRecords(full, full.map(item => item.desc_md)).length, MAXIMUM_RECORDS);
    await assert.rejects(saveRecord(root, { ...draft, input: { ...draft.input, date: '2026-11-05' } }), {
        status: 409, code: 'RECORD_LIMIT_REACHED'
    });
    const id = await captureRecycle(root, { kind: 'record', title: '留存', records: [second], files: [] });
    const report = await readRecycleBin(root);
    await assert.rejects(manageRecycleBin(root, { id, action: 'restore', revision: report.revision }), /恢复后日记将超过/);
    assert.deepEqual(loadRecords(root), full);

    const oversized = [...full, first];
    seed(root, oversized);
    assert.throws(() => selectBackupRecords(oversized, oversized.map(item => item.desc_md)));
    await assert.rejects(exportDataArchive(root), { status: 409, code: 'RECORD_LIMIT_REACHED' });
    const archive = await exportDataArchive(root, [first.desc_md]);
    try {
        const chunks = [];
        for await (const chunk of archive.stream) chunks.push(chunk);
        assert.deepEqual(await readBackupRecords(await readZipSource(Buffer.concat(chunks))), identifyRecords([first]));
        await rememberBackup(root, archive.snapshot, archive);
        assert.deepEqual((await readBackupState(root)).records, archive.snapshot);
    } finally { await archive.release(); }
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('部分导出包含勾选记录、去重媒体和密码配置，拒绝过期及空选择', async t => {
    const root = await fixture(t);
    const bytes = await exported(root, [first.desc_md]);
    const entries = await readZipSource(bytes);
    assert.deepEqual(entries.map(entry => entry.name).sort(), [SELECTION_DATABASE, first.desc_md,
        'data/photos/trip/lake.png', 'data/videos/trip/walk.mp4', '.secrets/auth.json'].sort());
    assert.deepEqual(await readBackupRecords(entries), identifyRecords([first]));
    const both = await readZipSource(await exported(root, [second.desc_md, first.desc_md]));
    assert.equal(both.filter(entry => entry.name === 'data/photos/trip/lake.png').length, 1);
    for (const paths of [[], [first.desc_md, first.desc_md], ['missing']]) await assert.rejects(exported(root, paths));
    await assert.rejects(importDataArchive(root, bytes), /导入部分记录/);
    await assert.rejects(importDataArchive(root, bytes, { mergeRecords: true }), /请输入导出这份备份时使用的访问密码/);
    const originalAuth = await fs.readFile(path.join(root, '.secrets/auth.json'));
    const result = await importDataArchive(root, bytes, { mergeRecords: true, backupPassword: AUTH_PASSWORD });
    assert.equal(result.authPreserved, true);
    assert.deepEqual(await fs.readFile(path.join(root, '.secrets/auth.json')), originalAuth);
});

test('部分备份不进入无关目录，也不读取未勾选文件的属性', async t => {
    const root = await fixture(t);
    const ignored = [
        path.join(root, second.desc_md), path.join(root, 'data/photos/orphan.png'),
        path.join(root, 'data/profile')
    ];
    const calls = [];
    for (const name of ['readdir', 'stat', 'lstat']) {
        const original = fs[name];
        t.mock.method(fs, name, (file, ...args) => {
            if (ignored.includes(file)) calls.push([name, file]);
            return original(file, ...args);
        });
    }
    const entries = await readZipSource(await exported(root, [first.desc_md]));
    assert.deepEqual(await readBackupRecords(entries), identifyRecords([first]));
    assert.deepEqual(calls, []);
    await exported(root, null);
    assert.equal(calls.filter(([method]) => method === 'lstat').length, 2, '网页全量包跳过未引用文件');
    assert.equal(calls.some(([method]) => method === 'stat'), false);
});

test('部分备份拒绝所选附件目录链接并释放锁', async t => {
    const linked = { ...first, photo_folder: 'data/photos/alias' };
    const root = await fixture(t, [linked]);
    await fs.symlink(path.join(root, 'data/photos/trip'), path.join(root, linked.photo_folder), 'junction');
    await assert.rejects(exported(root, [first.desc_md]), { status: 403 });
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('选择列表与导出索引按日期倒序排列，同日保持原顺序且不修改原始列表', async t => {
    const older = { ...record('older'), date: '2025-01-02', desc_md: 'data/travel-diary/2025/2025-01-02-older.md' };
    const records = [older, first, second];
    assert.deepEqual(sortBackupRecords(records), [first, second, older]);
    assert.deepEqual(records, [older, first, second]);
    assert.deepEqual(sortBackupRecords([{ desc_md: 'missing' }, older]), [older, { desc_md: 'missing' }]);
    const root = await fixture(t, records);
    const entries = await readZipSource(await exported(root, records.map(item => item.desc_md)));
    assert.deepEqual(await readBackupRecords(entries), identifyRecords([first, second, older]));
});

test('增量合并更新所选并新增记录，保留其他日记、个人资料、密码和未引用文件，重试不重复', async t => {
    const root = await fixture(t);
    const originalAuth = await fs.readFile(path.join(root, '.secrets/auth.json'));
    const third = record('third');
    const archive = await selectedArchive([{ ...first, trip_id: 'updated' }, third]);
    for (let retry = 0; retry < 2; retry++) {
        const result = await importDataArchive(root, archive, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG });
        assert.equal(result.merged, true);
        assert.equal(result.addedRecords, retry ? 0 : 1);
        assert.equal(result.updatedRecords, retry ? 2 : 1);
        const records = loadRecords(root);
        assert.equal(records.length, 3);
        assert.equal(records[0].trip_id, 'updated');
        assert.deepEqual(records[1], identifyRecords([second])[0]);
        assert.equal(await fs.readFile(path.join(root, second.desc_md), 'utf8'), '# second\n正文');
        assert.equal(await fs.readFile(path.join(root, 'data/profile/owner-name.txt'), 'utf8'), '当前署名');
        assert.equal(await fs.readFile(path.join(root, 'data/photos/orphan.png'), 'utf8'), '未引用文件');
        assert.deepEqual(await fs.readFile(path.join(root, '.secrets/auth.json')), originalAuth);
        assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
    }
});

test('部分导入暂存后未选日记或独立文件发生变化，拒绝用旧副本替换目录', async t => {
    const root = await fixture(t);
    const archive = await selectedArchive([{ ...first, trip_id: 'updated' }]);
    const previous = snapshot(root);
    const unselected = path.join(root, second.desc_md);
    const orphan = path.join(root, 'data/photos/orphan.png');
    const added = path.join(root, 'data/photos/later.png');
    const external = '# 合并时来自外部的新正文';
    for (const edit of [
        () => fs.writeFile(unselected, external),
        () => fs.writeFile(added, '合并时新增的独立文件'),
        () => fs.unlink(orphan)
    ]) {
        let edited = false;
        await assert.rejects(importDataArchive(root, archive, {
            mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG,
            async authorize() {
                if (edited || !(await fs.readdir(root)).some(name => name.startsWith('.travel-data-import-'))) return;
                await edit();
                edited = true;
            }
        }), { status: 409 });
        assert.equal(edited, true);
        assert.equal(snapshot(root), previous);
        assert.equal(await fs.readFile(unselected, 'utf8'), external);
        assert.equal(await fs.readFile(path.join(root, first.desc_md), 'utf8'), '# first\n正文');
        assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
        assert.deepEqual((await readRecycleBin(root)).items, []);
    }
    const result = await importDataArchive(root, archive, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG });
    assert.equal(result.updatedRecords, 1);
    assert.equal(await fs.readFile(unselected, 'utf8'), external);
    assert.equal(await fs.readFile(added, 'utf8'), '合并时新增的独立文件');
    await assert.rejects(fs.stat(orphan), { code: 'ENOENT' });
});

test('部分导入逐篇安装时拒绝覆盖后来新增或改写的正文，已安装的日记回滚', async t => {
    for (const existing of [true, false]) {
        const root = await fixture(t, existing ? [first, second] : [first]);
        const archive = await selectedArchive([first, second]);
        const previous = snapshot(root);
        const firstFile = path.join(root, first.desc_md);
        const secondFile = path.join(root, second.desc_md);
        const rename = fs.rename;
        const edit = t.mock.method(fs, 'rename', async (from, to) => {
            await rename(from, to);
            if (to === firstFile && !from.includes(path.sep + 'previous' + path.sep)) {
                await fs.writeFile(secondFile, '外部版本');
            }
        });
        await assert.rejects(importDataArchive(root, archive, {
            mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG
        }), { status: 409 });
        edit.mock.restore();
        assert.equal(snapshot(root), previous);
        assert.equal(await fs.readFile(firstFile, 'utf8'), '# first\n正文');
        assert.equal(await fs.readFile(secondFile, 'utf8'), '外部版本');
        assert.deepEqual((await readRecycleBin(root)).items, []);
        assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
    }
});

test('部分导入只留存被覆盖日记，恢复时保留之后修改的其他日记和新增记录', async t => {
    const root = await fixture(t);
    const third = record('third');
    const archive = await selectedArchive([{ ...first, trip_id: 'updated' }, third]);
    await importDataArchive(root, archive, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG });
    let report = await readRecycleBin(root);
    assert.equal(report.items.length, 1);
    const item = report.items[0];
    assert.equal(item.kind, 'record');
    assert.deepEqual(item.records, identifyRecords([first]));
    assert.deepEqual(item.files.map(file => file.path).sort(), [first.desc_md, 'data/photos/trip/lake.png', 'data/videos/trip/walk.mp4'].sort());
    // 相同记录重试和纯新增记录不会再生成回收批次。
    await importDataArchive(root, archive, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG });
    await importDataArchive(root, await selectedArchive([record('fourth')]), { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG });
    assert.equal((await readRecycleBin(root)).items.length, 1);
    const records = loadRecords(root);
    records[1].trip_id = 'later-change';
    seed(root, records);
    await fs.writeFile(path.join(root, second.desc_md), '# 后来修改的另一篇');
    await fs.writeFile(path.join(root, 'data/profile/owner-name.txt'), '后来修改的署名');
    report = await readRecycleBin(root);
    const preview = await manageRecycleBin(root, { action: 'preview', id: item.id, revision: report.revision });
    assert.deepEqual(preview.changes.map(change => change.record.desc_md), [first.desc_md]);
    await manageRecycleBin(root, { action: 'restore-selected', revision: report.revision, selections: [{ id: item.id, previewToken: preview.previewToken }] });
    const restored = loadRecords(root);
    assert.deepEqual(restored[0], identifyRecords([first])[0]);
    assert.equal(restored.length, 4);
    assert.equal(restored[1].trip_id, 'later-change');
    assert.ok(restored.some(record => record.desc_md === third.desc_md));
    assert.equal(await fs.readFile(path.join(root, first.desc_md), 'utf8'), '# first\n正文');
    assert.equal(await fs.readFile(path.join(root, second.desc_md), 'utf8'), '# 后来修改的另一篇');
    assert.equal(await fs.readFile(path.join(root, 'data/profile/owner-name.txt'), 'utf8'), '后来修改的署名');
});

test('同批新旧身份不能同时覆盖同一篇现有日记，非法备份标识返回输入错误', async t => {
    const current = { ...first, record_id: `r-${'b'.repeat(32)}` };
    const root = await fixture(t, [current]);
    const renamed = { ...record('renamed'), record_id: current.record_id };
    const conflicting = await selectedArchive([first, renamed]);
    await assert.rejects(importDataArchive(root, conflicting, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG }), { status: 409 });
    const invalid = await createZipBlob([{ name: SELECTION_DATABASE, data: 'null' }]);
    await assert.rejects(importDataArchive(root, invalid, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG }), { status: 400 });
    assert.deepEqual(loadRecords(root), [current]);
    assert.equal((await readRecycleBin(root)).items.length, 0);
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('部分导入安装失败时撤回所选日记的回收留存，不遗留数据锁', async t => {
    const root = await fixture(t);
    const before = snapshot(root);
    const rename = fs.rename;
    const mocked = t.mock.method(fs, 'rename', async (source, target) => {
        if (source.includes('.travel-data-import-') && !source.includes('previous') && target === path.join(root, first.desc_md)) throw new Error('模拟部分导入安装失败');
        return rename(source, target);
    });
    try { await assert.rejects(importDataArchive(root, await selectedArchive([first]), { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG }), /安装失败/); }
    finally { mocked.mock.restore(); }
    assert.deepEqual(snapshot(root), before);
    assert.equal((await readRecycleBin(root)).items.length, 0);
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('共享媒体冲突、跨目录大小写冲突及损坏 CRC 都不修改现有数据', async t => {
    const root = await fixture(t);
    const before = snapshot(root);
    const entries = await readZipSource(await selectedArchive([first]));
    const changedMedia = await createZipBlob(entries.map(entry => entry.name.endsWith('lake.png') ? { ...entry, data: 'changed' } : entry));
    await assert.rejects(importDataArchive(root, changedMedia, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG }), /未选中的记录共用/);
    await fs.writeFile(path.join(root, 'data/photos/trip/untracked.png'), '独立文件');
    const orphanCollision = await selectedArchive([{ ...first, photos: ['untracked.png'] }], [
        { name: 'data/photos/trip/untracked.png', data: 'incoming' }
    ]);
    await assert.rejects(importDataArchive(root, orphanCollision, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG }), /已有独立文件重名/);
    assert.equal(await fs.readFile(path.join(root, 'data/photos/trip/untracked.png'), 'utf8'), '独立文件');
    const conflicting = { ...first, photo_folder: 'data/photos/Trip' };
    const collision = await createZipBlob(selectionEntries([
        { name: first.desc_md, data: '# 更新' }, { name: 'data/photos/Trip/lake.png', data: 'photo' },
        { name: 'data/videos/trip/walk.mp4', data: 'video' }
    ], [conflicting]));
    await assert.rejects(importDataArchive(root, collision, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG }), /大小写/);
    const bytes = Buffer.from(await selectedArchive([first]));
    bytes[bytes.indexOf(Buffer.from('photo'))] ^= 1;
    await assert.rejects(importDataArchive(root, bytes, { mergeRecords: true, authenticatedAuthConfig: AUTH_CONFIG }), /校验失败/);
    assert.deepEqual(snapshot(root), before);
    assert.equal(await fs.readFile(path.join(root, 'data/photos/trip/lake.png'), 'utf8'), 'photo');
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
});

test('从完整备份选择记录时只打包所需内容，并保留备份密码验证', async t => {
    const root = await fixture(t);
    const full = await readZipSource(await exported(root));
    const chosen = selectBackupRecords(await readBackupRecords(full), [first.desc_md]);
    const plan = { [first.desc_md]: (await require('../js/record-inventory.js').inventory(root)).fingerprints[chosen[0].record_id] };
    const partial = selectedEntries(full, chosen);
    assert.equal(partial.some(entry => entry.name === '.secrets/auth.json'), true);
    assert.equal(partial.some(entry => entry.name === second.desc_md || entry.name.startsWith('data/profile/')), false);
    const archive = await createZipBlob(partial);
    await assert.rejects(importDataArchive(root, archive, { mergeRecords: true, plan, backupPassword: '000000' }), /请输入导出这份备份时使用的访问密码/);
    const result = await importDataArchive(root, archive, { mergeRecords: true, plan, backupPassword: AUTH_PASSWORD });
    assert.equal(result.authPreserved, true);
    assert.equal(result.updatedRecords, 1);
});

test('API 选择绑定当前会话，导入复用会话且仍需令牌，合并后会话保留', async t => {
    const root = await fixture(t);
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const login = async () => {
        const response = await fetch(`${base}/api/travel-auth`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ password: AUTH_PASSWORD }) });
        return { Cookie: response.headers.get('set-cookie').split(';')[0], 'X-Travel-Token': (await response.json()).token, Origin: base };
    };
    const headers = await login();
    const noToken = await fetch(`${base}/api/travel-data?mode=select`, {
        method: 'POST', headers: { Cookie: headers.Cookie, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ paths: [first.desc_md] })
    });
    assert.equal(noToken.status, 403);
    const select = await fetch(`${base}/api/travel-data?mode=select`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ paths: [first.desc_md] })
    });
    assert.equal(select.status, 200);
    const { selection } = await select.json();
    const head = await fetch(`${base}/api/travel-data?selection=${selection}`, { method: 'HEAD', headers });
    assert.equal(head.status, 200);
    assert.ok(Number(head.headers.get('content-length')) > 0);
    const exported = await fetch(`${base}/api/travel-data?selection=${selection}`, { headers });
    const archive = new Uint8Array(await exported.arrayBuffer());
    assert.deepEqual(await readBackupRecords(await readZipSource(archive)), identifyRecords([first]));
    const other = await login();
    assert.equal((await fetch(`${base}/api/travel-data?selection=${selection}`, { headers: other })).status, 400);
    const upload = extra => fetch(`${base}/api/travel-data?mode=merge`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/zip', ...extra }, body: archive });
    assert.equal((await upload({ 'X-Travel-Token': '' })).status, 403);
    assert.equal((await upload({ 'X-Travel-Current-Password': '000000' })).status, 403);
    const response = await upload({});
    assert.equal(response.status, 200);
    assert.equal((await response.json()).merged, true);
    assert.equal((await (await fetch(`${base}/api/travel-records`, { headers })).json()).authenticated, true);
});

test('下载预检返回前释放数据锁，浏览器紧接着下载时不会遇到冲突', async t => {
    const root = await fixture(t);
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const { cookie, token } = await login(base);
    const unlink = fs.unlink;
    t.mock.method(fs, 'unlink', async file => {
        if (file === path.join(root, '.travel-data.lock')) await new Promise(resolve => setTimeout(resolve, 50));
        return unlink(file);
    });
    const headers = { Cookie: cookie, Origin: base, 'X-Travel-Token': token };
    const select = await fetch(`${base}/api/travel-data?mode=select`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ paths: [first.desc_md] })
    });
    const { selection } = await select.json();
    for (const query of ['', `?selection=${selection}`]) {
        const head = await fetch(`${base}/api/travel-data${query}`, { method: 'HEAD', headers });
        assert.equal(head.status, 200);
        const download = await fetch(`${base}/api/travel-data${query}`, { headers });
        assert.equal(download.status, 200);
        await readZipSource(new Uint8Array(await download.arrayBuffer()));
        // 响应传完后仍需等待比较基准写入及异步解锁。
        for (let attempt = 0; attempt < 100; attempt++) {
            if (!await fs.stat(path.join(root, '.travel-data.lock')).then(() => true, () => false)) break;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
    }
});

test('密码预校验要求会话及令牌，不修改数据，正式导入仍独立验证备份密码', async t => {
    const root = await fixture(t);
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const { cookie, token } = await login(base);
    const headers = { Cookie: cookie, Origin: base, 'X-Travel-Token': token, 'Content-Type': 'application/json',
        'X-Travel-Current-Password': AUTH_PASSWORD, 'X-Travel-Backup-Password': AUTH_PASSWORD };
    const verify = (extra = {}, auth = AUTH_CONFIG) => fetch(`${base}/api/travel-data?mode=verify-backup`, {
        method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify({ auth })
    });
    const before = snapshot(root);
    assert.equal((await verify({ Cookie: '' })).status, 401);
    assert.equal((await verify({ 'X-Travel-Token': '' })).status, 403);
    assert.equal((await verify({ 'X-Travel-Current-Password': '000000' })).status, 403);
    assert.equal((await verify({}, { ...AUTH_CONFIG, cost: { N: 2 ** 22, r: 8, p: 1 } })).status, 400);
    assert.deepEqual(await (await verify()).json(), { verified: true });
    const differentConfig = await createAuthConfig('590247');
    const mismatch = await verify({}, differentConfig);
    assert.equal(mismatch.status, 403);
    assert.equal((await mismatch.json()).code, 'BACKUP_PASSWORD_INVALID');
    assert.equal((await verify({ 'X-Travel-Backup-Password': '590247' }, differentConfig)).status, 200);
    assert.deepEqual(snapshot(root), before);
    const archive = await exported(root, [first.desc_md]);
    const upload = backupPassword => fetch(`${base}/api/travel-data?mode=merge`, { method: 'POST', headers: {
        ...headers, 'Content-Type': 'application/zip', 'X-Travel-Backup-Password': backupPassword
    }, body: archive });
    assert.equal((await upload('590247')).status, 403, '预校验成功不能代替 ZIP 内认证校验');
    assert.deepEqual(snapshot(root), before);
    assert.equal((await upload(AUTH_PASSWORD)).status, 200);
});

test('预校验与正式导入共享失败限速，重新登录或提供自选正确配置不能重置计数', async t => {
    const root = await fixture(t);
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    let session = await login(base);
    const verify = password => fetch(`${base}/api/travel-data?mode=verify-backup`, { method: 'POST', headers: {
        Cookie: session.cookie, Origin: base, 'X-Travel-Token': session.token, 'Content-Type': 'application/json',
        'X-Travel-Current-Password': AUTH_PASSWORD, 'X-Travel-Backup-Password': password
    }, body: JSON.stringify({ auth: AUTH_CONFIG }) });
    for (let attempt = 0; attempt < 5; attempt++) {
        assert.equal((await verify(AUTH_PASSWORD)).status, 200);
        assert.equal((await verify('000000')).status, 403);
        session = await login(base);
    }
    const limited = await verify(AUTH_PASSWORD);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    const upload = await fetch(`${base}/api/travel-data?mode=merge`, { method: 'POST', headers: {
        Cookie: session.cookie, Origin: base, 'X-Travel-Token': session.token, 'Content-Type': 'application/zip',
        'X-Travel-Current-Password': AUTH_PASSWORD, 'X-Travel-Backup-Password': AUTH_PASSWORD
    }, body: await exported(root, [first.desc_md]) });
    assert.equal(upload.status, 429);
});

test('部分导入拒绝空计划标识，安装期间改选会撤回文件并保留新计划', async t => {
    const root = await fixture(t);
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const session = await login(base);
    const headers = { Cookie: session.cookie, Origin: base, 'X-Travel-Token': session.token };
    const { fingerprints } = await require('../js/record-inventory.js').inventory(root);
    const select = async record => {
        const response = await fetch(base + '/api/travel-data?mode=plan', {
            method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ [record.desc_md]: fingerprints[identifyRecords([record])[0].record_id] })
        });
        assert.equal(response.status, 200);
        return (await response.json()).id;
    };
    const merge = async (record, id) => fetch(base + '/api/travel-data?mode=merge', {
        method: 'POST', body: await selectedArchive([record]),
        headers: { ...headers, 'Content-Type': 'application/zip', 'X-Travel-Merge-Plan': id }
    });
    const initial = snapshot(root);
    const old = await select(first);
    assert.equal((await merge(first, '')).status, 409);
    const file = path.join(root, first.desc_md);
    const rename = fs.rename;
    let next;
    t.mock.method(fs, 'rename', async (from, to) => {
        await rename(from, to);
        if (to === file && !next) next = await select(second);
    });
    const response = await merge(first, old);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /导入选择已过期/);
    assert.equal(snapshot(root), initial);
    assert.equal(await fs.readFile(file, 'utf8'), '# first\n正文');
    assert.equal((await readRecycleBin(root)).items.length, 0);
    assert.ok(next);
    assert.equal((await merge(second, next)).status, 200);
    assert.equal(await fs.readFile(path.join(root, second.desc_md), 'utf8'), '# 更新 second');
});

test('整包数据库预览与按篇合并绑定当前会话，拒绝并发修改和计划重放', async t => {
    const root = await fixture(t);
    const server = http.createServer(createHandler(root));
    const base = await listenOnFetchSafePort(server);
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const session = await login(base);
    const different = await login(base);
    const entries = await readZipSource(new Blob([await exported(root, null)]));
    const index = entries.find(entry => entry.name === 'diary.sqlite');
    const post = (mode, type, body, user = session, plan) => fetch(`${base}/api/travel-data?mode=${mode}`, {
        method: 'POST', body, headers: { Cookie: user.cookie, Origin: base,
            'X-Travel-Token': user.token, 'Content-Type': type, ...(plan && { 'X-Travel-Merge-Plan': plan }) }
    });
    const preview = type => post('preview&type=' + type, 'application/vnd.sqlite3', index.data.blob);
    assert.equal((await preview('selection')).status, 400);
    const { records } = await (await preview('full')).json();
    assert.deepEqual(records, identifyRecords([first, second]));
    const file = await createZipBlob(selectedEntries(entries, [first]));
    const plan = async () => {
        const { fingerprints } = await (await fetch(base + '/api/travel-data?mode=inventory')).json();
        const result = await post('plan', 'application/json', JSON.stringify({ [first.desc_md]: fingerprints[records[0].record_id] }));
        assert.equal(result.status, 200);
        return (await result.json()).id;
    };
    const merge = (id, user) => post('merge', 'application/zip', file, user, id);
    const old = await plan();
    assert.equal((await merge(old, different)).status, 409);
    await fs.writeFile(path.join(root, first.desc_md), '并发修改');
    await fs.writeFile(path.join(root, second.desc_md), '不能替换');
    assert.equal((await merge(old)).status, 409);
    assert.equal(await fs.readFile(path.join(root, first.desc_md), 'utf8'), '并发修改');
    const current = await plan();
    const response = await merge(current);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).updatedRecords, 1);
    assert.equal((await merge(current)).status, 409);
    assert.equal(await fs.readFile(path.join(root, first.desc_md), 'utf8'), '# first\n正文');
    assert.equal(await fs.readFile(path.join(root, second.desc_md), 'utf8'), '不能替换');
});
