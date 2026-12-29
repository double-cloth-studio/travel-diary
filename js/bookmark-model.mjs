import { BOOK, BOOK_STEP, bookPosition, motionSample } from './book-model.mjs?v=2.2.21';

// 短签视为一端受夹的悬臂。加强缝边、布身和缀件折算到固定边，铆钉与压印不单独运动。
// 单位依次为 m、kg、kg、N·m/rad、阻尼比和 N。角度以压向纸面为正。
function cantilever(length, mass, rivet, spring, damping, force) {
    const stud = length * .84;
    const inertia = mass * length ** 2 / 3 + rivet * stud ** 2;
    return Object.freeze({ length, inertia, spring, limit: .12, force, stud,
        resistance: 2 * damping * Math.sqrt(inertia * spring) });
}

export const CHAPTER = cantilever(.026, .00046, .00026, .00061, .51, .0025);
export const MOBILE_TAB = cantilever(.011, .00029, 0, .000065, .62, .00061);
export const YEAR_TAB = cantilever(.008, .00005, 0, .000009, .57, .000092);
// 合书时以封板外的布长为单位，从布端向内量取燕尾、铆钉中心和钉帽半径。
export const CLOSED_TAB = Object.freeze({ notch: .28, stud: .475, radius: .1 });
const clamp = t => Math.max(0, Math.min(1, t));
const smooth = t => t * t * (3 - 2 * t);

export function bookmarkState() {
    return { angle: 0, velocity: 0, quiet: 0 };
}

export function advanceBookmark(body, state, { pressure = 0, at = 1, baseDelta = 0, contact = 0 } = {}) {
    const { length, inertia, spring, resistance, force } = body;
    // 悬臂上任意位置点载荷对自由端的挠度贡献。重力静挠度包含在静止缝边角内。
    const distance = clamp(at);
    const torque = clamp(pressure) * force * length * distance ** 2 * (3 - distance) / 2;
    const stop = body.limit * (1 - .78 * clamp(contact));
    const target = Math.min(stop, torque / spring);
    state.velocity -= baseDelta / length;
    const drag = resistance * (1 + .38 * contact) * state.velocity;
    state.velocity += (torque - spring * state.angle - drag) / inertia * BOOK_STEP;
    const next = state.angle + state.velocity * BOOK_STEP;
    state.angle = Math.max(-stop, Math.min(stop, next));
    if (state.angle !== next) state.velocity = 0;
    state.quiet = !baseDelta && Math.abs(state.angle - target) < .00012 && Math.abs(state.velocity) < .008
        ? state.quiet + 1 : 0;
    if (state.quiet >= 3) {
        state.angle = target;
        state.velocity = 0;
        state.quiet = 3;
    }
}

export function solvePress(body, initial, load) {
    const state = { ...initial, quiet: 0 };
    const poses = [{ ...state }];
    for (let i = 0; state.quiet < 3 && i < 72; i++) {
        advanceBookmark(body, state, load);
        poses.push({ ...state });
    }
    return poses;
}

export function pressAt(poses, elapsed) {
    const phase = Math.max(0, (elapsed || 0) / (BOOK_STEP * 1000)) / (poses.length - 1);
    const [a, b, t] = motionSample(poses, phase);
    return { angle: a.angle + (b.angle - a.angle) * t,
        velocity: a.velocity + (b.velocity - a.velocity) * t, quiet: 0 };
}

export function chapterAt(poses, phase) {
    const [a, b, t] = motionSample(poses, phase);
    return {
        angle: a.bend + (b.bend - a.bend) * t,
        velocity: a.velocity + (b.velocity - a.velocity) * t,
        speed: a.speed + (b.speed - a.speed) * t
    };
}

// 布签夹在章节右页前。翻过后随这一张转到左边，离前封的纸量固定，和当前高亮入口无关。
export function chapterSeat(name, position, open = 1, material = BOOK) {
    const page = material.chapters?.[name] ?? bookPosition(name);
    const left = position > page;
    const depth = Math.max(0, page - position);
    const reveal = 1 - smooth(clamp(depth / (material.chapters ? 1 : 4)));
    const z = (left ? page : material.sheets - page) * material.paper;
    const contact = 1 - open * (.54 + .46 * reveal);
    return { page, left, z, reveal, contact };
}

// 根部被纸层夹住，沿装订深度迁移。滑过包边时发生短暂弯折，力撤去后外端滞后。
// 用同一物理步的基座速度差求惯性，铆钉与缝边不再播放独立的延时动画。
export function driveChapter(name, state, { angle, velocity }, { from, to, cover, material = BOOK }) {
    const portion = .5 - .5 * Math.cos(angle);
    const position = cover ? from || to : from + (to - from) * portion;
    const seat = chapterSeat(name, position, cover ? portion : 1, material);
    const { page, contact, reveal } = seat;
    const moving = !cover && (from > page) !== (to > page);
    const turn = moving ? (from > page ? 1 - portion : portion) : Number(seat.left);
    const z = ((1 - turn) * (material.sheets - page) + turn * page) * material.paper;
    const over = cover ? 1 - portion : 4 * reveal * (1 - reveal);
    // 越过书口时随实际滑动方向偏转。末几张纸只允许用剩余间隙，避免压进后板。
    const glide = Math.sin(angle) * Math.tanh(velocity / 4) * (cover ? 1 : over * Math.sign(to - from));
    const room = cover ? Math.min(z, (material.sheets - position) * material.paper) : z;
    const compression = cover ? Math.min(.0009, room * .08) * over : 0;
    const travel = glide < 0 ? Math.min(.0018, room * .8)
        : material.chapters ? Math.min(.0018, material.sheets * material.paper - z) : .0018;
    const height = z + glide * travel - compression;
    if (state.height !== undefined) {
        const speed = (height - state.height) / BOOK_STEP;
        advanceBookmark(CHAPTER, state, { baseDelta: speed - state.speed, contact });
        state.speed = speed;
    }
    state.height = height;
    return { ...seat, z, turn, height, speed: state.speed, bend: state.angle, velocity: state.velocity };
}

export function followChapter(name, motion) {
    const { track, initial, cover } = motion;
    const state = { ...bookmarkState(), speed: 0, ...initial };
    const path = [];
    const stop = cover ? Math.round(track.duration / (BOOK_STEP * 1000)) : track.poses.length - 1;
    for (let i = 0; i <= stop; i++) {
        const pose = track.poses[Math.min(i, track.poses.length - 1)];
        const sample = driveChapter(name, state, pose, motion);
        sample.offset = i / stop;
        path.push(sample);
    }
    return path;
}
