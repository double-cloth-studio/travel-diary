import test from 'node:test';
import { resolveObjectURL } from 'node:buffer';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

const { createRecordEditor, createUploadPreviews, restoreEditorAction, focusEditorTrigger } = await loadBrowserModule(new URL('../js/record-editor.js', import.meta.url),
    'export { createUploadPreviews, restoreEditorAction, focusEditorTrigger };');

test('编辑器缩略图合并同一附件任务，移出草稿或关闭窗口后不再持有对象地址', async t => {
    const previous = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
    t.after(() => Object.assign(globalThis, previous));
    const tasks = [];
    let closed = 0;
    let encoded = 0;
    globalThis.createImageBitmap = () => new Promise(resolve => {
        tasks.push(() => resolve({ width: 320, height: 240, close() { closed++; } }));
    });
    globalThis.document = { createElement: tag => tag === 'canvas' ? {
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toBlob(callback, type, quality) {
            assert.deepEqual([this.width, this.height, type, quality], [320, 200, 'image/jpeg', 0.82]);
            encoded++;
            callback(new Blob(['缩略图'], { type }));
        }
    } : { removeAttribute() {} } };
    const { getUploadSource, ensurePhotoPreviewUrl, releasePhotoPreviews, suspendPhotoPreviews } = createUploadPreviews();
    const image = { kind: 'image', id: 'a', data: new Uint8Array([1, 2]), mimeType: 'image/png' };
    const other = { ...image, id: 'b' };
    const first = getUploadSource(image);
    assert.equal(getUploadSource(image), first);
    const pending = ensurePhotoPreviewUrl(image);
    assert.equal(ensurePhotoPreviewUrl(image), pending);
    assert.equal(tasks.length, 1);
    const keep = getUploadSource(other);
    releasePhotoPreviews(new Set([other.id]));
    assert.ok(resolveObjectURL(keep.url));
    assert.equal(resolveObjectURL(first.url), undefined);
    const reopened = getUploadSource(image);
    const next = ensurePhotoPreviewUrl(image);
    tasks.shift()();
    assert.equal(await pending, '');
    assert.equal(ensurePhotoPreviewUrl(image), next);
    tasks.shift()();
    const preview = await next;
    assert.equal(await ensurePhotoPreviewUrl(image), preview);
    assert.equal(await reopened.preview.text(), '缩略图');
    assert.ok(resolveObjectURL(preview));
    assert.equal(closed, 2);
    assert.equal(encoded, 1);
    suspendPhotoPreviews();
    assert.equal(await ensurePhotoPreviewUrl(image), '');
    const resumed = getUploadSource(image);
    const resumedUrl = await ensurePhotoPreviewUrl(image);
    assert.notEqual(resumedUrl, preview);
    assert.equal(resumed.preview, reopened.preview);
    assert.ok(resolveObjectURL(resumedUrl));
    assert.equal(encoded, 1);
    suspendPhotoPreviews();
    assert.equal(resolveObjectURL(resumedUrl), undefined);
    assert.equal(getUploadSource({ ...image, data: new Uint8Array([3]) }).preview, undefined);
    releasePhotoPreviews();
    releasePhotoPreviews();
    assert.equal(await ensurePhotoPreviewUrl(image), '');
    for (const url of [preview, reopened.url, keep.url]) assert.equal(resolveObjectURL(url), undefined);
    assert.deepEqual(image.data, new Uint8Array([1, 2]));
});

test('同一未保存草稿关闭后最多保留两兆字节缩略图，原件和超额预览不复用', () => {
    const { getUploadSource, releasePhotoPreviews, suspendPhotoPreviews } = createUploadPreviews();
    const images = ['a', 'b', 'c'].map(id => ({ kind: 'image', id, data: new Uint8Array([1]), mimeType: 'image/png' }));
    const sources = images.map(getUploadSource);
    for (const source of sources) source.preview = new Blob([new Uint8Array(1024 * 1024)]);
    suspendPhotoPreviews();
    const resumed = images.map(getUploadSource);
    sources.forEach((source, index) => {
        assert.equal(resolveObjectURL(source.url), undefined);
        assert.notEqual(resumed[index].url, source.url);
        assert.equal(resumed[index].preview, index < 2 ? source.preview : undefined);
    });
    releasePhotoPreviews();
});

test('编辑器解除忙碌后恢复可用操作，保留输入焦点和上层对话框焦点', t => {
    const previous = globalThis.document;
    t.after(() => { globalThis.document = previous; });
    const focused = [];
    const scrolled = [];
    const button = {
        disabled: false,
        focus(options) { focused.push(options); },
        closest(selector) { return selector === '.record-editor-scroll' && this.inScroll; },
        scrollIntoView(options) { scrolled.push(options); }
    };
    const dialog = { open: true, querySelector(selector) { assert.equal(selector, '[data-editor-save]'); return button; } };
    globalThis.document = { body: {} };
    const restore = () => restoreEditorAction(dialog, '[data-editor-save]');
    document.activeElement = document.body;
    restore();
    document.activeElement = dialog;
    restore();
    assert.deepEqual(focused, [{ preventScroll: true }, { preventScroll: true }]);
    assert.deepEqual(scrolled, []);
    document.activeElement = button;
    button.inScroll = true;
    restore();
    assert.deepEqual(scrolled, [{ block: 'nearest', inline: 'nearest', behavior: 'instant' }]);
    document.activeElement = { tagName: 'INPUT' };
    restore();
    document.activeElement = { tagName: 'BUTTON' };
    restore();
    document.activeElement = document.body;
    button.disabled = true;
    restore();
    button.disabled = false;
    dialog.open = false;
    restore();
    assert.equal(focused.length, 2);
    assert.equal(scrolled.length, 1);
});

test('关闭编辑器时优先返回原入口，纸页重建后定位可见的管理入口或阅读区', t => {
    const previous = globalThis.document;
    t.after(() => { globalThis.document = previous; });
    const focused = [];
    const entry = name => ({
        isConnected: true,
        closest() { return this.inert; },
        getClientRects() { return this.hidden ? [] : [{}]; },
        focus() { focused.push(name); }
    });
    const original = entry('原入口');
    const edit = entry('新入口');
    const actions = entry('管理');
    const add = entry('新增');
    globalThis.document = {
        body: {},
        querySelector: selector => ({
            '[data-action="edit-record"]': edit,
            '[data-action="toggle-record-actions"]': actions,
            '[data-action="add-record"]': add
        })[selector],
        getElementById: id => entry(id)
    };
    focusEditorTrigger(original, true);
    original.isConnected = false;
    focusEditorTrigger(original, true);
    edit.hidden = true;
    focusEditorTrigger(original, true);
    focusEditorTrigger(null, false);
    add.inert = true;
    focusEditorTrigger(document.body, false);
    assert.deepEqual(focused, ['原入口', '新入口', '管理', '新增', 'journalStage']);
});

function createTestEditor(t, handlers = []) {
    const previous = { document: globalThis.document, window: globalThis.window, ResizeObserver: globalThis.ResizeObserver };
    t.after(() => Object.assign(globalThis, previous));
    const dialog = {
        setAttribute() {},
        addEventListener(type, handler) { if (type === 'keydown') handlers.push(handler); },
        querySelectorAll() { return []; }
    };
    globalThis.document = Object.assign(new EventTarget(), { createElement: () => dialog, body: { append() {} } });
    globalThis.window = { addEventListener() {}, location: { href: 'http://localhost/#preface' } };
    globalThis.ResizeObserver = class { constructor() {} };
    return createRecordEditor(() => {});
}

test('离页取消地点目录，两次打开互不干扰，迟到的响应不能初始化编辑器', async t => {
    const open = createTestEditor(t);
    const previous = globalThis.fetch;
    t.after(() => { globalThis.fetch = previous; });
    const requests = [];
    globalThis.fetch = (url, { signal }) => new Promise(resolve => requests.push({ url, signal, resolve }));
    const first = open(null, null, true);
    assert.equal(requests.length, 2);
    open.suspend();
    assert.ok(requests.every(request => request.signal.aborted));
    const second = open(null, null, true);
    assert.equal(requests.length, 4);
    requests[0].resolve(Response.json({ countries: [{ code: 'CN' }] }));
    requests[1].resolve(Response.json({ provinces: [] }));
    await first;
    assert.equal(await open.beforePrompt(), false);
    assert.ok(requests.slice(2).every(request => !request.signal.aborted));
    requests[2].resolve(new Response(null, { status: 503 }));
    requests[3].resolve(Response.json({ provinces: [] }));
    await assert.rejects(second, /地点目录加载失败/);
    assert.equal(await open.beforePrompt(), true);
    const retry = open(null, null, true);
    assert.equal(requests.length, 6);
    open.suspend();
    requests.slice(4).forEach(request => request.resolve(new Response(null, { status: 503 })));
    await retry;
});

function installEditor(t) {
    const handlers = [];
    createTestEditor(t, handlers);
    return (input, options = {}) => {
        const event = {
            key: 'Tab', defaultPrevented: false,
            target: { closest: selector => selector === 'input[data-editor-suggestion]' ? input : null },
            preventDefault() { this.defaultPrevented = true; },
            stopPropagation() {},
            ...options
        };
        handlers.forEach(handler => handler(event));
        return event;
    };
}

function suggestionInput(suggestion, value = '') {
    return {
        value, dataset: { editorSuggestion: suggestion }, events: [],
        dispatchEvent(event) { this.events.push(event); }
    };
}

test('空白字段按 Tab 接受建议，并触发原有输入处理', t => {
    const keydown = installEditor(t);
    for (const value of ['2026-11-10-suzhou', '中国', 'data/travel-diary/2026/2026-11-10-suzhou.md', 'data/photos/suzhou', 'data/videos/suzhou']) {
        const input = suggestionInput(value);
        assert.equal(keydown(input).defaultPrevented, true);
        assert.equal(input.value, value);
        assert.equal(input.events.length, 1);
        assert.equal(input.events[0].type, 'input');
        assert.equal(input.events[0].bubbles, true);
        assert.equal(keydown(input).defaultPrevented, false);
        assert.equal(input.events.length, 1);
    }
});

test('已有内容、无建议、禁用或只读字段保留原生 Tab 行为', t => {
    const keydown = installEditor(t);
    for (const input of [
        suggestionInput('generated', 'custom'), suggestionInput('generated', ' '), suggestionInput(''),
        { ...suggestionInput('generated'), disabled: true },
        { ...suggestionInput('generated'), readOnly: true }
    ]) {
        const previous = input.value;
        assert.equal(keydown(input).defaultPrevented, false);
        assert.equal(input.value, previous);
        assert.equal(input.events.length, 0);
    }
    assert.equal(keydown(null).defaultPrevented, false);
});

test('修饰键、输入法组合与其他按键不会接受建议', t => {
    const keydown = installEditor(t);
    for (const options of [
        { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true },
        { isComposing: true }, { defaultPrevented: true }, { key: 'Enter' }, { key: 'Escape' }
    ]) {
        const input = suggestionInput('generated');
        const event = keydown(input, options);
        assert.equal(event.defaultPrevented, Boolean(options.defaultPrevented));
        assert.equal(input.value, '');
        assert.equal(input.events.length, 0);
    }
});
