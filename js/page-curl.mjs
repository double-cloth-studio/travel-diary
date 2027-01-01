import { BOOK, bookSection, gripAngle } from './book-model.mjs?v=4.1.13';
import { createPaper, equilibriumBend, solvePaper, samplePaper } from './paper-model.mjs?v=4.1.13';

const validSurface = (width, height, count) => Number.isFinite(width + height) && Math.min(width, height) > 0
    && Number.isInteger(count) && count > 0 && count <= 48;

// 两页在同一根线上相接。纸折已按页位定位，压力差只在半道装订余隙内拉动缝线。
export function endbandTransform({ leftSide, rightSide }, material = BOOK) {
    const balance = (rightSide.groove - leftSide.groove) / (rightSide.groove + leftSide.groove);
    const play = balance * material.clearance / 2;
    const shift = 100 * play / material.joint;
    const tilt = Math.atan(play * material.edgeY / material.endband);
    return `translateX(${shift}%) skewY(${tilt}rad)`;
}

// 活动纸叠在书口的投影由折线两侧的法线分量分配，真实材料量在落稳时才归还。
// 只移动两条边，沿用静止截面的投影比例，正文和滚动条不参与重排。
export function createStackFrames(track, paper, side, { cuts, backwards, depth, width, reverseWidth, travel } = {}) {
    const { from, to, fitted: material } = paper;
    const reversed = cuts && backwards;
    return Array.from({ length: track.poses.length === 1 ? 1 : 25 }, (_, i) => {
        const offset = i / 24;
        const portion = (1 - Math.cos(samplePaper(track, offset).angle)) / 2;
        if (side === 'fold') return { offset, '--turn-shift': `${travel * portion}px` };
        if (side === 'projection') {
            // 在纸折坐标系内翻页，正背两面各自在落平时恢复排版宽度。两条渲染路径共用同一变换。
            const shift = `translateX(${travel * portion}px)`;
            const scale = 1 + (reverseWidth / width - 1) * portion;
            return { offset, transform: `${shift} scaleX(${scale})` };
        }
        if (side === 'endbands') {
            return { offset, transform: endbandTransform(bookSection(from, to, portion, material), material) };
        }
        const left = (from + (to - from) * (reversed ? 1 - portion : portion)) / material.sheets;
        // 已画出活动叠截面时，只把仍贴在书口的法向分量算入底叠，直立时两边都扣除活动纸。
        const lifted = depth ? Math.min(portion, 1 - portion) * Math.abs(to - from) / material.sheets : 0;
        const fill = Math.max(0, (side === 'left' ? left : 1 - left) - lifted);
        if (cuts) return { offset, transform: `scaleX(${fill})` };
        // 桌面将纸量换算为书口变换和落影透明度，不把采样值逐帧写回样式变量。
        return { offset, '--fill': fill };
    });
}

// 沿折线法向量取样。左右翻动共用一套局部坐标，反向只镜像映射到纸面的位置。
const SAMPLES = 48;
export const MOBILE_PAGE_PERSPECTIVE = 1400;
const smooth = value => value * value * (3 - 2 * value);

export function getCurlDimensions(width, height, depth = 0, gripY = 1, corner = '0px') {
    // 抓点越靠近中部，折线越平行于书脊。上半页从地脚量纵坐标，纸带和图文仍按从上到下取样。
    const tilt = depth ? 0 : Math.min(.24, Math.atan2(height, width)) * (2 * gripY - 1);
    const originY = tilt < 0 ? height : 0;
    const c = Math.cos(tilt);
    const s = Math.abs(Math.sin(tilt));
    const extra = depth ? 0 : s * width + 1;
    // 从装订线量到书口。天头、地脚与纸面共用外角椭圆，不能让竖直书口穿过页角。
    const [rx, ry = rx] = corner.split(' ');
    const radius = (value, span) => parseFloat(value) * (value.endsWith('%') ? span / 100 : 1);
    const reach = Math.min(width, radius(rx, width));
    const rise = Math.min(height / 2, radius(ry, height));
    function edgeInset(x) {
        if (!depth || !reach || !rise || x <= width - reach) return 0;
        const t = Math.min(1, 1 - (width - x) / reach);
        return rise * (1 - Math.sqrt(1 - t * t));
    }
    // 纸带坐标 u = x cosθ + (y - originY) sinθ。倾角绝对值逐渐减到 0。
    // 只给可能露出的横向范围分配绘制层，两端向外取整并为抗锯齿留边。
    function sampleBounds(start, end, flipped) {
        const lower = start - s * height;
        const upper = end / c;
        const left = Math.max(0, Math.floor(flipped ? width - upper : lower) - 2);
        const right = Math.min(width, Math.ceil(flipped ? width - lower : upper) + 2);
        return { left, width: right - left };
    }
    // 只分割纸页实际扫过的投影范围。瘦长窗口也能把有限的纸带留给可见曲面。
    // 光沿折线方向恒定，四行像素足够覆盖插值边缘，避免每一面都创建整页大小的光层。
    return { tilt, originY, padding: originY ? height + 1 : extra,
        lightWidth: 96, lightHeight: 4, extent: c * width + s * height, sampleBounds, edgeInset,
        stripHeight: height + extra + (depth ? 0 : 1) };
}

// 几张薄纸共用曲面。可辨认的纸叠沿书脊平行起翻，前后两面相差整叠纸的厚度。
// 绕装订线下方半个叠厚转动，起点正面、终点背面恰好接到阅读平面。
export function turnDepth(paper, width) {
    const depth = width * paper.layers * paper.fitted.paper / paper.span;
    // 不足一个布局像素时保留材料刚度和挠度，省去不可分辨的额外切面。
    return paper.layers === 1 || depth < 1 ? 0 : depth;
}

function blockPose({ angle, bend }, depth) {
    const c = Math.cos(angle), s = angle === Math.PI ? 0 : Math.sin(angle);
    const curve = Math.min(bend, angle, Math.PI - angle);
    return { c, s, depth, x: -depth * s / 2, z: depth * (c - 1) / 2,
        angleAt: t => angle + curve * (2 * t - 1) };
}

// 圆柱与两段直纸相切。折线抵达书脊后扣除原点位移，装订端不会随着圆柱悬空。
function curlPoint(u, boundary, radius) {
    if (u <= boundary) return { u, z: 0 };
    if (!radius) return { u: -u, z: 0 };
    const distance = u - boundary;
    const angle = Math.min(Math.PI, distance / radius);
    return { u: boundary + radius * Math.sin(angle) - Math.max(0, distance - Math.PI * radius),
        z: radius * (1 - Math.cos(angle)) };
}

// 在材料平面内绕抓点一侧的页角转动折线。整条装订边始终在平直区，最后半条纸带的宽度也计入余量。
// 只有折线平行于装订边后，曲面才可跨过书脊。弯曲越小的厚叠转弯半径越大。
function foldSection(width, height, step, initialTilt, { angle, bend }) {
    const progress = angle / Math.PI;
    const lift = angle === Math.PI ? 0 : Math.sin(angle);
    const radius = Math.min(width * .16, height * .19) * lift ** .86 * (1 + .68 * (lift - bend));
    const flat = (1 - progress) ** 1.22;
    const wrap = Math.PI * radius * .76 * progress ** 2;
    const free = Math.max(0, Math.cos(initialTilt) * width * flat - wrap - step / 2);
    const tilt = Math.min(Math.abs(initialTilt) * (1 - progress) ** 1.45,
        Math.asin(Math.min(1, free / Math.max(.001, height * (1 - flat)))));
    const boundary = (Math.cos(tilt) * width + Math.sin(tilt) * height) * flat - wrap;
    return { lift, tilt: initialTilt < 0 ? -tilt : tilt, radius, boundary };
}

function foldAngle(distance, radius) {
    return distance <= 0 ? 0 : radius ? Math.min(Math.PI, distance / radius) : Math.PI;
}

export function createPageCurlFrames(width, height, backwards, count = 18, track = solvePaper(createPaper()), mesh = false,
    depth = 0, dimensions = getCurlDimensions(width, height, depth)) {
    if (!validSurface(width, height, count) || !track) return [];
    const { tilt: initialTilt, originY, extent, padding, stripHeight, lightWidth, lightHeight } = dimensions;
    const step = extent / count;
    const frames = Array.from({ length: count }, () => []);
    const mirror = backwards ? -1 : 1;
    const lastFrame = track.poses.length === 1 ? 0 : SAMPLES;
    for (let frame = 0; frame <= lastFrame; frame += 1) {
        const offset = frame / SAMPLES;
        const pose = samplePaper(track, offset);
        const block = depth ? blockPose(pose, depth) : null;
        const { lift, tilt, radius, boundary } = foldSection(width, height, step, initialTilt, pose);
        const c = Math.cos(tilt);
        const s = Math.sin(tilt);
        const origin = curlPoint(0, boundary, radius);
        // 曲面法线随弧长连续旋转。将同一条预绘光带放到两面的纸面坐标中，
        // 高光、背光和半径一起移动，纸带交界处采到的是同一个颜色。
        const band = (start, scale, sign, x, stretch = 1) => `matrix(${sign * c * scale},${s * scale},${-sign * s * stretch},${c * stretch},${x + sign * (c * start + s * padding)},${originY + s * start - c * padding})`;
        const light = flipped => band(boundary - .56 * radius, Math.max(.001, 4.26 * radius / lightWidth),
            flipped ? -1 : 1, flipped ? width : 0, stripHeight / lightHeight);
        const frontLight = !mesh && light(backwards);
        const backLight = !mesh && light(!backwards);
        const intensity = smooth(Math.min(1, lift * 1.9));
        const crest = block ? width * block.c : boundary + radius - origin.u;
        const heightRatio = block ? lift * .45 : Math.max(0, (2 * radius - origin.z) / width);
        const contactScale = .36 + 1.55 * heightRatio;
        const ambientScale = .52 + 2.2 * heightRatio;
        const contact = { offset, opacity: (.87 - 1.36 * heightRatio) * lift ** .62,
            transform: band(crest - width * .044 * contactScale, contactScale, mirror, width) };
        const ambient = { offset, opacity: (.78 - .72 * heightRatio) * lift ** .74,
            transform: band(crest - width * (.15 * ambientScale - .42 * heightRatio * mirror), ambientScale, mirror, width) };
        let first = { u: block?.x ?? 0, z: block?.z ?? 0 };
        for (let index = 0; index < count; index += 1) {
            const u = index * step;
            // 中点切向积分给出等长直纹面，避免用弦代弧造成压字。相邻带只算一次共享端点。
            const distance = u + step / 2 - boundary;
            const angle = block ? block.angleAt((index + .5) / count) : foldAngle(distance, radius);
            const du = Math.cos(angle);
            const dz = angle === Math.PI ? 0 : Math.sin(angle);
            const last = { u: first.u + step * du, z: first.z + step * dz };
            // 网格共享相邻端点，用数值坐标代替每条纸带的多套 CSS 变换。
            if (mesh) {
                frames[index].push({ offset, contact, ambient, intensity, first, last, tilt, originY, boundary, radius, block });
                first = last;
                continue;
            }
            const x = c * first.u + s * padding;
            const y = originY + s * first.u - c * padding;
            const normalX = block?.s ?? dz, normalZ = block?.c ?? du;
            const transform = `matrix3d(${mirror * c * du},${s * du},${dz},0,${-mirror * s},${c},0,0,${-mirror * c * normalX},${-s * dz},${normalZ},0,${backwards ? width - x : x},${y},${first.z + 1},1)`;
            const sample = flipped => {
                const sign = flipped ? -1 : 1;
                return `matrix(${c * sign},${-s * sign},${s},${c},${(flipped ? c * width : 0) - u - s * originY},${padding - (flipped ? s * width : 0) - c * originY})`;
            };
            frames[index].push({ offset, transform, front: sample(backwards), back: sample(!backwards),
                frontLight, backLight, intensity, contact, ambient, first, last, tilt, originY, block });
            first = last;
        }
    }
    return frames;
}

// 分界点落在设备像素上。取样窗口和曲面共用同一组材料坐标，任意起始姿态都不改变纸宽。
export function mobileStripCuts(width, count, pixelRatio) {
    return Array.from({ length: count + 1 }, (_, i) =>
        i === count ? width : Math.round(i * width * pixelRatio / count) / pixelRatio);
}

// 单页视口沿装订边展开第一弯曲模态。近根部先保持接触，弯曲随书口传入的力矩向内传播。
function mobileSection({ angle, bend }) {
    const lift = angle === Math.PI ? 0 : Math.sin(angle);
    const early = Math.max(0, 1 - 2 * angle / Math.PI) ** 2;
    const unload = Math.max(0, Math.min(1, (angle - 1.52) / .46));
    const root = angle - (.84 + .13 * early + .064 * unload) * lift;
    // 纸面刚脱离时只让实际挠度抬起自由边，防止倒翻最后两帧仍被整张抬高。
    const tension = smooth(Math.min(1, angle / .4));
    const curve = (1.15 + .94 * early) * (bend + .485 * tension * (lift - bend));
    const angleAt = fraction => Math.min(Math.PI, root + curve * fraction ** (1 + 2 * early));
    return { lift, angleAt };
}

// 一次拖动只反查按下的材料点。沿投影器相同的分段中点积分，纵坐标决定斜折线抵达抓点的时刻。
function projectedGrip({ width, height, dimensions, count, perspective, cuts, depth }, pose, x, y) {
    let root = x, lateral = 0, c = 1, s = 0, angleAt;
    const mobile = Boolean(cuts);
    const step = mobile ? 0 : dimensions.extent / count;
    const block = depth ? blockPose(pose, depth) : null;
    if (block) {
        angleAt = block.angleAt;
    } else if (mobile) {
        angleAt = mobileSection(pose).angleAt;
    } else {
        const { tilt, boundary, radius } = foldSection(width, height, step, dimensions.tilt, pose);
        y -= dimensions.originY;
        c = Math.cos(tilt);
        s = Math.sin(tilt);
        root = c * x + s * y;
        lateral = c * y - s * x;
        angleAt = t => foldAngle(t * width - boundary, radius);
    }
    let u = block?.x ?? 0, z = (block?.z ?? 0) + (mobile ? 0 : 1);
    for (let i = 0; i < count; i++) {
        const start = mobile ? cuts[i] : i * step;
        if (start >= root) break;
        const end = mobile ? cuts[i + 1] : start + step;
        const length = Math.min(root, end) - start;
        const angle = angleAt((start + end) / (2 * width));
        u += length * Math.cos(angle);
        z += length * Math.sin(angle);
    }
    const center = mobile ? width / 2 : 0;
    return center + (c * u - s * lateral - center) / (1 - z / perspective);
}

export function paperGrip(paper, surface, { grip, y, span }) {
    const { width, height, backwards, cuts } = surface;
    const count = 96, x = grip * width;
    const positions = new Float64Array(count + 1);
    const project = angle => projectedGrip(surface, { angle, bend: equilibriumBend(paper, angle) }, x, height * y);
    for (let i = 0; i <= count; i++) {
        const value = project(Math.PI * i / count);
        positions[i] = i ? Math.min(positions[i - 1], value) : value;
    }
    // 连续纸面回翻从屏幕左侧牵回同一张纸，接触端点以后由纸芯承担支撑。
    const reversed = cuts && backwards;
    return progress => {
        if (progress <= 0) return reversed ? Math.PI : 0;
        const distance = reversed ? 1 - progress : progress;
        const target = x - span * distance;
        const estimate = gripAngle(positions, target);
        if (estimate === 0 || estimate === Math.PI || Math.abs(project(estimate) - target) < .5) return estimate;
        // 个别纸带刚刚越过折线时投影非线性明显，只细分命中的区间。
        let low = Math.floor(estimate * count / Math.PI) * Math.PI / count;
        let high = low + Math.PI / count;
        for (let i = 0; i < 7; i++) {
            const middle = (low + high) / 2;
            if (project(middle) > target) low = middle;
            else high = middle;
        }
        return (low + high) / 2;
    };
}

// 左侧装订边固定在原点，沿纸宽积分连续曲面。返回反放相同几何，投影跟随纸面轮廓。
export function createMobilePageCurlFrames(width, count = 18, pixelRatio = 1,
    track = solvePaper(createPaper(), { mobile: true }), cuts, mesh = false, depth = 0) {
    if (!validSurface(width, width, count) || !track || width >= MOBILE_PAGE_PERSPECTIVE
        || !Number.isFinite(width * pixelRatio) || width * pixelRatio < count) return [];
    cuts ??= mobileStripCuts(width, count, pixelRatio);
    const span = width || 1;
    const center = width / 2;
    const frames = Array.from({ length: count }, () => []);
    const lastFrame = track.poses.length === 1 ? 0 : SAMPLES;
    for (let frame = 0; frame <= lastFrame; frame += 1) {
        const offset = frame / SAMPLES;
        const pose = samplePaper(track, offset);
        const block = depth ? blockPose(pose, depth) : null;
        const { lift, angleAt } = block ? { lift: block.s, angleAt: block.angleAt } : mobileSection(pose);
        const shadeAt = fraction => .27 * Math.sin(Math.min(Math.PI / 2, angleAt(fraction))) ** 2;
        let leftShade = shadeAt(0);
        let x = block?.x ?? 0;
        let z = block?.z ?? 0;
        let outer = 0;
        let first = { x, z };
        for (let index = 0; index < count; index += 1) {
            const start = cuts[index];
            const end = cuts[index + 1];
            const step = end - start;
            const angle = angleAt((start + end) / (2 * span));
            const c = Math.cos(angle);
            const s = angle === Math.PI ? 0 : Math.sin(angle);
            x += step * c;
            z += step * s;
            // 纸张侧转后，屏幕上最靠右的是弯曲处。按翻页层的透视和水平中心投影每个端点。
            const projected = center + (x - center) / (1 - z / MOBILE_PAGE_PERSPECTIVE);
            outer = Math.max(outer, projected);
            if (block) outer = Math.max(outer, center + (x + depth * block.s - center)
                / (1 - (z - depth * block.c) / MOBILE_PAGE_PERSPECTIVE));
            const last = { x, z };
            // 右端固定为该点的明暗值，向左拉伸线性渐变，使交界处与前一段连续。
            const rightShade = shadeAt(end / span);
            if (mesh) {
                frames[index].push({ offset, first, last, leftShade, rightShade, block });
                first = last;
                leftShade = rightShade;
                continue;
            }
            const scale = Math.min(54, Math.max(1, rightShade / Math.max(.0001, rightShade - leftShade)));
            frames[index].push({ offset,
                transform: `matrix3d(${c},0,${s},0,0,1,0,0,${-(block?.s ?? s)},0,${block?.c ?? c},0,${first.x},0,${first.z},1)`,
                light: { offset, transform: `scaleX(${scale})`, opacity: rightShade }, first, last, block });
            first = last;
            leftShade = rightShade;
        }
        // 卷起时纸芯不透底，轮廓收回装订边的最后 16px 内随纸影淡出。
        frames[0].at(-1).shadow = { offset, opacity: Math.min(1, 1.8 * lift, outer / 22),
            transform: `translateX(${outer}px) scaleX(${.5 + z / span})` };
    }
    return frames;
}

// 布签以所在纸层的书口为原点。斜折时不同高度落在不同纸带，不能用全书翻角代替局部切线。
// 向外、向下、朝向印章的法线组成右手系。回翻从另一面抓纸，插层深度也从反面起算。
export function createTabFrames(frames, { width, dimensions, backwards }, { y, fraction }, mesh = false) {
    const step = dimensions.extent / frames.length;
    const sign = backwards ? -1 : 1;
    return frames[0].map(({ offset, tilt, originY, block }, k) => {
        const c = Math.cos(tilt), s = Math.sin(tilt);
        const u = c * width + s * (y - originY), v = c * (y - originY) - s * width;
        const index = Math.min(frames.length - 1, Math.floor(u / step));
        const { first, last } = frames[index][k];
        const du = (last.u - first.u) / step, dz = (last.z - first.z) / step;
        const along = first.u + du * (u - index * step);
        const depth = block ? block.depth * (backwards ? 1 - fraction : fraction) : 0;
        const x = c * along - s * v + depth * (block?.s ?? 0);
        const z = first.z + dz * (u - index * step) - depth * (block?.c ?? 0);
        const origin = [(backwards || mesh ? width : 0) + sign * x, originY + s * along + c * v, z + 1];
        const outward = [sign * (c * c * du + s * s), c * s * (du - 1), c * dz];
        const down = [sign * s * c * (du - 1), s * s * du + c * c, s * dz];
        const normal = [-c * dz, -sign * s * dz, sign * du];
        if (mesh) return { origin, outward, down, normal };
        return { offset, transform: `matrix3d(${outward},0,${down},0,${normal},0,${origin},1)` };
    });
}

// 回形针只取安装处的一个切平面。纸带可继续向内弯，金属丝保持刚性。
// 两个端点之间的长度已由曲面约束，手机端还要保留像素取整后的实际分段。
export function createClipFrames(frames, { width, x, y, wire, mobile = false, backwards = false, back = false }, mesh = false) {
    if (!frames.length || !Number.isFinite(x + y + width + wire) || Math.min(width, wire) <= 0) return [];
    const cuts = [0];
    const along = mobile ? 'x' : 'u';
    for (const [{ first, last }] of frames) {
        const length = Math.hypot(last[along] - first[along], last.z - first.z);
        if (!length) return [];
        cuts.push(cuts.at(-1) + length);
    }
    const mirror = backwards && !mobile ? -1 : 1;
    const sign = back ? -1 : 1;
    const direction = sign * mirror;
    const abscissa = direction > 0 ? x : width - x;
    // 以夹宽 5.6mm 定标。0.32mm 卡纸和 0.56mm 金属丝在夹口处各计一次。
    const clearance = wire * (BOOK.card + BOOK.wire / 2) / BOOK.clip;
    return frames[0].map(({ offset, tilt = 0, originY = 0, block }, frame) => {
        const c = Math.cos(tilt), s = Math.sin(tilt);
        const u = c * abscissa + s * (y - originY), v = c * (y - originY) - s * abscissa;
        function sample(at) {
            at = Math.max(0, Math.min(cuts.at(-1), at));
            let i = 0;
            while (i + 1 < frames.length && cuts[i + 1] < at) i++;
            const { first, last } = frames[i][frame];
            const step = cuts[i + 1] - cuts[i];
            const du = (last[along] - first[along]) / step;
            const dz = (last.z - first.z) / step;
            return { l: first[along] + du * (at - cuts[i]), z: first.z + dz * (at - cuts[i]), du, dz };
        }
        const { l, z, du, dz } = sample(u);
        const axisX = [sign * (c * c * du + s * s), direction * c * s * (du - 1), direction * c * dz];
        const axisY = [mirror * s * c * (du - 1), s * s * du + c * c, s * dz];
        const normal = [-direction * c * dz, -sign * s * dz, sign * du];
        // 在夹脚和夹头的法线投影上求支撑，沿法线抬到最靠外的接触点。
        function contact(fraction, height) {
            const edge = sample(u + wire * (c * direction * fraction + s * height));
            return sign * (du * (edge.z - z) - dz * (edge.l - l));
        }
        const lift = Math.max(0, contact(-.36, 1.46), contact(.69, .28), contact(.18, -.38));
        const above = clearance + lift;
        const px = (mirror > 0 ? 0 : width) + mirror * (c * l - s * v);
        const py = originY + s * l + c * v;
        const pz = z + (mobile ? 0 : 1);
        const origin = [px + normal[0] * above, py + normal[1] * above, pz + normal[2] * above];
        if (back && block) {
            origin[0] -= mirror * 2 * block.x;
            origin[2] -= block.depth * block.c;
        }
        if (mesh) return { axisX, axisY, origin };
        const transform = `matrix3d(${axisX},0,${axisY},0,${normal},0,${origin},1)`;
        return { offset, transform };
    });
}
