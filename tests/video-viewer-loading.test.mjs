import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

globalThis.document = { addEventListener() {} };
const app = await loadBrowserModule(new URL('../js/app.js', import.meta.url), `
export { releasePhotoViewerMedia, showViewerMediaError, getViewerVideo, clearMediaCaches };
export function openVideo(view, source, preview) {
    photoViewerState = {
        photos: [{ src: source }], index: 0, view, scale: 1, rotation: 0, translateX: 0, translateY: 0,
        videoVolume: 0.6, videoMuted: true, videoRate: 1.25
    };
    schedulePhotoViewerLoading(view);
    prepareViewerVideo(view, source, preview);
}
`);
delete globalThis.document;

function viewer(t) {
    const previous = { document: globalThis.document, window: globalThis.window, Image: globalThis.Image };
    t.mock.timers.enable({ apis: ['setTimeout'] });
    globalThis.window = globalThis;
    let elements;
    globalThis.document = { body: { querySelector: selector => elements[selector] } };
    t.after(() => {
        app.releasePhotoViewerMedia();
        app.clearMediaCaches();
        Object.assign(globalThis, previous);
    });
    return ({ source = 'blob:video', preview, readyState = 0, frameCallback = true } = {}) => {
        const video = Object.assign(new EventTarget(), {
            readyState, paused: true, currentTime: 0, duration: 37, preload: 'metadata', style: {},
            videoWidth: 2160, videoHeight: 3840, src: source, poster: '',
            matches: selector => ['video', '[data-video-viewer-video]'].includes(selector),
            closest: () => null, pause() { this.paused = true; }, load() { this.released = true; },
            removeAttribute(name) { delete this[name]; },
            cancelVideoFrameCallback(id) { this.cancelled = id; }
        });
        if (frameCallback) video.requestVideoFrameCallback = callback => { video.frameReady = callback; return 0; };
        const loading = { hidden: true };
        const old = { remove() { this.removed = true; } };
        const frame = { style: { visibility: 'hidden' }, classList: new Set() };
        frame.classList.remove = frame.classList.delete;
        const stage = {
            clientWidth: 480, clientHeight: 640, getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 640 }),
            querySelector: document.body.querySelector, classList: new Set()
        };
        elements = {
            '[data-video-viewer-video]': video, '[data-photo-viewer-frame]': frame, '[data-photo-viewer-stage]': stage,
            '[data-photo-viewer-previous]': old, '[data-photo-viewer-loading]': loading
        };
        app.openVideo({ frame, stage, media: video, controller: new AbortController() }, source, preview);
        return { video, frame, old, loading };
    };
}

test('视频封面可先于元数据展示，尺寸到达后按原件适配，保留声音与倍速', t => {
    const open = viewer(t);
    const { video, frame, old, loading } = open({ preview: { complete: true, naturalWidth: 360, currentSrc: 'blob:cover' } });
    assert.equal(video.poster, 'blob:cover');
    assert.equal(frame.style.visibility, '');
    assert.ok(old.removed && frame.classList.has('is-video-poster'));
    video.readyState = 1;
    video.dispatchEvent(new Event('loadedmetadata'));
    t.mock.timers.tick(1000);
    assert.ok(!frame.classList.has('is-video-poster') && loading.hidden);
    assert.deepEqual([video.style.width, video.style.height], ['360px', '640px']);
    assert.deepEqual([video.volume, video.muted, video.playbackRate, video.defaultPlaybackRate], [0.6, true, 1.25, 1.25]);
});

test('从上一段视频切到未挂载的附件，只有时长时仍能显示目标视频的缓存封面', async t => {
    const open = viewer(t);
    const decoded = Promise.withResolvers();
    globalThis.Image = class { async decode() { decoded.resolve(this.src); } };
    const read = t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['封面'], { type: 'image/jpeg' })));
    const { video, frame, loading } = open({ source: 'data/videos/next.mp4', readyState: 1 });
    t.mock.timers.tick(600);
    assert.ok(!loading.hidden && !video.poster);
    const url = await decoded.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), ['.cache/media-previews/videos/next.mp4.jpg?cached=1']);
    assert.equal(video.poster, url);
    assert.equal(frame.style.visibility, '');
    assert.ok(loading.hidden && video.paused);
    assert.equal(video.preload, 'metadata');
});

test('只有元数据时不露出空播放器，缺封面时显示加载提示，首帧到达才撤掉提示', t => {
    const open = viewer(t);
    for (const event of ['loadeddata', 'canplay', 'frame']) {
        const { video, old, frame, loading } = open({ readyState: 1, frameCallback: event === 'frame' });
        t.mock.timers.tick(250);
        assert.equal(frame.style.visibility, 'hidden');
        assert.ok(!old.removed && loading.hidden);
        t.mock.timers.tick(250);
        assert.ok(old.removed && !loading.hidden);
        assert.equal(frame.style.visibility, 'hidden');
        assert.equal(video.preload, 'auto');
        video.readyState = 2;
        if (event === 'frame') video.frameReady();
        else video.dispatchEvent(new Event(event));
        assert.equal(frame.style.visibility, '');
        assert.ok(loading.hidden);
        assert.equal(video.preload, 'metadata');
        app.releasePhotoViewerMedia();
    }
});

test('切换、失败和重试隔离旧封面、帧回调与播放操作', async t => {
    const open = viewer(t);
    const decoding = Promise.withResolvers();
    const resume = Promise.withResolvers();
    globalThis.Image = class { decode() { decoding.resolve(); return resume.promise; } };
    t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['封面'], { type: 'image/jpeg' })));
    const first = open({ source: 'data/videos/one.mp4', readyState: 1 });
    await decoding.promise;
    app.releasePhotoViewerMedia();
    assert.ok(first.video.released && !first.video.src);
    assert.equal(first.video.cancelled, 0);
    const next = open({ readyState: 1 });
    resume.resolve();
    first.video.readyState = 4;
    first.video.frameReady();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!first.video.poster && !next.video.poster && !next.old.removed);
    t.mock.timers.tick(500);
    assert.equal(next.loading.hidden, false);
    next.video.error = { code: 3 };
    app.showViewerMediaError(next.video);
    next.video.frameReady();
    assert.equal(app.getViewerVideo(), null);
    assert.ok(next.loading.hidden && next.frame.hidden);
    app.releasePhotoViewerMedia();
    const retry = open({ readyState: 4 });
    assert.equal(retry.frame.style.visibility, '');
    assert.equal(app.getViewerVideo(), retry.video);
});
