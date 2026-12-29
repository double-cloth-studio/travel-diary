import test from 'node:test';
import assert from 'node:assert/strict';
import { createPageCurlFrames, createMobilePageCurlFrames, createClipFrames,
    getCurlDimensions, mobileStripCuts } from '../js/page-curl.mjs';
import { canTryDesktopMesh, createPaperMesh, meshLayout, meshTrack, reservePaperBuffer, sampleMesh, supportsPaperMesh } from '../js/book-mesh.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < .0002, `${a} 不接近 ${b}`);
const elements = s => s.slice(s.indexOf('(') + 1, -1).split(',').map(Number);

function scenario(mobile, backwards, width = 571.25, height = 708.25, count = 24, gripY = 1) {
    const cuts = mobile ? mobileStripCuts(width, count, 1.25) : null;
    const dimensions = mobile ? null : getCurlDimensions(width, height, 0, gripY);
    const frames = mesh => mobile
        ? createMobilePageCurlFrames(width, count, 1.25, undefined, cuts, mesh)
        : createPageCurlFrames(width, height, backwards, count, undefined, mesh, 0, dimensions);
    return { geometry: { width, height, count, backwards, dimensions, cuts }, full: frames(false), compact: frames(true) };
}

test('网格复用纸带的首尾点、法线和材料坐标，正反翻与手机均连续', () => {
    for (const mobile of [false, true]) for (const backwards of [true, false]) {
        const cases = [[272, 757, 12], [390, 742, 18], [571.25, 708.25, 24]];
        if (!mobile) cases.push([572, 708, 24, .1], [390, 742, 18, .5]);
        for (const [width, height, count, gripY] of cases) {
            const { geometry, full, compact } = scenario(mobile, backwards, width, height, count, gripY);
            const layout = meshLayout(geometry, 0);
            const track = meshTrack(compact, layout, []);
            const out = new Float32Array(layout.length);
            assert.equal(track.length, 49);
            assert.equal(out.length, (count + 1) * 2 * 6);
            for (let i = 0; i < track.length; i++) {
                sampleMesh(track, i / 48, out);
                assert.ok(out.every(Number.isFinite));
                for (let j = 0; j < count; j++) {
                    const f = full[j][i], part = compact[j][i];
                    assert.deepEqual(part.first, f.first);
                    assert.deepEqual(part.last, f.last);
                    assert.equal(part.transform, undefined, '无需构造另一套 CSS 矩阵字符串');
                    const matrix = elements(f.transform);
                    const widthStep = mobile ? geometry.cuts[j + 1] - geometry.cuts[j] : geometry.dimensions.extent / count;
                    const heightStep = mobile ? height : geometry.dimensions.stripHeight;
                    const first = (2 * j) * 6;
                    const other = first + 12;
                    for (const p of [first, first + 6]) {
                        const y = p === first ? 0 : heightStep;
                        near(out[p], matrix[12] + matrix[4] * y + (mobile || backwards ? 0 : width));
                        near(out[p + 1], matrix[13] + matrix[5] * y);
                        near(out[p + 2], matrix[14] + matrix[6] * y);
                        near(Math.hypot(out[p] - out[p + 12], out[p + 1] - out[p + 13], out[p + 2] - out[p + 14]), widthStep);
                        near(Math.hypot(out[p + 3] - out[p + 15], out[p + 4] - out[p + 16]), widthStep);
                    }
                    near(Math.hypot(out[first] - out[first + 6], out[first + 1] - out[first + 7]), heightStep);
                    assert.ok(out[other + 3] > out[first + 3]);
                }
            }
            sampleMesh(track, -.1, out);
            assert.deepEqual(out, track[0]);
            sampleMesh(track, 1.1, out);
            assert.deepEqual(out, track.at(-1));
            sampleMesh(track, .5 / 48, out);
            for (let k = 0; k < out.length; k++) near(out[k], (track[0][k] + track[1][k]) / 2);
        }
    }
});

test('回形针使用独立的刚性切面，与同一时刻的纸面投影和遮挡方向对齐', () => {
    for (const mobile of [true, false]) for (const backwards of [false, true]) {
        const { geometry, full, compact } = scenario(mobile, backwards);
        const { width } = geometry;
        const anchors = [false, true].map(back => ({ width, x: 97, y: 140, wire: 16, backwards, back, mobile }));
        const layout = meshLayout(geometry, anchors.length);
        const track = meshTrack(compact, layout, anchors);
        assert.equal(layout.length, (2 * 25 + 6 * anchors.length) * 6);
        for (const [j, anchor] of anchors.entries()) {
            const keys = createClipFrames(full, anchor);
            for (const [i, { transform }] of keys.entries()) {
                const matrix = elements(transform), vertices = track[i], base = (50 + 6 * j) * 6;
                const rect = layout.tiles[j];
                for (let p = base; p < base + 36; p += 6) {
                    const x = vertices[p + 3] - rect.x, y = vertices[p + 4] - rect.y;
                    assert.ok(vertices[p + 4] > geometry.height);
                    assert.ok(vertices[p + 5] > 1);
                    for (let k = 0; k < 3; k++) {
                        const origin = k === 0 && !mobile && !backwards ? width : 0;
                        near(vertices[p + k], origin + matrix[12 + k] + matrix[k] * x + matrix[4 + k] * y);
                    }
                }
            }
        }
    }
});

test('纹理只分配当前可见区域，纸夹不会覆盖页图，极端尺寸直接回退', () => {
    const geometry = { width: 390, height: 752, cuts: [0, 390], count: 1 };
    const layout = meshLayout(geometry, 23);
    assert.equal(layout.width, 780);
    assert.ok(layout.height > 752 && layout.height <= 876);
    assert.equal(new Set(layout.tiles.map(t => [t.x, t.y].join())).size, 23);
    for (const { x, y } of layout.tiles) {
        assert.ok(x >= 16 && x + 26 <= layout.width && y - 16 >= geometry.height && y + 36 <= layout.height);
    }
    for (const dim of [0, Infinity, NaN, -1, 1e6]) {
        assert.equal(meshLayout({ ...geometry, width: dim }, 3), null);
        assert.equal(meshLayout({ ...geometry, height: dim }, 3), null);
    }
    assert.equal(meshLayout(geometry, 10000), null);
});

test('图集只上传一次，等待、丢失与超时均释放资源，迟到回调碰不到下一页', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const values = [], frames = new Map();
    let uid = 0, uploads = 0, buffers = 0, textures = 0, fences = 0, expired = true;
    const browser = new EventTarget();
    browser.innerWidth = 1330;
    browser.innerHeight = 800;
    class Canvas extends EventTarget {
        style = {};
        setAttribute() {}
        append(node) { this.source = node; }
        remove() { this.parent = null; }
        replaceChildren() { this.source = null; }
        requestPaint() {}
        getContext() {
            assert.deepEqual([this.width, this.height], [1330, 800], '先定初始尺寸，再创建图形上下文');
            return gl;
        }
        getElementImageDefaultSize() { return { width: 1142.5, height: 708.25 }; }
    }
    class Context {
        texElementSubImage2D() { uploads++; }
        texImage2D(type, level, internal, width, height) { assert.deepEqual([width, height], [1143, 709]); }
        createProgram() { return {}; }
        createShader() { return {}; }
        getProgramParameter() { return true; }
        createBuffer() { buffers++; return {}; }
        deleteBuffer() { buffers--; }
        createTexture() { textures++; return {}; }
        deleteTexture() { textures--; }
        fenceSync() { fences++; return {}; }
        deleteSync() { fences--; }
        clientWaitSync() { return expired ? this.TIMEOUT_EXPIRED : this.CONDITION_SATISFIED; }
        getError() { return this.NO_ERROR; }
        isContextLost() { return false; }
        bufferSubData(target, start, data) { values.push(data.slice()); }
    }
    const canvas = new Canvas(), gl = new Context();
    gl.canvas = canvas;
    gl.TIMEOUT_EXPIRED = 1;
    gl.CONDITION_SATISFIED = 2;
    gl.NO_ERROR = 0;
    for (const name of ['shaderSource', 'compileShader', 'attachShader', 'deleteShader', 'linkProgram', 'useProgram',
        'enable', 'blendFunc', 'pixelStorei', 'getUniformLocation', 'viewport', 'uniform2f', 'uniform4f', 'bindBuffer',
        'bufferData', 'enableVertexAttribArray', 'vertexAttribPointer', 'bindTexture', 'texParameteri', 'flush',
        'clear', 'drawArrays']) gl[name] = () => {};
    const globals = {
        window: browser, document: { createElement: () => canvas },
        HTMLCanvasElement: Canvas, WebGL2RenderingContext: Context,
        requestAnimationFrame(fn) { frames.set(++uid, fn); return uid; },
        cancelAnimationFrame(id) { frames.delete(id); }
    };
    for (const [name, value] of Object.entries(globals)) {
        const previous = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { configurable: true, value });
        t.after(() => {
            if (previous) Object.defineProperty(globalThis, name, previous);
            else delete globalThis[name];
        });
    }
    const { geometry, compact } = scenario(false, false);
    geometry.perspective = 2600;
    const layout = meshLayout(geometry, 0);
    const host = { getBoundingClientRect: () => ({ top: 30 }), prepend(node) { node.parent = this; } };
    const signal = [];
    const clean = () => {
        assert.deepEqual([buffers, textures, fences, frames.size], [0, 0, 0, 0]);
        assert.equal(canvas.parent, null);
        assert.equal(canvas.source, null);
        assert.equal(canvas.onpaint, null);
    };
    function start(submitted) {
        const node = { style: {}, setAttribute() {}, remove() { canvas.source = null; } };
        const mesh = createPaperMesh(host, layout, node, [], () => { signal.push('丢失'); mesh.clear(); });
        mesh.prepare(ok => {
            signal.push(ok);
            if (!ok) mesh.clear();
        }, submitted);
        return mesh;
    }
    function advance() {
        const fn = frames.get(uid);
        frames.delete(uid);
        fn();
    }

    assert.ok(canTryDesktopMesh(), '查询重试状态不要求提前创建上下文');
    assert.ok(supportsPaperMesh());
    assert.deepEqual([canvas.width, canvas.height], [1330, 800], '初次翻页前已备好视口缓冲');
    const old = start();
    assert.equal(canvas.width, 1330, '首张直接使用已就绪的缓冲区');
    const stale = canvas.onpaint;
    old.clear();
    old.clear();
    clean();
    const moved = reservePaperBuffer({ ...geometry, maxSheet: 615 });
    assert.equal(canvas.width, 1330, '书签换侧时保留视口像素缓冲');
    assert.equal(moved.outputWidth, 1230, '纸面仍按实际开本投影');
    const next = start(() => assert.equal(fences, 0, '首幅绘制和上传共用其后的显卡回执'));
    stale();
    assert.equal(uploads, 0);
    canvas.onpaint();
    assert.equal(canvas.source, null);
    advance();
    assert.deepEqual(signal, []);
    expired = false;
    advance();
    assert.deepEqual(signal, [true]);
    next.project(compact, 0);
    next.draw(.45);
    next.project(compact, 0);
    assert.notDeepEqual(values[0], values[1]);
    assert.deepEqual(values[1], values[2], '折返首帧接续上一幅显示的顶点');
    assert.equal(uploads, 1);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    assert.equal(supportsPaperMesh(), false);
    clean();
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.ok(supportsPaperMesh());
    const width = canvas.width;
    const cancelled = start(() => cancelled.clear());
    canvas.onpaint();
    clean();
    start();
    canvas.onpaint();
    const late = frames.get(uid);
    expired = true;
    t.mock.timers.tick(999);
    assert.equal(fences, 1, '未到回执期限仍保留图集');
    t.mock.timers.tick(1);
    late();
    clean();
    assert.deepEqual(signal, [true, '丢失', false]);
    assert.ok(canTryDesktopMesh(), '首次显卡回执超时只影响本页');
    // 首帧交接前的失败交给翻页控制器换用纸带。已播放的图层才调用中止入口。
    start();
    const lostPaint = canvas.onpaint;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    lostPaint();
    clean();
    assert.equal(canTryDesktopMesh(), false);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.ok(canTryDesktopMesh(), '恢复后的上下文可用于下一次翻页');
    const refuse = () => { throw new DOMException('无法绘制图集', 'InvalidStateError'); };
    canvas.requestPaint = refuse;
    start();
    clean();
    assert.equal(canTryDesktopMesh(), false, '明确拒绝绘制时避免连续重试');
    delete canvas.requestPaint;
    gl.texElementSubImage2D = refuse;
    start();
    canvas.onpaint();
    clean();
    delete gl.texElementSubImage2D;
    assert.deepEqual(signal, [true, '丢失', false, false, false, false]);
    assert.equal(canvas.width, width);

    // 浏览器阻塞到定时器先于下一帧触发时，已经完成的上传仍应交给网格。
    const delayed = start();
    t.mock.timers.tick(850);
    canvas.onpaint();
    const queued = frames.get(uid);
    t.mock.timers.tick(999);
    assert.equal(fences, 1, '绘制图集耗费的时间不能挤占上传回执的期限');
    expired = false;
    t.mock.timers.tick(1);
    assert.deepEqual(signal, [true, '丢失', false, false, false, false, true]);
    assert.equal(frames.size, 0);
    queued();
    assert.equal(signal.length, 7);
    delayed.clear();
    clean();
    start();
    const notPainted = canvas.onpaint;
    t.mock.timers.tick(1000);
    notPainted();
    assert.deepEqual(signal, [true, '丢失', false, false, false, false, true, false]);
    clean();
    assert.ok(canTryDesktopMesh(), '成功上传后，下一次超时仍可重试');
    let now = 10000;
    t.mock.method(performance, 'now', () => now);
    start();
    canvas.onpaint();
    expired = true;
    t.mock.timers.tick(1000);
    clean();
    assert.equal(signal.length, 9);
    assert.equal(signal.at(-1), false);
    now += 4999;
    assert.equal(canTryDesktopMesh(), false, '连续两页超时后暂停重试');
    now++;
    assert.ok(canTryDesktopMesh(), '五秒后重新允许网格翻页');
    expired = false;
    t.mock.timers.tick(5000);
    assert.deepEqual([canvas.width, canvas.height], [1, 1]);

    const resumed = reservePaperBuffer(geometry);
    assert.deepEqual([canvas.width, canvas.height], [Math.round(resumed.outputWidth), browser.innerHeight],
        '空闲回收后可立即按开本尺寸重新分配');
    t.mock.timers.tick(5000);
    assert.deepEqual([canvas.width, canvas.height], [1, 1]);
    // 连翻期间复用原缓冲，回收后才按新档位减少采样。两面各画一次，切边不能沿用背面剔除。
    browser.devicePixelRatio = 2;
    const draws = [];
    let cull;
    Object.assign(gl, {
        FRONT: 1, BACK: 2, CULL_FACE: 3,
        cullFace(side) { cull = side; },
        disable(cap) { if (cap === this.CULL_FACE) cull = null; },
        drawArrays() { draws.push(cull); }
    });
    function turnBundle(count) {
        const { width, height } = geometry;
        const backwards = count === 18;
        const depth = 25;
        const dimensions = getCurlDimensions(width, height, depth);
        const bundle = meshLayout({ ...geometry, dimensions, depth, count, backwards }, 0);
        const source = { style: {}, setAttribute() {}, remove() { canvas.source = null; } };
        const mesh = createPaperMesh(host, bundle, source, [], () => assert.fail('正常翻页不应中止'));
        mesh.prepare(ok => assert.ok(ok));
        canvas.onpaint();
        advance();
        assert.ok(canvas.width >= 2 * width);
        mesh.project(createPageCurlFrames(width, height, backwards, count, undefined, true, depth, dimensions), 0);
        assert.deepEqual(draws.splice(0), backwards ? [gl.FRONT, gl.BACK, null] : [gl.BACK, gl.FRONT, null]);
        mesh.clear();
        clean();
        return canvas.width * canvas.height;
    }
    let area = Infinity;
    for (const count of [24, 18, 12]) {
        if (count < 24) {
            assert.equal(turnBundle(count), area);
            t.mock.timers.tick(5000);
            assert.deepEqual([canvas.width, canvas.height], [1, 1]);
        }
        const nextArea = turnBundle(count);
        assert.ok(nextArea < area);
        area = nextArea;
    }
    browser.devicePixelRatio = 1;
    assert.ok(turnBundle(12) < area);
    browser.innerHeight = 768;
    turnBundle(12);
    assert.equal(canvas.height, 768);
    // 同一开本正反翻动，纸折位置会变。画布的中心仍在转轴上，等待图片时沿用上次分配。
    const book = { ...geometry, maxSheet: 610 };
    const forward = reservePaperBuffer({ ...book, width: 580 });
    assert.equal(canvas.width, 1220);
    assert.equal(forward.padding, 30);
    t.mock.timers.tick(4990);
    const back = reservePaperBuffer({ ...book, backwards: true, width: 560 });
    assert.equal(back.padding, 50);
    assert.equal(back.outputWidth, forward.outputWidth);
    t.mock.timers.tick(20);
    assert.equal(canvas.width, 1220);
    t.mock.timers.tick(5000);
    assert.deepEqual([canvas.width, canvas.height], [1, 1], '预留后取消也要回收');
});
