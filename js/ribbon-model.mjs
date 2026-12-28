import { BOOK, BOOK_STEP, bookSection, spineOpening, coverDepthFactor } from './book-model.mjs?v=2.1.162';

// 一条织带从堵头布缝入，斜穿最后几层纸，沿后封板伸出。夹持段不设活动节点。
// 质量用 kg/m，抗弯刚度用 N·m²。只解外露段的横向一阶弯曲和离桌高度。
const { PI, sin, cos, sqrt, abs } = Math;
const limit = (x, a, b) => Math.min(b, Math.max(a, x));
const { board, closed } = bookSection(0);
const slideLimit = .00045;
export const RIBBON_PANELS = 5;

export function createRibbon({ free = BOOK.ribbonTail, damping = .49, material = BOOK } = {}) {
    const span = limit(free, .006, .014);
    const width = .0044, gauge = .00028;
    const density = .00127, rigidity = 4.9e-9;
    const inertia = density * span ** 3 / 3;
    const spring = rigidity / span;
    // 书槽完全打开、带身向外滑到限位时，夹持段最长。
    const diagonal = Math.hypot(BOOK.height - 2 * BOOK.overhang, BOOK.joint + slideLimit);
    const length = diagonal + BOOK.overhang + .015;
    return { length, held: length - span, span, width, gauge, density, inertia, spring, damping,
        material, closed: bookSection(0, 0, 0, material).closed };
}

// 装订头和出口一起跟随书肩。纸芯受压时，极短的一段沿书口滑过，余长藏在缝线下。
export function ribbonAnchor(body, open, position, slide = 0) {
    const { sheets, paper } = body.material;
    const ratio = limit(position / sheets, 0, 1);
    const pressure = 1 - open * (.36 + .48 * ratio);
    const slip = limit(slide * (1 - pressure), -slideLimit, slideLimit);
    // 合书时从堵头布中央穿出。展开后缝合点随书沟展开，出口仍夹在右肩内侧。
    const gap = spineOpening(PI * open);
    const center = BOOK.endband / 2;
    const x = center - gap;
    const margin = body.width / 2 + slideLimit;
    const outlet = center - (center - margin) * open * (1 - ratio);
    const z = board + body.gauge / 2 + Math.min(paper * 2, (1 - ratio) * sheets * paper);
    const head = { x, y: BOOK.overhang, z };
    const exit = { x: outlet + slip, y: BOOK.height - BOOK.overhang, z };
    const lip = { ...exit, y: BOOK.height };
    const fold = body.held - Math.hypot(exit.x - x, exit.y - head.y) - BOOK.overhang;
    return { head, exit, lip, open, pressure, slip, fold, closed: body.closed };
}

export function ribbonState() {
    return { swing: 0, velocity: 0, rise: 0, speed: 0, anchorSpeed: 0, quiet: 0 };
}

// 手力只借助锚点加速度和支承反力传入。夹持压力增强摩擦，接触冲量受织带打滑上限限制。
export function advanceRibbon(body, state, { pressure, anchorSpeed = 0, impulse = 0, dt = BOOK_STEP }) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    dt = Math.min(BOOK_STEP, dt);
    const { inertia, span, spring, damping } = body;
    const drag = 2 * damping * sqrt(spring * inertia);
    const friction = 1 + .28 * pressure;
    const impact = .0019 * impulse / ((1 + abs(impulse) / .0015) * friction);
    state.velocity += (state.anchorSpeed - anchorSpeed) * 1.5 / span + impact * span / inertia;
    state.anchorSpeed = anchorSpeed;
    state.velocity -= (spring * state.swing + drag * friction * state.velocity) / inertia * dt;
    const next = state.swing + dt * state.velocity;
    state.swing = limit(next, -.55, .55);
    if (state.swing !== next) state.velocity = 0;

    // 桌面是单向约束。只有传入的冲量足以让自由端离桌时，才有一小段抛落。
    if (impact || state.rise || state.speed) {
        state.speed += .86 * abs(impact) / (body.density * span) - BOOK.gravity * dt;
        const rise = state.rise + state.speed * dt;
        state.rise = limit(rise, 0, body.gauge * 5);
        if (state.rise !== rise) state.speed = 0;
    }
    state.quiet = abs(state.swing) < .0015 && abs(state.velocity) < .085 && !state.rise && !anchorSpeed
        ? state.quiet + 1 : 0;
    if (state.quiet >= 3) {
        state.swing = state.velocity = 0;
        state.quiet = 3;
    }
}

// 每片按材料长度沿切线前进。先搭过后板厚度，再贴住桌面。宽向基向量始终垂直于切线。
// 扭转角受两侧边缘到桌面的最小距离约束，接触部分不绕中心线翻入桌下。
export function ribbonShape(body, anchor, state) {
    const { gauge, width, span } = body;
    const step = span / RIBBON_PANELS;
    const drop = anchor.lip.z - gauge / 2;
    const hanging = Math.min(RIBBON_PANELS, Math.max(2, Math.ceil(1.27 * drop / step)));
    const parts = [];
    let start = anchor.lip;
    for (let i = 0; i < RIBBON_PANELS; i++) {
        const f = (i + 1) / RIBBON_PANELS;
        const yaw = (.51 + state.swing) * i / (RIBBON_PANELS - 1);
        const z = gauge / 2 + drop * Math.max(0, 1 - (i + 1) / hanging) ** 1.2 + state.rise * f ** 2;
        const dz = (z - start.z) / step;
        const run = sqrt(Math.max(0, 1 - dz ** 2));
        const c = cos(yaw), s = sin(yaw);
        const end = { x: start.x + step * s * run, y: start.y + step * c * run, z };
        const room = Math.max(0, (Math.min(z, start.z) - gauge / 2) * 2 / width);
        const twist = limit((state.swing * .45 + state.velocity * .002) * sin(i * PI / (RIBBON_PANELS - 1)), -room, room);
        const a = cos(twist), b = sin(twist);
        const across = { x: c * a - s * dz * b, y: -s * a - c * dz * b, z: run * b };
        const normal = { x: -s * dz * a - c * b, y: -c * dz * a + s * b, z: run * a };
        parts.push({ start, end, across, normal });
        start = end;
    }
    return parts;
}

// 读取与纸面或铰轴同一组物理步。镜头的比例、透视和位移不进入锚点速度。
// 揭扣后、落板后和落页后的静止间隔也按固定步长积分，下一次输入可从中间接续。
export function driveRibbon(body, state, previous, pose, { cover, from, to, backwards }) {
    const direction = backwards ? -1 : 1;
    const open = cover ? pose.angle / PI : 1;
    const portion = .5 - .5 * cos(pose.angle);
    const position = cover ? (from || to) : from + (to - from) * portion;
    const slide = cover ? 0 : direction * .00054 * sin(pose.angle);
    const anchor = ribbonAnchor(body, open, position, slide);
    if (previous) {
        const anchorSpeed = (anchor.lip.x - previous.lip.x) / BOOK_STEP;
        const impulse = pose.impulse * direction;
        advanceRibbon(body, state, { pressure: anchor.pressure, anchorSpeed, impulse });
    }
    return anchor;
}

export function followRibbon(body, initial, motion) {
    const state = { ...initial };
    const { track, cover } = motion;
    const poses = [];
    let anchor;
    const duration = cover ? track.duration / 1000 : track.duration;
    const last = track.poses.length - 1;
    const steps = Math.round(duration / BOOK_STEP);
    for (let i = 0; i <= steps; i++) {
        const pose = i <= last ? track.poses[i] : { angle: track.poses[last].angle, impulse: 0 };
        anchor = driveRibbon(body, state, anchor, pose, motion);
        poses.push({ anchor, state: { ...state } });
    }
    return poses;
}

export function releaseRibbon(body, anchor, initial) {
    const state = { ...initial };
    const poses = [{ state: { ...state }, anchor }];
    for (let i = 0; state.quiet < 3 && i < 120; i++) {
        advanceRibbon(body, state, anchor);
        poses.push({ state: { ...state }, anchor });
    }
    return poses;
}

// 带根夹在书芯下，沿宽向和长向采用同一截面，起翻和落板时都不相对后板滑动。
export function ribbonProjection(point, open, depthOfBook = closed) {
    const depth = (depthOfBook - point.z) * coverDepthFactor(PI * open);
    return { x: point.x + depth * BOOK.edgeX, y: point.y - BOOK.height + depth * BOOK.edgeY };
}
