import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOK, bookSection, createCoverBody, fittedBook, solveCover } from '../js/book-model.mjs';
import { chapterSeat } from '../js/bookmark-model.mjs';
import { createPaper, equilibriumBend, solvePaper } from '../js/paper-model.mjs';
import { createMobilePageCurlFrames, createPageCurlFrames, createStackFrames, getCurlDimensions,
    mobileStripCuts, turnDepth } from '../js/page-curl.mjs';
import { meshLayout, meshTrack } from '../js/book-mesh.mjs';
import { caseProfile, createBookView, layerPoint, moveView, pageTransform, rotateView, spreadProfile, viewFrame, viewTransform } from '../js/book-view.mjs';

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

test('纸背反向铺到天头，首张、中段和末张的每片纸面都与各自切边相接', () => {
    for (const compact of [false, true]) for (const left of [.35, 28, 55.65]) {
        const right = 56 - left;
        const curve = spreadProfile(1144, left, right, compact);
        const peak = Math.max(...curve.map(p => p.z));
        const mid = (curve.length - 1) / 2;
        for (const [half, edge] of [[curve.slice(0, mid + 1), -left], [curve.slice(mid), right]]) {
            for (const back of [false, true]) {
                const points = back ? half.map(p => layerPoint(p, edge, 1)) : half;
                for (let i = 1; i < points.length; i++) {
                    const a = points[i - 1], b = points[i];
                    const m = pageTransform(a, b, peak, back).slice(9, -1).split(',').map(Number);
                    const span = back ? b.x - a.x : b.u - a.u;
                    assert.ok(span > 0);
                    near(m[12], a.x);
                    near(peak + m[14], a.z);
                    near(m[12] + m[0] * span, b.x);
                    near(peak + m[14] + m[2] * span, b.z);
                    near(m[5], back ? -1 : 1);
                    near(m[10], m[5]);
                }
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
            for (const point of points) {
                if (Math.abs(point.u - width / 2) >= Math.max(72, 1.15 * (left + right))) near(point.x, point.u);
            }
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
            if (shut) {
                near(points[3].x, BOOK.spineRadius);
                near(points[3].z, -BOOK.spineRadius);
                near(points.at(-4).x - points[3].x, closed - 2 * BOOK.spineRadius);
            }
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

test('视角输入只限制俯仰，水平连续绕转和斜拖不产生侧倾，抵达极限后能立即回拉', () => {
    let yaw = 0, pitch = 0;
    for (let i = 0; i < 1080; i++) {
        ({ yaw, pitch } = moveView(yaw, pitch, 10, 10));
        assert.ok(yaw >= -180 && yaw < 180);
        assert.equal(pitch, Math.min(88, (i + 1) * 10));
    }
    assert.equal(yaw, 0);
    assert.deepEqual(moveView(yaw, pitch, -370, -1), { yaw: -10, pitch: 87 });
    assert.deepEqual(moveView(yaw, pitch, 725, -540), { yaw: 5, pitch: -88 });
    assert.deepEqual(moveView(179, -88, 4, 1), { yaw: -177, pitch: -87 });
    assert.deepEqual(moveView(-179, 0, -4, -3), { yaw: 177, pitch: -3 });
});

test('四元数跨轴合成、反向和连续整周不改变角度或尺度', () => {
    const start = [0, 0, 0, 1];
    for (const [dx, dy] of [[10, 0], [0, 10], [-6, -8]]) {
        let rotation = start;
        for (let i = 1; i <= 1080; i++) {
            rotation = rotateView(rotation, dx, dy);
            near(Math.hypot(...rotation), 1);
            near(rotation[3], Math.cos(i * Math.PI / 36));
        }
    }
    const inverted = rotateView(start, 0, 180);
    const across = rotateView(inverted, 90, 0);
    near(across[0], Math.SQRT1_2);
    near(across[2], -Math.SQRT1_2);
    const back = rotateView(rotateView(across, -90, 0), 0, -180);
    near(back[3], 1);
});

test('正常桌面沿用阅读倍率，原书超出窗口时按包围球取景，整周旋转和大俯角下保持倍率', () => {
    for (const width of [519, 1182]) {
        const { scale } = viewFrame({ width, height: 750, depth: 100, roomX: 669, roomY: 425 });
        assert.equal(scale, 1);
    }
    for (const width of [480, 1410]) {
        const height = 752, depth = 210, roomX = 385, roomY = 246;
        const camera = viewFrame({ width, height, depth, roomX, roomY });
        for (let yaw = -180; yaw <= 180; yaw += 15) for (const pitch of [-180, -108, -90, -88, -82, -25, 0, 54, 82, 88, 90, 136, 180]) {
            const rotation = rotateView(rotateView([0, 0, 0, 1], yaw, 0), 0, pitch);
            const style = viewTransform(camera, rotation);
            const [, distance, scale] = style.match(/^perspective\(([\d.]+)px\) scale3d\(([\d.]+),/).map(Number);
            near(scale, camera.scale);
            near(distance, camera.distance);
            assert.ok(viewTransform(camera, rotation, 2).includes(`scale3d(${2 * scale},${2 * scale},${2 * scale})`));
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
            style: { setProperty(key, value) { this[key] = value; }, removeProperty(key) { delete this[key]; } },
            classList: { add: name => classes.add(name), contains: name => classes.has(name),
                remove: (...names) => names.forEach(name => classes.delete(name)),
                toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
            append(child) { nodes.add(child); child.parentElement = this; }, remove() { nodes.delete(this); },
            setAttribute(name, value) { this[name] = value; }, querySelectorAll: () => [],
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 700 }),
            cloneNode() { return Object.assign(element(), { className: this.className }); },
            before(child) { this.parentElement.append(child); },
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
    shell.animate = (_, options) => (animation = { ...options, cancel() {} });
    const links = ['preface', 'ledger', 'archive'].map(routeLink => ({ dataset: { routeLink } }));
    const tabs = links.map(element);
    tabs.forEach((tab, i) => { tab.getBoundingClientRect = () => ({ left: 500, top: 108 + 60 * i, width: 42, height: 48 }); });
    shell.querySelectorAll = () => links;
    const host = Object.assign(element(), { querySelectorAll: () => tabs });
    const spread = { parentElement: { querySelector: () => host } };
    let reduced = false;
    const view = createBookView({ shell, spread, closedBookCover: element() }, button, () => reduced);
    const material = { ...BOOK, chapters: { preface: 1, ledger: 2, archive: 3 } };
    const book = { material, fitted: material, pages: 318 };
    const send = (target, type, values) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), values));
    const byName = name => [...nodes].find(node => node.className === name);
    view.toggle(book, 0);
    const ratio = 700 / BOOK.height;
    const section = bookSection(0);
    near(parseFloat(shell.style['--view-center']), -section.closed * ratio / 2);
    const joint = byName('binding-joint');
    const lining = byName('binding-slice binding-lining');
    const paper = byName('binding-slice binding-paper');
    const guard = byName('binding-slice binding-guard');
    const depth = node => parseFloat(node.style['--depth']);
    const top = node => parseFloat(node.style.transform.slice('translateZ('.length));
    near(parseFloat(joint.style.width), section.closed * ratio);
    near(parseFloat(lining.style.width) + depth(joint), section.board * ratio);
    near(top(lining), top(paper));
    near(depth(lining), depth(paper) + depth(guard));
    near(depth(paper), BOOK.sheets * BOOK.paper * ratio);
    near(top(guard), top(paper) - depth(paper));
    near(top(guard) - depth(guard), (-section.closed + section.board) * ratio);
    assert.equal(paper.style.inset.split(' ').at(-1), lining.style.width);
    assert.equal(guard.style.inset, paper.style.inset);
    tabs.forEach((tab, i) => near(parseFloat(tab.style['--tab-z']), -(section.board + (i + 1) * BOOK.paper) * ratio));
    const flap = byName('closed-book-clasp binding-flap');
    const cap = byName('binding-snap binding-cap');
    const walls = parent => [...nodes].filter(node => node.parentElement === parent && node.className === 'binding-rim');
    const parts = name => [...nodes].filter(node => node.className === name);
    const compass = byName('binding-stamp');
    const relief = .00075 * ratio;
    near(parseFloat(compass.style['--relief']), relief);
    const outline = compass.style['--rose'].slice(8, -1).split(',');
    assert.equal(outline.length, 16);
    assert.equal(walls(compass).length, outline.length);
    for (const wall of walls(compass)) near(parseFloat(wall.style.height), relief);
    for (const face of ['binding-dial', 'binding-rose']) assert.equal(byName(face).parentElement, compass);
    const hub = parts('binding-snap binding-pivot').find(node => node.parentElement === compass);
    near(top(hub), .00035 * ratio);
    near(parseFloat(hub.style.left) + parseFloat(hub.style.width) / 2, parseFloat(compass.style.width) / 2);
    const volume = byName('binding-volume');
    near(parseFloat(volume.style['--band-lip']), .0018 * ratio);
    assert.ok(BOOK.bandLip < BOOK.endband / 3);
    assert.equal(parts('binding-wrap').length, 2);
    assert.equal(parts('binding-fold').length, 12);
    assert.ok(parts('binding-fold').every(node => node.style.transform.includes('rotateY(')));
    assert.ok(parts('binding-fold').every(node => node.style['--fold-tone'].startsWith('linear-gradient(90deg,')));
    assert.equal(parts('binding-round').length, 6);
    const letters = parts('binding-title');
    assert.equal(letters.length, 4);
    assert.equal(letters.filter(line => line['aria-hidden'] === 'true').length, 3);
    near(parseFloat(letters[0].style['--emboss']), -section.board * ratio * .1);
    assert.equal(parts('binding-ribbon').length, 6);
    assert.equal(parts('ribbon-weave').length, 12);
    for (const strip of parts('binding-ribbon')) {
        assert.match(strip.style.transform, /^matrix3d\(/);
        for (const wall of walls(strip)) near(parseFloat(wall.style.height), .00028 * ratio, 1e-6);
    }
    assert.equal(walls(parts('binding-ribbon').at(-1)).length, 4);
    assert.equal(parts('binding-cloth').length, 3);
    for (const body of parts('binding-cloth')) {
        assert.equal(walls(body).length, 5);
        for (const wall of walls(body)) near(parseFloat(wall.style.height), BOOK.tabGauge * ratio, 1e-6);
        const stud = parts('binding-snap binding-rivet').find(node => node.parentElement === body);
        assert.equal(walls(stud).length, 8);
        near(parseFloat(stud.style['--pin-back']), -(BOOK.tabGauge + 1.48 * BOOK.tabStud) * ratio);
    }
    near(parseFloat(flap.style.width), BOOK.strap * ratio);
    near(parseFloat(cap.style.left) + parseFloat(cap.style.width) / 2, (BOOK.strap - BOOK.catchRadius) * ratio);
    assert.ok(walls(flap).length >= 10 && walls(cap).length >= 8);
    for (const wall of walls(flap)) near(parseFloat(wall.style.height), BOOK.strapGap * ratio);
    for (const wall of walls(cap)) near(parseFloat(wall.style.height), BOOK.snapRise * ratio);
    const layer = byName('book-view-surface');
    assert.equal(byName('book-view-hint').textContent, '共 318 页　·　Esc 回正');
    assert.equal(button['aria-pressed'], 'false');
    assert.equal(shell.inert, true);
    const before = shell.style.transform;
    assert.equal(before, '');
    assert.equal(animation, undefined);
    assert.equal(shell.classList.contains('book-inspecting'), false);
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
    const scale = () => Number(shell.style.transform.match(/scale3d\(([\d.]+)/)[1]);
    const original = scale();
    assert.equal(original, 1);
    assert.equal(shell.classList.contains('book-inspecting'), true);
    const flush = () => {
        assert.equal(frames.size, 1);
        for (const callback of frames.values()) callback();
        frames.clear();
    };
    const wheel = (deltaY, deltaMode = 0, ctrlKey = false) => send(layer, 'wheel', { deltaY, deltaMode, ctrlKey });
    assert.equal(wheel(-50, 0, true), true);
    assert.equal(wheel(0), true);
    assert.equal(frames.size, 0);
    assert.equal(wheel(-3, 1), false);
    assert.equal(wheel(-1, 2), false);
    send(layer, 'pointermove', { ...pointer, clientX: 559 });
    flush();
    near(scale(), original * Math.exp(.0015 * (96 + 120)));
    const enlarged = scale();
    send(document, 'keydown', { key: 'ArrowLeft' });
    flush();
    near(scale(), enlarged);
    wheel(216);
    flush();
    near(scale(), original);
    for (const [delta, factor] of [[-5000, 3], [5000, .5]]) {
        wheel(delta);
        flush();
        near(scale(), original * factor);
        assert.equal(byName('book-view-hint').textContent, '共 318 页　·　Esc 回正');
    }
    for (const [key, factor] of [['0', 1], ['+', 1.2], ['-', 1]]) {
        assert.equal(send(document, 'keydown', { key }), false);
        flush();
        near(scale(), original * factor);
    }
    wheel(100);
    assert.equal(send(document, 'keydown', { key: 'Escape' }), false);
    assert.equal(layer.pointer, null);
    assert.equal(shell.classList.contains('book-returning'), true);
    assert.equal(animation.duration, 620);
    assert.equal(shell.style['--view-return'], `${animation.duration}ms`);
    animation.onfinish();
    assert.equal(button['aria-pressed'], 'true');
    assert.equal(shell.inert, false);
    assert.equal(shell.style.transform, '');
    assert.equal(shell.style['--view-center'], undefined);
    assert.equal(shell.style['--view-return'], undefined);
    assert.equal(shell.classList.contains('book-returning'), false);
    for (const tab of tabs) assert.equal(tab.style['--tab-z'], undefined);
    assert.equal(byName('binding-volume'), undefined);
    assert.equal(byName('book-view-surface'), undefined);
    assert.equal(wheel(120), true);
    assert.equal(send(document, 'keydown', { key: 'ArrowRight' }), true);
    view.toggle(book, 0);
    assert.equal(shell.style.transform, before);
    view.toggle(book, 0);
    assert.equal(button['aria-pressed'], 'true');
    assert.equal(shell.inert, false);
    view.toggle(book, 0);
    for (let i = 0; i < 20; i++) send(document, 'keydown', { key: 'ArrowUp' });
    flush();
    const camera = viewFrame({ width: 500, height: 700, depth: 100, roomX: 669, roomY: 425 });
    const vertical = pitch => viewTransform(camera, rotateView([0, 0, 0, 1], 0, pitch));
    assert.equal(shell.style.transform, vertical(88));
    send(document, 'keydown', { key: 'ArrowUp' });
    assert.equal(frames.size, 0);
    send(byName('book-view-surface'), 'pointerdown', pointer);
    send(byName('book-view-surface'), 'pointermove', { ...pointer, clientY: 999 });
    flush();
    assert.equal(shell.style.transform, vertical(-88));
    send(document, 'keydown', { key: 'ArrowRight' });
    view.reset();
    assert.equal(frames.size, 0);
    assert.equal(shell.inert, false);

    function tick(now) {
        assert.equal(frames.size, 1);
        const [draw] = frames.values();
        frames.clear();
        draw(now);
    }
    function swipe(end = 'pointerup', wait = 0) {
        view.toggle(book, 0);
        const layer = byName('book-view-surface');
        function at(type, time, x) {
            const event = Object.assign(new Event(type), pointer, { clientX: x });
            Object.defineProperty(event, 'timeStamp', { value: time });
            layer.dispatchEvent(event);
        }
        at('pointerdown', 10, 100);
        at('pointermove', 30, 200);
        tick(30);
        assert.equal(shell.style.transform, viewTransform(camera, rotateView([0, 0, 0, 1], 50, 0)));
        at(end, 30 + wait, 200);
    }
    const degrees = () => parseFloat(shell.style.transform.split(',').at(-1)) * 180 / Math.PI;
    for (const step of [10, 50]) {
        swipe();
        for (let time = 30 + step; time <= 330; time += step) {
            const last = degrees();
            tick(time);
            assert.ok(degrees() > last);
        }
        near(degrees(), 68);
        assert.equal(frames.size, 0);
        view.reset();
    }
    for (const [end, wait] of [['pointercancel', 0], ['lostpointercapture', 0], ['pointerup', 90]]) {
        swipe(end, wait);
        assert.equal(frames.size, 0);
        view.reset();
    }
    swipe();
    send(window, 'blur');
    tick(80);
    near(degrees(), 50);
    assert.equal(frames.size, 0);
    view.reset();
    reduced = true;
    swipe();
    assert.equal(frames.size, 0);
    view.reset();
});
