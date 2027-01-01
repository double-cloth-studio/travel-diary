import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

globalThis.document = { addEventListener() {} };
const app = await loadBrowserModule(new URL('../js/app.js', import.meta.url), `
export { renderPhotoSleeveItem, loadPhotoSleeveMedia, handleMediaLoadError, releasePhotoSleeveMedia, rememberPagePreviews, loadProfilePicture };
`);
delete globalThis.document;

function fixture() {
    const classes = new Set();
    const button = {
        dataset: { mediaSrc: 'data/photos/trip/loading.jpg', mediaKind: 'image', mediaName: 'loading.jpg' },
        classList: { add: (...names) => names.forEach(name => classes.add(name)), remove: name => classes.delete(name), contains: name => classes.has(name) },
        setAttribute() {}, removeAttribute() {}, querySelector: () => ({ removeAttribute() {}, setAttribute() {} })
    };
    const image = Object.assign(new EventTarget(), {
        isConnected: true, dataset: { src: '.cache/media-previews/photos/trip/loading.jpg.jpg' },
        naturalWidth: 640, closest: selector => selector === '.photo-sleeve-button' ? button : null,
        matches: () => true,
        getBoundingClientRect: () => ({ width: 160, height: 120, top: 0, bottom: 120, left: 0, right: 160 })
    });
    button.isConnected = true;
    button.getBoundingClientRect = image.getBoundingClientRect;
    return { image, button, classes };
}

test('相册缩略图保持占位，收到 Blob 后仍等解码完成才显示', async t => {
    const previousFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = previousFetch; });
    let finishFetch, finishDecode, startDecode;
    const decoding = new Promise(resolve => { startDecode = resolve; });
    globalThis.fetch = () => new Promise(resolve => { finishFetch = resolve; });
    const { image, classes } = fixture();
    image.decode = () => new Promise(resolve => { finishDecode = resolve; startDecode(); });
    const ready = app.loadPhotoSleeveMedia(image, false);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(classes.has('is-media-ready'), false);
    finishFetch(new Response(new Blob(['preview']), { headers: { 'Content-Type': 'image/jpeg' } }));
    await decoding;
    assert.match(image.src, /^blob:/);
    assert.equal(classes.has('is-media-ready'), false);
    finishDecode();
    await ready;
    assert.equal(classes.has('is-media-ready'), true);
    app.releasePhotoSleeveMedia(image);
});

test('重新进入日记时，已解码的相纸复用缓存，等新节点解码后直接显示', async t => {
    const read = t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['preview']), {
        headers: { 'Content-Type': 'image/jpeg' }
    }));
    const first = fixture();
    const second = fixture();
    for (const { button } of [first, second]) button.dataset.mediaSrc = 'data/photos/trip/remount.jpg';
    first.image.decode = async () => {};
    await app.loadPhotoSleeveMedia(first.image, false);
    assert.deepEqual(first.classes, new Set(['is-media-ready']));
    app.releasePhotoSleeveMedia(first.image);
    const decoding = Promise.withResolvers();
    second.image.decode = () => decoding.promise;
    const ready = app.loadPhotoSleeveMedia(second.image, false);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(second.classes.size, 0);
    assert.equal(second.image.src, first.image.src);
    decoding.resolve();
    await ready;
    assert.deepEqual(second.classes, new Set(['is-media-ready', 'is-media-restored']));
    assert.equal(read.mock.callCount(), 1);
    app.releasePhotoSleeveMedia(second.image);
});

test('翻页折返只接回同一位置、来源和类型的已解码预览，不重发请求或重新显影', async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['preview']), {
        headers: { 'Content-Type': 'image/jpeg' }
    }));
    const { image, button } = fixture();
    button.dataset.mediaIndex = '47';
    button.dataset.mediaSrc = 'data/photos/trip/return.jpg';
    image.decode = t.mock.fn(async () => {});
    const ready = app.loadPhotoSleeveMedia(image, false);
    await ready;
    image.parentElement = button;
    const target = fixture();
    const placeholder = { parentElement: target.button, dataset: {}, replaceWith: t.mock.fn() };
    const page = {
        querySelectorAll(selector) {
            if (selector === '.photo-sleeve-button.is-media-ready > img, img[data-profile-picture-image]:not([hidden])') return [image];
            assert.equal(selector, '.photo-sleeve-button > img, img[data-profile-picture-image]');
            return [placeholder];
        }
    };
    const restore = app.rememberPagePreviews(page);
    app.releasePhotoSleeveMedia(image);
    target.button.dataset.mediaIndex = '46';
    target.button.dataset.mediaSrc = button.dataset.mediaSrc;
    restore();
    target.button.dataset.mediaIndex = '47';
    target.button.dataset.mediaSrc = 'data/photos/trip/other.jpg';
    restore();
    target.button.dataset.mediaSrc = button.dataset.mediaSrc;
    target.button.dataset.mediaKind = 'video';
    restore();
    target.button.dataset.mediaKind = button.dataset.mediaKind;
    image.naturalWidth = 0;
    restore();
    assert.equal(placeholder.replaceWith.mock.callCount(), 0);
    assert.equal(target.classes.size, 0);

    image.naturalWidth = 640;
    restore();
    assert.equal(placeholder.replaceWith.mock.callCount(), 1);
    assert.equal(placeholder.replaceWith.mock.calls[0].arguments[0], image);
    assert.deepEqual(target.classes, new Set(['is-media-ready', 'is-media-restored']));
    assert.equal(app.loadPhotoSleeveMedia(image), ready);
    assert.equal(image.decode.mock.callCount(), 1);
    assert.equal(fetch.mock.callCount(), 1);
    app.releasePhotoSleeveMedia(image);
});

test('扉页折返复用原头像，头像来源更新后保留新的加载流程', async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['portrait']), {
        headers: { 'Content-Type': 'image/jpeg' }
    }));
    const { image, button } = fixture();
    button.dataset = {};
    image.parentElement = button;
    image.dataset.previewSource = 'data/profile/profile-picture.png';
    image.decode = async () => {};
    await app.loadProfilePicture(image);
    const placeholder = { parentElement: { dataset: {} }, dataset: { previewSource: 'new.png' }, replaceWith: t.mock.fn() };
    const restore = app.rememberPagePreviews({
        querySelectorAll: selector => selector.includes(':not([hidden])') ? [image] : [placeholder]
    });
    restore();
    assert.equal(placeholder.replaceWith.mock.callCount(), 0);
    placeholder.dataset.previewSource = image.dataset.previewSource;
    restore();
    assert.equal(placeholder.replaceWith.mock.calls[0].arguments[0], image);
    app.releasePhotoSleeveMedia(image);
});

test('解码失败和节点移除都不会显示未就绪的图片，失败保留原文件入口', async t => {
    const previousFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = previousFetch; });
    globalThis.fetch = async () => new Response(new Blob(['preview']), { headers: { 'Content-Type': 'image/jpeg' } });
    const failed = fixture();
    failed.image.decode = async () => { throw new Error('解码失败'); };
    await assert.rejects(app.loadPhotoSleeveMedia(failed.image, false), /解码失败/);
    failed.classes.add('is-media-ready');
    app.handleMediaLoadError({ target: failed.image });
    assert.equal(failed.classes.has('is-media-ready'), false);
    assert.equal(failed.classes.has('is-media-error'), true);
    assert.match(failed.button.title, /点击查看原文件/);
    app.releasePhotoSleeveMedia(failed.image);

    const removed = fixture();
    removed.image.decode = async () => { removed.image.isConnected = false; };
    await app.loadPhotoSleeveMedia(removed.image, false);
    assert.equal(removed.classes.has('is-media-ready'), false);
    app.releasePhotoSleeveMedia(removed.image);
});

test('相册解码异常只重试一次，重试等待期间卸载的旧请求不会改写重挂的照片', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let reads = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        reads++;
        return new Response(new Blob(['preview']), { headers: { 'Content-Type': 'image/jpeg' } });
    });
    for (const detached of [false, true]) {
        const { image, button, classes } = fixture();
        button.dataset.mediaSrc = 'data/photos/trip/retry-' + detached + '.jpg';
        image.addEventListener('error', () => app.handleMediaLoadError({ target: image }));
        const failed = new Promise(resolve => image.addEventListener('error', resolve, { once: true }));
        image.decode = async () => { throw new Error('坏预览'); };
        const first = app.loadPhotoSleeveMedia(image);
        await failed;
        await new Promise(resolve => setImmediate(resolve));
        assert.ok(!classes.has('is-media-error'), '自动重试期间只显示加载占位');
        assert.ok(!classes.has('is-media-ready'));
        image.decode = async () => {};
        if (detached) {
            app.releasePhotoSleeveMedia(image);
            await app.loadPhotoSleeveMedia(image);
        }
        t.mock.timers.tick(250);
        if (detached) await assert.rejects(first, { name: 'AbortError' });
        else await first;
        assert.ok(classes.has('is-media-ready'));
        assert.ok(!classes.has('is-media-error'));
        app.releasePhotoSleeveMedia(image);
    }
    assert.equal(reads, 4);
});

test('图片和视频预览共用纸色占位并保留可访问名称', () => {
    for (const kind of ['image', 'video']) {
        const html = app.renderPhotoSleeveItem({ kind, name: '旅途.jpg', src: 'data/photos/trip/loading.jpg', alt: '旅途照片' }, 0);
        assert.match(html, /photo-sleeve-loading" aria-hidden="true">加载中…/);
        assert.match(html, /alt="旅途照片"/);
        assert.match(html, /data-action="open-media-viewer"/);
        assert.match(html, /class="photo-sleeve-media-error" role="status" hidden>\s*<span aria-hidden="true">查看原文件<\/span>/);
        assert.match(html, /class="sr-only">预览不可用：旅途.jpg，点击查看原文件。/);
        assert.doesNotMatch(html, /<img[^>]*\ssrc=/);
    }
});
