import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

globalThis.document = { addEventListener() {} };
const app = await loadBrowserModule(new URL('../js/app.js', import.meta.url), `
export { releasePhotoViewerMedia, showViewerMediaError, getViewerVideo, clearMediaCaches, handleVideoViewerAction };
export function openVideo(view, source, preview, switchingVideo) {
    photoViewerState = {
        photos: [{ src: source }], index: 0, view, scale: 1, rotation: 0, translateX: 0, translateY: 0,
        videoVolume: 0.6, videoMuted: true, videoRate: 1.25
    };
    schedulePhotoViewerLoading(view);
    prepareViewerVideo(view, source, preview, { switchingVideo });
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
    return ({ source = 'blob:video', preview, readyState = 0, frameCallback = true, switchingVideo = false } = {}) => {
        const video = Object.assign(new EventTarget(), {
            readyState, paused: true, currentTime: 0, duration: 37, preload: 'metadata', style: {},
            videoWidth: 2160, videoHeight: 3840, poster: '',
            matches: selector => ['video', '[data-video-viewer-video]'].includes(selector),
            closest: () => null, pause() { this.paused = true; }, load() { this.released = true; },
            async play() { this.played = this.src; this.paused = false; },
            removeAttribute(name) { delete this[name]; },
            cloneNode() {
                assert.ok(this.paused && this.released && !this.src && !this.poster);
                return Object.assign(new EventTarget(), {
                    matches: this.matches, closest: this.closest, play: this.play, pause: this.pause,
                    load: this.load, removeAttribute: this.removeAttribute, style: { ...this.style },
                    paused: true, readyState: 0, currentTime: 0, videoWidth: 2160, videoHeight: 3840
                });
            },
            replaceWith(next) { elements['[data-video-viewer-video]'] = next; },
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
        app.openVideo({ frame, stage, media: video, controller: new AbortController() }, source, preview, switchingVideo);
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

test('图片切到已有封面的视频立即撤下旧图，仅用封面取色，不回读 4K 视频帧', async t => {
    const open = viewer(t);
    const { paint } = mockAnimationFrames(t);
    const decoded = Promise.withResolvers();
    const samples = [];
    globalThis.Image = class {
        set src(url) { this.url = url; this.onload?.(); }
        async decode() { decoded.resolve(); }
    };
    t.mock.method(globalThis, 'fetch', async () => new Response(new Blob(['封面'], { type: 'image/jpeg' })));
    document.createElement = () => ({ getContext: () => ({
        drawImage: media => samples.push(media),
        getImageData: () => ({ data: new Uint8ClampedArray(32 * 32 * 4).fill(200) })
    }) });
    const { video, old } = open({ source: 'data/videos/switch.mp4', switchingVideo: true });
    const stage = { style: { setProperty() {} } };
    video.closest = () => stage;
    old.animate = () => assert.fail('切到视频时不应等待旧图淡出');
    await decoded.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(old.removed && video.poster);
    assert.equal(video.src, undefined);
    paint();
    paint();
    video.readyState = 4;
    video.frameReady();
    assert.equal(samples.length, 1);
    assert.ok(samples[0] instanceof Image);
    assert.equal(samples[0].url, video.poster);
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

function mockAnimationFrames(t) {
    const previous = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const pending = new Set();
    globalThis.requestAnimationFrame = callback => { pending.add(callback); return callback; };
    globalThis.cancelAnimationFrame = callback => pending.delete(callback);
    t.after(() => Object.assign(globalThis, previous));
    const paint = () => {
        for (const draw of [...pending]) {
            pending.delete(draw);
            draw();
        }
    };
    return { pending, paint };
}

function switchVideo(t, { source = 'data/videos/next.mp4', cover = 127, decode = async () => {} } = {}) {
    const open = viewer(t);
    const { pending, paint } = mockAnimationFrames(t);
    globalThis.Image = class { decode = decode; };
    const samples = [];
    document.createElement = tag => {
        assert.equal(tag, 'canvas');
        let value;
        return { getContext: () => ({
            drawImage(media) {
                value = media instanceof Image ? cover : media.value;
                samples.push(value);
            },
            getImageData() { return { data: new Uint8ClampedArray([value, value, value, 255]) }; }
        }) };
    };
    const preview = { complete: true, naturalWidth: 360, currentSrc: 'blob:cover' };
    const { video, frame } = open({ source, preview, switchingVideo: true });
    function advance(time, value = 0) {
        const media = app.getViewerVideo();
        Object.assign(media, { currentTime: time, value, readyState: 4 });
        media.dispatchEvent(new Event('timeupdate'));
    }
    return { video, frame, pending, paint, advance, samples };
}

test('连续视频先画封面再接入新源，提前点播放保留本次手势，切走不启动旧请求', async t => {
    for (const action of ['等绘制', '立即播放', '切走']) {
        await t.test(action, t => {
            const { video, paint, pending } = switchVideo(t);
            assert.equal(video.poster, 'blob:cover');
            paint();
            assert.equal(video.src, undefined);
            if (action === '立即播放') {
                app.handleVideoViewerAction('toggle-play');
                assert.equal(video.played, 'data/videos/next.mp4');
            } else if (action === '切走') app.releasePhotoViewerMedia();
            paint();
            assert.equal(pending.size, 0);
            assert.equal(video.src, action === '切走' ? undefined : 'data/videos/next.mp4');
        });
    }
});

function playingSurface(t, { waitForFrame = false } = {}) {
    const state = switchVideo(t);
    const { video, frame } = state;
    const frames = [];
    const surface = Object.assign(new EventTarget(), {
        setAttribute() {},
        getContext: () => ({
            drawImage(source, x, y, width, height) {
                assert.equal(source, video);
                if (surface.failed) throw new Error('画面不可绘制');
                frames.push([source.currentTime, width, height]);
                surface.value = source.value;
            }
        }),
        remove() { frame.surface = null; }
    });
    const createSample = document.createElement;
    document.createElement = name => surface.className ? createSample(name) : surface;
    frame.prepend = element => {
        assert.ok(frames.length, '成功画出第一帧后才能接替原生视频');
        frame.surface = element;
    };
    video.readyState = 4;
    video.dispatchEvent(new Event('loadedmetadata'));
    app.handleVideoViewerAction('toggle-play');
    video.value = 110;
    video.dispatchEvent(new Event('playing'));
    assert.equal(frame.surface, undefined, 'playing 事件可能早于第一幅可绘制的画面');
    if (!waitForFrame) video.frameReady();
    return { ...state, frames, surface };
}

test('切换后用当前播放器的连续画面显示视频，暂停定位仍更新，关闭后旧帧不能重新挂载', t => {
    const { video, frame, frames, surface, samples, advance } = playingSurface(t);
    assert.equal(frame.surface, surface);
    assert.deepEqual(frames, [[0, 360, 640]]);
    // 检查的是实际显示的画面，不需要再次从原视频回读像素。
    advance(0.3, 96);
    assert.deepEqual(samples, [110]);
    video.frameReady();
    assert.deepEqual(frames.at(-1), [0.3, 360, 640]);
    video.pause();
    video.dispatchEvent(new Event('pause'));
    assert.equal(video.cancelled, 0);
    video.currentTime = 7;
    video.style.width = '4800px';
    video.dispatchEvent(new Event('seeked'));
    assert.deepEqual(frames.at(-1), [7, 2160, 3840]);
    app.releasePhotoViewerMedia();
    video.frameReady();
    assert.equal(frame.surface, null);
    assert.equal(frames.length, 3);
});

test('起播尚未收到帧回调时立即跟随屏幕刷新，跳过重复帧，收到回调后只保留一条绘制链', t => {
    const { video, frames, pending, paint, surface } = playingSurface(t, { waitForFrame: true });
    let count = 1;
    video.getVideoPlaybackQuality = () => ({ totalVideoFrames: count, droppedVideoFrames: 0 });
    video.value = 0;
    paint();
    assert.equal(surface.value, 0);
    video.currentTime = 0.01;
    paint();
    assert.equal(frames.length, 1);
    count++;
    video.value = 150;
    video.currentTime = 0.02;
    paint();
    assert.equal(surface.value, 150);
    video.currentTime = 0.04;
    video.value = 175;
    paint();
    assert.equal(surface.value, 175, '浏览器分批上报帧数时仍按播放时间更新');
    assert.equal(pending.size, 1);
    video.frameReady();
    assert.equal(pending.size, 0);
    assert.equal(frames.length, 4);
});

test('视频帧回调停止但声音与时间仍前进时改用屏幕刷新，暂停与退出取消绘制', t => {
    const { video, frames, pending, paint, advance } = playingSurface(t);
    advance(0.7, 120);
    assert.equal(pending.size, 1);
    paint();
    video.currentTime = 0.75;
    paint();
    assert.deepEqual(frames.map(([time]) => time), [0, 0.7, 0.75]);
    video.pause();
    video.dispatchEvent(new Event('pause'));
    assert.equal(video.cancelled, 0);
    assert.equal(pending.size, 0);
    app.handleVideoViewerAction('toggle-play');
    video.dispatchEvent(new Event('playing'));
    assert.equal(pending.size, 1);
    app.releasePhotoViewerMedia();
    assert.equal(pending.size, 0);
});

test('绘制失败或丢失上下文后撤下画布，保留原生视频和播放进度', async t => {
    for (const mode of ['绘制失败', '上下文丢失']) {
        await t.test(mode, t => {
            const { video, frame, surface } = playingSurface(t);
            video.currentTime = 7;
            if (mode === '上下文丢失') surface.dispatchEvent(new Event('contextlost'));
            else surface.failed = true;
            video.frameReady();
            assert.equal(frame.surface, null);
            assert.equal(app.getViewerVideo(), video);
            assert.ok(!video.paused && video.currentTime === 7);
        });
    }
});

test('画布缩放后的黑场带轻微色差仍能恢复，真实暗景由亮度和封面共同保护', async t => {
    const { video, advance } = switchVideo(t);
    app.handleVideoViewerAction('toggle-play');
    advance(0.21, 3);
    advance(0.87, 1);
    await Promise.resolve();
    assert.notEqual(app.getViewerVideo(), video);
    assert.equal(app.getViewerVideo().currentTime, 0.87);
});

test('视频进度正常但连续输出纯黑帧、片头封面有画面时，仅重建一次并从原时间续播', async t => {
    const { video, frame, paint, advance, samples } = switchVideo(t);
    paint();
    paint();
    app.handleVideoViewerAction('toggle-play');
    advance(0.23);
    advance(0.52);
    assert.deepEqual(samples, [0]);
    assert.equal(app.getViewerVideo(), video);
    advance(0.81);
    await Promise.resolve();
    const next = app.getViewerVideo();
    assert.notEqual(next, video);
    assert.deepEqual(samples, [0, 0, 127]);
    assert.match(next.played, /^data\/videos\/next\.mp4\?retry=\d+$/);
    assert.deepEqual([next.currentTime, next.paused, next.volume, next.muted, next.playbackRate], [0.81, false, 0.6, true, 1.25]);
    video.frameReady();
    assert.equal(frame.style.visibility, 'hidden');
    next.readyState = 4;
    next.dispatchEvent(new Event('loadedmetadata'));
    assert.equal(frame.style.visibility, '');
    advance(1.1);
    advance(1.78);
    assert.equal(app.getViewerVideo(), next);
    assert.equal(samples.length, 3);
});

test('正常视频只采样一次，暗景、短暂黑帧、黑色片头、拖动或后台播放不会自动重载', async t => {
    for (const mode of ['正常', '暗景', '短暂黑帧', '黑色片头', '拖动', '后台']) {
        await t.test(mode, async t => {
            const { video, advance, samples } = switchVideo(t, { cover: mode === '黑色片头' ? 0 : 160 });
            app.handleVideoViewerAction('toggle-play');
            advance(0.25, mode === '正常' ? 150 : mode === '暗景' ? 4 : 0);
            if (mode === '拖动') video.dispatchEvent(new Event('seeking'));
            document.hidden = mode === '后台';
            advance(0.9, mode === '短暂黑帧' ? 64 : 0);
            advance(1.6);
            await Promise.resolve();
            assert.equal(app.getViewerVideo(), video);
            if (mode === '正常') assert.deepEqual(samples, [150]);
        });
    }
});

test('核对封面期间已暂停、切走或跳转时不恢复旧播放', async t => {
    for (const mode of ['暂停', '切走', '跳转']) {
        await t.test(mode, async t => {
            const wait = Promise.withResolvers();
            const { video, advance } = switchVideo(t, { decode: () => wait.promise });
            app.handleVideoViewerAction('toggle-play');
            advance(0.25);
            advance(0.95);
            if (mode === '暂停') video.pause();
            if (mode === '切走') app.releasePhotoViewerMedia();
            if (mode === '跳转') video.dispatchEvent(new Event('seeking'));
            wait.resolve();
            await wait.promise;
            assert.equal(app.getViewerVideo(), video);
        });
    }
});
