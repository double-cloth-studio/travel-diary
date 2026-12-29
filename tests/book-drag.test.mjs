import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BOOK, advanceCover, claspPose, coverCamera, coverGrip, coverPlane, coverPoint,
    coverState, createCoverBody, projectBookPoint, sampleCover
} from '../js/book-model.mjs';
import { createCoverMotion, createCoverView, liftClasp, paintCover } from '../js/book-cover.mjs';
import { createPaper } from '../js/paper-model.mjs';
import { getCurlDimensions, mobileStripCuts, MOBILE_PAGE_PERSPECTIVE } from '../js/page-curl.mjs';
import { holdPaper } from '../js/book-pages.mjs';
import { completesSwipe, createBookDrag, fallsOpen, followHand, gripPoint } from '../js/book-drag.mjs';

const cover = { left: 420, top: 74, width: 500, height: 704 };
const target = { left: 680, top: 45, width: 560, height: 760, viewportWidth: 1360, viewportHeight: 850 };

test('抓点按装订边和可用行程归一，退化尺寸与极靠近书脊的位置不接管', () => {
    const open = gripPoint(cover, 820, 250, -1, 1360);
    const close = gripPoint(cover, 520, 250, 1, 1360);
    assert.deepEqual(open, { grip: .8, y: .25, span: 800 });
    assert.deepEqual(close, open);
    assert.equal(gripPoint({ ...cover, left: 0 }, 400, 250, -1, 530).span, 392);
    for (const bad of [0, -1, NaN, Infinity]) {
        assert.equal(gripPoint({ ...cover, width: bad }, 820, 250, -1, 1360), undefined);
    }
    assert.equal(gripPoint(cover, 434, 250, -1, 1360), undefined);
});

test('手持封板逐步揭扣后抬起，按点力臂改变重书的可达姿态，余能影响松手方向', () => {
    const body = createCoverBody(158);
    const pull = grip => {
        const state = coverState(body);
        for (let i = 0; i < 120; i++) {
            advanceCover(body, state, 1.32, { grip });
            assert.ok(state.angle >= 0 && state.angle <= Math.PI);
            if (i < 3) assert.equal(state.angle, 0);
        }
        return state;
    };
    const supported = pull(.25);
    assert.equal(supported.angle, 0);
    assert.equal(supported.impulse, 0, '持续支承没有新的碰撞，不能反复踢动织带');
    const held = pull(.89);
    assert.equal(held.angle, 1.32);
    assert.equal(held.velocity, 0);
    assert.equal(fallsOpen(body, held, advanceCover), false);
    assert.equal(fallsOpen(body, { ...held, velocity: 8 }, advanceCover), true);
    assert.equal(fallsOpen(body, { ...held, angle: 1.95, velocity: -10 }, advanceCover), false);
    assert.equal(held.angle, 1.32, '试算不能修改实际抓点');
    assert.equal(completesSwipe({ progress: .23, speed: 5 }), true);
    assert.equal(completesSwipe({ progress: .23, speed: 0 }), false);
    assert.equal(completesSwipe({ progress: .8, speed: 0, cancelled: true }), false);
});

test('手持投影与自动轨迹逐面一致，移交任意角度时不替换板芯、皮带或脊片', () => {
    for (const mobile of [true, false]) for (const closing of [true, false]) {
        const motion = createCoverMotion(cover, target, { position: 118, mobile, closing });
        const view = createCoverView(cover, target, 118, mobile);
        const parts = Object.fromEntries(Object.keys(motion.frames).map(k => [k, {
            style: { setProperty(key, value) { this[key] = value; } }
        }]));
        for (let i = 0; i < motion.frames.leaf.length; i += 5) {
            const pose = sampleCover(motion.track, motion.frames.leaf[i].offset * motion.track.duration);
            assert.ok(paintCover(view, parts, pose));
            for (const [name, part] of Object.entries(parts)) {
                const expected = motion.frames[name][i];
                const values = s => (s?.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g) || []).map(Number);
                const a = values(part.style.transform), b = values(expected.transform);
                assert.equal(a.length, b.length);
                assert.ok(a.every((v, index) => Math.abs(v - b[index]) < .00001), name);
                assert.ok(Math.abs((part.style.opacity || 0) - (expected.opacity || 0)) < .00001);
                if (name === 'pageStack') assert.ok(Math.abs(part.style['--fill'] - expected['--fill']) < .00001);
            }
        }
    }
});

test('不同刷新率的同一输入得到相同轨迹，停手不空转，异常间隔每帧最多六步', () => {
    const solve = hz => {
        const frames = [];
        const hand = {};
        const history = [];
        const body = createCoverBody(50), state = coverState(body);
        let advances = 0, paints = 0, released = 0, resting = false;
        followHand(hand, { next: callback => frames.push(callback) }, {
            step() {
                advanceCover(body, state, advances++ < 30 ? 1.52 : .52, { grip: .79 });
                history.push([state.angle, state.velocity]);
                return resting;
            },
            paint() { paints++; }, release() { released++; }
        });
        for (let i = 0; i <= hz; i++) {
            hand.wake();
            hand.wake();
            assert.equal(frames.length, 1, '合并指针更新');
            frames.shift()(i * 1000 / hz);
        }
        assert.ok(paints <= hz + 1);
        assert.equal(advances, 121);
        frames.shift()(0);
        assert.equal(advances, 121);
        resting = true;
        frames.shift()(60000);
        assert.equal(advances, 127);
        assert.equal(frames.length, 0);
        hand.released = true;
        hand.wake();
        frames.shift()(63000);
        assert.equal(released, 1);
        assert.equal(frames.length, 0);
        assert.equal(hand.wake, null);
        return history;
    };
    const expected = solve(30);
    for (const hz of [60, 90, 120, 144]) assert.deepEqual(solve(hz), expected);
});

test('轻点和修饰键交还浏览器，纵向、丢捕获、多指与取消不会留下监听或误点', t => {
    const globals = { document: globalThis.document, window: globalThis.window };
    let captured;
    const classes = new Set();
    const root = {
        classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
        setPointerCapture(id) { captured = id; },
        hasPointerCapture(id) { return captured === id; },
        releasePointerCapture() { captured = null; }
    };
    globalThis.document = Object.assign(new EventTarget(), { documentElement: root });
    globalThis.window = { innerWidth: 1360 };
    t.after(() => Object.assign(globalThis, globals));
    const drag = createBookDrag();
    const down = { pointerId: 9, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 820, clientY: 200, timeStamp: 0 };
    const click = { pointerId: 9, detail: 1 };
    const input = (type, x, y = 200, id = 9) => {
        const event = Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: y });
        Object.defineProperty(event, 'target', { value: root });
        document.dispatchEvent(event);
    };
    const hands = [];
    let wakes = 0;
    const press = (extra = {}) => {
        drag.reset();
        drag.press({ ...down, ...extra }, -1, () => cover, hand => {
            hand.wake = () => wakes++;
            hands.push(hand);
        });
    };
    for (const key of ['altKey', 'metaKey', 'ctrlKey', 'shiftKey']) {
        press({ [key]: true });
        input('pointermove', 780);
        input('pointerup', 780);
    }
    press();
    input('pointermove', 815);
    input('pointerup', 815);
    assert.equal(drag.consume(click), false);
    press();
    input('pointermove', 810, 162);
    input('pointermove', 730);
    assert.equal(hands.length, 0);
    assert.ok(drag.consume(click));
    for (const end of ['pointercancel', 'lostpointercapture', '多指', 'pointerup']) {
        press();
        assert.equal(document.dispatchEvent(new Event('selectstart', { cancelable: true })), false);
        input('pointermove', 790, 200, 7);
        input('pointermove', 720);
        assert.equal(captured, 9);
        assert.ok(classes.has('book-dragging'));
        const hand = hands.at(-1);
        assert.equal(hand.progress, .125);
        input('pointerup', 630, 200, 7);
        assert.equal(hand.released, false);
        if (end === '多指') drag.reset();
        else input(end, 630);
        assert.equal(captured, null);
        assert.equal(classes.size, 0);
        assert.equal(document.dispatchEvent(new Event('selectstart', { cancelable: true })), true);
        assert.equal(hand.cancelled, end !== 'pointerup');
        assert.equal(hand.released, true);
        const previous = wakes;
        input('pointermove', 528);
        input('pointerup', 528);
        assert.equal(wakes, previous);
        assert.equal(drag.consume({ ...click, detail: 0 }), false);
        assert.equal(drag.consume(click), end !== '多指');
        assert.equal(drag.consume(click), false);
    }
    assert.equal(hands.length, 4);
});

test('抓点投影反求角度，中段指针偏差低于一像素，超出纸面时停在物理边缘', () => {
    let worst = 0;
    for (const mobile of [true, false]) for (const position of [2, 63, 158]) {
        const box = mobile ? { width: 342, height: 482, left: 24, top: 181 } : cover;
        const end = mobile ? { width: 390, height: 742, left: 0, top: 102,
            viewportWidth: 390, viewportHeight: 844 } : target;
        const view = createCoverView(box, end, position, mobile);
        const { body, scale } = view;
        const startX = box.left + box.width * .87;
        const hand = { ...gripPoint(box, startX, box.top + .71 * box.height, -1, end.viewportWidth), startX };
        const reach = coverGrip(view, hand, false);
        const { flap } = coverState(body, true);
        let last = 0;
        for (let i = 0; i <= 100; i++) {
            const angle = reach(i / 100);
            assert.ok(angle >= last && angle <= Math.PI);
            last = angle;
            if (i < 23 || i > 53) continue;
            const c = coverCamera(box, end, angle, claspPose(body, angle, flap), mobile);
            const p = coverPoint(body, angle, hand.grip * body.material.width,
                (hand.y - .5) * body.material.height, body.section.board / 2);
            p.z -= coverPlane(body, angle);
            const expected = startX - hand.span * i / 100;
            worst = Math.max(worst, Math.abs(projectBookPoint(p, c, scale).x - expected));
        }
        assert.equal(reach(0), 0);
        assert.ok(mobile ? reach(.88) > Math.PI / 2 : reach(1) === Math.PI);
    }
    assert.ok(worst < 1, `最大抓点误差 ${worst}px`);
});

test('图片迟到时先松扣但不掀板，停止调度后资源到达也只能交接一次', t => {
    const previous = globalThis.window;
    globalThis.window = { innerWidth: 1360, innerHeight: 850 };
    t.after(() => { globalThis.window = previous; });
    const parts = Object.fromEntries(['scene', 'board', 'stem', 'clasp', 'leaf'].map(name =>
        [name, { style: { setProperty() {} }, classList: { add() {} } }]));
    const frames = [], starts = [];
    const ready = liftClasp(parts, cover, 2, false, { next: cb => frames.push(cb) }, pose => starts.push(pose));
    let n = 0;
    while (frames.length && n < 120) {
        frames.shift()(n++ * 1000 / 60);
        assert.match(parts.leaf.style.transform, /rotateY\(0rad\)/);
    }
    assert.ok(n > 4 && n < 120);
    assert.equal(starts.length, 0);
    assert.equal(frames.length, 0);
    ready();
    ready();
    assert.equal(frames.length, 1);
    frames.shift()(2000);
    assert.equal(starts.length, 1);
    assert.equal(starts[0].angle, 0);
    assert.equal(starts[0].flap, coverState(createCoverBody(2), true).flap);
    ready();
    assert.equal(frames.length, 0);
});

test('按住页角只有一个时钟，重复换向不再建层，最后释放一次', () => {
    for (const mobile of [true, false]) for (const backwards of [true, false]) {
        for (const cancelled of [true, false]) {
            const width = mobile ? 390 : 585, height = 700, count = 18;
            const frames = [], done = [], node = { style: {} };
            const hand = { progress: .12, grip: .91, y: .94, span: .91 * width * (mobile ? 1 : 2) };
            const paper = createPaper({ from: 35, to: 41, grip: hand.grip });
            const playback = { prepare: ready => ready(), next: work => frames.push(work) };
            let layers = 0, ticks = 0, now = 0;
            const accessory = { step: () => ++ticks > 215, paint() {} };
            holdPaper({
                geometry: { width, height, count, backwards, dimensions: getCurlDimensions(width, height),
                    cuts: mobile && mobileStripCuts(width, count, 2), perspective: mobile ? MOBILE_PAGE_PERSPECTIVE : 2600 },
                reveal() { layers++; },
                project({ poses }, draw) {
                    assert.equal(poses.length, 1);
                    draw(node, [{ transform: poses[0].angle, opacity: 1 }]);
                    return true;
                }
            }, paper, hand, playback, { chapters: accessory, ribbon: accessory, abort: assert.fail,
                release: (accept, state) => done.push({ accept, angle: state.angle }) });
            function drag(progress) {
                hand.progress = progress;
                hand.wake();
                hand.wake();
                while (frames.length) {
                    assert.equal(frames.length, 1);
                    assert.ok(now < 9000, '纸面和附件都要休眠');
                    frames.shift()(now += 1000 / 60);
                }
                assert.ok(ticks >= 215);
                assert.equal(node.style.opacity, 1);
                return node.style.transform;
            }
            const near = drag(.12);
            const far = drag(.89);
            assert.equal(far < near, mobile && backwards);
            assert.equal(drag(.12), near);
            assert.equal(drag(.89), far);
            hand.cancelled = cancelled;
            hand.released = true;
            hand.wake();
            frames.shift()(now + 100);
            assert.equal(frames.length, 0);
            assert.equal(layers, 1);
            assert.equal(hand.wake, null);
            assert.deepEqual(done, [{ accept: !cancelled, angle: far }]);
        }
    }
});

test('按住翻页先保留旧页，首帧绘制期间的快划和取消只结算一次', () => {
    for (const mesh of [true, false]) for (const cancelled of [true, false]) {
        const hand = { progress: .05, speed: 0, grip: 1, y: .2, span: 1200 };
        const calls = [];
        let ready;
        const surface = {
            geometry: { width: 600, height: 800, count: 18, dimensions: getCurlDimensions(600, 800, 0, hand.y), perspective: 2600 },
            draw: mesh ? () => {} : null,
            project() { calls.push('绘制'); return true; },
            reveal() { calls.push('交接'); }
        };
        holdPaper(surface, createPaper(), hand, {
            prepare(callback, resume, kind) {
                assert.equal(resume, false);
                assert.equal(kind, mesh ? 'mesh' : 'paper');
                ready = callback;
            },
            next: assert.fail
        }, { abort: assert.fail, release: accepted => calls.push(accepted) });
        Object.assign(hand, { progress: .84, released: true, cancelled });
        hand.wake?.();
        assert.deepEqual(calls, ['绘制']);
        ready();
        assert.deepEqual(calls, ['绘制', '交接', !cancelled]);
        assert.equal(hand.wake, null);
    }
});

test('窄双页的短拖不因镜头避让扣头而合书，长拖仍能越过重心', () => {
    for (const [w, h, height] of [[761, 900, 800], [820, 1180, 820]]) {
        const center = w / 2 - 11;
        const coverHeight = Math.min(height, .86 * h);
        const width = coverHeight * BOOK.width / BOOK.height;
        const box = { left: center - width / 2, top: (h - coverHeight) / 2, width, height: coverHeight };
        const end = { left: center, width: w - 100 - center, top: (h - height) / 2, height,
            viewportWidth: w, viewportHeight: h };
        const page = { left: 97, width: center - 97, top: end.top + 15, height: height - 42 };
        const startX = 63;
        const hand = { ...gripPoint(page, startX, h * .47, 1, w), startX };
        for (const position of [2, 80, 143]) {
            const view = createCoverView(box, end, position, false);
            const reach = coverGrip(view, hand, true);
            for (const portion of [.32, .88]) {
                const travel = Math.min(w - startX - 28, w * .86) * portion;
                const angle = reach(Math.min(1, travel / hand.span));
                const released = { ...coverState(view.body, true), angle };
                assert.equal(fallsOpen(view.body, released, advanceCover), portion === .32);
            }
        }
    }
});
