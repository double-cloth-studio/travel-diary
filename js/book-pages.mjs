import { captureMobilePage, cloneTurningPage, createPaperSampler, isolateTransitionIds,
    prepareTransitionClone, restoreYearBookmarks } from './book-snapshot.mjs?v=2.1.159';
import { createClipFrames, createMobilePageCurlFrames, createPageCurlFrames, createStackFrames,
    getCurlDimensions, mobileStripCuts, paperGrip, MOBILE_PAGE_PERSPECTIVE } from './page-curl.mjs?v=2.1.159';
import { advancePaper, paperState, releasedPaper } from './paper-model.mjs?v=2.1.159';
import { fallsOpen, followHand } from './book-drag.mjs?v=2.1.159';

// 手持时沿同一分界线只投影当前姿态。松手交给同一组纸带继续播放，正文不随指针重排。
export function holdPaper(surface, paper, hand, playback, { chapters, ribbon, release, abort }) {
    const { geometry } = surface;
    const { backwards, cuts } = geometry;
    const reversed = Boolean(backwards && cuts);
    const state = paperState(reversed);
    const goal = paperGrip(paper, geometry, hand);
    const motion = { from: paper.from, to: paper.to, backwards };
    const held = { poses: [state] };
    let angle, bend;

    function step() {
        advancePaper(paper, state, goal(hand.progress), { held: true });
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
    surface.reveal();
    followHand(hand, playback, {
        step, paint,
        release() {
            const free = releasedPaper(paper, state, goal(hand.progress));
            const forward = fallsOpen(paper, free, advancePaper) !== reversed;
            release(!hand.cancelled && forward, state);
        }
    });
}

// 曲面由多条纸带组成。只在已裁剪的内容中分离金属件，卡纸继续作为纸面纹理。
// 等待首帧时旧页仍可见，活动副本不能从这张旧页上提前拿走回形针。
function mountTurningClips(source, clips, { leaf, frames, mounts, width, mobile, backwards, back }) {
    if (!clips.length) return source;
    const template = source.isConnected ? source.cloneNode(true) : source;
    const anchors = template.querySelectorAll('.clipped-date');
    if (anchors.length !== clips.length) return source;
    anchors.forEach((slot, i) => {
        const { x, y, wire, height } = clips[i];
        const anchor = { x, y, wire, width, mobile, backwards, back };
        const keys = createClipFrames(frames, anchor);
        if (!keys.length) return;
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
        mounts.push({ slot, anchor, keys });
    });
    return template;
}

// 同一组裁剪后的纸面保留到落页。折返时重算安装点的切平面，不再读取布局或复制正文。
function projectClips(mounts, frames, apply) {
    for (const item of mounts) {
        apply(item.slot, item.keys || createClipFrames(frames, item.anchor));
        item.keys = null;
    }
}

// 浏览器在合成帧间插值矩阵，曲面越脊时和求解器的连续姿态略有差异。
// 只在反向的这一刻成批读回可见变换。后续姿态与速度仍按原物理步求解。
export function readPaperProjection(animations) {
    const displayed = new Map();
    for (const animation of animations) {
        const node = animation.effect?.target;
        if (!node || !node.matches('.book-curl-strip, .book-curl-surface, .mobile-page-strip, .paperclip-seat')) continue;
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
    };
}

export function mountMobileTurn(refs, renderFn, { backwards, pixelRatio, overlap, previousYearScroll, getYearBookmarksScrollLeft, stripCount }) {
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
    const startingPage = isolateTransitionIds(oldPage.cloneNode(true));
    startingPage.classList.add('mobile-page-starting');
    viewport.append(startingPage);
    if (oldControls) viewport.append(oldControls);
    // 过渡层在导航下方，只对可见纸面分段变形，不变换长正文或固定夹层。
    refs.shell.append(viewport);
    restoreYearBookmarks(viewport, previousYearScroll);
    const count = stripCount(bounds.width);
    const cuts = mobileStripCuts(bounds.width, count, pixelRatio);
    const mounts = [], strips = [];
    const fadePage = handoff(.88, 1);
    const controls = [];

    function build(frames) {
        const page = backwards ? capture(true) : oldPage;
        const yearScroll = backwards ? getYearBookmarksScrollLeft() : previousYearScroll;
        const sample = createPaperSampler(mountTurningClips(page, clips, { leaf, frames, mounts, width: bounds.width, mobile: true }));
        frames.forEach((_, i) => {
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
            leaf.append(strip);
            strips.push({ strip, shade });
        });
        restoreYearBookmarks(leaf, yearScroll);
        const newControls = captureControls();
        if (oldControls) controls.push(pageControls(oldControls, true));
        if (newControls) {
            viewport.append(newControls);
            controls.push(pageControls(newControls, false));
        }
    }

    function project(track, apply, returning, phase) {
        const frames = createMobilePageCurlFrames(bounds.width, count, pixelRatio, track, cuts);
        if (!frames.length) return false;
        if (!strips.length) build(frames);
        projectClips(mounts, frames, apply);
        frames.forEach((keys, index) => {
            const { strip, shade } = strips[index];
            apply(strip, keys.map(stripPose));
            apply(shade, keys.map(frame => frame.light));
        });
        apply(shadow, frames[0].map(frame => frame.shadow));
        controls.forEach(update => update(apply, returning, phase, track.poses.length === 1));
        if (backwards) fadePage(oldPage, apply, returning, phase);
        return true;
    }

    return {
        project,
        geometry: { width: bounds.width, height: bounds.height, count, cuts, backwards, perspective: MOBILE_PAGE_PERSPECTIVE },
        reveal: () => startingPage.remove(),
        clear() {
            viewport.remove();
            refs.spread.inert = wasInert;
        }
    };
}

export function mountDesktopTurn(refs, renderFn, { paper, backwards, overlap, previousYearScroll, getYearBookmarksScrollLeft, stripCount, held }) {
    const turningPage = backwards ? refs.leftPage : refs.rightPage;
    const restingPage = backwards ? refs.rightPage : refs.leftPage;
    const { width, height } = turningPage.getBoundingClientRect();
    const perspective = held ? parseFloat(getComputedStyle(refs.spread).perspective) || Infinity : Infinity;
    const dimensions = getCurlDimensions(width, height);
    const pageInert = [refs.leftPage.inert, refs.rightPage.inert];
    const frontClips = [], backClips = [];
    const front = cloneTurningPage(turningPage, frontClips);
    const resting = cloneTurningPage(restingPage);
    const frontScroll = turningPage.scrollTop;
    const restingScroll = restingPage.scrollTop;
    const book = refs.spread.parentElement;
    renderFn();
    const reversePage = backwards ? refs.rightPage : refs.leftPage;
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
    refs.spread.classList.add('book-turn-preparing');
    front.classList.add('book-turn-starting');
    refs.spread.append(resting, shadow, projection, front);
    refs.leftPage.inert = true;
    refs.rightPage.inert = true;
    if (restingScroll) resting.scrollTop = restingScroll;
    if (frontScroll) front.scrollTop = frontScroll;
    restoreYearBookmarks(front, previousYearScroll);
    restoreYearBookmarks(resting, previousYearScroll);
    refs.spread.classList.add(backwards ? 'turn-back' : 'turn-forward');
    const count = stripCount(width);
    const mounts = [], strips = [], edges = [];
    const fadeRest = handoff(.9, .96);
    const fadePaper = handoff(.92, 1);
    const ambient = document.createElement('div');
    const contact = document.createElement('div');

    function build(frames) {
        const back = cloneTurningPage(reversePage, backClips);
        const reverseScroll = reversePage.scrollTop;
        const yearScroll = backwards ? previousYearScroll : getYearBookmarksScrollLeft();
        const { extent, stripHeight, lightWidth, lightHeight, sampleBounds } = dimensions;
        const stripWidth = extent / frames.length;
        const surfaces = [];
        const binding = { leaf, frames, mounts, width, backwards };
        const faces = [mountTurningClips(front, frontClips, binding),
            mountTurningClips(back, backClips, { ...binding, back: true })].map(createPaperSampler);
        leaf.style.setProperty('--curl-page-width', `${width}px`);
        frames.forEach((keyframes, index) => {
            const strip = document.createElement('div');
            strip.className = 'book-curl-strip';
            strip.style.width = `${stripWidth + overlap}px`;
            strip.style.height = `${stripHeight}px`;
            strip.style.transform = keyframes[0].transform;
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
                const copy = samplePage(sample.left, sample.width);
                copy.classList.remove('book-turn-starting');
                copy.style.width = `${width}px`;
                copy.style.height = `${height}px`;
                const shade = document.createElement('div');
                shade.className = 'book-curl-shade';
                shade.style.width = `${lightWidth}px`;
                shade.style.height = `${lightHeight}px`;
                surface.append(copy, shade);
                face.append(surface);
                strip.append(face);
                const scroll = side ? reverseScroll : frontScroll;
                if (scroll) surfaces.push({ copy, scroll });
                sides.push({ surface, shade });
            });
            leaf.append(strip);
            strips.push({ strip, sides });
        });
        contact.className = 'book-curl-contact';
        contact.style.height = `${stripHeight}px`;
        ambient.className = 'book-curl-ambient';
        ambient.style.height = contact.style.height;
        shadow.append(ambient, contact);
        surfaces.forEach(({ copy, scroll }) => { copy.scrollTop = scroll; });
        restoreYearBookmarks(leaf, yearScroll);
        if (paper.from !== paper.to) {
            const bands = book?.querySelector?.('.book-endbands');
            if (bands) edges.push([bands, 'endbands']);
            book?.querySelectorAll?.('.book-page-stack').forEach(stack => {
                edges.push([stack, stack.classList.contains('book-page-stack-left') ? 'left' : 'right']);
            });
        }
    }

    function project(track, apply, returning, phase) {
        const frames = createPageCurlFrames(width, height, backwards, count, track);
        if (!frames.length) return false;
        if (!strips.length) build(frames);
        fadeRest(resting, apply, returning, phase);
        projectClips(mounts, frames, apply);
        frames.forEach((keys, index) => {
            const { strip, sides } = strips[index];
            sides.forEach(({ surface, shade }, side) => {
                apply(surface, keys.map(frame => ({ offset: frame.offset, transform: side ? frame.back : frame.front })));
                apply(shade, keys.map(frame => ({ offset: frame.offset,
                    transform: side ? frame.backLight : frame.frontLight, opacity: frame.intensity })));
            });
            apply(strip, keys.map(stripPose));
        });
        apply(ambient, frames[0].map(frame => frame.ambient));
        apply(contact, frames[0].map(frame => frame.contact));
        fadePaper(projection, apply, returning, phase);
        for (const [node, side] of edges) apply(node, createStackFrames(track, paper, side));
        return true;
    }

    return {
        project,
        geometry: { width, height, count, backwards, dimensions, perspective },
        reveal() {
            refs.spread.classList.remove('book-turn-preparing');
            front.remove();
        },
        clear() {
            leaf.remove();
            projection.remove();
            front.remove();
            resting.remove();
            shadow.remove();
            [refs.leftPage.inert, refs.rightPage.inert] = pageInert;
        }
    };
}
