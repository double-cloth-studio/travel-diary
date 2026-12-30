import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOK, bookSection, createCoverBody, deskShadow, fittedBook, solveCover } from '../js/book-model.mjs';
import { bindingFrame, coverCorner, createFastener, installBookDimensions, placeFastener, setBookSection } from '../js/book-cover.mjs';
import { ribbonSections } from '../js/book-ribbon.mjs';
import { createRibbon, ribbonAnchor, ribbonState } from '../js/ribbon-model.mjs';
import { chapterSeat } from '../js/bookmark-model.mjs';
import { createPaper, equilibriumBend, solvePaper } from '../js/paper-model.mjs';
import { createMobilePageCurlFrames, createPageCurlFrames, createStackFrames, endbandTransform, getCurlDimensions,
    mobileStripCuts, turnDepth } from '../js/page-curl.mjs';
import { meshLayout, meshTrack } from '../js/book-mesh.mjs';
import { boardHinges, caseProfile, createBookView, flatPageOffset, layerPoint, moveView, pageTransform, rotateView, spreadProfile,
    viewFrame, viewShadow, viewTransform } from '../js/book-view.mjs';

const near = (a, b, tolerance = 1e-10) => assert.ok(Math.abs(a - b) < tolerance, `${a} ≠ ${b}`);

test('展开后的扣座落在书口，织带随同一书肩投影，铜角和铆钉按封面内宽定位', () => {
    const vars = {};
    installBookDimensions({ style: { setProperty(key, value) { vars[key] = value; } } });
    const fraction = key => parseFloat(vars[key]) / 100;
    for (const [width, height] of [[321, 820], [610, 800], [470, 393]]) {
        for (const sheets of [5, 251, 1500]) {
            const material = fittedBook({ ...BOOK, sheets });
            const frame = bindingFrame(createCoverBody(1, material), width, height, true);
            near(frame.camera.x + frame.span * frame.stretch, width);
            near(frame.camera.x * 2, BOOK.joint * frame.scale * frame.stretch);
            near(frame.latch.x * frame.scale * frame.stretch + frame.camera.x,
                width + BOOK.claspSeat * frame.scale * frame.stretch);
        }
        const corner = coverCorner(width);
        near(corner.size, (width - 2) * vars['--corner-width']);
        near(corner.radius, corner.size * vars['--corner-bend-ratio']);
        near(corner.diameter, corner.size * fraction('--corner-stud'));
        near(corner.center - corner.diameter / 2, corner.size * fraction('--corner-inset'));
    }
});

test('空档到万张纸保持原厚和纸量，装订投影连续增加，封板和章节签能落稳', () => {
    let previous = 0;
    for (const sheets of [5, 21, 159, 160, 161, 240, 1000, 10000]) {
        const material = { ...BOOK, sheets, chapters: { preface: 1, ledger: 2, archive: 3 } };
        const section = bookSection(1, sheets - 1, .5, material);
        near(section.total, sheets * .0001);
        near(section.left + section.right + section.moving, section.total);
        const fitted = fittedBook(material);
        const body = createCoverBody(sheets - 1, fitted);
        assert.ok(body.section.closed > previous);
        previous = body.section.closed;
        assert.ok(body.section.total < .0208);
        if (sheets <= 160) near(body.section.total, section.total);
        near(body.section.right, fitted.paper);
        near(chapterSeat('archive', 1, 1, fitted).z, (sheets - 3) * fitted.paper);
        for (const closing of [true, false]) {
            const last = solveCover(body, closing, closing ? 920 : 1040).poses.at(-1);
            near(last.angle, closing ? 0 : Math.PI);
            assert.ok(last.quiet >= 3);
        }
    }
});

test('跨页增加实际质量、抗弯刚度和阻力，同样的页距不因书本总厚改变手感', () => {
    const material = { ...BOOK, sheets: 10002 };
    const sheet = createPaper({ material });
    let previous = sheet;
    for (const layers of [2, 4, 5, 30, 160, 600, 1000, 10000]) {
        const body = createPaper({ material, from: 1, to: layers + 1 });
        const reverse = createPaper({ material, from: layers + 1, to: 1, backwards: true });
        near(body.moving, layers * BOOK.paper);
        near(body.left + body.moving + body.right, material.sheets * BOOK.paper);
        near(body.mass, layers * sheet.mass);
        near(reverse.spring, body.spring);
        near(createPaper({ material: { ...BOOK, sheets: layers + 2 }, to: layers }).spring, body.spring);
        assert.ok(body.resistance > previous.resistance);
        assert.ok(body.spring / layers > previous.spring / previous.layers);
        assert.ok(equilibriumBend(body, Math.PI / 2) < equilibriumBend(previous, Math.PI / 2));
        for (const mobile of [false, true]) {
            const track = solvePaper(body, { mobile });
            near(track.poses.at(-1).angle, Math.PI);
            assert.ok(track.duration > solvePaper(sheet, { mobile }).duration);
        }
        previous = body;
    }
    const bundle = createPaper({ material, from: 1, to: 10001, grip: .78 });
    near(solvePaper(bundle).poses.at(-1).angle, Math.PI);
});

test('两页在书沟相接，分层切线随拱肩起伏，首尾薄页下的空隙不计入叠厚', () => {
    for (const compact of [false, true]) for (const [left, right] of [[.35, 52], [36, 36], [52, .35]]) {
        const curve = spreadProfile(1144, left, right, compact);
        const mid = (curve.length - 1) / 2;
        assert.equal(mid, compact ? 6 : 12);
        near(curve[0].x, 0);
        near(curve[mid].u, 572 + (left - right) / 2);
        near(curve[mid].x, 572 + (left - right) / 2);
        near(curve.at(-1).x, 1144);
        near(curve[0].z, left);
        near(curve.at(-1).z, right);
        near(curve[mid].z, 0);
        for (const [i, point] of curve.entries()) {
            if (i) assert.ok(point.x > curve[i - 1].x);
            if (i === mid) {
                near(point.underside, 0);
                continue;
            }
            assert.ok(point.underside >= 0 && point.underside < point.z);
            if (point.z < 1) continue;
            if ((i < mid ? left : right) < 1) assert.ok(point.z - point.underside < 1);
        }
        for (const layer of [0, .25, .5, .85, 1]) {
            const heights = curve.map((point, i) => layerPoint(point, i < mid ? -left : right, layer).z);
            for (const side of [heights.slice(0, mid + 1), heights.slice(mid)]) {
                assert.ok(Math.max(...side) > Math.max(side[0], side.at(-1)));
            }
        }
    }
});

test('纸折沿整段堵头布逐页移动，平放与拿起的坐标相同，只有压紧微调受装订余隙限制', () => {
    const props = {};
    const resize = installBookDimensions({ style: { setProperty(key, value) { props[key] = value; } } });
    for (const sheets of [5, 160, 251, 334, 1500]) {
        const material = fittedBook({ ...BOOK, sheets });
        resize(material);
        const scale = 820 / BOOK.height;
        const foot = (material.width - material.overhang) / 100;
        const closed = bookSection(0, 0, 0, material);
        near(closed.paperRoot + material.spineRadius, closed.board);
        near(parseFloat(props['--paper-root']) * foot, closed.paperRoot, 1e-9);
        near(parseFloat(props['--band-foot']) * foot, material.bandLip, 1e-9);
        near(props['--band-gauge'] * 820, BOOK.bandLip * scale);
        const spread = { style: { setProperty(key, value) { props[key] = value; } } };
        const book = { querySelector: selector => selector === '.page-spread' ? spread : null };
        for (const page of [1, Math.floor(sheets / 2), sheets / 2, sheets - 1]) {
            const section = bookSection(page, page, 0, material);
            setBookSection(book, page, material);
            const curve = spreadProfile(1182, section.left * scale, section.right * scale, false, 1773,
                boardHinges(1182, section.openSpine * scale));
            const fold = curve[(curve.length - 1) / 2];
            const start = layerPoint(fold, -section.left * scale, 1);
            const end = layerPoint(fold, section.right * scale, 1);
            near(591 + props['--fold-ratio'] * 820, fold.u);
            near(fold.u, fold.x);
            near(fold.x - start.x, page * material.paper * scale);
            near(end.x - fold.x, (sheets - page) * material.paper * scale);
            near(end.x - start.x, props['--sewing-span'] * 820);
            near(start.x + end.x, 1182);
            const transform = endbandTransform(section, material);
            const shift = parseFloat(transform.split('(')[1]) / 100;
            assert.ok(Math.abs(shift * material.joint) <= material.clearance / 2);
        }
    }
});

test('地脚留边只改变露出的带根，贴合封板后与五片带尾原位交接', () => {
    const body = createRibbon();
    for (const position of [0, 1, 80, 159]) {
        const anchor = ribbonAnchor(body, Number(position > 0), position);
        const state = ribbonState();
        const [closed, ...tail] = ribbonSections(anchor, state);
        assert.deepEqual(closed.start, anchor.exit);
        for (const height of [393, 700, 820]) {
            const scale = height / BOOK.height;
            for (const inset of position ? [15, 27] : [BOOK.overhang * scale]) {
                const [root, ...parts] = ribbonSections(anchor, state, inset / scale);
                near(root.start.y * scale, height - inset);
                near(root.end.y * scale, height);
                near(root.start.x, root.end.x);
                near(root.start.z, root.end.z);
                assert.equal(root.end, parts[0].start);
                assert.deepEqual(parts, tail);
            }
        }
    }
});

test('不同像素比和纸厚下，拿起的每道分界都落在图集整列，书口和纸折仍与截面对齐', () => {
    for (const compact of [false, true]) for (const width of [546, 604.5, 1182]) {
        for (const ratio of [1, 1.25, 1.5]) for (const left of [.3, 36, 71.7]) {
            const pixels = 2 * Math.ceil(width / 2 * ratio);
            const curve = spreadProfile(width, left, 72 - left, compact, pixels);
            const fold = curve[(curve.length - 1) / 2];
            near(fold.u, width / 2 + left - 36);
            near(fold.column, Math.round(fold.u * pixels / width));
            near(fold.x, width / 2 + left - 36);
            near(curve[0].x, 0);
            near(curve.at(-1).x, width);
            // 无封板转角时，真实纸幅与图文应一一对应，靠缝两边都不应压缩或放大。
            for (const step of [-1, 1]) {
                const other = curve[(curve.length - 1) / 2 + step];
                const stretch = (other.x - fold.x) / (other.u - fold.u);
                near(stretch, 1);
            }
            curve.forEach(({ u, x, column }, i) => {
                near(column, Math.round(column));
                const span = u < fold.u ? fold.u : width - fold.u;
                const count = u < fold.u ? fold.column : pixels - fold.column;
                near((u - fold.u) * count / span, column - fold.column);
                near(u, x);
                if (i) assert.ok(curve[i - 1].u < u && curve[i - 1].x < x && curve[i - 1].column < column);
            });
            const reverse = spreadProfile(width, 72 - left, left, compact, pixels);
            curve.forEach(({ u }, i) => near(u + reverse.at(-1 - i).u, width));
        }
    }
});

test('拿放过程中纸折不动，各纸带与切边连续，书肩图文不再集中拉伸', () => {
    for (const compact of [false, true]) for (const width of [546, 620, 1144]) for (const left of [.3, 30, 36, 71.7]) {
        const hinges = boardHinges(width, 118);
        const curve = spreadProfile(width, left, 72 - left, compact, Math.ceil(width * 1.25), hinges);
        const seam = (curve.length - 1) / 2;
        near(curve[seam].x, curve[seam].u);
        near(curve[seam].z, 0);
        for (let i = 1; i < curve.length; i++) {
            const a = curve[i - 1], b = curve[i];
            const flat = flatPageOffset(a, b);
            const stretch = (b.x - a.x) / (b.u - a.u);
            assert.ok(stretch > .93 && stretch < 1.01);
            const edge = i <= seam ? -left : 72 - left;
            const { pivot, angle } = hinges[i <= seam ? 0 : 1];
            const base = layerPoint(i <= seam ? a : b, edge, 1);
            assert.ok(base.z >= (pivot - base.x) * Math.tan(angle) - 1e-10, '收拢时纸背不能穿入封板');
            for (const fraction of [0, .25, .5, .75, 1]) {
                assert.ok(layerPoint(a, edge, fraction).x < layerPoint(b, edge, fraction).x);
            }
            for (const t of [0, .1, .25, .5, .8, 1]) {
                const scale = (1 - t) * parseFloat(flat.scale) + t;
                const offset = (1 - t) * parseFloat(flat.translate);
                for (const point of [a, b]) near(point.x * scale + offset, point.u + t * (point.x - point.u));
            }
        }
    }
});

test('前后封板绕两道独立折槽对称收拢，书口末端和纸背贴合对应的封板', () => {
    for (const width of [545, 845, 1182]) for (const spine of [42, 116, 124]) {
        const hinges = boardHinges(width, spine);
        near(hinges[1].pivot - hinges[0].pivot, spine);
        near(hinges[0].pivot + hinges[1].pivot, width);
        near(hinges[0].angle, -hinges[1].angle);
        near(hinges[0].angle * 180 / Math.PI, 6.5);
        for (const left of [.25, 36, 71.75]) {
            const right = 72 - left;
            const curve = spreadProfile(width, left, right, false, width, hinges);
            for (const [i, { pivot, angle }] of hinges.entries()) {
                const surface = i ? curve.at(-1) : curve[0];
                const edge = i ? right : -left;
                const base = layerPoint(surface, edge, 1);
                near(base.x, pivot + (surface.u - pivot) * Math.cos(angle));
                near(base.z, (pivot - surface.u) * Math.sin(angle));
                near(surface.x - base.x, Math.abs(edge) * Math.sin(angle));
                near(surface.z - base.z, Math.abs(edge) * Math.cos(angle));
                assert.ok(base.z > 0);
            }
        }
    }
});

test('纸背反向铺到天头，首张、中段和末张的每片纸面都与各自切边相接', () => {
    for (const compact of [false, true]) for (const left of [.35, 28, 55.65]) {
        const right = 56 - left;
        const curve = spreadProfile(1144, left, right, compact);
        const peak = Math.max(...curve.map(p => p.z));
        const mid = (curve.length - 1) / 2;
        for (const [half, edge] of [[curve.slice(0, mid + 1), -left], [curve.slice(mid), right]]) {
            for (const back of [false, true]) {
                const points = back ? half.map(p => layerPoint(p, edge, 1)) : half;
                for (let i = 1; i < points.length; i++) {
                    const a = points[i - 1], b = points[i];
                    const m = pageTransform(a, b, peak, back).slice(9, -1).split(',').map(Number);
                    const span = back ? b.x - a.x : b.u - a.u;
                    assert.ok(span > 0);
                    near(m[12], a.x);
                    near(peak + m[14], a.z);
                    near(m[12] + m[0] * span, b.x);
                    near(peak + m[14] + m[2] * span, b.z);
                    near(m[5], back ? -1 : 1);
                    near(m[10], m[5]);
                }
            }
        }
    }
});

test('所有页根按纸厚等距落在脊布上，翻页只改变纸层分向，折槽和两块封板保持原位', () => {
    const width = 1144, scale = 750 / BOOK.height;
    for (const sheets of [5, 100, 3000]) {
        const material = fittedBook({ ...BOOK, sheets });
        const paper = material.paper * scale;
        const { board, closed, openSpine } = bookSection(0, 0, 0, material);
        assert.ok(openSpine > closed);
        for (const position of [1, Math.floor(sheets / 2), sheets - 1]) {
            const left = position * paper, right = (sheets - position) * paper;
            const points = spreadProfile(width, left, right);
            const fold = points[(points.length - 1) / 2];
            for (const point of points) {
                if (Math.abs(point.u - width / 2) >= Math.max(72, 1.15 * (left + right))) near(point.x, point.u);
            }
            for (let n = 0; n <= sheets; n++) {
                const root = n <= position
                    ? layerPoint(fold, -left, (position - n) / position)
                    : layerPoint(fold, right, (n - position) / (sheets - position));
                near(root.x, width / 2 + (n - sheets / 2) * paper);
                near(root.z, 0);
            }
        }
        for (const shut of [false, true]) {
            const span = shut ? closed : openSpine;
            const points = caseProfile(span, board, shut);
            near(points[0].x, 0);
            near(points[0].z, shut ? 0 : -board);
            if (shut) {
                near(points[3].x, BOOK.spineRadius);
                near(points[3].z, -BOOK.spineRadius);
                near(points.at(-4).x - points[3].x, closed - 2 * BOOK.spineRadius);
            }
            if (!shut) assert.ok(points[1].z > points[0].z && points[1].z > points[2].z);
            assert.ok(points[3].z < points[0].z);
            for (const [i, point] of points.entries()) {
                if (i) assert.ok(point.x > points[i - 1].x);
                near(point.x + points.at(-1 - i).x, span);
                near(point.z, points.at(-1 - i).z);
            }
        }
    }
});

test('厚纸叠的网格和分条共用两面与三条切边，顶点数及纹理尺寸与张数无关', () => {
    const width = 385, height = 680, count = 12;
    assert.equal(turnDepth(createPaper(), width), 0);
    assert.equal(turnDepth(createPaper({ to: 2 }), width), 0);
    assert.ok(turnDepth(createPaper({ to: 2 }), 820) >= 1);
    for (const mobile of [false, true]) for (const backwards of [false, true]) {
        for (const layers of [5, 145, 5000]) {
            const paper = createPaper({ material: { ...BOOK, sheets: layers + 2 }, to: layers, backwards });
            const depth = turnDepth(paper, width);
            near(depth, width * layers * paper.fitted.paper / paper.span);
            const dimensions = getCurlDimensions(width, height, depth);
            const cuts = mobile ? mobileStripCuts(width, count, 1.5) : null;
            const layout = meshLayout({ width, height, depth, count, dimensions, cuts, backwards }, 0);
            assert.equal(layout.width, width * 2);
            assert.equal(layout.height, height);
            assert.equal(layout.length, 4 * (count + 1) * 2 * 6);
            const track = solvePaper(paper, { mobile });
            const frames = mesh => mobile
                ? createMobilePageCurlFrames(width, count, 1.5, track, cuts, mesh, depth)
                : createPageCurlFrames(width, height, backwards, count, track, mesh, depth);
            const css = frames(false);
            const mesh = meshTrack(frames(true), layout, []);
            const face = layout.vertices * 6;
            for (const k of [0, 12, 24, 36, 48]) {
                const points = mesh[k];
                assert.ok(points.every(Number.isFinite));
                for (let i = 0; i < count; i++) {
                    const values = css[i][k].transform.slice(9, -1).split(',').map(Number);
                    const offset = !mobile && !backwards ? width : 0;
                    near(points[12 * i], offset + values[12], .0001);
                    near(points[12 * i + 2], values[14], .0001);
                    near(points[face + 12 * i], offset + values[12] - depth * values[8], .0001);
                    near(points[face + 12 * i + 2], values[14] - depth * values[10], .0001);
                    const step = mobile ? cuts[i + 1] - cuts[i] : width / count;
                    near(Math.hypot(values[0], values[2]) * step, step);
                }
                // 遍历天头、书口和地脚，检查切边与纸面顶点完全重合。
                const outline = Array.from({ length: count + 1 }, (_, i) => i * 2);
                outline.push(...outline.map(i => i + 1).reverse());
                outline.forEach((vertex, i) => {
                    for (const side of [0, 1]) {
                        const a = side * face + 6 * vertex, b = face * 2 + 12 * i + 6 * side;
                        assert.deepEqual(points.subarray(a, a + 3), points.subarray(b, b + 3));
                        assert.equal(points[b + 5], -2);
                    }
                });
            }
        }
    }
});

test('厚叠两面的天头和地脚沿椭圆收口，正反翻到书口时没有突出的直边', () => {
    const width = 591, height = 776, depth = 21;
    const arc = 6.83582;
    const dimensions = getCurlDimensions(width, height, depth, 1, `68% ${arc}px`);
    near(dimensions.edgeInset(width * .3), 0);
    near(dimensions.edgeInset(width * .66), arc * (1 - Math.sqrt(.75)));
    near(dimensions.edgeInset(width), arc);
    near(getCurlDimensions(width, height, 0, 1, '68% 7px').edgeInset(width), 0);
    for (const backwards of [false, true]) for (const count of [12, 18, 24]) {
        const layout = meshLayout({ width, height, count, dimensions, depth, backwards }, 0);
        const frames = createPageCurlFrames(width, height, backwards, count, undefined, true, depth, dimensions);
        const face = layout.vertices * 6;
        for (const points of meshTrack(frames, layout, [])) {
            for (const side of [0, 1]) {
                const outer = side * face + count * 12;
                near(points[outer + 1], arc, .0001);
                near(points[outer + 7], height - arc, .0001);
                // 相同裁口同时用于屏幕顶点、图文取样以及书口两端。
                for (const k of [0, 1]) {
                    const vertex = outer + 6 * k;
                    assert.equal(points[vertex + 1], points[vertex + 4]);
                    assert.equal(points[vertex + 1], points[2 * face + (count + k) * 12 + side * 6 + 1]);
                }
            }
        }
    }
});

test('手机倒放与手持回翻都用当前纸叠比例，左右书口一起复位', () => {
    const paper = createPaper({ material: { ...BOOK, sheets: 52 }, from: 48, to: 2, backwards: true });
    const track = solvePaper(paper, { mobile: true });
    const fill = key => Number(key.transform.slice(7, -1));
    for (const reversed of [false, true]) {
        const geometry = { cuts: mobileStripCuts(390, 12, 2), backwards: reversed };
        const left = createStackFrames(track, paper, 'left', geometry);
        const right = createStackFrames(track, paper, 'right', geometry);
        near(fill(left[0]), (reversed ? 2 : 48) / 52);
        near(fill(left.at(-1)), (reversed ? 48 : 2) / 52);
        left.forEach((key, i) => near(fill(key) + fill(right[i]), 1));
        const upright = { poses: [{ angle: Math.PI / 2 }] };
        const depth = turnDepth(paper, 390);
        const visible = side => fill(createStackFrames(upright, paper, side, { ...geometry, depth })[0]);
        near(visible('left'), 2 / 52);
        near(visible('right'), 4 / 52);
        near(visible('left') + visible('right') + paper.layers / 52, 1);
    }
});

test('视角输入只限制俯仰，水平连续绕转和斜拖不产生侧倾，抵达极限后能立即回拉', () => {
    let yaw = 0, pitch = 0;
    for (let i = 0; i < 1080; i++) {
        ({ yaw, pitch } = moveView(yaw, pitch, 10, 10));
        assert.ok(yaw >= -180 && yaw < 180);
        assert.equal(pitch, Math.min(88, (i + 1) * 10));
    }
    assert.equal(yaw, 0);
    assert.deepEqual(moveView(yaw, pitch, -370, -1), { yaw: -10, pitch: 87 });
    assert.deepEqual(moveView(yaw, pitch, 725, -540), { yaw: 5, pitch: -88 });
    assert.deepEqual(moveView(179, -88, 4, 1), { yaw: -177, pitch: -87 });
    assert.deepEqual(moveView(-179, 0, -4, -3), { yaw: 177, pitch: -3 });
});

test('四元数跨轴合成、反向和连续整周不改变角度或尺度', () => {
    const start = [0, 0, 0, 1];
    for (const [dx, dy] of [[10, 0], [0, 10], [-6, -8]]) {
        let rotation = start;
        for (let i = 1; i <= 1080; i++) {
            rotation = rotateView(rotation, dx, dy);
            near(Math.hypot(...rotation), 1);
            near(rotation[3], Math.cos(i * Math.PI / 36));
        }
    }
    const inverted = rotateView(start, 0, 180);
    const across = rotateView(inverted, 90, 0);
    near(across[0], Math.SQRT1_2);
    near(across[2], -Math.SQRT1_2);
    const back = rotateView(rotateView(across, -90, 0), 0, -180);
    near(back[3], 1);
});

test('正常桌面沿用阅读倍率，原书超出窗口时按包围球取景，整周旋转和大俯角下保持倍率', () => {
    for (const width of [519, 1182]) {
        const { scale } = viewFrame({ width, height: 750, depth: 100, roomX: 669, roomY: 425 });
        assert.equal(scale, 1);
    }
    const narrow = viewFrame({ width: 583, height: 794, depth: 120, roomX: 380.5, roomY: 450, side: 108 });
    near(narrow.scale * 583 / 2 + 108, 380.5);
    const short = viewFrame({ width: 666, height: 344, depth: 50, roomX: 422, roomY: 195, side: 102 });
    near(short.scale * 344 / 2 + 40, 195);
    for (const width of [480, 1410]) {
        const height = 752, depth = 210, roomX = 385, roomY = 246;
        const camera = viewFrame({ width, height, depth, roomX, roomY });
        for (let yaw = -180; yaw <= 180; yaw += 15) for (const pitch of [-180, -108, -90, -88, -82, -25, 0, 54, 82, 88, 90, 136, 180]) {
            const rotation = rotateView(rotateView([0, 0, 0, 1], yaw, 0), 0, pitch);
            const style = viewTransform(camera, rotation);
            const [, distance, scale] = style.match(/^perspective\(([\d.]+)px\) scale3d\(([\d.]+),/).map(Number);
            near(scale, camera.scale);
            near(distance, camera.distance);
            assert.ok(viewTransform(camera, rotation, 2).includes(`scale3d(${2 * scale},${2 * scale},${2 * scale})`));
            const a = Math.PI * yaw / 180, b = Math.PI * pitch / 180;
            for (const x of [-width / 2, width / 2]) for (const y of [-height / 2, height / 2]) {
                for (const z of [-depth / 2, depth / 2]) {
                    const u = z * Math.cos(a) - x * Math.sin(a);
                    const zoom = scale / (1 - scale * (y * Math.sin(b) + u * Math.cos(b)) / distance);
                    assert.ok(Math.abs((x * Math.cos(a) + z * Math.sin(a)) * zoom) <= roomX + 1e-8);
                    assert.ok(Math.abs((y * Math.cos(b) - u * Math.sin(b)) * zoom) <= roomY + 1e-8);
                }
            }
        }
    }
});

test('合书和双页的八个角沿同一束光投到桌面，侧立、翻背和缩放不把影子压成一条线', () => {
    const camera = { scale: .92, distance: 5100 };
    const rad = degrees => degrees * Math.PI / 180;
    for (const width of [500, 1144]) for (const zoom of [.5, 1, 3]) {
        const box = { width, height: 700, thickness: width === 500 ? 82 : 108 };
        for (const [yaw, pitch] of [[0, 0], [16, 13], [-12, 10], [90, 0], [-90, 88], [138, -88], [180, 0]]) {
            const rotation = rotateView(rotateView([0, 0, 0, 1], yaw, 0), 0, pitch);
            const transform = viewShadow(box, camera, rotation, zoom);
            const [dx, dy, scale] = transform.match(/^translate\(([^,]+),([^)]+)\) scale\(([^)]+)\)/).slice(1).map(parseFloat);
            const matrix = transform.split('matrix3d(')[1].split(',').map(parseFloat);
            const distance = camera.distance * zoom;
            const c = Math.cos(rad(yaw)), s = Math.sin(rad(yaw));
            const a = Math.cos(rad(pitch)), b = Math.sin(rad(pitch));
            // 独立按偏航、俯仰逐次旋转，再用最低角确定桌面高度。
            const corners = [];
            for (const x of [-width / 2, width / 2]) for (const y of [-350, 350]) for (const z of [-box.thickness / 2, box.thickness / 2]) {
                const h = z * c - x * s;
                corners.push([x * c + z * s, y * a - h * b, y * b + h * a].map(v => v * camera.scale * zoom));
            }
            const height = box.height * .1 * camera.scale * zoom - Math.min(...corners.map(p => p[2]));
            const footprint = [];
            for (const [x, y, z] of corners) {
                const point = deskShadow(x, y, height + z);
                const w = 1 - z / distance + matrix[11] * z;
                near(w, 1);
                const u = dx + scale * (x + matrix[8] * z) / w;
                const v = dy + scale * (y + matrix[9] * z) / w;
                near(u, point.x / (1 + height / distance));
                near(v, point.y / (1 + height / distance));
                footprint.push(u);
            }
            assert.ok(Math.max(...footprint) - Math.min(...footprint) > box.thickness * zoom * .5);
        }
    }
});

test('桌面拿起后自动倾转，连续移动合并绘制，放回和中断释放指针与临时截面', t => {
    const saved = { window: globalThis.window, document: globalThis.document,
        getComputedStyle: globalThis.getComputedStyle, CanvasRenderingContext2D: globalThis.CanvasRenderingContext2D,
        requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    t.after(() => {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    });
    const nodes = new Set(), frames = new Map(), animations = new Set();
    function element() {
        const classes = new Set();
        const node = Object.assign(new EventTarget(), {
            style: { transform: '', setProperty(key, value) { this[key] = value; },
                getPropertyValue(key) { return this[key] ?? ''; }, removeProperty(key) { delete this[key]; } },
            classList: { add: name => classes.add(name), contains: name => classes.has(name),
                remove: (...names) => names.forEach(name => classes.delete(name)),
                toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
            append(...children) { for (const child of children) { nodes.add(child); child.parentElement = this; } },
            remove() {
                nodes.delete(this);
                for (const child of nodes) if (child.parentElement === this) child.remove();
            },
            setAttribute(name, value) { this[name] = value; }, removeAttribute(name) { delete this[name]; },
            querySelectorAll: () => [], querySelector: () => element(),
            animate(keys, options) {
                const effect = { ...options, node: this, keys, currentTime: 0,
                    pause() { this.paused = true; }, play() { this.paused = false; },
                    reverse() { this.reversed = true; }, cancel() { animations.delete(this); } };
                animations.add(effect);
                return effect;
            },
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 700 }),
            cloneNode() { return Object.assign(element(), { className: this.className }); },
            before(child) { this.parentElement.append(child); },
            setPointerCapture(id) { this.pointer = id; }, hasPointerCapture(id) { return this.pointer === id; },
            releasePointerCapture() { this.pointer = null; }
        });
        return node;
    }
    globalThis.window = Object.assign(element(), { innerWidth: 1360, innerHeight: 850 });
    globalThis.document = Object.assign(element(), { body: element(), createElement: element });
    let nextFrame = 0;
    globalThis.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame; };
    globalThis.cancelAnimationFrame = id => frames.delete(id);
    let paints = 0;
    const stage = element(), spine = element(), shell = element(), label = {};
    const button = Object.assign(element(), { querySelector: () => label, focus() {} });
    const animation = node => [...animations].find(effect => effect.node === node);
    // 平放与拿起的长带、短带和折缝共用姿态，只有桌面投影和立体侧壁各自装配。
    for (const open of [false, true]) {
        const pose = bindingFrame(createCoverBody(Number(open)), 500, 700, open);
        const flat = createFastener(element());
        const held = createFastener(element(), true);
        placeFastener(flat, pose);
        placeFastener(held, pose);
        for (const key of ['stem', 'clasp', 'crease']) {
            assert.ok(flat[key].style.transform);
            assert.equal(flat[key].style.transform, held[key].style.transform);
        }
        assert.ok(flat.claspShadow && !held.claspShadow);
        flat.mount.remove();
        held.mount.remove();
    }
    const links = ['preface', 'ledger', 'archive'].map(routeLink => ({ dataset: { routeLink } }));
    const tabs = links.map(element);
    tabs.forEach((tab, i) => { tab.getBoundingClientRect = () => ({ left: 500, top: 108 + 60 * i, width: 42, height: 48 }); });
    shell.querySelectorAll = () => links;
    const host = Object.assign(element(), { querySelectorAll: () => tabs });
    const spread = { parentElement: Object.assign(element(), { querySelector: () => host }) };
    let reduced = false;
    const view = createBookView({ shell, stage, spine, spread, closedBookCover: element() }, button, () => reduced);
    const material = { ...BOOK, chapters: { preface: 1, ledger: 2, archive: 3 } };
    const book = { material, fitted: material, pages: 318 };
    const send = (target, type, values) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), values));
    const byName = name => [...nodes].find(node => node.className === name);
    view.toggle(book, 0);
    const ratio = 700 / BOOK.height;
    const section = bookSection(0);
    near(parseFloat(shell.style['--view-center']), -section.closed * ratio / 2);
    const joint = byName('binding-joint');
    const lining = byName('binding-slice binding-lining');
    const paper = byName('binding-slice binding-paper');
    const guard = byName('binding-slice binding-guard');
    const depth = node => parseFloat(node.style['--depth']);
    const top = node => parseFloat(node.style.transform.slice('translateZ('.length));
    near(parseFloat(joint.style.width), section.closed * ratio);
    near(parseFloat(lining.style.width) + depth(joint), section.board * ratio);
    near(top(lining), top(paper));
    near(depth(lining), depth(paper) + depth(guard));
    near(depth(paper), BOOK.sheets * BOOK.paper * ratio);
    near(top(guard), top(paper) - depth(paper));
    near(top(guard) - depth(guard), (-section.closed + section.board) * ratio);
    assert.equal(paper.style.inset.split(' ').at(-1), lining.style.width);
    assert.equal(guard.style.inset, paper.style.inset);
    const seats = [...nodes].filter(node => node.className === 'binding-tab');
    assert.equal(seats.length, tabs.length);
    seats.forEach((tab, i) => near(parseFloat(tab.style.transform.split(',')[2]), -(section.board + (i + 1) * BOOK.paper) * ratio));
    const flap = byName('closed-book-clasp binding-flap');
    const cap = byName('binding-snap binding-cap');
    const walls = parent => [...nodes].filter(node => node.parentElement === parent && node.className === 'binding-rim');
    const parts = name => [...nodes].filter(node => node.className === name);
    const compass = byName('binding-stamp');
    const relief = .00075 * ratio;
    near(parseFloat(compass.style['--relief']), relief);
    const outline = compass.style['--rose'].slice(8, -1).split(',');
    assert.equal(outline.length, 16);
    assert.equal(walls(compass).length, outline.length);
    for (const wall of walls(compass)) near(parseFloat(wall.style.height), relief);
    for (const face of ['binding-dial', 'binding-rose']) assert.equal(byName(face).parentElement, compass);
    const hub = parts('binding-snap binding-pivot').find(node => node.parentElement === compass);
    near(top(hub), .00035 * ratio);
    near(parseFloat(hub.style.left) + parseFloat(hub.style.width) / 2, parseFloat(compass.style.width) / 2);
    const volume = byName('binding-volume');
    assert.equal(byName('book-transition-mount binding-fastener').parentElement, volume.parentElement);
    assert.ok(seats.every(tab => tab.parentElement === volume.parentElement));
    // 内衬、直边和铜角共用切点。上下两组弦段都要止于书口，且与板芯等厚。
    const radius = parseFloat(volume.style['--board-radius']);
    near(radius, (500 - 2) * .088 * .34);
    near(parseFloat(volume.style['--corner-lip']) + radius, (500 - 2) * .088);
    for (const name of ['binding-slice binding-board', 'binding-slice binding-board binding-front']) {
        const bends = walls(byName(name));
        assert.equal(bends.length, 10);
        bends.forEach((wall, i) => {
            const [x, y] = wall.style.transform.split('translate(')[1].split(')')[0].split(',').map(parseFloat);
            const center = i < 5 ? radius : 700 - radius;
            near(Math.hypot(x - (500 - radius), y - center), radius, 1e-6);
            if (i === 4) near(x, 500);
            if (i === 9) near(y, 700);
            near(parseFloat(wall.style.height), section.board * ratio);
        });
    }
    near(parseFloat(volume.style['--band-lip']), .0018 * ratio);
    assert.ok(BOOK.bandLip < BOOK.endband / 3);
    assert.equal(parts('binding-wrap').length, 2);
    assert.equal(parts('binding-fold').length, 12);
    assert.ok(parts('binding-fold').every(node => node.style.transform.includes('rotateY(')));
    assert.ok(parts('binding-fold').every(node => node.style['--fold-tone'].startsWith('linear-gradient(90deg,')));
    assert.equal(parts('binding-round').length, 6);
    const letters = parts('binding-title');
    assert.equal(letters.length, 4);
    assert.equal(letters.filter(line => line['aria-hidden'] === 'true').length, 3);
    near(parseFloat(letters[0].style['--emboss']), -section.board * ratio * .1);
    assert.equal(parts('binding-ribbon').length, 6);
    assert.equal(parts('ribbon-weave').length, 12);
    for (const strip of parts('binding-ribbon')) {
        assert.match(strip.style.transform, /^matrix3d\(/);
        for (const wall of walls(strip)) near(parseFloat(wall.style.height), .00028 * ratio, 1e-6);
    }
    for (const strip of parts('binding-ribbon').slice(0, -1)) assert.equal(walls(strip).length, 2);
    assert.equal(walls(parts('binding-ribbon').at(-1)).length, 4);
    assert.deepEqual(parts('book-cast-ribbon').map(strip => strip.style.transform),
        parts('binding-ribbon').slice(1).map(strip => strip.style.transform));
    assert.equal(parts('binding-cloth').length, 3);
    for (const body of parts('binding-cloth')) {
        assert.equal(walls(body).length, 5);
        for (const wall of walls(body)) near(parseFloat(wall.style.height), BOOK.tabGauge * ratio, 1e-6);
        const stud = parts('binding-snap binding-rivet').find(node => node.parentElement === body);
        assert.equal(walls(stud).length, 8);
        near(parseFloat(stud.style['--pin-back']), -(BOOK.tabGauge + 1.48 * BOOK.tabStud) * ratio);
        // 只按封皮外露出的 42px 定位燕尾与铆钉，藏在纸缝里的布料不计入。
        const exposed = tabs[0].getBoundingClientRect().width;
        near(parseFloat(stud.style.width), exposed * .2);
        near(parseFloat(body.style.left) + parseFloat(stud.style.left) + parseFloat(stud.style.width) / 2, exposed * .525);
        for (const face of ['fabric-face', 'fabric-face fabric-back']) {
            const copy = parts(face).find(node => node.parentElement === body);
            near(parseFloat(copy.style['--cloth-end']), exposed);
        }
    }
    near(parseFloat(flap.style.width), BOOK.strap * ratio);
    near(parseFloat(cap.style.left) + parseFloat(cap.style.width) / 2, (BOOK.strap - BOOK.catchRadius) * ratio);
    assert.ok(walls(flap).length >= 10 && walls(cap).length >= 8);
    for (const wall of walls(flap)) near(parseFloat(wall.style.height), BOOK.strapGap * ratio);
    for (const wall of walls(cap)) near(parseFloat(wall.style.height), BOOK.snapRise * ratio);
    // 扣座从后封边沿两段椭圆接到侧面，座面和缝片包住同一根竖铆柱。
    const seat = byName('binding-seat');
    const band = BOOK.strapWidth * ratio, axis = BOOK.claspSeat * ratio;
    const reach = parseFloat(seat.style['--seat-width']);
    const tip = parseFloat(seat.style['--seat-radius']);
    near(reach, axis + band / 4);
    near(tip, reach * .65);
    const roots = walls(seat);
    assert.equal(roots.length, 11);
    roots.forEach((wall, i) => {
        const [x, y] = wall.style.transform.split('translate(')[1].split(')')[0].split(',').map(parseFloat);
        near(parseFloat(wall.style.height), section.board / 2 * ratio);
        if (i === roots.length - 1) return near(x, 0);
        const cy = band * (i < 5 ? .27 : .73);
        near(Math.hypot((x - reach + tip) / tip, (y - cy) / (.27 * band)), 1, 1e-6);
    });
    const patch = byName('binding-patch');
    const inset = parseFloat(patch.style.width) - reach;
    const gauge = BOOK.strapGap * ratio;
    const rivets = face => parts('binding-snap binding-rivet').filter(node => node.parentElement === face);
    const center = (node, x, y) => {
        const r = parseFloat(node.style.width) / 2;
        near(parseFloat(node.style.left) + r, x);
        near(parseFloat(node.style.top) + r, y);
    };
    assert.equal(patch.parentElement, seat);
    assert.match(patch.style.transform, /rotateX\(180deg\)$/);
    near(top(patch), -section.board / 2 * ratio);
    assert.equal(walls(patch).length, 10);
    for (const wall of walls(patch)) near(parseFloat(wall.style.height), gauge);
    assert.equal(rivets(patch).length, 1);
    const [head] = rivets(patch);
    center(head, inset + axis, band / 2);
    near(parseFloat(patch.style['--snap-offset']), inset + axis);
    assert.ok(reach - axis - parseFloat(head.style.width) / 2 > .06 * (reach + inset), '整颗钉帽留在外圈缝线内');
    const post = byName('binding-snap binding-post'), bearing = byName('binding-snap binding-bearing');
    for (const node of [post, bearing]) {
        assert.equal(node.parentElement, seat);
        center(node, axis, band / 2);
        assert.equal(walls(node).length, 8);
    }
    near(top(post), gauge);
    near(parseFloat(bearing.style.width), parseFloat(head.style.width));
    // 轴承顶面与横轴下缘相切。横轴穿过窄带中面，两边皮壁止于轴端。
    const stem = byName('book-transition-stem'), barrel = byName('binding-snap binding-barrel');
    assert.equal(barrel.parentElement, byName('binding-axle'));
    assert.equal(barrel.parentElement.parentElement, stem);
    center(barrel, 0, 0);
    near(top(bearing) + parseFloat(barrel.style.width) / 2, top(post));
    near(top(barrel), band / 2);
    near(parseFloat(barrel.style['--pin-back']), -band / 2);
    assert.equal(walls(barrel).length, 8);
    for (const wall of walls(barrel)) near(parseFloat(wall.style.height), band / 2);
    assert.equal(walls(stem).length, 2);
    for (const wall of walls(stem)) near(parseFloat(wall.style.height), gauge);
    assert.equal(rivets(stem).length, 1);
    center(rivets(stem)[0], createCoverBody(0).clasp.rivetOffset * ratio, band / 2);
    assert.deepEqual(rivets(byName('binding-stem-back')), [], '收口缝线下不重复挂一颗活动钉帽');
    const layer = byName('book-view-surface');
    assert.equal(byName('book-view-hint').textContent, '共 318 页　·　拖动旋转　·　Esc 放回');
    assert.equal(label.textContent, '放回桌面');
    assert.equal(button['aria-pressed'], 'true');
    assert.equal(shell.inert, true);
    const before = shell.style.transform;
    assert.equal(before, '');
    assert.equal(animations.size, 0);
    assert.equal(byName('book-view-desk').hidden, true);
    assert.equal(shell.classList.contains('book-inspecting'), false);
    tick(0);
    const camera = viewFrame({ width: 500, height: 700, depth: 100, roomX: 669, roomY: 425 });
    const pose = (yaw, pitch) => viewTransform(camera, rotateView(rotateView([0, 0, 0, 1], yaw, 0), 0, pitch));
    const held = pose(16, 13);
    assert.equal(shell.style.transform, held);
    assert.equal(byName('book-view-shadow').style.transform, held);
    const projection = byName('book-view-projection');
    const cast = projection.style.transform;
    assert.equal(byName('book-view-shadow').parentElement, projection);
    assert.equal(parts('book-cast-tab').length, tabs.length);
    assert.equal(parts('book-cast-strap').length, 2);
    near(parseFloat(byName('book-cast-seat').style.width), reach);
    near(top(byName('book-cast-seat')), -section.closed * ratio);
    near(depth(byName('binding-slice book-cast-block')), section.closed * ratio);
    assert.equal(animation(projection).keys.at(-1).offset, animation(shell).keys.at(-1).offset);
    // 正视交接时地脚保留整段斜投影，扣座和布签不应随纸层一起向下滑。
    assert.equal(animation(volume).keys[0].transform, animation(volume).keys[1].transform);
    assert.equal(animation(volume).keys[1].offset, animation(stage).keys.at(-1).offset);
    assert.equal(animation(volume).keys.at(-1).transform, 'none');
    // 不依赖主线程的离散显隐去追合成线程的淡出。原页仍完全不透明时，底层必须已经可画。
    assert.ok([...animations].every(effect => effect.keys.every(frame => !('visibility' in frame))));
    assert.equal(animation(stage).keys[1].opacity, 1);
    assert.ok(animation(stage).keys[1].offset > 0);
    assert.equal(byName('book-view-desk').hidden, false);
    assert.equal(animation(shell).direction, 'normal');
    assert.equal(animation(shell).keys[0].transform, 'none');
    assert.equal(animation(stage).keys[0].opacity, 1);
    assert.equal(animation(stage).keys.at(-1).opacity, 0);
    assert.equal(animation(stage).keys.at(-1).offset, animation(shell).keys.at(-1).offset);
    assert.deepEqual(animation(spine).keys, animation(stage).keys);
    assert.equal(animation(shell).duration, 620);
    animation(shell).onfinish();
    assert.equal(animations.size, 0);
    assert.equal(shell.inert, true);
    assert.equal(frames.size, 0);
    const pointer = { isPrimary: true, pointerType: 'mouse', pointerId: 2, button: 0, clientX: 130, clientY: 310 };
    send(layer, 'pointerdown', { ...pointer, pointerType: 'touch' });
    assert.equal(layer.pointer, undefined);
    send(layer, 'pointerdown', pointer);
    for (let i = 1; i <= 24; i++) send(layer, 'pointermove', { ...pointer, clientX: 130 + i * 5 });
    assert.equal(frames.size, 1);
    assert.equal(shell.style.transform, held);
    const batch = [...frames.values()];
    frames.clear();
    for (const callback of batch) { callback(16); paints++; }
    assert.equal(paints, 1);
    assert.equal(shell.style.transform, pose(82, 13));
    assert.notEqual(projection.style.transform, cast);
    const scale = () => Number(shell.style.transform.match(/scale3d\(([\d.]+)/)[1]);
    const original = scale();
    assert.equal(original, 1);
    assert.equal(shell.classList.contains('book-inspecting'), true);
    let time = 16;
    const flush = (elapsed = 16) => tick(time += elapsed);
    send(layer, 'pointermove', { ...pointer, clientX: 250, clientY: 260 });
    flush();
    assert.equal(shell.style.transform, pose(82, 36));
    flush(300);
    const wheel = (deltaY, deltaMode = 0, ctrlKey = false) => send(layer, 'wheel', { deltaY, deltaMode, ctrlKey });
    assert.equal(wheel(-50, 0, true), true);
    assert.equal(wheel(0), true);
    assert.equal(frames.size, 0);
    assert.equal(wheel(-3, 1), false);
    assert.equal(wheel(-1, 2), false);
    send(layer, 'pointermove', { ...pointer, clientX: 559 });
    flush();
    near(scale(), original * Math.exp(.0015 * (96 + 120)));
    const enlarged = scale();
    send(document, 'keydown', { key: 'ArrowLeft' });
    flush();
    near(scale(), enlarged);
    wheel(216);
    flush();
    near(scale(), original);
    for (const [delta, factor] of [[-5000, 3], [5000, .5]]) {
        wheel(delta);
        flush();
        near(scale(), original * factor);
        assert.equal(byName('book-view-hint').textContent, '共 318 页　·　拖动旋转　·　Esc 放回');
    }
    for (const [key, factor] of [['0', 1], ['+', 1.2], ['-', 1]]) {
        assert.equal(send(document, 'keydown', { key }), false);
        flush();
        near(scale(), original * factor);
    }
    wheel(100);
    assert.equal(send(document, 'keydown', { key: 'Escape' }), false);
    assert.equal(layer.pointer, null);
    assert.equal(shell.classList.contains('book-returning'), true);
    assert.equal(animation(shell).duration, 620);
    assert.ok([...animations].every(effect => effect.duration === 620 && effect.direction === 'reverse'));
    animation(shell).onfinish();
    assert.equal(button['aria-pressed'], 'false');
    assert.equal(label.textContent, '拿起书本');
    assert.equal(shell.inert, false);
    assert.equal(shell.style.transform, '');
    assert.equal(shell.style['--view-center'], undefined);
    assert.equal(shell.style['--view-peak'], undefined);
    assert.equal(animations.size, 0);
    assert.equal(shell.classList.contains('book-returning'), false);
    for (const tab of tabs) assert.equal(tab.style['--tab-z'], undefined);
    assert.equal(byName('binding-volume'), undefined);
    assert.equal(byName('book-view-shadow'), undefined);
    assert.equal(byName('book-view-projection'), undefined);
    assert.equal(byName('book-cast-volume'), undefined);
    assert.equal(byName('book-view-desk'), undefined);
    assert.equal(byName('book-view-surface'), undefined);
    assert.equal(wheel(120), true);
    assert.equal(send(document, 'keydown', { key: 'ArrowRight' }), true);
    view.toggle(book, 0);
    assert.equal(shell.style.transform, before);
    view.toggle(book, 0);
    assert.equal(button['aria-pressed'], 'false');
    assert.equal(shell.inert, false);
    assert.equal(frames.size, 0);
    // 半途放下不重启动画。所有层沿原时钟倒放，结束前继续阻止翻页。
    view.toggle(book, 0);
    tick(0);
    for (const effect of animations) effect.currentTime = 213;
    const lifting = animation(shell);
    view.toggle(book, 0);
    assert.equal(animation(shell), lifting);
    assert.ok([...animations].every(effect => effect.reversed && effect.currentTime === 213));
    assert.equal(shell.inert, true);
    assert.equal(send(document, 'keydown', { key: 'ArrowLeft' }), false);
    assert.equal(frames.size, 0);
    lifting.onfinish();
    assert.equal(animations.size, 0);
    assert.equal(shell.inert, false);
    // 没有旋转输入也要走完放回动作。浏览器取消主动画时恢复原页。
    view.toggle(book, 0);
    tick(0);
    animation(shell).onfinish();
    view.toggle(book, 0);
    assert.equal(animation(shell).direction, 'reverse');
    animation(shell).oncancel();
    assert.equal(shell.inert, false);
    assert.equal(animations.size, 0);
    view.toggle(book, 0);
    for (let i = 0; i < 20; i++) send(document, 'keydown', { key: 'ArrowUp' });
    flush();
    const vertical = pitch => pose(16, pitch);
    assert.equal(shell.style.transform, vertical(88));
    send(document, 'keydown', { key: 'ArrowUp' });
    assert.equal(frames.size, 0);
    send(byName('book-view-surface'), 'pointerdown', pointer);
    send(byName('book-view-surface'), 'pointermove', { ...pointer, clientY: 999 });
    flush();
    assert.equal(shell.style.transform, vertical(-88));
    send(document, 'keydown', { key: 'ArrowRight' });
    view.reset();
    assert.equal(frames.size, 0);
    assert.equal(shell.inert, false);
    assert.equal(animations.size, 0);

    function tick(now) {
        assert.equal(frames.size, 1);
        const [draw] = frames.values();
        frames.clear();
        draw(now);
    }
    function drag() {
        view.toggle(book, 0);
        const layer = byName('book-view-surface');
        function at(type, time, x = 200, y = pointer.clientY) {
            const event = Object.assign(new Event(type), pointer, { clientX: x, clientY: y });
            Object.defineProperty(event, 'timeStamp', { value: time });
            layer.dispatchEvent(event);
        }
        at('pointerdown', 10, 100);
        at('pointermove', 30, 200);
        tick(30);
        assert.equal(shell.style.transform, pose(71, 13));
        return at;
    }
    function swipe(end = 'pointerup', wait = 0) {
        const at = drag();
        at(end, 30 + wait);
    }
    // 初始俯仰保持不变，按四元数的 y / w 取回本次横拖角度。
    const degrees = () => {
        const [, y, , angle] = shell.style.transform.split('rotate3d(')[1].split(',').map(parseFloat);
        return 360 * Math.atan(y * Math.tan(angle / 2)) / Math.PI - 16;
    };
    // 停手后仍保留指针。中途松手和停稳后松手都只滑行一次。
    for (const releaseEarly of [false, true]) {
        const at = drag();
        const surface = byName('book-view-surface');
        let speed = Infinity;
        for (let time = 80; time <= 330; time += 50) {
            const last = degrees();
            tick(time);
            const step = degrees() - last;
            assert.ok(step > 0 && step < speed);
            speed = step;
            assert.equal(byName('book-view-shadow').style.transform, shell.style.transform);
            if (time === 80) at('pointermove', time);
            if (time === 130 && releaseEarly) at('pointerup', time);
        }
        near(degrees(), 75);
        assert.equal(frames.size, 0);
        if (!releaseEarly) {
            assert.equal(surface.pointer, pointer.pointerId);
            at('pointerup', 430);
        }
        assert.equal(surface.pointer, null);
        assert.equal(frames.size, 0);
        view.reset();
    }
    // 连续输入只算实际位移，反向接手从已经画出的角度开始。
    const resume = drag();
    tick(38);
    near(degrees(), 55);
    resume('pointermove', 46, 220);
    tick(46);
    near(degrees(), 66);
    tick(62);
    const paused = degrees();
    assert.ok(paused > 66 && paused < 86);
    resume('pointermove', 66, 210);
    tick(78);
    near(degrees(), paused - 5.5);
    tick(94);
    assert.ok(degrees() < paused - 5.5);
    resume('pointercancel', 100);
    assert.equal(frames.size, 0);
    view.reset();
    // 滑行碰到俯仰边界就收尾，不能在松手后继续排帧。
    const tilt = drag();
    tick(330);
    tilt('pointermove', 350, 200, 160);
    tick(350);
    assert.equal(shell.style.transform, pose(91, 82));
    tick(450);
    assert.equal(shell.style.transform, pose(91, 88));
    assert.equal(frames.size, 0);
    tilt('pointerup', 470, 200, 160);
    assert.equal(frames.size, 0);
    view.reset();
    const cancel = drag();
    tick(80);
    const angle = degrees();
    send(document, 'keydown', { key: '+' });
    cancel('lostpointercapture', 90);
    tick(96);
    near(degrees(), angle);
    near(scale(), 1.2);
    assert.equal(frames.size, 0);
    view.reset();
    const hold = drag();
    reduced = true;
    tick(80);
    near(degrees(), 55);
    hold('pointerup', 90);
    assert.equal(frames.size, 0);
    view.reset();
    reduced = false;
    for (const step of [10, 50]) {
        swipe();
        for (let time = 30 + step; time <= 330; time += step) {
            const last = degrees();
            tick(time);
            assert.ok(degrees() > last);
        }
        near(degrees(), 75);
        assert.equal(frames.size, 0);
        view.reset();
    }
    for (const [end, wait] of [['pointercancel', 0], ['lostpointercapture', 0], ['pointerup', 90]]) {
        swipe(end, wait);
        assert.equal(frames.size, 0);
        view.reset();
    }
    swipe();
    send(window, 'blur');
    tick(80);
    near(degrees(), 55);
    assert.equal(frames.size, 0);
    view.reset();
    reduced = true;
    swipe();
    assert.equal(frames.size, 0);
    assert.equal(animations.size, 0);
    view.toggle(book, 0);
    assert.equal(shell.inert, false);
    assert.equal(animations.size, 0);

    // 展开后，整幅图文与分条应在原页下方先提交。两种路径都要能在这时立刻取消。
    reduced = false;
    globalThis.getComputedStyle = () => ({ borderTopLeftRadius: '8px', borderBottomLeftRadius: '8px' });
    document.createDocumentFragment = document.createElementNS = element;
    shell.querySelectorAll = () => [];
    const sheet = Object.assign(element(), { parentElement: element(), getBoundingClientRect: () => ({
        left: 15, top: 20, right: 485, bottom: 660, width: 470, height: 640
    }) });
    const openView = createBookView({ shell, stage, spine, spread: sheet, leftPage: element(),
        rightPage: element(), closedBookCover: element() }, button, () => reduced);
    for (const drawable of [true, false]) {
        let atlas;
        document.createElement = tag => {
            const node = element();
            if (tag === 'canvas') {
                node.replaceChildren = () => {};
                node.getContext = () => ({ drawImage() {}, drawElementImage() {} });
                node.requestPaint = () => { atlas = node; };
            }
            return node;
        };
        globalThis.CanvasRenderingContext2D = drawable ? class { drawElementImage() {} } : undefined;
        function checkHandoff() {
            const base = drawable ? atlas : byName('binding-atlas');
            const reading = animation(stage).keys.at(-1).offset;
            const tilt = animation(shell).keys.at(-1).offset;
            const cover = animation(base).keys;
            assert.equal(cover[0].opacity, 1);
            assert.ok(cover[1].offset > reading && cover[1].offset < tilt, '原页隐去后仍要保留完整双页');
            assert.equal(cover[1].opacity, 1);
            assert.equal(cover.at(-1).opacity, 0);
            assert.equal(cover.at(-1).offset, tilt, '正投影下完成交接，倾斜时不叠加平面图文');
            const strips = parts('binding-page');
            assert.ok(strips.length >= 12);
            for (const strip of strips) {
                const keys = animation(strip).keys;
                assert.equal(keys[1].offset, tilt, '整页交接完才改变纸带投影');
                assert.equal(keys[1].scale, keys[0].scale);
                assert.equal(keys[1].translate, keys[0].translate);
                assert.ok(keys.every(key => !('clipPath' in key)), '拿放时不逐帧栅格化纸带裁剪');
            }
        }
        function lift() {
            openView.toggle(book, 2);
            if (drawable) {
                assert.equal(frames.size, 0);
                atlas.isConnected = true;
                atlas.onpaint();
            }
            tick(0);
            const hinges = boardHinges(500, bookSection(2).openSpine * ratio);
            for (const [index, side] of ['left', 'right'].entries()) {
                const wings = parts('binding-wing binding-wing-' + side);
                assert.equal(wings.length, 2, '封板和投影各有一条转轴');
                for (const wing of wings) {
                    near(parseFloat(wing.style.transformOrigin), hinges[index].pivot);
                    const keys = animation(wing).keys;
                    assert.equal(keys[0].transform, 'rotateY(0rad)');
                    assert.equal(keys[1].offset, animation(stage).keys.at(-1).offset);
                    assert.equal(keys.at(-1).transform, `rotateY(${hinges[index].angle}rad)`);
                }
                const wing = byName('binding-slice binding-board binding-board-' + side).parentElement;
                assert.ok(wings.includes(wing));
                if (side === 'left') {
                    assert.equal(byName('binding-handle').parentElement, wing);
                    assert.equal(byName('binding-stud').parentElement, wing);
                } else {
                    assert.equal(byName('binding-seat').parentElement.parentElement, wing);
                }
            }
            checkHandoff();
            assert.ok([...animations].every(effect => effect.paused));
        }
        lift();
        const late = [...frames.values()][0];
        send(document, 'keydown', { key: 'Escape' });
        late(16);
        assert.equal(animations.size, 0);
        assert.equal(shell.inert, false);
        assert.equal(frames.size, 0);
        lift();
        tick(16);
        assert.ok(animation(stage).paused);
        tick(32);
        assert.ok([...animations].every(effect => !effect.paused));
        animation(shell).onfinish();
        openView.toggle(book, 2);
        assert.equal(animation(stage).direction, 'reverse');
        checkHandoff();
        tick(48);
        tick(64);
        animation(shell).onfinish();
        assert.equal(shell.inert, false);
        assert.equal(animations.size, 0);
        if (drawable) assert.equal(atlas.width, 0);

        // 整幅双页接管时按 Esc，所有表面从同一时刻倒放，不能重建纸带或跳过交接。
        lift();
        tick(80);
        tick(96);
        const effects = [...animations];
        for (const effect of effects) effect.currentTime = effect.duration * .28;
        send(document, 'keydown', { key: 'Escape' });
        assert.ok(effects.every(effect => animations.has(effect) && effect.reversed && effect.currentTime === effect.duration * .28));
        animation(shell).onfinish();
        assert.equal(shell.inert, false);
        assert.equal(animations.size, 0);
    }
});
