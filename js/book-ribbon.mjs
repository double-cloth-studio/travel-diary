import { BOOK, BOOK_STEP, interpolationError, keySamples, motionSample, coverDepthFactor, deskShadow } from './book-model.mjs?v=4.1.13';
import {
    RIBBON_PANELS, createRibbon, ribbonAnchor, ribbonShape, ribbonState, ribbonProjection, driveRibbon, followRibbon, releaseRibbon
} from './ribbon-model.mjs?v=4.1.13';

// 各片沿材料宽、长方向采样。1em 对应 10mm，开合和静止分别继承同一镜头下的书高。
const body = createRibbon();
const step = body.span / RIBBON_PANELS;
const round = n => Math.round(n * 1e5) / 1e5;
const em = metres => `${round(metres * 100)}em`;
const move = (x, y, a, b, c, d) =>
    `translate(${em(x)}, ${em(y)}) matrix(${round(a)},${round(b)},${round(c)},${round(d)},0,0)`;

// 夹持段贴着后板，从板边往回量到纸根。展开的纸面有额外的地脚留边，只多露出一截夹持段。
export function ribbonSections(anchor, state, inset = BOOK.overhang) {
    const start = { ...anchor.exit, y: anchor.lip.y - inset };
    const root = { start, end: anchor.lip, across: { x: 1, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 } };
    return [root, ...ribbonShape(body, anchor, state)];
}

function project({ anchor, state }) {
    const [fold, ...parts] = ribbonSections(anchor, state);
    const half = body.width / 2;
    const tip = ribbonProjection(parts.at(-1).end, anchor.open, anchor.closed);
    const root = ribbonProjection(fold.end, anchor.open, anchor.closed);
    const depth = coverDepthFactor(Math.PI * anchor.open);
    const from = deskShadow(root.x, root.y, anchor.lip.z);
    const to = deskShadow(tip.x, tip.y, parts.at(-1).end.z);
    // 带根以板边为下端，实际露出长度由纸面的地脚决定，和下垂段始终相接。
    const result = [
        move(root.x - half, root.y, 1, 0, 0, 1) + ' translateY(-100%)',
        move(from.x - half, from.y, 1, 0, (to.x - from.x) / body.span, (to.y - from.y) / body.span)
    ];
    let a = root;
    for (const { end, across } of parts) {
        const b = ribbonProjection(end, anchor.open, anchor.closed);
        const dx = across.x - across.z * BOOK.edgeX * depth;
        const dy = across.y - across.z * BOOK.edgeY * depth;
        result.push(move(a.x - half * dx, a.y - half * dy, dx, dy, (b.x - a.x) / step, (b.y - a.y) / step));
        a = b;
    }
    return result;
}

// 织纹沿同一条带连续排布，离开书口后逐段走出封板的阴影。
export function setRibbonWeave(node, index) {
    node.style.setProperty('--thread', em(-index * step));
    node.style.setProperty('--weave-shade', String(.12 + .04 * Math.max(0, 2 - index)));
}

function mountPanels(ribbon) {
    const parts = Array.from({ length: RIBBON_PANELS + 2 }, (_, i) => {
        const node = document.createElement('i');
        node.className = i === 0 ? 'ribbon-fold' : i === 1 ? 'ribbon-cast' : 'ribbon-weave';
        node.style.width = em(body.width);
        node.style.height = em(i === 0 ? BOOK.overhang : i === 1 ? body.span : step);
        if (i > 1) setRibbonWeave(node, i - 2);
        return node;
    });
    ribbon.append(...parts);
    return parts;
}

function currentState(poses, phase) {
    const [a, b, t] = motionSample(poses, phase);
    const state = { ...a.state, quiet: 0 };
    for (const key of ['swing', 'velocity', 'rise', 'speed', 'anchorSpeed']) {
        state[key] += (b.state[key] - state[key]) * t;
    }
    return state;
}

// 把压紧、摆角和离桌高度的插值误差换算成米，接触附近自动保留更密的采样。
function ribbonError(a, { anchor, state }, b, t) {
    return interpolationError(a.anchor.open, anchor.open, b.anchor.open, t) * .009
        + interpolationError(a.anchor.lip.x, anchor.lip.x, b.anchor.lip.x, t)
        + interpolationError(a.state.swing, state.swing, b.state.swing, t) * body.span * .67
        + interpolationError(a.state.velocity, state.velocity, b.state.velocity, t) * body.width * .001
        + interpolationError(a.state.rise, state.rise, b.state.rise, t);
}

function animatePanels(parts, poses, timing, animations, compact) {
    const frames = parts.map(() => []);
    for (const i of keySamples(poses, compact ? .00016 : .000052, ribbonError)) {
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
    let binding = body;
    let open = false, position = 0;
    let holding = false, initial, heldAnchor, poses, tail;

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
        ribbon.style.transform = '';
        ribbon.style.fontSize = open ? `calc(var(--book-height) * ${.01 / BOOK.height})`
            : `calc(var(--cover-width) * ${.01 / BOOK.width})`;
        const anchor = ribbonAnchor(binding, Number(open), position);
        paint(anchor, ribbonState());
        return anchor;
    }

    function show(next, reading, material = BOOK) {
        if (binding.material !== material) binding = createRibbon({ material });
        else if (ribbon.parentElement && position === next && open === reading && ribbon.parentElement === (reading ? mount : depth)) return;
        open = reading;
        position = next;
        if (!holding) {
            stop();
            rest();
        }
    }

    function begin(scene, cover) {
        initial = tail ? currentState(tail.poses, tail.animation.currentTime / tail.duration) : ribbonState();
        stop();
        holding = true;
        if (scene) {
            scene.append(ribbon);
            ribbon.style.fontSize = `${cover.height * .01 / BOOK.height}px`;
        }
        heldAnchor = ribbonAnchor(binding, Number(open), position);
        paint(heldAnchor, initial);
    }

    function step(pose, motion) {
        heldAnchor = driveRibbon(binding, initial, heldAnchor, pose, motion);
        return initial.quiet >= 3;
    }

    function join(motion, timing, animations, phase) {
        if (poses) initial = currentState(poses, phase);
        poses = followRibbon(binding, initial, motion);
        animatePanels(parts, poses, timing, animations, compact());
    }

    function end(landed) {
        if (!holding) return;
        holding = false;
        const anchor = rest();
        const final = poses?.at(-1).state;
        poses = initial = heldAnchor = null;
        if (!landed || !final || final.quiet === 3 || mobile() || reduced() || compact()) return;
        const release = releaseRibbon(binding, anchor, final);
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
    return { show, begin, step, paint: () => paint(heldAnchor, initial), join, end, stop };
}
