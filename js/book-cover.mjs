import { BOOK, bookPosition, bookSection, createCoverBody, solveCover, advanceCover, advanceClasp, coverState, claspPose, claspShadow,
    spinePoint, coverHinge, coverCamera, coverPlane, coverGrip, coverLighting, bindingLayout, coverTabs, tabRelease,
    spineOpening, halfJoint, foldOffset, foldShade, coverDepthFactor, coverProjection, deskShadow } from './book-model.mjs?v=2.2.38';
import { completesSwipe, createHandClock, fallsOpen, followHand } from './book-drag.mjs?v=2.2.38';
import { endbandTransform } from './page-curl.mjs?v=2.2.38';
import { CLOSED_TAB } from './bookmark-model.mjs?v=2.2.38';

const { PI, sin, cos } = Math;
const spineTones = ['#26150d', '#32190e', '#422414', '#2d1710', '#59311a', '#754124', '#99643f'];
const corner = { width: .088, bend: .34, stud: .17, inset: .15 };
// 横坐标按书肩宽度、起伏按包皮厚度计。平放取投影色标，拿起沿同一组切点展开皮面。
export const shoulderProfile = [
    [0, 0, '#7c5635'], [.22, .7, '#704b30'], [.56, .87, '#4d2b1b'], [.81, .63, '#36180e'],
    [.96, .02, '#240d07'], [1.09, .46, '#37180e'], [1.33, 0, '#593620']
];
const SPINE_PANELS = spineTones.length - 1;
const round = value => Math.round(value * 1e6) / 1e6;
const px = value => `${round(value)}px`;
const radians = angle => `${angle}rad`;
const shift = (x, y, z) => `translate3d(${px(x)}, ${px(y)}, ${px(z)})`;

export function part(parent, name, tag = 'div') {
    const node = document.createElement(tag);
    node.className = name;
    parent.append(node);
    return node;
}

// 轮廓从正面看为顺时针。沿反方向展开侧壁，使法线向外，合成时剔除背向观察者的一半。
export function rim(parent, points, depth) {
    for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i];
        const dx = points[i - 1][0] - x, dy = points[i - 1][1] - y;
        const wall = part(parent, 'binding-rim');
        wall.style.width = px(Math.hypot(dx, dy) + .25);
        wall.style.height = `${depth}px`;
        wall.style.transform = `translate(${px(x)}, ${px(y)}) rotateZ(${Math.atan2(dy, dx)}rad) rotateX(-90deg)`;
    }
}

export function arc(radius, count, sweep = 2 * Math.PI) {
    return Array.from({ length: count + 1 }, (_, i) => {
        const angle = Math.PI / 2 + sweep * i / count;
        return [radius * (1 + Math.cos(angle)), radius * (1 + Math.sin(angle))];
    });
}

export function snap(parent, name, x, y, diameter, height) {
    const cap = part(parent, 'binding-snap ' + name);
    const r = diameter / 2;
    Object.assign(cap.style, { width: `${diameter}px`, left: `${x - r}px`, top: `${y - r}px`,
        transform: `translateZ(${height}px)` });
    // 小铆钉用八面已足够，只有大铜帽才需要十六面。
    rim(cap, arc(r, diameter <= 14 ? 8 : 16), height);
    return cap;
}

// 沿字形叠压浅浮雕。整行共用四个深度，字面保留原有金箔，侧缘从深铜过渡到亮金。
export function emboss(text, rise) {
    for (const t of [0, .32, .67]) {
        const edge = text.cloneNode(true);
        edge.setAttribute('aria-hidden', 'true');
        edge.classList.add('binding-gilt');
        edge.style.color = t ? (t > .5 ? '#c48537' : '#8e501f') : '#411b09';
        edge.style.translate = `0 0 ${rise * t}px`;
        text.before(edge);
    }
    text.style.setProperty('--emboss', `${rise}px`);
}

// 铜片按封板内宽裁切。平放的伪元素、开合的钉帽和拿起后的包边共用这一处尺寸。
export function coverCorner(width) {
    const size = (width - 2) * corner.width;
    return { size, radius: size * corner.bend, diameter: size * corner.stud, center: size * (corner.inset + corner.stud / 2) };
}

export function mountLettering(cover, scale) {
    for (const line of cover.querySelectorAll('.closed-book-title, .closed-book-subtitle, .closed-book-invitation')) {
        emboss(line, (line.classList.contains('closed-book-title') ? .00046 : .00029) * scale);
    }
}

function layer(name) {
    const node = document.createElement('div');
    node.className = 'book-transition-' + name;
    return node;
}

function cameraTransform(camera) {
    const { zoom, perspective } = camera;
    return `perspective(${px(perspective)}) scale3d(${zoom}, ${zoom}, ${zoom}) matrix3d(${coverProjection(camera)})`;
}

// 固定座钉在后板书口，皮带的折缝是短边终点和长边原点。两段在同一坐标系内相接。
export function strapTransform(latch, scale) {
    const root = shift((latch.jointX - latch.x) * scale, latch.jointY * scale, (latch.jointZ - latch.height) * scale);
    const swivel = `rotateZ(${radians(latch.swivel)})`;
    const radius = BOOK.strapGap * scale / 2;
    const skin = `translateZ(${px(radius)})`;
    // 表皮在折轴外侧相隔一段弦长。弦的中点落在角平分线上，拉直时折面自然收为零。
    const stemAngle = latch.tilt - PI / 2;
    const halfTurn = (latch.flap - PI - stemAngle) / 2;
    const bevel = `rotateY(${radians(stemAngle + halfTurn)}) `
        + `translateZ(${px(Math.sign(halfTurn) * radius * cos(halfTurn))}) scaleX(${Math.abs(sin(halfTurn))})`;
    const { pivot, fold, tip } = claspShadow(latch);
    const shadow = (a, b, span) => ({
        transform: `${shift(a.x * scale, a.y * scale, -latch.height * scale)} `
            + `matrix(${(b.x - a.x) / span},${(b.y - a.y) / span},${-sin(latch.swivel)},${cos(latch.swivel)},0,0)`,
        opacity: sin(latch.swivel)
    });
    return {
        clasp: { transform: `${root} ${swivel} rotateY(${radians(latch.flap)}) ${skin}` },
        stem: { transform: `${swivel} rotateY(${radians(stemAngle)}) ${skin}` },
        crease: { transform: `${root} ${swivel} ${bevel}` },
        stemShadow: shadow(pivot, fold, latch.stem),
        claspShadow: shadow(fold, tip, BOOK.strap)
    };
}

// 平放、开合、拿起都从封面上的同一个扣带模板装配。立体视图有独立投影和侧壁，
// 不需要贴在桌面上的两片影子与折缝处的平面包边。
export function createFastener(clasp, solid = false) {
    const mount = layer('mount');
    const stem = layer('stem');
    const crease = layer('crease');
    const parts = { mount, stem, clasp, crease };
    if (solid) {
        mount.className += ' binding-fastener';
        clasp.className = 'closed-book-clasp binding-flap';
    } else {
        parts.stemShadow = layer('stem-shadow');
        parts.claspShadow = layer('clasp-shadow');
        mount.append(parts.stemShadow, parts.claspShadow);
    }
    stem.append(layer('strap-surface'));
    mount.append(stem);
    if (clasp) {
        parts.inside = layer('strap-back');
        clasp.append(parts.inside);
        if (!solid) clasp.append(layer('strap-edge'));
        mount.append(clasp);
    }
    mount.append(crease);
    return parts;
}

// 同一块后板的阅读投影。width 是合书宽或展开后的右半幅，扣带与织带共用板宽和书肩。
export function bindingFrame(body, width, height, open) {
    const { angle, flap } = coverState(body, open);
    const scale = height / body.material.height;
    const span = body.material.width * scale;
    const camera = coverCamera({ left: 0, top: 0, width: span, height }, { left: 0, top: 0, width, height }, angle);
    const latch = claspPose(body, angle, flap);
    // 正视交接没有透视缩短。按两端的落点取宽度，避免把相机的有限焦距带入纸面。
    return { scale, span, camera, latch, stretch: (width - camera.x) / span };
}

export function placeFastener(parts, { scale, span, latch }) {
    parts.mount.style.width = px(span);
    parts.mount.style.setProperty('--strap-depth', px(BOOK.strapGap * scale));
    const pose = strapTransform(latch, scale);
    for (const [name, style] of Object.entries(pose)) {
        if (parts[name]) Object.assign(parts[name].style, style);
    }
    return pose;
}

function alignBinding(book, tabs, { width, height }, material) {
    const { tab, gap, ceiling, center } = bindingLayout(width, height, material);
    book.style.setProperty('--joint-half', px(halfJoint(width)));
    book.style.setProperty('--strap-line', `${round(center * 100)}%`);
    if (!tabs) return;
    // 两端各露出 82px。布签在纸上的粘接点固定，过脊后无需滑动补偿。
    tabs.style.setProperty('--tab-travel', px(2 * width + 2 * 82 - 126));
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
    const parts = createFastener(source.cloneNode(true));
    const { mount } = parts;
    seat.append(mount);
    book.append(seat);
    let size, body;
    function place() {
        if (!size || !body) return;
        const { width, height } = size;
        if (!width || !height) return;
        alignBinding(book, tabs, size, body.material);
        const frame = bindingFrame(body, width, height, true);
        placeFastener(parts, frame);
        mount.style.left = px(frame.camera.x);
        mount.style.transform = cameraTransform(frame.camera);
    }
    const observer = new ResizeObserver(([entry]) => {
        size = entry.contentRect;
        place();
    });
    observer.observe(seat);
    return next => {
        body = next;
        place();
    };
}

// 正视书口时，厚度只向地脚投影。纸芯相对两块封板内缩同样的距离，
// 先减掉外伸量，再把剩余的可见截面分给前板边和纸层。
export function installBookDimensions(root, book, spine, initial = BOOK) {
    const { width, height, overhang } = BOOK;
    const percent = v => `${round(100 * v)}%`;
    // 平放的封板、纸叠和五金共用单位高度的投影，视口变化时由 CSS 按各自的厚度换算。
    const ray = deskShadow(0, 0, 1);
    root.style.setProperty('--light-x', ray.x);
    root.style.setProperty('--light-y', ray.y);
    root.style.setProperty('--strap-gauge', BOOK.strapGap / height);
    root.style.setProperty('--snap-gauge', BOOK.snapRise / BOOK.strapGap);
    root.style.setProperty('--paper-inset', percent(overhang / width));
    const lap = BOOK.spineRadius / BOOK.shoulder;
    root.style.setProperty('--round-lap', percent(lap));
    const shoulder = shoulderProfile.map(([x, , color]) => `${color} ${percent((x + lap) / (1 + lap))}`);
    root.style.setProperty('--shoulder-tone', `linear-gradient(90deg, #442315, ${shoulder.join(', ')})`);
    // 在曲率最大的谷底加密采样。纸折和堵头布一起移动，翻页过程中不用重画渐变。
    const fold = [-1, -.72, -.5, -.3, -.16, -.07, -.02, 0, .02, .07, .16, .3, .5, .72, 1];
    const stops = fold.map(x => `rgb(var(--fold-rgb) / ${round(foldShade(x))}) ${percent((x + 1) / 2)}`);
    root.style.setProperty('--paper-fold', `linear-gradient(90deg, ${stops.join(', ')})`);
    root.style.setProperty('--band-gauge', BOOK.bandLip / height);
    root.style.setProperty('--band-foot', percent(BOOK.bandLip / (width - overhang)));
    root.style.setProperty('--case-round', percent(BOOK.spineRadius / width));
    root.style.setProperty('--case-shoulder', percent(BOOK.shoulder / width));
    root.style.setProperty('--tab-head', percent(BOOK.tabHead / height));
    root.style.setProperty('--tab-reach', percent(BOOK.tabReach / width));
    root.style.setProperty('--tab-span', percent(BOOK.tabSpan / height));
    root.style.setProperty('--tab-notch', CLOSED_TAB.notch);
    root.style.setProperty('--tab-stud-inset', percent(CLOSED_TAB.stud - CLOSED_TAB.radius));
    root.style.setProperty('--tab-stud-width', percent(2 * CLOSED_TAB.radius));
    root.style.setProperty('--corner-width', corner.width);
    root.style.setProperty('--corner-bend-ratio', corner.bend);
    root.style.setProperty('--corner-stud', percent(corner.stud));
    root.style.setProperty('--corner-inset', percent(corner.inset));
    root.style.setProperty('--case-inset', percent(overhang / height));
    root.style.setProperty('--case-ratio', width / height);
    root.style.setProperty('--strap-seat', percent(BOOK.claspSeat / width));
    root.style.setProperty('--strap-length', percent(BOOK.strap / width));
    root.style.setProperty('--snap-offset', percent(1 - BOOK.catchRadius / BOOK.strap));
    root.style.setProperty('--strap-band', percent(BOOK.strapWidth / height));
    root.style.setProperty('--stud-x', percent((BOOK.catchRadius - BOOK.claspSeat) / width));
    const fasten = installOpenFastener(book, spine);
    let sheets;
    function resize(material) {
        if (sheets === material.sheets) return;
        sheets = material.sheets;
        const body = createCoverBody(0, material);
        const { section: { closed, board, total, openSpine, paperRoot, rightSide }, clasp } = body;
        const lip = board * BOOK.edgeY;
        const foot = Math.max(lip, (closed - board) * BOOK.edgeY - overhang);
        root.style.setProperty('--case-foot', percent(closed * BOOK.edgeY / height));
        root.style.setProperty('--case-lip', percent(lip / height));
        root.style.setProperty('--paper-foot', percent(foot / height));
        root.style.setProperty('--case-depth', percent(closed / width));
        root.style.setProperty('--case-gauge', closed / height);
        root.style.setProperty('--board-gauge', board / height);
        // 堵头布缝在每一帖的纸根上。两块封板和包皮占用脊宽，不计入绳芯的长度。
        root.style.setProperty('--spine-span', openSpine / height);
        root.style.setProperty('--sewing-span', total / height);
        root.style.setProperty('--paper-root', percent(paperRoot / (width - overhang)));
        root.style.setProperty('--block-gauge', (rightSide.edge - board) / height);
        root.style.setProperty('--case-board', percent(lip / foot));
        root.style.setProperty('--strap-stem', percent(clasp.stem / width));
        root.style.setProperty('--strap-taper', radians(Math.atan2(BOOK.strapWidth / 4, clasp.stem)));
        root.style.setProperty('--seat-width', percent(clasp.seatWidth / width));
        root.style.setProperty('--axle-radius', clasp.axleRadius / material.strapGap);
        root.style.setProperty('--rivet-offset', percent(clasp.rivetOffset / clasp.stem));
        fasten?.(body);
    }
    resize(initial);
    return resize;
}

// 页位改变时才重排两栏。书口厚度仍只写给纸叠，翻动途中由投影带着折线走。
export function setBookSection(book, position, material = BOOK) {
    const section = bookSection(position, position, 0, material);
    const { total, left, right } = section;
    book?.querySelector?.('.page-spread')?.style.setProperty('--fold-ratio', foldOffset(left, right) / material.height);
    const transform = endbandTransform(section, material);
    book?.querySelectorAll?.('.book-endbands, .book-fold').forEach(node => { node.style.transform = transform; });
    const ratio = left / total;
    book?.querySelectorAll?.('.book-page-stack').forEach(stack => {
        const value = stack.classList.contains('book-page-stack-left') ? ratio : 1 - ratio;
        // 手持时直接写入的变换不能盖住落页后由纸量决定的书口位置。
        stack.style.transform = '';
        stack.style.setProperty('--fill', value);
    });
}

// 地脚沿书厚斜投影，后板的包角与前板的皮面分别是脊片的首尾。各片共用接缝，
// 沿书高保持平行，只让跨脊的短边随两端的高差倾斜。
function addSpineFrame({ frames, body, scale }, angle, z, offset, depth) {
    const point = t => {
        const p = spinePoint(body, angle, t);
        // 后板已按厚度投影到零平面，前板仍以纸折为高度原点。
        return { x: p.x * scale, y: (1 - t) * depth * BOOK.edgeY, z: (p.z - t * z) * scale };
    };
    let a = point(0);
    for (let i = 0; i < SPINE_PANELS; i++) {
        const b = point((i + 1) / SPINE_PANELS);
        const width = Math.hypot(b.x - a.x, b.z - a.z);
        // 摊平时弧顶两侧的深度差会换号，角度连续越过 -π，避免插值绕回一整圈。
        const tilt = Math.atan2(b.z - a.z, a.x - b.x) - PI;
        const skew = Math.atan2(b.y - a.y, width);
        const size = width + Math.min(.38, width * .15);
        const band = frames[`spine${i}`] ??= [];
        band.push({ offset, transform: `${shift(a.x, a.y, a.z)} rotateY(${radians(tilt)}) `
            + `skewY(${radians(skew)}) scaleX(${round(size / 16)})` });
        a = b;
    }
}

export function createCoverView(cover, target, position, mobile, material = BOOK) {
    if (![cover, target].every(box => box && [box.left, box.top, box.width, box.height].every(Number.isFinite)
        && box.width > 0 && box.height > 0)) return;
    const body = createCoverBody(position, material);
    const scale = cover.width / body.material.width;
    const { left, right } = body.section;
    const fold = mobile ? 0 : foldOffset(left, right) * target.height / material.height;
    const joint = mobile ? 0 : halfJoint(target.width);
    const sheetScale = cover.width / (target.width - joint);
    const frames = { scene: [], leaf: [], light: [], shade: [], cast: [], clasp: [], stem: [], crease: [],
        stemShadow: [], claspShadow: [], rear: [], fore: [], foot: [], aperture: [], navigation: [] };
    if (!mobile) {
        frames.back = [];
        frames.pageStack = [];
        frames.ribbon = [];
    }
    return {
        cover, target, mobile, scale, frames, body, position, fold, joint, sheetScale,
        tabs: mobile ? null : coverTabs(target.width, target.height, material),
        thickness: body.section.board * scale, stack: body.section.left * scale,
        strap: body.material.strapGap * scale
    };
}

// 左右副本只在真实纸折处裁一次。两侧书口仍贴在板上，书沟展开时让两张纸的内边
// 落在同一条缝线上。把纸折变换回前板坐标，得到左页所需的角度和从书口量起的纸幅。
function addPaperFrame(view, angle, offset) {
    const { frames, cover, target, scale, fold, joint, body, mobile, sheetScale } = view;
    const { width, height } = cover;
    if (mobile) {
        frames.aperture.push({ offset, transform: `scale(${sheetScale}, ${height / target.height})` });
        return;
    }
    // 纸折偏向左板时随板抬升，偏向右板时由平放的纸叠托住，不能把薄衬压进板芯。
    const gap = spineOpening(angle, body.material);
    const open = gap / body.material.joint;
    const reach = (joint + fold) * sheetScale * open;
    const dx = reach < 0 ? -reach * cos(angle) : reach;
    const dz = reach < 0 ? -reach * sin(angle) : 0;
    const x = dx - gap * scale;
    const z = dz + body.material.clearance * (1 - open) * scale;
    const right = Math.hypot(width - x, z) / (target.width - fold);
    const tilt = Math.atan2(z, width - x);
    frames.aperture.push({ offset, transform: `${shift(x, 0, z)} rotateY(${radians(tilt)}) scale(${right}, ${height / target.height})` });
    const run = width - dx * cos(angle) - dz * sin(angle);
    const rise = dx * sin(angle) - dz * cos(angle);
    const length = Math.hypot(run, rise) / ((target.width + fold) * sheetScale);
    const edge = shift(width, 0, -view.thickness - view.stack);
    frames.back.push({ offset, transform: `${edge} rotateY(${radians(PI - Math.atan2(rise, run))}) scaleX(${length})` });
    // 侧立时由立体纸口表现全部厚度，随纸面放平才逐渐露出阅读态的纸层。
    const fill = body.section.left / body.section.total;
    frames.pageStack.push({ offset, '--fill': fill * Math.max(0, -cos(angle)) ** 2 });
    // 织带从右肩露出。厚纸叠盖过右肩时，沿左页斜率量到肩线，避免内衬切断带根。
    const riseAtShoulder = x > 0 ? x * (width * sin(angle) - dz) / (dx - width * cos(angle)) : 0;
    frames.ribbon.push({ offset, transform: `translateZ(${px(z + riseAtShoulder)})` });
}

// 同一角度的手持画面和自动播放帧使用同一个投影，交还浏览器时无需换面或重测布局。
function projectCover(view, { angle, flap }, offset) {
    const { cover, target, mobile, scale, frames, body, tabs, position } = view;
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
    addPaperFrame(view, angle, offset);
    frames.cast.push({ offset, opacity: .55 * lift ** .8,
        transform: `scaleX(${light.cast}) skewY(${radians(Math.atan(light.reach))})` });
    for (const [name, pose] of Object.entries(strapTransform(latch, scale))) {
        frames[name].push({ offset, ...pose });
    }
    // 书口沿板面法线向下。正视时完全收在板下，镜头移到侧面后才会看见截面。
    const edge = coverDepthFactor(angle);
    const depth = body.section.closed * edge * scale;
    addSpineFrame(view, angle, z, offset, depth);
    frames.rear.push({ offset, transform: shift(depth * BOOK.edgeX, depth * BOOK.edgeY, 0) });
    frames.fore.push({ offset, transform: `rotateY(90deg) scaleX(${edge})` });
    frames.foot.push({ offset, transform: `scaleY(${edge})` });
    // 桌面夹持点随纸芯回转，合书时燕尾仍从书口伸出。手机的实物签随书口出画，导航留在安全区。
    const held = 1 - eased;
    const navigation = mobile ? `translateY(${round(-held * 112)}%)`
        : `${shift(tabs.x * held, tabs.y * held, .2 - 8 * held)} `
            + `scale(${round(1 + (tabs.scaleX - 1) * held)}, ${round(1 + (tabs.scaleY - 1) * held)})`;
    frames.navigation.push({ offset, transform: navigation });
    // 已经过的章节随前板抬起，两组燕尾到书口的距离一致。
    if (!mobile && position > (body.material.chapters?.preface ?? bookPosition('preface'))) {
        const transform = `${shift(tabs.x * held, tabs.y * held, -body.section.board * scale)} `
            + `scale(${round(1 + (tabs.scaleX - 1) * held)}, ${round(1 + (tabs.scaleY - 1) * held)})`;
        (frames.frontTabs ??= []).push({ offset, transform });
    }
    return true;
}

export function paintCover(view, parts, pose) {
    for (const frames of Object.values(view.frames)) frames.length = 0;
    if (!projectCover(view, pose, 0)) return false;
    for (const [name, [frame]] of Object.entries(view.frames)) {
        if (!parts[name]) continue;
        const { style } = parts[name];
        if (frame.transform) style.transform = frame.transform;
        if (frame['--fill'] !== undefined) style.setProperty('--fill', frame['--fill']);
        if (frame.opacity !== undefined) style.opacity = frame.opacity;
    }
    return true;
}

function sizeCover({ scene, board }, motion) {
    const { cover } = motion;
    scene.style.setProperty('--board-width', px(cover.width));
    scene.style.setProperty('--board-depth', px(motion.thickness));
    scene.style.setProperty('--sheet-block', px(motion.stack));
    scene.style.setProperty('--strap-depth', px(motion.strap));
    board.style.transform = `translateZ(${px(motion.thickness / 2)})`;
}

// 手指已抓住时先解扣，给纸面解码留出时间。两者只交接一次，未就绪绝不抬板。
export function liftClasp(parts, cover, position, mobile, playback, start, material) {
    const target = { ...cover, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight };
    const view = createCoverView(cover, target, position, mobile, material);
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

export function createCoverMotion(cover, target, { position = 0, closing = false, duration = 1180, initial, mobile = false, material } = {}) {
    const view = createCoverView(cover, target, position, mobile, material);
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
    edge.append(layer('corner'), layer('corner'));
    const light = layer('light');
    const shade = layer('shade');
    const cast = layer('cast-shadow');
    const volume = layer('volume');
    const rear = document.createElement('i');
    rear.className = 'book-backboard';
    const fore = layer('fore');
    const foot = layer('foot');
    volume.append(rear, foot);
    if (tabs) volume.append(tabs.cloneNode(true));
    const straps = createFastener(cover.querySelector('.closed-book-clasp'));
    const { mount, clasp } = straps;
    if (clasp) clasp.style.transform = bounds.claspTransform || 'none';
    cover.append(light);
    back.append(shade);
    board.append(cover, edge, back);
    leaf.append(board);
    scene.append(volume, fore, cast, leaf, mount);
    leaf.style.transform = 'none';
    board.style.transform = bounds.transform;
    return { scene, leaf, board, face: cover, back, edge, light, shade, cast, rear, fore, foot, ...straps };
}

export function mountCoverPages(parts, motion, cover, target, book, lining, navigation) {
    const { scene, board, face, back, edge } = parts;
    if (!motion.mobile) {
        // 开合时仍沿封板法线压出金字和铜帽，背衬与封板一起遮住背面。
        face.classList.add('binding-embossed');
        mountLettering(face, motion.scale);
        const { center, diameter } = coverCorner(cover.width);
        for (const y of [center, cover.height - center]) {
            snap(board, 'binding-rivet', cover.width - center, y, diameter, BOOK.tabStud * motion.scale);
        }
    }
    for (let i = 0; i < SPINE_PANELS; i++) {
        const panel = layer('spine');
        panel.style.setProperty('--spine-dark', spineTones[i]);
        panel.style.setProperty('--spine-bright', spineTones[i + 1]);
        parts[`spine${i}`] = panel;
        scene.append(panel);
    }
    sizeCover(parts, motion);

    // 这里换算的是两张已按阅读区排版的纸面纹理。实物封板、侧面及所有五金只接受同一刚体变换。
    const { joint, fold, sheetScale: scale } = motion;
    const sheet = `scale(${scale}, ${cover.height / target.height})`;
    const aperture = layer('window');
    parts.aperture = aperture;
    Object.assign(aperture.style, { width: px(target.width - fold), height: px(target.height) });
    if (!motion.mobile) book.style.left = px(-target.width - fold);
    aperture.append(book);
    scene.append(aperture);
    // 纸口和上下两道截面止于实测的纸张边界。手机没有左页，按封板外伸量让出板边。
    const { paper } = target;
    if (paper) {
        edge.style.setProperty('--sheet-trim', px((paper.left - target.left + target.width) * scale));
        edge.style.setProperty('--sheet-head', px((paper.top - target.top) * cover.height / target.height));
        // 立起的纸层和贴在后板上的织带以同一条地脚为界。
        scene.style.setProperty('--sheet-tail', px((target.top + target.height - paper.bottom) * cover.height / target.height));
    } else edge.style.setProperty('--sheet-trim', px(BOOK.overhang * motion.scale));
    edge.append(layer('block'));
    if (lining) {
        // 折缝抬升时投影仍贴着承影的右页。
        aperture.append(parts.cast);
        parts.ribbon = scene.querySelector('.book-ribbon');
        parts.pageStack = lining.querySelector('.book-page-stack-left');
        back.style.width = px((target.width + fold) * scale);
        Object.assign(lining.style, { width: px(target.width * 2), height: px(target.height), transform: sheet });
        // 铜角与脊布底皮贴在封板上。只复制空的皮面，红金堵头布留在纸根，和两侧纸折一起转动。
        const inside = layer('inner');
        const turnIn = layer('sleeve');
        const shell = lining.cloneNode(false);
        shell.append(...lining.querySelectorAll('.book-corner-hardware'), lining.querySelector('.book-spine-lining').cloneNode(false));
        turnIn.append(shell);
        inside.append(turnIn);
        board.append(inside);
        lining.classList.add('book-transition-lining');
        const sleeve = layer('sleeve');
        sleeve.append(lining);
        back.append(sleeve);
    }
    if (navigation && lining) {
        const brand = navigation.querySelector('.brand-lockup');
        if (brand) {
            const label = document.createElement('div');
            label.className = 'book-transition-label';
            label.style.transform = `translate3d(${px(cover.width)}, 0, ${px(-motion.thickness - .2)}) rotateY(180deg) ${sheet}`;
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
            alignBinding(scene, tabs, target, motion.body.material);
            // 动画副本里的布签也只挂在一块板上。占位格保留右侧布签原有的纵向位置。
            const passed = tabs.querySelectorAll('.chapter-tab-left');
            if (passed.length) {
                const left = holder.cloneNode(false);
                const group = tabs.cloneNode(false);
                group.classList.add('book-front-tabs');
                for (const link of passed) {
                    const gap = document.createElement('span');
                    gap.style.height = 'var(--tab-height)';
                    link.replaceWith(gap);
                    const { chapters, paper } = motion.body.material;
                    const page = chapters?.[link.dataset.routeLink] ?? bookPosition(link.dataset.routeLink);
                    link.style.setProperty('--tab-z', px(-page * paper * motion.scale));
                    group.append(link);
                }
                left.append(group);
                board.append(left);
                parts.frontTabs = group;
            }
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
