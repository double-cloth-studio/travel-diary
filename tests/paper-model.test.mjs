import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BOOK, BOOK_STEP } from '../js/book-model.mjs';
import { fallsOpen } from '../js/book-drag.mjs';
import { setBookSection } from '../js/book-cover.mjs';
import { advancePaper, createPaper, equilibriumBend, paperState, releasedPaper, samplePaper, solvePaper } from '../js/paper-model.mjs';
import { createClipFrames, getCurlDimensions, createMobilePageCurlFrames, createPageCurlFrames, createStackFrames,
    mobileStripCuts, MOBILE_PAGE_PERSPECTIVE, paperGrip } from '../js/page-curl.mjs';

const matrix = key => key.transform.slice('matrix3d('.length, -1).split(',').map(Number);
const near = (actual, expected, tolerance = 1e-12) =>
    assert.ok(Math.abs(actual - expected) < tolerance, `${actual} 与 ${expected} 差距过大`);

test('共用同一页位时只借出一张，章节之间一次转移，两个书口的投影互补', () => {
    for (const [from, to] of [[0, 0], [0, 160], [158, 2], [160, 160], [10, 24], [78, 78], [98, 97]]) {
        for (const backwards of [false, true]) {
            const body = createPaper({ from, to, backwards });
            near(body.moving, Math.max(1, Math.abs(to - from)) * BOOK.paper);
            near(body.left + body.right + body.moving, BOOK.sheets * BOOK.paper);
            assert.ok(Math.min(body.left, body.right, body.moving) >= 0);
            const track = solvePaper(body);
            const projected = side => createStackFrames(track, body, side).map(key => key['--fill']);
            const left = projected('left'), right = projected('right');
            near(left[0], from / BOOK.sheets);
            near(left.at(-1), to / BOOK.sheets);
            for (let i = 0; i < left.length; i++) {
                near(left[i] + right[i], 1);
                if (i) assert.ok((left[i] - left[i - 1]) * (to - from) >= 0);
            }
        }
    }
});

test('翻动、手持和折返时纸折跟随同一投影，正背两面落平时各自恢复真实页宽', () => {
    const left = position => 590 + (position - 80) * .38;
    for (const [from, to] of [[2, 158], [158, 2], [30, 105], [124, 29], [1, 2], [80, 81], [30, 30]]) {
        const backwards = to < from;
        const paper = createPaper({ from, to, backwards });
        const width = backwards ? left(from) : 1180 - left(from);
        const reverseWidth = backwards ? 1180 - left(to) : left(to);
        const travel = left(to) - left(from);
        const geometry = { width, reverseWidth, travel };
        const initial = { ...paperState(), angle: 1.7 };
        const returning = solvePaper(paper, { initial, returnToStart: true });
        for (const track of [solvePaper(paper), { poses: [initial] }, returning]) {
            const fold = createStackFrames(track, paper, 'fold', geometry);
            const projection = createStackFrames(track, paper, 'projection', geometry);
            for (const [index, { transform, offset }] of projection.entries()) {
                const [, shift, scale] = transform.match(/^translateX\(([^)]+)px\) scaleX\(([^)]+)\)$/);
                const portion = (1 - Math.cos(samplePaper(track, offset).angle)) / 2;
                near(parseFloat(fold[index]['--turn-shift']), Number(shift));
                near(left(from) + Number(shift), left(from) * (1 - portion) + left(to) * portion);
                near(width * Number(scale), width * (1 - portion) + reverseWidth * portion);
            }
            if (track === returning) assert.equal(projection.at(-1).transform, 'translateX(0px) scaleX(1)');
        }
    }
});

test('桌面书口沿天头固定，翻动和落页时纸层从同一个外角向地脚展开', async () => {
    const css = await readFile(new URL('../css/02-shell.css', import.meta.url), 'utf8');
    const stack = css.match(/\.book-page-stack\s*\{([^}]+)\}/)[1];
    assert.match(stack, /--stack-top: calc\(var\(--paper-head\) \+ var\(--arch\) - 1px\);/);
    assert.match(stack, /top: var\(--stack-top\);/);
    assert.match(stack, /transform-origin: var\(--stack-hinge\) top;/);
    assert.match(css, /@property --fill\s*\{[^}]*syntax: "<number>";[^}]*inherits: false;/);
    assert.match(stack, /width: calc\(50% - 17px \+ \(var\(--fill\) - .5\) \* var\(--book-height\) \* var\(--sewing-span\)\);/);
    assert.match(stack, /--cast-x: calc\([^;]+\* var\(--fill\)\);/);
    assert.match(stack, /--cast-y: calc\([^;]+\* var\(--fill\)\);/);
    assert.equal(stack.match(/transform: ([^;]+);/)[1],
        'translateX(calc(var(--stack-x) * var(--fill))) scaleY(calc(1 + var(--stack-stretch) * var(--fill)))');
    const paper = createPaper({ from: 8, to: 152 });
    const track = solvePaper(paper);
    for (const side of ['left', 'right']) {
        const frames = createStackFrames(track, paper, side, { depth: 4 });
        const start = (side === 'left' ? paper.from : BOOK.sheets - paper.from) / BOOK.sheets;
        near(frames[0]['--fill'], start);
        near(frames.at(-1)['--fill'], 1 - start);
        for (const key of frames) {
            const portion = (1 - Math.cos(samplePaper(track, key.offset).angle)) / 2;
            const settled = Math.max(0, side === 'left' ? 2 * portion - 1 : 1 - 2 * portion);
            near(key['--fill'], (8 + 144 * settled) / BOOK.sheets);
            assert.equal(key.transform, undefined, '关键帧不能覆盖共用的纸叠投影');
        }
    }
});

test('左右书口独立更新，不向整棵日记内容传播厚度变量', () => {
    const writes = [];
    const stacks = ['left', 'right'].map(side => ({
        classList: { contains: name => name === `book-page-stack-${side}` },
        style: { transform: 'scaleX(.5)', setProperty: (name, value) => writes.push([side, name, value]) }
    }));
    const book = {
        style: { setProperty() { assert.fail('正文不应继承书口状态'); } },
        querySelectorAll(selector) {
            if (selector === '.book-endbands, .book-fold') return [];
            assert.equal(selector, '.book-page-stack');
            return stacks;
        }
    };
    setBookSection(book, 24);
    assert.ok(stacks.every(stack => stack.style.transform === ''), '松手后不能残留手持时的书口变换');
    assert.deepEqual(writes, [['left', '--fill', .15], ['right', '--fill', .85]]);
});

test('斜折线不带起装订边，保持纸带边长、面积、法线与材料坐标连续', () => {
    for (const [w, h, count] of [[270, 770, 12], [592.5, 708, 24], [402.3, 398, 18], [596, 224, 24]]) {
        const { extent } = getCurlDimensions(w, h);
        const step = extent / count;
        for (const backwards of [false, true]) for (const to of [1, 130]) {
            const paper = solvePaper(createPaper({ to }));
            const bands = createPageCurlFrames(w, h, backwards, count, paper);
            for (const [i, frame] of bands[0].entries()) {
                const edge = h * Math.sin(frame.tilt);
                let area = 0, turn = 0;
                for (const [k, band] of bands.entries()) {
                    const { first, last, transform } = band[i];
                    const du = last.u - first.u, dz = last.z - first.z;
                    const angle = Math.atan2(dz, du);
                    const chord = Math.hypot(du, dz);
                    near(chord, step, 1e-9);
                    assert.ok(last.z >= 0 && angle >= turn - 1e-12 && angle <= Math.PI);
                    turn = angle;
                    const m = transform.slice(9, -1).split(',').map(Number);
                    near(Math.hypot(...m.slice(0, 3)), 1);
                    near(Math.hypot(...m.slice(4, 7)), 1);
                    near(Math.hypot(...m.slice(8, 11)), 1);
                    near(m[0] * m[4] + m[1] * m[5] + m[2] * m[6], 0);
                    near(m[0] * m[8] + m[1] * m[9] + m[2] * m[10], 0);
                    if (k * step < edge) {
                        near(first.u, k * step, 1e-9);
                        near(du, step, 1e-9);
                        near(last.z, 0);
                    }
                    area += h * chord;
                }
                near(area / (h * extent), 1);
            }
        }
    }
});

test('刚度、阻尼、握持点、重力和手速分别影响弯曲、起手和落页', () => {
    const plain = createPaper();
    const drive = solvePaper(plain);
    const stiffer = solvePaper(createPaper({ stiffness: 1.5 }));
    const damped = solvePaper(createPaper({ damping: 1.4 }));
    const inner = solvePaper(createPaper({ grip: .6 }));
    assert.ok(samplePaper(stiffer, .5).bend < samplePaper(drive, .5).bend);
    assert.ok(samplePaper(damped, .12).bend < samplePaper(drive, .12).bend);
    assert.ok(inner.duration > drive.duration && samplePaper(inner, .5).bend < samplePaper(drive, .5).bend);
    assert.ok(solvePaper(plain, { speed: .7 }).impulse < solvePaper(plain, { speed: 1.18 }).impulse);
    for (const mobile of [true, false]) {
        const frames = track => mobile ? createMobilePageCurlFrames(390, 18, 2, track)
            : createPageCurlFrames(600, 800, false, 18, track);
        const regular = frames(solvePaper(plain, { mobile }));
        const stiff = frames(solvePaper(createPaper({ stiffness: 1.5 }), { mobile }));
        assert.notEqual(regular.at(-1)[24].transform, stiff.at(-1)[24].transform);
    }
    for (const angle of [.4, 1.2, 1.9, 2.4]) {
        const a = { ...paperState(), angle };
        const b = { ...a };
        advancePaper(plain, a, null);
        advancePaper(plain, b, null, { gravity: -BOOK.gravity });
        assert.ok(a.velocity * b.velocity < 0);
        for (let i = 0; i < 120 && a.quiet < 3; i++) advancePaper(plain, a, null);
        assert.equal(a.quiet, 3);
        assert.deepEqual(a, { ...paperState(angle > Math.PI / 2), quiet: 3 });
    }
});

test('纸张中途回落继承形变与速度，退化尺寸与失常时钟安全收束', () => {
    const paper = createPaper();
    const track = solvePaper(paper);
    for (const t of [.05, .25, .5, .75, .95]) {
        const initial = samplePaper(track, t);
        const back = solvePaper(paper, { initial, returnToStart: true });
        assert.deepEqual(samplePaper(back, 0), initial);
        near(samplePaper(back, 1).angle, 0);
        for (const hz of [30, 60, 90, 120, 144]) {
            let elapsed = 0;
            for (let i = 0; i < hz; i++) elapsed += t / hz;
            near(samplePaper(track, elapsed).angle, initial.angle);
        }
    }
    const a = paperState(), b = paperState();
    for (const dt of [NaN, Infinity, -1, 0]) advancePaper(paper, a, Math.PI, { dt });
    assert.deepEqual(a, b);
    advancePaper(paper, a, Math.PI, { dt: 60 });
    advancePaper(paper, b, Math.PI, { dt: BOOK_STEP });
    assert.deepEqual(a, b);
    assert.equal(solvePaper(paper, { speed: 0 }), undefined);
    assert.equal(solvePaper(paper, { initial: { ...a, angle: NaN } }), undefined);
    assert.deepEqual(createPageCurlFrames(0, 590, false), []);
    assert.deepEqual(createMobilePageCurlFrames(390, 0), []);
    assert.deepEqual(createMobilePageCurlFrames(NaN), []);
});

test('回形针的安装轴始终等长正交，前后纸面的法线与卡纸间隙在落点一致', () => {
    assert.deepEqual(createClipFrames([], { width: 100, x: 1, y: 2, wire: 16 }), []);
    for (const count of [12, 18, 24]) for (const mobile of [false, true]) {
        const width = mobile ? 389.5 : 572.25, wire = mobile ? 21 : 16;
        const gap = wire * (BOOK.card + BOOK.wire / 2) / BOOK.clip;
        for (const backwards of mobile ? [false] : [false, true]) {
            const frames = mobile ? createMobilePageCurlFrames(width, count, 1.25)
                : createPageCurlFrames(width, 711, backwards, count);
            for (const back of mobile ? [false] : [false, true]) for (const x of [27, 123, width - 23]) {
                const y = 412;
                const keys = createClipFrames(frames, { x, y, wire, width, mobile, backwards, back });
                assert.equal(keys.length, frames[0].length);
                for (const key of keys) {
                    const m = matrix(key);
                    assert.ok(m.every(Number.isFinite));
                    for (const i of [0, 4, 8]) {
                        near(Math.hypot(m[i], m[i + 1], m[i + 2]), 1);
                        const j = (i + 4) % 12;
                        near(m[i] * m[j] + m[i + 1] * m[j + 1] + m[i + 2] * m[j + 2], 0);
                    }
                    near(m[0] * m[5] - m[1] * m[4], m[10]);
                }
                const start = matrix(keys[0]), end = matrix(keys.at(-1));
                near(start[10], back ? -1 : 1);
                near(end[10], back ? 1 : -1);
                const face = back ? end : start;
                near(face[12], x + (back ? (backwards ? width : -width) : 0), 1e-9);
                near(face[13], y, 1e-9);
                near(face[14], gap + (mobile ? 0 : 1), 1e-9);
            }
        }
    }
});

test('从扉页翻到相册，堵头布留在书槽之内并随两侧压紧高度连续转向', () => {
    const endbands = { style: {} };
    const fold = { style: {} };
    const book = {
        querySelectorAll(selector) {
            if (selector === '.book-page-stack') return [];
            assert.equal(selector, '.book-endbands, .book-fold');
            return [endbands, fold];
        }
    };
    const rest = position => {
        setBookSection(book, position);
        assert.equal(fold.style.transform, endbands.style.transform, '纸面折影和纸叠下的织带应在同一条装订线上');
        return endbands.style.transform;
    };
    const decode = transform => {
        const parts = transform.match(/^translateX\(([^%]+)%\) skewY\(([^r]+)rad\)$/);
        assert.ok(parts);
        return parts.slice(1).map(Number);
    };
    assert.deepEqual(decode(rest(BOOK.sheets / 2)), [0, 0]);
    for (const [from, to] of [[2, 158], [158, 2], [10, 24], [0, 160]]) {
        const paper = createPaper({ from, to, backwards: to < from });
        const frames = createStackFrames(solvePaper(paper), paper, 'endbands');
        assert.equal(frames[0].transform, rest(from));
        assert.equal(frames.at(-1).transform, rest(to));
        const [start] = decode(rest(from)), [end] = decode(rest(to));
        let previous = start;
        for (const { transform } of frames) {
            const [shift, angle] = decode(transform);
            assert.ok(Math.abs(shift) < 15 && Math.abs(angle) < .19);
            assert.equal(Math.sign(shift), Math.sign(angle));
            assert.ok((shift - previous) * (end - start) >= 0);
            previous = shift;
        }
        if (from + to === BOOK.sheets) near(start, -end);
    }
});

test('按住纸角可在半空停稳，换向继承速度，松手用纸张余能判断落点', () => {
    const body = createPaper({ from: 10, to: 78, grip: .88 });
    const held = paperState();
    for (const goal of [.46, 1.48, 2.78, 1.14, .08, 0, Math.PI, .4]) {
        for (let i = 0; i < 180; i++) advancePaper(body, held, goal, { held: true });
        assert.equal(held.angle, goal);
        assert.equal(held.velocity, 0);
        assert.equal(held.bendRate, 0);
        assert.ok(held.quiet >= 3);
        const still = { ...held };
        advancePaper(body, held, goal, { held: true });
        assert.deepEqual(held, still);
        if (goal > 0 && goal < Math.PI) assert.ok(held.bend > 0);
    }
    const lifted = paperState();
    for (let i = 0; i < 16; i++) advancePaper(body, lifted, 2.5, { held: true });
    const turning = { ...lifted };
    advancePaper(body, turning, 0, { held: true });
    assert.ok(turning.velocity > 0 && turning.velocity < lifted.velocity);
    assert.ok(turning.angle > lifted.angle);
    const rest = { ...lifted, angle: 1.32, velocity: 0 };
    assert.equal(fallsOpen(body, rest, advancePaper), false);
    assert.equal(fallsOpen(body, { ...rest, velocity: 9 }, advancePaper), true);
    assert.equal(fallsOpen(body, { ...rest, angle: 1.78, velocity: -9 }, advancePaper), false);
});

test('跟手纸面只投影一次，条带、书口和堵头布与同姿态合成关键帧一致', () => {
    const paper = createPaper({ from: 10, to: 44 });
    for (const mobile of [false, true]) {
        const track = solvePaper(paper, { mobile });
        const project = track => mobile ? createMobilePageCurlFrames(390, 18, 2.625, track)
            : createPageCurlFrames(600, 756, true, 24, track);
        const full = project(track);
        for (const step of [0, 12, 24, 38, 48]) {
            const current = samplePaper(track, step / 48);
            const held = { poses: [current] };
            const frames = project(held);
            assert.equal(frames[0].length, 1);
            assert.deepEqual(frames.map(strip => strip[0].transform), full.map(strip => strip[step].transform));
            for (const side of ['left', 'right', 'endbands']) {
                const stack = createStackFrames(held, paper, side);
                assert.equal(stack.length, 1);
                assert.deepEqual(stack[0], { ...createStackFrames(track, paper, side)[step / 2], offset: 0 });
            }
        }
    }
});

test('快速长划的落点不因松手时相差一个物理步而翻转，反向施力可收回', () => {
    for (const grip of [.82, .91, .94]) {
        const body = createPaper({ from: 70, to: 77, grip });
        for (const [angle, expected] of [[.85, false], [1.68, true], [2.58, true]]) {
            for (const back of [false, true]) {
                const goal = back ? Math.PI - angle : angle;
                const state = paperState(back);
                for (let i = 1; i <= 38; i++) {
                    advancePaper(body, state, goal, { held: true });
                    const before = { ...state };
                    const prediction = releasedPaper(body, state, goal);
                    assert.deepEqual(state, before, '预测不改变交接给合成器的速度');
                    assert.equal(fallsOpen(body, prediction, advancePaper) !== back, expected, `${grip} / ${goal} / ${i}`);
                }
            }
        }
        const pulled = { ...paperState(), angle: 1.33, velocity: 8 };
        assert.ok(fallsOpen(body, releasedPaper(body, pulled, 2.45), advancePaper));
        assert.equal(fallsOpen(body, releasedPaper(body, pulled, .4), advancePaper), false);
    }
});

test('桌面和手机正反拖动按实际分带投影反查抓点，稳定时误差在一个像素内', () => {
    for (const [width, height, count, mobile] of [[302, 793, 12, false], [584, 740, 24, false],
            [402, 421, 18, false], [320, 480, 12, true], [390, 732, 18, true], [667, 316, 24, true]]) {
        const heights = mobile ? [undefined] : [undefined, .05, .5, .95];
        for (const backwards of [false, true]) for (const gripY of heights) {
            const grip = 1 - (gripY != null ? 12 : mobile ? 33 : 48) / width;
            const hand = { grip, y: gripY ?? 1 - 46 / height, span: mobile ? grip * width - 8 : 2 * grip * width };
            const perspective = mobile ? MOBILE_PAGE_PERSPECTIVE : 2600;
            const cuts = mobile ? mobileStripCuts(width, count, 2.625) : null;
            const paper = createPaper({ from: 24, to: 71, grip });
            const dimensions = getCurlDimensions(width, height, 0, gripY);
            if (gripY != null) assert.equal(Math.sign(dimensions.tilt), Math.sign(gripY - .5));
            const angleAt = paperGrip(paper, { width, height, count, backwards, perspective, cuts, dimensions }, hand);
            const x = (mobile || !backwards ? grip : 1 - grip) * width;
            const y = height * hand.y;
            for (let i = 1; i < 80; i++) {
                const fraction = i / 80;
                const angle = angleAt(fraction);
                const state = { ...paperState(), angle, bend: equilibriumBend(paper, angle) };
                const held = { poses: [state] };
                const frames = mobile ? createMobilePageCurlFrames(width, count, 2.625, held, cuts)
                    : createPageCurlFrames(width, height, backwards, count, held, false, 0, dimensions);
                // 用极薄夹脚作为追踪点，独立检查最终写入的三维矩阵，容差 1 个 CSS 像素。
                const [key] = createClipFrames(frames, { x, y, width, backwards, mobile, wire: 1e-6 });
                const m = matrix(key);
                const reach = mobile || !backwards ? m[12] : width - m[12];
                const center = mobile ? width / 2 : 0;
                const visible = center + (reach - center) / (1 - m[14] / perspective);
                const pointer = grip * width - hand.span * (mobile && backwards ? 1 - fraction : fraction);
                near(visible, pointer, 1);
            }
        }
    }
});
