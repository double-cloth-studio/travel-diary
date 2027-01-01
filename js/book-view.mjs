import { BOOK, bookSection, createCoverBody, deskShadow, foldOffset } from './book-model.mjs?v=4.1.14';
import { arc, bindingFrame, coverCorner, createFastener, emboss, mountLettering, part, placeFastener, rim,
    shoulderProfile, snap } from './book-cover.mjs?v=4.1.14';
import { createRibbon, ribbonAnchor, ribbonState } from './ribbon-model.mjs?v=4.1.14';
import { ribbonSections, setRibbonWeave } from './book-ribbon.mjs?v=4.1.14';
import { chapterSeat } from './bookmark-model.mjs?v=4.1.14';
import { mountTab, tabShape } from './bookmarks.mjs?v=4.1.14';
import { cloneTurningPage, createPaperSampler, restoreYearBookmarks } from './book-snapshot.mjs?v=4.1.14';
import { createTurnPlayback } from './book-motion.mjs?v=4.1.14';

const px = n => `${n}px`;
const upright = [0, 0, 0, 1];
const pitchLimit = 88;
const spineRadiusRatio = BOOK.spineRadius / bookSection(0).board;
const ray = deskShadow(0, 0, 1);
const liftRatio = .1;
const gutterLimit = 58; // 与 --binding-half 的上限一致，分条回退时只在书沟附近增加遮光层。

// 两轴各自记录角度，再按固定顺序合成。斜拖不会累积绕视线方向的倾斜。
export function moveView(yaw, pitch, horizontal, vertical) {
    const angle = yaw + horizontal;
    return { yaw: angle - 360 * Math.round(angle / 360), pitch: Math.max(-pitchLimit, Math.min(pitchLimit, pitch + vertical)) };
}

// 先绕书脊，再绕屏幕横轴。单位四元数让回正能沿最短弧插值。
export function rotateView([x, y, z, w], horizontal, vertical) {
    const degrees = Math.hypot(horizontal, vertical);
    if (!degrees) return [x, y, z, w];
    const half = degrees * Math.PI / 360;
    const s = Math.sin(half) / degrees, c = Math.cos(half);
    const a = vertical * s, b = horizontal * s;
    const next = [c * x + a * w + b * z, c * y + b * w - a * z,
        c * z + a * y - b * x, c * w - a * x - b * y];
    const length = Math.hypot(...next);
    return next.map(n => n / length);
}

// 取景时为上方提示和侧边扣带留出空间。只有书壳本身已放不下时才按包围球退远。
export function viewFrame({ width, height, depth, roomX, roomY, side = 0 }) {
    const distance = Math.max(width, height) * 6;
    if (width <= 2 * roomX && height <= 2 * roomY) {
        const scale = Math.min(1, 2 * (roomX - side) / width, 2 * (roomY - 40) / height);
        if (scale > 0) return { distance, scale };
    }
    const radius = Math.hypot(width, height, depth) / 2;
    const room = Math.min(roomX, roomY);
    const scale = Math.min(.92, room / (radius * Math.hypot(1, room / distance)));
    return { distance, scale };
}

export function viewTransform(camera, [x, y, z, w], zoom = 1) {
    const scale = camera.scale * zoom;
    // 取等价的短弧，让连续转过多圈后仍可直接回正。
    const sine = Math.hypot(x, y, z);
    const angle = 2 * Math.atan2(sine, Math.abs(w)) * (w < 0 ? -1 : 1);
    const rotation = sine < 1e-10 ? 'rotateY(0deg)' : `rotate3d(${x / sine},${y / sine},${z / sine},${angle}rad)`;
    // 同时放大投影距离，保证放大后仍具有原来的透视关系。
    return `perspective(${px(camera.distance * zoom)}) scale3d(${scale},${scale},${scale}) ${rotation}`;
}

// 子层与书共用姿态。先抵消相机透视，再将各点沿平行光投到同一张桌面，
// 最后按桌面到相机的距离统一缩放。保留 z 直到外层合成，避免奇异矩阵让侧面被剔除。
function projectToDesk(height, distance = Infinity) {
    const scale = 1 / (1 + height / distance);
    const offset = deskShadow(0, 0, height * scale);
    return `translate(${px(offset.x)},${px(offset.y)}) scale(${scale}) `
        + `matrix3d(1,0,0,0, 0,1,0,0, ${ray.x},${ray.y},1,${1 / distance}, 0,0,0,1)`;
}

export function viewShadow({ width, height, thickness }, { scale, distance }, [x, y, z, w], zoom = 1) {
    // 旋转矩阵第三行给出三条边各自的竖向分量。让最低的书角始终离桌一小段距离。
    const extent = Math.abs(x * z - w * y) * width + Math.abs(y * z + w * x) * height
        + Math.abs(.5 - x * x - y * y) * thickness;
    return projectToDesk((extent + height * liftRatio) * scale * zoom, distance * zoom);
}

// 以阅读面为原点，正 z 朝向读者。截面只画四道窄边，不为档案里的每张纸建立元素。
function slice(volume, name, top, left, right = left, depth = Math.max(left, right)) {
    const side = part(volume, 'binding-slice ' + name);
    side.style.transform = `translateZ(${px(top)})`;
    side.style.setProperty('--depth', px(depth));
    side.style.setProperty('--drop-left', px(depth - left));
    side.style.setProperty('--drop-right', px(depth - right));
    for (const edge of ['head', 'tail', 'left', 'right']) part(side, 'binding-' + edge);
    return side;
}

// 握住摊开的书时，两块封板从各自的内缘向上收，整段脊布仍在原位。
export function boardHinges(width, spine) {
    const angle = 6.5 * Math.PI / 180;
    return [{ pivot: (width - spine) / 2, angle }, { pivot: (width + spine) / 2, angle: -angle }];
}

// 纸根留在脊布上。越过折槽后平滑转向封板，外书口的整段厚度沿封板法线量取。
function bendPoint(x, z, hinge) {
    if (!hinge) return { x, z };
    const { pivot, angle } = hinge;
    const distance = (pivot - x) * Math.sign(angle);
    if (distance <= 0) return { x, z };
    // 纸面越高，随板转动时向书沟偏移越多。拉长厚侧的过渡，避免挤窄书肩图文。
    const turn = angle * Math.min(1, distance / Math.max(96, 2.5 * z));
    const c = Math.cos(turn), s = Math.sin(turn);
    return { x: pivot + (x - pivot) * c + z * s, z: z * c + (pivot - x) * s };
}

// 排版和立体图文从同一道纸折向两边量。u 是实测纸幅内的取样位置，只有封板收拢改变横向投影。
export function spreadProfile(width, left, right, compact = false, pixels = 0, hinges = []) {
    const half = width / 2;
    const fold = half + foldOffset(left, right);
    const seam = Math.round(pixels * fold / width);
    const stops = compact ? [0, .04, .13, .29, .51, .78, 1]
        : [0, .016, .04, .075, .12, .18, .26, .36, .48, .62, .77, .9, 1];
    const side = (edge, sign, span, columns, hinge) => stops.map(stop => {
        // 两栏独立取整，缝底和外书口各自精确落在图集列线上。
        const count = Math.round(stop * columns);
        const t = columns ? count / columns : stop;
        const u = fold + sign * span * t;
        // 按这一侧的实际纸幅限制拱高，避免封板收拢后靠近书口的斜面拉宽图文。
        const rise = Math.min(span * .065, half * .032 + edge * .31);
        const stock = edge * (1 - (1 - t) ** Math.min(8, .75 * span / edge));
        const arch = rise * 6.75 * t * (1 - t) ** 2;
        const surface = bendPoint(u, stock + arch, hinge);
        // 只在纸背收齐各帖。过渡距离大于平滑曲线的最大斜率乘以叠厚，避免厚册切边折返。
        const s = Math.max(0, 1 - span * t / Math.max(72, 1.8 * edge));
        const base = bendPoint(u + sign * edge * s * s * (3 - 2 * s), arch * rise / (rise + .55 * stock), hinge);
        const spread = !t ? 1 : edge ? (base.x - surface.x) / (sign * edge) : 0;
        return { u, column: seam + sign * count, ...surface, underside: base.z, spread };
    });
    return [...side(left, -1, fold, seam, hinges[0]).reverse(), ...side(right, 1, width - fold, pixels - seam, hinges[1]).slice(1)];
}

// 纸层越深，根部离当前页缝越远。每张纸在脊背占一份纸厚，向外逐渐收齐到同一书口。
export function layerPoint(point, edge, fraction) {
    return {
        x: point.x + edge * fraction * point.spread,
        z: point.z + fraction * (point.underside - point.z)
    };
}

// 每道截面只光栅化一组深浅线条。各层取纸面与底面之间的同一比例，在包角处接到书口。
function grain(width, height, path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const lines = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    lines.setAttribute('d', path);
    svg.append(lines, lines.cloneNode(true));
    return svg;
}

// 正面按排版宽度取样。背面沿实测截面铺设，由地脚反向伸向天头，法线向下。
export function pageTransform(a, b, peak, back = false) {
    const span = back ? b.x - a.x : b.u - a.u;
    const sign = back ? -1 : 1;
    return `matrix3d(${(b.x - a.x) / span},0,${(b.z - a.z) / span},0,0,${sign},0,0,0,0,${sign},0,${a.x},0,${a.z - peak},1)`;
}

// 正视交接时消去板角引起的水平缩短。插值期间相邻纸带始终共用端点。
export function flatPageOffset(a, b) {
    const scale = (b.u - a.u) / (b.x - a.x);
    return { scale: `${scale} 1`, translate: px(a.u - a.x * scale) };
}

// 最底层与切边共用顶点。书沟左右的两列纸根各自终止于脊布，不能跨过页缝连成一块平面。
function lineUnderside(block, bottom, peak) {
    const shade = z => `rgb(72 38 11 / ${.48 - .29 * Math.min(1, z / 18)})`;
    for (let i = 1; i < bottom.length; i++) {
        const a = bottom[i - 1], b = bottom[i];
        const span = b.x - a.x;
        const strip = part(block, 'binding-underside');
        strip.style.width = px(span + .45);
        strip.style.transform = pageTransform(a, b, peak, true);
        strip.style.setProperty('--shade-start', shade(a.z));
        strip.style.setProperty('--shade-end', shade(b.z));
    }
}

function curvedEdges(block, points, { width, height }, peak, depths) {
    const outline = [...points];
    let path = '';
    const center = (points.length - 1) / 2;
    for (const left of [false, true]) {
        const half = left ? points.slice(0, center + 1) : points.slice(center);
        const edge = depths[left ? 0 : 1];
        const project = (point, fraction) => layerPoint(point, left ? -edge : edge, fraction);
        const bottom = half.map(point => project(point, 1));
        const index = left ? 0 : half.length - 1;
        const a = half[index], b = bottom[index];
        const cut = block.querySelector(left ? '.binding-left' : '.binding-right');
        // 外书口从最上层沿法线落到衬纸，和天头、地脚的两条切边共用端点。
        Object.assign(cut.style, { left: px(a.x), width: px(edge),
            transform: `translateZ(${px(a.z - peak)}) rotateY(${Math.atan2(a.z - b.z, b.x - a.x)}rad)` });
        lineUnderside(block, bottom, peak);
        outline.push(...bottom.reverse());
        let side = '';
        for (let n = 0, depth = 1; depth < edge; depth += 2.6 + .65 * Math.sin(++n * 2.3)) {
            const t = depth / edge;
            path += 'M' + half.map(point => {
                const { x, z } = project(point, t);
                return `${x.toFixed(2)} ${(peak - z).toFixed(2)}`;
            }).join('L');
            const x = depth;
            const bow = edge * .14 * t * (1 - t);
            side += `M${x} 0Q${x - bow} ${height / 2} ${x} ${height}`;
        }
        if (side) cut.append(grain(edge, height, side));
    }
    const polygon = outline.map(({ x, z }) => `${100 * x / width}% ${px(peak - z)}`);
    block.style.setProperty('--section-cut', `polygon(${polygon.join(',')})`);
    const svg = grain(width, peak, path);
    block.querySelector('.binding-head').append(svg);
    block.querySelector('.binding-tail').append(svg.cloneNode(true));
}

// 旋转期间纸面不再滚动。只取一次裁过的可见图文，再将同一幅画面铺到相邻切面上。
function mountSpread(book, pages, block, points, peak, { width, height }, pixels, ready) {
    const seam = points[(points.length - 1) / 2];
    const spans = [seam.u, width - seam.u];
    const columns = [seam.column, pixels - seam.column];
    const restore = (page, copy) => {
        if (page.scroll) copy.scrollTop = page.scroll;
        restoreYearBookmarks(copy, page.years);
    };
    const atlas = document.createElement('canvas');
    // 堵头布与缝底的偏移已经按当前左右纸量算好。两种取样方式直接沿用阅读面的折线。
    const fold = book.querySelector('.book-fold').style.transform;
    block.style.setProperty('--fold-transform', fold);
    function mountSource(host) {
        const source = part(host, 'book-page-atlas');
        source.setAttribute('drawable', '');
        Object.assign(source.style, { width: px(width), height: px(height) });
        source.style.setProperty('--left-sheet', px(seam.u));
        pages.forEach(({ copy }, i) => {
            copy.style.width = px(spans[i]);
            copy.style.left = px(i ? seam.u : 0);
        });
        source.append(...pages.map(page => page.copy));
        part(source, 'binding-gutter', 'span');
        for (const page of pages) restore(page, page.copy);
        return source;
    }
    let timer, disposed = false;
    function detachSource() {
        disposed = true;
        clearTimeout(timer);
        atlas.onpaint = null;
        atlas.remove();
        atlas.replaceChildren();
        pages.length = 0;
    }
    function dispose() {
        detachSource();
        atlas.width = 0;
    }
    function build(image) {
        if (disposed) return;
        const fragment = document.createDocumentFragment();
        const pending = [], folds = [];
        const samples = image ? null : pages.map(page => createPaperSampler(page.copy));
        for (let i = 0; i < points.length - 1; i++) {
            const { u, column } = points[i], next = points[i + 1];
            const side = column < seam.column ? 0 : 1;
            const start = u - (side ? seam.u : 0);
            const span = spans[side];
            // 相邻两条各有一列抗锯齿边。图集与分条都借用下段的两列原图，遇到装订线立即止步。
            const size = Math.min(side ? pixels : seam.column, next.column + 2) - column;
            const length = size * span / columns[side];
            const strip = part(fragment, 'binding-page', image ? 'canvas' : 'div');
            strip.style.width = px(length);
            strip.style.transform = pageTransform(points[i], next, peak);
            // 椭圆纸边只在整页上裁一次。纸带保持矩形，避免逐帧重绘各自的裁剪蒙版。
            folds.push([strip, flatPageOffset(points[i], next)]);
            if (image) {
                // 图集已含两侧的破边与明暗，直接把画布作为纸面，避免每段再叠一层整页装饰。
                strip.width = size;
                strip.height = atlas.height;
                const context = strip.getContext('2d');
                if (!context) return build(false);
                // 不再二次缩放小数像素宽的字形，重叠处复用相邻条的同一列像素。
                context.drawImage(atlas, column, 0, size, atlas.height, 0, 0, size, atlas.height);
            } else {
                strip.style.setProperty('--half-page', px(span));
                strip.style.setProperty('--shade-offset', px(-start));
                const copy = samples[side](start, length);
                Object.assign(copy.style, { width: px(span), left: px(-start) });
                strip.append(copy);
                // 与图集同样先画破边，再把整幅中缝按排版坐标分给相邻的纸带。
                if (u <= seam.u + gutterLimit && u + length >= seam.u - gutterLimit) {
                    part(strip, 'binding-gutter', 'span').style.left = px(seam.u - u);
                }
                pending.push([pages[side], copy]);
            }
        }
        block.append(fragment);
        for (const [page, copy] of pending) restore(page, copy);
        // 分条可能分批到达合成器。用整幅图集或已裁好的原副本盖住曲面，正视时图文完全重合。
        const backing = image ? atlas : part(block, 'binding-atlas');
        if (image) {
            detachSource();
            atlas.className = 'binding-spread-base';
            block.append(atlas);
        } else {
            backing.classList.add('binding-spread-base');
            mountSource(backing);
            dispose();
        }
        ready(folds, backing);
    }
    // 支持 HTML 绘制的设备只排版一次双页。其余浏览器沿用翻页模块的裁剪取样。
    if (!atlas.requestPaint || !globalThis.CanvasRenderingContext2D?.prototype.drawElementImage) {
        build(false);
        return dispose;
    }
    atlas.width = pixels;
    atlas.height = Math.ceil(height * pixels / width);
    atlas.className = 'binding-atlas';
    atlas.setAttribute('content', 'drawable');
    // 图集在真实页面后独立排版，不受尚未显现的立体书芯影响。
    atlas.style.setProperty('--fold-transform', fold);
    book.append(atlas);
    const source = mountSource(atlas);
    atlas.onpaint = () => {
        if (disposed || !atlas.isConnected) return;
        const context = atlas.getContext('2d');
        if (!context) return build(false);
        try {
            context.drawElementImage(source, 0, 0, atlas.width, atlas.height);
        } catch (error) {
            if (!(error instanceof DOMException)) throw error;
            return build(false);
        }
        build(true);
    };
    timer = setTimeout(() => build(false), 600);
    try {
        atlas.requestPaint();
    } catch (error) {
        if (!(error instanceof DOMException)) throw error;
        build(false);
    }
    return dispose;
}

// 方背的两个转角按开合书用的包皮半径收圆，中间保持平直。展开后两道压槽向内凹。
export function caseProfile(width, board, closed) {
    const radius = board * spineRadiusRatio;
    const points = closed
        ? [0, 1, 2, 3].map(i => {
            const angle = i * Math.PI / 6;
            return { x: radius * (1 - Math.cos(angle)), z: -radius * Math.sin(angle) };
        })
        : [[0, 1], [.08, .51], [.16, .92], [.28, 1.48]].map(([t, depth]) => ({ x: width * t, z: -depth * board }));
    return [...points, ...points.map(({ x, z }) => ({ x: width - x, z })).reverse()];
}

// 皮革从圆角切点搭上封板，越过脊肩，压进铰槽后收平。前后板共用轮廓，截面也沿相同折线封口。
function mountShoulder(volume, scale, total, back) {
    const wrap = part(volume, 'binding-wrap');
    if (back) wrap.style.transform = `translateZ(${px(-total)}) scale3d(1,1,-1)`;
    const w = BOOK.shoulder * scale, h = BOOK.leather * scale;
    const points = shoulderProfile;
    wrap.style.width = px(points.at(-1)[0] * w);
    wrap.style.setProperty('--depth', px(h));
    wrap.style.setProperty('--joint-cut', `polygon(${points.map(([x, z]) => `${px(x * w)} ${px(z * h)}`)})`);
    for (const end of ['head', 'tail']) part(wrap, 'binding-' + end);
    for (let i = 1; i < points.length; i++) {
        const [x, z, color] = points[i - 1];
        const dx = (points[i][0] - x) * w, dz = (points[i][1] - z) * h;
        const band = part(wrap, 'binding-fold');
        // 端点按实长配色。多铺的部分只延续末色，防止窄面取整后露出底板。
        const length = Math.hypot(dx, dz);
        band.style.width = px(Math.ceil(length + .3));
        // 纹理留在样式表内解析，避免内联背景在子路径下按 HTML 地址寻找纸纹。
        band.style.setProperty('--fold-tone', `linear-gradient(90deg,${color},${points[i][2]} ${px(length)})`);
        band.style.transform = `translate3d(${px(x * w)},0,${px(z * h)}) rotateY(${-Math.atan2(dz, dx)}rad)`;
    }
}

function mountSpine(volume, width, board, closed, name) {
    const joint = part(volume, 'binding-joint');
    const points = caseProfile(width, board, closed);
    const depth = -points[3].z;
    joint.style.width = px(width);
    joint.style.setProperty('--depth', px(depth));
    const profile = points.map(({ x, z }) => `${px(x)} ${px(-z)}`);
    joint.style.setProperty('--joint-cut', `polygon(0 0,${profile.join(',')},100% 0)`);
    part(joint, 'binding-head');
    part(joint, 'binding-tail');
    for (let i = 1; i < points.length; i++) {
        const { x, z } = points[i - 1];
        const span = points[i].x - x;
        const dz = points[i].z - z;
        const crease = i <= 2 || i >= points.length - 2;
        const panel = part(joint, closed && i !== 4 ? 'binding-round' : crease ? 'binding-hinge' : 'binding-spine');
        panel.style.width = px(Math.hypot(span, dz) + .25);
        panel.style.transform = `translate3d(${px(x)},0,${px(z)}) rotateY(${-Math.atan2(dz, span)}rad)`;
        if (i === 4) {
            const title = part(panel, 'binding-title');
            title.textContent = name;
            emboss(title, -board * .1);
        }
    }
}

// 两道直边止于铜角切点。左封板反向绕行，保证两边的侧壁法线都朝外。
function boardCorners(panel, width, height, depth, head, tail, left = false) {
    for (const bottom of [false, true]) {
        const radius = bottom ? tail : head;
        const bend = arc(radius, 5, Math.PI / 2).map(([x, y]) => {
            const offset = 2 * radius - y;
            return [left ? x : width - x, bottom ? height - offset : offset];
        });
        rim(panel, bottom === left ? bend : bend.reverse(), depth);
    }
}

// 书脊和封板使用同厚的板芯。圆角以外的厚度向书内延伸，形成纸帖实际贴合的脊布面。
function mountClosedBlock(volume, { material, section }, scale, { width, height }, corner) {
    const board = section.board * scale, total = section.closed * scale;
    const stock = section.total * scale, clearance = material.clearance * scale;
    const root = section.paperRoot * scale;
    volume.style.setProperty('--overhang', px(material.overhang * scale));
    volume.style.setProperty('--band-lip', px(material.bandLip * scale));
    volume.style.setProperty('--board-depth', px(board));
    for (const back of [false, true]) mountShoulder(volume, scale, total, back);
    // 铜角的外沿是四分之一圆。两道直边止于切点，前后板各自用相同的弦段封住圆角。
    const bend = corner.radius;
    volume.style.setProperty('--board-radius', px(bend));
    volume.style.setProperty('--corner-lip', px(corner.size - bend));
    for (const panel of [slice(volume, 'binding-board', -total + board, board),
        slice(volume, 'binding-board binding-front', 0, board)]) {
        boardCorners(panel, width, height, board, bend, bend);
    }
    const lining = slice(volume, 'binding-lining', -board, stock + clearance);
    lining.style.width = px(root);

    // 只在天头、地脚和外书口内缩。背衬单列，纸厚与书签所在的纸缝按同一张纸计量。
    const paper = slice(volume, 'binding-paper', -board, stock);
    const guard = slice(volume, 'binding-guard', -board - stock, clearance);
    paper.style.inset = guard.style.inset = `var(--overhang) var(--overhang) var(--overhang) ${px(root)}`;
    const gauge = material.paper * scale;
    paper.style.setProperty('--grain-step', px(Math.ceil(2 / gauge) * gauge));
}

// 直接使用开合书的折轴和扣点，去掉正面阅读时的桌面投影。所有尺寸按书高换算，展开不拉长扣带。
function mountFastener(volume, source, body, frame, frontBoard, base, shadow) {
    const { material, section, clasp } = body;
    const { scale, latch } = frame;
    const parts = createFastener(source.cloneNode(false), true);
    const { mount, stem, clasp: band, inside } = parts;
    const pose = placeFastener(parts, frame);
    volume.append(mount);
    const depth = material.strapGap * scale;
    const length = material.strap * scale, width = material.strapWidth * scale;
    const pivot = latch.height * scale, seat = material.claspSeat * scale;
    const rise = material.snapRise * scale;
    mount.style.transform = `translateZ(${px(base + pivot)})`;
    mount.style.setProperty('--strap-band-radius', px(width / 2));
    const span = latch.stem * scale;
    const reverse = part(stem, 'binding-stem-back');
    part(reverse, 'book-transition-strap-surface');
    // 横轴沿短带的宽向穿过两层皮的中面。短带绕它起落，不会带着后封上的铆柱一起倾斜。
    const radius = clasp.axleRadius * scale;
    const axle = part(stem, 'binding-axle');
    const pin = snap(axle, 'binding-barrel', 0, 0, 2 * radius, width / 2);
    pin.style.setProperty('--pin-back', px(-width / 2));
    rim(stem, [[span, width], [0, width * .75]], depth);
    rim(stem, [[0, width * .25], [span, 0]], depth);
    snap(stem, 'binding-rivet', clasp.rivetOffset * scale, width / 2, 2 * pivot, rise * .5);

    // 缝片伸出后封的部分和扣座共用侧壁。座面、铆柱和背面钉帽在同一个固定坐标系里。
    const root = part(mount, 'binding-seat');
    const reach = clasp.seatWidth * scale;
    root.style.setProperty('--seat-width', px(reach));
    const rx = reach * .65, ry = width * .27;
    root.style.setProperty('--seat-radius', px(rx));
    const corner = arc(1, 4, Math.PI / 2).map(([x, y]) => [reach - x * rx, (2 - y) * ry]);
    const opposite = corner.map(([x, y]) => [x, width - y]).reverse();
    rim(root, [[0, 0], ...corner, ...opposite, [0, width]], pivot);
    snap(root, 'binding-bearing', seat, width / 2, 2 * pivot, depth - radius);
    snap(root, 'binding-post', seat, width / 2, radius, depth);
    const inset = length * .72 - seat;
    const patch = part(root, 'binding-patch');
    patch.style.width = px(inset + reach);
    patch.style.transform = `translateZ(${px(-pivot)}) rotateX(180deg)`;
    patch.style.setProperty('--snap-offset', px(inset + seat));
    snap(patch, 'binding-rivet', inset + seat, width / 2, 2 * pivot, rise * .5);

    // 缝片的圆头贴在后封上，长带的直边则一直铺到折缝。
    band.style.width = px(length);
    const end = arc(width / 2, 8, Math.PI);
    for (const [face, size] of [[patch, inset], [band, length]]) {
        rim(face, [[size, width], ...end, [size, 0]], depth);
    }
    // 扣座随封板投影，另外两段沿用各自的折角，不复制针脚、铆钉和侧壁。
    const pad = part(shadow, 'book-cast-seat');
    Object.assign(pad.style, { width: px(reach), transform: `translateZ(${px(base)})` });
    for (const [size, face] of [[span, pose.stem], [length, pose.clasp]]) {
        const strip = part(shadow, 'book-cast-strap');
        Object.assign(strip.style, { width: px(size), left: `calc(100% + ${px(seat)})`,
            transform: `${mount.style.transform} ${face.transform}` });
    }
    const center = length - material.catchRadius * scale;
    snap(band, 'binding-cap', center, width / 2, length * .4, rise);
    if (frontBoard) {
        snap(inside, 'binding-socket', center, width / 2, length * .37, rise * .55);
        // 展开后公扣位于左板外面，与打开的皮带分别朝向书壳外侧和纸面。
        const holder = part(frontBoard, 'binding-stud');
        holder.style.transform = `translateZ(${px(-section.board * scale)}) rotateY(180deg)`;
        snap(holder, 'binding-rivet', seat - material.catchRadius * scale, 0, length * .2, rise);
    }
    return mount;
}

function mountHandle(volume, face, { left, top, width, height }, box, scale, shadow) {
    const depth = BOOK.strapGap * scale;
    const pull = part(volume, 'binding-handle');
    const seat = { left: px(left - box.left), top: px(top - box.top), width: px(width), height: px(height),
        transform: `translateZ(${px(depth)})` };
    Object.assign(pull.style, seat);
    Object.assign(part(shadow, 'book-cast-handle').style, seat);
    pull.style.setProperty('--strap-depth', px(depth));
    pull.append(face.cloneNode(true));
    rim(pull, [[0, 0], [width, 0], [width, height], [0, height], [0, 0]], depth);
    for (const y of [9, height - 9]) snap(pull, 'binding-rivet', width - 9, y, 6, BOOK.snapRise * scale * .6);
}

// 从纸根到地脚沿用织带模型的实际高度。只让织纹搭接，带身中段没有横向切口。
function mountRibbon(volume, { material, position }, box, paper, { scale, camera }, base, shadow) {
    const body = createRibbon({ material });
    const anchor = ribbonAnchor(body, Number(position > 0), position);
    const width = body.width * scale, depth = body.gauge * scale;
    const inset = paper ? (box.bottom - paper.bottom) / scale : material.overhang;
    const sections = ribbonSections(anchor, ribbonState(), inset);
    // 平放时织带装在右板上，拿起后沿用同一条书肩作为起点。
    const x = position ? box.width / 2 + camera.x : 0;
    const ribbon = part(volume, 'binding-bookmark');
    ribbon.style.transformOrigin = px(x) + ' top';
    for (const [i, { start, end, across, normal }] of sections.entries()) {
        const strip = part(ribbon, 'binding-ribbon');
        const length = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
        const last = i === sections.length - 1;
        const height = length * scale;
        const a = [across.x, across.y, across.z], n = [normal.x, normal.y, normal.z];
        const b = [(end.x - start.x) / length, (end.y - start.y) / length, (end.z - start.z) / length];
        const origin = [x + start.x * scale, start.y * scale, base + start.z * scale]
            .map((v, j) => v - width * a[j] / 2 + depth * n[j] / 2);
        const panel = { width: px(width), height: px(height), fontSize: px(scale * .01),
            transform: `matrix3d(${a},0,${b},0,${n},0,${origin},1)` };
        Object.assign(strip.style, panel);
        if (i) Object.assign(part(shadow, 'book-cast-ribbon').style, panel);
        part(strip, 'ribbon-weave');
        const back = part(strip, 'ribbon-weave');
        if (i) setRibbonWeave(strip, i - 1);
        back.style.transform = `translateZ(${px(-depth)}) rotateY(180deg) scaleX(-1)`;
        rim(strip, [[width, 0], [width, height]], depth);
        rim(strip, [[0, height], [0, 0]], depth);
        if (last) rim(strip, [[width, height], [width / 2, height * .46], [0, height]], depth);
    }
    return ribbon;
}

// 风玫瑰由牛皮本身压起。表面和侧壁共用轮廓，斜视时只露出薄薄的皮边。
function mountCompass(back, width, scale) {
    const size = Math.min(width * .36, BOOK.height * scale * .27);
    const rise = .00075 * scale;
    const stamp = part(back, 'binding-stamp');
    stamp.style.width = px(size);
    stamp.style.setProperty('--relief', px(rise));
    const points = Array.from({ length: 16 }, (_, i) => {
        const angle = i * Math.PI / 8;
        const radius = i % 2 ? .12 : i % 4 ? .32 : .5;
        return [size * (.5 + radius * Math.sin(angle)), size * (.5 - radius * Math.cos(angle))];
    });
    stamp.style.setProperty('--rose', `polygon(${points.map(([x, y]) => `${px(x)} ${px(y)}`).join(',')})`);
    rim(stamp, [...points, points[0]], rise);
    part(stamp, 'binding-dial');
    part(stamp, 'binding-rose');
    snap(stamp, 'binding-pivot', size / 2, size / 2, size * .067, .00035 * scale);
}

// 封板、内衬、扣件和桌面投影都绕同一条板边转动。
function mountWing(parent, { pivot, angle }) {
    const wing = part(parent, 'binding-wing ' + (angle > 0 ? 'binding-wing-left' : 'binding-wing-right'));
    wing.style.transformOrigin = px(pivot) + ' center';
    wing.style.transform = `rotateY(${angle}rad)`;
    return wing;
}

function mountVolume(refs, material, position, ready) {
    const { spread, shell, closedBookCover } = refs;
    const closed = position === 0;
    const book = spread.parentElement;
    const host = closed ? book.querySelector('.closed-book-depth') : book;
    const box = host.getBoundingClientRect();
    const paper = closed ? null : spread.getBoundingClientRect();
    const pull = closed ? null : refs.spine.querySelector('.brand-lockup');
    const handle = pull?.getBoundingClientRect();
    const lining = closed ? null : getComputedStyle(book);
    const headRadius = lining && parseFloat(lining.borderTopLeftRadius);
    const tailRadius = lining && parseFloat(lining.borderBottomLeftRadius);
    const body = createCoverBody(position, material);
    const frame = bindingFrame(body, closed ? box.width : box.width / 2, box.height, !closed);
    const { scale } = frame;
    const { section } = body;
    const board = section.board * scale;
    const total = section.closed * scale;
    const left = section.left * scale, right = section.right * scale;
    const links = shell.querySelectorAll('.chapter-tab');
    const tabs = closed ? host.querySelectorAll('.closed-book-tabs > i') : links;
    const marks = Array.from(tabs, (tab, i) => {
        const link = links[i];
        const seat = chapterSeat(link.dataset.routeLink, position, 1, material);
        const z = closed ? -section.board - seat.page * material.paper : seat.z;
        const rect = tab.getBoundingClientRect();
        const width = closed ? rect.width + material.overhang * scale + 1 : tab.offsetWidth;
        const height = closed ? rect.height : tab.offsetHeight;
        const x = closed ? box.width : (seat.left ? paper.left : paper.right) - box.left;
        const reach = closed ? rect.width : seat.left ? paper.left - rect.left : rect.right - paper.right;
        const y = rect.top - box.top + rect.height / 2;
        const shape = tabShape(link, width, height, width - reach, scale, seat.page === position, closed);
        if (!closed) shape.active = link.classList.contains('chapter-tab-active');
        return { shape, left: seat.left, x, y, z: z * scale };
    });
    // 先读完两页的可见范围、样式与滚动，再挂载立体节点，避免为整本临时模型强制排版。
    const pages = paper && [refs.leftPage, refs.rightPage].map(page => ({
        copy: cloneTurningPage(page), scroll: page.scrollTop, years: page.querySelector('.year-bookmarks')?.scrollLeft
    }));
    // 只复制空书壳和随板的装饰。原页、书签、扣带与接触影始终是一幅完整的阅读画面。
    const model = book.cloneNode(false);
    model.classList.add('book-view-model');
    model.setAttribute('aria-hidden', 'true');
    model.style.width = px(box.width);
    const front = closedBookCover.cloneNode(true);
    front.removeAttribute('id');
    front.removeAttribute('data-action');
    const name = front.querySelector('.closed-book-title').textContent;
    const strap = front.querySelector('.closed-book-clasp');
    strap.remove();
    front.querySelector('.closed-book-spine').remove();
    front.querySelector('.closed-book-stud').remove();
    mountLettering(front, scale);
    const casing = closed ? host.cloneNode(false) : model;
    const stacks = [];
    if (closed) {
        model.append(casing, front);
    } else {
        model.classList.add('binding-open');
        // 脊布和堵头布沿用平放时的原件，并补齐织边侧面。纸叠的斜投影只保留到倾转露出切边。
        for (const node of book.querySelectorAll('.book-spine-lining, .book-page-stack')) {
            const copy = node.cloneNode(true);
            if (node.classList.contains('book-page-stack')) stacks.push([copy, getComputedStyle(node).transform]);
            else part(copy.querySelector('.book-endbands'), 'binding-band-edge', 'span');
            model.append(copy);
        }
    }
    shell.append(model);
    const volume = part(casing, 'binding-volume');
    const shadow = document.createElement('div');
    shadow.className = 'book-view-shadow';
    const silhouette = part(shadow, 'book-cast-volume');
    silhouette.style.setProperty('--strap-line', book.style.getPropertyValue('--strap-line'));
    const base = closed ? -total : -board;
    const spine = closed ? total : section.openSpine * scale;
    const coverWidth = closed ? box.width : (box.width - spine) / 2;
    const hinges = closed ? [] : boardHinges(box.width, spine);
    const wings = hinges.map(hinge => mountWing(volume, hinge));
    const cast = hinges.map(hinge => mountWing(silhouette, hinge));
    let dispose, top = 0, tilt = 0;
    // 合书的斜投影只作用于地脚与带尾，扣座和布签在正视图中仍对齐封面的扣点和夹缝。
    const fastener = mountFastener(wings[1] ?? casing, strap, body, frame, wings[0], base, cast[1] ?? silhouette);
    const ribbon = mountRibbon(volume, { material, position }, box, paper, frame, base, silhouette);
    const rear = part(wings[1] ?? volume, 'binding-rear');
    rear.style.transform = `translateZ(${px(base)}) rotateY(180deg)`;
    const back = part(rear, 'binding-leather');
    mountCompass(back, coverWidth, scale);
    for (const corner of closedBookCover.querySelectorAll('.closed-book-corner')) back.append(corner.cloneNode(true));
    const corner = coverCorner(coverWidth);
    for (const y of [corner.center, box.height - corner.center]) {
        const head = part(wings[0] ?? volume, 'binding-pin');
        head.style.transform = `translateZ(${px(closed ? 0 : base)}) rotateY(${closed ? 0 : 180}deg)`;
        snap(head, 'binding-rivet', -corner.center, y, corner.diameter, BOOK.tabStud * scale);
        snap(rear, 'binding-rivet', corner.center, y, corner.diameter, BOOK.tabStud * scale);
    }
    mountSpine(volume, spine, board, closed, name);
    if (closed) {
        mountClosedBlock(volume, body, scale, box, corner);
    } else {
        mountHandle(wings[0], pull, handle, box, scale, cast[0]);
        // 前后封板分别止于压槽。书芯缝在中间的包背布上，两侧各留一段能弯折的包皮。
        volume.style.setProperty('--board-gap', px(spine / 2));
        volume.style.setProperty('--head-radius', px(headRadius));
        volume.style.setProperty('--tail-radius', px(tailRadius));
        volume.style.setProperty('--corner-size', px(corner.size));
        for (const [i, wing] of wings.entries()) {
            const side = i ? 'right' : 'left';
            const lining = part(wing, 'binding-inlay');
            for (const corner of book.querySelectorAll(`.book-corner-top-${side}, .book-corner-bottom-${side}`)) {
                lining.append(corner.cloneNode(true));
            }
            for (const y of [11, box.height - 11]) snap(wing, 'binding-rivet', i ? box.width - 11 : 11, y, 6, BOOK.tabStud * scale);
            const panel = slice(wing, 'binding-board binding-board-' + side, 0, board);
            boardCorners(panel, coverWidth, box.height, board, headRadius, tailRadius, !i);
        }
        // 打开的封面在左板背后。只复制封皮，扣带仍然跟随后板。
        const face = part(wings[0], 'binding-rear');
        face.style.transform = rear.style.transform;
        face.append(front);
        const compact = !globalThis.CanvasRenderingContext2D?.prototype.drawElementImage || navigator.hardwareConcurrency <= 4;
        // 总列数取偶数，恰好翻到一半时两栏严格镜像。
        const pixels = 2 * Math.ceil(paper.width / 2 * Math.min(1.5, window.devicePixelRatio || 1));
        const profile = spreadProfile(paper.width, left, right, compact, pixels, boardHinges(paper.width, spine));
        // 当前章节露出的印章沿最外一片纸面贴合。外端下垂到封板外缘时仍要留在内衬上方。
        const penultimate = profile.at(-2);
        const edge = profile.at(-1);
        const slope = (penultimate.z - edge.z) / (edge.x - penultimate.x);
        const trim = box.right - paper.right;
        tilt = Math.min(Math.atan(slope) - hinges[1].angle, Math.atan(right / trim));
        const peak = Math.max(...profile.map(point => point.z));
        top = peak;
        const block = slice(volume, 'binding-paper binding-curved', peak, peak);
        block.style.inset = `${px(paper.top - box.top)} ${px(box.right - paper.right)} ${px(box.bottom - paper.bottom)} ${px(paper.left - box.left)}`;
        curvedEdges(block, profile, paper, peak, [left, right]);
        dispose = mountSpread(book, pages, block, profile, peak, paper, pixels, ready);
    }
    marks.forEach(({ shape, left, x, y, z }) => {
        const side = left ? 0 : 1;
        const cloth = mountTab(wings[side] ?? casing, shape);
        const angle = left ? Math.PI : shape.exposed ? tilt : 0;
        cloth.style.transform = `translate3d(${px(x)},${px(y)},${px(z)}) rotateY(${angle}rad)`;
        const tab = part(cast[side] ?? silhouette, 'book-cast-tab');
        Object.assign(tab.style, { width: px(shape.width), height: px(shape.height),
            transform: `${cloth.style.transform} translate(${px(-shape.inset)},-50%)` });
    });
    // 软影只保留封板和左右纸叠的外包面。侧立时仍有截面挡光，节点数与总页数无关。
    silhouette.style.transform = `translateZ(${px(-(top + base) / 2)})`;
    const centerBlock = slice(silhouette, 'book-cast-block', 0, -base);
    if (paper) {
        centerBlock.style.insetInline = px(coverWidth);
        [left, right].forEach((depth, i) => {
            const side = i ? 'right' : 'left';
            const panel = slice(cast[i], 'book-cast-block', 0, board);
            Object.assign(panel.style, { left: 'auto', [side]: 0, width: px(coverWidth) });
            const stack = slice(cast[i], 'book-cast-block', depth, depth);
            Object.assign(stack.style, { top: px(paper.top - box.top), left: 'auto', [side]: px(paper.left - box.left),
                width: px(paper.width / 2), height: px(paper.height) });
        });
    }
    // 旋转轴穿过厚度中点，侧立时整本书不会绕着封面偏移。
    const center = box.left + box.width / 2;
    shell.style.setProperty('--view-center', px((top + base) / 2));
    shell.style.setProperty('--view-peak', px(top + board));
    return {
        box, shadow, thickness: top - base, casing: closed ? volume : null, stacks, fastener, ribbon,
        readingScale: frame.stretch, wings: [...wings, ...cast],
        // 双页还要避开右下角按钮和键盘焦点框。合书后扣带贴在封面上。
        side: closed ? 0 : Math.max(102, material.strap * scale + 12),
        width: box.width, height: box.height, depth: top - base + 2 * board,
        roomX: Math.max(1, Math.min(center, window.innerWidth - center)), roomY: Math.max(1, window.innerHeight / 2),
        remove() {
            dispose?.();
            model.remove();
            shell.classList.remove('book-inspecting', 'book-returning');
            shell.style.removeProperty('--view-center');
            shell.style.removeProperty('--view-peak');
        }
    };
}

export function createBookView(refs, button, reduced) {
    const { shell } = refs;
    const label = button.querySelector('span');
    const title = button.title;
    let active;

    function reset() {
        if (!active) return;
        const previous = active;
        active = null;
        previous.clear();
        button.setAttribute('aria-pressed', 'false');
        label.textContent = '拿起书本';
        button.title = title;
    }

    function toggle({ fitted, pages }, position) {
        if (active) return active.putDown();
        if (shell.inert) return;
        // 合书露出书脊，展开时稍稍抬起纸量较多的一侧。后续输入从当前朝向继续。
        let yaw = position === 0 ? 16 : position > fitted.sheets / 2 ? 12 : -12;
        let pitch = position === 0 ? 13 : 10, zoom = 1;
        let pointer, coast, frame, needsPaint = false, returning = false;
        let folds = position === 0 ? [] : null, lifted = false, backing, playback;
        const volume = mountVolume(refs, fitted, position, (strips, base) => {
            folds = strips;
            backing = base;
            requestPaint();
        });
        const camera = viewFrame(volume);
        const desk = part(document.body, 'book-view-desk');
        desk.hidden = true;
        desk.setAttribute('aria-hidden', 'true');
        const projection = part(part(desk, 'book-view-penumbra'), 'book-view-projection');
        const { shadow } = volume;
        projection.append(shadow);
        const { top, left, width, height } = volume.box;
        Object.assign(projection.style, { top: px(top), left: px(left), width: px(width), height: px(height) });
        const surface = part(document.body, 'book-view-surface');
        const hint = part(surface, 'book-view-hint');
        hint.hidden = true;
        hint.textContent = `共 ${pages} 页　·　拖动旋转　·　Esc 放回`;
        button.setAttribute('aria-pressed', 'true');
        label.textContent = '放回桌面';
        button.title = `放回桌面（Esc），左右环绕、上下各 ${pitchLimit}°，滚轮或加减键缩放，按 0 恢复大小`;
        button.focus({ preventScroll: true });
        shell.inert = true;
        const controller = new AbortController();
        const options = { signal: controller.signal };

        function clearMotion() {
            if (!playback) return;
            for (const animation of playback.animations) animation.onfinish = null;
            playback.stop();
            playback = null;
        }

        function moveBook() {
            if (reduced() || !shell.animate) {
                if (returning) reset();
                return;
            }
            const timing = { duration: 620, fill: 'both', direction: returning ? 'reverse' : 'normal' };
            const ease = returning ? 'cubic-bezier(.64,0,.72,.95)' : 'cubic-bezier(.27,.04,.22,1)';
            playback = createTurnPlayback(reset);
            const motion = playback.animations;
            const play = (node, frames, easing = 'linear') => {
                motion.push(node.animate(frames, { ...timing, easing }));
            };
            try {
                // 先平移离桌再倾转。旋转终点沿用实时姿态，途中拖动或缩放也能接着走。
                const readingEnd = .24;
                const level = { offset: backing ? .36 : readingEnd, transform: 'none', easing: ease };
                const foldEnd = .5;
                play(shell, [
                    { offset: 0, transform: 'none', translate: '0 0', easing: 'ease-in-out' },
                    { ...level, translate: '0 -1.1dvh' }
                ]);
                play(shadow, [{ offset: 0, transform: 'none' }, level]);
                play(projection, [
                    { transform: projectToDesk(volume.thickness / 2), translate: '0 0', easing: 'ease-in-out' },
                    { ...level, transform: projectToDesk(volume.thickness / 2 + height * liftRatio), translate: '0 -1.1dvh' }
                ]);
                play(desk, [{ opacity: 0 }, { opacity: 1 }], 'ease');
                play(hint, [{ opacity: 0 }, { opacity: 1, offset: .6 }]);
                // 首帧就在原页下绘制完整书壳。visibility 需要主线程更新，不能拿它和合成线程的
                // opacity 对时。放回时同样保留底层，直到原页完全不透明才一起卸载。
                const reading = [{ opacity: 1 }, { opacity: 1, offset: .12 }, { opacity: 0, offset: readingEnd }];
                for (const node of [refs.stage, refs.spine]) play(node, reading);
                // 正投影下，原页、整幅双页和纸带共用同一道纸折。整幅退场后才倾转，倒放也不会重影。
                if (backing) play(backing, [{ opacity: 1 }, { opacity: 1, offset: .3 }, { opacity: 0, offset: level.offset }]);
                for (const [strip, flat] of folds) {
                    play(strip, [flat, { ...flat, offset: level.offset, easing: 'ease-in-out' },
                        { scale: '1 1', translate: '0px', offset: foldEnd }]);
                }
                for (const [stack, transform] of volume.stacks) {
                    // 正视时切边没有投影面积。保持桌面纸纹，直到侧面和地脚随倾角显露。
                    play(stack, [{ opacity: 1, transform }, { opacity: 1, transform, offset: level.offset, easing: 'ease-in-out' },
                        { opacity: 0, transform: 'none', offset: .55 }]);
                }
                if (volume.casing) {
                    // 倾转前保留完整地脚投影，随后和抬起的角度同步收回，避免书先变薄再变厚。
                    const shear = `matrix3d(1,0,0,0, 0,1,0,0, 0,${-BOOK.edgeY},1,0, 0,0,0,1)`;
                    play(volume.casing, [{ transform: shear }, { ...level, transform: shear }, { transform: 'none' }]);
                } else {
                    // 原页退场后，封板在整幅双页下方收拢，和纸带一起落到最终角度。
                    const flat = { transform: 'rotateY(0rad)' };
                    for (const wing of volume.wings) {
                        play(wing, [flat, { ...flat, offset: readingEnd, easing: 'ease-in-out' },
                            { transform: wing.style.transform, offset: foldEnd }]);
                    }
                    // 平放镜头把右板投到半幅阅读区。扣带以书口为轴、织带以书肩为轴，随倾转还原宽度。
                    const scale = `${volume.readingScale} 1`;
                    for (const node of [volume.fastener, volume.ribbon]) {
                        play(node, [{ scale }, { scale, offset: level.offset, easing: ease }, { scale: '1 1' }]);
                    }
                }
                motion[0].onfinish = () => returning ? reset() : clearMotion();
                motion[0].oncancel = reset;
                // 展开时先停在交接前的完整画面，给纸带和整幅双页一次共同提交的机会。
                // 倒放也先准备原页。准备期间按 Esc 直接清理，迟到的绘制回调不会重启。
                if (folds.length) playback.prepare(() => {
                    for (const animation of motion) animation.play();
                });
            } catch (error) {
                reset();
                throw error;
            }
        }

        function requestPaint() {
            needsPaint = true;
            if (!frame) frame = requestAnimationFrame(paint);
        }

        function paint(now) {
            frame = 0;
            needsPaint = false;
            if (coast && reduced()) coast = null;
            if (coast) {
                // 有位移的帧只跟手。高刷新率下两次鼠标采样之间可能多画一帧，留出 16 毫秒再判断停手。
                coast.start ??= now;
                const elapsed = Math.max(0, now - coast.start);
                // 按经过时间求剩余角度，低帧率下也在同一时刻停稳。
                const remaining = pointer && elapsed < 16 ? 1 : Math.max(0, 1 - elapsed / 300) ** 3;
                const delta = coast.remaining - remaining;
                if (delta) {
                    ({ yaw, pitch } = moveView(yaw, pitch, coast.x * delta, coast.y * delta));
                    coast.remaining = remaining;
                    // 再次拖动从当前姿态重新测速，回拉时不带入上一段的余速。
                    if (pointer) pointer.vx = pointer.vy = 0;
                }
                if (remaining && (coast.x || Math.abs(pitch) < pitchLimit)) {
                    frame = requestAnimationFrame(paint);
                } else coast = null;
            }
            if (!folds) return;
            const rotation = rotateView(rotateView(upright, yaw, 0), 0, pitch);
            const transform = viewTransform(camera, rotation, zoom);
            shell.style.transform = transform;
            shadow.style.transform = transform;
            projection.style.transform = viewShadow(volume, camera, rotation, zoom);
            if (!lifted) {
                lifted = true;
                desk.hidden = hint.hidden = false;
                shell.classList.add('book-inspecting');
                moveBook();
            }
        }

        function rotate(horizontal, vertical) {
            coast = null;
            const next = moveView(yaw, pitch, horizontal, vertical);
            if (next.yaw === yaw && next.pitch === pitch) return false;
            ({ yaw, pitch } = next);
            requestPaint();
            return true;
        }

        function magnify(value) {
            const next = Math.max(.5, Math.min(3, value));
            if (zoom === next) return;
            zoom = next;
            requestPaint();
        }

        function release(event) {
            if (!pointer || event?.pointerId != null && event.pointerId !== pointer.id) return;
            const { id, time } = pointer;
            pointer = null;
            if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
            surface.classList.remove('dragging');
            if (!coast) return;
            // 松手只交还指针，沿用已经开始的滑行。卡帧时不再启动过期的动作。
            if (event?.type === 'pointerup' && !reduced() && (coast.remaining < 1 || event.timeStamp - time < 80)) {
                coast.start ??= event.timeStamp;
                return;
            }
            // 取消惯性不能丢掉同帧待画的拖动、缩放或书页。
            if (frame && !needsPaint) {
                cancelAnimationFrame(frame);
                frame = 0;
            }
            coast = null;
        }

        function stop() {
            coast = null;
            release();
        }

        function putDown() {
            if (returning) return;
            stop();
            if (frame) cancelAnimationFrame(frame);
            if (!lifted || reduced()) return reset();
            returning = true;
            shell.classList.add('book-returning');
            // 刚拿起就放下时，所有表面从当前帧原路返回。
            if (!playback) return moveBook();
            const motion = playback.animations;
            if (!motion[0].currentTime) return reset();
            for (const animation of motion) animation.reverse();
        }

        function clear() {
            stop();
            controller.abort();
            if (frame) cancelAnimationFrame(frame);
            clearMotion();
            desk.remove();
            surface.remove();
            volume.remove();
            shell.style.transform = '';
            shell.inert = false;
        }

        active = { clear, putDown };
        surface.addEventListener('pointerdown', event => {
            if (returning || pointer || event.button !== 0 || event.pointerType !== 'mouse' || !event.isPrimary) return;
            event.preventDefault();
            surface.setPointerCapture(event.pointerId);
            coast = null;
            pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, vx: 0, vy: 0 };
            surface.classList.add('dragging');
        }, options);
        surface.addEventListener('pointermove', event => {
            if (event.pointerId !== pointer?.id) return;
            const dx = (event.clientX - pointer.x) * .55, dy = (pointer.y - event.clientY) * .46;
            if (!dx && !dy) return;
            const moved = rotate(dx, dy);
            const elapsed = Math.max(1, event.timeStamp - pointer.time);
            const weight = 1 - Math.exp(-elapsed / 28);
            pointer.vx += (dx / elapsed - pointer.vx) * weight;
            pointer.vy += (dy / elapsed - pointer.vy) * weight;
            pointer.time = event.timeStamp;
            pointer.x = event.clientX;
            pointer.y = event.clientY;
            const speed = Math.hypot(pointer.vx, pointer.vy);
            if (!moved || speed < .012) return;
            // 每次有效拖动替换上一段余速，快速甩动最多再转 20°。
            const travel = Math.min(100, 20 / speed);
            coast = { remaining: 1, x: pointer.vx * travel, y: pointer.vy * travel };
        }, options);
        surface.addEventListener('wheel', event => {
            if (returning || event.ctrlKey || event.metaKey || event.altKey || !event.deltaY) return;
            event.preventDefault();
            // 兼容触控板的小步像素、按行滚动的鼠标和按页滚动的驱动。
            const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 120 : 1;
            magnify(zoom * Math.exp(-event.deltaY * unit * .0015));
        }, { ...options, passive: false });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(type, release, options);
        window.addEventListener('blur', stop, options);
        document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); }, options);
        document.addEventListener('keydown', event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
            if (returning) {
                if (event.key.startsWith('Arrow') || event.key === 'Escape') event.preventDefault();
                return;
            }
            switch (event.key) {
                case 'ArrowLeft': rotate(-10, 0); break;
                case 'ArrowRight': rotate(10, 0); break;
                case 'ArrowUp': rotate(0, 10); break;
                case 'ArrowDown': rotate(0, -10); break;
                case '=':
                case '+': magnify(zoom * 1.2); break;
                case '-': magnify(zoom / 1.2); break;
                case '0': magnify(1); break;
                case 'Escape': putDown(); break;
                default: return;
            }
            event.preventDefault();
        }, { ...options, capture: true });
        if (folds) requestPaint();
    }

    return { toggle, reset };
}
