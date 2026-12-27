import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOK, BOOK_STEP } from '../js/book-model.mjs';
import { setBookSection } from '../js/book-cover.mjs';
import { advancePaper, createPaper, paperState, samplePaper, solvePaper } from '../js/paper-model.mjs';
import { createClipFrames, getCurlDimensions, createMobilePageCurlFrames, createPageCurlFrames, createStackFrames } from '../js/page-curl.mjs';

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
            const projected = side => createStackFrames(track, body, side)
                .map(k => Number(k.transform.match(/--stack-x\) \* ([^)]*)/)[1]));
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

test('左右书口独立更新，不向整棵日记内容传播厚度变量', () => {
    const writes = [];
    const stacks = ['left', 'right'].map(side => ({
        classList: { contains: name => name === `book-page-stack-${side}` },
        style: { setProperty: (name, value) => writes.push([side, name, value]) }
    }));
    const book = {
        style: { setProperty() { assert.fail('正文不应继承书口状态'); } },
        querySelectorAll(selector) {
            assert.equal(selector, '.book-page-stack');
            return stacks;
        }
    };
    setBookSection(book, 24);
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
    const matrix = key => key.transform.slice('matrix3d('.length, -1).split(',').map(Number);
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
    const book = { querySelector(selector) { assert.equal(selector, '.book-endbands'); return endbands; } };
    const rest = position => {
        setBookSection(book, position);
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
