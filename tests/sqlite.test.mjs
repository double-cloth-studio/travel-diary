import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loadRecords, withDatabase, changeRecords, replaceRecords, revision, checkDatabase } from '../js/database.js';
import { ensureDataStructure, listenWithRetries, stopServer } from '../js/server.js';
import { acquireDataLock } from '../js/data-lock.js';
import { deleteRecord, saveProfile } from '../js/record-write.js';
import { failCommit } from './helpers/database.mjs';
import { captureRecycle, readRecycleBin } from '../js/recycle-bin.js';
import { exportDataArchive, importDataArchive } from '../js/data-archive.js';
import { exportDatabase, inspectDatabase } from '../js/archive-database.js';
import { createZipBlob, readZipSource } from '../js/zip-stream.mjs';
import { authEntry, indexEntry, readBackupRecords } from './helpers/backup.mjs';
import { readBackupState } from '../js/record-inventory.js';
import { backupBundle, restoreBundle } from '../scripts/deployment-backup.js';
import { installAuth } from './helpers/auth.mjs';

const run = promisify(execFile);
const records = ['b', 'a'].map(letter => ({
    record_id: 'r-' + letter.repeat(32), date: '2026-05-06', trip_id: 'trip', country: '中国', country_code: 'CN',
    locality: '苏州', desc_md: `data/travel-diary/2026/2026-05-06-${letter}.md`,
    photo_folder: 'data/photos/lake', photos: ['1.jpg', '2.jpg'],
    video_folder: 'data/videos/lake', videos: ['1.mp4'],
    media_order: ['photo:2.jpg', 'video:1.mp4', 'photo:1.jpg'], admin_area: letter
}));
const baseline = { confirmedAt: '2026-05-06T00:00:00.000Z', records: { [records[0].record_id]: 'f'.repeat(64) } };

async function fixture(t) {
    const base = await fs.mkdtemp(path.join(tmpdir(), 'travel-sqlite-'));
    t.after(() => fs.rm(base, { recursive: true, force: true }));
    const root = path.join(base, 'site');
    await fs.mkdir(root);
    const put = async (name, data) => {
        const file = path.join(root, name);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, data);
    };
    return { base, root, put };
}

async function sampleSite(t) {
    const site = await fixture(t);
    const { root, put } = site;
    await ensureDataStructure(root);
    await installAuth(root);
    replaceRecords(root, records);
    for (const record of records) await put(record.desc_md, '\uFEFF# 正文\r\n\r\n旅途\r\n');
    const bytes = Buffer.from([0, 255, 128, 1]);
    for (const name of ['photos/lake/1.jpg', 'photos/lake/2.jpg', 'videos/lake/1.mp4']) await put('data/' + name, bytes);
    withDatabase(root, db => {
        db.prepare("UPDATE media SET size=4,version='1:1:4:0:0:0',sha256=?").run(createHash('sha256').update(bytes).digest('hex'));
        db.prepare('INSERT INTO backed_up VALUES(?,?)').run(records[0].record_id, 'f'.repeat(64));
        db.prepare('UPDATE state SET confirmed_at=?').run(baseline.confirmedAt);
    });
    await captureRecycle(root, { kind: 'snapshot', title: '不应进入网页包的秘密历史' });
    return site;
}

test('连续同字段日记单独保留扩展属性、空列表和重复引用，逐篇校验缺失字段和混排空位', async t => {
    const { root } = await fixture(t);
    await ensureDataStructure(root);
    const repeated = records.map((record, index) => ({
        ...record, photos: ['1.jpg', '1.jpg'], videos: [], media_order: ['photo:1.jpg', 'photo:1.jpg'],
        checked: index === 0, rating: index, comment: index ? null : '湖畔'
    }));
    replaceRecords(root, repeated);
    assert.equal(JSON.stringify(loadRecords(root)), JSON.stringify(repeated));
    assert.deepEqual(loadRecords(root, 'WHERE record_id=?', [repeated[1].record_id]), repeated.slice(1));
    withDatabase(root, db => db.prepare('UPDATE diary SET locality_type=? WHERE record_id=?').run('市', repeated[1].record_id));
    assert.throws(() => loadRecords(root), /日记字段或附件顺序无效/);
    withDatabase(root, db => {
        db.exec('UPDATE diary SET locality_type=NULL');
        db.prepare('UPDATE attachment SET mixed=2 WHERE record_id=? AND mixed=1').run(repeated[1].record_id);
    });
    assert.throws(() => loadRecords(root), /日记字段或附件顺序无效/);
});

test('导出库仅从运行库读取已提交快照，复制失败时连同结构与用途标识回滚', async t => {
    const { base, root } = await sampleSite(t);
    const selection = path.join(base, 'selection.sqlite');
    withDatabase(root, db => {
        db.exec("BEGIN IMMEDIATE; UPDATE diary SET locality='未提交'");
        try {
            exportDatabase(root, selection, [records[0].desc_md]);
            assert.deepEqual(inspectDatabase(selection, 'selection').records, [records[0]]);
        } finally { db.exec('ROLLBACK'); }
    });
    assert.deepEqual(loadRecords(root), records);
    // 合成损坏的来源，使新库在已经复制日记、开始复制媒体时失败。
    withDatabase(root, db => db.exec('DROP TABLE attachment'));
    const failed = path.join(base, 'failed.sqlite');
    assert.throws(() => exportDatabase(root, failed, null), /no such table: origin\.attachment/);
    assert.throws(() => inspectDatabase(failed, 'full'), { status: 400 });
});

test('网页全量及增量只含白名单，保留同日、混排和共享关系，独立库无删除残留与备份状态', async t => {
    const { root, put } = await sampleSite(t);
    await put('data/photos/lake/private.jpg', '未引用');
    await put('data/profile/private.txt', '私密资料');
    await put('data/travel-diary/old.md', '已删除');
    for (const paths of [null, [records[1].desc_md]]) {
        const archive = await exportDataArchive(root, paths);
        const parts = [];
        try { for await (const part of archive.stream) parts.push(part); } finally { await archive.release(); }
        const bytes = Buffer.concat(parts);
        const entries = await readZipSource(bytes);
        assert.deepEqual(await readBackupRecords(entries), paths ? records.slice(1) : records);
        assert.equal(entries.filter(entry => entry.name.endsWith('1.jpg')).length, 1);
        assert.equal(entries.some(entry => /private|old\.md|\.cache/.test(entry.name)), false);
        for (const key of ['不应进入网页包的秘密历史','recycle_batch','file_operation','backed_up','signature','f'.repeat(64)]) {
            assert.equal(bytes.includes(key), false);
        }
    }
    assert.deepEqual(await readBackupState(root), baseline);
    withDatabase(root, db => {
        assert.equal(db.prepare('SELECT count(*) AS n FROM attachment').get().n, 6);
        assert.equal(db.prepare('SELECT count(*) AS n FROM media').get().n, 3);
        assert.throws(() => db.exec('DELETE FROM media'), /FOREIGN KEY/);
    });
});

test('拒绝篡改版本、触发器、视图、无效外键、错位关联与旧索引，保留站点和原文件', async t => {
    const { root } = await sampleSite(t);
    const original = await fs.readFile(path.join(root, records[0].desc_md));
    for (const sql of ['PRAGMA user_version=999','PRAGMA application_id=0',
        'CREATE TRIGGER hidden AFTER INSERT ON diary BEGIN DELETE FROM diary; END',
        'CREATE VIEW hidden AS SELECT * FROM diary',
        'PRAGMA foreign_keys=OFF; DELETE FROM media',
        "UPDATE diary SET photo_folder='data/photos/other'", 'UPDATE attachment SET position=22 WHERE position=0',
        "UPDATE diary SET field_names='date,desc_md,record_id,__proto__'"]) {
        const index = indexEntry(records, 'full', db => db.exec(sql));
        await assert.rejects(importDataArchive(root, await createZipBlob([index, authEntry])), { status: 400 });
    }
    await assert.rejects(importDataArchive(root, await createZipBlob([{ name: 'data/travel_data.json', data: '[]' }])), /SQLite/);
    assert.deepEqual(loadRecords(root), records);
    assert.deepEqual(await fs.readFile(path.join(root, records[0].desc_md)), original);
    assert.deepEqual((await readRecycleBin(root)).items[0].displayRecords, records);
    assert.equal((await fs.readdir(root)).some(name => name.startsWith('.travel-')), false);
});

test('写锁阻止并发运维备份，版本冲突与外键或唯一路径错误保持原事务', async t => {
    const { root, base } = await fixture(t);
    await ensureDataStructure(root);
    const release = await acquireDataLock(root);
    try {
        await assert.rejects(backupBundle(root, path.join(base, 'backup')), { status: 409 });
        await assert.rejects(ensureDataStructure(root), { status: 409 });
    } finally { await release(); }
    const old = revision(root);
    replaceRecords(root, records);
    assert.throws(() => changeRecords(root, [records[0].desc_md], null, old), { status: 409 });
    assert.throws(() => replaceRecords(root, [records[0], { ...records[1], desc_md: records[0].desc_md }]), /UNIQUE/);
    assert.deepEqual(loadRecords(root), records);
    assert.equal(revision(root), old + 1);
});

for (const committed of [false, true]) test(`子进程在 SQLite 提交${committed ? '后' : '前'}退出，重启幂等恢复正文和元数据`, async t => {
    const { root, put } = await fixture(t);
    await ensureDataStructure(root);
    replaceRecords(root, records);
    await put(records[0].desc_md, '旧正文');
    await run(process.execPath, ['-e', `
        const root = process.argv[1];
        const fs = require('node:fs/promises');
        const journal = require('./js/file-journal.js');
        const database = require('./js/database.js');
        (async () => {
            const release = await require('./js/data-lock.js').acquireDataLock(root);
            const old = database.loadRecords(root)[0];
            const file = require('node:path').join(root, old.desc_md);
            await journal.move(root, file, file + '.bak');
            await fs.writeFile(file, '新正文', { flag: 'wx' });
            await journal.created(root, file);
            if (${committed}) database.changeRecords(root, [old.desc_md], { ...old, locality: '新地点' });
            process.exit(0);
        })();
    `, root]);
    for (let i = 0; i < 2; i++) {
        await ensureDataStructure(root);
        assert.equal(await fs.readFile(path.join(root, records[0].desc_md), 'utf8'), committed ? '新正文' : '旧正文');
        assert.equal(loadRecords(root)[0].locality, committed ? '新地点' : '苏州');
        assert.equal(withDatabase(root, db => db.prepare('SELECT count(*) AS n FROM file_operation').get().n), 0);
    }
});

test('批量删除撤回中断时禁止继续写入，重启只还原尚未归位的原件', async t => {
    const { root } = await sampleSite(t);
    const name = path.join(root, records[1].desc_md);
    const rename = fs.rename;
    const fault = t.mock.method(fs, 'rename', async (from, to) => {
        if (from.endsWith('.bak') && to === name) throw new Error('模拟正文被占用');
        return rename(from, to);
    });
    let checks = 0;
    await assert.rejects(deleteRecord(root, { paths: records.map(record => record.desc_md) }, () => {
        if (++checks === 2) throw new Error('模拟授权失效');
    }), { code: 'DATA_ROLLBACK_INCOMPLETE' });
    fault.mock.restore();
    await assert.rejects(fs.stat(name), { code: 'ENOENT' });
    await assert.rejects(acquireDataLock(root), { status: 409 });
    await ensureDataStructure(root);
    assert.deepEqual(loadRecords(root), records);
    for (const record of records) {
        assert.equal(await fs.readFile(path.join(root, record.desc_md), 'utf8'), '\uFEFF# 正文\r\n\r\n旅途\r\n');
    }
    assert.deepEqual(await fs.readFile(path.join(root, 'data/photos/lake/1.jpg')), Buffer.from([0, 255, 128, 1]));
    assert.deepEqual(await readBackupState(root), baseline);
    await (await acquireDataLock(root))();
});

test('署名替换后提交与回滚均失败，重启逆序撤回替换并隔离新文件', async t => {
    const { root, put } = await fixture(t);
    await ensureDataStructure(root);
    const name = 'data/profile/owner-name.txt';
    const file = path.join(root, name);
    await put(name, '旧署名');
    const reset = failCommit(root);
    const rename = fs.rename;
    const fault = t.mock.method(fs, 'rename', async (from, to) => {
        if (from.endsWith('.bak') && to === file) throw new Error('模拟署名还原失败');
        return rename(from, to);
    });
    await assert.rejects(saveProfile(root, { name: '新署名' }), { code: 'DATA_ROLLBACK_INCOMPLETE' });
    fault.mock.restore();
    reset();
    assert.equal(await fs.readFile(file, 'utf8'), '新署名');
    await assert.rejects(acquireDataLock(root), { status: 409 });
    await ensureDataStructure(root);
    assert.equal(await fs.readFile(file, 'utf8'), '旧署名');
    assert.deepEqual((await fs.readdir(path.dirname(file))).sort(), ['owner-name.txt', 'profile-picture.png']);
    const recovered = (await fs.readdir(path.join(root, '.diary'))).find(name => name.startsWith('recovered-'));
    const directory = path.join(root, '.diary', recovered);
    const [saved] = await fs.readdir(directory);
    assert.equal((await fs.readFile(path.join(directory, saved), 'utf8')).trim(), '新署名');
    await saveProfile(root, { name: '重试成功' });
    assert.equal(await fs.readFile(file, 'utf8'), '重试成功');
});

test('恢复途中第二次中断，只继续余下的撤回步骤', async t => {
    const { base, root: site, put } = await fixture(t);
    // 用目录别名复现 Windows 临时路径与启动时解析出的真实路径不同的情况。
    const root = path.join(base, 'alias');
    await fs.symlink(site, root, process.platform === 'win32' ? 'junction' : 'dir');
    await ensureDataStructure(root);
    const name = 'data/profile/owner-name.txt';
    await put(name, '旧署名');
    const file = path.join(root, name);
    await run(process.execPath, ['-e', `
        const [root, file] = process.argv.slice(1);
        const journal = require('./js/file-journal.js');
        (async () => {
            await require('./js/data-lock.js').acquireDataLock(root);
            await journal.move(root, file, file + '.bak');
            await require('node:fs/promises').writeFile(file, '新署名');
            await journal.created(root, file);
            process.exit(0);
        })();
    `, root, file]);
    const restoreFile = path.join(await fs.realpath(root), name);
    const rename = fs.rename;
    const fault = t.mock.method(fs, 'rename', async (from, to) => {
        if (from === restoreFile + '.bak' && to === restoreFile) throw new Error('恢复中断');
        return rename(from, to);
    });
    await assert.rejects(ensureDataStructure(root), /恢复中断/);
    fault.mock.restore();
    await assert.rejects(fs.stat(file), { code: 'ENOENT' });
    assert.equal(await fs.readFile(file + '.bak', 'utf8'), '旧署名');
    assert.equal(withDatabase(root, db => db.prepare('SELECT count(*) AS n FROM file_operation').get().n), 1);
    await ensureDataStructure(root);
    assert.equal(await fs.readFile(file, 'utf8'), '旧署名');
    assert.equal(withDatabase(root, db => db.prepare('SELECT count(*) AS n FROM file_operation').get().n), 0);
});

test('启动拒绝未来版本、丢失的数据库和辅助文件链接，保留原件并释放锁', async t => {
    const { root, base } = await fixture(t);
    await ensureDataStructure(root);
    replaceRecords(root, records);
    const file = path.join(root, '.diary/diary.sqlite');
    withDatabase(root, db => db.exec('PRAGMA user_version=999'));
    const original = await fs.readFile(file);
    await assert.rejects(ensureDataStructure(root), /版本不兼容/);
    assert.deepEqual(await fs.readFile(file), original);
    const backup = path.join(base, 'saved.sqlite');
    await fs.rename(file, backup);
    await assert.rejects(ensureDataStructure(root), /数据库缺失/);
    await assert.rejects(fs.stat(file), { code: 'ENOENT' });
    await fs.rename(backup, file);
    const other = path.join(base, 'other');
    await fs.writeFile(other, '外部文件');
    await fs.link(other, file + '-wal');
    await assert.rejects(ensureDataStructure(root), /独立普通文件/);
    assert.equal(await fs.readFile(other, 'utf8'), '外部文件');
    assert.deepEqual(await fs.readFile(file), original);
    await assert.rejects(fs.stat(path.join(root, '.travel-data.lock')), { code: 'ENOENT' });
});

test('公开只读接口保留阅读功能，索引和数据库辅助文件、别名及 Range 全部拒绝', async t => {
    const { root, put } = await fixture(t);
    const { server } = await listenWithRetries(root, 0, false);
    t.after(() => stopServer(server));
    replaceRecords(root, records);
    const url = 'http://127.0.0.1:' + server.address().port;
    const result = await fetch(url + '/api/diary?refresh=1');
    assert.deepEqual(await result.json(), records);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(url + '/api/diary', { method: 'POST' })).status, 405);
    await put('data/test.SQLITE-shm', 'private');
    await fs.link(path.join(root, '.diary/diary.sqlite'), path.join(root, 'alias.txt'));
    for (const name of ['alias.txt', '.diary/diary.sqlite', '%2ediary/diary.sqlite-wal', 'data/travel_data.json',
        'data/test.SQLITE-shm', 'anything.db-journal', 'db.sqlite3']) {
        for (const method of ['GET', 'HEAD']) {
            assert.equal((await fetch(url + '/' + name, { method, headers: { Range: 'bytes=0-9' } })).status, 403);
        }
    }
    assert.equal((await fetch(url + '/readyz')).status, 503);
    await fs.unlink(path.join(root, 'alias.txt'));
    assert.equal((await fetch(url + '/readyz')).status, 200);
});

test('从含旧程序的运行卷迁入空站并用恢复前快照回退，不复制配置、程序或派生缓存', async t => {
    const { root, base, put } = await sampleSite(t);
    const files = ['index.html', 'js/app.js', 'assets/catalogs/countries.json', 'scripts/old.js',
        '.cache/fonts/old.woff2', '.cache/media-previews/old.jpg', 'travel-diary.config.local.json'];
    for (const name of files) await put(name, '旧卷副本');
    await put('data/photos/lake/unused.jpg', '未引用原件');
    const target = path.join(base, 'new');
    await fs.mkdir(target);
    await ensureDataStructure(target);
    await installAuth(target);
    const bundle = await backupBundle(root, path.join(base, 'transfer'));
    const previous = path.join(base, 'before-transfer');
    await restoreBundle(target, bundle, { confirm: true, backupDirectory: previous });
    await ensureDataStructure(target);
    for (const name of files) {
        await assert.rejects(fs.stat(path.join(target, name)), { code: 'ENOENT' });
        assert.equal(await fs.readFile(path.join(root, name), 'utf8'), '旧卷副本');
    }
    assert.deepEqual(loadRecords(target), records);
    assert.deepEqual(await readBackupState(target), baseline);
    assert.equal(checkDatabase(target), 2);
    assert.deepEqual((await readRecycleBin(target)).items[0].displayRecords, records);
    for (const name of ['data/photos/lake/unused.jpg', 'data/videos/lake/1.mp4', '.secrets/auth.json', records[0].desc_md]) {
        assert.deepEqual(await fs.readFile(path.join(target, name)), await fs.readFile(path.join(root, name)));
    }
    await restoreBundle(target, previous, { confirm: true, backupDirectory: path.join(base, 'before-revert') });
    assert.equal(checkDatabase(target), 0);
    assert.equal(checkDatabase(root), 2);
});

test('运维包使用原生数据库快照，恢复记录、关联、回收站与比较基准', async t => {
    const { root, base } = await sampleSite(t);
    const backup = await backupBundle(root, path.join(base, 'bundle'));
    replaceRecords(root, []);
    const { rollback } = await restoreBundle(root, backup, { confirm: true, backupDirectory: path.join(base, 'previous') });
    assert.deepEqual(loadRecords(rollback), []);
    assert.equal(checkDatabase(rollback), 0);
    assert.deepEqual(loadRecords(root), records);
    assert.deepEqual(await readBackupState(root), baseline);
    assert.equal(checkDatabase(root), 2);
    assert.deepEqual((await readRecycleBin(root)).items[0].displayRecords, records);
    assert.equal(withDatabase(root, db => db.prepare('SELECT sha256 FROM media LIMIT 1').get().sha256),
        createHash('sha256').update(Buffer.from([0, 255, 128, 1])).digest('hex'));
    assert.equal((await fs.readdir(path.join(root, 'data'))).includes('travel_data.json'), false);
});
