import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOK, bookSection, createCoverBody, fittedBook, solveCover } from '../js/book-model.mjs';
import { chapterSeat } from '../js/bookmark-model.mjs';
import { createPaper, equilibriumBend, solvePaper } from '../js/paper-model.mjs';
import { createMobilePageCurlFrames, createPageCurlFrames, createStackFrames, getCurlDimensions,
    mobileStripCuts, turnDepth } from '../js/page-curl.mjs';
import { meshLayout, meshTrack } from '../js/book-mesh.mjs';
import { caseProfile, createBookView, layerPoint, spreadProfile, viewTransform } from '../js/book-view.mjs';

const near = (a, b, tolerance = 1e-10) => assert.ok(Math.abs(a - b) < tolerance, `${a} ≠ ${b}`);

test('空档到万张纸保持原厚和纸量，装订投影连续增加，封板和章节签能落稳', () => {
    let previous = 0;
    for (const sheets of [5, 21, 159, 160, 161, 240, 1000, 10000]) {
        const material = { ...BOOK, sheets, chapters: { preface: 1, ledger: 2, archive: 3 } };
        const section = bookSection(1, sheets - 1, .5, material);
        near(section.total, sheets * .0001);
        near(section.left + section.right + section.moving, section.total);
        const fitted = fittedBook(material);
        const body = createCoverBody(sheets - 1, fitted);
        assert.ok(body.section.closed > previous);
        previous = body.section.closed;
        assert.ok(body.section.total < .0208);
        if (sheets <= 160) near(body.section.total, section.total);
        near(body.section.right, fitted.paper);
        near(chapterSeat('archive', 1, 1, fitted).z, (sheets - 3) * fitted.paper);
        for (const closing of [true, false]) {
            const last = solveCover(body, closing, closing ? 920 : 1040).poses.at(-1);
            near(last.angle, closing ? 0 : Math.PI);
            assert.ok(last.quiet >= 3);
        }
    }
});

test('跨页增加实际质量、抗弯刚度和阻力，同样的页距不因书本总厚改变手感', () => {
    const material = { ...BOOK, sheets: 10002 };
    const sheet = createPaper({ material });
    let previous = sheet;
    for (const layers of [2, 4, 5, 30, 160, 600, 1000, 10000]) {
        const body = createPaper({ material, from: 1, to: layers + 1 });
        const reverse = createPaper({ material, from: layers + 1, to: 1, backwards: true });
        near(body.moving, layers * BOOK.paper);
        near(body.left + body.moving + body.right, material.sheets * BOOK.paper);
        near(body.mass, layers * sheet.mass);
        near(reverse.spring, body.spring);
        near(createPaper({ material: { ...BOOK, sheets: layers + 2 }, to: layers }).spring, body.spring);
        assert.ok(body.resistance > previous.resistance);
        assert.ok(body.spring / layers > previous.spring / previous.layers);
        assert.ok(equilibriumBend(body, Math.PI / 2) < equilibriumBend(previous, Math.PI / 2));
        for (const mobile of [false, true]) {
            const track = solvePaper(body, { mobile });
            near(track.poses.at(-1).angle, Math.PI);
            assert.ok(track.duration > solvePaper(sheet, { mobile }).duration);
        }
        previous = body;
    }
    const bundle = createPaper({ material, from: 1, to: 10001, grip: .78 });
    near(solvePaper(bundle).poses.at(-1).angle, Math.PI);
});

test('两页在书沟相接，分层切线随拱肩起伏，首尾薄页下的空隙不计入叠厚', () => {
    for (const compact of [false, true]) for (const [left, right] of [[.35, 52], [36, 36], [52, .35]]) {
        const curve = spreadProfile(1144, left, right, compact);
        const mid = (curve.length - 1) / 2;
        assert.equal(mid, compact ? 6 : 12);
        near(curve[0].x, 0);
        near(curve[mid].u, 572);
        near(curve[mid].x, 572 + (left - right) / 2);
        near(curve.at(-1).x, 1144);
        near(curve[0].z, left);
        near(curve.at(-1).z, right);
        near(curve[mid].z, 0);
        for (const [i, point] of curve.entries()) {
            if (i) assert.ok(point.x > curve[i - 1].x);
            if (i === mid) {
                near(point.underside, 0);
                continue;
            }
            assert.ok(point.underside >= 0 && point.underside < point.z);
            if (point.z < 1) continue;
            if ((i < mid ? left : right) < 1) assert.ok(point.z - point.underside < 1);
        }
        for (const layer of [0, .25, .5, .85, 1]) {
            const heights = curve.map((point, i) => layerPoint(point, i < mid ? -left : right, layer).z);
            for (const side of [heights.slice(0, mid + 1), heights.slice(mid)]) {
                assert.ok(Math.max(...side) > Math.max(side[0], side.at(-1)));
            }
        }
    }
});

test('所有页根按纸厚等距落在脊布上，翻页只改变纸层分向，折槽和两块封板保持原位', () => {
    const width = 1144, scale = 750 / BOOK.height;
    for (const sheets of [5, 100, 3000]) {
        const material = fittedBook({ ...BOOK, sheets });
        const paper = material.paper * scale;
        const { board, closed, openSpine } = bookSection(0, 0, 0, material);
        assert.ok(openSpine > closed);
        for (const position of [1, Math.floor(sheets / 2), sheets - 1]) {
            const left = position * paper, right = (sheets - position) * paper;
            const points = spreadProfile(width, left, right);
            const fold = points[(points.length - 1) / 2];
            for (let n = 0; n <= sheets; n++) {
                const root = n <= position
                    ? layerPoint(fold, -left, (position - n) / position)
                    : layerPoint(fold, right, (n - position) / (sheets - position));
                near(root.x, width / 2 + (n - sheets / 2) * paper);
                near(root.z, 0);
            }
        }
        for (const shut of [false, true]) {
            const span = shut ? closed : openSpine;
            const points = caseProfile(span, board, shut);
            near(points[0].x, 0);
            near(points[0].z, shut ? 0 : -board);
            if (!shut) assert.ok(points[1].z > points[0].z && points[1].z > points[2].z);
            assert.ok(points[3].z < points[0].z);
            for (const [i, point] of points.entries()) {
                if (i) assert.ok(point.x > points[i - 1].x);
                near(point.x + points.at(-1 - i).x, span);
                near(point.z, points.at(-1 - i).z);
            }
        }
    }
});

test('厚纸叠的网格和分条共用两面与三条切边，顶点数及纹理尺寸与张数无关', () => {
    const width = 385, height = 680, count = 12;
    assert.equal(turnDepth(createPaper(), width), 0);
    assert.equal(turnDepth(createPaper({ to: 2 }), width), 0);
    assert.ok(turnDepth(createPaper({ to: 2 }), 820) >= 1);
    for (const mobile of [false, true]) for (const backwards of [false, true]) {
        for (const layers of [5, 145, 5000]) {
            const paper = createPaper({ material: { ...BOOK, sheets: layers + 2 }, to: layers, backwards });
            const depth = turnDepth(paper, width);
            near(depth, width * layers * paper.fitted.paper / paper.span);
            const dimensions = getCurlDimensions(width, height, depth);
            const cuts = mobile ? mobileStripCuts(width, count, 1.5) : null;
            const layout = meshLayout({ width, height, depth, count, dimensions, cuts, backwards }, 0);
            assert.equal(layout.width, width * 2);
            assert.equal(layout.height, height);
            assert.equal(layout.length, 4 * (count + 1) * 2 * 6);
            const track = solvePaper(paper, { mobile });
            const frames = mesh => mobile
                ? createMobilePageCurlFrames(width, count, 1.5, track, cuts, mesh, depth)
                : createPageCurlFrames(width, height, backwards, count, track, mesh, depth);
            const css = frames(false);
            const mesh = meshTrack(frames(true), layout, []);
            const face = layout.vertices * 6;
            for (const k of [0, 12, 24, 36, 48]) {
                const points = mesh[k];
                assert.ok(points.every(Number.isFinite));
                for (let i = 0; i < count; i++) {
                    const values = css[i][k].transform.slice(9, -1).split(',').map(Number);
                    const offset = !mobile && !backwards ? width : 0;
                    near(points[12 * i], offset + values[12], .0001);
                    near(points[12 * i + 2], values[14], .0001);
                    near(points[face + 12 * i], offset + values[12] - depth * values[8], .0001);
                    near(points[face + 12 * i + 2], values[14] - depth * values[10], .0001);
                    const step = mobile ? cuts[i + 1] - cuts[i] : width / count;
                    near(Math.hypot(values[0], values[2]) * step, step);
                }
                // 遍历天头、书口和地脚，检查切边与纸面顶点完全重合。
                const outline = Array.from({ length: count + 1 }, (_, i) => i * 2);
                outline.push(...outline.map(i => i + 1).reverse());
                outline.forEach((vertex, i) => {
                    for (const side of [0, 1]) {
                        const a = side * face + 6 * vertex, b = face * 2 + 12 * i + 6 * side;
                        assert.deepEqual(points.subarray(a, a + 3), points.subarray(b, b + 3));
                        assert.equal(points[b + 5], -2);
                    }
                });
            }
        }
    }
});

test('手机倒放与手持回翻都用当前纸叠比例，左右书口一起复位', () => {
    const paper = createPaper({ material: { ...BOOK, sheets: 52 }, from: 48, to: 2, backwards: true });
    const track = solvePaper(paper, { mobile: true });
    const fill = key => Number(key.transform.slice(7, -1));
    for (const reversed of [false, true]) {
        const geometry = { cuts: mobileStripCuts(390, 12, 2), backwards: reversed };
        const left = createStackFrames(track, paper, 'left', geometry);
        const right = createStackFrames(track, paper, 'right', geometry);
        near(fill(left[0]), (reversed ? 2 : 48) / 52);
        near(fill(left.at(-1)), (reversed ? 48 : 2) / 52);
        left.forEach((key, i) => near(fill(key) + fill(right[i]), 1));
        const upright = { poses: [{ angle: Math.PI / 2 }] };
        const depth = turnDepth(paper, 390);
        const visible = side => fill(createStackFrames(upright, paper, side, { ...geometry, depth })[0]);
        near(visible('left'), 2 / 52);
        near(visible('right'), 4 / 52);
        near(visible('left') + visible('right') + paper.layers / 52, 1);
    }
});

test('桌面取景在整周旋转和大俯角下为封板、书签与厚度留出空间', () => {
    for (const width of [480, 1410]) {
        const height = 752, depth = 210, roomX = 385, roomY = 246;
        for (let yaw = -180; yaw <= 180; yaw += 15) for (const pitch of [-82, -25, 0, 54, 82]) {
            const style = viewTransform({ width, height, depth, roomX, roomY }, yaw, pitch);
            const [, distance, scale] = style.match(/^perspective\(([\d.]+)px\) scale3d\(([\d.]+),/).map(Number);
            const a = Math.PI * yaw / 180, b = Math.PI * pitch / 180;
            for (const x of [-width / 2, width / 2]) for (const y of [-height / 2, height / 2]) {
                for (const z of [-depth / 2, depth / 2]) {
                    const u = z * Math.cos(a) - x * Math.sin(a);
                    const zoom = scale / (1 - scale * (y * Math.sin(b) + u * Math.cos(b)) / distance);
                    assert.ok(Math.abs((x * Math.cos(a) + z * Math.sin(a)) * zoom) <= roomX + 1e-8);
                    assert.ok(Math.abs((y * Math.cos(b) - u * Math.sin(b)) * zoom) <= roomY + 1e-8);
                }
            }
        }
    }
});

test('桌面解锁才接收鼠标，连续移动合并绘制，回正和中断释放指针与临时截面', t => {
    const saved = { window: globalThis.window, document: globalThis.document,
        requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    t.after(() => {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    });
    const nodes = new Set(), frames = new Map();
    function element() {
        const classes = new Set();
        const node = Object.assign(new EventTarget(), {
            style: { setProperty() {}, removeProperty() {} },
            classList: { add: name => classes.add(name), remove: (...names) => names.forEach(name => classes.delete(name)),
                toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
            append(child) { nodes.add(child); }, remove() { nodes.delete(this); },
            setAttribute(name, value) { this[name] = value; }, querySelectorAll: () => [],
            getBoundingClientRect: () => ({ width: 500, height: 700 }),
            setPointerCapture(id) { this.pointer = id; }, hasPointerCapture(id) { return this.pointer === id; },
            releasePointerCapture() { this.pointer = null; }
        });
        return node;
    }
    globalThis.window = Object.assign(element(), { innerWidth: 1360, innerHeight: 850 });
    globalThis.document = Object.assign(element(), { body: element(), createElement: element });
    let nextFrame = 0;
    globalThis.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame; };
    globalThis.cancelAnimationFrame = id => frames.delete(id);
    let animation, paints = 0;
    const shell = element(), label = {}, button = Object.assign(element(), { querySelector: () => label, focus() {} });
    shell.animate = () => (animation = { cancel() {} });
    const spread = { parentElement: { querySelector: element } };
    const view = createBookView({ shell, spread, closedBookCover: element() }, button, () => false);
    const book = { material: BOOK, fitted: BOOK, pages: 318 };
    const send = (target, type, values) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), values));
    const byName = name => [...nodes].find(node => node.className === name);
    view.toggle(book, 0);
    const layer = byName('book-view-surface');
    assert.match(byName('book-view-hint').textContent, /^共 318 页/);
    assert.equal(button['aria-pressed'], 'false');
    assert.equal(shell.inert, true);
    const before = shell.style.transform;
    const pointer = { isPrimary: true, pointerType: 'mouse', pointerId: 2, button: 0, clientX: 130, clientY: 310 };
    send(layer, 'pointerdown', { ...pointer, pointerType: 'touch' });
    assert.equal(layer.pointer, undefined);
    send(layer, 'pointerdown', pointer);
    for (let i = 1; i <= 24; i++) send(layer, 'pointermove', { ...pointer, clientX: 130 + i * 7 });
    assert.equal(frames.size, 1);
    assert.equal(shell.style.transform, before);
    for (const callback of frames.values()) { callback(); paints++; }
    frames.clear();
    assert.equal(paints, 1);
    assert.notEqual(shell.style.transform, before);
    assert.equal(send(document, 'keydown', { key: 'Escape' }), false);
    assert.equal(layer.pointer, null);
    animation.onfinish();
    assert.equal(button['aria-pressed'], 'true');
    assert.equal(shell.inert, false);
    assert.equal(shell.style.transform, '');
    assert.equal(byName('binding-volume'), undefined);
    assert.equal(byName('book-view-surface'), undefined);
    assert.equal(send(document, 'keydown', { key: 'ArrowRight' }), true);
    view.toggle(book, 0);
    send(document, 'keydown', { key: 'ArrowRight' });
    view.reset();
    assert.equal(frames.size, 0);
    assert.equal(shell.inert, false);
});
