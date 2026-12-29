import { createClipFrames, createTabFrames } from './page-curl.mjs?v=2.2.21';

// 一次只取正反两个可见面，回形针和跨页布签排在图集末尾，按安装点的切面投影。
// 每顶点六个浮点数，依次为书页坐标 xyz、纹理坐标 uv 和局部亮度或材质标记。
const STRIDE = 6;
const MESH_STAGE_TIMEOUT_MS = 1000;
const TILE_WIDTH = 48;
const TILE_HEIGHT = 56;
const CLIP_CORNERS = [[-16, -16], [-16, 36], [26, -16], [26, -16], [-16, 36], [26, 36]];

// 两块布面、燕尾截面和八边铜钉只在挂载时三角化一次，局部原点为与纸边的接触点。
function fabricVertices(tab, front, back) {
    const { width, height, inset, outline, stud, radius, gauge, rise } = tab;
    const high = tab.exposed ? gauge : gauge / 2;
    const low = high - gauge;
    const points = [];
    const add = ([x, y], z, u, v, kind) => points.push([x - inset, y - height / 2, z, u, v, kind]);
    for (const tile of [front, back]) {
        const reverse = tile.back;
        const z = reverse ? low : high;
        for (const j of [0, 4, 2, 0, 2, 1, 2, 4, 3]) {
            const point = outline[j];
            add(point, z, tile.x + point[0], tile.y + point[1], reverse ? 2.5 : 2);
        }
    }
    const sides = [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]];
    for (let i = 0; i < outline.length - 1; i++) {
        for (const [j, k] of sides) add(outline[i + j], k ? low : high, front.x + width - 31, front.y + 3, 3);
    }
    const cap = high + rise, foot = low - .48 * rise;
    const circle = Array.from({ length: 9 }, (_, j) => [Math.cos(j * Math.PI / 4), Math.sin(j * Math.PI / 4)]);
    for (let i = 0; i < 8; i++) {
        const studPoint = (j, z, kind) => {
            const [u, v] = circle[i + j];
            add([stud + radius * u, height * .5 + radius * v], z, u, v, kind);
        };
        for (const z of [cap, foot]) {
            add([stud, height * .5], z, 0, 0, 4);
            studPoint(0, z, 4);
            studPoint(1, z, 4);
        }
        for (const [j, k] of sides) studPoint(j, k ? cap : foot, 5);
    }
    return points;
}

// 燕尾抬起时会投到平放位置之外。按视线与签尖旋转轨迹相切时的投影留出画布。
function tabPadding({ tabs, perspective = Infinity }, width) {
    if (tabs?.length > 3) return Infinity;
    let padding = 0;
    for (const tab of tabs ?? []) {
        const radius = width + tab.width - tab.inset;
        const ratio = radius / perspective;
        if (ratio >= 1) return Infinity;
        padding = Math.max(padding, Math.ceil(radius / Math.sqrt(1 - ratio * ratio) - width) + 8);
    }
    return padding;
}

export function meshLayout(geometry, clips) {
    const { width, height, count, cuts } = geometry;
    if (!Number.isFinite(width + height) || Math.min(width, height) <= 0 || Math.max(width * 2, height) > 4096
        || !Number.isInteger(count) || count < 1 || count > 48 || !Number.isInteger(clips) || clips < 0 || clips > 64) return null;
    const columns = Math.floor(2 * width / TILE_WIDTH);
    if (!columns) return null;
    const tiles = Array.from({ length: clips }, (_, i) => ({
        x: i % columns * TILE_WIDTH + 18, y: height + Math.floor(i / columns) * TILE_HEIGHT + 18
    }));
    const vertices = 2 * (count + 1);
    // 厚叠共用同一张正反面图集。背面另取一组顶点，三条截面沿外缘连成一圈。
    const surfaces = geometry.depth ? 4 * vertices : vertices;
    const fabrics = [], tabs = [];
    const padding = tabPadding(geometry, width);
    if (!Number.isFinite(padding)) return null;
    let rows = height + Math.ceil(clips / columns) * TILE_HEIGHT, x = 0, row = 0;
    let extras = clips * CLIP_CORNERS.length;
    for (const tab of geometry.tabs ?? []) {
        if (tab.width + 4 > width || cuts) return null;
        if (x + 2 * (tab.width + 4) > 2 * width) {
            x = 0;
            rows += row;
            row = 0;
        }
        const pair = [false, true].map(back => {
            const tile = { tab, x: x + 2, y: rows + 2, back };
            x += tab.width + 4;
            return tile;
        });
        fabrics.push(...pair);
        row = Math.max(row, tab.height + 4);
        const points = fabricVertices(tab, ...pair);
        tabs.push({ tab, points });
        extras += points.length;
    }
    return { geometry, tiles, vertices, surfaces, fabrics, tabs, padding, extras,
        length: (surfaces + extras) * STRIDE, width: width * 2, height: rows + row, hinge: cuts ? 0 : width };
}

// 正反面共用相同的顶点。折线外的区域由采样边界剔除，弯曲时也不需要在接缝上覆盖额外的像素。
export function meshTrack(frames, layout, anchors, reuse) {
    const { height, count, cuts, dimensions, backwards } = layout.geometry;
    const mirror = !cuts && backwards ? -1 : 1;
    const clips = anchors.map(anchor => createClipFrames(frames, anchor, true));
    const tabs = layout.tabs.map(({ tab }) => createTabFrames(frames, layout.geometry, tab, true));
    const low = cuts ? 0 : -dimensions.padding;
    const high = cuts ? height : low + dimensions.stripHeight;
    // 厚叠平行书脊旋转，纸面与三条切边共用同一组裁口。取样坐标与顶点一起内收，避免拉伸文字。
    const insets = !cuts && layout.geometry.depth
        ? Array.from({ length: count + 1 }, (_, i) => dimensions.edgeInset(dimensions.extent * i / count)) : null;
    return frames[0].map((frame, k) => {
        const block = reuse?.[k] ?? new Float32Array(layout.length);
        const { tilt = 0, originY = 0, radius, boundary, intensity } = frame;
        const c = Math.cos(tilt), s = Math.sin(tilt);
        let p = 0;
        for (let i = 0; i <= count; i++) {
            const edge = i === count;
            const strip = frames[edge ? i - 1 : i][k];
            const point = edge ? strip.last : strip.first;
            const along = cuts ? point.x : point.u;
            const material = cuts ? cuts[i] : dimensions.extent * i / count;
            // 光源在左上。折起的纸背靠近峰顶变暗，正面的切线迎光处变亮。
            const t = radius ? (material - boundary) / radius : 0;
            const light = cuts ? -(edge ? strip.rightShade : strip.leftShade)
                : frame.block ? -.16 * frame.block.s + .09 * (i / count - .5) * intensity
                : intensity * (.14 * Math.exp(-4 * (t - .26) ** 2) - .27 * Math.exp(-1.35 * (t - 1.72) ** 2));
            for (let side = 0; side < 2; side++) {
                const trim = insets?.[i] ?? 0;
                const v = side ? high - trim : low + trim;
                block[p++] = layout.hinge + mirror * (c * along - s * v);
                block[p++] = originY + s * along + c * v;
                block[p++] = point.z + (cuts ? 0 : 1);
                block[p++] = c * material - s * v;
                block[p++] = originY + s * material + c * v;
                block[p++] = light;
            }
        }
        if (layout.geometry.depth) {
            const { depth, c, s } = frame.block;
            const face = p;
            block.copyWithin(face, 0, face);
            for (let i = 0; i < face; i += STRIDE) {
                block[face + i] += mirror * depth * s;
                block[face + i + 2] -= depth * c;
            }
            p += face;
            for (let i = 0; i < layout.vertices; i++) {
                // 天头正向、书口由上至下、地脚反向。相邻三角形直接使用纸面顶点。
                const edge = i <= count ? i * 2 : 2 * (layout.vertices - i) - 1;
                for (let back = 0; back <= 1; back++) {
                    const a = edge * STRIDE + back * face;
                    block[p++] = block[a];
                    block[p++] = block[a + 1];
                    block[p++] = block[a + 2];
                    block[p++] = back * depth;
                    block[p++] = back;
                    block[p++] = -2;
                }
            }
        }
        for (let j = 0; j < clips.length; j++) {
            const { axisX, axisY, origin } = clips[j][k];
            for (const [x, y] of CLIP_CORNERS) {
                block[p++] = (backwards ? 0 : layout.hinge) + origin[0] + axisX[0] * x + axisY[0] * y;
                block[p++] = origin[1] + axisX[1] * x + axisY[1] * y;
                block[p++] = origin[2] + axisX[2] * x + axisY[2] * y;
                block[p++] = layout.tiles[j].x + x;
                block[p++] = layout.tiles[j].y + y;
                block[p++] = 2;
            }
        }
        for (let j = 0; j < tabs.length; j++) {
            const { origin, outward, down, normal } = tabs[j][k];
            for (const [x, y, z, u, v, kind] of layout.tabs[j].points) {
                for (let d = 0; d < 3; d++) block[p++] = origin[d] + x * outward[d] + y * down[d] + z * normal[d];
                block[p++] = u;
                block[p++] = v;
                block[p++] = kind;
            }
        }
        return block;
    });
}

// 显示时钟只在两次求解采样之间插值。拖动时只有当前一帧，松手和中途反转复用同一组缓冲。
export function sampleMesh(track, phase, target) {
    const index = Math.min(1, Math.max(0, phase)) * (track.length - 1);
    const left = Math.floor(index), t = index - left;
    const a = track[left], b = track[Math.min(left + 1, track.length - 1)];
    for (let i = 0; i < target.length; i++) target[i] = a[i] + (b[i] - a[i]) * t;
}

// 与 CSS 投影共用透视中心。深度测试同时处理翻起的背面、平放的纸面和纸夹。
const VERTEX = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 material;
uniform vec4 view;
uniform vec4 origin;
out vec3 surface;

void main() {
    float f = position.z / view.z;
    vec2 point = (position.xy + vec2(origin.z, view.w) - origin.xy * f) / view.xy;
    gl_Position = vec4(2. * point.x - (1. - f), (1. - f) - 2. * point.y, -.5 * f, 1. - f);
    surface = material;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 surface;
uniform vec4 page;
uniform sampler2D paper;
out vec4 color;

void main() {
    if (surface.z < -1.) {
        float lines = .06 * cos(3.6 * surface.x) + .035 * cos(7.1 * surface.x);
        color = vec4(vec3(.90, .80, .62) * (.97 + lines - .19 * surface.y), 1.);
    } else if (surface.z > 3.5) {
        float light = max(0., 1. - length(surface.xy + vec2(.27, .33)));
        color = vec4(mix(vec3(.39, .19, .06), vec3(1., .91, .64), light), 1.);
        if (surface.z > 4.5) color.rgb *= .68;
    } else if (surface.z > 1.) {
        if (surface.z < 2.75 && gl_FrontFacing != (surface.z < 2.25)) discard;
        color = texture(paper, surface.xy / page.zw);
        if (color.a < .004) discard;
        if (surface.z > 2.75) color.rgb *= .55;
    } else {
        vec2 uv = surface.xy / vec2(abs(page.x), page.y);
        if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
        bool front = gl_FrontFacing == (page.x > 0.);
        float u = (gl_FrontFacing ? uv.x : 1. - uv.x) + float(!front);
        color = texture(paper, vec2(u * .5, uv.y * page.y / page.w));
        color.rgb *= 1. + surface.z;
    }
}`;

function linkProgram(gl) {
    const program = gl.createProgram();
    if (!program) return;
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const shader = gl.createShader(type);
        if (!shader) {
            gl.deleteProgram(program);
            return;
        }
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return;
    }
    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return { view: gl.getUniformLocation(program, 'view'), origin: gl.getUniformLocation(program, 'origin'),
        page: gl.getUniformLocation(program, 'page') };
}

// 当前文档只创建一套程序。图集和顶点在退出翻页时删除，同尺寸的空绘制缓冲只短暂保留。
let device;

function sizeBuffer(canvas, width, height, count) {
    const pixels = width * height;
    const budget = Math.min(2400000, Math.max(pixels, count * 100000));
    const ratio = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(width, height), Math.sqrt(budget / pixels));
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
}

function viewportKey(width, height) {
    return [width, height, window.devicePixelRatio || 1].join(':');
}

function paperDevice() {
    if (device !== undefined) return device;
    if (typeof globalThis.WebGL2RenderingContext?.prototype.texElementSubImage2D !== 'function'
        || typeof globalThis.HTMLCanvasElement?.prototype.getElementImageDefaultSize !== 'function') return;
    const canvas = document.createElement('canvas');
    if (typeof canvas.requestPaint !== 'function') return;
    canvas.setAttribute('content', 'drawable');
    canvas.className = 'book-page-mesh';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.inert = true;
    // 企业策略或图形加速被关闭时保留原有纸带实现，避免每次翻页都重试创建上下文。
    device = null;
    // 在取得上下文之前选定首张画布的像素数。渲染坐标仍以纸面计算，避免首击触发两次显卡同步。
    const initial = window.innerWidth > 0 && window.innerHeight > 0 && viewportKey(window.innerWidth, window.innerHeight);
    if (initial) sizeBuffer(canvas, window.innerWidth, window.innerHeight, 24);
    let gl;
    try {
        gl = canvas.getContext('webgl2', { antialias: false, depth: true, failIfMajorPerformanceCaveat: true });
    } catch (error) {
        if (!(error instanceof DOMException)) throw error;
    }
    if (!gl) return;
    const state = { gl, canvas, initial, program: linkProgram(gl) };
    state.release = () => {
        clearTimeout(state.timer);
        if (state.abort) return;
        state.viewport = state.initial = null;
        if (canvas.width !== 1 || canvas.height !== 1) canvas.width = canvas.height = 1;
    };
    if (initial) state.timer = setTimeout(state.release, 5000);
    window.addEventListener('pagehide', state.release);
    canvas.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        state.program = null;
        state.abort?.();
    });
    canvas.addEventListener('webglcontextrestored', () => {
        state.program = linkProgram(gl);
        state.desktopRetryAt = 0;
        state.desktopTimedOut = false;
    });
    device = state;
    return state;
}

// 空绘制缓冲首次改尺寸可能同步等候显卡，此处只查询状态，不主动申请上下文。
export function needsPaperBuffer() {
    return device !== null && !device?.viewport && device?.initial !== viewportKey(window.innerWidth, window.innerHeight)
        && typeof globalThis.WebGL2RenderingContext?.prototype.texElementSubImage2D === 'function';
}

// 不在资源准备前创建上下文。桌面连续失败时只暂停桌面的网格尝试。
export function canTryDesktopMesh() {
    return !device?.desktopRetryAt || performance.now() >= device.desktopRetryAt;
}

export function supportsPaperMesh() {
    return Boolean(paperDevice()?.program);
}

// 两面的宽度会随纸折改变。按这一开本最宽的单页分配，实际纸面居中，纹理仍按原尺寸取样。
// 在浏览器提交新页面的绘制前调整空缓冲，避免更改 canvas.width 时同步等待这轮栅格化。
export function reservePaperBuffer(geometry) {
    if (!device?.program || device.abort) return;
    const { canvas } = device;
    const { width, height, cuts, count, maxSheet = width } = geometry;
    const outputWidth = cuts ? width : 2 * (maxSheet + tabPadding(geometry, maxSheet));
    const outputHeight = cuts ? height : window.innerHeight;
    if (!Number.isFinite(outputWidth + outputHeight) || Math.min(outputWidth, outputHeight) <= 0) return;
    // 初始画布按整个视口分配。书签换侧只改变投影范围，连续阅读期间避免反复缩放显卡缓冲。
    if (device.initial !== viewportKey(window.innerWidth, window.innerHeight)) device.initial = null;
    const viewport = device.initial || viewportKey(outputWidth, outputHeight);
    if (device.viewport !== viewport) {
        if (!device.initial) sizeBuffer(canvas, outputWidth, outputHeight, count);
        device.viewport = viewport;
    }
    // 复用时重新计时，避免等图片时被上一页的定时器回收。提前取消或改走纸带仍会释放。
    clearTimeout(device.timer);
    device.timer = setTimeout(device.release, 5000);
    return { outputWidth, outputHeight, padding: cuts ? 0 : outputWidth / 2 - width };
}

function upload(gl, source) {
    const { width, height } = gl.canvas.getElementImageDefaultSize(source);
    if (!(width > 0 && height > 0) || width * height > 16000000 || Math.max(width, height) > 8192) return false;
    // 非整数缩放时最后一列也要分配纹理空间，否则上传会被整个拒绝。
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, Math.ceil(width), Math.ceil(height), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texElementSubImage2D(gl.TEXTURE_2D, 0, 0, 0, source);
    return true;
}

// 图集在浏览器交付首份绘制记录时上传一次。真实页面或平放的旧页在此之前始终可见。
export function createPaperMesh(host, layout, source, anchors, onAbort) {
    const { gl, canvas, program } = paperDevice();
    const { width, height, cuts, backwards, perspective } = layout.geometry;
    const top = cuts ? 0 : Math.round(host.getBoundingClientRect().top);
    const vertices = new Float32Array(layout.length);
    const texture = gl.createTexture(), buffer = gl.createBuffer();
    let track, timer, pending, fence, stopped = false;

    function clear() {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        if (pending != null) cancelAnimationFrame(pending);
        if (fence) gl.deleteSync(fence);
        device.abort = null;
        canvas.onpaint = null;
        canvas.remove();
        canvas.replaceChildren();
        gl.deleteBuffer(buffer);
        gl.deleteTexture(texture);
        // 连续翻页不反复改变绘制缓冲尺寸。清空颜色和深度，离开或停止翻动后回收空缓冲。
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        if (document.hidden) device.release();
        else device.timer = setTimeout(device.release, 5000);
    }

    function draw(phase) {
        if (stopped) return;
        sampleMesh(track, phase, vertices);
        gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
        if (layout.geometry.depth) {
            // 厚叠的前后两层各自有内外侧。只画朝外的三角形，避免侧立前后重复采样整面图文。
            // 反翻的桌面纸带镜像了横坐标，手机回翻只倒放时间。
            const mirrored = backwards && !cuts;
            gl.enable(gl.CULL_FACE);
            gl.cullFace(mirrored ? gl.FRONT : gl.BACK);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, layout.vertices);
            gl.cullFace(mirrored ? gl.BACK : gl.FRONT);
            gl.drawArrays(gl.TRIANGLE_STRIP, layout.vertices, layout.vertices);
            gl.disable(gl.CULL_FACE);
            gl.drawArrays(gl.TRIANGLE_STRIP, 2 * layout.vertices, 2 * layout.vertices);
        } else gl.drawArrays(gl.TRIANGLE_STRIP, 0, layout.vertices);
        if (layout.extras) gl.drawArrays(gl.TRIANGLES, layout.surfaces, layout.extras);
    }

    function prepare(report, submitted) {
        function ready(ok, timedOut = false) {
            if (stopped) return;
            if (!cuts) {
                // 冷启动的一次迟到只影响当前页。连续超时或明确拒绝时，避免后续连翻反复等待。
                const pause = !ok && (!timedOut || device.desktopTimedOut);
                device.desktopRetryAt = pause ? performance.now() + 5000 : 0;
                device.desktopTimedOut = timedOut;
            }
            report(ok);
        }
        if (!texture || !buffer || gl.isContextLost()) return ready(false);
        const output = reservePaperBuffer(layout.geometry);
        if (!output) return ready(false);
        const { outputWidth, outputHeight, padding } = output;
        clearTimeout(device.timer);
        // 首帧交接前丢失上下文仍可换用纸带。播放中丢失则交还真实页面。
        device.abort = () => ready(false);
        Object.assign(canvas.style, { top: `${-top}px`, left: `${-padding}px`, width: `${outputWidth}px`, height: `${outputHeight}px` });
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform4f(program.view, outputWidth, outputHeight, perspective, top);
        gl.uniform4f(program.origin, outputWidth / 2, height * (cuts ? .45 : .42) + top, padding, 0);
        gl.uniform4f(program.page, backwards && !cuts ? -width : width, height, layout.width, layout.height);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
        for (const n of [0, 1]) {
            gl.enableVertexAttribArray(n);
            gl.vertexAttribPointer(n, 3, gl.FLOAT, false, STRIDE * 4, n * 12);
        }
        gl.bindTexture(gl.TEXTURE_2D, texture);
        source.setAttribute('drawable', '');
        Object.assign(source.style, { width: `${layout.width}px`, height: `${layout.height}px` });
        canvas.append(source);
        host.prepend(canvas);
        // 首次栅格化可能推迟整批帧回调。到期时先无阻塞地核对回执，避免丢弃已完成的纹理。
        function checkUpload(expired) {
            if (stopped || !fence) return;
            const status = gl.clientWaitSync(fence, 0, 0);
            if (status === gl.TIMEOUT_EXPIRED) {
                if (expired) return ready(false, true);
                pending = requestAnimationFrame(poll);
                return;
            }
            gl.deleteSync(fence);
            fence = null;
            clearTimeout(timer);
            device.abort = onAbort;
            ready(status !== gl.WAIT_FAILED && gl.getError() === gl.NO_ERROR);
        }
        function poll() { checkUpload(false); }

        // 浏览器交付图集和显卡确认上传分别计时。排版、首次绘制和上传本身不占用回执期限。
        timer = setTimeout(() => ready(false, true), MESH_STAGE_TIMEOUT_MS);
        canvas.onpaint = () => {
            if (stopped) return;
            clearTimeout(timer);
            canvas.onpaint = null;
            let success;
            try {
                success = upload(gl, source);
            } catch (error) {
                if (error instanceof DOMException) return ready(false);
                onAbort();
                throw error;
            }
            source.remove();
            if (!success) return ready(false);
            // 手机自动翻动时让回执同时覆盖上传和首幅绘制。桌面在确认纹理后再投影。
            submitted?.();
            if (stopped) return;
            fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
            if (!fence) return ready(false);
            gl.flush();
            pending = requestAnimationFrame(poll);
            timer = setTimeout(() => {
                cancelAnimationFrame(pending);
                checkUpload(true);
            }, MESH_STAGE_TIMEOUT_MS);
        };
        try {
            canvas.requestPaint();
        } catch (error) {
            if (!(error instanceof DOMException)) throw error;
            ready(false);
        }
    }

    return {
        prepare, draw, clear,
        project(frames, phase) {
            const resume = track && frames[0].length > 1;
            track = meshTrack(frames, layout, anchors, track);
            // 合成时钟可能比上一幅已绘制的网格领先一点。松手和折返都从可见顶点接回。
            if (resume) track[0].set(vertices);
            draw(phase);
        }
    };
}
