import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BOOK, BOOK_STEP, bookPosition, bookSection, createCoverBody, coverHinge, coverPoint, fittedBook,
    coverState, claspPose, advanceCover, coverGravity, solveCover, sampleCover, spinePoint, spineOpening, halfJoint,
    coverCamera, projectBookPoint, coverLighting, bindingLayout, coverTabs, tabRelease, foldShade, claspShadow, deskShadow
} from '../js/book-model.mjs';
import { createCoverMotion, installBookDimensions } from '../js/book-cover.mjs';

const { PI, hypot, sin, cos } = Math;
const near = (value, target, epsilon = 1e-12) => assert.ok(Math.abs(value - target) <= epsilon,
    `${value} 与 ${target} 的差超过 ${epsilon}`);
const distance = (a, b) => hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const positions = [0, 2, 10, 24, 80, 142, 158, BOOK.sheets];

test('页位只依赖阅读顺序，跳章、反打与落稳只转移一次纸量', () => {
    const names = ['cover', 'preface', 'ledger', 'trip', 'entry', 'archive', 'place', 'photos'];
    for (const count of [0, 1, 60, 61, 100, 1000, 3000]) {
        let last = -1;
        for (const name of names) {
            const start = bookPosition(name, 0, count);
            const end = bookPosition(name, count - 1, count);
            assert.ok(start > last && start <= end && end <= BOOK.sheets);
            assert.equal(start, bookPosition(name, -1, count));
            assert.equal(end, bookPosition(name, count, count));
            last = end;
        }
    }
    for (const a of positions) for (const b of positions) {
        for (const t of [0, .01, .1, .5, .98, .99999, 1]) {
            const { board, left, right, moving, total, closed, shoulder, leftSide, rightSide } = bookSection(a, b, t);
            assert.ok(Math.min(left, right, moving) >= 0);
            near(left + right + moving, total);
            near(total, .016);
            near(board, .00335);
            near(closed, .02305);
            assert.ok(shoulder < closed && leftSide.edge >= leftSide.groove && rightSide.edge >= rightSide.groove);
            near(moving, t > 0 && t < 1 ? Math.abs(a - b) * BOOK.paper : 0);
            const reverse = bookSection(b, a, 1 - t);
            near(left, reverse.left);
            near(right, reverse.right);
            near(moving, reverse.moving);
            near(leftSide.edge, reverse.leftSide.edge);
            near(rightSide.groove, reverse.rightSide.groove);
        }
    }
    for (const value of [NaN, Infinity, -42, 10000]) {
        const { left, right, moving, total } = bookSection(value, value, value);
        near(left + right + moving, total);
        assert.ok(left >= 0 && right >= 0);
    }
});

test('平放时封板、纸叠、皮带和铜帽按各自实高沿桌面光源投影，改动页数同步更新书厚', () => {
    const props = new Map();
    const resize = installBookDimensions({ style: { setProperty: (key, value) => props.set(key, value) } });
    function check(gauge, height) {
        const rise = BOOK.height * props.get(gauge);
        const projected = deskShadow(0, 0, height);
        near(rise * props.get('--light-x'), projected.x);
        near(rise * props.get('--light-y'), projected.y);
    }
    check('--strap-gauge', BOOK.strapGap);
    near(props.get('--snap-gauge') * BOOK.strapGap, BOOK.snapRise);
    for (const sheets of [5, 160, 334]) {
        const material = { ...BOOK, sheets };
        resize(material);
        const { closed, board, rightSide } = bookSection(0, 0, 0, material);
        check('--case-gauge', closed);
        check('--board-gauge', board);
        check('--block-gauge', rightSide.edge - board);
    }
});

test('合书后方背立面与封板垂直，地脚纸层内收，纸面从两侧平滑弯入书槽', () => {
    const body = createCoverBody(0);
    const { closed, board } = body.section;
    near(BOOK.edgeX, 0);
    for (let i = 10; i <= 50; i++) near(spinePoint(body, 0, i / 60).x, -BOOK.spineRadius);
    const props = new Map();
    installBookDimensions({ style: { setProperty: (key, value) => props.set(key, value) } });
    const length = key => parseFloat(props.get(key)) / 100 * BOOK.height;
    near(length('--case-foot'), closed * BOOK.edgeY, 2e-9);
    near(length('--case-lip'), board * BOOK.edgeY, 2e-9);
    near(length('--paper-foot'), (closed - board) * BOOK.edgeY - BOOK.overhang, 2e-9);
    assert.ok(length('--paper-foot') > length('--case-lip'));
    near(foldShade(0), 1);
    near(foldShade(-1), 0);
    near(foldShade(1), 0);
    for (let i = 1; i < 100; i++) {
        const x = i / 100;
        assert.ok(foldShade(-x) > foldShade(x));
        for (const sign of [-1, 1]) assert.ok(foldShade(sign * x) > foldShade(sign * (x + .01)));
    }
});

test('任意装订位置下封板不变形，方背的两端贴合，转动时内角不穿过纸芯或桌面', () => {
    let seed = 148;
    const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
    const { width, height } = BOOK;
    for (const position of positions) {
        const body = createCoverBody(position);
        const { left, right, board } = body.section;
        for (let i = 0; i <= 360; i++) {
            const angle = PI * i / 360;
            const project = p => coverPoint(body, angle, p.x, p.y, p.z);
            const point = () => ({ x: width * random(), y: (random() - .5) * height, z: (random() - .5) * board });
            const a = point(), b = point();
            near(distance(project(a), project(b)), distance(a, b));
            const pivot = coverHinge(body, angle);
            const hinge = y => project({ x: 0, y, z: 0 });
            for (const y of [-height / 2, height / 2]) near(distance(hinge(y), { ...pivot, y }), 0);
            const back = project({ x: 0, y: 0, z: -board / 2 });
            const front = project({ x: 0, y: 0, z: board / 2 });
            near(distance(front, back), board);
            const joint = spineOpening(angle);
            assert.ok(joint >= 0 && joint <= BOOK.joint);
            if (angle <= PI / 2) near(joint, 0);
            near(project({ x: 0, y: 0, z: -board / 2 - left }).x, -joint);
            for (const x of [0, width / 2, width]) for (const z of [board / 2, -board / 2, -board / 2 - left]) {
                const p = project({ x, y: 0, z });
                assert.ok(p.z >= -1e-12);
                if (p.x > 1e-12) assert.ok(p.z >= board + right + BOOK.clearance - 1e-12);
            }
            const top = spinePoint(body, angle, 1), foot = spinePoint(body, angle, 0);
            near(hypot(top.x - front.x, top.z - front.z), 0);
            near(hypot(foot.x, foot.z), 0);
            for (let k = 0; k <= 72; k++) {
                const p = spinePoint(body, angle, k / 72);
                assert.ok(p.x <= 1e-12 && p.z >= -1e-12);
                const dx = p.x - pivot.x, dz = p.z - pivot.z;
                const x = dx * cos(angle) + dz * sin(angle);
                const z = dz * cos(angle) - dx * sin(angle);
                assert.ok(Math.min(x, board / 2 - z, z + board / 2 + left) <= 1e-12, '脊背不得穿过面板');
            }
        }
        near(spinePoint(body, 0, .5).x, -BOOK.spineRadius);
        near(spinePoint(body, PI, 1).x, -BOOK.joint);
        near(spinePoint(body, PI, .5).x, -BOOK.joint / 2);
        near(spinePoint(body, PI, .5).z, BOOK.leather);
        assert.ok(halfJoint(291.5) >= 6 && halfJoint(610) <= 15);
    }
});

test('开合每帧的脊片从后板地脚连续接到前皮，两页与堵头布共用同一纸折', () => {
    const cover = { width: 519, height: 731, left: 420.5, top: 59.5 };
    const target = { width: 591, height: 750, left: 680, top: 50 };
    const start = frame => frame.transform.match(/translate3d\(([^)]+)\)/)[1].split(',').map(parseFloat);
    const turn = frame => parseFloat(frame.transform.split('rotateY(')[1]);
    const stretch = frame => parseFloat(frame.transform.split('scaleX(')[1]);
    for (const sheets of [5, 301]) for (const position of [1, Math.floor(sheets / 2), sheets - 1]) {
        const material = fittedBook({ ...BOOK, sheets });
        for (const closing of [false, true]) {
            const { frames, thickness, stack, joint, fold } = createCoverMotion(cover, target, { position, closing, material });
            const leftWidth = (target.width + fold) * cover.width / (target.width - joint);
            for (const [i, leaf] of frames.leaf.entries()) {
                const angle = -turn(leaf);
                const [x, y, z] = start(leaf);
                const front = [x - thickness / 2 * sin(angle), y, z + thickness / 2 * cos(angle)];
                assert.deepEqual(start(frames.spine0[i]), start(frames.rear[i]));
                for (let k = 0; k < 6; k++) {
                    const track = frames['spine' + k];
                    const panel = track[i], tilt = turn(panel);
                    const skew = parseFloat(panel.transform.split('skewY(')[1]);
                    if (i) assert.ok(Math.abs(tilt - turn(track[i - 1])) < PI / 2, '弧顶转向不能多绕一圈');
                    const a = start(panel), b = k === 5 ? front : start(frames['spine' + (k + 1)][i]);
                    const width = hypot(b[0] - a[0], b[2] - a[2]);
                    const overlap = 16 * stretch(panel) - width;
                    assert.ok(overlap > 0 && overlap <= .381, '接缝只保留抗锯齿搭接量');
                    near(a[0] + width * cos(tilt), b[0], .00001);
                    near(a[1] + width * Math.tan(skew), b[1], .00001);
                    near(a[2] - width * sin(tilt), b[2], .00001);
                }
                // 从左页外书口沿内衬量到纸折，再和右页的原点比较，包含深度与纸叠厚度。
                const back = frames.back[i];
                const [edge, , inside] = start(back);
                near(edge, cover.width);
                near(inside, -thickness - stack, .000001);
                const u = edge + leftWidth * stretch(back) * cos(turn(back));
                const v = thickness / 2 + inside - leftWidth * stretch(back) * sin(turn(back));
                const [seam, , rise] = start(frames.aperture[i]);
                near(x + u * cos(angle) - v * sin(angle), seam, .00001);
                near(z + u * sin(angle) + v * cos(angle), rise, .00001);
                const ribbon = parseFloat(frames.ribbon[i].transform.split('(')[1]);
                assert.ok(ribbon >= rise, '带根不得被脊布截断');
                if (angle <= PI / 2) near(frames.pageStack[i]['--fill'], 0);
                if (angle === PI) {
                    near(frames.pageStack[i]['--fill'], position / sheets);
                    near(ribbon, 0);
                }
            }
        }
    }
});

test('从相册末页合书时，首帧两块封板和纸口对齐，保留纸叠的遮挡顺序', () => {
    const cover = { left: 170, top: 55, width: 582.2, height: 820 };
    for (const [width, height] of [[321, 820], [592, 800], [423, 476]]) {
        const target = { left: width + 78, top: 55, width, height };
        const { body, frames, scale } = createCoverMotion(cover, target, { position: 158, closing: true });
        const { board, left } = body.section;
        const camera = coverCamera(cover, target, PI);
        const point = z => projectBookPoint({ x: -BOOK.width - BOOK.joint, y: BOOK.height / 2, z }, camera, scale);
        const outer = point(-board - left), inside = point(-left), page = point(0);
        for (const p of [outer, inside, page]) {
            near(p.x, 78, .001);
            near(p.y, target.top + height, .001);
        }
        assert.ok(outer.z < inside.z && inside.z < page.z);
        const matrix = frames.scene[0].transform.split('matrix3d(')[1].slice(0, -1).split(',').map(Number);
        near(matrix[8], 0);
        near(matrix[9], 0);
        assert.ok(matrix[10] > 0);
    }
});

test('短横屏和窄双页的扣带让出书签命中区，保留翻页按钮空间', () => {
    for (const [width, height] of [[591, 750], [551, 635], [423, 476], [333, 344], [291.5, 800], [610, 820]]) {
        const { center, rise, gap, tab, ceiling } = bindingLayout(width, height);
        const top = Math.max(8, Math.min(height - 254, ceiling, 132));
        const bottom = top + tab * 3 + gap * 2;
        assert.ok(tab >= 44 && gap >= 5);
        assert.ok(height - bottom >= 80);
        const latch = (center - BOOK.strapWidth / (2 * BOOK.height)) * height - rise;
        assert.ok(latch - bottom >= 8 - 1e-6);
        assert.ok(center < .7);
    }
});

test('扣点、折缝与带端可追踪，揭扣完成才能抬板，落稳后才可重新扣合', () => {
    for (const position of positions) {
        const body = createCoverBody(position);
        const { width, strap, strapGap } = BOOK;
        for (const [closing, ms] of [[false, 1180], [true, 1180], [false, 1040], [true, 920]]) {
            const track = solveCover(body, closing, ms);
            assert.equal(track.duration, ms);
            assert.ok(track.contact > 0 && track.contact < ms);
            assert.ok(closing ? track.impulse < 0 : track.impulse > 0);
            assert.equal(track.poses.filter(p => p.impulse).length, 1);
            const start = track.poses[0], stop = track.poses.at(-1);
            assert.ok(stop.quiet >= 3);
            assert.equal(stop.angle, closing ? 0 : PI);
            assert.equal(stop.velocity, 0);
            assert.equal(stop.flapSpeed, 0);
            let previous;
            for (const p of track.poses) {
                assert.ok(Object.values(p).every(Number.isFinite));
                const latch = claspPose(body, p.angle, p.flap);
                assert.ok(latch.x > width);
                const tip = { x: latch.tipX, y: latch.tipY, z: latch.tipZ };
                if (previous) assert.ok(distance(tip, previous) < .009, '带端每步移动小于 9 mm');
                previous = tip;
                near(hypot(latch.x - latch.jointX, latch.jointY, latch.height - latch.jointZ), latch.stem);
                near(hypot(latch.jointX - latch.tipX, latch.jointY - latch.tipY, latch.jointZ - latch.tipZ), strap);
                const flank = BOOK.strapWidth * sin(latch.swivel) / 2;
                assert.ok(latch.jointX - flank >= width, '整道折缝位于书口之外');
                assert.ok(latch.x - flank / 2 >= width, '窄接头不切入后板');
                if (p.flap < PI / 2) near(latch.jointY, 0);
                assert.ok(latch.tipZ >= strapGap / 2 - 1e-12);
                if (p.angle) {
                    assert.ok(latch.free);
                    assert.ok(latch.tipX - flank > width);
                    if (p.angle === PI) assert.ok(latch.tipY - latch.jointY > BOOK.strapWidth);
                    assert.ok(!latch.latched);
                }
                if (closing && start.flap !== p.flap) assert.ok(p.time > track.contact);
            }
            assert.equal(claspPose(body, stop.angle, stop.flap).latched, closing);
            if (!closing) near(claspPose(body, PI, stop.flap).tipZ, strapGap / 2);
        }
    }
});

test('扣带的弯曲响应重量和刚度，铜帽与末端有桌面支承', () => {
    const body = createCoverBody(0);
    const { bend, stem } = body.clasp;
    const { claspMass, strapStiffness, gravity, catchRadius, strap, strapGap, snapRise } = BOOK;
    const load = claspMass * gravity * (1 - catchRadius / strap);
    near(strapStiffness * bend, load * stem * sin(bend));
    assert.ok(createCoverBody(0, { ...BOOK, strapStiffness: strapStiffness * 1.1 }).clasp.bend < bend);
    assert.ok(createCoverBody(0, { ...BOOK, claspMass: claspMass * 1.1 }).clasp.bend > bend);
    for (const mass of [claspMass, claspMass * 2]) {
        const weighted = createCoverBody(0, { ...BOOK, claspMass: mass });
        const { flap } = coverState(weighted, true);
        const { tipZ, jointZ } = claspPose(weighted, PI, flap);
        near(tipZ, strapGap / 2);
        assert.ok(jointZ + catchRadius * sin(flap) >= snapRise + strapGap / 2 - 1e-12);
    }
});

test('扣座包住竖铆柱，短带从立起到放平时横轴和回折钉均不碰后封', () => {
    const props = new Map();
    const resize = installBookDimensions({ style: { setProperty: (key, value) => props.set(key, value) } });
    const { strapWidth, strapGap, claspSeat, snapRise } = BOOK;
    for (const sheets of [4, 100, 103, 110, 120, 145, 160, 251, 334]) {
        const material = fittedBook({ ...BOOK, sheets });
        const body = createCoverBody(0, material);
        const { seatWidth, stem, height, axleRadius, rivetOffset, limitAngle } = body.clasp;
        resize(material);
        near(parseFloat(props.get('--seat-width')) * BOOK.width / 100, seatWidth, 1e-9);
        near(parseFloat(props.get('--rivet-offset')) * stem / 100, rivetOffset, 1e-9);
        near(props.get('--axle-radius') * strapGap, axleRadius);
        assert.ok(seatWidth - claspSeat > height && claspSeat > height);
        assert.ok(axleRadius > strapGap / 2 && axleRadius < strapGap);
        assert.ok(rivetOffset - height > axleRadius && rivetOffset + height < stem);
        for (let i = 0; i <= 180; i++) {
            const { x, swivel, tilt } = claspPose(body, 0, limitAngle * i / 180);
            near(x - BOOK.width, claspSeat);
            // 取横轴靠书的一端再扣半径。钉帽沿短带法线凸起，侧立时最靠近后封。
            const c = cos(swivel), s = sin(swivel);
            const edge = claspSeat - s * strapWidth / 4 - c * axleRadius;
            const stud = claspSeat + c * (rivetOffset * sin(tilt) - (strapGap + snapRise) / 2 * cos(tilt));
            assert.ok(edge > 0 && stud > height * hypot(s, c * sin(tilt)));
        }
    }
});

test('扣带两片在同一折轴交接，折面两端贴住皮层，桌面投影也共用同一条边', () => {
    const cover = { width: 568, height: 800, left: 150, top: 48 };
    const { frames, track, body, scale } = createCoverMotion(cover, { ...cover, left: 500 });
    const origin = frame => frame.transform.match(/translate3d\(([^)]+)\)/)[1].split(',').map(parseFloat);
    frames.crease.forEach((frame, i) => {
        const { angle, flap } = sampleCover(track, frame.offset * track.duration);
        const latch = claspPose(body, angle, flap);
        assert.deepEqual(origin(frame), origin(frames.clasp[i]));
        const [, axis, z, width] = frame.transform.match(/rotateY\(([^)]+)rad\) translateZ\(([^)]+)px\) scaleX\(([^)]+)\)/).map(Number);
        const r = BOOK.strapGap * scale / 2;
        for (const [side, face] of [[-1, latch.tilt - PI / 2], [1, flap - PI]]) {
            near(z * sin(axis) + side * r * width * cos(axis), Math.sign(z) * r * sin(face), 1e-6);
            near(z * cos(axis) - side * r * width * sin(axis), Math.sign(z) * r * cos(face), 1e-6);
        }
        const { pivot, fold, tip } = claspShadow(latch);
        for (const [part, a, b, length] of [[frames.stemShadow[i], pivot, fold, latch.stem],
            [frames.claspShadow[i], fold, tip, BOOK.strap]]) {
            const [x, y, height] = origin(part);
            const [dx, dy] = part.transform.match(/matrix\(([^)]+)\)/)[1].split(',').map(Number);
            near(x, a.x * scale, 1e-6);
            near(y, a.y * scale, 1e-6);
            near(height, -latch.height * scale, 1e-6);
            near(x + dx * length * scale, b.x * scale, 1e-6);
            near(y + dy * length * scale, b.y * scale, 1e-6);
        }
    });
});

test('反向不跳帧，续算继承铰轴、扣带与速度；不同采样率不会改变物理时刻', () => {
    const body = createCoverBody(80);
    const original = solveCover(body, false, 1180);
    for (const t of [5, 86, 106, 228, 370, 517, 841, 998, 1117]) {
        const state = sampleCover(original, t);
        const reverse = solveCover(body, true, 1180, state);
        for (const key of ['angle', 'velocity', 'flap', 'flapSpeed']) {
            near(reverse.poses[0][key], state[key]);
        }
        assert.ok(reverse.poses.length <= 241 && reverse.poses.at(-1).quiet >= 3);
        assert.equal(reverse.poses.at(-1).angle, 0);
        const back = solveCover(body, false, 1180, sampleCover(reverse, 60));
        assert.equal(back.poses.at(-1).angle, PI);
        assert.ok(back.poses.every(s => s.angle >= 0 && s.angle <= PI));
    }
    for (const fps of [30, 60, 90, 120, 144]) {
        const played = [];
        for (let frame = 0; frame <= fps; frame++) played.push(sampleCover(original, frame * 1000 / fps));
        for (let i = 1; i <= 6; i++) assert.deepEqual(played[i * fps / 6], sampleCover(original, i * 1000 / 6));
    }
});

test('改变惯量、施力、重力、阻尼和单页厚度时，运动响应符合力矩与接触关系', () => {
    const body = createCoverBody(2);
    const initial = { ...coverState(body, true), angle: 1, velocity: 1 };
    const move = (part, torque = .12, gz = -BOOK.gravity) => {
        const s = { ...initial };
        advanceCover(part, s, null, { torque, gz });
        return s.velocity;
    };
    const light = move(body);
    assert.ok(light > initial.velocity && light > move({ ...body, inertia: body.inertia * 2 }));
    assert.ok(light < move(body, .15));
    near(move(body, 1), move(body, BOOK.torqueLimit));
    assert.ok(move(body, 0, BOOK.gravity) > move(body, 0, 0));
    near(coverGravity(body, 0), -body.mass * body.centerX * BOOK.gravity);
    near(coverGravity(body, PI), body.mass * body.centerX * BOOK.gravity);
    assert.ok(light > move({ ...body, material: { ...BOOK, damping: BOOK.damping * 4 } }));
    const thicker = createCoverBody(2, { ...BOOK, paper: BOOK.paper * 1.2 });
    assert.ok(thicker.inertia > body.inertia);
    assert.ok(thicker.section.closed > body.section.closed);
    assert.ok(coverHinge(thicker, 0).z > coverHinge(body, 0).z);
    const state = { ...initial, velocity: 0 };
    let energy = Infinity;
    for (let i = 0; i < 180; i++) {
        advanceCover(body, state, null);
        const angle = state.angle;
        const kinetic = body.inertia * state.velocity ** 2 / 2;
        const gravity = body.mass * BOOK.gravity * (body.centerX * sin(angle) + body.centerZ * cos(angle));
        const hinge = BOOK.jointStiffness * (PI / 2 - angle) ** 2 / 2;
        assert.ok(kinetic + gravity + hinge <= energy + 1e-12);
        energy = kinetic + gravity + hinge;
    }
    assert.equal(state.angle, 0);
    assert.equal(state.velocity, 0);
    assert.ok(state.quiet > 10);
    assert.ok(solveCover(body, false, 880).impulse > solveCover(body, false, 1180).impulse);
});

test('无尺寸、时钟失常、退化投影及不可收敛的控制输入不产生无效动画', () => {
    const body = createCoverBody(10);
    const state = coverState(body);
    for (const dt of [0, -10, NaN, Infinity]) advanceCover(body, state, PI, { dt });
    assert.deepEqual(state, coverState(body));
    const one = { ...state };
    advanceCover(body, state, PI, { dt: 5000 });
    advanceCover(body, one, PI, { dt: BOOK_STEP });
    assert.deepEqual(state, one);
    assert.equal(solveCover(body, false, Infinity), undefined);
    assert.equal(solveCover(body, false, 1180, { ...state, velocity: NaN }), undefined);
    const jammed = createCoverBody(10, { ...BOOK, torqueLimit: 0 });
    assert.equal(solveCover(jammed, false, 1180), undefined);
    const box = { left: 0, top: 0, width: 342, height: 342 / .71 };
    for (const change of [{ width: 0 }, { height: -1 }, { left: NaN }, { top: -Infinity }, { width: Infinity }]) {
        assert.ok(!createCoverMotion({ ...box, ...change }, box));
        assert.ok(!createCoverMotion(box, { ...box, ...change }));
    }
    const camera = coverCamera(box, box, PI / 2);
    const point = projectBookPoint({ x: .2, y: .1, z: 12 }, camera, 2000);
    assert.ok(Object.values(point).every(Number.isFinite));
    assert.ok(coverLighting(PI).leather > coverLighting(0).leather);
    assert.ok(coverLighting(0).lining > coverLighting(PI).lining);
});

test('三枚布签从合书燕尾连续接到章节入口，取景包含书签最外端', () => {
    for (const [w, h, width, height] of [[761, 900, 291.5, 800], [820, 1180, 321, 820],
        [844, 390, 333, 344], [1024, 540, 423, 476], [1360, 850, 591, 750]]) {
        const { tab, gap, ceiling } = bindingLayout(width, height);
        const tabs = coverTabs(width, height);
        const spread = width - halfJoint(width);
        near((tabs.x + 82) / spread, BOOK.tabReach / BOOK.width);
        near(tabs.scaleX * 40 / spread, BOOK.tabReach / BOOK.width);
        near(tabs.scaleY * (tab * 3 + gap * 2) / height, BOOK.tabSpan / BOOK.height);
        near((tabs.y + Math.max(8, Math.min(height - 254, ceiling, 132))) / height, BOOK.tabHead / BOOK.height);
        const center = w / 2 - 11;
        const size = Math.min(height, h * .86);
        const scale = size / BOOK.height;
        const cover = { left: center - BOOK.width * scale / 2, top: (h - size) / 2, height: size, width: BOOK.width * scale };
        const target = { left: center, top: (h - height) / 2, width, height, viewportWidth: w, viewportHeight: h };
        const body = createCoverBody(2);
        for (const closing of [false, true]) {
            let previous = closing ? 1 : 0;
            for (const { angle, flap } of solveCover(body, closing, 1180).poses) {
                const camera = coverCamera(cover, target, angle, claspPose(body, angle, flap));
                const release = tabRelease(angle);
                assert.ok(closing ? release <= previous : release >= previous);
                previous = release;
                const x = BOOK.width * (1 + (82 + (1 - release) * tabs.x) / spread);
                const edge = projectBookPoint({ x, y: 0, z: (.2 - 8 * (1 - release)) / scale }, camera, scale);
                assert.ok(edge.x < w, '书背侧立时，三枚布签的燕尾仍留在取景内');
            }
            near(previous, closing ? 0 : 1);
        }
    }
});

test('窄双页与手机揭扣时让出整条扣带，短横屏不裁掉书尾', () => {
    for (const [w, h, height, top, right] of [[761, 900, 774, 50, 661], [820, 1180, 820, 180, 720],
        [844, 390, 335, 23, 744], [1024, 540, 464, 32, 924], [390, 844, 342 / .71, 112, 390],
        [320, 568, 276 / .71, 112, 320]]) {
        const mobile = w <= 760;
        const width = height * BOOK.width / BOOK.height;
        const center = w / 2 - (mobile ? 0 : 11);
        const cover = { left: center - width / 2, top: (h - height) / 2, width, height };
        const target = { left: mobile ? 0 : center, top, width: mobile ? w : right - center,
            height: h - (mobile ? top : 2 * top), viewportWidth: w, viewportHeight: h };
        const body = createCoverBody(2);
        for (const { angle, flap } of solveCover(body, false, mobile ? 1040 : 1180).poses) {
            if (mobile && angle > Math.PI * .28) continue;
            const latch = claspPose(body, angle, flap);
            const camera = coverCamera(cover, target, angle, latch, mobile);
            const project = (x, y, z) => projectBookPoint({ x, y, z }, camera, height / BOOK.height);
            assert.ok(project(latch.jointX, BOOK.strapWidth, latch.jointZ - latch.height).x < w);
            assert.ok(project(latch.tipX, BOOK.strapWidth, latch.tipZ - latch.height).x < w);
            for (const side of [-1, 1]) {
                const dx = side * BOOK.strapWidth / 2 * sin(latch.swivel);
                const dy = side * BOOK.strapWidth / 2 * cos(latch.swivel);
                const joint = project(latch.jointX - dx, latch.jointY + dy, latch.jointZ - latch.height);
                const tip = project(latch.tipX - dx, latch.tipY + dy, latch.tipZ - latch.height);
                assert.ok(Math.max(joint.x, tip.x) < w, '扣头和折缝两侧均在视口内');
                if (angle === PI) assert.ok(tip.y - joint.y > 28, '侧看封板仍能看到自然垂放的扣带');
            }
            assert.ok(project(-BOOK.spineRadius, 0, 0).x >= 0);
            const tail = BOOK.ribbonTail + body.section.closed * BOOK.edgeY * (1 - angle / Math.PI);
            assert.ok(project(0, BOOK.height / 2 + tail, 0).y <= h);
            const attached = BOOK.ribbonTail + body.section.closed * BOOK.edgeY * (.5 + .5 * cos(angle));
            assert.ok(project(0, BOOK.height / 2 + attached, 0).y <= h);
        }
    }
});
