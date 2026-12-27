import { BOOK, bookSection, createCoverBody, solveCover, advanceCover, advanceClasp, coverState, claspPose, spinePoint, coverHinge, coverCamera, coverPlane, coverGrip, coverLighting, bindingLayout, coverTabs, tabRelease, halfJoint } from './book-model.mjs?v=2.1.160';
import { completesSwipe, createHandClock, fallsOpen, followHand } from './book-drag.mjs?v=2.1.160';
import { endbandTransform } from './page-curl.mjs?v=2.1.160';

const { PI, sin } = Math;
const spineTones = ['#26150d', '#32190e', '#422414', '#2d1710', '#59311a', '#754124', '#99643f'];
const SPINE_PANELS = spineTones.length - 1;
const round = value => Math.round(value * 1e6) / 1e6;
const px = value => `${round(value)}px`;
const radians = angle => `${angle}rad`;
const foreAngle = radians(Math.atan2(BOOK.edgeY, BOOK.edgeX));
const footAngle = radians(Math.atan2(BOOK.edgeX, BOOK.edgeY));
const shift = (x, y, z) => `translate3d(${px(x)}, ${px(y)}, ${px(z)})`;

function layer(name) {
    const node = document.createElement('div');
    node.className = 'book-transition-' + name;
    return node;
}

function cameraTransform({ zoom, pitch, yaw, perspective }) {
    return `perspective(${px(perspective)}) scale3d(${zoom}, ${zoom}, ${zoom}) rotateX(${radians(pitch)}) rotateY(${radians(yaw)})`;
}

// 固定座钉在后板书口，皮带的折缝是短边终点和长边原点。两段在同一坐标系内相接。
function strapTransform(latch, flap, scale) {
    const root = shift((latch.jointX - latch.x) * scale, latch.jointY * scale, (latch.jointZ - latch.height) * scale);
    const swivel = `rotateZ(${radians(latch.swivel)})`;
    return { clasp: `${root} ${swivel} rotateY(${radians(flap)})`,
        stem: `${swivel} rotateY(${radians(latch.tilt - PI / 2)})` };
}

function fastener(clasp) {
    const mount = layer('mount');
    const stem = layer('stem');
    stem.append(layer('strap-surface'));
    mount.append(stem);
    if (clasp) {
        clasp.append(layer('strap-back'), layer('strap-edge'));
        mount.append(clasp);
    }
    return { mount, stem, clasp };
}

function alignBinding(book, tabs, { width, height }) {
    const { tab, gap, ceiling, center } = bindingLayout(width, height);
    book.style.setProperty('--joint-half', px(halfJoint(width)));
    book.style.setProperty('--strap-line', `${round(center * 100)}%`);
    if (!tabs) return;
    tabs.style.setProperty('--tab-ceiling', px(ceiling));
    tabs.style.setProperty('--tab-height', px(tab));
    tabs.style.setProperty('--tab-gap', px(gap));
}

// 展开后保留落在后封板旁的扣带。只有书壳改尺寸才重新取景，不随正文长度和滚动改动。
function installOpenFastener(book, spine) {
    const source = book?.querySelector('.closed-book-clasp');
    if (!source || typeof ResizeObserver !== 'function') return;
    const tabs = spine?.querySelector('.chapter-tabs');
    const seat = document.createElement('div');
    seat.className = 'book-open-fastener';
    seat.setAttribute('aria-hidden', 'true');
    const { mount, stem, clasp } = fastener(source.cloneNode(true));
    seat.append(mount);
    book.append(seat);
    const body = createCoverBody(0);
    const { flap } = coverState(body, true);
    const latch = claspPose(body, PI, flap);
    const observer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        if (!width || !height) return;
        alignBinding(book, tabs, entry.contentRect);
        const scale = height / BOOK.height;
        const span = BOOK.width * scale;
        const camera = coverCamera({ left: 0, top: 0, width: span, height }, { left: 0, top: 0, width, height }, PI);
        const parts = strapTransform(latch, flap, scale);
        mount.style.width = px(span);
        mount.style.left = px(camera.x);
        mount.style.transform = cameraTransform(camera);
        mount.style.setProperty('--strap-depth', px(BOOK.strapGap * scale));
        stem.style.width = px(latch.stem * scale);
        stem.style.transform = parts.stem;
        clasp.style.transform = parts.clasp;
    });
    observer.observe(seat);
}

// 书口和地脚是同一截面在桌面的两个投影。纸层线条在截面内合批绘制。
export function installBookDimensions(root, book, spine) {
    const { width, height, overhang } = BOOK;
    const { closed, board, rightSide } = bookSection(0);
    const percent = v => `${round(100 * v)}%`;
    root.style.setProperty('--fore-angle', foreAngle);
    root.style.setProperty('--foot-angle', footAngle);
    root.style.setProperty('--case-fore', percent(closed * BOOK.edgeX / width));
    root.style.setProperty('--case-foot', percent(closed * BOOK.edgeY / height));
    root.style.setProperty('--block-gauge', (rightSide.edge - board) / height);
    root.style.setProperty('--band-width', BOOK.endband / height);
    root.style.setProperty('--band-foot', percent(BOOK.endband / width));
    root.style.setProperty('--case-round', percent(BOOK.spineRadius / width));
    root.style.setProperty('--case-shoulder', percent(BOOK.shoulder / width));
    root.style.setProperty('--tab-head', percent(BOOK.tabHead / height));
    root.style.setProperty('--tab-reach', percent(BOOK.tabReach / width));
    root.style.setProperty('--tab-span', percent(BOOK.tabSpan / height));
    root.style.setProperty('--case-board', percent(board / closed));
    root.style.setProperty('--case-inset', percent(overhang / height));
    root.style.setProperty('--case-ratio', width / height);
    root.style.setProperty('--strap-seat', percent(BOOK.claspSeat / width));
    root.style.setProperty('--strap-length', percent(BOOK.strap / width));
    root.style.setProperty('--strap-band', percent(BOOK.strapWidth / height));
    root.style.setProperty('--stud-x', percent((BOOK.catchRadius - BOOK.claspSeat) / width));
    installOpenFastener(book, spine);
}

// 厚度只属于两侧截面。变量写在纸叠本身，避免整棵正文与数千个翻页副本继承新值。
export function setBookSection(book, position) {
    const section = bookSection(position);
    const { total, left } = section;
    const bands = book?.querySelector?.('.book-endbands');
    if (bands) bands.style.transform = endbandTransform(section);
    const ratio = left / total;
    book?.querySelectorAll?.('.book-page-stack').forEach(stack => {
        const value = stack.classList.contains('book-page-stack-left') ? ratio : 1 - ratio;
        stack.style.setProperty('--fill', value);
    });
}

// 相邻脊片共享端点。米到像素的换算只在渲染层进行，栅格边缘多留不到半个像素防止露底。
function addSpineFrame(frames, body, angle, z, scale, offset) {
    let a = spinePoint(body, angle, 0);
    for (let i = 0; i < SPINE_PANELS; i++) {
        const b = spinePoint(body, angle, (i + 1) / SPINE_PANELS);
        const width = Math.hypot(b.x - a.x, b.z - a.z);
        const tilt = width > 1e-9 ? -Math.atan2(b.z - a.z, b.x - a.x) : 0;
        const start = shift(a.x * scale, 0, (a.z - z) * scale);
        const size = width ? width * scale + Math.min(.38, width * scale * .15) : 0;
        const band = frames[`spine${i}`] ??= [];
        band.push({ offset, transform: `${start} rotateY(${radians(tilt)}) scaleX(${round(size / 16)})` });
        a = b;
    }
}

export function createCoverView(cover, target, position, mobile) {
    if (![cover, target].every(box => box && [box.left, box.top, box.width, box.height].every(Number.isFinite)
        && box.width > 0 && box.height > 0)) return;
    const body = createCoverBody(position);
    const scale = cover.width / body.material.width;
    const frames = { scene: [], leaf: [], light: [], shade: [], cast: [], clasp: [], stem: [], rear: [], fore: [], foot: [], navigation: [] };
    return {
        cover, target, mobile, scale, frames, body, position,
        tabs: mobile ? null : coverTabs(target.width, target.height),
        thickness: body.section.board * scale, stack: body.section.left * scale,
        stem: claspPose(body, 0, 0).stem * scale, strap: body.material.strapGap * scale
    };
}

// 同一角度的手持画面和自动播放帧使用同一个投影，交还浏览器时无需换面或重测布局。
function projectCover({ cover, target, mobile, scale, frames, body, tabs }, { angle, flap }, offset) {
    const latch = claspPose(body, angle, flap);
    const camera = coverCamera(cover, target, angle, latch, mobile);
    if (!(camera.zoom > 0) || !Object.values(camera).every(Number.isFinite)) return;
    const pivot = coverHinge(body, angle);
    const light = coverLighting(angle);
    const lift = sin(angle);
    const z = coverPlane(body, angle);
    const eased = tabRelease(angle);
    const x = camera.x - cover.left;
    const y = camera.y - cover.top - cover.height / 2;
    frames.scene.push({ offset, transform: `${shift(x, y, 0)} ${cameraTransform(camera)}` });
    const axle = shift(pivot.x * scale, 0, (pivot.z - z) * scale);
    frames.leaf.push({ offset, transform: `${axle} rotateY(${radians(-angle)})` });
    frames.light.push({ offset, opacity: light.leather });
    frames.shade.push({ offset, opacity: light.lining });
    addSpineFrame(frames, body, angle, z, scale, offset);
    frames.cast.push({ offset, opacity: .55 * lift ** .8,
        transform: `scaleX(${light.cast}) skewY(${radians(Math.atan(light.reach))})` });
    const strap = strapTransform(latch, flap, scale);
    frames.clasp.push({ offset, transform: strap.clasp });
    frames.stem.push({ offset, transform: strap.stem });
    // 闭合时的斜投影逐渐转入摊开后的书肩。只有书口与地脚的投影宽度改变，后板固定在桌上。
    const edge = .5 + .5 * Math.cos(angle);
    const depth = body.section.closed * edge * scale;
    frames.rear.push({ offset, transform: shift(depth * BOOK.edgeX, depth * BOOK.edgeY, 0) });
    frames.fore.push({ offset, transform: `skewY(${foreAngle}) scaleX(${edge})` });
    frames.foot.push({ offset, transform: `skewX(${footAngle}) scaleY(${edge})` });
    // 桌面夹持点随纸芯回转，合书时燕尾仍从书口伸出。手机的实物签随书口出画，导航留在安全区。
    const held = 1 - eased;
    const navigation = mobile ? `translateY(${round(-held * 112)}%)`
        : `${shift(tabs.x * held, tabs.y * held, .2 - 8 * held)} `
            + `scale(${round(1 + (tabs.scaleX - 1) * held)}, ${round(1 + (tabs.scaleY - 1) * held)})`;
    frames.navigation.push({ offset, transform: navigation });
    return true;
}

export function paintCover(view, parts, pose) {
    for (const frames of Object.values(view.frames)) frames.length = 0;
    if (!projectCover(view, pose, 0)) return false;
    for (const [name, [frame]] of Object.entries(view.frames)) {
        if (!parts[name]) continue;
        const { style } = parts[name];
        if (frame.transform) style.transform = frame.transform;
        if (frame.opacity !== undefined) style.opacity = frame.opacity;
    }
    return true;
}

function sizeCover({ scene, board, stem }, motion) {
    const { cover } = motion;
    scene.style.setProperty('--board-width', px(cover.width));
    scene.style.setProperty('--board-depth', px(motion.thickness));
    scene.style.setProperty('--sheet-block', px(motion.stack));
    scene.style.setProperty('--strap-depth', px(motion.strap));
    stem.style.width = px(motion.stem);
    board.style.transform = `translateZ(${px(motion.thickness / 2)})`;
}

// 手指已抓住时先解扣，给纸面解码留出时间。两者只交接一次，未就绪绝不抬板。
export function liftClasp(parts, cover, position, mobile, playback, start) {
    const target = { ...cover, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight };
    const view = createCoverView(cover, target, position, mobile);
    if (!view) return;
    const state = coverState(view.body);
    sizeCover(parts, view);
    parts.scene.classList.add('book-transition-unfastening');
    let ready = false;
    const wake = createHandClock(playback, steps => {
        if (ready) {
            start(state);
            return true;
        }
        for (let i = 0; i < steps; i++) advanceClasp(view.body, state, true);
        if (steps) paintCover(view, parts, state);
        return !state.flapSpeed && state.flap > 0;
    });
    wake();
    return () => {
        if (ready) return;
        ready = true;
        wake();
    };
}

export function holdCover(view, parts, playback, hand, { closing, initial, chapters, ribbon, release, abort }) {
    const { body } = view;
    const state = initial ?? coverState(body, closing);
    const origin = state.angle;
    const targetAngle = coverGrip(view, hand, closing);
    const motion = { cover: true, from: 0, to: view.position };
    let steps = 0, quiet = 0;
    chapters?.step(state);

    function step() {
        const goal = targetAngle(hand.progress);
        const { angle, flap } = state;
        advanceCover(body, state, goal, { grip: hand.grip });
        const clothStill = chapters?.step(state) ?? true;
        const tailStill = ribbon?.step(state, motion) ?? true;
        steps++;
        quiet = angle === state.angle && flap === state.flap && !state.velocity && !state.flapSpeed
            && clothStill && tailStill ? quiet + 1 : 0;
        return quiet >= 3;
    }

    function paint() {
        if (!paintCover(view, parts, state)) return abort();
        chapters?.paint();
        ribbon?.paint();
    }

    paint();
    followHand(hand, playback, {
        step, paint,
        release() {
            // 封扣尚未让开时，短促的甩动仍应生效。一旦抬板，改用实际转角和角动量。
            const quick = steps < 15 && Math.abs(state.angle - origin) < .28;
            const complete = quick ? completesSwipe(hand) : fallsOpen(body, state, advanceCover) !== closing;
            release(!hand.cancelled && complete, state);
        }
    });
}

export function createCoverMotion(cover, target, { position = 0, closing = false, duration = 1180, initial, mobile = false } = {}) {
    const view = createCoverView(cover, target, position, mobile);
    if (!view) return;
    const track = solveCover(view.body, closing, duration, initial);
    if (!track) return;
    const poses = track.poses;
    // 合成器在相邻样本间插值。揭扣、过脊和接触保留完整步长，其余每两步送一帧。
    for (let i = 0; i < poses.length; i++) {
        const { angle, impulse, flapSpeed } = poses[i];
        if (i % 2 && !flapSpeed && !impulse && Math.abs(angle - PI / 2) > .1 && i < poses.length - 1) continue;
        if (!projectCover(view, poses[i], poses[i].time / track.duration)) return;
    }
    return { ...view, track };
}

// 各面只在动画开始时创建。过渡 DOM 由调用方统一移除，所有点按与键盘命中仍由真实书页承担。
export function createCoverScene(cover, bounds, tabs) {
    const scene = layer('scene');
    Object.assign(scene.style, {
        top: px(bounds.top), left: px(bounds.left), width: px(bounds.width), height: px(bounds.height)
    });
    if (bounds.strapLine) scene.style.setProperty('--strap-line', bounds.strapLine);
    const leaf = layer('leaf');
    const board = layer('board');
    const back = layer('back');
    const edge = layer('edge');
    const light = layer('light');
    const shade = layer('shade');
    const cast = layer('cast-shadow');
    const volume = layer('volume');
    const round = document.createElement('i');
    round.className = 'closed-book-round';
    const rear = document.createElement('i');
    rear.className = 'book-backboard';
    const fore = layer('fore');
    const foot = layer('foot');
    volume.append(rear, round, fore, foot);
    if (tabs) volume.append(tabs.cloneNode(true));
    const { mount, stem, clasp } = fastener(cover.querySelector('.closed-book-clasp'));
    if (clasp) clasp.style.transform = bounds.claspTransform || 'none';
    cover.append(light);
    back.append(shade);
    board.append(cover, edge, back);
    leaf.append(board);
    scene.append(volume, cast, leaf, mount);
    leaf.style.transform = 'none';
    board.style.transform = bounds.transform;
    return { scene, leaf, board, back, edge, light, shade, cast, rear, fore, foot, clasp, stem };
}

export function mountCoverPages(parts, motion, cover, target, book, lining, navigation) {
    const { scene, board, back } = parts;
    for (let i = 0; i < SPINE_PANELS; i++) {
        const panel = layer('spine');
        panel.style.setProperty('--spine-dark', spineTones[i]);
        panel.style.setProperty('--spine-bright', spineTones[i + 1]);
        if (i === SPINE_PANELS / 2) panel.style.borderRadius = '100% 0 0 100% / 2.9% 0 0 2.9%';
        parts[`spine${i}`] = panel;
        scene.append(panel);
    }
    sizeCover(parts, motion);

    // 这里换算的是两张已按阅读区排版的纸面纹理。实物封板、侧面及所有五金只接受同一刚体变换。
    const joint = motion.mobile ? 0 : halfJoint(target.width);
    const scale = cover.width / (target.width - joint);
    const sheet = `scale(${scale}, ${cover.height / target.height})`;
    // 两侧内衬分别包进半道折槽，外边仍与各自的包角和书口对齐。
    scene.style.setProperty('--joint-lip', px(joint * scale));
    const aperture = document.createElement('div');
    aperture.className = 'book-transition-window';
    Object.assign(aperture.style, { left: px(-joint * scale), width: px(target.width), height: px(target.height), transform: sheet });
    aperture.append(book);
    scene.append(aperture);
    if (lining) {
        lining.classList.add('book-transition-lining');
        Object.assign(lining.style, { width: px(target.width * 2), height: px(target.height), transform: sheet });
        const sleeve = document.createElement('div');
        sleeve.className = 'book-transition-sleeve';
        sleeve.append(lining);
        back.append(sleeve);
    }
    if (navigation && lining) {
        const brand = navigation.querySelector('.brand-lockup');
        if (brand) {
            const label = document.createElement('div');
            label.className = 'book-transition-label';
            label.style.transform = `translate3d(${px(cover.width)}, 0, ${px(-motion.thickness - motion.stack)}) rotateY(180deg) ${sheet}`;
            label.style.width = px(cover.width);
            label.style.transformOrigin = 'left top';
            label.style.height = px(target.height);
            label.append(brand);
            board.append(label);
        }
        const tabs = navigation.querySelector('.chapter-tabs');
        if (tabs) {
            const holder = document.createElement('div');
            holder.className = 'book-transition-tabs';
            Object.assign(holder.style, { left: px(-joint * scale), width: px(target.width), height: px(target.height), transform: sheet });
            alignBinding(scene, tabs, target);
            holder.append(tabs);
            scene.append(holder);
            parts.navigation = tabs;
        }
    } else if (navigation) {
        scene.parentElement.append(navigation);
        parts.navigation = navigation;
    }
    scene.classList.add('book-transition-moving');
}
