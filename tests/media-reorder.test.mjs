import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

const { moveMediaGroup, selectedMediaGroups, mediaDragKeys, mediaDropTarget, mediaScrollStep, restoreMediaItems, sameEditorTarget, syncMediaRows } = await loadBrowserModule(
    new URL('../js/record-editor.js', import.meta.url),
    '\nexport { moveMediaGroup, selectedMediaGroups, mediaDragKeys, mediaDropTarget, mediaScrollStep, restoreMediaItems, sameEditorTarget, syncMediaRows };'
);

test('附件列表仅移动顺序变化的行，仅增减对应行的尺寸观察', () => {
    const changes = [];
    const list = {
        children: [],
        replaceChildren(...rows) {
            changes.push('替换');
            this.children = rows;
            for (const row of rows) row.parentNode = this;
        },
        insertBefore(row, before) {
            changes.push('插入' + row.id);
            if (row.parentNode) row.remove();
            row.parentNode = this;
            this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, row);
        }
    };
    const observer = {
        observe(row) { changes.push('观察' + row.id); },
        unobserve(row) { changes.push('取消' + row.id); }
    };
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(id => ({
        id, remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; }
    }));
    syncMediaRows(list, [a, b, c], observer);
    assert.deepEqual(changes, ['替换', '观察a', '观察b', '观察c']);
    changes.length = 0;
    syncMediaRows(list, [a, b, c], observer);
    assert.deepEqual(changes, []);
    syncMediaRows(list, [c, b, d], observer);
    assert.deepEqual(list.children, [c, b, d]);
    assert.deepEqual(changes, ['取消a', '插入c', '观察d', '插入d']);
    changes.length = 0;
    syncMediaRows(list, [], observer);
    assert.deepEqual(changes, ['取消c', '取消b', '取消d', '替换']);
});

test('只有固定标识和路径都相同的日记可以沿用编辑窗口里的草稿', () => {
    const record = { desc_md: 'data/travel-diary/2026/a.md', record_id: 'r-' + 'a'.repeat(32) };
    assert.ok(sameEditorTarget(null, null));
    assert.ok(!sameEditorTarget(record, null));
    assert.ok(sameEditorTarget(record, { ...record, title: '标题' }));
    assert.ok(!sameEditorTarget(record, { ...record, record_id: 'r-' + 'b'.repeat(32) }));
    assert.ok(!sameEditorTarget(record, { ...record, desc_md: 'data/travel-diary/2026/b.md' }));
});

test('恢复交错附件时保留其他待恢复项的位置，同名上传仍按选择次序分配文件名', () => {
    const photo = { key: 'photo:1', name: 'day.jpg' };
    const video = { key: 'video:2', name: 'night.mp4' };
    const first = { key: 'upload:a', upload: { name: 'day.jpg', sequence: 1 } };
    const second = { key: 'upload:b', upload: { name: 'day.jpg', sequence: 2 } };
    const order = [second.key, video.key, photo.key, first.key];
    const part = restoreMediaItems(order, [photo], [first, second]);
    assert.deepEqual(part.items, [second, photo, first]);
    assert.deepEqual(part.uploads, [first.upload, second.upload]);
    const full = restoreMediaItems(order, part.items, [video]);
    assert.deepEqual(full.items, [second, video, photo, first]);
    assert.deepEqual(full.uploads, part.uploads);
    const all = Array.from({ length: 2000 }, (_, index) => ({ key: 'item:' + index }));
    assert.deepEqual(restoreMediaItems(all.map(item => item.key), [], [...all].reverse()).items, all);
});

test('拖动手柄只合并连续选中的附件，保留未选附件之间的间隔', () => {
    const order = ['photo:1', 'video:1', 'upload:1', 'photo:2', 'video:2', 'photo:3'];
    assert.deepEqual(selectedMediaGroups(order, new Set(['video:2', 'photo:2', 'video:1', 'photo:1', 'photo:3'])), [
        ['photo:1', 'video:1'], ['photo:2', 'video:2', 'photo:3']
    ]);
    assert.deepEqual(selectedMediaGroups(order, new Set(['photo:1', 'upload:1', 'video:2'])), [
        ['photo:1'], ['upload:1'], ['video:2']
    ]);
    assert.deepEqual(selectedMediaGroups(order, new Set(order)), [order]);
    assert.deepEqual(selectedMediaGroups(order, new Set(['missing'])), []);
});

test('单项可以拖到首位、末位和中间', () => {
    const order = ['a', 'b', 'c', 'd'];
    assert.deepEqual(moveMediaGroup(order, new Set(['d']), 'a'), ['d', 'a', 'b', 'c']);
    assert.deepEqual(moveMediaGroup(order, new Set(['a'])), ['b', 'c', 'd', 'a']);
    assert.deepEqual(moveMediaGroup(order, new Set(['d']), 'c'), ['a', 'b', 'd', 'c']);
    assert.deepEqual(order, ['a', 'b', 'c', 'd']);
});

test('间隔选中时单项手柄仅移动自身，连续组手柄仅移动所属组', () => {
    const order = ['a', 'b', 'c', 'd', 'e', 'f'];
    const selected = new Set(['a', 'b', 'd', 'f']);
    assert.deepEqual([...mediaDragKeys(order, selected, 'a')], ['a', 'b']);
    assert.deepEqual([...mediaDragKeys(order, selected, 'b')], ['a', 'b']);
    assert.deepEqual(moveMediaGroup(order, mediaDragKeys(order, selected, 'a'), 'e'), ['c', 'd', 'a', 'b', 'e', 'f']);
    assert.deepEqual(moveMediaGroup(order, mediaDragKeys(order, selected, 'd'), 'a'), ['d', 'a', 'b', 'c', 'e', 'f']);
    assert.deepEqual(moveMediaGroup(order, mediaDragKeys(order, selected, 'c')), ['a', 'b', 'd', 'e', 'f', 'c']);
    assert.deepEqual([...selected], ['a', 'b', 'd', 'f']);
});

test('混合已有、新增及跨类型选择只移动当前列表中的文件', () => {
    const keys = new Set(['upload:1', 'photo:1', 'video:1']);
    assert.deepEqual(moveMediaGroup(['photo:1', 'photo:2', 'upload:1', 'photo:3'], keys, 'photo:3'), ['photo:2', 'photo:1', 'upload:1', 'photo:3']);
    assert.deepEqual(moveMediaGroup(['video:2', 'video:1'], keys, 'video:2'), ['video:1', 'video:2']);
});

test('全选、空选择及无效落点保持顺序', () => {
    const order = ['a', 'b'];
    assert.deepEqual(moveMediaGroup(order, new Set(order)), order);
    assert.deepEqual(moveMediaGroup(order, new Set(), 'a'), order);
    assert.deepEqual(moveMediaGroup(order, new Set(['a']), 'missing'), order);
});

test('插入线以真实行中点为界，保留拖动组占位并支持提前滚动和末尾落点', () => {
    const rows = [[-64, 88], [24, 146], [388, 88]].map(([top, height]) => ({
        getBoundingClientRect: () => ({ top, height })
    }));
    assert.equal(mediaDropTarget([], 0), null);
    assert.equal(mediaDropTarget(rows, -21), rows[0]);
    assert.equal(mediaDropTarget(rows, -20), rows[1]);
    assert.equal(mediaDropTarget(rows, 96.8), rows[1]);
    assert.equal(mediaDropTarget(rows, 96.8 + 4), rows[2]);
    assert.equal(mediaDropTarget(rows, 268), rows[2]);
    assert.equal(mediaDropTarget(rows, 432), null);
});

test('长附件列表每次定位至多读取对数级行位置，顺序与逐行查找相同', () => {
    let reads = 0;
    let top = -9000;
    const rows = Array.from({ length: 290 }, (_, index) => {
        const rect = { top, height: 60 + (index % 7) * 12.5 };
        top += rect.height;
        return { mid: rect.top + rect.height / 2, getBoundingClientRect() { reads++; return rect; } };
    });
    for (const y of [-1e5, ...rows.map(row => row.mid), 1e5]) {
        reads = 0;
        assert.equal(mediaDropTarget(rows, y), rows.find(row => row.mid > y) ?? null);
        assert.ok(reads <= 9);
    }
});

test('边缘自动滚动双向对称，兼顾小视口、高刷新率和超长帧', () => {
    const bounds = { top: 100, bottom: 420, height: 320 };
    const frame = 1000 / 60;
    assert.equal(mediaScrollStep(156, bounds, frame), 0);
    assert.equal(mediaScrollStep(364, bounds, frame), 0);
    assert.equal(mediaScrollStep(405, bounds, frame / 4), 3);
    assert.equal(mediaScrollStep(365, bounds, frame / 4), 1);
    assert.equal(mediaScrollStep(100, bounds, frame), -14);
    assert.equal(mediaScrollStep(460, bounds, frame), 16);
    assert.equal(mediaScrollStep(60, bounds, 300), -31);
    assert.equal(mediaScrollStep(146, { top: 100, bottom: 176, height: 76 }, frame), 0);
});
