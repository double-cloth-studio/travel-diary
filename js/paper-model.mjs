import { BOOK, BOOK_STEP, bookSection } from './book-model.mjs?v=2.1.159';

// 纸叠中各层可滑动。单位宽度抗弯刚度按单页厚度的三次方计，层间摩擦只轻微增加等效刚度。
// 薄片只保留翻转和第一弯曲模态，材料坐标中的边长与剪切由投影前的切向积分约束。
const { PI, sin, cos, abs } = Math;
const limit = (x, a, b) => Math.max(a, Math.min(b, x));
const clamp = n => limit(n, 0, 1);
const smooth = t => t * t * (3 - 2 * t);

export function createPaper({ from = 0, to = 1, backwards = false, stiffness = 1, damping = 1, grip = 1,
    material = BOOK } = {}) {
    const { width, height, overhang, paper } = material;
    const span = width - overhang, length = height - 2 * overhang;
    const position = n => Number.isFinite(n) ? limit(Math.round(n), 0, material.sheets) : 0;
    from = position(from);
    to = position(to);
    const { left, right, moving } = bookSection(from, to, .5, material);
    // 多篇共用一个页位时，从发力侧借出一张，松手后还给同一叠。端点没有纸时换侧。
    const borrowLeft = !moving && (!right || (backwards && left > 0));
    const thickness = Math.max(moving, paper);
    const area = span * length;
    const mass = material.paperDensity * thickness * area;
    const inertia = mass * span ** 2 / 3;
    const rigidity = stiffness * material.paperModulus * paper ** 3 / 12 * (thickness / paper);
    const spring = rigidity * length / span * (1 + .25 * Math.sqrt((thickness - paper) / (paper * material.sheets)));
    return { material, from, to, mass, inertia, span, spring, damping, grip: limit(grip, .15, 1),
        moving: thickness, left: left - (borrowLeft ? paper : 0), right: right - (!moving && !borrowLeft ? paper : 0) };
}

export function paperState(turned = false) {
    return { angle: turned ? PI : 0, velocity: 0, bend: 0, bendRate: 0, quiet: 0, impulse: 0 };
}

// 沿书口的切向施力有上限。桌面要把纸送到另一叠，单页视口在纸边离开画面后才放开。
// 手放开时只剩重力、装订回正力和速度阻尼。最低面是纸芯支承面，角度限制在 [0,π]。
export function advancePaper(body, state, goal, { dt = BOOK_STEP, mobile = false, speed = 1, torque = 0,
    gravity = body.material.gravity } = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, BOOK_STEP);
    const { angle, velocity } = state;
    const { inertia, span, mass, damping, spring, grip } = body;
    const arm = mass * span / 2;
    const friction = 4.5 * inertia * damping * velocity;
    const fold = spring * sin(2 * angle);
    if (goal !== null) {
        const delta = goal - angle;
        const travel = goal > 0 ? angle : PI - angle;
        const pace = mobile ? 4.95 - 2.16 * smooth(clamp((travel - .51) / .42))
            + 9 * smooth(clamp((travel - 1.72) / .35)) : 4.52;
        const acceleration = (mobile ? 43 : 23) * speed ** 2;
        const braking = Math.sqrt((mobile ? 3.8 : 1.26) * acceleration * abs(delta));
        const target = Math.sign(delta) * Math.min(pace * speed, braking);
        const drive = limit((target - velocity) * 44 * speed, -acceleration, acceleration);
        torque += inertia * drive + arm * BOOK.gravity * cos(angle) + .85 * friction + fold;
    }
    const max = Math.min(3.2, mass * 10) * span * grip;
    const applied = limit(torque, -max, max);
    const rotation = (applied - arm * gravity * cos(angle) - friction - fold) / inertia;
    state.velocity += rotation * dt;
    const next = angle + state.velocity * dt;
    state.angle = limit(next, 0, PI);
    state.impulse = 0;
    if (next <= 0 || next >= PI) {
        if (angle !== state.angle) state.impulse = state.velocity * inertia / span;
        state.velocity = state.bend = state.bendRate = 0;
    } else {
        // 弦长方向的一阶弯曲。曲率由自由端传入，夹持把力矩的一部分传到根部。
        // 正压力随抬起的弦高卸载，回落时两侧纸芯压平残余挠曲。
        const lift = sin(state.angle);
        const modalInertia = inertia / 72;
        const viscous = 1.38 * damping * Math.sqrt(spring * modalInertia);
        const load = .155 * arm * BOOK.gravity * lift * grip;
        state.bendRate += dt * (load - spring * state.bend - viscous * state.bendRate) / modalInertia;
        const predicted = state.bend + dt * state.bendRate;
        state.bend = limit(predicted, 0, 1.36 * lift);
        if (predicted !== state.bend) state.bendRate = 0;
    }
    const contact = state.angle === 0 || state.angle === PI;
    state.quiet = contact && !state.velocity && (state.angle === goal || goal === null) ? state.quiet + 1 : 0;
}

export function solvePaper(body, { mobile = false, speed = 1, initial, returnToStart = false } = {}) {
    const state = initial ? { ...initial, quiet: 0 } : paperState();
    const goal = returnToStart ? 0 : PI;
    const poses = [{ ...state }];
    let impulse = 0, contact = 0;
    for (let i = 1; i <= 240; i++) {
        advancePaper(body, state, goal, { mobile, speed });
        if (![state.angle, state.velocity, state.bend, state.bendRate].every(Number.isFinite)) return;
        if (state.impulse && state.angle === goal && !contact) {
            impulse = state.impulse;
            contact = i * BOOK_STEP;
        }
        poses.push({ ...state });
        if (state.quiet >= 3) return { poses, contact, impulse, duration: i * BOOK_STEP };
    }
}

export function samplePaper(track, fraction) {
    const { poses } = track;
    const step = clamp(Number.isFinite(fraction) ? fraction : 0) * (poses.length - 1);
    const index = Math.min(poses.length - 2, Math.floor(step));
    const a = poses[index], b = poses[index + 1];
    const mix = key => a[key] + (step - index) * (b[key] - a[key]);
    return { angle: mix('angle'), velocity: mix('velocity'), bend: mix('bend'), bendRate: mix('bendRate') };
}
