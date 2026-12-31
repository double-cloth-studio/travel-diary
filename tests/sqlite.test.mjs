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
import { snapshot, compare } from '../scripts/migration-files.js';
import { migrate } from '../scripts/migrate-sqlite.js';
import { readBackupState } from '../js/record-inventory.js';
import { backupBundle, restoreBundle } from '../scripts/deployment-backup.js';
import { installAuth } from './helpers/auth.mjs';

const run = promisify(execFile);
const command = (...args) => run(process.execPath, ['scripts/migrate-sqlite.js', ...args]);
const records = ['b', 'a'].map(letter => ({
    record_id: 'r-' + letter.repeat(32), date: '2026-05-06', trip_id: 'trip', country: '中国', country_code: 'CN',
    locality: '苏州', desc_md: `data/travel-diary/2026/2026-05-06-${letter}.md`,
    photo_folder: 'data/photos/lake', photos: ['1.jpg', '2.jpg'],
    video_folder: 'data/videos/lake', videos: ['1.mp4'],
    media_order: ['photo:2.jpg', 'video:1.mp4', 'photo:1.jpg'], custom: { key: letter }
}));
const baseline = { confirmedAt: '2026-05-06', records: { [records[0].record_id]: 'f'.repeat(64) } };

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

async function legacySite(t) {
    const site = await fixture(t);
    const { root, put } = site;
    await installAuth(root);
    await put('data/travel_data.json', JSON.stringify(records));
    await put('.cache/media-index.json', '{"version":1,"files":[]}');
    await put('.cache/backup-state.json', JSON.stringify(baseline));
    await put('.cache/record-signatures.json', '{"version":1,"files":[]}');
    await put('data/profile/owner-name.txt', '测试');
    for (const record of records) await put(record.desc_md, '\uFEFF# 正文\r\n\r\n旅途\r\n');
    for (const name of ['photos/lake/1.jpg', 'photos/lake/2.jpg', 'videos/lake/1.mp4']) {
        await put('data/' + name, Buffer.from([0, 255, 128, 1]));
    }
    const batch = '.cache/recycle-bin/' + 'a'.repeat(32);
    await put(batch + '/manifest.json', JSON.stringify({ kind: 'snapshot', files: [{ path: 'data/travel_data.json' }] }));
    await put(batch + '/data/travel_data.json', JSON.stringify(records));
    return site;
}

test('迁移先验副本，完整保留同日顺序、混排、共享文件、备份状态与回收快照，重复执行无副作用', async t => {
    const { root, base } = await legacySite(t);
    const backup = path.join(base, 'backup');
    const before = await snapshot(root);
    await assert.rejects(ensureDataStructure(root), /旧日记索引/);
    await command('--dir', root, backup);
    await command('--dir', root, backup);
    await command('--dir', backup, '--verify');
    const copy = path.join(base, 'restored');
    await command('--dir', backup, '--restore-copy', copy);
    compare(before, await snapshot(copy));
    assert.deepEqual(loadRecords(root), records);
    assert.deepEqual(await readBackupState(root), baseline);
    assert.equal(checkDatabase(root), 2);
    withDatabase(root, db => {
        assert.equal(db.prepare('SELECT count(*) AS n FROM attachment').get().n, 6);
        assert.equal(db.prepare('SELECT count(*) AS n FROM media').get().n, 3);
        assert.equal(db.prepare('SELECT sha256 FROM media LIMIT 1').get().sha256,
            createHash('sha256').update(Buffer.from([0, 255, 128, 1])).digest('hex'));
        assert.throws(() => db.exec('DELETE FROM media'), /FOREIGN KEY/);
    });
    const { readRecycleBin } = await import('../js/recycle-bin.js');
    assert.deepEqual((await readRecycleBin(root)).items[0].displayRecords, records);
    assert.deepEqual((await fs.readdir(root, { recursive: true })).filter(name => /travel_data|media-index|backup-state|record-signatures/.test(name)), []);
    await fs.appendFile(path.join(backup, 'original', records[0].desc_md), '损坏');
    await assert.rejects(command('--dir', backup, '--verify'));
});

test('迁移拒绝缺件和损坏源，移出旧索引途中失败还原全部文件', async t => {
    const { root, base } = await legacySite(t);
    const directory = path.join(base, 'backup');
    await fs.mkdir(directory);
    const manifest = await snapshot(root, path.join(directory, 'original'));
    const rename = fs.rename;
    const fault = t.mock.method(fs, 'rename', async (from, to) => {
        if (from === path.join(root, '.cache/media-index.json')) throw new Error('模拟迁移中断');
        return rename(from, to);
    });
    await assert.rejects(migrate(root, directory, manifest), /模拟迁移中断/);
    fault.mock.restore();
    compare(manifest, await snapshot(root));
    await assert.rejects(fs.stat(path.join(root, '.diary')), { code: 'ENOENT' });
    await fs.unlink(path.join(root, records[1].desc_md));
    await assert.rejects(migrate(root, directory, manifest), /不一致/);
    await assert.rejects(migrate(root, directory, await snapshot(root)), /缺少正文/);
    await assert.rejects(fs.stat(path.join(root, '.diary')), { code: 'ENOENT' });
});

test('写锁阻止并发迁移，版本冲突与外键或唯一路径错误保持原事务', async t => {
    const { root, base } = await fixture(t);
    await ensureDataStructure(root);
    const release = await acquireDataLock(root);
    try {
        await assert.rejects(command('--dir', root, path.join(base, 'backup')));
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

test('恢复途中第二次中断，只继续余下的撤回步骤', async t => {
    const { root, put } = await fixture(t);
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
    const rename = fs.rename;
    const fault = t.mock.method(fs, 'rename', async (from, to) => {
        if (to === file) throw new Error('恢复中断');
        return rename(from, to);
    });
    await assert.rejects(ensureDataStructure(root), /恢复中断/);
    fault.mock.restore();
    assert.equal(withDatabase(root, db => db.prepare('SELECT count(*) AS n FROM file_operation').get().n), 1);
    await ensureDataStructure(root);
    assert.equal(await fs.readFile(file, 'utf8'), '旧署名');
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

test('运维包重建记录、关联及比较基准，数据库文件不进入 ZIP', async t => {
    const { root, base } = await legacySite(t);
    await command('--dir', root, path.join(base, 'offline'));
    const backup = await backupBundle(root, path.join(base, 'bundle'));
    replaceRecords(root, []);
    const { rollback } = await restoreBundle(root, backup, { confirm: true, backupDirectory: path.join(base, 'previous') });
    assert.deepEqual(loadRecords(rollback), []);
    assert.equal(checkDatabase(rollback), 0);
    assert.deepEqual(loadRecords(root), records);
    assert.deepEqual(await readBackupState(root), baseline);
    assert.equal(checkDatabase(root), 2);
    assert.equal((await fs.readdir(path.join(root, 'data'))).includes('travel_data.json'), false);
});
