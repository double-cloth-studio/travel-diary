import { BOOK, BOOK_STEP, bookSection, fittedBook, gripWork, handAcceleration, motionSample } from './book-model.mjs?v=2.1.167';

// 纸叠中各层可滑动。单层抗弯刚度按厚度的三次方计，压紧后层间摩擦抑制滑动。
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
    // 同页位切换时从发力侧借出一张，松手后还给同一叠。端点没有纸时换侧。
    const borrowLeft = !moving && (!right || (backwards && left > 0));
    const layers = Math.max(1, abs(to - from));
    const thickness = layers * paper;
    const area = span * length;
    const mass = material.paperDensity * thickness * area;
    const inertia = mass * span ** 2 / 3;
    const rigidity = stiffness * material.paperModulus * paper ** 3 / 12 * layers;
    // 与同一本书中未被翻动的纸量无关。滑移仍存在，不把整叠当作一块实心硬板。
    const coupling = Math.sqrt(layers - 1);
    const resistance = coupling / (coupling + 5);
    const hinge = rigidity * length / span;
    const spring = hinge * (1 + .31 * coupling / Math.hypot(1, coupling / 22));
    const fitted = fittedBook(material);
    return { material, fitted, from, to, layers, mass, inertia, span, spring, hinge, resistance,
        damping, grip: limit(grip, .15, 1),
        moving: thickness, left: left - (borrowLeft ? paper : 0), right: right - (!moving && !borrowLeft ? paper : 0) };
}

export function paperState(turned = false) {
    return { angle: turned ? PI : 0, velocity: 0, bend: 0, bendRate: 0, quiet: 0, impulse: 0 };
}

function bendingLoad({ mass, span, grip }, lift) {
    return .155 * (mass * span / 2) * BOOK.gravity * lift * grip;
}

// 手停住时的挠度平衡点。用于从抓点投影反求约束目标，瞬态仍随材料阻尼积分。
export function equilibriumBend(body, angle) {
    const lift = angle === PI ? 0 : sin(angle);
    return Math.min(1.36 * lift, bendingLoad(body, lift) / body.spring);
}

const ANGULAR_DRAG = 4.5;
// 厚纸叠需要托住自重，再对自由边施力；只限制加速用的余力，防止整章无法抬起。
function torqueLimit({ mass, span, grip }) {
    const support = mass * 5.6;
    return Math.max(support, (support + Math.min(3.2, mass * 4.4)) * grip) * span;
}

// 急划时纸角仍被拉弯。只为预测落点把这部分约束功折算成带方向的剩余动能，
// 计入约 50ms 的黏性耗散。实际续算从原速度开始，不能把预测速度写回去。
export function releasedPaper(body, state, goal) {
    const work = gripWork(goal - state.angle, torqueLimit(body) / body.inertia);
    const retained = Math.exp(-ANGULAR_DRAG * body.damping * .05);
    const energy = state.velocity * abs(state.velocity) + 2 * work * retained;
    return { ...state, velocity: Math.sign(energy) * Math.sqrt(abs(energy)) };
}

// 沿书口的切向施力有上限。桌面要把纸送到另一叠，单页视口在纸边离开画面后才放开。
// 手放开时只剩重力、装订回正力和速度阻尼。最低面是纸芯支承面，角度限制在 [0,π]。
export function advancePaper(body, state, goal, { dt = BOOK_STEP, mobile = false, held = false, speed = 1, torque = 0,
    gravity = body.material.gravity } = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, BOOK_STEP);
    const { angle, velocity } = state;
    const { inertia, span, mass, damping, spring } = body;
    const arm = mass * span / 2;
    const friction = ANGULAR_DRAG * inertia * damping * velocity;
    // 纸折可逐层转动，层间耦合只阻碍纸面挠曲。
    const fold = body.hinge * sin(2 * angle);
    if (held && goal !== null) {
        torque += inertia * handAcceleration(goal - angle, velocity) + arm * BOOK.gravity * cos(angle) + friction + fold;
    } else if (goal !== null) {
        const delta = goal - angle;
        const travel = goal > 0 ? angle : PI - angle;
        const pace = mobile ? 4.95 - 2.16 * smooth(clamp((travel - .51) / .42))
            + 9 * smooth(clamp((travel - 1.72) / .35)) : 4.52;
        speed /= 1 + .23 * body.resistance;
        const acceleration = (mobile ? 43 : 23) * speed ** 2;
        const braking = Math.sqrt((mobile ? 3.8 : 1.26) * acceleration * abs(delta));
        const target = Math.sign(delta) * Math.min(pace * speed, braking);
        const drive = limit((target - velocity) * 44 * speed, -acceleration, acceleration);
        torque += inertia * drive + arm * BOOK.gravity * cos(angle) + .85 * friction + fold;
    }
    const max = torqueLimit(body);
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
        const load = bendingLoad(body, lift);
        state.bendRate += dt * (load - spring * state.bend - viscous * state.bendRate) / modalInertia;
        const predicted = state.bend + dt * state.bendRate;
        state.bend = limit(predicted, 0, 1.36 * lift);
        if (predicted !== state.bend) state.bendRate = 0;
    }
    if (held && goal !== null) {
        const bend = equilibriumBend(body, goal);
        const still = abs(state.angle - goal) < 1e-5 && abs(state.velocity) < .001
            && abs(state.bend - bend) < 1e-5 && abs(state.bendRate) < .001;
        state.quiet = still ? Math.min(3, state.quiet + 1) : 0;
        if (state.quiet === 3) {
            state.angle = goal;
            state.bend = bend;
            state.velocity = state.bendRate = 0;
        }
        return;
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
    if (track.poses.length === 1) return track.poses[0];
    const [a, b, t] = motionSample(track.poses, fraction);
    const mix = key => a[key] + t * (b[key] - a[key]);
    return { angle: mix('angle'), velocity: mix('velocity'), bend: mix('bend'), bendRate: mix('bendRate') };
}
