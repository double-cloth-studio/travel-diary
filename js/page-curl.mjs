// 沿折线法向量取样。左右翻动共用一套局部坐标，反向只镜像映射到纸面的位置。
const SAMPLES = 48;
export const MOBILE_PAGE_PERSPECTIVE = 1400;
const smooth = value => value * value * (3 - 2 * value);

export function getCurlDimensions(width, height) {
    const tilt = Math.min(.24, Math.atan2(height, width));
    const padding = Math.sin(tilt) * width + 1;
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    // 纸带坐标 u = x cosθ + y sinθ。倾角只会从 tilt 减到 0，端点包含整个翻动过程。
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
    return { tilt, padding, lightWidth: 96, lightHeight: 4, extent: c * width + s * height, sampleBounds,
        stripHeight: height + padding + 1 };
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

export function createPageCurlFrames(width, height, backwards, count = 18) {
    const { tilt: initialTilt, extent, padding, stripHeight, lightWidth, lightHeight } = getCurlDimensions(width, height);
    const step = extent / count;
    const frames = Array.from({ length: count }, () => []);
    const mirror = backwards ? -1 : 1;
    for (let frame = 0; frame <= SAMPLES; frame += 1) {
        const offset = frame / SAMPLES;
        // 下角先受力，越过中缝后逐渐卸力。尾端速度仍为零，正反向共用弧长和折线。
        const progress = smooth(offset) + .24 * offset * (1 - offset) ** 2;
        const tilt = initialTilt * (1 - progress) ** 1.45;
        const c = Math.cos(tilt);
        const s = Math.sin(tilt);
        const lift = frame === SAMPLES ? 0 : Math.sin(Math.PI * progress);
        const radius = Math.min(width * .16, height * .19) * lift ** .86;
        const boundary = (c * width + s * height) * (1 - progress) ** 1.22 - Math.PI * radius * .76 * progress ** 2;
        const origin = curlPoint(0, boundary, radius);
        const point = u => {
            const p = curlPoint(u, boundary, radius);
            return { u: p.u - origin.u, z: p.z - origin.z };
        };
        // 曲面法线随弧长连续旋转。将同一条预绘光带放到两面的纸面坐标中，
        // 高光、背光和半径一起移动，纸带交界处采到的是同一个颜色。
        const band = (start, scale, sign, x, stretch = 1) => `matrix(${sign * c * scale},${s * scale},${-sign * s * stretch},${c * stretch},${x + sign * (c * start + s * padding)},${s * start - c * padding})`;
        const light = flipped => band(boundary - .56 * radius, Math.max(.001, 4.26 * radius / lightWidth),
            flipped ? -1 : 1, flipped ? width : 0, stripHeight / lightHeight);
        const frontLight = light(backwards);
        const backLight = light(!backwards);
        const crest = point(boundary + Math.PI * radius / 2);
        const heightRatio = Math.max(0, (2 * radius - origin.z) / width);
        const contactScale = .36 + 1.55 * heightRatio;
        const ambientScale = .52 + 2.2 * heightRatio;
        const contact = { offset, opacity: (.87 - 1.36 * heightRatio) * lift ** .62,
            transform: band(crest.u - width * .044 * contactScale, contactScale, mirror, width) };
        const ambient = { offset, opacity: (.78 - .72 * heightRatio) * lift ** .74,
            transform: band(crest.u - width * (.15 * ambientScale - .42 * heightRatio * mirror), ambientScale, mirror, width) };
        let first = point(0);
        for (let index = 0; index < count; index += 1) {
            const u = index * step;
            const last = point((index + 1) * step);
            const du = (last.u - first.u) / step;
            const dz = (last.z - first.z) / step;
            const length = Math.hypot(du, dz) || 1;
            const x = c * first.u + s * padding;
            const y = s * first.u - c * padding;
            const transform = `matrix3d(${mirror * c * du},${s * du},${dz},0,${-mirror * s},${c},0,0,${-mirror * c * dz / length},${-s * dz / length},${du / length},0,${backwards ? width - x : x},${y},${first.z + 1},1)`;
            const sample = flipped => {
                const sign = flipped ? -1 : 1;
                return `matrix(${c * sign},${-s * sign},${s},${c},${(flipped ? c * width : 0) - u},${padding - (flipped ? s * width : 0)})`;
            };
            frames[index].push({ offset, transform, front: sample(backwards), back: sample(!backwards),
                frontLight, backLight, intensity: smooth(Math.min(1, lift * 1.9)), contact, ambient, first, last, tilt });
            first = last;
        }
    }
    return frames;
}

// 左侧装订边固定在原点，沿纸宽积分连续曲面。返回反放相同几何，投影跟随纸面轮廓。
export function createMobilePageCurlFrames(width, count = 18, pixelRatio = 1) {
    // 分界点落在设备像素上，避免每条纸带从不同的半像素位置采样文字。外缘保留实际纸宽。
    const cuts = Array.from({ length: count + 1 }, (_, i) =>
        i === count ? width : Math.round(i * width * pixelRatio / count) / pixelRatio);
    const span = width || 1;
    const center = width / 2;
    const frames = Array.from({ length: count }, () => []);
    for (let frame = 0; frame <= SAMPLES; frame += 1) {
        const offset = frame / SAMPLES;
        // 透视投影使侧转后的纸页提早退出左边界。将越过中线的时刻放在半程，
        // 把最后一段不可见的转角压到末尾，返回时不必先等待近三分之一的空行程。
        // 起手从静止逐渐加力；同组帧倒放时，最后几帧也能放缓贴回纸面。
        const takeoff = smooth(Math.min(1, 3 * offset));
        const progress = takeoff * offset * (1 - .3 * offset + .3 * offset ** 10);
        const lift = frame === SAMPLES ? 0 : Math.sin(Math.PI * progress);
        const early = Math.max(0, 1 - 2 * progress) ** 2;
        const angleAt = fraction => {
            const bend = (1.15 + .94 * early) * fraction ** (1 + early * 2) - .86 - .13 * early;
            return Math.PI * progress + lift * bend;
        };
        const shadeAt = fraction => .27 * Math.sin(Math.min(Math.PI / 2, angleAt(fraction))) ** 2;
        let leftShade = shadeAt(0);
        let x = 0;
        let z = 0;
        let outer = 0;
        let first = { x, z };
        for (let index = 0; index < count; index += 1) {
            const start = cuts[index];
            const end = cuts[index + 1];
            const step = end - start;
            const angle = angleAt((start + end) / (2 * span));
            const c = Math.cos(angle);
            const s = Math.sin(angle);
            x += step * c;
            z += step * s;
            // 纸张侧转后，屏幕上最靠右的是弯曲处。按翻页层的透视和水平中心投影每个端点。
            const projected = center + (x - center) / (1 - z / MOBILE_PAGE_PERSPECTIVE);
            outer = Math.max(outer, projected);
            const last = { x, z };
            // 右端固定为该点的明暗值，向左拉伸线性渐变，使交界处与前一段连续。
            const rightShade = shadeAt(end / span);
            const scale = Math.min(54, Math.max(1, rightShade / Math.max(.0001, rightShade - leftShade)));
            frames[index].push({ offset,
                transform: `matrix3d(${c},0,${s},0,0,1,0,0,${-s},0,${c},0,${first.x},0,${first.z},1)`,
                light: { offset, transform: `scaleX(${scale})`, opacity: rightShade }, first, last });
            first = last;
            leftShade = rightShade;
        }
        // 卷起时纸芯不透底，轮廓收回装订边的最后 16px 内随纸影淡出。
        frames[0].at(-1).shadow = { offset, opacity: Math.min(1, 1.8 * lift, outer / 22),
            transform: `translateX(${outer}px) scaleX(${.5 + z / span})` };
    }
    return frames;
}
