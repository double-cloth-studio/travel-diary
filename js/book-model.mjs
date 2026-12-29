// 装订轴为 y 轴（向地脚），x 指向右书口，z 垂直桌面向上。内部用米、千克、秒和弧度。
// 摄影机独立于力学，页面滚动、设备旋转和取景都不改变重力方向。
const mm = 1e-3;
const { PI, cos, sin } = Math;
// 同一束左上方的平行光。x、y 是光线落到桌面时的方向，z 是光源的仰高分量。
const light = { x: .39, y: .33, z: .86 };
export const BOOK_STEP = 1 / 120;
export const BOOK = Object.freeze({
    width: 149.1 * mm, height: 210 * mm, overhang: 3 * mm,
    core: 2.5 * mm, leather: .7 * mm, lining: .15 * mm,
    spineRadius: 1.05 * mm, joint: 7.2 * mm, shoulder: 5.4 * mm,
    paper: .1 * mm, paperDensity: 720, paperModulus: 1.9e9, sheets: 160, clearance: .35 * mm,
    card: .32 * mm, wire: .56 * mm, clip: 5.6 * mm, endband: 7.2 * mm, bandLip: 1.8 * mm,
    edgeX: 0, edgeY: .28, ribbonTail: .009,
    tabHead: 34 * mm, tabReach: 13 * mm, tabSpan: 48.72 * mm, tabGauge: .46 * mm, tabStud: .65 * mm,
    mass: .082, claspMass: .007, gravity: 9.81,
    strap: 25.347 * mm, catchRadius: 15.462 * mm, strapGap: 1.6 * mm,
    claspSeat: 4.622 * mm, strapWidth: 16.38 * mm, snapRise: 1.1 * mm, strapStiffness: .00044,
    jointStiffness: .0014, friction: .00032, damping: .00092, torqueLimit: .74
});

const limit = (value, low, high) => Math.min(high, Math.max(low, value));
const ratio = value => limit(Number.isFinite(value) ? value : 0, 0, 1);
const smooth = x => x * x * (3 - 2 * x);
const mix = (a, b, t) => a + t * (b - a);

// 等步长求解结果按插值误差递归细分。只压缩合成帧，反向与交接仍从原始状态取样。
// 调用方在各自坐标中给出误差上界，如带尾的米数或布签露出范围的像素数。
export function keySamples(poses, tolerance, deviation) {
    if (poses.length < 2) return poses.length ? [0] : [];
    const samples = [0];
    function visit(first, last) {
        let worst = tolerance, pivot = first;
        for (let i = first + 1; i < last; i++) {
            const t = (i - first) / (last - first);
            const miss = deviation(poses[first], poses[i], poses[last], t);
            if (miss > worst) { worst = miss; pivot = i; }
        }
        if (pivot === first) samples.push(last);
        else { visit(first, pivot); visit(pivot, last); }
    }
    visit(0, poses.length - 1);
    return samples;
}

export function interpolationError(x, y, z, t) {
    return Math.abs(mix(x, z, t) - y);
}

// 附件沿所属物体的时钟均匀取样。交接时读取原始物理步，不用压缩后的合成帧推算速度。
export function motionSample(poses, phase) {
    const index = ratio(phase) * (poses.length - 1);
    const i = Math.floor(index);
    return [poses[i], poses[Math.min(i + 1, poses.length - 1)], index - i];
}

// 未传档案时沿用 160 张的标定本，供独立的装订与投影计算使用。
const sections = Object.freeze({
    cover: [0, 0], preface: [2, 2], ledger: [10, 10], trip: [11, 14],
    entry: [15, 23], archive: [24, 24], place: [28, 142], photos: [143, 158]
});

export function bookPosition(name, index = 0, count = 0) {
    const [first, last] = Object.hasOwn(sections, name) ? sections[name] : sections.cover;
    return Math.round(mix(first, last, count > 1 ? ratio(index / (count - 1)) : 0));
}

// 上限按可阅读的两面计，第一张的正面和最后一张的背面粘在封板上。
const MAX_BOOK_PAGES = 666;

// 目录分类、筛选、弹窗和滚动高度都不改变装订。索引刷新时排一次，翻页只查表。
export function createBookIndex({ countries, filterOptions, recordsByTrip, recordsById }) {
    const chapters = { cover: 0, preface: 1, ledger: 2 };
    let page = chapters.ledger;
    const trips = new Map(), entries = new Map(), tripAlbums = new Map();
    // 行程按首次出发排序，组内已按日期稳定排序。日期交错的两趟旅行也各自连续装订。
    for (const [key, records] of recordsByTrip) {
        trips.set(key, ++page);
        let hasMedia = false;
        for (const record of records) {
            entries.set(record.id, ++page);
            if (record.photos?.length || record.videos?.length) hasMedia = true;
        }
        if (hasMedia) tripAlbums.set(key, ++page);
    }

    chapters.archive = ++page;
    // 依归档纸签顺序逐层展开。无行政区的地点直接归入国家，同名地点和行政区可以有相同的键。
    const countryPages = new Map(), areaPages = new Map(), localityPages = new Map();
    const children = new Map();
    for (const item of filterOptions.localities) {
        if (!item.label) continue;
        const parent = item.adminAreaKey || item.countryKey;
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(item.value);
    }
    for (const country of countries) {
        countryPages.set(country.countryKey, ++page);
        for (const area of country.areas) {
            if (!area.isCountryLevel) areaPages.set(area.key, ++page);
            const parent = area.isCountryLevel ? country.countryKey : area.key;
            for (const key of children.get(parent) || []) localityPages.set(key, ++page);
        }
    }
    const gallery = ++page;
    const entryPage = id => entries.get(recordsById.get(id)?.id);
    const placePage = params => params.locality ? localityPages.get(params.locality)
        : params.area ? areaPages.get(params.area) : countryPages.get(params.country);
    function logicalPosition({ name, params = {} } = {}) {
        if (name === 'place') return placePage(params) ?? chapters.archive;
        if (name === 'trip') return trips.get(params.id) ?? chapters.ledger;
        if (name === 'entry') return entryPage(params.id) ?? chapters.ledger;
        if (name === 'photos') {
            if (params.all) return gallery;
            if (params.id) return entryPage(params.id) ?? chapters.ledger;
            if (params.trip) return tripAlbums.get(params.trip) ?? trips.get(params.trip) ?? chapters.ledger;
            return placePage(params) ?? chapters.archive;
        }
        return chapters[name] ?? 0;
    }

    // 三枚章节签各留一道独立纸缝。其余纸量按正文和归档的跨页数分配，归档后至少留一折。
    const spreads = Math.min(gallery, Math.floor(MAX_BOOK_PAGES / 2));
    const reserved = chapters.ledger + 1;
    const available = spreads - reserved;
    const tripSpreads = chapters.archive - reserved;
    const tripSheets = Math.min(available - 1, Math.round(tripSpreads * available / (gallery - reserved)));
    const archive = reserved + tripSheets;
    const material = { ...BOOK, sheets: spreads + 1, chapters: { ...chapters, archive } };
    function position(route) {
        const index = logicalPosition(route);
        if (gallery === spreads || index <= chapters.ledger) return index;
        if (index < chapters.archive) return chapters.ledger + Math.ceil((index - chapters.ledger) * tripSheets / tripSpreads);
        return archive + Math.ceil((index - chapters.archive) * (spreads - archive) / (gallery - chapters.archive));
    }
    return { material, fitted: fittedBook(material), pages: gallery * 2, logicalPosition, position };
}

// 普通开本按 0.10 mm 原厚显示。超厚档案只收敛投影与随板抬起的等效厚度，
// 让纸芯适配现有封扣与视口。保留真实张数、左右比例和翻页时的纸张材料。
export function fittedBook(material = BOOK) {
    const excess = material.sheets - BOOK.sheets;
    if (excess <= 0) return material;
    const visible = BOOK.sheets + 48 * excess / (48 + excess);
    return { ...material, paper: material.paper * visible / material.sheets };
}

// 纸帖在脊布上等距排开。由脊布左端数过已翻的纸厚，得到相对书壳中心的纸折位置。
export function foldOffset(left, right) {
    return (left - right) / 2;
}

// 先按页位扣出活动的一叠。只有进入静止姿态才归入目标侧，不累加运动过程中的小数。
export function bookSection(from, to = from, progress = 0, material = BOOK) {
    const { core, leather, lining, clearance, sheets, paper } = material;
    const board = core + leather + lining;
    const total = sheets * paper;
    const offset = n => ratio(n / sheets) * total;
    const a = offset(from), b = offset(to), t = ratio(progress);
    const left = !t ? a : t === 1 ? b : Math.min(a, b);
    const right = total - (!t ? a : t === 1 ? b : Math.max(a, b));
    const moving = Math.abs(b - a) * Number(t > 0 && t < 1);
    // 书槽压紧与自由边扇开只影响截面高度，不改变材料量。
    const binding = .935, fan = 1.018;
    const side = stack => ({ groove: board + stack * binding, edge: board + stack * fan });
    const closed = 2 * board + total + clearance;
    return {
        board, total, left, right, moving, closed,
        // 方背圆角以外的板厚由脊布填满，合书纸根与红金绳芯都从这道内缘起算。
        paperRoot: board - material.spineRadius,
        // 两侧各多留一段折皮，展开时封板止于折槽外侧。
        openSpine: closed + 1.4 * board,
        shoulder: 2 * board + total * binding + clearance,
        leftSide: side(mix(a, b, t)), rightSide: side(total - mix(a, b, t))
    };
}

export function createCoverBody(position, material = BOOK) {
    const section = bookSection(position, position, 0, material);
    const { board, left } = section;
    const { width, height, overhang, mass } = material;
    const pageWidth = width - overhang;
    // 随板翻起的左页叠按纸张体积折算质量。矩形板绕长边的转动惯量取平行轴定理。
    const paperMass = left * pageWidth * (height - 2 * overhang) * material.paperDensity;
    const fullMass = mass + paperMass;
    const depth = (board + left) / 2;
    return {
        material, section, clasp: claspGeometry(section, material), mass: fullMass,
        centerX: (mass * width + paperMass * pageWidth) / (2 * fullMass),
        centerZ: -depth * paperMass / fullMass,
        inertia: mass * (width ** 2 / 3 + board ** 2 / 12)
            + paperMass * (pageWidth ** 2 / 3 + left ** 2 / 12 + depth ** 2)
    };
}

// 抬过直角后两侧折槽逐渐摊开，中间留出真实的装订宽度。右肩固定，左肩随铰轴退让。
export function spineOpening(angle, material = BOOK) {
    return material.joint * smooth(ratio(2 * angle / PI - 1));
}

// 后板、书芯截面和从纸层下穿出的带根共用同一个投影比例。
export function coverDepthFactor(angle) {
    return .5 + .5 * cos(angle);
}

// 桌面半本书包含半条书脊。纸面和五金都从对应书肩向外量，窄屏单页让左书肩离开视口。
export function halfJoint(width) {
    return width * BOOK.joint / (2 * BOOK.width + BOOK.joint);
}

// 纸张从水平的书肩沿四分之一椭圆弯入装订线。按法线取光，越靠近谷底，
// 对页挡住的光越多。横坐标以半条书槽为单位，折痕中心为零。
export function foldShade(x, material = BOOK) {
    const radius = material.joint / 2;
    const depth = Math.max(0, radius - material.leather);
    const u = 1 - ratio(Math.abs(x));
    const slope = depth * u;
    const run = radius * Math.sqrt(1 - u * u);
    const length = Math.hypot(slope, run);
    if (!length) return 0;
    const ambient = run / length;
    const direct = ratio((run + Math.sign(x) * slope * light.x / light.z) / length);
    return u * (1 - ambient * (.35 + .65 * direct));
}

// 以纸折为支点。立起前由右叠托住，过竖直后左叠的厚度逐渐转到纸折下方。
// 书肩绕过板芯时按椭圆支承半径过渡，避免在直角处突然换轴。
export function coverPlane({ section: { board, left, right }, material }, angle) {
    const vertical = (board + left) * cos(angle);
    const support = (Math.hypot(vertical, board * sin(angle)) - vertical) / 2;
    return (board + right) * (1 - spineOpening(angle, material) / material.joint) + support;
}

// 从活动纸叠的内角沿板面法线量回封板中面。合书时两叠之间留出装订余隙。
export function coverHinge(body, angle) {
    const radius = body.section.board / 2 + body.section.left;
    const gap = spineOpening(angle, body.material);
    const clearance = body.material.clearance * (1 - gap / body.material.joint);
    return {
        x: -radius * sin(angle) - gap,
        z: coverPlane(body, angle) + clearance + radius * cos(angle)
    };
}

export function coverPoint(body, angle, x, y, z) {
    const pivot = coverHinge(body, angle);
    return { x: pivot.x + x * cos(angle) - z * sin(angle), y, z: pivot.z + x * sin(angle) + z * cos(angle) };
}

// 方背中段垂直于封板，只有靠近前后板的两道包皮转角收圆。展开后包皮在槽内拱起。
// 正中留下缝合的织带，不能在两块板都接触桌面时把整个截面压成零宽。
export function spinePoint(body, angle, along) {
    const { section: { board, closed }, material } = body;
    const end = coverPoint(body, angle, 0, 0, board / 2);
    const t = ratio(along);
    if (!t) return { x: 0, z: 0 };
    if (t === 1) return { x: end.x, z: end.z };
    const gap = spineOpening(angle, material);
    const arc = sin(PI * t);
    const radius = angle === PI ? 0 : material.spineRadius * Math.sqrt(ratio(end.z / closed));
    const corner = Math.min(1, 6 * Math.min(t, 1 - t));
    // 板面升至直角时包角已松开，之后按连续弧线展开，避免折角顶进正在落下的前板。
    const profile = mix(corner * (2 - corner), arc, smooth(ratio(2 * angle / PI)));
    const x = end.x * t - radius * profile;
    // 收弧后才允许内衬拱起。按末端切线预留铰轴净距，避免在将要平放时穿出前板外皮。
    const rise = Math.min(material.leather, Math.max(0, gap / PI - radius) * .42);
    return { x, z: end.z * t + rise * arc };
}

export function coverGravity(body, angle, gx = 0, gz = -body.material.gravity) {
    const x = body.centerX * cos(angle) - body.centerZ * sin(angle);
    const z = body.centerX * sin(angle) + body.centerZ * cos(angle);
    // r × mg 在负 y 轴上的分量，正方向是揭开封面。
    return body.mass * (x * gz - z * gx);
}

// 带尾落桌后，扣头的重量由桌面和折缝分担。短带根部近似扭簧，
// 以 kθ = F L sinθ 求平衡角。每次建书只求一次，另给凸出的铜帽留出净高。
function claspGeometry({ board, closed }, material) {
    const { width, strapGap, strap, claspSeat, strapWidth, catchRadius, claspMass, gravity, strapStiffness, snapRise } = material;
    const height = board / 2;
    const stem = closed + strapGap / 2 - height;
    const share = 1 - catchRadius / strap;
    const moment = claspMass * gravity * share * stem;
    let low = Math.acos(ratio((strap + strapGap / 2 - height) / stem));
    let high = Math.acos(ratio((snapRise / share + strapGap / 2 - height) / stem));
    for (let i = 0; i < 32; i++) {
        const angle = (low + high) / 2;
        if (moment * sin(angle) > strapStiffness * angle) low = angle;
        else high = angle;
    }
    const bend = (low + high) / 2;
    // 短带绕铆钉转向地脚，折缝的内角至少让出半个带厚。
    const swivelLimit = Math.atan2(stem * sin(bend), strapWidth / 2 - claspSeat + strapGap / 2);
    const limitAngle = PI + Math.asin(ratio((height + stem * cos(bend) - strapGap / 2) / strap));
    // 竖铆柱穿过后封缝片，柱顶的横轴允许短带立起。扣座在轴心外再留半个窄带宽，
    // 收住背面的钉帽和缝线。短带自身的铆钉压在横轴前方的回折皮上。
    const seatWidth = claspSeat + strapWidth / 4;
    const axleRadius = strapGap * .65;
    const rivetOffset = strapGap * 2.4;
    return { x: width + claspSeat, height, stem, bend, swivelLimit, limitAngle, seatWidth, axleRadius, rivetOffset };
}

// 揭扣越过竖直位置才允许短带外弯。两段在折缝共用一条横向轴。
export function claspPose(body, angle, flap) {
    const { strap, catchRadius, width, strapGap } = body.material;
    const { x, height, stem, bend, swivelLimit, limitAngle } = body.clasp;
    const released = smooth(ratio((flap - PI / 2) / (limitAngle - PI / 2)));
    const tilt = bend * released, swivel = swivelLimit * released;
    const c = cos(swivel), s = sin(swivel);
    const jointX = x + c * stem * sin(tilt);
    const jointY = s * stem * sin(tilt);
    const jointZ = height + stem * cos(tilt);
    const stud = coverPoint(body, angle, x - catchRadius, 0, body.section.board / 2 + strapGap / 2);
    const dx = jointX - c * catchRadius * cos(flap) - stud.x;
    const dy = jointY - s * catchRadius * cos(flap) - stud.y;
    const dz = jointZ + catchRadius * sin(flap) - stud.z;
    const gap = Math.hypot(dx, dy, dz);
    const tipX = jointX - c * strap * cos(flap);
    const tipY = jointY - s * strap * cos(flap);
    const overhang = s * body.material.strapWidth / 2;
    return {
        x, height, stem, tilt, swivel, jointX, jointY, jointZ, flap, tipX, tipY, tipZ: jointZ + strap * sin(flap), gap,
        latched: !angle && gap < .15 * mm && cos(flap) > .999,
        free: tipX - overhang >= width + strapGap && gap > strapGap
    };
}

export function deskShadow(x, y, z) {
    return { x: x + z * light.x / light.z, y: y + z * light.y / light.z };
}

// 将两个带面的中线沿光线投到桌面。两段共用折缝的投影，横向边在桌面上保持原长。
export function claspShadow(latch) {
    return {
        pivot: deskShadow(0, 0, latch.height),
        fold: deskShadow(latch.jointX - latch.x, latch.jointY, latch.jointZ),
        tip: deskShadow(latch.tipX - latch.x, latch.tipY, latch.tipZ)
    };
}

// 可选的装订孔只随开本变化。把扣带的最高点投到桌面，先让出章节位置，再确定扣点。
// 桌面约束使用 CSS 像素，书签始终有至少 44 像素的命中高度。
export function bindingLayout(width, height, material = BOOK) {
    const body = createCoverBody(0, material);
    const { flap } = coverState(body, true);
    const { jointZ, height: base } = claspPose(body, PI, flap);
    const rise = Math.sqrt(Math.max(0, width ** 2 - (height * BOOK.width / BOOK.height) ** 2))
        * (jointZ - base + BOOK.strapGap) / BOOK.width;
    const pad = 8;
    const tight = .45 * height - rise < 174 + pad * 2;
    const tab = tight ? 44 : 50, gap = tight ? 5 : 12;
    const span = tab * 3 + gap * 2;
    const edge = Math.max(.45 * height, span + 2 * pad + rise);
    const center = edge / height + BOOK.strapWidth / (2 * BOOK.height);
    return { tab, gap, center, rise, ceiling: edge - rise - span - pad };
}

export function coverState(body, open = false) {
    return {
        angle: open ? PI : 0, velocity: 0, flap: open ? body.clasp.limitAngle : 0,
        flapSpeed: 0, impulse: 0, quiet: 0
    };
}

// 手对扣头的作用力有上限。以折缝为轴，短边受包皮张力约束，扣头质量集中在铆钉处。
export function advanceClasp(body, state, release, dt = BOOK_STEP) {
    const { claspMass, catchRadius, gravity } = body.material;
    const { limitAngle } = body.clasp;
    const error = (release ? limitAngle : 0) - state.flap;
    if (!error && !state.flapSpeed) return;
    const inertia = claspMass * catchRadius ** 2;
    const weight = claspMass * gravity * catchRadius * cos(state.flap);
    const hand = limit(inertia * (21 ** 2 * error + Math.sign(error) * 18) + weight, -.004, .004);
    // 回转时带端离支点最远。用手指带动折缝的角速上限约束尖端扫过的距离。
    state.flapSpeed = limit(state.flapSpeed + dt * ((hand - weight) / inertia - 27 * state.flapSpeed), -16, 16);
    state.flap = limit(state.flap + dt * state.flapSpeed, 0, limitAngle);
    if (state.flap === 0 || state.flap === limitAngle) state.flapSpeed = 0;
}

const HAND_LIMIT = 160, HAND_GAIN = 29, HAND_DAMPING = 74;

// 有限速度和加速度的手持约束。角误差用弧度，角速度为 rad/s，最终外力由各材料单独限幅。
export function handAcceleration(error, velocity) {
    const brake = Math.sqrt(1.46 * HAND_LIMIT * Math.abs(error));
    const target = Math.sign(error) * Math.min(13, Math.abs(error) * HAND_GAIN, brake);
    return limit((target - velocity) * HAND_DAMPING, -HAND_LIMIT, HAND_LIMIT);
}

// 静止约束先线性增力，再受材料与手力上限截断。积分为带方向的单位惯量做功，量纲为 rad²/s²。
export function gripWork(error, maximum) {
    const strength = limit(handAcceleration(error, 0), -maximum, maximum);
    const ramp = Math.abs(strength) / (HAND_GAIN * HAND_DAMPING);
    return strength * (Math.abs(error) - ramp / 2);
}

// 半隐式积分。驱动器在正常重力下托住板重，手力、阻尼和摩擦都在同一个角动量方程内。
// goal 为 null 时松手，外加力矩为零。反向只改变目标，不重置位置和速度。
export function advanceCover(body, state, goal, { dt = BOOK_STEP, speed = 1, torque = 0, gx = 0,
    gz = -body.material.gravity, forceLimit = body.material.torqueLimit, grip } = {}) {
    const { inertia, material } = body;
    if (!Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(BOOK_STEP, dt);
    const opening = goal !== null && goal > 0;
    const releasing = opening || state.angle > 0 || state.velocity > 0;
    advanceClasp(body, state, releasing, dt);
    state.impulse = 0;
    // 端点的支承反力抵消静载，防止浮点残差在扣合阶段反复唤醒铰链。
    if ((!claspPose(body, state.angle, state.flap).free && !state.angle)
        || (state.angle === goal && !state.velocity && !torque)) {
        state.velocity = 0;
    } else {
        const gravity = coverGravity(body, state.angle, gx, gz);
        const spring = material.jointStiffness * (PI / 2 - state.angle);
        const friction = material.friction * Math.tanh(state.velocity * 20);
        const damping = material.damping * state.velocity;
        if (grip !== undefined) {
            // 按点到铰轴越近，手指同样的力能施加的力矩越小。支承和制动都受外力上限约束。
            forceLimit *= limit(grip, .15, 1);
            torque += body.inertia * handAcceleration(goal - state.angle, state.velocity)
                + damping + friction - gravity - spring;
        } else if (goal !== null) {
            const error = goal - state.angle;
            // 限制手的速度和力矩。按剩余角距计算制动速度，留出手指离开后最后的接触冲量。
            const accelerationLimit = 20 * speed ** 2;
            const brakingSpeed = Math.sqrt(.7 * accelerationLimit * Math.abs(error));
            const target = Math.sign(error) * Math.min(4.7 * speed, brakingSpeed);
            const drive = limit((target - state.velocity) * 28 * speed, -accelerationLimit, accelerationLimit);
            torque += inertia * drive + .8 * (damping + friction)
                - coverGravity(body, state.angle, 0, -BOOK.gravity) - spring;
        }
        const applied = limit(torque, -forceLimit, forceLimit);
        const acceleration = (applied + gravity + spring - damping - friction) / inertia;
        state.velocity += acceleration * dt;
        const previous = state.angle;
        const next = previous + dt * state.velocity;
        state.angle = limit(next, 0, PI);
        if (next <= 0 || next >= PI) {
            // 接触约束抵消持续的静载。只有从空中落到支承面时才向织带传递冲量。
            if (previous !== state.angle) state.impulse = state.velocity * inertia / material.width;
            state.velocity = 0;
        } else if (grip !== undefined && Math.abs(goal - state.angle) < .00008
            && Math.abs(state.velocity) < .003 && Math.abs(torque) < forceLimit) {
            state.angle = goal;
            state.velocity = 0;
        }
    }
    const stop = opening ? PI : 0;
    const caught = opening ? state.flap === body.clasp.limitAngle : !state.flap;
    state.quiet = state.angle === stop && caught && !state.velocity && !state.flapSpeed ? state.quiet + 1 : 0;
}

// 自动翻动一次性按固定步长求解。只记录活动刚体，显示刷新率不参与积分。
export function solveCover(body, closing, duration, initial) {
    const state = initial ? { ...initial, quiet: 0 } : coverState(body, closing);
    if (![state.angle, state.velocity, state.flap, state.flapSpeed, duration].every(Number.isFinite) || duration <= 0) return;
    const goal = closing ? 0 : PI;
    // 开书只需等扣头越过书口。合书要在接触之后留出回转和按扣的完整行程。
    const speed = limit(1050 / Math.max(1, duration - (closing ? 252 : 112)), .9, 1.62);
    const poses = [{ ...state, time: 0 }];
    let impulse = 0, contact;
    for (let step = 1; step <= 240; step++) {
        advanceCover(body, state, goal, { speed });
        const time = step * BOOK_STEP * 1000;
        if (![state.angle, state.velocity, state.flap, state.flapSpeed].every(Number.isFinite)) return;
        if (state.impulse && state.angle === goal) {
            impulse = state.impulse;
            contact = time;
        }
        poses.push({ ...state, time });
        if (state.quiet >= 3) {
            const end = Math.max(initial ? 0 : duration, time);
            if (end > time) poses.push({ ...state, time: end });
            return { poses, duration: end, contact, impulse };
        }
    }
}

// 82px 是展开时用于阅读和命中的外露长度。合书时取布签最外侧 40px 映射到实际燕尾。
const tabOutside = 82;
export function tabRelease(angle) {
    return smooth(ratio((angle / PI - .45) / .52));
}

// 闭合时只露出三枚燕尾。按封板离开书口的角度释放夹持，摊平后接到可点击的布签。
// 布面上的印字按阅读排版取样，和纸面一样先从实物比例映射至双页，再交给取景镜头。
export function coverTabs(width, height, material = BOOK) {
    const { tab, gap, ceiling } = bindingLayout(width, height, material);
    const top = Math.max(8, Math.min(height - 254, ceiling, 132));
    const reach = (width - halfJoint(width)) * BOOK.tabReach / BOOK.width;
    return {
        x: reach - tabOutside, y: height * BOOK.tabHead / BOOK.height - top,
        scaleX: reach / 40, scaleY: height * BOOK.tabSpan / BOOK.height / (3 * tab + 2 * gap)
    };
}

// 点按反向与拖动共用同一个时钟。任意时刻从相邻固定步插值，速度也随姿态交接。
export function sampleCover(track, time) {
    const { poses } = track;
    const at = limit(Number.isFinite(time) ? time : 0, 0, track.duration);
    const i = Math.min(poses.length - 2, Math.floor(at / (1000 * BOOK_STEP)));
    const a = poses[i], b = poses[i + 1];
    const t = ratio((at - a.time) / (b.time - a.time));
    return {
        angle: mix(a.angle, b.angle, t), velocity: mix(a.velocity, b.velocity, t),
        flap: mix(a.flap, b.flap, t), flapSpeed: mix(a.flapSpeed, b.flapSpeed, t),
        impulse: 0, quiet: 0
    };
}

// 纸面宽高比随视口变化。镜头等比推进，宽屏只改变俯角，窄屏只改变偏航角。
// 透视集中在抬板阶段，两端为平行投影。装订缝合到屏幕上的同一条线。
export function coverCamera(cover, target, angle, clasp, mobile = false) {
    const turn = ratio(angle / PI);
    const travel = smooth(turn);
    // 窄双页要在封板侧立前把转轴送近画面中线，否则短拖已被镜头位移放大成越过重心。
    const narrow = mobile ? 0 : ratio(1 - target.width / cover.width);
    const pan = smooth(ratio(turn / (1 - .63 * narrow)));
    const framing = smooth(ratio((turn - .42) / .58));
    const joint = mobile ? 0 : halfJoint(target.width);
    const rx = (target.width - joint) / cover.width, ry = target.height / cover.height;
    const distance = Math.max(1800, 6 * Math.max(cover.height, target.height));
    const lift = sin(angle);
    const pitch = Math.acos(ratio(ry / Math.max(rx, ry))) * framing;
    const yaw = Math.acos(ratio(rx / Math.max(rx, ry))) * framing;
    // 纸面落稳时回到正投影，避免已画在平页下的纸叠厚度又被投到书壳外。
    const parallax = 1 - spineOpening(angle) / BOOK.joint;
    // 镜头随俯角调整距离，尽量把举起的自由边留在取景框内。
    const focus = (1 - (.105 + .38 * narrow) * lift ** 2) * mix(1, Math.max(rx, ry), framing);
    const rise = lift * cover.width;
    const shift = parallax * sin(pitch) * rise / 2;
    const room = mix(cover.height / 2, target.height / 2, travel) + Math.min(18, cover.top, target.top);
    const eye = distance / Math.max(.00001, lift ** 2);
    const half = cover.height / 2 * cos(pitch) + shift;
    const zoom = Math.min(focus, room / (half + room * (rise + sin(pitch) * cover.height / 2) / eye));
    const camera = {
        x: mix(cover.left, target.left, pan) + framing * joint,
        y: mix(cover.top + cover.height / 2, target.top + target.height / 2, travel) + shift * zoom,
        zoom, pitch, yaw, parallax, perspective: eye
    };
    const { viewportWidth, viewportHeight } = target;
    if (!clasp || !viewportWidth || !viewportHeight) return camera;
    // 展开的手机连续纸面铺满屏幕，书外的扣带与书尾会随装订边一起离开取景区。
    const keep = mobile ? 1 - smooth(ratio((turn - .28) / .32)) : 1;
    const scale = cover.width / BOOK.width;
    const closed = clasp.stem + clasp.height - BOOK.strapGap / 2;
    const tail = BOOK.ribbonTail + closed * BOOK.edgeY * coverDepthFactor(angle);
    const end = projectBookPoint({ x: 0, y: BOOK.height / 2 + tail, z: 0 }, camera, scale);
    if (end.y > viewportHeight - 2 && camera.y < viewportHeight - 2) {
        const fit = (viewportHeight - 2 - camera.y) / (end.y - camera.y);
        camera.zoom *= mix(1, fit, keep);
    }
    // 偏航后最靠外的可能是折缝。揭扣阶段提前让出皮带的扫掠范围，避免跟随扣头来回抽动。
    const right = (x, y, z) => projectBookPoint({ x, y, z: z - clasp.height }, camera, scale).x;
    const sweep = smooth(ratio(clasp.flap / (PI * .72))) * (1 - smooth(ratio(turn / .38)));
    const reserve = clasp.x + sweep * (clasp.stem * .3 + BOOK.strap);
    const extent = BOOK.strapWidth * sin(clasp.swivel) / 2;
    // 窄双页侧看时，伸出的布签会比已经放下的扣头更靠外。预留两者的投影并集。
    const tab = mobile ? BOOK.tabReach
        : mix(BOOK.tabReach, tabOutside * BOOK.width / (target.width - joint), tabRelease(angle));
    const edge = Math.max(right(BOOK.width + tab, .2 * BOOK.height, clasp.height),
        right(clasp.jointX + extent, clasp.jointY, clasp.jointZ),
        right(clasp.tipX + extent, clasp.tipY, clasp.tipZ), right(reserve, 0, clasp.height));
    // 先利用空白，左边碰到书脊才让整书等比退远。屏幕变化不会给封板或织带施力。
    const reach = edge - camera.x;
    const spine = BOOK.spineRadius * scale * camera.zoom;
    const factor = mix(1, ratio((viewportWidth - 12) / (reach + spine)), keep);
    camera.zoom *= factor;
    const excess = Math.max(0, camera.x + factor * reach + 6 - viewportWidth);
    camera.x -= Math.min(Math.max(0, camera.x - spine * factor - 5), excess) * keep;
    return camera;
}

// 按列存放屏幕基向量。只逐渐收回高度在画面上的偏移，深度仍参与遮挡排序。
// 三维渲染、抓点反查和取景边界使用同一个相机矩阵。
export function coverProjection({ pitch, yaw, parallax = 1 }) {
    const cx = cos(pitch), sx = sin(pitch), cy = cos(yaw), sy = sin(yaw);
    return [
        cy, sx * sy, -cx * sy, 0,
        0, cx, sx, 0,
        parallax * sy, -parallax * sx * cy, cx * cy, 0,
        0, 0, 0, 1
    ];
}

export function projectBookPoint(point, camera, scale) {
    const { zoom, perspective } = camera;
    const axes = coverProjection(camera);
    const x = axes[0] * point.x + axes[8] * point.z;
    const y = axes[1] * point.x + axes[5] * point.y + axes[9] * point.z;
    const z = axes[2] * point.x + axes[6] * point.y + axes[10] * point.z;
    const factor = zoom * scale / Math.max(.1, 1 - z * zoom * scale / perspective);
    return { x: camera.x + factor * x, y: camera.y + factor * y, z };
}

// 封板和纸页都按单调投影查找实际抓点，跨过视口边缘时限制到两个接触端点。
export function gripAngle(positions, x) {
    const count = positions.length - 1;
    if (x >= positions[0]) return 0;
    if (x <= positions[count]) return PI;
    let a = 0, b = count;
    while (b - a > 1) {
        const i = (a + b) >> 1;
        if (positions[i] > x) a = i;
        else b = i;
    }
    return PI * (a + (positions[a] - x) / (positions[a] - positions[b])) / count;
}

// 一次抓握只建一条投影反查表。实际封板上选中的点绕铰轴走圆弧，透视和镜头位移只影响取样坐标。
export function coverGrip({ body, cover, target, mobile, scale }, { grip, y, span, startX }, closing) {
    const count = 48;
    const positions = new Float64Array(count + 1);
    const { width, height } = body.material;
    const depth = closing ? -body.section.board / 2 - body.section.left : body.section.board / 2;
    const { flap } = coverState(body, true);
    for (let i = 0; i <= count; i++) {
        const angle = PI * i / count;
        const camera = coverCamera(cover, target, angle, claspPose(body, angle, flap), mobile);
        const point = coverPoint(body, angle, width * grip, height * (y - .5), depth);
        point.z -= coverPlane(body, angle);
        const x = projectBookPoint(point, camera, scale).x;
        // 侧视时可能有局部回折，连续取先到达的接触点。
        positions[i] = i ? Math.min(positions[i - 1], x) : x;
    }
    const upright = positions[count / 2];
    return progress => {
        if (!progress) return closing ? PI : 0;
        let x = startX + (closing ? 1 : -1) * span * progress;
        // 手机打开后左板在视口外。靠近屏边时给手指留出越过重心的余量，反向先把内衬带回画面。
        if (closing && positions[count] < 0) {
            const enter = .36;
            x = progress < enter ? mix(positions[count], upright, progress / enter)
                : x - (startX + span * enter - upright) * (1 - smooth(ratio((progress - enter) / .34)));
        } else if (!closing) {
            x -= Math.max(0, startX - span * .81 - upright) * smooth(ratio((progress - .54) / .27));
        }
        if (x >= positions[0]) return closing ? 0 : .001;
        return gripAngle(positions, x);
    };
}

// 光线由左上方斜射向桌面。内衬与封板两面按法线取光，不用贯穿整本书的染色。
export function coverLighting(angle) {
    const nx = -sin(angle), nz = cos(angle);
    const direct = -light.x * nx + light.z * nz;
    return {
        leather: ratio(.32 * (light.z - direct)), lining: ratio(.24 * (light.z + direct)),
        cast: cos(angle) + sin(angle) * light.x / light.z, reach: sin(angle) * light.y / light.z
    };
}
