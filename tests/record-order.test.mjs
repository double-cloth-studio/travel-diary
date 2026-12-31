import { loadRecords, seed, withDatabase } from './helpers/database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sortRecords, serializeRecords } from '../js/record-order.js';
import { ensureDataStructure } from '../js/server.js';
import { sortTravelData } from '../js/sort-travel-data.js';
import { acquireDataLock } from '../js/data-archive.js';

test('重复释放旧锁不能中断下一次写入的互斥保护', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-data-lock-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const previous = await acquireDataLock(root);
    await previous();
    const release = await acquireDataLock(root);
    try {
        await previous();
        await assert.rejects(acquireDataLock(root), { status: 409 });
    } finally { await release(); }
    assert.deepEqual(await readdir(root), []);
});

test('维护检查不改数据库，重建索引保留同日、字段及附件顺序，重复执行不改内容', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-sort-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const records = [
        { date: '2026-01-01', photos: ['b.jpg', 'a.jpg'], photo_folder: 'data/photos/a', custom: true },
        { date: '2024-01-01', title: '第一篇' },
        { date: '2024-01-01', title: '第二篇' }
    ].map((record, i) => ({ ...record, desc_md: `data/travel-diary/${record.date.slice(0, 4)}/${i}.md` }));
    seed(root, records);
    const file = path.join(root, '.diary/diary.sqlite');
    const original = await readFile(file);
    assert.deepEqual(await sortTravelData(root, { check: true }), { changed: false, count: 3 });
    assert.deepEqual(await readFile(file), original);
    for (const check of [false, false, true]) {
        assert.deepEqual(await sortTravelData(root, { check }), { changed: false, count: 3 });
        assert.deepEqual(loadRecords(root), [records[1], records[2], records[0]]);
    }
    assert.deepEqual(await readdir(root), ['.diary']);
});

test('无效索引拒绝覆盖并释放锁，已有数据锁时拒绝排序', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-sort-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, '.diary'));
    const file = path.join(root, '.diary/diary.sqlite');
    for (const source of ['{', '{}', '[null]', '[{"date":"2026-02-30"}]']) {
        await writeFile(file, source);
        await assert.rejects(sortTravelData(root));
        assert.equal(await readFile(file, 'utf8'), source);
        assert.deepEqual(await readdir(root), ['.diary']);
    }
    await rm(file);
    await rm(path.dirname(file), { recursive: true });
    seed(root);
    const release = await acquireDataLock(root);
    try {
        await assert.rejects(sortTravelData(root), /另一项数据操作正在进行/);
        assert.deepEqual(loadRecords(root), []);
    } finally {
        await release();
    }
    assert.deepEqual(await sortTravelData(root), { changed: false, count: 0 });
});

test('索引按日期升序排列，同日稳定且不修改输入或附件顺序', () => {
    const records = [
        { date: '2026-01-01', photos: ['b.jpg', 'a.jpg'] },
        { date: '2024-12-31', title: '第一篇' },
        { date: '2024-12-31', title: '第二篇' }
    ];
    const original = structuredClone(records);
    assert.deepEqual(sortRecords(records), [records[1], records[2], records[0]]);
    assert.deepEqual(records, original);
    assert.deepEqual(JSON.parse(serializeRecords(records)), [records[1], records[2], records[0]]);
});

test('启动后仍按日期排序，再次启动不改数据库', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-order-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await ensureDataStructure(root);
    const records = [{ date: '2026-01-01', desc_md: 'data/travel-diary/2026/a.md' },
        { date: '2024-01-01', desc_md: 'data/travel-diary/2024/b.md' }];
    seed(root, records);
    const file = path.join(root, '.diary/diary.sqlite');
    const original = await readFile(file);
    await ensureDataStructure(root);
    assert.deepEqual(loadRecords(root), records.toReversed());
    assert.deepEqual(await readFile(file), original);
    withDatabase(root, db => db.exec('PRAGMA user_version=999'));
    await assert.rejects(ensureDataStructure(root), /版本不兼容/);
});

test('启动拒绝并存的旧索引，保留原文件并释放数据锁', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-startup-order-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await ensureDataStructure(root);
    const file = path.join(root, 'data/travel_data.json');
    for (const source of ['{}', '[null]', '[{"date":"2026-02-30"}]', '[{"date":"2024-01-01"},{}]']) {
        await writeFile(file, source);
        await assert.rejects(ensureDataStructure(root), /旧日记索引/);
        assert.equal(await readFile(file, 'utf8'), source);
        assert.equal((await readdir(root)).includes('.travel-data.lock'), false);
        assert.deepEqual(await readdir(path.join(root, 'data')), ['photos', 'profile', 'travel-diary', 'travel_data.json', 'videos']);
    }
});
