import { BOOK, BOOK_STEP, interpolationError, keySamples } from './book-model.mjs?v=2.1.162';
import {
    CHAPTER, MOBILE_TAB, YEAR_TAB, bookmarkState, chapterAt, chapterSeat, driveChapter, followChapter, pressAt, solvePress
} from './bookmark-model.mjs?v=2.1.162';

const round = n => Math.round(n * 1e4) / 1e4;
const rad = n => `${round(n)}rad`;

// 角度加在原有排版上。缝线、字样和铜钉属于同一局部坐标，不移动旁边的命中区。
function bend(body, pose) {
    const { angle } = pose;
    return body === CHAPTER
        ? `perspective(560px) rotateY(${rad(angle)}) skewY(${rad(.24 * angle)})`
        : `perspective(380px) rotateX(${rad(-angle)}) skewX(${rad((body === YEAR_TAB ? -.32 : .18) * angle)})`;
}

function playPress(element, body, poses, hold) {
    if (typeof KeyframeEffect !== 'undefined' && !('composite' in KeyframeEffect.prototype)) return;
    const duration = (poses.length - 1) * BOOK_STEP * 1000;
    const frames = poses.map((pose, i) => ({ offset: i / (poses.length - 1), transform: bend(body, pose) }));
    try {
        const animation = element.animate(frames, { duration, composite: 'add', fill: hold ? 'forwards' : 'none' });
        return { element, animation, poses, start: performance.now(), body };
    } catch (error) {
        // 部分嵌入式浏览器没有叠加动画。保留原有 :active 和原生链接或多选。
        if (!(error instanceof DOMException)) throw error;
    }
}

// 只在按下时读取一次局部坐标。不捕获指针、不阻止滚动，短按按实际持有时长取样。
// 全部年份与章节共用一个按压所有者，释放监听只存活到抬手、滑走或取消。
export function createBookmarkPress({ mobile, reduced }) {
    let active;
    const read = () => pressAt(active.poses, active.animation.currentTime ?? (performance.now() - active.start));

    function stop() {
        if (!active) return;
        active.controller?.abort();
        active.animation.cancel();
        active = null;
    }

    function lift() {
        if (!active?.controller) return;
        const { element, body } = active;
        const pose = read();
        stop();
        if (!element.isConnected || reduced() || (!pose.angle && !pose.velocity)) return;
        const release = playPress(element, body, solvePress(body, pose), false);
        if (!release) return;
        active = release;
        const clear = () => { if (active === release) active = null; };
        release.animation.finished?.then(clear, clear);
    }

    function press(event) {
        const keyboard = event.type === 'keydown';
        if (keyboard && (event.repeat || (event.key !== 'Enter' && event.key !== ' '))) return;
        if (!keyboard && (event.isPrimary === false || event.button !== 0)) { stop(); return; }
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        const element = event.target?.closest?.('.chapter-tab, .year-bookmark');
        if (!element?.animate || element.disabled || element.closest('[inert], [aria-disabled="true"]') || reduced()) return;
        const year = element.dataset.ledgerToggle === 'year';
        if (keyboard && event.key === ' ' && !year) return;
        const body = year ? YEAR_TAB : mobile() ? MOBILE_TAB : CHAPTER;
        const initial = active?.element === element ? read() : bookmarkState();
        stop();
        const { pointerId, clientX, clientY } = event;
        let at = .83;
        if (!keyboard) {
            const { left, top, width, height } = element.getBoundingClientRect();
            if (!width || !height) return;
            at = body === CHAPTER ? (clientX - left) / width : (clientY - top) / height;
            if (body === CHAPTER && element.matches('.chapter-tab-left')) at = 1 - at;
        }
        const pressure = event.pointerType === 'pen' ? Math.max(.15, event.pressure) : 1;
        active = playPress(element, body, solvePress(body, initial, { pressure, at }), true);
        if (!active) return;
        const controller = new AbortController();
        active.controller = controller;
        const options = { capture: true, passive: true, signal: controller.signal };
        if (keyboard) {
            document.addEventListener('keyup', e => { if (e.key === event.key) lift(); }, options);
            element.addEventListener('blur', stop, options);
        } else {
            document.addEventListener('pointermove', e => {
                if (e.pointerId === pointerId && Math.hypot(e.clientX - clientX, e.clientY - clientY) > 8) lift();
            }, options);
            for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
                document.addEventListener(name, e => { if (e.pointerId === pointerId) lift(); }, options);
            }
        }
        document.addEventListener('contextmenu', stop, options);
        document.addEventListener('scroll', stop, options);
    }

    return { press, stop };
}

// 书口斜投影。用签宽和签高作比例尺，使窄双页和 44px 短签留出相同的相对间隙。
function seatTransform(height, material) {
    const portion = 1 - height / (material.sheets * material.paper);
    return `${round(-2 * portion)}% ${round(4 * portion)}%`;
}

// 夹缝边和布面只做反向平移，裁剪线与接触影始终在一起。
function fold(contact, cloth, reveal, inset) {
    const edge = round(inset * (1 - reveal));
    contact.translate = `${edge}px`;
    cloth.translate = `${-edge}px`;
}

export function updateChapterTabs(spine, route, position, material = BOOK) {
    const active = route.name === 'photos' && route.params.all ? 'archive'
        : ['entry', 'photos', 'trip'].includes(route.name) ? 'ledger'
        : route.name === 'place' ? 'archive' : route.name;
    (spine || document).querySelectorAll('[data-route-link]').forEach(link => {
        const name = link.dataset.routeLink;
        const seat = chapterSeat(name, position, 1, material);
        const isActive = name === active;
        const isTurned = seat.page <= position;
        link.classList.toggle('chapter-tab-active', isActive);
        link.classList.toggle('chapter-tab-left', seat.left);
        link.classList.toggle('chapter-tab-turned', isTurned);
        link.classList.toggle('chapter-tab-unturned', !isTurned);
        link.setAttribute('aria-current', isActive ? 'page' : 'false');
        link.style.setProperty('--tab-seat', seatTransform(seat.z, material));
    });
}

// 布料弯曲、遮挡线和书口高度的局部误差合计不超过 0.06px。整签横移以 1244px 最大行程限在一像素内。
function tabError(a, p, b, t) {
    const local = interpolationError(a.height, p.height, b.height, t) * 210
        + interpolationError(a.bend, p.bend, b.bend, t) * 126
        + interpolationError(a.reveal, p.reveal, b.reveal, t) * 26;
    return Math.max(local, interpolationError(a.turn, p.turn, b.turn, t) * 84);
}

// 与活动页共用翻转角。布签过脊时侧立，印字在反面仍保持正读。
function tabTurn(turn) {
    return `translateX(calc(var(--tab-travel) * ${round(-turn)})) scaleX(${round(1 - 2 * turn)})`;
}

// 等待资源期间，章节入口仍能接收键盘及修饰键点击。只锁定旧的可见范围和压印位置，
// 不改层级、不生成第二组可点击的链接。合书时用同一方法驱动不可交互的导航副本。
export function prepareChapterTabs(spine, from, to, cover = false, material = BOOK) {
    if (!spine || from === to) return;
    const links = Array.from(spine.querySelectorAll('[data-route-link]'), link => {
        const name = link.dataset.routeLink;
        const source = chapterSeat(name, from, 1, material);
        const target = chapterSeat(name, to, 1, material);
        const moving = !cover && source.left !== target.left;
        const crossing = !cover && source.reveal !== target.reveal;
        const inset = link.matches(':hover, :focus-visible') ? 20 : 26;
        const still = !cover && !moving && !crossing && source.z === target.z;
        const contact = crossing && link.querySelector('.chapter-contact');
        const cloth = crossing && link.querySelector('.chapter-cloth');
        const label = moving && link.querySelector(':scope > span:last-child');
        return { link, name, source, crossing: Boolean(contact && cloth), inset, still, moving, label,
            stamp: link.querySelector('.chapter-icon'), contact, cloth };
    });
    if (!links.length) return;
    if (!cover) for (const { link, stamp, contact, cloth, source, crossing, inset, moving, label } of links) {
        link.classList.add('chapter-tab-moving');
        link.style.translate = seatTransform(source.z, material);
        if (moving) {
            link.style.transformOrigin = 'center';
            link.style.transform = tabTurn(Number(source.left));
            if (label) label.style.scale = source.left ? '-1 1' : '1 1';
        }
        if (crossing) {
            fold(contact.style, cloth.style, source.reveal, inset);
            if (stamp) stamp.style.opacity = source.reveal;
        }
    }

    const motion = { from, to, cover, material };
    function step(pose) {
        let quiet = true;
        for (const item of links) {
            if (item.still) continue;
            item.state ??= { ...bookmarkState(), speed: 0 };
            item.sample = driveChapter(item.name, item.state, pose, motion);
            if (item.state.quiet < 3) quiet = false;
        }
        return quiet;
    }

    function paint() {
        for (const { link, stamp, contact, cloth, sample, crossing, inset, moving, label } of links) {
            if (!sample) continue;
            link.style.translate = seatTransform(sample.height, material);
            link.style.rotate = rad(sample.bend);
            if (moving) {
                link.style.transform = tabTurn(sample.turn);
                if (label) label.style.scale = sample.turn > .5 ? '-1 1' : '1 1';
            }
            if (crossing) {
                fold(contact.style, cloth.style, sample.reveal, inset);
                if (stamp) stamp.style.opacity = sample.reveal;
            }
        }
    }

    function join(track, timing, animations, phase) {
        for (const item of links) {
            const { link, stamp, contact, cloth, name, crossing, inset, still, moving, label } = item;
            if (still) continue;
            const initial = item.poses ? chapterAt(item.poses, phase) : item.sample && chapterAt([item.sample], 0);
            const poses = followChapter(name, { ...motion, track, initial });
            item.poses = poses;
            const frames = [], icons = [], edges = [], fabrics = [], labels = [];
            for (const i of keySamples(poses, .06, tabError)) {
                const { offset, height, reveal, bend, turn } = poses[i];
                const frame = { offset, translate: seatTransform(height, material), rotate: rad(bend) };
                if (moving) {
                    frame.transform = tabTurn(turn);
                    if (label) labels.push({ offset, scale: turn > .5 ? '-1 1' : '1 1' });
                }
                if (crossing) {
                    const edge = { offset }, fabric = { offset };
                    fold(edge, fabric, reveal, inset);
                    edges.push(edge);
                    fabrics.push(fabric);
                    icons.push({ offset, opacity: reveal });
                }
                frames.push(frame);
            }
            animations.push(link.animate(frames, timing));
            if (label) animations.push(label.animate(labels, timing));
            if (crossing && stamp) animations.push(stamp.animate(icons, timing));
            if (crossing) animations.push(contact.animate(edges, timing), cloth.animate(fabrics, timing));
        }
    }

    function clear() {
        for (const { link, stamp, contact, cloth, crossing, moving, label } of links) {
            link.style.translate = '';
            link.style.rotate = '';
            if (moving) {
                link.style.transform = '';
                link.style.transformOrigin = '';
                if (label) label.style.scale = '';
            }
            if (crossing) {
                contact.style.translate = '';
                cloth.style.translate = '';
                if (stamp) stamp.style.opacity = '';
            }
            link.classList.remove('chapter-tab-moving');
        }
    }
    return { step, paint, join, clear };
}
