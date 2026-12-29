import { captureMobilePage, cloneTurningPage, createPaperSampler, isolateTransitionIds,
    prepareTransitionClone, restoreYearBookmarks } from './book-snapshot.mjs?v=2.2.20';
import { createClipFrames, createMobilePageCurlFrames, createPageCurlFrames, createStackFrames, createTabFrames,
    getCurlDimensions, mobileStripCuts, paperGrip, turnDepth, MOBILE_PAGE_PERSPECTIVE } from './page-curl.mjs?v=2.2.20';
import { advancePaper, paperState, releasedPaper } from './paper-model.mjs?v=2.2.20';
import { completesSwipe, fallsOpen, followHand } from './book-drag.mjs?v=2.2.20';
import { createPaperMesh, meshLayout, needsPaperBuffer, reservePaperBuffer, supportsPaperMesh } from './book-mesh.mjs?v=2.2.20';
import { mountTab, tabFace } from './bookmarks.mjs?v=2.2.20';

// 手持时沿同一分界线只投影当前姿态。松手交给同一组纸带继续播放，正文不随指针重排。
export function holdPaper(surface, paper, hand, playback, { chapters, ribbon, release, abort }) {
    const { geometry } = surface;
    const { backwards, cuts } = geometry;
    const reversed = Boolean(backwards && cuts);
    const state = paperState(reversed);
    const goal = paperGrip(paper, geometry, hand);
    const motion = { from: paper.from, to: paper.to, backwards };
    const held = { poses: [state] };
    let angle, bend, progress, target;

    // 多个物理步可能共用同一个指针位置。只在位置改变时细分投影反查。
    function gripTarget() {
        if (progress !== hand.progress) {
            progress = hand.progress;
            target = goal(progress);
        }
        return target;
    }

    function step() {
        advancePaper(paper, state, gripTarget(), { held: true });
        const tabsStill = chapters?.step(state) ?? true;
        const tailStill = ribbon?.step(state, motion) ?? true;
        return state.quiet === 3 && tabsStill && tailStill;
    }

    function draw(node, [key]) {
        if (key.transform != null) node.style.transform = key.transform;
        if (key.opacity != null) node.style.opacity = key.opacity;
    }

    function paint() {
        if (angle !== state.angle || bend !== state.bend) {
            angle = state.angle;
            bend = state.bend;
            const phase = reversed ? 1 - angle / Math.PI : angle / Math.PI;
            if (!surface.project(held, draw, false, phase)) return abort();
        }
        chapters?.paint();
        ribbon?.paint();
        return true;
    }

    chapters?.step(state);
    if (!paint()) return;
    // 旧的平页遮到首幅曲面绘制完成。期间只收集最新指针位置，快划松手也只交接一次。
    hand.wake = null;
    playback.prepare(() => {
        surface.reveal();
        if (hand.released) return release(completesSwipe(hand), state);
        followHand(hand, playback, {
            step, paint,
            release() {
                const free = releasedPaper(paper, state, gripTarget());
                const forward = fallsOpen(paper, free, advancePaper) !== reversed;
                release(!hand.cancelled && forward, state);
            }
        });
    }, false, surface.draw ? 'mesh' : 'paper');
}

// 曲面由多条纸带组成。只在已裁剪的内容中分离金属件，卡纸继续作为纸面纹理。
// 等待首帧时旧页仍可见，活动副本不能从这张旧页上提前拿走回形针。
function mountTurningClips(source, clips, { leaf, mounts, width, mobile, backwards, back }) {
    if (!clips.length) return source;
    const template = source.isConnected ? isolateTransitionIds(source.cloneNode(true)) : source;
    const anchors = template.querySelectorAll('.clipped-date');
    if (anchors.length !== clips.length) return source;
    anchors.forEach((slot, i) => {
        const { x, y, wire, height } = clips[i];
        const anchor = { x, y, wire, width, mobile, backwards, back };
        if (!(wire > 0) || !Number.isFinite(x + y + wire)) return;
        const date = slot.querySelector('.entry-date-chip');
        slot.replaceWith(date);
        if (y + wire * 1.6 <= 0 || y - wire * .5 >= height) return;
        // 背面的长脚只露出卡纸之外的一段。保留同一 SVG 的正反片，不再把金属丝切成纸条。
        const shank = document.createElement('span');
        shank.className = 'paperclip-shank';
        shank.append(slot.firstElementChild);
        slot.prepend(shank);
        slot.classList.add('paperclip-seat');
        const top = Math.max(-16, -y), bottom = Math.min(36, height - y);
        if (top > -16 || bottom < 36) {
            slot.style.clipPath = `polygon(-16px ${top}px, 26px ${top}px, 26px ${bottom}px, -16px ${bottom}px)`;
        }
        leaf.append(slot);
        mounts.push({ slot, anchor });
    });
    return template;
}

// 同一组裁剪后的纸面保留到落页。折返时重算安装点的切平面，不再读取布局或复制正文。
function projectClips(mounts, frames, apply) {
    for (const { slot, anchor } of mounts) apply(slot, createClipFrames(frames, anchor));
}

// 两条路径共用一份经过裁剪的语义副本。浏览器能直接绘制 HTML 时，只贴一次正反两面，
// 图集与正文分离，滚动位置在浏览器首次绘制前恢复。长文只占用视口高度。
function mountMesh(host, geometry, faces, mounts, abort) {
    const layout = meshLayout(geometry, mounts.length);
    if (!layout || !Number.isFinite(geometry.perspective) || !supportsPaperMesh()) return;
    const { height, cuts } = geometry;
    const atlas = document.createElement('div');
    atlas.className = 'book-page-atlas';
    const images = [];
    for (let side = 0; side < 2; side++) {
        const part = document.createElement('div');
        part.className = side ? 'book-curl-back' : 'book-curl-front';
        part.style.height = `${height}px`;
        const surface = document.createElement('div');
        surface.className = cuts ? (side ? 'mobile-page-back' : 'mobile-page-front') : 'book-curl-surface';
        if (faces[side]) {
            const { page, scroll, years } = faces[side];
            const image = page.isConnected ? isolateTransitionIds(page.cloneNode(true)) : page;
            image.classList.remove('book-turn-starting');
            if (!cuts) image.style.width = `${faces[side].width}px`;
            surface.append(image);
            // 纸带按原副本上的相纸坐标裁剪，不可用图集克隆覆盖它。
            images.push({ image, scroll, years });
        }
        part.append(surface);
        atlas.append(part);
    }
    mounts.forEach(({ slot }, i) => {
        const { x, y } = layout.tiles[i];
        slot.style.left = `${x}px`;
        slot.style.top = `${y}px`;
        atlas.append(slot);
    });
    for (const { tab, x, y, back } of layout.fabrics) {
        const face = tabFace(atlas, tab, back);
        Object.assign(face.style, { left: `${x}px`, top: `${y}px` });
    }
    const mesh = createPaperMesh(host, layout, atlas, mounts.map(item => item.anchor), abort);
    return {
        ...mesh,
        prepare(ready, submitted) {
            mesh.prepare(ready, submitted);
            for (const { image, scroll, years } of images) {
                if (scroll) image.scrollTop = scroll;
                restoreYearBookmarks(image, years);
            }
        }
    };
}

// 浏览器在合成帧间插值矩阵，曲面越脊时和求解器的连续姿态略有差异。
// 只在反向的这一刻成批读回可见变换。后续姿态与速度仍按原物理步求解。
export function readPaperProjection(animations) {
    const displayed = new Map();
    for (const animation of animations) {
        const node = animation.effect?.target;
        if (!node || !node.matches('.book-curl-strip, .book-curl-surface, .mobile-page-strip, .paperclip-seat, .binding-tab')) continue;
        const transform = getComputedStyle(node).transform;
        if (transform && transform !== 'none') displayed.set(node, transform);
    }
    return displayed;
}

const stripPose = ({ offset, transform }) => ({ offset, transform });

function opacityAt(keys, phase) {
    const i = keys.findIndex(key => (key.offset ?? (key === keys[0] ? 0 : 1)) >= phase);
    const a = keys[i - 1], b = keys[i];
    if (!a || !b) return (b || keys.at(-1)).opacity;
    const start = a.offset ?? 0;
    return a.opacity + (b.opacity - a.opacity) * (phase - start) / ((b.offset ?? 1) - start);
}

// 页角独立于纸面。首次朝相反方向淡入淡出，中途折返仅从当前可见度接续。
function pageControls(node, source) {
    const fade = [{ opacity: 1 }, { opacity: 0, offset: .16 }, { opacity: 0 }];
    let keys, reverse;
    return (apply, returning, phase, held) => {
        if (held) {
            const progress = source ? phase : 1 - phase;
            keys = [{ opacity: Math.max(0, 1 - progress / .16) }];
            reverse = false;
            apply(node, keys);
            return;
        }
        if (phase == null) keys = fade;
        else {
            const opacity = opacityAt(keys, reverse ? 1 - phase : phase);
            keys = [{ opacity }, { opacity: 0, offset: .16 }, { opacity: 0, offset: .84 },
                { opacity: Number(source === returning) }];
        }
        reverse = phase == null && !source;
        apply(node, keys, reverse ? 'reverse' : 'normal');
    };
}

// 交接只作用在已经投影好的画面。原页就在最上方时不向目标页淡出。
// 已开始交接时从当前覆盖量接回，避免换向瞬间闪出整张底页。
function handoff(start, end) {
    let keys;
    return (target, apply, returning, phase) => {
        const opacity = keys && phase != null ? opacityAt(keys, phase) : 1;
        keys = [{ opacity, offset: 0 }];
        if (opacity < 1) keys.push({ opacity: 1, offset: .12 });
        if (end < 1) keys.push({ opacity: 1, offset: .72 });
        keys.push({ opacity: 1, offset: start }, { opacity: Number(returning), offset: end });
        if (end < 1) keys.push({ opacity: Number(returning), offset: 1 });
        apply(target, keys, 'normal');
        return keys;
    };
}

// 只有 CSS 纸带会逐条复制正文。厚纸叠弯曲较小，连续翻动的双面纸和复杂页面也限制副本数量。
function cssStripCount(count, paper, faces, consecutive = false) {
    if (count <= 12 || paper.layers >= 12 || consecutive) return 12;
    const nodes = faces.reduce((sum, page) => sum + page.querySelectorAll('*').length, 0);
    return count * nodes > 1700 ? 12 : count;
}

// 先在可见纸面卷起外缘。它不属于正背图集，也不复制正文或跟随长页滚动。
function liftCorner(host, backwards) {
    const corner = document.createElement('div');
    corner.className = 'book-turn-lift';
    if (backwards) corner.classList.add('from-left');
    corner.setAttribute('aria-hidden', 'true');
    host.append(corner);
    return corner;
}

export function mountMobileTurn(refs, renderFn, { paper, backwards, pixelRatio, overlap, previousYearScroll, getYearBookmarksScrollLeft, stripCount }) {
    const bounds = refs.spread.getBoundingClientRect();
    const top = Math.max(0, bounds.top, refs.spine?.getBoundingClientRect().bottom || 0);
    const clips = [];
    const capture = moving => captureMobilePage(refs.spread, bounds, top, moving ? clips : null);
    // 固定页角独立于滚动纸面，各保留一份装饰副本，避免起落时突然露出下面的正文。
    const captureControls = () => refs.pageTurns && !refs.pageTurns.hidden
        ? prepareTransitionClone(refs.pageTurns, 'mobile-page-controls') : null;
    const oldControls = captureControls();
    const oldPage = capture(!backwards);
    const wasInert = refs.spread.inert;
    renderFn();
    refs.spread.inert = true;
    // 前进卷起旧页，返回从左侧展开新页；旧页在新页落稳前保留在下面。
    const viewport = document.createElement('div');
    viewport.className = 'mobile-page-transition';
    viewport.setAttribute('aria-hidden', 'true');
    viewport.inert = true;
    viewport.classList.add(backwards ? 'mobile-page-backwards' : 'mobile-page-forwards');
    Object.assign(viewport.style, { left: `${bounds.left}px`, width: `${bounds.width}px`, top: `${top}px`,
        perspective: `${MOBILE_PAGE_PERSPECTIVE}px` });
    const leaf = document.createElement('div');
    leaf.className = 'mobile-page-leaf';
    leaf.style.transformOrigin = 'left center';
    const shadow = document.createElement('div');
    shadow.className = 'mobile-page-shadow';
    if (backwards) viewport.append(oldPage);
    viewport.append(shadow, leaf);
    // 回翻时原页本就在新叶下面。准备期只提升它的层级，交接后复用为底页。
    const startingPage = backwards ? oldPage : isolateTransitionIds(oldPage.cloneNode(true));
    startingPage.classList.add('mobile-page-starting');
    if (!backwards) viewport.append(startingPage);
    if (oldControls) viewport.append(oldControls);
    // 过渡层在导航下方，只对可见纸面分段变形，不变换长正文或固定夹层。
    refs.shell.append(viewport);
    restoreYearBookmarks(viewport, previousYearScroll);
    const count = stripCount(bounds.width);
    const cuts = mobileStripCuts(bounds.width, count, pixelRatio);
    const mounts = [], strips = [];
    const fadePage = handoff(.88, 1);
    const controls = [];

    const geometry = { width: bounds.width, height: Math.max(0, window.innerHeight - top), count, cuts,
        depth: turnDepth(paper, bounds.width), backwards, perspective: MOBILE_PAGE_PERSPECTIVE };
    const edges = refs.spread.parentElement?.querySelectorAll?.('.book-page-stack');
    let mesh, corner, newControls;

    function prepare(ready, abort, submitted) {
        const page = backwards ? capture(true) : oldPage;
        const yearScroll = backwards ? getYearBookmarksScrollLeft() : previousYearScroll;
        const face = mountTurningClips(page, clips, { leaf, mounts, width: bounds.width, mobile: true });
        mesh = mountMesh(leaf, geometry, [{ page: face, years: yearScroll }], mounts, abort);
        if (!mesh) {
            geometry.count = cssStripCount(count, paper, [face]);
            if (geometry.count !== count) geometry.cuts = mobileStripCuts(bounds.width, geometry.count, pixelRatio);
            buildStrips(face, yearScroll);
        }
        newControls = captureControls();
        if (oldControls) controls.push(pageControls(oldControls, true));
        if (newControls) {
            viewport.append(newControls);
            controls.push(pageControls(newControls, false));
        }
        if (mesh) mesh.prepare(ready, submitted);
        else ready(true);
    }

    function buildStrips(face, yearScroll) {
        const { count, cuts } = geometry;
        const sample = createPaperSampler(face);
        if (geometry.depth) leaf.style.setProperty('--turn-depth', `${geometry.depth}px`);
        for (let i = 0; i < count; i++) {
            const start = cuts[i], stripWidth = cuts[i + 1] - start;
            const strip = document.createElement('div');
            strip.className = 'mobile-page-strip';
            strip.style.width = `${stripWidth + overlap}px`;
            const front = document.createElement('div');
            front.className = 'mobile-page-front';
            const copy = sample(start, stripWidth + overlap);
            copy.style.transform = `translateX(${-start}px)`;
            const shade = document.createElement('div');
            shade.className = 'mobile-page-shade';
            const back = document.createElement('div');
            back.className = 'mobile-page-back';
            front.append(copy, shade);
            strip.append(front, back);
            if (geometry.depth && i === count - 1) strip.append(turningEdge(stripWidth));
            leaf.append(strip);
            strips.push({ strip, shade });
        }
        restoreYearBookmarks(leaf, yearScroll);
    }

    function project(track, apply, returning, phase) {
        const frames = createMobilePageCurlFrames(bounds.width, geometry.count, pixelRatio, track, geometry.cuts, Boolean(mesh), geometry.depth);
        if (!frames.length) return false;
        if (mesh) mesh.project(frames, backwards && phase == null ? 1 : 0);
        else {
            projectClips(mounts, frames, apply);
            frames.forEach((keys, index) => {
                const { strip, shade } = strips[index];
                apply(strip, keys.map(stripPose));
                apply(shade, keys.map(frame => frame.light));
            });
        }
        apply(shadow, frames[0].map(frame => frame.shadow));
        if (paper.from !== paper.to) edges?.forEach(stack => {
            const side = stack.classList.contains('book-page-stack-left') ? 'left' : 'right';
            apply(stack, createStackFrames(track, paper, side, geometry));
        });
        const held = track.poses.length === 1;
        controls.forEach(update => update(apply, returning, phase, held));
        if (backwards && !held) fadePage(oldPage, apply, returning, phase);
        return true;
    }

    return {
        prepare, project, geometry, needsPaperBuffer,
        lift() { corner = liftCorner(viewport, backwards); },
        finishFlat(animations, duration) {
            // 只翻动裁剪到视口的旧页，长文不创建与正文等高的合成层。
            mesh?.clear();
            corner?.remove();
            newControls?.remove();
            viewport.style.transformOrigin = backwards ? 'right center' : 'left center';
            const perspective = 'perspective(' + MOBILE_PAGE_PERSPECTIVE + 'px) ';
            animations.push(viewport.animate([
                { transform: perspective + 'rotateY(0deg)' },
                { transform: perspective + (backwards ? 'rotateY(90deg)' : 'rotateY(-90deg)') }
            ], { duration, fill: 'both', easing: 'ease-in-out' }));
        },
        get draw() { return mesh?.draw; },
        reveal() {
            corner?.remove();
            if (backwards) startingPage.classList.remove('mobile-page-starting');
            else startingPage.remove();
        },
        clear() {
            mesh?.clear();
            viewport.remove();
            refs.spread.inert = wasInert;
        }
    };
}

// 同一摞只需要一个书口。天头和地脚由每段纸带的两条短边拼合。
function turningEdge(width) {
    const edge = document.createElement('i');
    edge.className = 'turning-fore-edge';
    edge.style.left = `${width}px`;
    return edge;
}

// 纸层的十余道细线和毛边只栅格化一次。以外书口为定点伸缩，内缘仍随纸折移动。
// 厚叠的落影变化明显，单独混合起止两幅阴影，避免逐帧重画模糊和整张纸。
function mountStack({ stack, side, width }, paper, span) {
    const left = side === 'left';
    const fill = position => (left ? position : paper.fitted.sheets - position) / paper.fitted.sheets;
    const start = fill(paper.from), end = fill(paper.to);
    const shadows = [];
    if (Math.abs(end - start) * span >= 1) {
        for (const value of [start, end]) {
            const shadow = stack.cloneNode(false);
            shadow.classList.add('book-stack-cast');
            shadow.style.setProperty('--fill', value);
            shadow.style.width = `${width}px`;
            stack.before(shadow);
            shadows.push(shadow);
        }
        stack.classList.add('book-stack-moving');
    }
    return {
        side,
        project(keys, apply) {
            const poses = keys.map(({ offset, '--fill': value }) => {
                // 变换原点在装订侧，补回宽度差，保持外侧投影与静止样式一致。
                const delta = (value - start) * span;
                const x = `calc(var(--stack-x) * ${value} + ${left ? delta : -delta}px)`;
                const y = `calc(1 + var(--stack-stretch) * ${value})`;
                return { offset, transform: `translateX(${x}) scale(${1 + delta / width}, ${y})` };
            });
            apply(stack, poses);
            shadows.forEach((shadow, i) => apply(shadow, poses.map((pose, index) => {
                const t = (keys[index]['--fill'] - start) / (end - start);
                return { ...pose, opacity: i ? t : 1 - t };
            })));
        },
        clear() {
            for (const shadow of shadows) shadow.remove();
            stack.classList.remove('book-stack-moving');
            stack.style.transform = '';
        }
    };
}

// 桌面显卡准备失败后，五秒内的连翻直接用纸带。手机的画布策略独立。
let desktopMeshRetryAt = 0;

export function mountDesktopTurn(refs, renderFn, { paper, backwards, overlap, chapters, gripY, consecutive, previousYearScroll, getYearBookmarksScrollLeft, stripCount }) {
    const turningPage = backwards ? refs.leftPage : refs.rightPage;
    const restingPage = backwards ? refs.rightPage : refs.leftPage;
    const bounds = turningPage.getBoundingClientRect();
    const { width, height } = bounds;
    const rest = restingPage.getBoundingClientRect();
    const book = refs.spread.parentElement;
    const span = book ? book.getBoundingClientRect().height * paper.fitted.paper * paper.fitted.sheets / paper.fitted.height : 0;
    const stackSizes = paper.from === paper.to ? [] : Array.from(book?.querySelectorAll?.('.book-page-stack') ?? [], stack => ({
        stack, side: stack.classList.contains('book-page-stack-left') ? 'left' : 'right',
        width: stack.getBoundingClientRect().width
    }));
    const tabs = chapters?.attachments(backwards ? rest : bounds) ?? [];
    const shellBounds = tabs.length ? refs.shell.getBoundingClientRect() : null;
    const direction = backwards ? 'turn-back' : 'turn-forward';
    const depth = turnDepth(paper, width);
    const corner = depth ? getComputedStyle(turningPage)[backwards ? 'borderTopLeftRadius' : 'borderTopRightRadius'] : undefined;
    const dimensions = getCurlDimensions(width, height, depth, gripY, corner);
    const pageInert = [refs.leftPage.inert, refs.rightPage.inert];
    const frontClips = [], backClips = [];
    const front = cloneTurningPage(turningPage, frontClips);
    const resting = cloneTurningPage(restingPage);
    const frontScroll = turningPage.scrollTop;
    const restingScroll = restingPage.scrollTop;
    renderFn();
    const reversePage = backwards ? refs.rightPage : refs.leftPage;
    // 原页按出发时的纸幅保留，底下的正文一次排到目标纸折。翻动期间只移动投影，不反复排版。
    const reverseWidth = reversePage.getBoundingClientRect().width;
    const travel = (backwards ? -1 : 1) * (reverseWidth - rest.width);
    const targetLeft = backwards ? width + travel : reverseWidth;
    refs.spread.style.gridTemplateColumns = `${targetLeft}px minmax(0, 1fr)`;
    front.style.width = `${width}px`;
    resting.style.width = `${rest.width}px`;
    const leaf = document.createElement('div');
    leaf.className = 'book-turn-leaf';
    leaf.setAttribute('aria-hidden', 'true');
    leaf.inert = true;
    // 透明度会让子层在参与深度排序之前扁平化。等纸带与五金一起投影后才交接真实纸面。
    const projection = document.createElement('div');
    projection.className = 'book-turn-projection';
    projection.inert = true;
    projection.setAttribute('aria-hidden', 'true');
    projection.append(leaf);
    resting.classList.add('book-turn-resting');
    const shadow = document.createElement('div');
    shadow.className = 'book-turn-shadow';
    shadow.style.width = projection.style.width = `${2 * width}px`;
    shadow.style.left = `${backwards ? 0 : rest.width - width}px`;
    refs.spread.classList.add('book-turn-preparing');
    front.classList.add('book-turn-starting');
    refs.spread.append(resting, shadow, front);
    // 书签导航在整本笔记之上。换边时只把翻动的纸和布签提到导航前方，原生链接仍留在书边。
    if (shellBounds) {
        projection.classList.add(direction);
        projection.style.left = `${bounds.left - shellBounds.left - (backwards ? 0 : width)}px`;
        projection.style.top = `${bounds.top - shellBounds.top}px`;
        projection.style.height = `${height}px`;
        refs.shell.append(projection);
    } else {
        projection.style.left = shadow.style.left;
        refs.spread.append(projection);
    }
    refs.leftPage.inert = true;
    refs.rightPage.inert = true;
    if (restingScroll) resting.scrollTop = restingScroll;
    if (frontScroll) front.scrollTop = frontScroll;
    restoreYearBookmarks(front, previousYearScroll);
    restoreYearBookmarks(resting, previousYearScroll);
    refs.spread.classList.add(direction);
    const count = stripCount(width);
    const maxSheet = Math.ceil(Math.max(width, (width + rest.width + span) / 2));
    const geometry = { width, height, count, backwards, dimensions, depth, tabs, reverseWidth, travel, maxSheet };
    const tryMesh = performance.now() >= desktopMeshRetryAt;
    let mesh, lift, snapshots, edgesAttached = false;
    const mounts = [], strips = [], edges = [];
    const stacks = [];
    const seam = refs.spread.querySelector?.('.book-binding');
    const trims = [];
    const fadeRest = handoff(.9, .96);
    const fadePaper = handoff(.92, 1);
    const ambient = document.createElement('div');
    const contact = document.createElement('div');

    function reserve() {
        const style = getComputedStyle(refs.spread);
        geometry.perspective = parseFloat(style.perspective) || Infinity;
        if (shellBounds) {
            projection.style.perspective = style.perspective;
            for (const name of ['--joint-half', '--book-left-radius', '--book-right-radius']) {
                projection.style.setProperty(name, style.getPropertyValue(name));
            }
        }
        if (tryMesh && Number.isFinite(geometry.perspective)) reservePaperBuffer(geometry);
    }

    function captureFaces() {
        const back = cloneTurningPage(reversePage, backClips);
        // 只把纸背的取样坐标换算到正面纸幅。落页时投影会还原比例，文字和回形针仍落在原位置。
        const ratio = width / reverseWidth;
        if (ratio !== 1) {
            back.style.transformOrigin = 'left top';
            back.style.scale = `${ratio} 1`;
            for (const clip of backClips) clip.x *= ratio;
        }
        const binding = { leaf, mounts, width, backwards };
        return [
            { page: mountTurningClips(front, frontClips, binding), width, scroll: frontScroll, years: previousYearScroll },
            { page: mountTurningClips(back, backClips, { ...binding, back: true }), width: reverseWidth,
                scroll: reversePage.scrollTop, years: getYearBookmarksScrollLeft() }
        ];
    }

    function prepare(ready, abort, submitted) {
        snapshots = captureFaces();
        if (tryMesh) mesh = mountMesh(projection, geometry, snapshots, mounts, abort);
        if (mesh) return mesh.prepare(ready, submitted);
        buildStrips(snapshots);
        ready(true);
    }

    // 图集已拿走回形针并改写其定位。退回纸带时将它们装回纸面，复用同一份正反面和滚动位置。
    function useStrips() {
        if (mesh) {
            desktopMeshRetryAt = performance.now() + 5000;
            mesh.clear();
            mesh = null;
            for (const { slot } of mounts) {
                slot.style.left = slot.style.top = '';
                leaf.append(slot);
            }
        }
        buildStrips(snapshots ?? captureFaces());
    }

    function buildStrips(pages) {
        snapshots = null;
        geometry.count = cssStripCount(count, paper, pages.map(face => face.page), consecutive);
        for (const tab of tabs) tab.node = mountTab(leaf, tab);
        const yearScroll = backwards ? previousYearScroll : pages[1].years;
        const { extent, stripHeight, lightWidth, lightHeight, sampleBounds } = dimensions;
        const stripWidth = extent / geometry.count;
        const surfaces = [];
        const faces = pages.map(({ page }) => createPaperSampler(page));
        leaf.style.setProperty('--curl-page-width', `${width}px`);
        if (depth) {
            leaf.style.setProperty('--turn-depth', `${depth}px`);
            leaf.style.setProperty('--edge-inset', `${dimensions.edgeInset(width)}px`);
            leaf.classList.add('turning-bundle');
        }
        for (let index = 0; index < geometry.count; index++) {
            const strip = document.createElement('div');
            strip.className = 'book-curl-strip';
            const last = index === geometry.count - 1;
            strip.style.width = `${stripWidth + (depth && last ? 0 : overlap)}px`;
            strip.style.height = `${stripHeight}px`;
            if (depth) {
                const start = dimensions.edgeInset(index * stripWidth);
                const end = dimensions.edgeInset(last ? width : (index + 1) * stripWidth);
                strip.style.setProperty('--cut-start', `${start}px`);
                strip.style.setProperty('--cut-angle', `${Math.atan2(end - start, stripWidth)}rad`);
            }
            const sides = [];
            faces.forEach((samplePage, side) => {
                const face = document.createElement('div');
                face.className = `book-curl-face${side ? ' book-curl-back' : ' book-curl-front'}`;
                const surface = document.createElement('div');
                surface.className = 'book-curl-surface';
                // 移动取样窗口，正文、纸边和光带仍按整页宽度排版，共用原来的旋转中心。
                const sample = sampleBounds(index * stripWidth, (index + 1) * stripWidth + overlap, side ? !backwards : backwards);
                surface.style.setProperty('--curl-inset', `${-sample.left}px`);
                surface.style.left = `${sample.left}px`;
                surface.style.width = `${sample.width}px`;
                surface.style.height = `${height}px`;
                const pageWidth = pages[side].width;
                const copy = samplePage(sample.left * pageWidth / width, sample.width * pageWidth / width);
                copy.classList.remove('book-turn-starting');
                copy.style.width = `${pageWidth}px`;
                copy.style.height = `${height}px`;
                const shade = document.createElement('div');
                shade.className = 'book-curl-shade';
                shade.style.width = `${lightWidth}px`;
                shade.style.height = `${lightHeight}px`;
                surface.append(copy, shade);
                face.append(surface);
                strip.append(face);
                const scroll = pages[side].scroll;
                if (scroll) surfaces.push({ copy, scroll });
                sides.push({ surface, shade });
            });
            if (depth && last) strip.append(turningEdge(stripWidth));
            leaf.append(strip);
            strips.push({ strip, sides });
        }
        surfaces.forEach(({ copy, scroll }) => { copy.scrollTop = scroll; });
        restoreYearBookmarks(leaf, yearScroll);
    }

    function attachEdges() {
        const { stripHeight } = dimensions;
        contact.className = 'book-curl-contact';
        contact.style.height = `${stripHeight}px`;
        ambient.className = 'book-curl-ambient';
        ambient.style.height = contact.style.height;
        shadow.append(ambient, contact);
        if (travel && seam) {
            const widths = backwards ? [width, rest.width] : [rest.width, width];
            for (const [index, side] of ['left', 'right'].entries()) {
                const trim = document.createElement('span');
                trim.className = 'book-turn-trim-' + side;
                trim.setAttribute('aria-hidden', 'true');
                refs.spread.append(trim);
                trims.push({ trim, width: widths[index], direction: index ? -1 : 1 });
            }
            refs.spread.classList.add('book-turn-trimmed');
        }
        if (travel || reverseWidth !== width) edges.push([[projection, shadow], 'projection']);
        if (paper.from !== paper.to) {
            const bands = book?.querySelectorAll?.('.book-endbands, .book-fold');
            if (bands?.length) edges.push([bands, 'endbands']);
            for (const size of stackSizes) {
                if (size.width > 0) stacks.push(mountStack(size, paper, span));
            }
        }
    }

    function projectStrips(frames, apply) {
        projectClips(mounts, frames, apply);
        for (const tab of tabs) apply(tab.node, createTabFrames(frames, geometry, tab));
        // 光带按整张纸的坐标移动，同一面的各段共享关键帧。
        const lights = ['frontLight', 'backLight'].map(name => frames[0].map(frame => ({
            offset: frame.offset, transform: frame[name], opacity: frame.intensity
        })));
        frames.forEach((keys, index) => {
            const { strip, sides } = strips[index];
            sides.forEach(({ surface, shade }, side) => {
                // 厚叠的折线始终平行书脊。每段仅外层曲面转动，两面的文字取样位置固定。
                if (depth) surface.style.transform = side ? keys[0].back : keys[0].front;
                else apply(surface, keys.map(frame => ({ offset: frame.offset, transform: side ? frame.back : frame.front })));
                apply(shade, lights[side]);
            });
            apply(strip, keys.map(stripPose));
        });
    }

    function project(track, apply, returning, phase) {
        const frames = createPageCurlFrames(width, height, backwards, geometry.count, track, Boolean(mesh), depth, dimensions);
        if (!frames.length) return false;
        // 上传图集时保留静止的页肩和完整落影。开始投影才交接，提前取消也不用建这些层。
        if (!edgesAttached) {
            attachEdges();
            edgesAttached = true;
        }
        // 手持时的 phase 是纸张角度，不能当作落页时间。即使拖到底，两层也要保持不透明以便折返。
        const held = track.poses.length === 1;
        if (!held) fadeRest(resting, apply, returning, phase);
        if (mesh) mesh.project(frames, 0);
        else projectStrips(frames, apply);
        apply(ambient, frames[0].map(frame => frame.ambient));
        apply(contact, frames[0].map(frame => frame.contact));
        const fade = !held && fadePaper(projection, apply, returning, phase);
        // 只在落页交接时露出原生链接，等待期间和折返时不重建布面。
        if (fade && tabs.length) {
            const ink = fade.map(({ offset, opacity }) => ({ offset, opacity: 1 - opacity }));
            for (const { link } of chapters.carried) apply(link, ink);
        }
        for (const [nodes, side] of edges) {
            const keys = createStackFrames(track, paper, side, geometry);
            for (const node of nodes) apply(node, keys);
        }
        if (trims.length) {
            const fold = createStackFrames(track, paper, 'fold', geometry);
            apply(seam, fold.map(key => ({ offset: key.offset, transform: `translateX(${key['--turn-shift']})` })));
            for (const { trim, width, direction } of trims) {
                apply(trim, fold.map(key => ({
                    offset: key.offset, transform: `scaleX(${1 + direction * parseFloat(key['--turn-shift']) / width})`
                })));
            }
        }
        for (const stack of stacks) stack.project(createStackFrames(track, paper, stack.side, geometry), apply);
        return true;
    }

    return {
        reserve, prepare, project, geometry, useStrips,
        needsPaperBuffer: () => tryMesh && needsPaperBuffer(),
        lift() { lift = liftCorner(refs.spread, backwards); },
        get draw() { return mesh?.draw; },
        reveal() {
            lift?.remove();
            refs.spread.classList.remove('book-turn-preparing');
            chapters?.reveal();
            front.remove();
        },
        clear() {
            mesh?.clear();
            lift?.remove();
            refs.spread.style.gridTemplateColumns = '';
            for (const stack of stacks) stack.clear();
            for (const { trim } of trims) trim.remove();
            if (trims.length) {
                refs.spread.classList.remove('book-turn-trimmed');
                seam.style.transform = '';
            }
            leaf.remove();
            projection.remove();
            front.remove();
            resting.remove();
            shadow.remove();
            [refs.leftPage.inert, refs.rightPage.inert] = pageInert;
        }
    };
}
