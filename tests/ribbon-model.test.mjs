import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOK, bookSection, createCoverBody, solveCover } from '../js/book-model.mjs';
import { createPaper, solvePaper } from '../js/paper-model.mjs';
import {
    createRibbon, ribbonAnchor, advanceRibbon, followRibbon, releaseRibbon, ribbonShape, ribbonState, ribbonProjection
} from '../js/ribbon-model.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} 和 ${b} 不重合`);
const norm = p => Math.hypot(p.x, p.y, p.z);
const vector = (a, b) => ({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

test('从装订头到桌面的织带等长等宽，压紧点、扭转边缘和裁口不穿过纸芯与桌面', () => {
    const { closed } = bookSection(0);
    for (const free of [.006, .009, .014]) {
        const body = createRibbon({ free });
        for (const backwards of [true, false]) {
            for (const to of [2, 24, 158]) for (const cover of [true, false]) {
                const source = backwards ? to : 0, target = backwards ? 0 : to;
                const track = cover ? solveCover(createCoverBody(to), backwards, 1180)
                    : solvePaper(createPaper({ from: source, to: target, backwards }));
                const poses = followRibbon(body, ribbonState(),
                    { track, cover, from: source, to: target, backwards: !cover && backwards });
                for (const { anchor, state } of poses) {
                    const { head, exit, lip, slip, fold, open } = anchor;
                    const projected = ribbonProjection(lip, open);
                    const fraction = (1 + Math.cos(Math.PI * open)) / 2;
                    near(projected.x, lip.x);
                    near(projected.y, (closed - lip.z) * BOOK.edgeY * fraction);
                    assert.ok(fold >= 0 && Math.abs(slip) <= .00045);
                    near(head.y, BOOK.overhang);
                    near(exit.y, BOOK.height - BOOK.overhang);
                    near(lip.y, BOOK.height);
                    assert.ok(lip.x - body.width / 2 >= -1e-12, '右肩托住带身整幅');
                    assert.ok(lip.x + body.width / 2 <= BOOK.endband, '出口不偏离装订带宽度');
                    if (open === 0) near(head.x, BOOK.endband / 2);
                    if (open === 1) near(head.x, -BOOK.joint / 2);
                    let length = norm(vector(head, exit)) + norm(vector(exit, lip)) + fold;
                    near(length, body.held);
                    let last = lip;
                    for (const { start, end, across, normal } of ribbonShape(body, anchor, state)) {
                        assert.equal(start, last);
                        const segment = vector(start, end);
                        length += norm(segment);
                        near(norm(across), 1);
                        near(norm(normal), 1);
                        near(dot(segment, across), 0);
                        near(dot(across, normal), 0);
                        assert.ok(normal.z > 0 && segment.y > 0);
                        for (const p of [start, end]) {
                            const gap = p.z - body.gauge / 2 - body.width / 2 * Math.abs(across.z);
                            assert.ok(gap >= -1e-12 && p.y - Math.abs(across.y) * body.width / 2 >= BOOK.height);
                        }
                        last = end;
                    }
                    near(length, body.length);
                    near(last.z, body.gauge / 2 + state.rise);
                    const projection = ribbonProjection(last, open);
                    assert.ok(Number.isFinite(projection.x + projection.y) && projection.y > 0);
                }
            }
        }
    }
});

function impulseTest({ free, damping, impulse = .00045 } = {}) {
    const body = createRibbon({ free, damping });
    const anchor = ribbonAnchor(body, 1, 24);
    const tip = state => ribbonShape(body, anchor, state).at(-1).end.x;
    const initial = ribbonState();
    const rest = tip(initial);
    advanceRibbon(body, initial, { pressure: anchor.pressure, impulse });
    const poses = releaseRibbon(body, anchor, initial);
    const curve = poses.map(({ state }) => tip(state) - rest);
    const last = poses.at(-1).state;
    assert.deepEqual(last, { ...ribbonState(), quiet: 3 });
    return { curve, peak: Math.max(...curve.map(Math.abs)), firstReturn: curve.findIndex(x => x < 0),
        lift: Math.max(...poses.map(({ state }) => state.rise)) };
}

test('镜头移动不会施力，轻落、重落和反向扰动产生不同衰减，空闲完全休眠', () => {
    const body = createRibbon();
    const anchor = ribbonAnchor(body, 0, 2);
    const state = ribbonState();
    for (let i = 0; i < 90; i++) {
        const point = ribbonShape(body, anchor, state).at(-1).end;
        ribbonProjection(point, i / 90);
        advanceRibbon(body, state, anchor);
        near(state.swing, 0);
        near(state.rise, 0);
    }
    const light = impulseTest({ impulse: .0001 });
    const heavy = impulseTest({ impulse: .005 });
    assert.ok(heavy.peak > light.peak && heavy.lift > light.lift);
    const other = impulseTest({ impulse: -.0001 });
    assert.ok(other.curve[0] < 0 && light.curve[0] > 0);
    for (const dt of [0, -1, Infinity, NaN]) {
        advanceRibbon(body, state, { pressure: 1, dt, impulse: .1 });
        near(state.velocity, 0);
    }
});

test('外露越长挠度和周期越大，阻尼增大后更早停下，压住后响应变小', () => {
    const short = impulseTest({ free: .007, damping: .35 });
    const long = impulseTest({ free: .012, damping: .35 });
    assert.ok(short.peak < long.peak && short.firstReturn > 0 && long.firstReturn > short.firstReturn);
    const low = impulseTest({ damping: .24 });
    const high = impulseTest({ damping: .59 });
    assert.ok(high.peak < low.peak && high.curve.length < low.curve.length);
    const held = ribbonState(), loose = ribbonState();
    const body = createRibbon();
    advanceRibbon(body, held, { pressure: 1, impulse: .001 });
    advanceRibbon(body, loose, { pressure: .3, impulse: .001 });
    assert.ok(held.swing < loose.swing);
});

test('相同书签由快慢落页激发不同运动，打断后角速度连续且能归零', () => {
    const body = createRibbon();
    const paper = createPaper({ from: 2, to: 10 });
    const trip = speed => followRibbon(body, ribbonState(), { track: solvePaper(paper, { speed }), from: 2, to: 10 });
    const maximum = poses => Math.max(...poses.map(s => Math.abs(s.state.swing)));
    const slow = trip(.7), fast = trip(1.3);
    assert.ok(maximum(fast) > maximum(slow));
    const start = fast.at(-1);
    const backwards = followRibbon(body, start.state, { track: solvePaper(paper), from: 10, to: 2, backwards: true });
    assert.deepEqual(backwards[0].state, start.state);
    near(backwards[0].anchor.exit.x, start.anchor.exit.x);
    const end = backwards.at(-1);
    assert.deepEqual(releaseRibbon(body, end.anchor, end.state).at(-1).state, { ...ribbonState(), quiet: 3 });
});
