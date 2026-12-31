import { authEntry, indexEntry } from './helpers/backup.mjs';
import { failCommit, seed, loadRecords, snapshot } from './helpers/database.mjs';
import { identifyRecords } from '../js/record-identity.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createZip } from './helpers/zip-archive.mjs';
import { readZipSource, readSourceText } from '../js/zip-stream.mjs';

async function readZip(bytes) {
    const entries = await readZipSource(bytes);
    for (const entry of entries) entry.data = await readSourceText(entry.data);
    return entries;
}
import { AUTH_CONFIG, AUTH_PASSWORD, installAuth } from './helpers/auth.mjs';

const require = createRequire(import.meta.url);
const { clearTravelData, exportDataArchive: exportStream, importDataArchive } = require('../js/data-archive.js');
const { resolveBackupDirectory, writeDataBackup } = require('../scripts/build-data-backup.js');

async function exportDataArchive(root) {
    const archive = await exportStream(root);
    try {
        const parts = [];
        for await (const chunk of archive.stream) parts.push(chunk);
        return Buffer.concat(parts);
    } finally { await archive.release(); }
}

async function fixture(t, prefix = 'travel-diary-archive-') {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(async () => fs.rm(root, { recursive: true, force: true }));
    await fs.mkdir(path.join(root, 'data'), { recursive: true });
    seed(root, []);
    await installAuth(root);
    return root;
}

test('无行政区和无媒体的最小记录可从备份恢复，异常可选字段仍被拒绝', async t => {
    const root = await fixture(t);
    const record = { date: '2026-09-11', country: '新加坡', country_code: 'SG', locality: '新加坡', desc_md: 'data/travel-diary/2026/2026-09-11-singapore.md' };
    const makeArchive = value => createZip([
        indexEntry([value]), authEntry,
        { name: record.desc_md, data: '# 新加坡\n\n旅途' }
    ]);
    const result = await importDataArchive(root, makeArchive(record), { authenticatedAuthConfig: AUTH_CONFIG });
    assert.equal(result.authPreserved, false);
    assert.equal(result.missingMediaReferences, 0);
    assert.deepEqual(loadRecords(root), identifyRecords([record]));
    for (const fields of [{ admin_area: 'x'.repeat(201) }, { trip_id: '\u0001' }, { photo_folder: 'x'.repeat(201) }]) {
        await assert.rejects(importDataArchive(root, makeArchive({ ...record, ...fields })), /字段无效|列表无效/);
    }
});

test('导出时自动创建缺失的 .secrets 并提示设置访问密码', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'travel-diary-archive-no-secrets-'));
    t.after(async () => fs.rm(root, { recursive: true, force: true }));
    await fs.mkdir(path.join(root, 'data'), { recursive: true });
    seed(root, []);
    await assert.rejects(exportDataArchive(root), error => error.code === 'AUTH_NOT_CONFIGURED' && error.status === 503);
    assert.equal((await fs.stat(path.join(root, '.secrets'))).isDirectory(), true);
});

test('准备备份时取消会停止枚举目录项并释放锁', async t => {
    const root = await fixture(t);
    const controller = new AbortController();
    const readdir = fs.readdir;
    t.mock.method(fs, 'readdir', async (directory, options) => {
        const entries = await readdir(directory, options);
        if (directory === path.join(root, 'data')) controller.abort(new Error('下载已取消'));
        return entries;
    });
    const lstat = fs.lstat;
    let visitedAfterCancel = 0;
    t.mock.method(fs, 'lstat', (file, ...args) => {
        if (controller.signal.aborted) visitedAfterCancel += 1;
        return lstat(file, ...args);
    });
    await assert.rejects(exportStream(root, null, { signal: controller.signal }), /下载已取消/);
    assert.equal(visitedAfterCancel, 0);
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('共享附件的引用总数超过导入库单表上限时导出预检明确拒绝并释放锁', async t => {
    const root = await fixture(t);
    const photos = Array(1000).fill('a.jpg');
    const records = Array.from({ length: 500 }, () => ({ photos }));
    records.push({ videos: ['b.mp4'] });
    t.mock.method(require('../js/record-inventory.js'), 'readRecords', async () => records);
    await assert.rejects(exportStream(root), { status: 413, message: /附件引用过多/ });
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('归档分批读取同目录文件属性，按枚举顺序返回，失败前等待在途检查结束', async t => {
    const { collectFiles } = require('../js/data-archive.js');
    const directory = path.join(await fixture(t), 'data');
    for (let i = 0; i < 33; i++) await fs.writeFile(path.join(directory, i + '.txt'), String(i));
    const names = await fs.readdir(directory);
    const lstat = fs.lstat;
    let active = 0, peak = 0, fail = false, calls = 0;
    t.mock.method(fs, 'lstat', async (file, options) => {
        calls++;
        peak = Math.max(peak, ++active);
        try {
            if (fail && path.basename(file) === names[0]) throw new Error('模拟属性读取失败');
            await new Promise(resolve => setImmediate(resolve));
            return await lstat(file, options);
        } finally { active--; }
    });
    const entries = await collectFiles(directory);
    assert.deepEqual(entries.map(entry => entry.name), names.map(name => 'data/' + name));
    assert.ok(peak > 1 && peak <= 16);
    fail = true;
    calls = 0;
    await assert.rejects(collectFiles(directory), /模拟属性读取失败/);
    assert.equal(active, 0);
    assert.ok(calls <= 16);
});

test('完整 ZIP 包含 data 与认证配置，并可恢复访问密码', async t => {
    const root = await fixture(t);
    await fs.mkdir(path.join(root, 'data/travel-diary/2026'), { recursive: true });
    await fs.mkdir(path.join(root, 'data/photos/suzhou'), { recursive: true });
    await fs.mkdir(path.join(root, 'data/videos/suzhou'), { recursive: true });
    const record = { date: '2026-09-11', country: '中国', country_code: 'CN', admin_area: '江苏省', locality: '苏州市', desc_md: 'data/travel-diary/2026/2026-09-11-suzhou.md', photo_folder: 'data/photos/suzhou', photos: ['lake.png'], video_folder: 'data/videos/suzhou', videos: ['walk.mp4'] };
    seed(root, [record]);
    await fs.writeFile(path.join(root, record.desc_md), '# 苏州\n');
    await fs.writeFile(path.join(root, record.photo_folder, record.photos[0]), Buffer.from([1, 2, 3]));
    await fs.writeFile(path.join(root, record.video_folder, record.videos[0]), Buffer.from([4, 5, 6]));
    await fs.mkdir(path.join(root, '.cache/media-previews'), { recursive: true });
    await fs.writeFile(path.join(root, '.cache/media-previews/preview.jpg'), '可重新生成的缓存');
    await fs.writeFile(path.join(root, '.cache/media-previews/render.tmp'), '正在生成');

    const archive = await exportDataArchive(root);
    assert.deepEqual((await readZip(archive)).map(entry => entry.name).sort(), [
        '.secrets/auth.json',
        'data/photos/suzhou/lake.png',
        'data/travel-diary/2026/2026-09-11-suzhou.md',
        'data/videos/suzhou/walk.mp4',
        'diary.sqlite'
    ]);
    seed(root, []);
    const result = await importDataArchive(root, archive, { requireProductionAuth: true, backupPassword: AUTH_PASSWORD });
    assert.deepEqual(result, { files: 5, authPreserved: false, missingMediaReferences: 0 });
    assert.deepEqual(loadRecords(root), identifyRecords([record]));
    assert.deepEqual(await fs.readFile(path.join(root, record.photo_folder, record.photos[0])), Buffer.from([1, 2, 3]));
    assert.deepEqual(await fs.readFile(path.join(root, record.video_folder, record.videos[0])), Buffer.from([4, 5, 6]));
    assert.equal(JSON.parse(await fs.readFile(path.join(root, '.secrets/auth.json'), 'utf8')).hash, AUTH_CONFIG.hash);
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
});

test('扉页署名文件随全部数据导出并可导入恢复', async t => {
    const root = await fixture(t, 'travel-diary-archive-owner-name-');
    await fs.mkdir(path.join(root, 'data/profile'), { recursive: true });
    await fs.writeFile(path.join(root, 'data/profile/owner-name.txt'), '山川过客');

    const archive = await exportDataArchive(root);
    assert.equal((await readZip(archive)).some(entry => entry.name === 'data/profile/owner-name.txt'), true);

    await fs.rm(path.join(root, 'data/profile/owner-name.txt'));
    const result = await importDataArchive(root, archive, { backupPassword: AUTH_PASSWORD });
    assert.equal(result.files, 3);
    assert.equal(await fs.readFile(path.join(root, 'data/profile/owner-name.txt'), 'utf8'), '山川过客');
});

test('导入切换认证失败且回滚短暂占用，两个原目录都还原且不重放导入', async t => {
    const root = await fixture(t);
    await fs.writeFile(path.join(root, 'data/local.txt'), '原站内容');
    await fs.writeFile(path.join(root, '.secrets/local.txt'), '原目录标志');
    const archive = createZip([
        indexEntry(),
        { name: '.secrets/auth.json', data: JSON.stringify(AUTH_CONFIG) }
    ]);
    const rename = fs.rename;
    let attempts = 0;
    let blocked = false;
    t.mock.method(fs, 'rename', async (from, to) => {
        if (to === path.join(root, '.secrets')) {
            if (path.basename(from) === '.secrets') {
                attempts++;
                throw Object.assign(new Error('模拟认证目录安装失败'), { code: 'EIO' });
            }
            if (!blocked) {
                blocked = true;
                throw Object.assign(new Error('模拟目录短暂占用'), { code: 'EBUSY' });
            }
        }
        return rename(from, to);
    });
    await assert.rejects(importDataArchive(root, archive, { backupPassword: AUTH_PASSWORD }), { code: 'EIO' });
    assert.equal(blocked, true);
    assert.equal(attempts, 1);
    assert.equal(await fs.readFile(path.join(root, 'data/local.txt'), 'utf8'), '原站内容');
    assert.equal(await fs.readFile(path.join(root, '.secrets/local.txt'), 'utf8'), '原目录标志');
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
    assert.deepEqual(await fs.readdir(path.join(root, '.cache/recycle-bin')), []);
});

test('导入回滚持续失败时保留可恢复副本，报告独立错误且释放锁', async t => {
    const root = await fixture(t);
    await fs.writeFile(path.join(root, 'data/local.txt'), '原站内容');
    const archive = createZip([indexEntry(), authEntry]);
    const rename = fs.rename;
    t.mock.method(fs, 'rename', async (from, to) => {
        if (to === path.join(root, 'data')) throw Object.assign(new Error('模拟无法安装和回滚'), { code: 'EIO' });
        return rename(from, to);
    });
    await assert.rejects(importDataArchive(root, archive, { authenticatedAuthConfig: AUTH_CONFIG }), { code: 'DATA_ROLLBACK_INCOMPLETE', status: 500 });
    await assert.rejects(clearTravelData(root), /未完成的文件操作/);
    const backup = (await fs.readdir(root)).find(name => name.startsWith('.travel-data-backup-'));
    assert.ok(backup);
    assert.equal(await fs.readFile(path.join(root, backup, 'local.txt'), 'utf8'), '原站内容');
    const recycle = path.join(root, '.cache/recycle-bin');
    const entries = await fs.readdir(recycle);
    assert.equal(entries.length, 1);
    assert.equal(await fs.readFile(path.join(recycle, entries[0], 'data/local.txt'), 'utf8'), '原站内容');
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('认证目录持续无法还原时仍单独恢复原站内容', async t => {
    const root = await fixture(t);
    await fs.writeFile(path.join(root, 'data/local.txt'), '原站内容');
    await fs.writeFile(path.join(root, '.secrets/local.txt'), '原目录标志');
    const archive = createZip([
        indexEntry(),
        { name: '.secrets/auth.json', data: JSON.stringify(AUTH_CONFIG) }
    ]);
    const rename = fs.rename;
    t.mock.method(fs, 'rename', async (from, to) => {
        if (to === path.join(root, '.secrets')) throw Object.assign(new Error('模拟无法写入'), { code: 'EIO' });
        return rename(from, to);
    });
    await assert.rejects(importDataArchive(root, archive, { backupPassword: AUTH_PASSWORD }), { code: 'DATA_ROLLBACK_INCOMPLETE' });
    assert.equal(await fs.readFile(path.join(root, 'data/local.txt'), 'utf8'), '原站内容');
    const backup = (await fs.readdir(root)).find(name => name.startsWith('.travel-secrets-backup-'));
    assert.ok(backup);
    assert.equal(await fs.readFile(path.join(root, backup, 'local.txt'), 'utf8'), '原目录标志');
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('Windows 逐文件清空失败会撤回已落盘的新内容并还原原目录', { skip: process.platform !== 'win32' }, async t => {
    const root = await fixture(t);
    const data = path.join(root, 'data');
    await fs.writeFile(path.join(data, 'local.txt'), '原站内容');
    const rename = fs.rename;
    let moved = 0;
    failCommit(root);
    t.mock.method(fs, 'rename', async (from, to) => {
        if (from === data) throw Object.assign(new Error('模拟占用'), { code: 'EBUSY' });
        if (from.includes('.travel-data-clear-') && to.startsWith(data + path.sep)) moved++;
        return rename(from, to);
    });
    await assert.rejects(clearTravelData(root), /模拟索引提交失败/);
    assert.equal(moved, 1);
    await assert.rejects(fs.stat(path.join(data, 'profile/profile-picture.png')), { code: 'ENOENT' });
    assert.equal(await fs.readFile(path.join(data, 'local.txt'), 'utf8'), '原站内容');
    assert.equal(snapshot(root), '[]');
    assert.deepEqual(await fs.readdir(path.join(root, '.cache/recycle-bin')), []);
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
});

test('解包后再次核对导入授权，失效时保留原数据并清理暂存文件', async t => {
    const root = await fixture(t);
    await fs.mkdir(path.join(root, 'data/profile'), { recursive: true });
    await fs.writeFile(path.join(root, 'data/profile/owner-name.txt'), '当前署名');
    const archive = createZip([
        indexEntry(),
        { name: 'data/profile/owner-name.txt', data: '备份署名' },
        { name: '.secrets/auth.json', data: JSON.stringify(AUTH_CONFIG) }
    ]);
    let checks = 0;
    await assert.rejects(importDataArchive(root, archive, {
        backupPassword: AUTH_PASSWORD,
        authorize() {
            checks += 1;
            if (checks === 2) throw Object.assign(new Error('登录会话已失效'), { status: 401 });
        }
    }), error => error.status === 401);
    assert.equal(checks, 2);
    assert.equal(await fs.readFile(path.join(root, 'data/profile/owner-name.txt'), 'utf8'), '当前署名');
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
});

test('整站清空和导入留存期间文件被改动，保留外部内容并撤销未提交的留存', async t => {
    const root = await fixture(t);
    const source = path.join(root, 'data/note.txt');
    const archive = createZip([indexEntry(), authEntry]);
    const copy = fs.copyFile;
    t.mock.method(fs, 'copyFile', async (from, to, flags) => {
        await copy(from, to, flags);
        if (from === source) await fs.writeFile(source, '复制完成后的新版本');
    });
    for (const operation of [() => clearTravelData(root), () => importDataArchive(root, archive, { authenticatedAuthConfig: AUTH_CONFIG })]) {
        await fs.writeFile(source, '当前内容');
        await assert.rejects(operation(), { status: 409 });
        assert.equal(await fs.readFile(source, 'utf8'), '复制完成后的新版本');
        assert.deepEqual(await fs.readdir(path.join(root, '.cache/recycle-bin')), []);
        assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
    }
});

test('整站清空和导入切换目录时原件被改写，撤回替换并保留外部版本', async t => {
    const root = await fixture(t);
    const current = path.join(root, 'data');
    const source = path.join(current, 'note.txt');
    const archive = createZip([indexEntry(), authEntry]);
    const rename = fs.rename;
    t.mock.method(fs, 'rename', async (from, to) => {
        if (from === current && path.basename(to).startsWith('.travel-data-backup-')) {
            await fs.writeFile(source, '刚写入的新内容');
        }
        return rename(from, to);
    });
    for (const operation of [() => clearTravelData(root), () => importDataArchive(root, archive, { authenticatedAuthConfig: AUTH_CONFIG })]) {
        await fs.writeFile(source, '原件');
        await assert.rejects(operation(), { status: 409 });
        assert.equal(await fs.readFile(source, 'utf8'), '刚写入的新内容');
        assert.deepEqual(await fs.readdir(path.join(root, '.cache/recycle-bin')), []);
        assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
    }
});

test('整站留存期间授权失效会中止清空或导入，保留原站且撤销本次留存', async t => {
    const root = await fixture(t);
    const source = path.join(root, 'data/note.txt');
    await fs.writeFile(source, '当前数据');
    const archive = createZip([indexEntry(), authEntry]);
    const recycle = path.join(root, '.cache/recycle-bin');
    const authorize = async () => {
        const items = await fs.readdir(recycle).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
        if (items.length) throw Object.assign(new Error('会话已失效'), { status: 401 });
    };
    for (const operation of [() => clearTravelData(root, authorize), () => importDataArchive(root, archive, { authorize, authenticatedAuthConfig: AUTH_CONFIG })]) {
        await assert.rejects(operation(), { status: 401 });
        assert.equal(await fs.readFile(source, 'utf8'), '当前数据');
        assert.deepEqual(await fs.readdir(recycle), []);
        assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
    }
});

test('清空全部数据会重建空目录与默认头像并保留认证配置', async t => {
    const root = await fixture(t, 'travel-diary-clear-all-');
    await fs.mkdir(path.join(root, 'data/travel-diary/2026'), { recursive: true });
    await fs.mkdir(path.join(root, 'data/photos/suzhou'), { recursive: true });
    await fs.mkdir(path.join(root, 'data/videos/suzhou'), { recursive: true });
    await fs.mkdir(path.join(root, 'data/profile'), { recursive: true });
    await fs.writeFile(path.join(root, 'data/travel-diary/2026/diary.md'), '# 日记');
    await fs.writeFile(path.join(root, 'data/photos/suzhou/photo.png'), 'photo');
    await fs.writeFile(path.join(root, 'data/videos/suzhou/video.mp4'), 'video');
    await fs.writeFile(path.join(root, 'data/profile/profile-picture.png'), 'custom');
    seed(root, [{ date: '2026-01-01', desc_md: 'data/travel-diary/2026/diary.md', kept: false }]);
    const authBefore = await fs.readFile(path.join(root, '.secrets/auth.json'));

    assert.deepEqual(await clearTravelData(root), { authPreserved: true });
    assert.equal(snapshot(root), '[]');
    for (const directory of ['travel-diary', 'photos', 'videos', 'profile']) {
        assert.equal((await fs.stat(path.join(root, 'data', directory))).isDirectory(), true);
    }
    assert.deepEqual(await fs.readdir(path.join(root, 'data/travel-diary')), []);
    assert.deepEqual(await fs.readdir(path.join(root, 'data/photos')), []);
    assert.deepEqual(await fs.readdir(path.join(root, 'data/videos')), []);
    assert.ok((await fs.stat(path.join(root, 'data/profile/profile-picture.png'))).size > 0);
    assert.deepEqual(await fs.readFile(path.join(root, '.secrets/auth.json')), authBefore);
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
});

test('Windows 中文件仍被页面读取时也能清空全部数据', { skip: process.platform !== 'win32' }, async t => {
    const root = await fixture(t, 'travel-diary-clear-open-file-');
    const photo = path.join(root, 'data/photos/open/photo.png');
    await fs.mkdir(path.dirname(photo), { recursive: true });
    await fs.writeFile(photo, 'photo');
    const handle = await fs.open(photo, 'r');
    t.after(() => handle.close());

    assert.deepEqual(await clearTravelData(root), { authPreserved: true });
    await assert.rejects(fs.access(photo));
    assert.deepEqual(loadRecords(root), []);
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
});

test('拒绝缺少认证配置和包含明文密码的备份，原认证不变', async t => {
    const root = await fixture(t, 'travel-diary-archive-legacy-');
    const archive = createZip([
        indexEntry(),
        { name: 'data/password.json', data: '{"password":"123456"}' }
    ]);
    await assert.rejects(importDataArchive(root, archive, { requireProductionAuth: true }), /不安全的路径/);
    await assert.rejects(importDataArchive(root, createZip([indexEntry()])), /认证配置/);
    await assert.rejects(fs.access(path.join(root, 'data/password.json')));
    assert.equal(JSON.parse(await fs.readFile(path.join(root, '.secrets/auth.json'), 'utf8')).hash, AUTH_CONFIG.hash);
});

test('导入拒绝越界路径、缺失正文及伪造认证路径', async t => {
    const root = await fixture(t, 'travel-diary-archive-invalid-');
    await assert.rejects(importDataArchive(root, createZip([indexEntry(), { name: 'other/file.txt', data: 'x' }])), /不安全的路径/);
    const record = [{ date: '2026-09-11', country: '中国', country_code: 'CN', admin_area: '江苏省', locality: '苏州市', desc_md: 'data/travel-diary/2026/2026-09-11-missing.md', photo_folder: '', photos: [] }];
    await assert.rejects(importDataArchive(root, createZip([indexEntry(record)])), /缺少正文文件/);
    const invalidAuth = await assert.rejects(importDataArchive(root, createZip([
        indexEntry(),
        { name: '.secrets/auth.json', data: '{}' }
    ])), error => error.status === 400);
    assert.equal(invalidAuth, undefined);
    await assert.rejects(importDataArchive(root, createZip([
        indexEntry(),
        { name: '.SECRETS/auth.json', data: JSON.stringify(AUTH_CONFIG) }
    ])), /不安全的路径/);
    assert.equal(snapshot(root), '[]');
});

test('导入保留缺少图片或视频附件的旅行记录并报告缺失引用', async t => {
    const root = await fixture(t, 'travel-diary-archive-missing-media-');
    const record = {
        date: '2026-09-11', country: '中国', country_code: 'CN', admin_area: '江苏省', locality: '苏州市',
        desc_md: 'data/travel-diary/2026/2026-09-11-suzhou.md',
        photo_folder: 'data/photos/suzhou', photos: ['missing.png'],
        video_folder: 'data/videos/suzhou', videos: ['missing.mp4']
    };
    const archive = createZip([
        indexEntry([record]), authEntry,
        { name: record.desc_md, data: '# 苏州\n' }
    ]);

    const result = await importDataArchive(root, archive, { authenticatedAuthConfig: AUTH_CONFIG });

    assert.deepEqual(result, { files: 3, authPreserved: false, missingMediaReferences: 2 });
    assert.deepEqual(loadRecords(root), identifyRecords([record]));
});

test('导入仍拒绝不安全的媒体文件名', async t => {
    const root = await fixture(t, 'travel-diary-archive-invalid-media-name-');
    const record = {
        date: '2026-09-11', country: '中国', country_code: 'CN', admin_area: '江苏省', locality: '苏州市',
        desc_md: 'data/travel-diary/2026/2026-09-11-suzhou.md', photo_folder: '', photos: [],
        video_folder: 'data/videos/suzhou', videos: ['../outside.mp4']
    };
    const archive = createZip([
        indexEntry([record]), authEntry,
        { name: record.desc_md, data: '# 苏州\n' }
    ]);

    await assert.rejects(importDataArchive(root, archive, { authenticatedAuthConfig: AUTH_CONFIG }), /第 1 项视频文件名无效/);
});

test('remote 导入恢复备份中的有效认证配置并拒绝弱配置', async t => {
    const root = await fixture(t, 'travel-diary-archive-weak-auth-');
    const weak = { ...AUTH_CONFIG, policy: { format: 'digits', length: 6, productionReady: false } };
    const archive = createZip([
        indexEntry(),
        { name: '.secrets/auth.json', data: JSON.stringify(weak) }
    ]);
    await assert.rejects(importDataArchive(root, archive, { requireProductionAuth: true }), error => error.status === 400);
    assert.equal(JSON.parse(await fs.readFile(path.join(root, '.secrets/auth.json'), 'utf8')).hash, AUTH_CONFIG.hash);
});

test('备份导入与记录保存使用相同日期校验，支持低年份与世纪闰年', async t => {
    const root = await fixture(t, 'travel-diary-archive-dates-');
    for (const date of ['0004-02-29', '0099-12-31', '2000-02-29']) {
        const record = { date, country: '中国', country_code: 'CN', admin_area: '', locality: '测试',
            desc_md: `data/travel-diary/${date.slice(0, 4)}/${date}-test.md`, photo_folder: '', photos: [] };
        const archive = createZip([
            indexEntry([record]), authEntry,
            { name: record.desc_md, data: '# 测试\n' }
        ]);
        await importDataArchive(root, archive, { authenticatedAuthConfig: AUTH_CONFIG });
        assert.deepEqual(loadRecords(root), identifyRecords([record]));
    }
});

test('导入在写入前拒绝无效字段、路径大小写冲突、文件目录重名及跨平台非法字符', async t => {
    const root = await fixture(t, 'travel-diary-archive-paths-');
    const invalidRecord = [{ date: '2026-02-30', country: '中国', country_code: 'cn', admin_area: '', locality: '苏州市', desc_md: 'data/travel-diary/2026/2026-02-30-suzhou.md', photo_folder: '', photos: [] }];
    await assert.rejects(importDataArchive(root, createZip([
        indexEntry([{ ...invalidRecord[0], date: '2026-02-28' }], 'full', db => db.exec("PRAGMA ignore_check_constraints=ON; UPDATE diary SET date='2026-02-30'")),
        { name: 'data/travel-diary/2026/2026-02-30-suzhou.md', data: '# 苏州' }
    ])), /date 必须是有效/);

    for (const names of [
        ['data/Photos/a.png', 'data/photos/b.png'],
        ['data/file', 'data/file/child'],
        ['data/file/child', 'data/file'],
        ...['<', '>', '"', '|', '?', '*'].map(character => [`data/test${character}.txt`])
    ]) {
        const archive = createZip([
            indexEntry(),
            ...names.map(name => ({ name, data: 'x' }))
        ]);
        await assert.rejects(importDataArchive(root, archive, { authenticatedAuthConfig: AUTH_CONFIG }), error => error.status === 400);
        assert.equal(snapshot(root), '[]');
    }
});

test('数据备份包含认证配置，便于完整恢复部署', async t => {
    const root = await fixture(t, 'travel-diary-static-backup-');
    const outputFile = path.join(root, '_site/travel-diary-data.zip');
    const result = await writeDataBackup(root, outputFile);
    const archive = await fs.readFile(outputFile);
    assert.equal(result.bytes, archive.length);
    assert.deepEqual((await readZip(archive)).map(entry => entry.name), ['diary.sqlite', '.secrets/auth.json']);
});

test('命令行备份拒绝覆盖数据、认证及缓存目录，失败后不留锁或临时文件', async t => {
    const root = await fixture(t);
    for (const destination of ['data/travel_data.json', 'data/backup.zip', '.secrets/auth.json', '.secrets/backup.zip', '.cache/new/backup.zip']) {
        await assert.rejects(writeDataBackup(root, path.join(root, destination)), /备份/);
    }
    await fs.symlink(path.join(root, 'data'), path.join(root, 'data-alias'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(writeDataBackup(root, path.join(root, 'data-alias/nested/backup.zip')), /备份/);
    assert.equal(snapshot(root), '[]');
    const blockedOutput = path.join(root, 'blocked.zip');
    await fs.mkdir(blockedOutput);
    await assert.rejects(writeDataBackup(root, blockedOutput));
    assert.equal((await fs.readdir(root)).some(name => name.endsWith('.tmp') || name === '.travel-data.lock'), false);
    await writeDataBackup(root, path.join(root, 'dist/backup.zip'));
    await writeDataBackup(root, path.join(root, 'dist/backup.zip'));
    assert.ok((await fs.stat(path.join(root, 'dist/backup.zip'))).size > 0);
});

test('备份目标所在文件系统的根目录不可用时立即返回原始错误', async t => {
    const root = path.parse(os.tmpdir()).root;
    const missing = Object.assign(new Error('备份卷不可用'), { code: 'ENOENT' });
    const visited = new Set();
    t.mock.method(fs, 'realpath', async directory => {
        assert.ok(!visited.has(directory), '同一父目录最多访问一次');
        visited.add(directory);
        throw missing;
    });
    await assert.rejects(resolveBackupDirectory(path.join(root, 'backup')), error => error === missing);
    assert.ok(visited.has(root));
});
