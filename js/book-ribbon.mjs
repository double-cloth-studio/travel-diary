import { BOOK, BOOK_STEP } from './book-model.mjs?v=2.1.159';
import {
    RIBBON_PANELS, createRibbon, ribbonAnchor, ribbonShape, ribbonState, ribbonProjection, followRibbon, releaseRibbon
} from './ribbon-model.mjs?v=2.1.159';

// 各片沿材料宽、长方向采样。1em 对应 10mm，开合和静止分别继承同一镜头下的书高。
const body = createRibbon();
const step = body.span / RIBBON_PANELS;
const round = n => Math.round(n * 1e5) / 1e5;
const em = metres => `${round(metres * 100)}em`;
const move = (x, y, a, b, c, d) =>
    `translate(${em(x)}, ${em(y)}) matrix(${round(a)},${round(b)},${round(c)},${round(d)},0,0)`;

function project({ anchor, state }) {
    const parts = ribbonShape(body, anchor, state);
    const half = body.width / 2;
    const tip = ribbonProjection(parts.at(-1).end, anchor.open);
    const root = ribbonProjection(anchor.lip, anchor.open);
    const result = [
        move(root.x - half, root.y - BOOK.overhang, 1, 0, 0, 1),
        move(root.x - half + anchor.lip.z * .39, root.y + anchor.lip.z * .33,
            1, 0, (tip.x - root.x - anchor.lip.z * .39) / body.span,
            (tip.y - root.y - anchor.lip.z * .33 + state.rise * .33) / body.span)
    ];
    let a = root;
    for (const { end, across } of parts) {
        const b = ribbonProjection(end, anchor.open);
        const dx = across.x - across.z * BOOK.edgeX * (1 - anchor.open);
        const dy = across.y - across.z * BOOK.edgeY * (1 - anchor.open);
        result.push(move(a.x - half * dx, a.y - half * dy, dx, dy, (b.x - a.x) / step, (b.y - a.y) / step));
        a = b;
    }
    return result;
}

function mountPanels(ribbon) {
    const parts = Array.from({ length: RIBBON_PANELS + 2 }, (_, i) => {
        const node = document.createElement('i');
        node.className = i === 0 ? 'ribbon-fold' : i === 1 ? 'ribbon-cast' : 'ribbon-weave';
        node.style.width = em(body.width);
        node.style.height = em(i === 0 ? BOOK.overhang : i === 1 ? body.span : step);
        if (i > 1) {
            node.style.setProperty('--thread', em(-(i - 2) * step));
            node.style.setProperty('--weave-shade', String(Math.max(0, (5 - i) / 10)));
        }
        return node;
    });
    ribbon.append(...parts);
    return parts;
}

function currentState(motion) {
    const { animation, duration, poses } = motion;
    const phase = Math.max(0, Math.min(1, (animation.currentTime || 0) / duration)) * (poses.length - 1);
    const i = Math.min(Math.floor(phase), poses.length - 2);
    const state = { ...poses[i].state };
    for (const key of ['swing', 'velocity', 'rise', 'speed', 'anchorSpeed']) {
        state[key] += (poses[i + 1].state[key] - state[key]) * (phase - i);
    }
    state.quiet = 0;
    return state;
}

// 静稳段只保留两端。把压紧、摆角和离桌高度的插值误差换算成米，接触附近自动保留更密的采样。
// 求解和中断始终读原始物理步，抽稀只影响合成器收到的帧数。
function keySamples(poses, compact) {
    const samples = [0];
    const tolerance = compact ? .00016 : .000052;
    function visit(first, last) {
        const a = poses[first], b = poses[last];
        let worst = tolerance, pivot = first;
        for (let i = first + 1; i < last; i++) {
            const { anchor, state } = poses[i];
            const t = (i - first) / (last - first);
            const error = (x, y, z) => Math.abs(x + (z - x) * t - y);
            const miss = error(a.anchor.open, anchor.open, b.anchor.open) * .009
                + error(a.anchor.lip.x, anchor.lip.x, b.anchor.lip.x)
                + error(a.state.swing, state.swing, b.state.swing) * body.span * .67
                + error(a.state.velocity, state.velocity, b.state.velocity) * body.width * .001
                + error(a.state.rise, state.rise, b.state.rise);
            if (miss > worst) { worst = miss; pivot = i; }
        }
        if (pivot === first) samples.push(last);
        else { visit(first, pivot); visit(pivot, last); }
    }
    visit(0, poses.length - 1);
    return samples;
}

function animatePanels(parts, poses, timing, animations, compact) {
    const frames = parts.map(() => []);
    for (const i of keySamples(poses, compact)) {
        const offset = i / (poses.length - 1);
        const transforms = project(poses[i]);
        transforms.forEach((transform, k) => frames[k].push({ offset, transform }));
    }
    for (const [i, part] of parts.entries()) {
        const keys = frames[i];
        part.style.transform = keys[0].transform;
        if (keys.some(k => k.transform !== keys[0].transform)) animations.push(part.animate(keys, timing));
    }
}

// 页面只有一条织带。开合期间把它移出会裁剪的纸面窗口，仍由封板或翻页的同一时钟播放。
// 最后一小段自由衰减才单独持有动画，下一次拿书时先读取当前姿态和速度再取消。
export function bindRibbon(book, { mobile, reduced, compact }) {
    const ribbon = book?.querySelector('.book-ribbon');
    const depth = book?.querySelector('.closed-book-depth');
    const mount = book?.querySelector('.book-open-fastener .book-transition-mount');
    if (!ribbon || !depth || !mount) return;
    const parts = mountPanels(ribbon);
    let open = false, position = 0;
    let holding = false, initial, poses, tail;

    function paint(anchor, state) {
        const transforms = project({ anchor, state });
        parts.forEach((part, i) => { part.style.transform = transforms[i]; });
    }

    function stop() {
        if (!tail) return;
        const old = tail;
        tail = null;
        old.animations.forEach(a => a.cancel());
    }

    function rest() {
        const parent = open ? mount : depth;
        if (ribbon.parentElement !== parent) parent.append(ribbon);
        ribbon.style.fontSize = open ? `calc(var(--book-height) * ${.01 / BOOK.height})`
            : `calc(var(--cover-width) * ${.01 / BOOK.width})`;
        const anchor = ribbonAnchor(body, Number(open), position);
        paint(anchor, ribbonState());
        return anchor;
    }

    function show(next, reading) {
        if (ribbon.parentElement && position === next && open === reading && ribbon.parentElement === (reading ? mount : depth)) return;
        open = reading;
        position = next;
        if (!holding) {
            stop();
            rest();
        }
    }

    function begin(scene, cover) {
        initial = tail ? currentState(tail) : ribbonState();
        stop();
        holding = true;
        if (scene) {
            scene.append(ribbon);
            ribbon.style.fontSize = `${cover.height * .01 / BOOK.height}px`;
        }
        paint(ribbonAnchor(body, Number(open), position), initial);
    }

    function join(motion, timing, animations) {
        poses = followRibbon(body, initial, motion);
        animatePanels(parts, poses, timing, animations, compact());
    }

    function end(landed) {
        if (!holding) return;
        holding = false;
        const anchor = rest();
        const final = poses?.at(-1).state;
        poses = initial = null;
        if (!landed || !final || final.quiet === 3 || mobile() || reduced() || compact()) return;
        const release = releaseRibbon(body, anchor, final);
        const duration = (release.length - 1) * BOOK_STEP * 1000;
        const animations = [];
        try {
            animatePanels(parts, release, { duration, easing: 'linear' }, animations, false);
            // 不使用 forwards，动画结束后自动交还已写好的静止样式。
            paint(anchor, ribbonState());
            const animation = animations[0];
            if (!animation) return;
            tail = { poses: release, duration, animations, animation };
            const clear = () => { if (tail?.animation === animation) tail = null; };
            animation.finished?.then(clear, clear);
        } catch (error) {
            animations.forEach(a => a.cancel());
            rest();
            if (!(error instanceof DOMException)) throw error;
        }
    }

    show(0, false);
    return { show, begin, join, end, stop };
}
