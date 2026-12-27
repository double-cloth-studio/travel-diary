import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

const { restoreChangeTitle, createRestorePreviewQueue } = await loadBrowserModule(new URL('../js/recycle-manager.js', import.meta.url), 'export { restoreChangeTitle, createRestorePreviewQueue };');
const record = { date: '2024-07-08', locality: '玉溪', desc_md: 'data/travel-diary/2024/2024-07-08-yuxi.md' };
const comparison = { status: 'changed', fields: [], markdownChanged: false, media: [] };

test('恢复预览按实际变化区分日记信息、正文与附件', () => {
    assert.equal(restoreChangeTitle(record, { ...comparison, status: 'added' }), '日记 · 2024-07-08 · 玉溪');
    assert.equal(restoreChangeTitle(record, { ...comparison, fields: ['locality'] }), '日记信息 · 2024-07-08 · 玉溪');
    assert.equal(restoreChangeTitle(record, { ...comparison, markdownChanged: true }), '日记正文 · 2024-07-08 · 玉溪');
    assert.equal(restoreChangeTitle(record, { ...comparison, fields: ['photos'], media: ['a.jpg'] }), '日记附件 · 2024-07-08 · 玉溪');
    assert.equal(restoreChangeTitle(record, { ...comparison, fields: ['date'], markdownChanged: true, media: ['a.jpg'] }), '日记信息、正文、附件 · 2024-07-08 · 玉溪');
});

test('移除日记使用原记录，地点缺失时使用行政区或国家', () => {
    assert.equal(restoreChangeTitle({ desc_md: record.desc_md }, { ...comparison, status: 'removed', previous: record }), '日记 · 2024-07-08 · 玉溪');
    assert.equal(restoreChangeTitle({ ...record, locality: '', admin_area: '云南' }, comparison), '日记 · 2024-07-08 · 云南');
    assert.equal(restoreChangeTitle({ ...record, locality: '', country: '中国' }, comparison), '日记 · 2024-07-08 · 中国');
    assert.equal(restoreChangeTitle({ ...record, locality: '' }, comparison), '日记 · 2024-07-08');
});

test('个人资料和独立文件使用真实内容类型，不冒充日记', () => {
    const title = name => restoreChangeTitle({ desc_md: name }, comparison);
    assert.equal(title('data/profile/owner-name.txt'), '个人署名');
    assert.equal(title('data/profile/profile-picture.png'), '个人头像');
    assert.equal(title('data/photos/a.jpg'), '图片 · a.jpg');
    assert.equal(title('data/videos/a.mp4'), '视频 · a.mp4');
    assert.equal(title('data/old.md'), '正文文件 · old.md');
    assert.equal(title('data/unknown.json'), '文件 · unknown.json');
});

test('回收预览串行执行，取消当前项立即让位，重复勾选同一项只保留最后一次', async () => {
    const queue = createRestorePreviewQueue();
    const order = [];
    const blocking = signal => new Promise(resolve => {
        order.push('a');
        signal.addEventListener('abort', () => { order.push('取消 a'); resolve(); }, { once: true });
    });
    queue.add('a', blocking);
    queue.add('b', () => order.push('旧 b'));
    queue.add('b', () => order.push('b'));
    queue.add('c', () => order.push('c'));
    queue.cancel('c');
    assert.deepEqual(order, ['a']);
    queue.cancel('a');
    await queue.idle();
    assert.deepEqual(order, ['a', '取消 a', 'b']);
    queue.add('a', blocking);
    queue.add('a', () => order.push('新 a'));
    await queue.idle();
    assert.deepEqual(order.slice(-3), ['a', '取消 a', '新 a']);
});

test('关闭或刷新回收站同时停止当前比较与未发出的比较，重开后可以重新排队', async () => {
    const queue = createRestorePreviewQueue();
    const order = [];
    let first;
    queue.add('a', signal => new Promise(resolve => {
        first = signal;
        signal.addEventListener('abort', resolve, { once: true });
    }));
    queue.add('b', () => order.push('过期的第二项'));
    queue.clear();
    assert.equal(first.aborted, true);
    queue.add('c', () => order.push('新窗口'));
    await queue.idle();
    assert.deepEqual(order, ['新窗口']);
});
