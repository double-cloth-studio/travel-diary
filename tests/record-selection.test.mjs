import test from 'node:test';
import assert from 'node:assert/strict';
import { MAXIMUM_MEDIA_BATCH_BYTES, MAXIMUM_RECORD_MEDIA_ITEMS, MAXIMUM_RECORDS } from '../js/file-limits.mjs';
import { WRITER_SERVICE } from '../js/writer-protocol.mjs';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

const { checkMediaSelection, readSelectedMedia } = await loadBrowserModule(new URL('../js/record-editor.js', import.meta.url),
    'export { checkMediaSelection, readSelectedMedia };');
const { bindManagementSearch, bindManagementList } = await loadBrowserModule(new URL('../js/management-dialog.js', import.meta.url));
const { createRecordTransfer } = await loadBrowserModule(new URL('../js/record-transfer.js', import.meta.url));
const readFiles = (files, selection) => readSelectedMedia(files, selection, { update() {}, throwIfCancelled() {} }, () => {});
const image = new File(['GIF89a1'], 'first.gif');
const video = new File(['OggS123'], 'second.ogg');

test('文件头决定分类，图片与视频各自允许达到上限，分次添加与同批添加结果一致', async () => {
    const selection = { photos: MAXIMUM_RECORD_MEDIA_ITEMS - 1, videos: MAXIMUM_RECORD_MEDIA_ITEMS - 1, uploads: [] };
    const both = await readFiles([image, video], selection);
    assert.deepEqual(both.map(file => file.kind), ['image', 'video']);
    selection.uploads.push(...await readFiles([image], selection));
    await assert.rejects(readFiles([new File(['GIF89a2'], 'third.ogg', { type: 'video/ogg' })], selection), /图片已有引用/);
    assert.equal(selection.uploads.length, 1);
    selection.uploads.push(...await readFiles([video], selection));
    assert.deepEqual(checkMediaSelection(selection), checkMediaSelection({ ...selection, uploads: both }));
    // 总量已满，无需读取后续文件。
    await assert.rejects(readFiles([{ get size() { assert.fail('不应读取文件'); } }], selection), /图片和视频各不能超过/);
});

test('视频超限整批拒绝，保留原来选择，按大小筛选后仍需逐字节排重', async () => {
    const selection = { photos: 0, videos: MAXIMUM_RECORD_MEDIA_ITEMS - 1, uploads: [] };
    await assert.rejects(readFiles([image, video, new File(['OggS456'], 'other.ogg')], selection), /视频已有引用/);
    assert.deepEqual(selection.uploads, []);
    const other = new File(['GIF89a2'], 'other.gif');
    await assert.rejects(readFiles([image, other, image], selection), { code: 'DUPLICATE_MEDIA' });
    selection.uploads.push(...await readFiles([image, other], selection));
    await assert.rejects(readFiles([other], selection), { code: 'DUPLICATE_MEDIA' });
    assert.equal(selection.uploads.length, 2);
});

test('恢复已有引用和待上传附件时只计算将要恢复的项目，分别校验分类和总字节', () => {
    const selection = { photos: MAXIMUM_RECORD_MEDIA_ITEMS - 1, videos: 0, uploads: [] };
    const reference = { type: 'photo' };
    const upload = { type: 'video', upload: { kind: 'video', size: 10 } };
    assert.equal(checkMediaSelection(selection, [reference, upload]).image, MAXIMUM_RECORD_MEDIA_ITEMS);
    assert.throws(() => checkMediaSelection(selection, [reference, reference]), /图片已有引用/);
    selection.uploads = Array.from({ length: 4 }, () => ({ kind: 'video', size: MAXIMUM_MEDIA_BATCH_BYTES / 4 }));
    assert.throws(() => checkMediaSelection(selection, [upload]), /合计不能超过/);
    assert.equal(checkMediaSelection(selection, [reference]).bytes, MAXIMUM_MEDIA_BATCH_BYTES);
});

function transferFixture(t, records) {
    const previous = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
    t.after(() => Object.assign(globalThis, previous));
    const dialogs = [];
    const requests = [];
    function element() {
        const controls = new Map();
        return {
            events: {}, value: '', classList: { toggle() {} }, setAttribute() {}, focus() {},
            showModal() { this.open = true; }, close() { this.open = false; },
            addEventListener(type, callback) { this.events[type] = callback; },
            click(selector) { this.events.click({ preventDefault() {}, target: { closest: key => key === selector } }); },
            querySelectorAll() { return []; },
            querySelector(selector) {
                if (!controls.has(selector)) controls.set(selector, element());
                return controls.get(selector);
            }
        };
    }
    globalThis.window = { location: { href: 'http://localhost/' } };
    globalThis.document = {
        createElement: element, body: { append(node) { dialogs.push(node); } },
        querySelector: () => null, getElementById: () => null
    };
    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        if (options.method === 'DELETE') return Response.json({ deleted: true });
        if (url.pathname === '/data/travel_data.json') return Response.json(records);
        return Response.json({ service: WRITER_SERVICE, authenticated: true, token: 'fixture', batchDelete: true });
    };
    const transfer = createRecordTransfer(() => {}, () => records.map(record => ({ ...record, descTitle: '页面标题' })));
    return { transfer, dialog: dialogs[0], dialogs, requests };
}

test('老站超限预选保留已选和筛选外的记录，减少至上限后恢复可提交状态', async t => {
    const records = Array.from({ length: MAXIMUM_RECORDS + 1 }, (_, index) => ({ desc_md: `data/travel-diary/2026/${index}.md` }));
    const { transfer, dialog, requests } = transferFixture(t, records);
    await transfer.chooseExport([...records.map(item => item.desc_md), 'missing', records[0].desc_md]);
    const count = dialog.querySelector('[data-record-transfer-count]');
    const submit = dialog.querySelector('[data-record-transfer-submit]');
    assert.equal(submit.disabled, true);
    assert.equal(dialog.querySelector('[data-record-transfer-clear]').disabled, false);
    assert.ok(count.textContent.includes(`已选 ${records.length} 篇`));
    assert.match(count.textContent, /请分批操作/);
    dialog.click('[data-record-transfer-submit]');
    assert.equal(dialog.open, true);
    assert.equal(requests.length, 1);
    dialog.querySelector('input[type="search"]').value = '/0.md';
    dialog.events.input({ target: { type: 'search' } });
    assert.ok(count.textContent.includes(`含筛选外 ${MAXIMUM_RECORDS} 篇`));
    dialog.events.change({ target: { type: 'checkbox', value: records[0].desc_md, checked: false } });
    assert.equal(submit.disabled, false);
    assert.doesNotMatch(count.textContent, /请分批操作/);
    dialog.click('[data-record-transfer-all]');
    assert.equal(submit.disabled, true);
    dialog.click('[data-record-transfer-clear]');
    assert.match(count.textContent, /已选 0 篇/);
});

test('备份搜索等待输入法确认，同结果与勾选变更保留列表和可用操作焦点', async t => {
    const records = [0, 1].map(index => ({ desc_md: `data/travel-diary/2026/${index}.md` }));
    const { transfer, dialog } = transferFixture(t, records);
    await transfer.chooseExport([]);
    const input = dialog.querySelector('input[type="search"]');
    const list = dialog.querySelector('[data-record-transfer-list]');
    const all = dialog.querySelector('[data-record-transfer-all]');
    const clear = dialog.querySelector('[data-record-transfer-clear]');
    input.type = 'search';
    input.value = '/0';
    const initial = list.innerHTML;
    dialog.events.input({ target: input, isComposing: true });
    assert.equal(list.innerHTML, initial);
    dialog.events.compositionend({ target: input });
    assert.notEqual(list.innerHTML, initial);
    const check = { value: records[0].desc_md, checked: false };
    dialog.querySelectorAll = selector => selector === 'input[type="checkbox"]' ? [check] : [];
    list.innerHTML = '保留已展开的内容';
    input.value = '/0.md';
    dialog.events.input({ target: input });
    all.focus = clear.focus = function () { document.activeElement = this; };
    all.focus();
    dialog.click('[data-record-transfer-all]');
    assert.equal(check.checked, true);
    assert.equal(document.activeElement, clear);
    dialog.click('[data-record-transfer-clear]');
    assert.equal(check.checked, false);
    assert.equal(document.activeElement, all);
    assert.equal(list.innerHTML, '保留已展开的内容');
});

test('管理搜索同值只刷新一次，空白输入可清空，忙碌或无关控件不更改结果', () => {
    const input = { type: 'search', value: '', focus() { this.focused = true; } };
    const button = { hidden: true };
    const events = {};
    const dialog = {
        querySelector: selector => selector === 'input[type="search"]' ? input : button,
        addEventListener(name, handler) { events[name] = handler; }
    };
    let busy = false;
    const queries = [];
    const search = bindManagementSearch(dialog, {
        clearButton: '[data-clear]', busy: () => busy, update: () => queries.push(search.query)
    });
    const event = { target: input };
    input.value = ' 云南.JPG ';
    events.input({ target: { type: 'checkbox' } });
    assert.deepEqual(queries, []);
    events.compositionend(event);
    events.input(event);
    input.value = '云南.jpg';
    events.input(event);
    assert.deepEqual(queries, ['云南.jpg']);
    assert.equal(button.hidden, false);
    busy = true;
    const target = { closest: selector => selector === '[data-clear]' };
    assert.equal(search.clearFrom(target), false);
    assert.equal(input.value, '云南.jpg');
    busy = false;
    input.value = ' ';
    events.input(event);
    assert.equal(button.hidden, false);
    assert.equal(search.clearFrom(target), true);
    assert.equal(input.focused, true);
    assert.equal(button.hidden, true);
    assert.deepEqual(queries, ['云南.jpg', '']);
    events.compositionstart(event);
    search.reset();
    input.value = '杭州';
    events.input(event);
    assert.deepEqual(queries, ['云南.jpg', '', '杭州'], '重新打开时不沿用输入法状态');
});

test('管理搜索在输入法漏报组合标记时等到确认，清空后重输同一内容仍生效', async t => {
    const records = ['上海', '杭州'].map((locality, index) => ({ locality, desc_md: `data/travel-diary/2026/${index}.md` }));
    const { transfer, dialog } = transferFixture(t, records);
    await transfer.chooseExport([]);
    const input = dialog.querySelector('input[type="search"]');
    const list = dialog.querySelector('[data-record-transfer-list]');
    input.type = 'search';
    const event = { target: input };
    const initial = list.innerHTML;
    dialog.events.compositionstart(event);
    input.value = 'shang';
    dialog.events.input(event);
    assert.equal(list.innerHTML, initial, '候选词不是已提交搜索');
    input.value = '上海';
    dialog.events.compositionend(event);
    const filtered = list.innerHTML;
    assert.match(filtered, /上海/);
    assert.doesNotMatch(filtered, /杭州/);
    input.focus = () => { document.activeElement = input; };
    dialog.click('[data-record-transfer-reset]');
    assert.equal(input.value, '');
    assert.equal(list.innerHTML, initial);
    assert.equal(document.activeElement, input);
    input.value = '上海';
    dialog.events.input(event);
    assert.equal(list.innerHTML, filtered);
});

test('批量删除按勾选顺序发送原始记录快照，排除页面标题等展示字段', async t => {
    const records = ['a', 'b', 'c'].map(name => ({ desc_md: `data/travel-diary/2026/${name}.md` }));
    const { transfer, dialog, dialogs, requests } = transferFixture(t, records);
    await transfer.chooseDelete();
    const expectedRecords = [records[2], records[0]];
    const paths = expectedRecords.map(item => item.desc_md);
    for (const value of paths) dialog.events.change({ target: { type: 'checkbox', value, checked: true } });
    dialog.click('[data-record-transfer-submit]');
    const confirmation = dialogs.at(-1);
    assert.equal(confirmation.open, true);
    transfer.suspendDelete();
    assert.equal(confirmation.open, false, '浏览器后退时撤销附属确认');
    confirmation.click('[data-feedback-confirm]');
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(requests.every(request => request.options.method !== 'DELETE'));

    await transfer.chooseDelete();
    dialog.click('[data-record-transfer-submit]');
    const fetch = globalThis.fetch;
    let finish;
    globalThis.fetch = async (...args) => {
        const result = await fetch(...args);
        await new Promise(resolve => { finish = resolve; });
        return result;
    };
    confirmation.click('[data-feedback-confirm]');
    await new Promise(resolve => setImmediate(resolve));
    transfer.suspendDelete();
    globalThis.fetch = fetch;
    finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(requests.every(request => request.options.method !== 'DELETE'), '权限检查晚于后退时不能提交');

    await transfer.chooseDelete();
    dialog.click('[data-record-transfer-submit]');
    assert.equal(confirmation.open, true);
    globalThis.fetch = async (...args) => {
        const result = await fetch(...args);
        if (args[1].method === 'DELETE') await new Promise(resolve => { finish = resolve; });
        return result;
    };
    confirmation.click('[data-feedback-confirm]');
    await new Promise(resolve => setImmediate(resolve));
    transfer.suspendDelete();
    await transfer.chooseDelete();
    assert.equal(dialog.open, true, '已提交时返回原页可查看回执');
    assert.equal(dialog.querySelector('[data-record-transfer-submit]').disabled, true);
    dialog.click('[data-record-transfer-submit]');
    finish();
    await new Promise(resolve => setImmediate(resolve));
    const deletions = requests.filter(request => request.options.method === 'DELETE');
    assert.equal(deletions.length, 1);
    assert.deepEqual(JSON.parse(deletions[0].options.body), { paths, expectedRecords });
    assert.equal(dialog.open, false);
});

function panelButtons(t) {
    const close = { focus() { document.activeElement = close; } };
    const refresh = { focus() { document.activeElement = refresh; } };
    const dialog = {
        open: true,
        setAttribute(name, value) { this[name] = value; },
        querySelector(selector) { return selector.includes('close') ? close : refresh; },
        querySelectorAll() { return [close, refresh]; }
    };
    const original = { fetch: globalThis.fetch, document: globalThis.document, window: globalThis.window };
    t.after(() => {
        for (const [key, value] of Object.entries(original)) {
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    });
    globalThis.document = { activeElement: dialog, body: {} };
    globalThis.window = { location: { href: 'https://example.test/diary/' } };
    return { dialog, close, refresh };
}

test('列表读取期间只保留关闭入口，离开后迟到的旧回执不能解锁或抢走新窗口焦点', async t => {
    const { dialog, close, refresh } = panelButtons(t);
    const list = bindManagementList(dialog, 'media');
    let complete;
    let reading;
    globalThis.fetch = (url, options) => {
        assert.equal(url.pathname + url.search, '/diary/api/travel-data?mode=media-health');
        reading = options.signal;
        return new Promise(resolve => { complete = resolve; });
    };
    document.activeElement = refresh;
    const first = list.begin(false);
    list.syncControls();
    assert.equal(dialog['aria-busy'], 'true');
    assert.equal(refresh.disabled, true);
    assert.equal(close.disabled, false);
    assert.equal(document.activeElement, close);
    assert.equal(list.canClose, true);
    const pending = list.load(first, {});
    list.suspend();
    assert.ok(first.aborted && reading.aborted && list.interrupted);
    const second = list.begin(false);
    document.activeElement = refresh;
    complete({ ok: true, json: async () => ({ files: [] }) });
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(list.finish(first), false);
    assert.ok(!list.interrupted && list.busy && !second.aborted);
    assert.equal(document.activeElement, refresh);
    assert.equal(list.finish(second), true);
    list.syncControls();
    assert.equal(dialog['aria-busy'], 'false');
    assert.equal(refresh.disabled, false);
    assert.equal(list.finish(second), false);
});

test('确认阶段可以中止，回收写入发出后不能关闭或重复提交，接收一次原回执', async t => {
    const { dialog, close } = panelButtons(t);
    const list = bindManagementList(dialog, 'recycle');
    const payload = { action: 'clear' };
    const capability = { token: 'local-fixture' };
    let count = 0;
    let complete;
    let sending;
    globalThis.fetch = (url, options) => {
        count++;
        assert.equal(url.search, '?mode=recycle-bin');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers['X-Travel-Token'], capability.token);
        assert.deepEqual(JSON.parse(options.body), { action: 'clear', revision: 'r1' });
        sending = options.signal;
        return new Promise(resolve => { complete = resolve; });
    };
    const cancelled = list.begin(true);
    list.suspend();
    await assert.rejects(list.load(cancelled, capability, payload, 'r1'), { name: 'AbortError' });
    assert.equal(count, 0);
    assert.ok(list.finish(cancelled));
    const signal = list.begin(true);
    list.syncControls();
    assert.ok(close.disabled && !list.canClose);
    const request = list.load(signal, capability, payload, 'r1');
    list.suspend();
    assert.ok(!signal.aborted && !sending.aborted && list.busy && !list.interrupted);
    assert.equal(list.begin(false), null);
    await assert.rejects(list.load(signal, capability, payload, 'r1'), { name: 'AbortError' });
    assert.equal(count, 1);
    complete({ ok: true, json: async () => ({ items: [] }) });
    assert.deepEqual(await request, { items: [] });
    assert.ok(list.finish(signal) && list.canClose);
    assert.equal(count, 1);
});

test('管理列表保留冲突原因，写入回执损坏时提醒先核实结果且不重发', async t => {
    const { dialog, refresh } = panelButtons(t);
    const list = bindManagementList(dialog, 'media');
    let calls = 0;
    globalThis.fetch = async () => {
        calls++;
        return calls === 1
            ? new Response(JSON.stringify({ error: '数据已有更改。' }), { status: 409 })
            : new Response('<html>');
    };
    for (const problem of [/数据已有更改/, /未能核实操作结果。请重新检查媒体文件/]) {
        const signal = list.begin(true);
        await assert.rejects(list.load(signal, {}, { action: 'trash' }, 'v1'), problem);
        assert.ok(list.finish(signal));
        list.syncControls();
        list.focusAfterLoad(true);
        assert.equal(document.activeElement, refresh);
    }
    assert.equal(calls, 2);
});
