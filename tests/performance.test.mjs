import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPageCurlFrames, getCurlDimensions, createMobilePageCurlFrames, MOBILE_PAGE_PERSPECTIVE } from '../js/page-curl.mjs';

const dataJs = await readFile(new URL('../js/data.js', import.meta.url), 'utf8');
const foundationCss = await readFile(new URL('../css/01-foundation.css', import.meta.url), 'utf8');
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const fontBuildScript = await readFile(new URL('../scripts/build-fonts.mjs', import.meta.url), 'utf8');
const appJs = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
const recordEditorJs = await readFile(new URL('../js/record-editor.js', import.meta.url), 'utf8');
const mediaFileLinkJs = await readFile(new URL('../js/media-file-link.js', import.meta.url), 'utf8');
const mediaPreviewJs = await readFile(new URL('../js/media-preview.mjs', import.meta.url), 'utf8');
const entrySheetCss = await readFile(new URL('../css/06-entry-sheet.css', import.meta.url), 'utf8');

test('曲面沿实际投影分带，正反面共享光带，接触阴影与环境投影独立', () => {
    for (const [width, height, count] of [[272, 760, 12], [400, 391, 18], [591, 708, 24]]) {
        const { extent, lightWidth, lightHeight, stripHeight } = getCurlDimensions(width, height);
        assert.ok(extent <= Math.hypot(width, height));
        assert.ok(lightWidth * lightHeight <= 512 && stripHeight < width + height);
        for (const backwards of [true, false]) {
            const frames = createPageCurlFrames(width, height, backwards, count);
            assert.equal(frames.length, count);
            assert.equal(frames[0].length, 49);
            assert.notEqual(frames[0][24].contact.transform, frames[0][24].ambient.transform);
            assert.notEqual(frames[0][24].contact.opacity, frames[0][24].ambient.opacity);
            for (const [time, first] of frames[0].entries()) {
                assert.deepEqual(first.first, { u: 0, z: 0 });
                assert.equal(first.contact.offset, first.offset);
                assert.equal(first.ambient.offset, first.offset);
                if (time === 0 || time === 48) {
                    assert.equal(first.intensity, 0);
                    assert.equal(first.contact.opacity, 0);
                    assert.equal(first.ambient.opacity, 0);
                }
                for (const [index, strip] of frames.entries()) {
                    const k = strip[time];
                    assert.equal(k.frontLight, first.frontLight);
                    assert.equal(k.backLight, first.backLight);
                    assert.notEqual(k.frontLight, k.backLight);
                    assert.doesNotMatch(k.transform + k.frontLight + k.backLight, /NaN|Infinity/);
                    if (index) assert.equal(k.first, frames[index - 1][time].last);
                }
            }
        }
    }
    assert.doesNotMatch(entrySheetCss, /\.book-curl-(ambient|contact|shade)\s*\{[^}]*filter:/);
});

test('纸带只绘制可能露出的横向区间，两面各角度的上下边界与搭接均在窗口内', () => {
    for (const [width, height, count] of [[272.5, 760, 12], [399, 391.25, 18], [572, 708, 24], [591, 112, 24]]) {
        const { extent, tilt, sampleBounds } = getCurlDimensions(width, height);
        const step = extent / count;
        for (const flipped of [false, true]) {
            let area = 0;
            for (let i = 0; i < count; i += 1) {
                const start = step * i;
                const end = start + step + 1;
                const sample = sampleBounds(start, end, flipped);
                assert.ok(sample.left >= 0 && sample.width > 0 && sample.left + sample.width <= width);
                area += sample.width * height;
                for (let j = 0; j <= 96; j += 1) {
                    const angle = tilt * j / 96;
                    for (const u of [start, end]) {
                        for (const y of [0, height]) {
                            const x = Math.max(0, Math.min(width, (u - y * Math.sin(angle)) / Math.cos(angle)));
                            const offset = (flipped ? width - x : x) - sample.left;
                            assert.ok(offset >= 0 && offset <= sample.width);
                        }
                    }
                }
            }
            assert.ok(area < width * height * count * .6, '避免每面为各条纸带分配整页的绘制区域');
        }
    }
});

test('手机各档纸带按设备像素分界，整段卷曲宽度不变，最后一条保留纸边小数', () => {
    for (const [width, count, ratio] of [[390, 18, 1], [390, 18, 2], [375, 18, 1.25], [320, 12, 1.5],
        [390, 18, 2.625], [667.25, 24, 3], [760, 24, 1]]) {
        const frames = createMobilePageCurlFrames(width, count, ratio);
        assert.equal(frames.length, count);
        for (const [index, strip] of frames.entries()) {
            const start = strip[0].first.x * ratio;
            const length = strip[0].last.x - strip[0].first.x;
            assert.ok(Math.abs(start - Math.round(start)) < 1e-8);
            assert.ok(Math.abs(start - index * width * ratio / count) <= .500001);
            assert.ok(length > 0);
            for (const [time, { first, last }] of strip.entries()) {
                if (index) assert.equal(first, frames[index - 1][time].last);
                assert.ok(Math.abs(Math.hypot(last.x - first.x, last.z - first.z) - length) < 1e-8);
            }
        }
        assert.ok(Math.abs(frames.at(-1)[0].last.x - width) < 1e-8);
        assert.ok(Math.abs(frames.at(-1).at(-1).last.x + width) < 1e-8);
    }
});

test('手机纸芯和纸影以可见轮廓为界，完全翻过装订边后不在目标页留影', () => {
    for (const [width, count, ratio] of [[375, 18, 1.25], [667, 24, 1.5], [760, 12, 1]]) {
        const frames = createMobilePageCurlFrames(width, count, ratio);
        for (const [time, { shadow }] of frames[0].entries()) {
            const projected = frames.map(strip => {
                const { x, z } = strip[time].last;
                return width / 2 + (x - width / 2) * MOBILE_PAGE_PERSPECTIVE / (MOBILE_PAGE_PERSPECTIVE - z);
            });
            const edge = Math.max(0, ...projected);
            const position = Number(shadow.transform.match(/translateX\(([^)]+)px\)/)[1]);
            assert.ok(Math.abs(position - edge) < 1e-8);
            assert.ok(shadow.opacity >= 0 && shadow.opacity <= 1);
            if (!edge) assert.equal(shadow.opacity, 0);
            if (time === 24) {
                assert.ok(edge > projected.at(-1));
                assert.equal(shadow.opacity, 1);
            }
        }
    }
});

test('手机半程时可见折线在中部，四分之三处仍有纸面，反向不空等', () => {
    for (const [width, count, ratio] of [[320, 12, 2], [390, 18, 3], [667, 24, 1.25], [760, 12, 1]]) {
        const strips = createMobilePageCurlFrames(width, count, ratio);
        const [frames] = strips;
        const tip = strips.at(-1);
        assert.ok(tip[1].last.z > 0 && tip[1].last.z < width * .005, '自由端起手不突跳，倒放时平稳贴合');
        assert.ok(tip[2].last.z > 2 * tip[1].last.z, '最初阶段由静止逐渐加速');
        const edge = index => Number(frames[index].shadow.transform.match(/translateX\(([^)]+)px/)[1]) / width;
        assert.ok(edge(12) < 1 && edge(12) > .8);
        assert.ok(edge(24) > .4 && edge(24) < .6);
        assert.ok(edge(36) > .025 && edge(36) < .2);
        assert.equal(edge(46), 0);
    }
});

test('手机光带两端连续，纸影随自由边移动，起点终点完全消隐', () => {
    const frames = createMobilePageCurlFrames(390, 18);
    assert.equal(frames[0].length, 49);
    assert.equal(frames[0][0].shadow.opacity, 0);
    assert.equal(frames[0].at(-1).shadow.opacity, 0);
    assert.notEqual(frames[0][12].shadow.transform, frames[0][24].shadow.transform);
    for (let i = 1; i < frames.length; i += 1) {
        for (const [time, { light }] of frames[i].entries()) {
            const scale = Number(light.transform.match(/scaleX\((.*)\)/)[1]);
            const left = light.opacity * (1 - 1 / scale);
            assert.ok(Math.abs(left - frames[i - 1][time].light.opacity) <= .00501);
        }
    }
});

test('旅行日记正文允许浏览器缓存', () => {
    assert.doesNotMatch(dataJs, /cache:\s*['"]no-store['"]/);
});

test('页面按需加载本地字体缓存并提供系统回退', () => {
    assert.doesNotMatch(foundationCss, /@import.*diary-kai-core/);
    assert.match(appJs, /loadJournalFonts\(new URL\('\.\.\/\.cache\/fonts\/diary-kai-core\.css\?v=[^']+', import\.meta\.url\)\);/);
    assert.match(appJs, /async function initApp\(\) \{\s*loadJournalFonts\(/, '字集与索引并行加载，不阻塞应用启动');
    assert.match(foundationCss, /--font-serif: "Diary Kai", "KaiTi", "STKaiti", serif;/);
    assert.match(foundationCss, /--font-code: "Archive Code", "Diary Kai", monospace;/);
    assert.match(foundationCss, /html,\s*body\s*{[\s\S]*font-family:\s*var\(--font-serif\);/);
    assert.match(foundationCss, /html,\s*body\s*{[\s\S]*font-synthesis:\s*none;/);
});

test('字体命令复用按需缓存且保留显式子集模式', () => {
    assert.equal(packageJson.scripts.fonts, 'node scripts/build-fonts.mjs');
    assert.equal(packageJson.scripts['fonts:subset'], 'node scripts/build-fonts.mjs --subset');
    assert.equal(packageJson.scripts.start, 'node js/server.js');
    assert.deepEqual(Object.keys(packageJson.scripts).filter(key => packageJson.scripts[key] === 'node js/server.js'), ['start']);
    assert.match(fontBuildScript, /export function createFontCache/);
    assert.match(fontBuildScript, /await compressFont\(font\)/);
    assert.match(fontBuildScript, /new Worker\(/);
    assert.doesNotMatch(fontBuildScript, /child_process|spawnSync|fonttools|pyftsubset/);
});

test('多图预览不把 Base64 写入 DOM，并降低移动端重绘开销', () => {
    assert.match(mediaPreviewJs, /createImageBitmap\(source,\s*\{[^}]*resizeWidth:\s*limitWidth,[^}]*resizeQuality:\s*'medium'/);
    assert.match(mediaPreviewJs, /const cropWidth = fit === 'cover'/);
    assert.match(mediaPreviewJs, /canvas\.toBlob\(resolve, 'image\/jpeg'/);
    assert.match(recordEditorJs, /createMediaPreview\(file, kind/);
    assert.match(mediaFileLinkJs, /media\.loading = 'lazy';[\s\S]*media\.decoding = 'async';/);
    assert.doesNotMatch(mediaFileLinkJs, /media\.fetchPriority = 'low'/);
    assert.match(mediaFileLinkJs, /media\.width = 84;[\s\S]*media\.height = 64;/);
    assert.doesNotMatch(recordEditorJs, /<img src="data:image\/\$\{/);
    assert.doesNotMatch(recordEditorJs, /const previewUrl = URL\.createObjectURL\(file\);\s*pendingPreviews/);
    assert.match(recordEditorJs, /existing = new Map/);
    // 所有视口、所有纸质弹窗都不再模糊整屏，包括触屏和窄屏编辑器。
    assert.match(entrySheetCss, /dialog\.entry-sheet::backdrop\s*{[^}]*backdrop-filter: none;/);
    assert.doesNotMatch(entrySheetCss, /::backdrop\s*{[^}]*backdrop-filter:\s*blur/);
});

test('弹窗和进度只移动小面积表面，关闭后遮罩不拦截输入', () => {
    assert.match(entrySheetCss, /dialog\.entry-sheet:not\(\[open\]\)::backdrop { pointer-events: none; }/);
    assert.match(entrySheetCss, /display 150ms allow-discrete, overlay 150ms allow-discrete/);
    assert.match(entrySheetCss, /@starting-style\s*{\s*dialog\.entry-sheet\[open\] { opacity: 0; translate: 0 8px; }/);
    assert.match(entrySheetCss, /@media \(prefers-reduced-motion: reduce\) {\s*dialog\.entry-sheet, dialog\.entry-sheet::backdrop { transition: none !important;/);
    assert.match(entrySheetCss, /@media \(prefers-reduced-motion: no-preference\) {\s*\.operation-progress:not\(\[data-state\]\)[^{]*::after\s*{[^}]*animation: operationProgressPending/);
    assert.match(entrySheetCss, /@keyframes operationProgressPending {\s*from { transform: translateX\(-100%\); }\s*to { transform: translateX\(320%\); }/);
});

test('浏览器接管下载后，仅在允许动态效果时循环移动可见的不定进度斜纹', () => {
    const motion = entrySheetCss.match(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g).join('\n');
    const selector = '.operation-progress[data-state="browser-managed"] .operation-progress-track:has(progress:indeterminate:not([hidden]))::after';
    const stripes = motion.split(selector)[1]?.split('}')[0];
    assert.ok(stripes);
    assert.match(stripes, /background: var\(--progress-stripes\);/);
    assert.match(stripes, /animation: operationProgressDownload \d+ms linear infinite;/);
    assert.match(entrySheetCss, /@keyframes operationProgressDownload {\s*to { transform: translateX\(17px\); }/);
});

test('日记媒体列表显示压缩预览并懒加载，查看器保留原文件', () => {
    assert.match(appJs, /<img data-src="\$\{escapeHtml\(getMediaPreviewUrl\(item\.src\)\)\}" alt="\$\{escapeHtml\(item\.alt\)\}" loading="lazy" decoding="async">/);
    assert.doesNotMatch(appJs, /<video data-src=/);
    assert.match(appJs, /class="photo-viewer-media photo-viewer-image"[\s\S]*decoding="async"/);
});
