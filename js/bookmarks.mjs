import { BOOK, BOOK_STEP, interpolationError, keySamples } from './book-model.mjs?v=2.2.36';
import { part, rim, snap } from './book-cover.mjs?v=2.2.36';
import {
    CHAPTER, CLOSED_TAB, MOBILE_TAB, YEAR_TAB, bookmarkState, chapterAt, chapterSeat, driveChapter, followChapter, pressAt, solvePress
} from './bookmark-model.mjs?v=2.2.36';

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

function setChapterFace(link, isActive, isTurned) {
    link.classList.toggle('chapter-tab-active', isActive);
    link.classList.toggle('chapter-tab-turned', isTurned);
    link.classList.toggle('chapter-tab-unturned', !isTurned);
}

export function updateChapterTabs(spine, route, position, material = BOOK) {
    const active = route.name === 'photos' && (route.params.all || route.params.country || route.params.area || route.params.locality) ? 'archive'
        : ['entry', 'photos', 'trip'].includes(route.name) ? 'ledger'
        : route.name === 'place' ? 'archive' : route.name;
    (spine || document).querySelectorAll('[data-route-link]').forEach(link => {
        const name = link.dataset.routeLink;
        const seat = chapterSeat(name, position, 1, material);
        const isActive = name === active;
        const isTurned = seat.page <= position;
        // 语义导航立即跟随路由。换边的原签仍在预绘画面上，交接前保留原来的金色压印和缝线。
        if (!link.classList.contains('chapter-depart-left') && !link.classList.contains('chapter-depart-right')) {
            setChapterFace(link, isActive, isTurned);
        }
        link.classList.toggle('chapter-tab-left', seat.left);
        link.setAttribute('aria-current', isActive ? 'page' : 'false');
        link.style.setProperty('--tab-seat', seatTransform(seat.z, material));
    });
}

// 材料坐标从布签左上角起算。折口、针脚、铆钉的位置在正反两面保持相同。
export function tabShape(link, width, height, inset, scale, exposed, closed = false) {
    const start = exposed || closed ? 0 : Math.max(0, inset - 1);
    // 合书时封板遮住一截布身。燕尾和铆钉都从露在封板外的布端量起。
    const reach = closed ? width - inset : width;
    const notch = width - reach * (closed ? CLOSED_TAB.notch : .09);
    const outline = [[start, 0], [width, 0], [notch, height / 2], [width, height], [start, height], [start, 0]];
    const radius = closed ? reach * CLOSED_TAB.radius : exposed ? 4.5 : 4;
    return { name: link.dataset.routeLink, width, height, inset, start, outline, radius, closed, exposed,
        stud: width - (closed ? reach * CLOSED_TAB.stud : 15 + radius), gauge: BOOK.tabGauge * scale, rise: BOOK.tabStud * scale,
        stamp: closed ? '' : link.querySelector('.chapter-icon').textContent, label: closed ? '' : link.lastElementChild.textContent };
}

// 网格图集与分条、旋转共用同一对布面。复制可见文字，不复制原生导航或焦点。
export function tabFace(parent, tab, back) {
    const face = part(parent, 'fabric-face' + (back ? ' fabric-back' : ''), 'span');
    face.setAttribute('data-fabric', tab.name);
    Object.assign(face.style, { width: tab.width + 'px', height: tab.height + 'px' });
    face.style.setProperty('--fold-x', tab.start + 'px');
    if (tab.closed) {
        face.classList.add('fabric-closed');
        face.style.setProperty('--cloth-end', tab.width - tab.inset + 'px');
    } else {
        face.classList.add('chapter-tab');
        if (tab.active ?? (tab.exposed && !back)) face.classList.add('chapter-tab-active');
        const clip = part(face, 'chapter-contact', 'span');
        const cloth = part(clip, 'chapter-cloth', 'span');
        if (tab.exposed && !back) part(cloth, 'chapter-icon', 'span').textContent = tab.stamp;
        part(face, 'fabric-label', 'span').textContent = tab.label;
    }
    return face;
}

export function mountTab(parent, tab) {
    const holder = part(parent, 'binding-tab');
    const body = part(holder, 'binding-cloth');
    body.setAttribute('data-fabric', tab.name);
    body.style.left = -tab.inset + 'px';
    body.style.top = -tab.height / 2 + 'px';
    tabFace(body, tab, false);
    const back = tabFace(body, tab, true);
    // 伸入纸叠的部分在夹缝内，当前章的底面正好贴在纸上。
    body.style.transform = `translateZ(${tab.exposed ? tab.gauge : tab.gauge / 2}px)`;
    back.style.transform = `translateZ(${-tab.gauge}px) rotateY(180deg) scaleX(-1)`;
    rim(body, tab.outline, tab.gauge);
    // 一根铆柱穿过布料，两端共用侧壁。
    const length = tab.gauge + tab.rise * 1.48;
    const stud = snap(body, 'binding-rivet', tab.stud, tab.height / 2, 2 * tab.radius, length);
    stud.style.transform = `translateZ(${tab.rise}px)`;
    stud.style.setProperty('--pin-back', -length + 'px');
    return holder;
}

// 仅用于原地露出的压印和开合书的轻微挠度。换边的布签完全交给纸面投影。
function tabError(a, p, b, t) {
    return interpolationError(a.height, p.height, b.height, t) * 210
        + interpolationError(a.bend, p.bend, b.bend, t) * 126
        + interpolationError(a.reveal, p.reveal, b.reveal, t) * 26;
}

export function prepareChapterTabs(spine, from, to, cover = false, material = BOOK) {
    if (!spine || from === to) return;
    const carried = [], links = [];
    for (const link of spine.querySelectorAll('[data-route-link]')) {
        const name = link.dataset.routeLink;
        const source = chapterSeat(name, from, 1, material);
        const target = chapterSeat(name, to, 1, material);
        const inset = link.matches(':hover, :focus-visible') ? 20 : 26;
        if (!cover && source.left !== target.left) {
            const fraction = (source.page - Math.min(from, to)) / Math.abs(to - from);
            carried.push({ link, source, fraction, inset });
            continue;
        }
        const crossing = !cover && source.reveal !== target.reveal;
        if (!cover && !crossing) continue;
        const contact = crossing && link.querySelector('.chapter-contact');
        const cloth = crossing && link.querySelector('.chapter-cloth');
        links.push({ link, name, source, crossing: Boolean(contact && cloth), inset,
            stamp: link.querySelector('.chapter-icon'), contact, cloth });
    }
    if (!links.length && !carried.length) return;
    for (const { link, source, inset } of carried) {
        link.classList.add('chapter-tab-moving');
        link.classList.add(source.left ? 'chapter-depart-left' : 'chapter-depart-right');
        if (!source.left) link.style.setProperty('--depart-inset', round(inset * (1 - source.reveal)) + 'px');
        link.style.translate = seatTransform(source.z, material);
    }
    if (!cover) for (const { link, stamp, contact, cloth, source, crossing, inset } of links) {
        link.classList.add('chapter-tab-moving');
        link.style.translate = seatTransform(source.z, material);
        if (crossing) {
            fold(contact.style, cloth.style, source.reveal, inset);
            if (stamp) stamp.style.opacity = source.reveal;
        }
    }

    function attachments(bounds) {
        if (!carried.length) return [];
        // 只在准备时量一次。书签位置以纸边和行中心为准，忽略悬停和按压导致的瞬态形变。
        const nav = spine.querySelector('.chapter-tabs').getBoundingClientRect();
        const edge = nav.right - bounds.right;
        const scale = bounds.height / (BOOK.height - 2 * BOOK.overhang);
        return carried.map(({ link, fraction }) => {
            const width = link.offsetWidth, height = link.offsetHeight;
            const tab = tabShape(link, width, height, width - edge, scale, fraction === 0);
            return { ...tab, y: nav.top - bounds.top + link.offsetTop + height / 2, fraction };
        });
    }

    const motion = { from, to, cover, material };
    function step(pose) {
        let quiet = true;
        for (const item of links) {
            item.state ??= { ...bookmarkState(), speed: 0 };
            item.sample = driveChapter(item.name, item.state, pose, motion);
            if (item.state.quiet < 3) quiet = false;
        }
        return quiet;
    }

    function paint() {
        for (const { link, stamp, contact, cloth, sample, crossing, inset } of links) {
            if (!sample) continue;
            link.style.translate = seatTransform(sample.height, material);
            link.style.rotate = rad(sample.bend);
            if (crossing) {
                fold(contact.style, cloth.style, sample.reveal, inset);
                if (stamp) stamp.style.opacity = sample.reveal;
            }
        }
    }

    function join(track, timing, animations, phase) {
        for (const item of links) {
            const { link, stamp, contact, cloth, name, crossing, inset } = item;
            const initial = item.poses ? chapterAt(item.poses, phase) : item.sample && chapterAt([item.sample], 0);
            const poses = followChapter(name, { ...motion, track, initial });
            item.poses = poses;
            const frames = [], icons = [], edges = [], fabrics = [];
            for (const i of keySamples(poses, .06, tabError)) {
                const { offset, height, reveal, bend } = poses[i];
                const frame = { offset, translate: seatTransform(height, material), rotate: rad(bend) };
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
            if (crossing && stamp) animations.push(stamp.animate(icons, timing));
            if (crossing) animations.push(contact.animate(edges, timing), cloth.animate(fabrics, timing));
        }
    }

    function releaseSource({ link, source }) {
        const departure = source.left ? 'chapter-depart-left' : 'chapter-depart-right';
        if (!link.classList.contains(departure)) return;
        link.classList.remove(departure);
        setChapterFace(link, link.getAttribute('aria-current') === 'page', source.page <= to);
        link.style.setProperty('--depart-inset', '');
        link.style.translate = '';
    }

    function reveal() {
        for (const item of carried) {
            releaseSource(item);
            item.link.style.opacity = '0';
        }
    }

    function clear() {
        for (const item of carried) {
            releaseSource(item);
            item.link.classList.remove('chapter-tab-moving');
            item.link.style.opacity = '';
        }
        for (const { link, stamp, contact, cloth, crossing } of links) {
            link.style.translate = '';
            link.style.rotate = '';
            if (crossing) {
                contact.style.translate = '';
                cloth.style.translate = '';
                if (stamp) stamp.style.opacity = '';
            }
            link.classList.remove('chapter-tab-moving');
        }
    }
    return { step, paint, join, clear, attachments, carried, reveal };
}
