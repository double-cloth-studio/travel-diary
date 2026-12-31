import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const packageVersion = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
const travelModelJs = await readFile(new URL('../js/travel-model.js', import.meta.url), 'utf8');
const appJs = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
const bookPagesJs = await readFile(new URL('../js/book-pages.mjs', import.meta.url), 'utf8');
const bookSnapshotJs = await readFile(new URL('../js/book-snapshot.mjs', import.meta.url), 'utf8');
const bookCoverJs = await readFile(new URL('../js/book-cover.mjs', import.meta.url), 'utf8');
const bookmarksJs = await readFile(new URL('../js/bookmarks.mjs', import.meta.url), 'utf8');
const bookModelJs = await readFile(new URL('../js/book-model.mjs', import.meta.url), 'utf8');
const customSelectJs = await readFile(new URL('../js/custom-select.js', import.meta.url), 'utf8');
const dataTransferJs = await readFile(new URL('../js/data-transfer.js', import.meta.url), 'utf8');
const recordTransferJs = await readFile(new URL('../js/record-transfer.js', import.meta.url), 'utf8');
const photoViewerTransformJs = await readFile(new URL('../js/photo-viewer-transform.mjs', import.meta.url), 'utf8');
const recordEditorJs = await readFile(new URL('../js/record-editor.js', import.meta.url), 'utf8');
const recordSuggestionsJs = await readFile(new URL('../js/record-suggestions.mjs', import.meta.url), 'utf8');
const recordDeleteDialogJs = await readFile(new URL('../js/record-delete-dialog.js', import.meta.url), 'utf8');
const recordPasswordJs = await readFile(new URL('../js/record-password.js', import.meta.url), 'utf8');
const feedbackDialogJs = await readFile(new URL('../js/feedback-dialog.js', import.meta.url), 'utf8');
const profilePictureJs = await readFile(new URL('../js/profile-picture.js', import.meta.url), 'utf8');
const profileOwnerJs = await readFile(new URL('../js/profile-owner.js', import.meta.url), 'utf8');
const profileOwnerDialogJs = await readFile(new URL('../js/profile-owner-dialog.js', import.meta.url), 'utf8');
const dataApiJs = await readFile(new URL('../js/data-api.js', import.meta.url), 'utf8');
const writerAuthJs = await readFile(new URL('../js/writer-auth.js', import.meta.url), 'utf8');
const recordStoreJs = await readFile(new URL('../js/record-store.js', import.meta.url), 'utf8');
const writerCapabilityJs = await readFile(new URL('../js/writer-capability.js', import.meta.url), 'utf8');
const authJs = await readFile(new URL('../js/auth.js', import.meta.url), 'utf8');
const httpResponseJs = await readFile(new URL('../js/http-response.js', import.meta.url), 'utf8');
const recordWriteJs = await readFile(new URL('../js/record-write.js', import.meta.url), 'utf8');
const serverJs = await readFile(new URL('../js/server.js', import.meta.url), 'utf8');
const journalEntryCss = await readFile(new URL('../css/journal.css', import.meta.url), 'utf8');
const cssPartFiles = [
    '01-foundation.css',
    '02-shell.css',
    '03-controls.css',
    '04-ledger.css',
    '05-archive-place.css',
    '06-entry-sheet.css',
    '07-responsive.css',
    '08-custom-select.css',
    '09-book-experience.css',
    '10-refined-ui.css',
    '11-skeuomorphic-book.css'
];
const cssPartContents = [];

for (const file of cssPartFiles) {
    try {
        cssPartContents.push(await readFile(new URL(`../css/${file}`, import.meta.url), 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') {
            throw error;
        }
    }
}

const journalCss = cssPartContents.length > 0 ? `${journalEntryCss}\n${cssPartContents.join('\n')}` : journalEntryCss;

test('主样式入口拆分为按职责导入的 CSS 文件', () => {
    for (const file of cssPartFiles) {
        assert.match(journalEntryCss, new RegExp(`@import url\\('\\./${file}(?:\\?[^']+)?'\\);`));
    }

    assert.doesNotMatch(journalEntryCss, /@font-face|:root|\\.journal-shell|\\.cover-page|\\.index-dashboard|@media/);
});

test('应用外壳不再包含路线筛选抽屉', () => {
    assert.doesNotMatch(indexHtml, /drawerToggle|drawerRoot|journal-drawer|打开筛选面板/);
    assert.doesNotMatch(appJs, /renderDrawer|openDrawer|closeDrawer|toggleDrawer|keepDrawer|lastDrawerTrigger/);
});

test('路线页不存在重复筛选入口', () => {
    assert.doesNotMatch(appJs, /data-action="open-drawer"|打开筛选面板/);
    assert.equal(appJs.match(/<button[^>]*data-action="show-ledger-filters"/g)?.length, 1);
    assert.doesNotMatch(appJs, /ledger-feature-actions|ledger-feature-add|ledger-filter-jump/);
    assert.doesNotMatch(appJs, /沿途拾光|ledger-feature-visual|ledger-feature-quote/);
    const stats = appJs.match(/function renderArchiveOverview\(\)[\s\S]*?<dl class="archive-journey-stats"[^>]*>([\s\S]*?)<\/dl>/)[1];
    assert.deepEqual(stats.trim().split(/\s*\n\s*/), [
        '<div><dt>${stats.total}</dt><dd>篇日记</dd></div>',
        '<div><dt>${travelModel.recordsByTrip.size}</dt><dd>趟行程</dd></div>',
        '<div><dt>${stats.localities}</dt><dd>个目的地</dd></div>'
    ]);
    assert.doesNotMatch(appJs, /段旅程|次出发|个年份/);
});

test('足迹摘要按右页内容宽度切换紧凑布局并避免横向溢出', () => {
    assert.match(journalCss, /\.archive-overview-page\s*{[^}]*container-type: inline-size;/);
    assert.match(journalCss, /@container \(max-width: 380px\)[\s\S]*\.archive-journey-stats div\s*{[^}]*display: grid;[^}]*padding-inline: 7px;/);
    assert.match(journalCss, /@container \(max-width: 380px\)[\s\S]*\.archive-overview-span\s*{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(journalCss, /@container \(max-width: 380px\)[\s\S]*\.archive-overview-page \.overview-location-list\s*{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.paper-page-right\.context-panel \.archive-overview-page > \.context-panel-heading\s*\{[^}]*margin-bottom: 18px;/);
    assert.match(journalEntryCss, /10-refined-ui\.css\?v=[^']+/);
});

test('足迹摘要局部加深分隔线，保留统计实线与条目虚线', () => {
    assert.match(journalCss, /\.archive-overview-page\s*\{[^}]*--line: #55361b47;[^}]*--hairline: #55361b59;/);
    assert.match(journalCss, /\.archive-journey-stats\s*\{[^}]*border-block: 1px solid #9c77568c;/);
    assert.match(journalCss, /\.archive-journey-stats div \+ div\s*\{[^}]*border-left: 1px solid var\(--line\);/);
    assert.match(journalCss, /\.archive-overview-block h3::after\s*\{[^}]*border-block: 1px solid #9b44346b;/);
    assert.match(journalCss, /\.overview-location-list \.overview-insight \+ \.overview-insight\s*\{[^}]*border-top: 1px dashed var\(--hairline\);/);
});

test('左侧三个章节入口更新为扉页、日记目录与日记归档', () => {
    assert.match(indexHtml, /href="#preface"[^>]*data-route-link="preface"[\s\S]*>扉页</);
    assert.match(indexHtml, /href="#ledger"[^>]*data-route-link="ledger"[\s\S]*>日记目录</);
    assert.match(indexHtml, /href="#archive"[^>]*data-route-link="archive"[\s\S]*>日记归档</);
    assert.match(appJs, /data-action="open-book"[\s\S]*navigateTo\(closedBookReadingContext\?\.hash \|\| '#preface'\)/);
});

test('桌面材质只有一个来源，四个包角仅改变裁片，铆钉受光一致', () => {
    assert.equal(journalCss.match(/body-background-travel-diary\.webp/g)?.length, 1);
    assert.match(journalCss, /body\s*\{[^}]*background: var\(--desk\);/);
    assert.match(journalCss, /\.book-transition-backdrop\s*\{[^}]*background: var\(--desk\);/);
    assert.doesNotMatch(journalCss, /body\s*\{[^}]*background-blend-mode:\s*screen,\s*multiply/);
    assert.match(journalCss, /\.book-corner-hardware::after\s*\{[^}]*background: var\(--brass-rivet\);/);
    assert.match(journalCss, /\.book-transition-book \.book-corner-hardware\s*\{\s*z-index: auto;/);
    const waiting = journalCss.match(/\.book-transition-scene:not\(\.book-transition-moving, \.book-transition-unfastening\) :is\(([^)]+)\)\s*\{\s*display: none;/)?.[1];
    for (const part of ['strap-back', 'strap-edge', 'stem', 'crease', 'back', 'edge', 'cast-shadow']) {
        assert.ok(waiting?.split(',').some(selector => selector.trim() === `.book-transition-${part}`), part);
    }
    assert.match(journalCss, /\.book-transition-book \.preface-portrait-fallback\s*\{\s*contain: paint;/);
    assert.match(bookCoverJs, /stem\.append\(layer\('strap-surface'\)\)/);
    assert.doesNotMatch(journalCss, /\.book-transition-stem\s*\{[^}]*clip-path:/);
    assert.match(journalCss, /\.book-transition-strap-surface\s*\{[^}]*inset: 0;[^}]*clip-path: polygon\(0 25%, 100% 0, 100% 100%, 0 75%\);/);
    for (const edge of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
        const rules = [...journalCss.matchAll(new RegExp('\\.book-corner-' + edge + '\\s*\\{([^}]+)\\}', 'g'))];
        assert.equal(rules.length, 1);
        assert.match(rules[0][1], /clip-path: polygon\(/);
        assert.doesNotMatch(rules[0][1], /transform:|rotate:|scale:/);
    }
    assert.doesNotMatch(journalCss, /\.book-page-stack\s*\{[^}]*repeating-linear-gradient/);
});

test('纸面破边限于平面装饰与翻动外框，手机仅沿整张纸绘制一次', () => {
    assert.match(journalCss, /\.page-spread::before,\s*\.page-spread::after,\s*\.book-curl-surface::after,[^{]*\.binding-atlas \.book-page-atlas::before,[^{]*\.binding-atlas \.book-page-atlas::after,\s*div\.binding-page::after\s*\{[^}]*paper-worn-edge\.svg[^}]*border-image-slice: 12;[^}]*border-image-width: 19px 12px 19px 0;/);
    assert.match(journalCss, /\.turn-back \.book-curl-front \.book-curl-surface::after,\s*\.turn-forward \.book-curl-back \.book-curl-surface::after,[^{]*\.binding-atlas \.book-page-atlas::before,\s*div\.binding-page:has\(> \.paper-page-left\)::after\s*\{\s*border-image-width: 19px 0 19px 12px;/);
    assert.doesNotMatch(journalCss, /\.paper-page\.book-page-copy\s*\{[^}]*border-image/);
    assert.match(journalCss, /@media \(max-width: 760px\)[^{]*\{[^}]*\.page-spread::before\s*\{[^}]*inset: 0;[^}]*border-image-width: 12px;/);
    assert.doesNotMatch(journalCss, /\.(?:paper-page|page-spread|book-curl-strip|book-turn-leaf|notebook|journal-stage)\s*\{[^}]*(?:clip-path|mask):/);
});

test('桌面端实体书签为标题和铆钉保留独立空间且不会伸出视口', () => {
    assert.match(journalCss, /@media \(min-width: 761px\)[\s\S]*\.journal-shell\s*\{[^}]*--book-left-space: calc\(89px \+ env\(safe-area-inset-left\)\);[^}]*--book-right-space: calc\(89px \+ env\(safe-area-inset-right\)\);[^}]*padding: 28px var\(--book-right-space\) 28px var\(--book-left-space\);/);
    assert.match(journalCss, /transform-origin: calc\(\(100% \+ var\(--book-left-space\) - var\(--book-right-space\)\) \/ 2\) center var\(--view-center\)/);
    assert.match(journalCss, /\.journal-spine\s*\{[^}]*left: calc\(\(100% \+ var\(--book-left-space\) - var\(--book-right-space\)\) \/ 2\);[^}]*width: min\(1220px, 100% - var\(--book-left-space\) - var\(--book-right-space\)\);/);
    assert.match(journalCss, /\.chapter-tabs\s*\{[^}]*top: clamp\(8px, min\(100% - 254px, var\(--tab-ceiling, 132px\)\), 132px\);/);
    assert.match(journalCss, /\.chapter-tab\s*\{[^}]*min-height: var\(--tab-height, 50px\);/);
    assert.match(bookCoverJs, /tabs\.style\.setProperty\('--tab-ceiling', px\(ceiling\)\)/);
    assert.match(journalCss, /\.chapter-tabs\s*\{[\s\S]*right: -82px;[\s\S]*grid-template-columns: 126px;/);
    assert.match(journalCss, /\.chapter-tab\s*\{[\s\S]*grid-template-columns: 25px minmax\(0, 1fr\) 10px;[\s\S]*column-gap: 6px;[\s\S]*width: 126px;/);
    assert.match(journalCss, /\.chapter-tab::after\s*\{[\s\S]*right: 15px;/);
});

test('扉页桌面双页展示个人信息与工具，移动端工具页默认使用折叠夹层', () => {
    assert.match(appJs, /function renderPreface\(\)/);
    assert.match(appJs, /id="prefaceTitle">扉页</);
    assert.match(appJs, /class="preface-identity-sheet"/);
    assert.match(appJs, /class="preface-portrait"[\s\S]*data-profile-picture-image/);
    assert.match(appJs, /class="preface-signature"/);
    assert.match(appJs, /renderMobileContextToggle\('打开日记工具箱'/);
    for (const action of ['add-record', 'upload-profile-picture', 'export-all-data', 'import-all-data', 'change-password', 'clear-all-data']) {
        assert.match(appJs, new RegExp(`data-action="${action}"`));
    }
    assert.match(appJs, /'dossier-page context-panel preface-tools-panel'/);
    assert.match(journalCss, /\.preface-portrait\s*{/);
    assert.match(journalCss, /\.preface-tool-section\s*{/);
    assert.match(journalCss, /\.preface-identity-sheet\s*{[\s\S]*container-type: inline-size;/);
    assert.match(journalCss, /@container \(max-width: 380px\)[\s\S]*\.preface-profile-composition\s*{[\s\S]*grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(journalCss, /\.brand-lockup strong::after\s*\{\s*content: "旅行笔记";/);
    assert.match(journalCss, /\.brand-lockup strong::after\s*\{[\s\S]*position: absolute;[\s\S]*inset: 0;[\s\S]*display: grid;[\s\S]*place-items: center;/);
    assert.match(indexHtml, /class="brand-lockup"[^>]*aria-label="合上旅行笔记"[^>]*title="合上旅行笔记"/);
    assert.match(journalEntryCss, /11-skeuomorphic-book\.css\?v=[^']+/);
});

test('索引夹层包含完整且唯一的高级筛选工作台', () => {
    assert.match(appJs, /function renderLedgerFilterWorkbench/);
    for (const key of ['month', 'country', 'area', 'locality', 'sort']) {
        assert.match(appJs, new RegExp(`renderLedgerSelect\\([^;]+['"]${key}['"]`));
    }
    assert.doesNotMatch(appJs, /renderLedgerSelect\('年份', 'year'/);
    assert.match(appJs, /filterToggleButton\('首次到访', 'visit'/);
    assert.match(appJs, /filterToggleButton\('有媒体', 'media', 'any'/);
    assert.match(appJs, /filterToggleButton\('有图片', 'media'/);
    assert.match(appJs, /filterToggleButton\('有视频', 'media'/);
    assert.match(
        appJs,
        /filterToggleButton\('全部', 'media', 'all'[^]*filterToggleButton\('有媒体', 'media', 'any'[^]*filterToggleButton\('无媒体', 'media', 'none'[^]*filterToggleButton\('有图片', 'media', 'photos'[^]*filterToggleButton\('有视频', 'media', 'videos'/
    );
    assert.match(appJs, /filterToggleButton\('有笔记', 'note'/);
    assert.match(appJs, /清除筛选与排序/);
    assert.doesNotMatch(appJs, /当前筛选|当前排序|切到最早优先|切回最新优先/);
});

test('索引夹层重置筛选位于筛选项之前且随内容滚动', () => {
    assert.match(appJs, /renderLedgerSnapshot\(snapshot, resultLabel\)\}\s+\$\{renderLedgerResetAction\(ledgerParams\)\}\s+\$\{renderLedgerFilterWorkbench\(ledgerParams\)\}/);
    assert.match(appJs, /function renderLedgerResetAction\(params\)[\s\S]*data-action="reset-ledger-filters"\$\{canReset \? '' : ' disabled'\}/);
    assert.doesNotMatch(appJs, /function renderLedgerResetAction\(params\)[\s\S]*if \(!canReset\) return '';/);
    assert.doesNotMatch(journalCss, /\.index-reset-anchor\s*{[^}]*position:\s*sticky;/);
    assert.match(journalCss, /\.index-reset-anchor\s*{[^}]*background: transparent;/);
    assert.doesNotMatch(journalCss, /\.index-reset-anchor\s*{[^}]*linear-gradient/);
});

test('索引夹层筛选更新时保留右页滚动位置', () => {
    assert.match(appJs, /updateLedgerRoute\(\{ \[key\]: nextValues \}, \{[\s\S]*preserveRightScroll: true,[\s\S]*keepContextPanelOpen: isMobileContextPanelOpen/);
    assert.match(appJs, /updateLedgerRoute\(nextParams, \{[\s\S]*focusId: filter\.id \|\| '',[\s\S]*preserveRightScroll: true,[\s\S]*keepContextPanelOpen: isMobileContextPanelOpen/);
    assert.match(appJs, /function setPages\(leftHtml, rightHtml, rightPageMode = '', options = \{\}\)/);
    assert.match(appJs, /const rightScrollTop = options\.preserveRightScroll \? refs\.rightPage\.scrollTop : 0;/);
    assert.match(appJs, /refs\.rightPage\.scrollTop = rightScrollTop;/);
});

test('索引夹层总数只保留一个视觉锚点', () => {
    assert.match(appJs, /return '全部旅行记录';/);
    assert.match(appJs, /筛选结果 · 全部 \$\{count\} 条/);
    assert.match(appJs, /class="index-dashboard-value"/);
    assert.match(appJs, /class="index-dashboard-unit"/);
    assert.match(journalCss, /\.index-dashboard-main > span,/);
    assert.doesNotMatch(journalCss, /\.index-dashboard-main span,/);
    assert.doesNotMatch(appJs, /共 \$\{total\} 条旅行记录/);
    assert.doesNotMatch(appJs, /class="result-count"/);
});

test('筛选计数徽标不继承按钮文字阴影', () => {
    assert.match(journalCss, /\.ledger-filter-count\s*{[^}]*text-shadow:\s*none;/);
});

test('索引夹层地点筛选支持同维度多选，记录特征筛选保持单选', () => {
    for (const key of ['month', 'country', 'area', 'locality']) {
        assert.match(appJs, new RegExp(`renderLedgerSelect\\([^;]+['"]${key}['"][^;]+multiple: true`));
    }
    assert.match(appJs, /filter\.multiple\s*\?[\s\S]*filter\.selectedOptions/);
    assert.match(appJs, /function toggleLedgerFilterValue/);
    assert.match(appJs, /key === 'year'[\s\S]*\? toggleLedgerFilterValue\(currentValues, value\)[\s\S]*: selectLedgerFilterValue\(currentValues, value\)/);
    assert.match(appJs, /updateLedgerRoute\(\{ \[key\]: nextValues \}/);
    assert.match(appJs, /function selectLedgerFilterValue\(activeValues, value\)[\s\S]*return values\.includes\(value\) \? \[\] : \[value\];/);
    for (const key of ['normalizeVisit', 'normalizeMedia', 'normalizeNote']) {
        assert.match(appJs, new RegExp(`function ${key}\\([^)]*\\) \\{[\\s\\S]*\\.slice\\(0, 1\\);`));
    }
    assert.match(customSelectJs, /select\.multiple[\s\S]*nativeOption\.selected = !nativeOption\.selected/);
    assert.match(customSelectJs, /aria-multiselectable/);
    assert.match(journalCss, /\.custom-select\.is-multiple \.custom-select-menu > \[role="option"\]::before/);
});

test('索引夹层多选使用稳定勾选样式并在重绘后无闪动恢复菜单', () => {
    assert.match(journalCss, /\.custom-select\.is-multiple \.custom-select-menu > \[role="option"\]\s*{[^}]*gap:\s*8px;/);
    assert.match(journalCss, /\[aria-selected="true"\]::after\s*{[^}]*border-right:\s*2px solid #fff8e9;[^}]*border-bottom:\s*2px solid #fff8e9;/);
    assert.match(appJs, /if \(reopenSelectId === focusId\)[\s\S]*wrapper\.classList\.add\('is-reopening'\);[\s\S]*trigger\.click\(\);/);
    assert.match(journalCss, /\.custom-select\.is-reopening \.custom-select-menu\s*{[^}]*transition:\s*none !important;/);
});

test('移动端多选筛选重绘后不因面板聚焦关闭菜单', () => {
    assert.match(appJs, /if \(isMobileContextPanelOpen\) requestAnimationFrame\(focusMobileContextPanel\);/);
    assert.match(appJs, /function focusMobileContextPanel\(\) {\s*if \(!isMobileContextPanelOpen \|\| refs\.rightPage\?\.contains\(document\.activeElement\)\) return;\s*refs\.rightPage\?\.focus\(\{ preventScroll: true \}\);/);
});

test('移动端多选筛选勾选重绘后保持菜单滚动位置', () => {
    assert.match(customSelectJs, /const previousScrollTop = menu\.scrollTop;\s*wrapper\.dataset\.customSelectScrollTop = String\(previousScrollTop\);\s*menu\.innerHTML = '';/);
    assert.match(customSelectJs, /if \(previousScrollTop\) menu\.scrollTop = previousScrollTop;/);
    assert.match(appJs, /const selectScrollTop = filter\.multiple[\s\S]*?filter\.closest\('\.custom-select'\)\?\.dataset\.customSelectScrollTop/);
    assert.match(appJs, /reopenSelectId: filter\.multiple \? filter\.id : '',\s*selectScrollTop,/);
    assert.match(appJs, /function restoreFocus\(\{ focusId, reopenSelectId, selectScrollTop = 0, selectActiveValue, searchInputState \}\)[\s\S]*wrapper\.dataset\.customSelectActiveValue = selectActiveValue;[\s\S]*const menu = wrapper\.querySelector\('\[data-custom-select-menu\]'\);\s*if \(menu\) menu\.scrollTop = selectScrollTop;/);
});

test('索引夹层下拉菜单统一靠右弹出且移动端重置不聚焦搜索框', () => {
    assert.match(customSelectJs, /const usesBoundedMenu = Boolean\(wrapper\.closest\('\.ledger-feature-filters, \.media-filters'\)\)/);
    assert.match(customSelectJs, /const alignsRight = usesBoundedMenu;[\s\S]*\? Math\.min\(Math\.max\(triggerRect\.right - menuWidth/);
    assert.match(appJs, /focusId:\s*isMobileContextPanelOpen \? 'ledgerFilters' : 'ledgerSearch'/);
});

test('索引夹层分段按钮具备拟物化层次', () => {
    assert.match(journalCss, /\.index-segment::before/);
    assert.match(journalCss, /\.index-segment::after/);
    assert.match(journalCss, /\.index-segment-active::before/);
    assert.match(journalCss, /\.index-segment:is\(:active, \[data-touch-press\]\)/);
    assert.match(journalCss, /\.index-segment\s*{[^}]*box-shadow: inset 0 1px #fffaf0, 0 2px #b3986c, var\(--shadow-contact\);/);
    assert.match(journalCss, /\.index-segment:is\(:active, \[data-touch-press\]\)\s*{[^}]*transition-duration: var\(--press-duration\);[^}]*box-shadow: inset 0 2px 4px [^,]+, 0 1px #fff2da;/);
    assert.match(journalCss, /\.index-segment-active\s*{[^}]*var\(--leather-grain\)[^}]*box-shadow: inset 1px 3px 5px/);
    assert.match(journalCss, /\.index-segment:is\(:active, \[data-touch-press\]\):not\(\.index-segment-active\)\s*{ transform: translateY\(var\(--press-depth\)\);/);
});

test('按钮按程、清除按钮占位、上下展开方向和减少动态效果保持一致', () => {
    assert.match(journalCss, /:is\(:active, \[data-touch-press\]\):where\(:not\(:disabled\)\)\s*{[^}]*transition-duration: var\(--press-duration\);[^}]*box-shadow: inset/);
    assert.match(journalCss, /\.journal-spine :is\(\.brand-lockup, \.chapter-tab, \.spine-avatar\):is\(:active, \[data-touch-press\]\)\s*{[^}]*filter: brightness\(\.86\);[^}]*transition-duration: var\(--chapter-switch-duration, var\(--press-duration\)\);/);
    assert.match(journalCss, /button\.entry-neighbor:hover\s*{\s*background: #fff9e455;[\s\S]*button\.entry-neighbor:is\(:active, \[data-touch-press\]\)\s*{[^}]*background-color: #bd905328;/);
    assert.match(journalCss, /\.paper-button:disabled\s*{[^}]*color: #6b5947;[^}]*transition: none;/);
    assert.match(journalCss, /\.search-field \{ padding-right: 42px; \}/);
    assert.match(journalCss, /\.search-clear\s*{[^}]*position: absolute;[^}]*width: 44px;[^}]*height: 44px;/);
    assert.match(journalCss, /\.record-editor-autocomplete-menu\s*{[^}]*transform-origin: top center;[^}]*display 140ms allow-discrete/);
    assert.match(journalCss, /\.is-open-upward > :is\(\.custom-select-menu, \.record-editor-autocomplete-menu\) { transform-origin: bottom center; }/);
    assert.match(journalCss, /@starting-style\s*{\s*:is\(\.custom-select-menu, \.record-editor-autocomplete-menu\):not\(\[hidden\]\) { opacity: 0; scale: 1 \.975; }/);
    assert.match(journalCss, /@media \(prefers-reduced-motion: reduce\)\s*{\s*\.custom-select-menu, \.record-editor-autocomplete-menu { transition: none !important; scale: none !important;/);
    assert.match(recordEditorJs, /function showAutocomplete\(input\)[\s\S]*?updateCustomSelectPlacement\(wrapper\);/);
});

test('记录特征标签扣除按钮阴影后上边距略大于下边距', () => {
    assert.match(journalCss, /\.index-filter-section > \.field-label\s*{\s*margin:\s*7px 0 -2px;/);
    assert.match(journalCss, /\.index-filter-section > h3 \+ \.field-label\s*{\s*margin-top:\s*0;/);
});

test('记录卡片回形针具备前后遮挡关系', () => {
    assert.match(appJs, /class="record-paperclip record-paperclip-back" aria-hidden="true"/);
    assert.match(appJs, /class="record-paperclip record-paperclip-front" aria-hidden="true"/);
    assert.match(journalCss, /\.ledger-entry\s*{[\s\S]*--clip-svg: url\("data:image\/svg\+xml,[\s\S]*%3Cpath/);
    assert.match(journalCss, /\.record-paperclip\s*{[\s\S]*background: var\(--clip-svg\) center \/ contain no-repeat;[\s\S]*filter: drop-shadow/);
    assert.match(journalCss, /\.record-paperclip-back\s*{[^}]*z-index: 1;[^}]*clip-path: polygon\(0 22%, 32% 22%, 32% 60%, 100% 60%, 100% 100%, 0 100%\);/);
    assert.match(journalCss, /\.record-paperclip-front\s*{[^}]*z-index: 4;[^}]*clip-path: polygon\(0 0, 100% 0, 100% 60%, 32% 60%, 32% 23%, 0 23%\);/);
    assert.match(journalCss, /viewBox='0 0 30 54'[^;]*V12a9 9 0 0 1 18 0/);
    assert.match(journalCss, /\.record-paperclip\s*{[^}]*transform-origin: 20% 22\.2222%;[^}]*translate\(-20%, -22\.2222%\)/);
    assert.match(journalCss, /\.clipped-date\s*{[^}]*position: relative;[^}]*display: grid;/);
    assert.match(journalCss, /\.entry-date-chip\s*{[\s\S]*z-index: 2;/);
    assert.doesNotMatch(journalCss, /linear-gradient\(var\(--clip-metal\), var\(--clip-metal\)\)/);
    assert.match(journalCss, /\.ledger-entry:focus-visible \.record-paperclip\s*\{ opacity: 1; \}/);
    assert.match(journalCss, /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.ledger-view-option:hover\s*\{[^}]*\}\s*\.ledger-entry:hover \.record-paperclip\s*\{ opacity: 1; \}/);
    assert.doesNotMatch(journalCss, /\.place-records \.ledger-entry::before\s*{[\s\S]*top:/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.record-paperclip\s*{[\s\S]*width: 21px;[\s\S]*height: 38px;/);
});

test('移动端编辑器隐藏草稿暂存提示', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\.record-editor-footer > \.record-editor-note\s*{\s*display: none;/);
});

test('旅行概览渲染新增的可靠统计', () => {
    for (const label of ['复访地点', '覆盖最广', '活跃年份', '活跃月份', '最长记录间隔']) {
        assert.match(appJs, new RegExp(label));
    }
    assert.doesNotMatch(appJs, /复访率|repeatRate/);
    assert.match(appJs, /\$\{overviewAnalytics\.activeMonthCount\} \/ \$\{overviewAnalytics\.activeMonthCapacity\}/);
    assert.match(appJs, /renderRepeatLocationInsights\(travelModel\.repeatLocations\)/);
    assert.match(appJs, /renderBroadAdminAreaInsight\(broadestAdminArea\)/);
    assert.match(appJs, /function getBroadestAdminArea/);
    assert.doesNotMatch(appJs, /items\.slice\(0,\s*3\)/);
    assert.match(appJs, /overview-insight-list overview-location-list/);
    assert.match(appJs, /overview-insight overview-location-feature/);
    assert.match(appJs, /overview-insight overview-location-secondary/);
    assert.match(appJs, /overview-insight overview-repeat-location/);
    assert.match(journalCss, /\.overview-location-list\s*{/);
    assert.match(journalCss, /\.overview-location-feature strong,\s*\.overview-location-secondary strong\s*{[^}]*font-size: 20px;/);
    assert.match(journalCss, /\.overview-location-list \.overview-insight\s*{[^}]*grid-template-areas: "title label arrow" "meta meta arrow";/);
    assert.match(journalCss, /\.overview-repeat-location span\s*{[^}]*color: var\(--green\);/);
    assert.match(travelModelJs, /overviewAnalytics: deriveOverviewAnalytics\(entries,\s*todayDate\)/);
    assert.match(travelModelJs, /function deriveTravelModel\(records, todayDate = getTodayDate\(\)\)[\s\S]+const endDate = latestRecord\?\.date > todayDate \? latestRecord\.date : todayDate;[\s\S]+dateRangeLabel: formatDateRange\(firstDate, endDate, 'day'\)/);
});

test('本地服务器以 JavaScript MIME 类型提供 mjs 模块', () => {
    assert.match(httpResponseJs, /case '\.mjs':\s*case '\.js':\s*return 'text\/javascript; charset=utf-8'/);
});

test('切换纸页内容时重置左右页滚动位置', () => {
    assert.match(appJs, /function setPages[\s\S]+refs\.leftPage\.scrollTop = 0;[\s\S]+refs\.rightPage\.scrollTop = 0;/);
});

test('自定义下拉框在点击而非按下时选择，保留移动端滑动能力', () => {
    assert.match(customSelectJs, /menu\.addEventListener\('pointerdown',[\s\S]*?event\.pointerType === 'mouse'[\s\S]*?event\.preventDefault\(\);[\s\S]*?optionPointer = null;[\s\S]*?return;/);
    assert.match(customSelectJs, /menu\.addEventListener\('pointermove',[\s\S]*?pointerMoved\(optionPointer, event\)[\s\S]*?suppressOptionClick = true/);
    assert.match(customSelectJs, /menu\.addEventListener\('pointercancel',[\s\S]*?suppressOptionClick = true/);
    assert.match(customSelectJs, /menu\.addEventListener\('click',[\s\S]*?if \(suppressOptionClick\)[\s\S]*?return;[\s\S]*?selectCustomOption\(wrapper, option\)/);
    assert.match(recordEditorJs, /dialog\.addEventListener\('pointerdown',[\s\S]*?event\.pointerType === 'mouse'[\s\S]*?event\.preventDefault\(\);[\s\S]*?autocompletePointer = null;[\s\S]*?return;/);
    assert.match(recordEditorJs, /dialog\.addEventListener\('pointermove',[\s\S]*?pointerMoved\(autocompletePointer, event\)[\s\S]*?suppressAutocompleteClick = true/);
    assert.match(recordEditorJs, /dialog\.addEventListener\('click', (?:async )?event => \{[\s\S]*?if \(suppressAutocompleteClick\)[\s\S]*?return;[\s\S]*?selectAutocompleteOption/);
    assert.match(recordEditorJs, /input\.focus\(\{ preventScroll: true \}\);\s*closeAutocomplete\(input\);/);
    assert.match(journalCss, /\.custom-select-menu,\s*\.record-editor-autocomplete-menu\s*\{[\s\S]*?overscroll-behavior: contain;[\s\S]*?touch-action: pan-y;[\s\S]*?-webkit-overflow-scrolling: touch;/);
    assert.match(journalCss, /\.custom-select-menu > \[role="option"\],[\s\S]*?white-space: normal;[\s\S]*?overflow-wrap: anywhere;/);
    const appVersion = indexHtml.match(/js\/app\.js\?v=([^"\s]+)/)?.[1];
    const cssVersion = indexHtml.match(/css\/journal\.css\?v=([^"\s]+)/)?.[1];
    assert.ok(appVersion);
    assert.equal(appVersion, packageVersion);
    assert.ok(cssVersion);
    assert.equal(cssVersion, packageVersion);
    assert.match(appJs, /\.\/record-editor\.js\?v=[^']+/);
    assert.match(appJs, /\.\/custom-select\.js\?v=[^']+/);
    assert.match(recordEditorJs, /\.\/custom-select\.js\?v=[^']+/);
});

test('自定义下拉框仅在打开时测量，箭头随弹出方向变化', () => {
    assert.match(customSelectJs, /function getCustomSelectBoundary\(wrapper\)[\s\S]*?overflowY[\s\S]*?return boundary;/);
    assert.match(customSelectJs, /menu\.hidden = false;\s*updateCustomSelectPlacement\(wrapper\);/);
    assert.match(customSelectJs, /classList\.toggle\('is-open-upward', opensUpward\)/);
    assert.match(customSelectJs, /classList\.toggle\('is-open-downward', !opensUpward\)/);
    assert.match(customSelectJs, /document\.addEventListener\('scroll', updateCustomSelectPlacements, \{ passive: true, capture: true \}\)/);
    assert.match(customSelectJs, /window\.addEventListener\('resize', updateCustomSelectPlacements, \{ passive: true \}\)/);
    assert.match(customSelectJs, /menu\.hidden \|\| !trigger\.getClientRects/);
    assert.doesNotMatch(customSelectJs, /menu\.cloneNode/);
    assert.match(journalCss, /\.custom-select\.is-open-downward \.custom-select-chevron\s*\{\s*transform: translateY\(-65%\) rotate\(45deg\);\s*\}/);
    assert.match(journalCss, /\.custom-select\.is-open-upward \.custom-select-chevron\s*\{\s*transform: translateY\(-20%\) rotate\(225deg\);\s*\}/);
    assert.match(journalCss, /\.custom-select\.is-open\.is-open-downward \.custom-select-chevron\s*\{\s*transform: translateY\(-20%\) rotate\(225deg\);\s*\}/);
    assert.match(journalCss, /\.custom-select\.is-open\.is-open-upward \.custom-select-chevron\s*\{\s*transform: translateY\(-65%\) rotate\(45deg\);\s*\}/);
    assert.match(journalCss, /.custom-select\.is-open-upward \.custom-select-menu\s*\{\s*inset: auto 0 calc\(100% \+ 8px\);\s*\}/);
    assert.match(appJs, /class="index-filter-field\$\{visuallyHiddenLabel \? ' index-sort-field' : ''\}"/);
    assert.match(journalEntryCss, /08-custom-select\.css\?v=[^']+/);
    assert.doesNotMatch(journalCss, /\.index-sort-field \.custom-select-chevron\s*\{/);
    assert.doesNotMatch(journalCss, /\.index-filter-section:last-child\s*\{\s*padding-bottom:/);
});

test('编辑器必须先通过 Node 服务口令验证，无效响应不能放行', () => {
    assert.match(appJs, /import \{ createPasswordChangeDialog, createPasswordGate \} from '\.\/record-password\.js\?v=[^']+';/);
    assert.match(appJs, /const requestCreateAuthorization = createPasswordGate\([\s\S]*?capability => openCreateEditor\(null, capability, true\)/);
    assert.doesNotMatch(appJs, /onStatic:/);
    assert.match(appJs, /openRecordEditor = requestCreateAuthorization;/);
    assert.match(recordPasswordJs, /await probeWriterService\(undefined, signal\);\s*if \(signal\.aborted\) return;\s*if \(capability\.authenticated && capability\.token\)/);
    assert.doesNotMatch(recordPasswordJs, /STATIC_READONLY/);
    assert.match(recordPasswordJs, /mode = setupRequired \? 'setup-first' : 'login'/);
    assert.match(recordPasswordJs, /title: '再次输入密码'/);
    assert.match(recordPasswordJs, /await initializeWriterPassword\(password\)/);
    assert.match(recordPasswordJs, /npm run auth:set 重新创建密码配置/);
    assert.match(recordPasswordJs, /showFeedback\(feedback\.message, feedback\)/);
    assert.doesNotMatch(recordPasswordJs, /WRITER_UNREACHABLE[\s\S]*?onStatic/);
    assert.doesNotMatch(writerCapabilityJs, /travel-diary-static-v1/);
    assert.match(writerCapabilityJs, /'WRITER_UNREACHABLE'/);
    assert.match(writerCapabilityJs, /'WRITER_INVALID_RESPONSE'/);
    assert.match(recordPasswordJs, /await options\.verifyPassword\(password, pendingContext\)/);
    assert.match(recordPasswordJs, /await authenticateWriter\(password\)/);
    assert.match(recordPasswordJs, /const PASSWORD_LENGTH = 6/);
    assert.match(recordPasswordJs, /data-password-key/);
    assert.doesNotMatch(recordPasswordJs, /data\/password\.json/);
    assert.match(writerCapabilityJs, /api\/travel-auth/);
    assert.match(journalCss, /\.record-password-keypad\s*{/);
});

test('新增和修改记录使用独立编辑器实例并生成互不重复的控件 ID', () => {
    assert.match(appJs, /const openCreateEditor = createRecordEditor\(handleRecordSaved, getRecords\);/);
    assert.match(appJs, /const openUpdateEditor = createRecordEditor\(handleRecordSaved, getRecords\);/);
    assert.match(appJs, /const requestEditAuthorization = createPasswordGate\(\(capability, record\) => openUpdateEditor\(record, capability, true\),/);
    assert.doesNotMatch(appJs, /pendingEditRecord/);
    assert.match(recordPasswordJs, /await onVerified\(capability, verifiedContext, password\)/);
    assert.match(recordEditorJs, /let recordEditorCount = 0;/);
    assert.match(recordEditorJs, /const editorIndex = \+\+recordEditorCount;/);
    assert.match(recordEditorJs, /const editorId = suffix => `recordEditor\$\{editorIndex\}\$\{suffix\}`;/);
    assert.match(recordEditorJs, /dialog\.setAttribute\('aria-labelledby', editorId\('Title'\)\);/);
});

test('新增记录默认使用中国并允许中国地点双向补全', () => {
    assert.match(recordEditorJs, /const initialInput = editing \? getRecordInput\(record\) : \{ date, country_code: 'CN' \};/);
    assert.match(recordEditorJs, /country\.code === 'CN' \? 'selected'/);
    assert.match(recordEditorJs, /\['country', 'admin_area', 'admin_area_type', 'locality', 'locality_type'/);
    assert.match(recordSuggestionsJs, /const isChina = countryCode === 'CN';/);
    assert.match(recordSuggestionsJs, /findChinaLocality\(resolvedAdminArea, records, chinaLocations\)/);
    assert.match(recordSuggestionsJs, /const resolvedAdminArea = adminArea \|\| \(isChina \?/);
    assert.match(recordSuggestionsJs, /const resolvedLocality = locality \|\| \(isChina \?/);
});

test('切换记录先确认丢弃未保存内容，再验证密码，确认时不立即清空编辑器', () => {
    assert.match(recordEditorJs, /打开另一条记录会清空当前未保存内容，且无法撤销。/);
    assert.match(recordEditorJs, /cancelLabel: '取消'/);
    assert.match(recordEditorJs, /confirmLabel: '继续验证'/);
    assert.match(appJs, /beforePrompt: record => openUpdateEditor\.beforePrompt\(record\)/);
    assert.match(journalCss, /\.feedback-dialog-danger \.feedback-dialog-actions \.feedback-dialog-confirm\s*\{[\s\S]*#a84a39/);
});

test('清空编辑器使用站内确认弹窗并清除全部草稿内容', () => {
    assert.match(recordEditorJs, /import \{ confirmFeedback, showFeedback \} from '\.\/feedback-dialog\.js\?v=[^']+';/);
    assert.match(recordEditorJs, /data-editor-clear>清空编辑器/);
    assert.match(recordEditorJs, /confirmFeedback\('当前编辑器中的表单、正文和待保存图片、视频都会被清除/);
    assert.match(recordEditorJs, /releasePhotoPreviews\(\);\s*uploads = \[\];/);
    assert.match(recordEditorJs, /for \(const key of RECORD_FIELDS\) field\(key\)\.value = ''/);
    assert.match(recordEditorJs, /data-editor-rich[\s\S]*?innerHTML = previewHtml\('', ''\)/);
    assert.match(recordEditorJs, /data-editor-source[\s\S]*?\.value = ''/);
    assert.match(recordEditorJs, /编辑器已清空，可以重新填写内容。/);
    assert.match(journalCss, /dialog\.feedback-dialog\.entry-sheet/);
    assert.match(journalCss, /\.feedback-dialog-confirmation \.feedback-dialog-actions/);
    assert.match(journalCss, /\.feedback-dialog-actions \.feedback-dialog-cancel\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
});

test('运行时提示全部使用站内反馈弹窗而不是浏览器 alert', () => {
    assert.match(appJs, /import \{ confirmFeedback, showFeedback \} from '\.\/feedback-dialog\.js\?v=[^']+';/);
    assert.match(appJs, /\.catch\(error => showFeedback\(error\.message\)\)/);
    assert.doesNotMatch(dataTransferJs, /onStatic: \(\) => setStatus/);
    assert.match(recordPasswordJs, /import \{ showFeedback \} from '\.\/feedback-dialog\.js\?v=[^']+';/);
    assert.match(recordPasswordJs, /void showFeedback\(error\?\.message \|\| copy\.actionError/);
    assert.match(feedbackDialogJs, /dialog\.showModal\(\)/);
    assert.match(feedbackDialogJs, /data-feedback-confirm/);
    assert.doesNotMatch(appJs, /window\.alert\s*\(/);
    assert.doesNotMatch(recordPasswordJs, /window\.alert\s*\(/);
});

test('日记详情通过 Node 服务验证修改与删除', () => {
    assert.match(appJs, /data-action="edit-record"/);
    assert.match(appJs, /data-action="delete-record"/);
    assert.match(appJs, /const requestEditAuthorization = createPasswordGate/);
    assert.match(appJs, /const requestDeleteAuthorization = createPasswordGate/);
    assert.match(appJs, /openDeleteRecord = requestDeleteAuthorization;/);
    assert.match(appJs, /createRecordDeleteDialog\(\)/);
    assert.match(appJs, /beforePrompt: record => recordDeleteDialog\.confirm\(record\)/);
    assert.match(appJs, /deleteTravelRecord\(record, capability\)/);
    assert.doesNotMatch(appJs, /window\.confirm\(`确定删除旅行记录/);
    assert.doesNotMatch(appJs, /window\.alert\(`已删除旅行记录/);
    assert.match(appJs, /capability\.methods\.has\('DELETE'\)/);
    assert.match(appJs, /服务器写入服务版本过旧，请更新或重新启动服务后再删除记录。/);
    assert.match(recordDeleteDialogJs, /dialog\.className = 'record-delete-dialog entry-sheet'/);
    assert.match(recordDeleteDialogJs, /dialog\.showModal\(\)/);
    assert.match(recordDeleteDialogJs, /暂不删除/);
    assert.match(recordDeleteDialogJs, /确认删除/);
    assert.doesNotMatch(recordDeleteDialogJs, /window\.(?:alert|confirm)\(/);
    assert.match(recordEditorJs, /method: editingRecord \? 'PUT' : 'POST'/);
    assert.match(recordEditorJs, /editingRecord && !writerMethods\.has\('PUT'\)/);
    assert.match(recordEditorJs, /服务器写入服务版本过旧，请更新或重新启动服务后再修改记录。/);
    assert.doesNotMatch(appJs, /window\.location\.hostname/);
    assert.doesNotMatch(recordEditorJs, /window\.location\.hostname/);
    assert.match(recordEditorJs, /getRecordInput\(record\)/);
    assert.match(recordStoreJs, /if \(req\.method === 'PUT'\)/);
    assert.match(recordStoreJs, /if \(req\.method === 'DELETE'\)/);
    assert.match(journalCss, /\.sheet-record-actions\s*{/);
    assert.match(journalCss, /dialog\.record-delete-dialog\.entry-sheet/);
    assert.match(journalCss, /\.record-delete-dialog-actions\s*{/);
    assert.match(journalCss, /\.data-import-success-actions \.data-import-success-close,\s*\.record-delete-dialog-success \.record-delete-dialog-close\s*{/);
});

test('Markdown 源码高亮层与输入层使用相同字形和滚动槽', () => {
    assert.match(journalCss, /\.record-editor-source-layer pre,\s*\.record-editor-source-layer textarea\s*{[\s\S]*font-weight: 400;[\s\S]*font-synthesis: none;[\s\S]*scrollbar-width: thin;[\s\S]*scrollbar-gutter: stable;/);
    assert.doesNotMatch(journalCss, /\.record-editor-source-layer \.md-(?:marker|fence|heading)[^{]*\{[^}]*font-weight:\s*700/);
    assert.match(journalCss, /\.record-editor-workbench \.record-editor-preview,\s*\.record-editor-source-layer pre,\s*\.record-editor-source-layer textarea\s*\{[^}]*font: var\(--editor-font-size\)\/1\.8 var\(--font-code\);[^}]*letter-spacing: normal;[^}]*scrollbar-gutter: stable;[^}]*tab-size: 4;/);
    assert.match(journalCss, /\.record-editor-workbench \{ --editor-font-size: 16px; \}/);
    assert.match(journalCss, /@media \(forced-colors: active\)\s*\{\s*\.record-editor-source-layer pre \{ visibility: hidden; \}/);
});

test('记录选择和差异展开始终为选中竖线和键盘焦点留出空间', () => {
    assert.match(journalCss, /\[data-record-transfer-list\] > li > :is\(label, \.record-transfer-entry-row, \.record-diff\) \{ padding-inline: 12px 8px;/);
    const selected = journalCss.match(/\[data-record-transfer-list\] > li:has\([^{]+\{([^}]+)\}/)[1];
    assert.match(selected, /inset 3px 0 var\(--stamp\)/);
    assert.doesNotMatch(selected, /padding|margin|border/);
});

test('回收站目录线和展开的文件预览按同一深度缩进', () => {
    assert.match(journalCss, /\.recycle-tree \{ --recycle-indent: calc\(var\(--recycle-depth\) \* 16px\)/);
    assert.match(journalCss, /@media \(max-width: 480px\) \{[^@]*\.recycle-tree \{ --recycle-indent: calc\(var\(--recycle-depth\) \* 12px\)/);
    assert.match(journalCss, /li::before \{[^}]*inset-inline-start: calc\(var\(--recycle-indent\) - 2px\)/);
    assert.match(journalCss, /\.recycle-file > \.content-file-preview > \.content-file-body \{ margin-inline-start: max\(26px, calc\(var\(--recycle-indent\) \+ 10px\)\)/);
});

test('全部数据和记录备份导出仅通过认证 API', () => {
    assert.match(appJs, /<button[^>]*type="button"[^>]*data-action="export-all-data"/);
    assert.match(appJs, /const requestDataExportAuthorization = createPasswordGate/);
    assert.match(appJs, /dataTransfer\.exportAll\(`travel-diary-data-\$\{getTodayDate\(\)\}\.zip`, capability\)/);
    assert.match(appJs, /data-action="export-all-data"[^}]+event\.preventDefault\(\);[^}]+openDataExport\(\)/s);
    assert.doesNotMatch(dataTransferJs + recordTransferJs, /static-backup|downloadStaticBackup|staticExport/);
    assert.doesNotMatch(appJs, /catch \{\s*return dataTransfer\.exportAll/);
    assert.match(dataTransferJs, /api\/travel-data/);
    assert.match(dataTransferJs, /detectWriterCapability\(\)/);
    assert.doesNotMatch(dataTransferJs, /new URL\('travel-diary-data\.zip'/);
    assert.match(dataTransferJs, /downloadWithProgress\(await getExportHref\(capability\), downloadName, progress, \{ responseTimeout:/);
    assert.doesNotMatch(dataTransferJs, /createObjectURL|new Blob|\.exportAll\(/);
    assert.doesNotMatch(dataTransferJs, /window\.location\.hostname|isLocalWriterHost/);
});

test('全部数据导入使用站内确认对话框而不是浏览器 confirm', () => {
    assert.doesNotMatch(dataTransferJs, /window\.confirm|\bconfirm\(/);
    assert.match(dataTransferJs, /dialog\.className = 'data-import-confirm entry-sheet'/);
    assert.match(dataTransferJs, /dialog\.showModal\(\)/);
    assert.match(dataTransferJs, /网站访问密码将恢复为备份时的密码/);
    assert.match(dataTransferJs, /data-import-cancel/);
    assert.match(dataTransferJs, /data-import-confirm/);
    assert.match(dataTransferJs, /await confirmImport\(file\)/);
    assert.match(journalCss, /dialog\.data-import-confirm\.entry-sheet/);
    assert.match(journalCss, /\.data-import-confirm-actions\s*{/);
});

test('全部数据导入成功后使用站内结果弹窗而不是状态文字', () => {
    assert.match(dataTransferJs, /successDialog\.className = 'data-import-success entry-sheet'/);
    assert.match(dataTransferJs, /<h2 id="dataImportSuccessTitle">导入成功<\/h2>/);
    assert.match(dataTransferJs, /await onImported\(\);[\s\S]*setStatus\(''\);\s*showImportSuccess\(importSuccessMessage\(result\)\);/);
    assert.match(dataTransferJs, /successDialog\.showModal\(\)/);
    assert.match(dataTransferJs, /data-import-success-close/);
    assert.doesNotMatch(dataTransferJs, /已导入 \$\{result\.files\} 个文件/);
    assert.match(journalCss, /dialog\.data-import-success\.entry-sheet/);
    assert.match(journalCss, /\.data-import-success-seal\s*{/);
    assert.match(journalCss, /\.data-import-success-actions\s*{/);
});

test('全部数据导入分别提交当前密码和备份密码，由服务端校验后恢复认证配置', () => {
    assert.match(dataTransferJs, /输入备份时的密码/);
    assert.match(dataTransferJs, /X-Travel-Current-Password/);
    assert.match(dataTransferJs, /X-Travel-Backup-Password/);
    assert.match(dataApiJs, /receiveArchive\(root, req, MAXIMUM_ARCHIVE_BYTES\)/);
    assert.match(authJs, /algorithm: 'scrypt'/);
    assert.match(authJs, /PASSWORD_LENGTH = 6/);
});

test('拿起书本限定在桌面按需启用，合书时脊面仍贯穿书高，不依赖展开后的折槽变量', () => {
    assert.match(indexHtml, /id="bookViewLock" hidden aria-controls="appShell" aria-pressed="false"/);
    assert.match(indexHtml, /<span>拿起书本<\/span>/);
    assert.doesNotMatch(indexHtml, /book-view\.mjs/);
    assert.match(appJs, /matchMedia\('\(min-width: 761px\) and \(hover: hover\) and \(pointer: fine\)'\)/);
    assert.match(journalCss, /\.binding-joint\s*\{[^}]*position: absolute;\s*inset: 0 auto 0 0;/);
    assert.match(journalCss, /\.notebook > \.binding-volume \.binding-joint\s*\{ left: calc\(50% - var\(--board-gap\)\)/);
    assert.match(journalCss, /\.closed-book-depth \.binding-joint\s*\{[^}]*transform: rotateY\(90deg\)/);
    assert.match(journalCss, /\.binding-title\s*\{[^}]*writing-mode: vertical-rl;/);
});

test('开合时整书投影落在桌面，不能随书芯盖住布签和扣座', () => {
    assert.doesNotMatch(journalCss, /\.book-transition-volume\b[^{]*\{[^}]*box-shadow:/);
    assert.match(journalCss, /\.book-transition-scene::before,[^{]*\{[^}]*--cast-offset:/);
    assert.match(journalCss, /\.closed-book-depth,\s*\.book-transition-scene::before\s*\{[^}]*--cast-height: calc\(var\(--case-height\) \* var\(--case-gauge\)\);[^}]*box-shadow:[^;]*var\(--cast-offset\)/);
    assert.match(journalCss, /\.book-transition-scene::before\s*\{[^}]*content: "";[^}]*transform: translateZ\(calc\(-1 \* var\(--cast-height\)\)\)/);
});

test('平放和拿起共用圆角扣座，横轴穿过中面，背面缝片固定在后封', () => {
    assert.match(journalCss, /\.book-transition-mount::before,\s*\.binding-seat\s*\{\s*transform: translateZ\(calc\(-1 \* var\(--strap-depth\)\)\)/);
    assert.match(journalCss, /\.book-transition-mount::before,\s*\.binding-seat::before\s*\{[^}]*border-radius: 0 65% 65% 0 \/ 0 27% 27% 0;[^}]*var\(--leather-grain\)/);
    assert.match(journalCss, /\.closed-book-depth::before,\s*\.book-transition-mount::before\s*\{[^}]*width: calc\(var\(--seat-width\) \+ 1px\)/);
    assert.match(journalCss, /\.binding-seat\s*\{[^}]*width: var\(--seat-width\);/);
    assert.match(journalCss, /\.binding-axle\s*\{[^}]*top: 25%;[^}]*translateZ\(calc\(-\.5 \* var\(--strap-depth\)\)\) rotateX\(-90deg\)/);
    assert.match(journalCss, /\.binding-barrel::after\s*\{[^}]*transform: translateZ\(var\(--pin-back\)\);/);
    assert.match(journalCss, /\.binding-patch\s*\{[^}]*inset: 0 0 0 auto;[^}]*var\(--snap-offset\)/);
    assert.match(journalCss, /\.binding-patch::after\s*\{[^}]*right: calc\(var\(--seat-width\) \+ var\(--strap-depth\)\);/);
    assert.match(journalCss, /\.book-transition-stem::before\s*\{[^}]*var\(--rivet-offset\) - var\(--rivet-radius\)[^}]*border-radius: 50%;/);
    assert.match(journalCss, /\.binding-stem-back::before\s*\{[^}]*left: var\(--rivet-offset\);[^}]*dashed var\(--stitch\)/);
    assert.match(journalCss, /\.binding-fastener \.book-transition-stem \.binding-rivet\s*\{[^}]*var\(--pivot-brass\)/);
});

test('旋转图集和分条在破边上方共用平放时的中缝，投影在桌面合并后才模糊', async () => {
    const view = await readFile(new URL('../js/book-view.mjs', import.meta.url), 'utf8');
    assert.match(view, /part\(source, 'binding-gutter', 'span'\)/);
    assert.match(view, /part\(strip, 'binding-gutter', 'span'\)\.style\.left = px\(seam\.u - u\)/);
    assert.match(view, /source\.style\.setProperty\('--left-sheet', px\(seam\.u\)\)/);
    assert.match(journalCss, /\.binding-gutter::after,\s*\.book-fold\s*\{[^}]*background: var\(--paper-fold\)/);
    assert.match(journalCss, /\.binding-gutter,\s*\.book-binding::before,/);
    assert.match(journalCss, /\.binding-gutter\s*\{[^}]*z-index: 2;[^}]*inset: 0 auto 0 var\(--left-sheet, 50%\);/);
    assert.match(journalCss, /\.book-binding\s*\{[^}]*inset: 0 auto 0 calc\(var\(--left-sheet\) \+ var\(--turn-shift, 0px\) - var\(--joint-half\)\)/);
    assert.match(journalCss, /@property --turn-shift\s*\{[^}]*inherits: false;[^}]*initial-value: 0px;/);
    assert.match(journalCss, /\.book-binding, \.page-spread::before, \.page-spread::after \{ --turn-shift: inherit; \}/);
    assert.match(journalCss, /\.book-view-penumbra\s*\{[^}]*overflow: clip;[^}]*filter: blur\(/);
    assert.doesNotMatch(journalCss, /\.book-view-desk\s*\{[^}]*backdrop-filter:/);
});

test('书沟内侧平直接合，堵头布沿纸根展开，红织带从纸边露到封板外沿', () => {
    assert.match(journalCss, /--book-left-radius: var\(--outer-arc\) 0 0 var\(--outer-arc\)/);
    assert.match(journalCss, /--book-right-radius: 0 var\(--outer-arc\) var\(--outer-arc\) 0/);
    assert.match(journalCss, /\.binding-gutter,\s*\.book-binding::before\s*\{[^}]*mask-image:/);
    assert.match(journalCss, /\.notebook\s*\{[^}]*--paper-head: 14px;[^}]*--paper-tail: var\(--paper-head\);/);
    assert.match(journalCss, /\.book-endbands\s*\{[^}]*inset-block: calc\(var\(--paper-head\) - var\(--band-lip\)\);/);
    assert.match(journalCss, /\.binding-open \.book-endbands\s*\{[^}]*--band-rise: calc\(\.55 \* var\(--band-lip\)\);[^}]*translate: 0 0 var\(--band-rise\);/);
    assert.match(journalCss, /\.binding-band-edge::before, \.binding-band-edge::after\s*\{[^}]*height: var\(--band-rise\);[^}]*rotateX\(-90deg\)/);
    assert.match(journalCss, /\.binding-band-edge::after \{ top: 100%; \}/);
    assert.match(journalCss, /\.book-endbands::after\s*\{[^}]*width:[^;]*var\(--sewing-span\)[^}]*height:[^;]*var\(--band-lip\)[^}]*var\(--headband-weave\)/);
    assert.match(journalCss, /\.ribbon-fold\s*\{[^}]*min-height: var\(--sheet-tail,/);
    assert.match(bookCoverJs, /scene\.style\.setProperty\('--sheet-tail',/);
});

test('桌面旋转准备期间保留原页，破边遮盖断墨且不占用滚动高度', async () => {
    assert.match(journalCss, /\.journal-shell:not\(\.book-inspecting\) \.book-view-model\s*\{ visibility: hidden; \}/);
    assert.match(journalCss, /\.book-inspecting > :is\(\.journal-stage, \.journal-spine\)\s*\{[^}]*translate: 0 0 var\(--view-peak\);\s*opacity: 0;/);
    assert.match(journalCss, /\.binding-spread-base\s*\{[^}]*transform: translateZ\(1px\);/, '整幅双页应在纸带最高点前方');
    assert.doesNotMatch(journalCss, /--trim\b|\.paper-page:is\(\.paper-page-left, \.paper-page-right\)\s*\{[^}]*border-block:/);
    assert.match(journalCss, /padding-block: var\(--page-top, 66px\) var\(--page-bottom, 36px\);/);
    const edge = await readFile(new URL('../assets/textures/paper-worn-edge.svg', import.meta.url), 'utf8');
    assert.equal(edge.match(/<use href="#fray"/g).length, 4);
    assert.match(edge, /fill="url\(#pulp\)"/);
    assert.match(journalCss, /border-image-slice: 12;[^}]*border-image-repeat: stretch round;/);
    assert.match(journalCss, /\.closed-book-depth \.binding-paper :is\(\.binding-head, \.binding-tail\)::after\s*\{[^}]*width: var\(--band-lip\);[^}]*repeating-linear-gradient/);
    assert.match(journalCss, /\.binding-lining > \.binding-right\s*\{[^}]*var\(--leather-grain\)/);
    assert.match(journalCss, /\.binding-fold\s*\{\s*background: var\(--leather-grain\), var\(--fold-tone\);/);
});

test('栗棕皮脊沿用封皮素纹，藏线织带留在纸芯后，封板三面共用坐标', () => {
    assert.match(journalCss, /\.ribbon-weave\s*{[^}]*--weave-inset: min\(-1px, -\.029em\);/);
    assert.match(journalCss, /\.ribbon-weave::before\s*{[^}]*inset: var\(--weave-inset\) 0;/);
    assert.match(journalCss, /\.ribbon-weave:last-child::before\s*{ bottom: 0; }/);
    assert.match(journalCss, /\.ribbon-weave:last-child\s*{[^}]*polygon\(0 var\(--weave-inset\), 100% var\(--weave-inset\), 100% 100%, 50% 46%, 0 100%\)/);
    assert.match(indexHtml, /class="book-page-stack book-page-stack-left"[\s\S]*class="book-page-stack book-page-stack-right"[\s\S]*id="pageSpread"/);
    assert.match(indexHtml, /id="pageSpread"[\s\S]*id="rightPage"[\s\S]*class="book-binding" aria-hidden="true">\s*<span class="book-fold"><\/span>\s*<\/span>/);
    assert.match(journalCss, /\.book-binding\s*\{[^}]*z-index: 4;/);
    assert.match(journalCss, /\.book-turn-projection\s*\{[^}]*z-index: 100;/);
    assert.match(journalCss, /\.turn-forward \.book-curl-front \.book-curl-surface,\s*\.turn-back \.book-curl-back \.book-curl-surface\s*\{[^}]*clip-path: inset\(0 0 0 max\(0px, var\(--joint-half\) \+ var\(--curl-inset\)\)\)/);
    assert.match(journalCss, /\.turn-back \.book-curl-front \.book-curl-surface,\s*\.turn-forward \.book-curl-back \.book-curl-surface\s*\{[^}]*clip-path: inset\(0 max\(0px, 100% - var\(--curl-inset\) - var\(--curl-page-width\) \+ var\(--joint-half\)\) 0 0\)/);
    assert.match(indexHtml, /class="closed-book-spine" aria-hidden="true"><i><\/i><\/span>/);
    assert.match(indexHtml, /class="closed-book-title">旅行笔记<\/span>/);
    assert.match(journalCss, /\.book-backboard::before\s*\{[^}]*var\(--case-round\)/);
    assert.match(journalCss, /\.book-transition-back,\s*\.book-transition-board > \.book-transition-cover,[^}]*backface-visibility: hidden/);
    assert.match(indexHtml, /class="book-spine-lining" aria-hidden="true">\s*<span class="book-endbands"><\/span>\s*<\/span>\s*<div class="book-page-stack book-page-stack-left"/);
    assert.match(journalCss, /\.book-spine-lining\s*\{[^}]*inset-block: 0;[^}]*var\(--leather-grain\)/);
    assert.match(journalCss, /\.book-fold\s*\{[^}]*background: var\(--paper-fold\)/);
    assert.match(journalCss, /\.book-endbands::before\s*\{\s*top: 0;/);
    assert.match(journalCss, /\.book-endbands::after\s*\{\s*bottom: 0;[^}]*transform: scaleY\(-1\)/);
    assert.match(bookCoverJs, /shell\.append\(\.\.\.lining\.querySelectorAll\('\.book-corner-hardware'\), lining\.querySelector\('\.book-spine-lining'\)\.cloneNode\(false\)\)/);
    assert.match(bookCoverJs, /parts\.pageStack = lining\.querySelector\('\.book-page-stack-left'\)/);
    assert.match(journalCss, /\.book-transition-lining \.book-spine-lining\s*\{[^}]*background: transparent;[^}]*box-shadow: none;/);
    assert.match(journalCss, /\.book-transition-scene > \.book-ribbon > \.ribbon-cast \{ translate: 0 0 -\.25px; \}/);
    assert.match(bookCoverJs, /edge\.append\(layer\('corner'\), layer\('corner'\)\)/);
    assert.match(journalCss, /\.closed-book-cover\s*\{[^}]*aspect-ratio: 71 \/ 100;[^}]*var\(--cover-leather\) right center \/ auto 100% no-repeat/);
    assert.match(journalCss, /\.closed-book-spine i::before\s*\{[^}]*border-image: var\(--cover-leather\)/);
    assert.match(journalCss, /\.book-endbands::after\s*\{[^}]*repeating-linear-gradient/);
    assert.match(bookCoverJs, /board\.append\(cover, edge, back\);\s*leaf\.append\(board\)/);
    assert.match(bookCoverJs, /setProperty\('--board-depth', px\(motion.thickness\)\)/);
    assert.match(bookCoverJs, /setProperty\('--sheet-block', px\(motion.stack\)\)/);
    assert.match(appJs, /waitForPageTurnAssets\(\[refs\.leftPage, refs\.rightPage, cover, backdrop\]/);
    assert.match(journalCss, /\.book-transition-edge\s*\{[^}]*width: calc\(var\(--board-depth\) \+ var\(--sheet-block\)\);[^}]*rotateY\(-90deg\)[^}]*preserve-3d/);
    assert.match(journalCss, /\.book-transition-back\s*\{[^}]*translateZ\(calc\(-1 \* \(var\(--board-depth\) \+ var\(--sheet-block\)\)\)\) rotateY\(180deg\)/);
    assert.match(journalCss, /\.book-transition-board > \.book-transition-cover,\s*\.book-transition-label\s*\{[^}]*backface-visibility: hidden;/);
    assert.doesNotMatch(journalCss, /--block-shadow/);
});

test('纸带沿用整页的左右弧度和上下裁口，折返的相纸不再显影', () => {
    assert.match(journalCss, /:is\(\.page-spread, \.book-curl-surface\) > \.paper-page-left\s*\{ border-radius: var\(--book-left-radius\)/);
    assert.match(journalCss, /:is\(\.page-spread, \.book-curl-surface\) > \.paper-page-right\s*\{ border-radius: var\(--book-right-radius\)/);
    assert.doesNotMatch(journalCss, /\.book-curl-surface > \.paper-page\.book-page-copy\s*\{[^}]*border-radius: 0/);
    assert.match(journalCss, /\.turn-back \.book-curl-front \.book-curl-surface::after,\s*\.turn-forward \.book-curl-back \.book-curl-surface::after\s*\{[^}]*clip-path: inset\(0 round var\(--book-left-radius\)\)/);
    assert.match(journalCss, /\.page-spread::after,\s*\.book-curl-surface::after\s*\{[^}]*clip-path: inset\(0 round var\(--book-right-radius\)\)/);
    assert.match(journalCss, /\.binding-gutter,\s*\.book-binding::before\s*\{[^}]*mask-image: linear-gradient\(transparent,[^}]*transparent\)/);
    assert.match(journalCss, /\.photo-sleeve-preview \.is-media-ready:not\(\.is-media-restored\) > img\s*\{ animation: photo-develop/);
});

test('扉页的两枚铜角按相纸宽度缩放，只旋转右下铜片，铆钉保持相同光向', () => {
    assert.match(journalCss, /\.preface-photo-corner\s*\{[^}]*width: clamp\(26px, 20%, 34px\);[^}]*pointer-events: none/);
    assert.match(journalCss, /\.preface-photo-corner::after\s*\{[^}]*background: var\(--brass-rivet\)/);
    assert.match(journalCss, /\.preface-photo-corner-right::before\s*\{ transform: rotate\(180deg\)/);
    assert.doesNotMatch(journalCss, /\.preface-photo-corner-right\s*\{[^}]*transform:/);
});

test('翻页准备保留平页的破边和中缝，纸带正反面沿各自装订边取半幅阴影', () => {
    assert.match(journalCss, /\.book-binding::before,\s*\.book-curl-surface::after\s*\{[^}]*var\(--binding-anchor, center\)[^}]*var\(--paper-shoulder, none\)/);
    assert.match(journalCss, /\.page-spread::before,\s*\.turn-back \.book-curl-front \.book-curl-surface::after,\s*\.turn-forward \.book-curl-back \.book-curl-surface::after\s*\{[^}]*--binding-side: right;/);
    assert.match(journalCss, /\.page-spread::after,\s*\.book-curl-surface::after\s*\{[^}]*--binding-side: left;/);
    assert.match(journalCss, /\.book-curl-surface::after\s*\{[^}]*--binding-anchor: var\(--binding-side\) calc\(-1 \* var\(--binding-half\)\) top;/);
    assert.doesNotMatch(journalCss, /\.(?:book-turn-starting|book-turn-resting)\s*\{[^}]*border-image-source:\s*url/);
    assert.equal(journalCss.match(/paper-worn-edge\.svg/g).length, 1, '平放副本沿用外层的破边，不重复绘制');
    assert.doesNotMatch(journalCss, /\.book-curl-surface > \.paper-page\.book-page-copy\s*\{[^}]*box-shadow: none/);
});

test('首页封面使用轻量过渡，日记详情与篇章导航仍进入整书翻页', () => {
    assert.match(indexHtml, /id="closedBookCover"[\s\S]*data-action="open-book"/);
    assert.doesNotMatch(indexHtml, /id="sheetRoot"/);
    assert.match(appJs, /function renderCover\(\)\s*\{[\s\S]*setPages\('', ''\);/);
    assert.match(appJs, /function renderEntryRoute[\s\S]*entry-book-index[\s\S]*entry-book-article/);
    assert.match(appJs, /data-action="entry-prev"[\s\S]*data-action="entry-next"/);
    assert.match(appJs, /function getPageCurlStripCount[\s\S]*return 12;[\s\S]*return width < 520 \? 18 : 24;/);
    assert.match(journalCss, /body\[data-route="cover"\] \.closed-book-cover\s*\{\s*display: block;/);
    assert.match(journalCss, /\.book-transition-overlay\s*\{[^}]*position: fixed;[^}]*inset: 0;/);
    assert.match(bookModelJs, /const distance = Math\.max\(1800, 6 \* Math\.max\(cover\.height, target\.height\)\)/);
    assert.match(bookCoverJs, /perspective\(\$\{px\(perspective\)\}\) scale3d/);
    assert.match(appJs, /BOOK_COVER_TURN_MS[\s\S]*mountCoverPages\([\s\S]*parts\[part\]\.animate\(frames, timing\)/);
    assert.match(bookCoverJs, /lining\.classList\.add\('book-transition-lining'\)/);
    assert.match(journalCss, /\.book-transition-leaf[\s\S]*transform-origin: left center;[\s\S]*\.book-transition-cast-shadow/);
    assert.doesNotMatch(bookCoverJs, /frames\.scene\.push\(\{[^;]+opacity:/);
    assert.doesNotMatch(appJs, /(?:backdrop|overlay)\.animate\(/);
    assert.match(bookCoverJs, /frames\.leaf\.push\(\{ offset, transform: [^\n]+rotateY\(\$\{radians\(-angle\)\}\)/);
    assert.match(bookModelJs, /const goal = closing \? 0 : PI;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.entry-book-index/);
    assert.match(journalCss, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*body\[data-route='cover'\] \.closed-book-cover:is\(:active, \[data-touch-press\]\) \.closed-book-clasp\s*\{\s*transform: translateY\(var\(--press-depth\)\)/);
    assert.match(journalCss, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*body\[data-route='cover'\] \.closed-book-cover:is\(:active, \[data-touch-press\]\)\s*\{\s*outline:/);
    assert.match(journalCss, /\.closed-book-cover\s*\{[^}]*touch-action: pan-y pinch-zoom;[^}]*user-select: none;/);
    assert.match(journalCss, /\.brand-lockup\s*\{[^}]*touch-action: pan-y pinch-zoom;/);
    assert.match(indexHtml, /class="brand-lockup" href="#cover" draggable="false"/);
});

test('个人主页可验证当前密码并在新密码确认满六位后自动提交换密', () => {
    assert.match(appJs, /data-action="change-password"/);
    assert.match(appJs, /const showPasswordChange = createPasswordChangeDialog/);
    assert.match(appJs, /openPasswordChange = createPasswordGate/);
    assert.match(appJs, /请先输入当前的 6 位数字密码/);
    assert.match(recordPasswordJs, /export function createPasswordChangeDialog/);
    assert.match(recordPasswordJs, /输入到第 6 位后将自动提交修改/);
    assert.match(recordPasswordJs, /if \(enteredPassword\.length === PASSWORD_LENGTH\) void submit\(\);/);
    assert.match(writerCapabilityJs, /export async function changeWriterPassword/);
    assert.match(writerCapabilityJs, /method: 'PUT'/);
    assert.match(writerAuthJs, /new密码不能与当前密码相同|新密码不能与当前密码相同/);
    assert.match(writerAuthJs, /await replaceAuthConfig\(root, password, authorize\)/);
    assert.match(writerAuthJs, /sessions\.clear\(\);/);
    assert.match(journalCss, /\.archive-access-security \.paper-button\s*{/);
});

test('个人主页提供经二次确认和密码验证保护的全部数据清空功能', () => {
    assert.match(appJs, /data-action="clear-all-data"/);
    assert.match(appJs, /const result = await dataTransfer\.clearAll\(capability\)/);
    assert.match(appJs, /beforePrompt: \(\) => confirmFeedback\(/);
    assert.match(appJs, /移入回收站，可以恢复/);
    assert.match(appJs, /访问密码会保留/);
    assert.match(dataTransferJs, /method: 'DELETE'/);
    assert.match(dataTransferJs, /result\.cleared/);
    assert.match(dataApiJs, /if \(req\.method === 'DELETE'\) \{\s*const result = await clearTravelData\(root, authorize\)/);
    assert.match(journalCss, /\.archive-danger-zone \.archive-data-clear\s*{/);
});

test('全部数据导入先建立服务端会话并提交双重写入凭据', () => {
    assert.match(dataTransferJs, /createPasswordGate\(chooseImportWithAuthorization/);
    assert.match(dataTransferJs, /此网站现在使用的 6 位数字访问密码，然后选择备份/);
    assert.match(dataTransferJs, /X-Travel-Token/);
    assert.match(dataTransferJs, /credentials: 'same-origin'/);
    assert.match(writerAuthJs, /travel_session/);
    assert.match(writerAuthJs, /HttpOnly; SameSite=Strict/);
});

test('日记详情作为书内页渲染且返回时恢复路线档案滚动位置', () => {
    assert.match(appJs, /function rememberReadingContext\(\)[\s\S]*left: refs\.leftPage\?\.scrollTop \|\| 0,[\s\S]*right: refs\.rightPage\?\.scrollTop \|\| 0,[\s\S]*windowY: window\.scrollY/);
    assert.match(appJs, /function renderEntryRoute[\s\S]*setPages\([\s\S]*entry-book-index[\s\S]*entry-book-article/);
    assert.doesNotMatch(appJs, /function renderEntryRoute[\s\S]{0,1200}openEntrySheet\(record\)/);
    assert.match(appJs, /const shouldRestoreReadingScroll = isReturningToReadingBackground\(previousRoute, route\);[\s\S]*if \(shouldRestoreReadingScroll\) \{[\s\S]*restoreReadingScrollPosition\(\);/);
    assert.match(appJs, /function restoreReadingScrollPosition\(position = lastReadingScrollPosition\)[\s\S]*refs\.leftPage\.scrollTop = position\.left;[\s\S]*refs\.rightPage\.scrollTop = position\.right;[\s\S]*window\.scrollTo\(\{ top: position\.windowY, behavior: 'instant' \}\);/);
});

test('每篇日记按最早行程起显示编号但不暴露 trip_id', () => {
    assert.match(appJs, /import \{ countDistinctVisits, getVisitKey \} from '\.\/visits\.mjs\?v=[^']+';/);
    assert.match(travelModelJs, /import \{ getVisitKey, groupVisitRecords \} from '\.\/visits\.mjs\?v=[^']+';/);
    assert.match(travelModelJs, /const recordsByTrip = groupVisitRecords\(ordered\);/);
    assert.match(travelModelJs, /entry\.tripRecordCount = group\.length;\s*entry\.tripGroupLabel = String\(index \+ 1\);/);
    assert.match(appJs, /function renderTripGroupHint\(record,[\s\S]*if \(!label\)[\s\S]*const variant = Math\.max\(0,[\s\S]*class="trip-stamp trip-variant-\$\{variant\}"[\s\S]*>行程 \$\{escapeHtml\(label\)\}<\/a>/);
    assert.match(appJs, /class="entry-book-location"[\s\S]*renderTripGroupHint\(record\)/);
    assert.match(appJs, /class="entry-tags"[\s\S]*renderTripGroupHint\(record\)/);
    assert.doesNotMatch(appJs, /escapeHtml\(record\.(?:trip_id|tripId)\)/);
    assert.match(journalCss, /\.trip-stamp\s*{[\s\S]*min-width: 54px;[\s\S]*height: 26px;[\s\S]*border-radius: 999px;[\s\S]*background: var\(--trip-color\);/);
    assert.match(journalCss, /\.entry-tags \.trip-stamp\s*{[\s\S]*margin-left: auto;/);
    assert.match(journalCss, /\.trip-variant-0 \{ --trip-color: #[0-9a-f]{6}; \}[\s\S]*\.trip-variant-7 \{ --trip-color: #[0-9a-f]{6}; \}/i);
    assert.doesNotMatch(journalCss, /\.entry-sheet\.trip-grouped|repeating-linear-gradient\(135deg, var\(--trip-accent\)/);
});

test('窄屏将索引夹层和旅行概览放入弹出层', () => {
    assert.match(appJs, /data-action="open-context-panel"/);
    assert.match(appJs, /data-action="close-context-panel"/);
    assert.match(appJs, /'map-pocket context-panel'/);
    assert.match(appJs, /'dossier-page context-panel'/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.paper-page-right\.context-panel\s*{[\s\S]*position: fixed;[\s\S]*display: none;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.journal-shell\.mobile-context-panel-open \.paper-page-right\.context-panel\s*{[\s\S]*display: grid;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.journal-shell\.mobile-context-panel-open::before/);
    assert.doesNotMatch(journalCss, /data-route="ledger"[^}]+map-pocket[^}]+order: -1/);
    assert.doesNotMatch(journalCss, /data-route="archive"[^}]+dossier-page[^}]+order: -1/);
});

test('关闭移动端夹层前先把焦点移出即将隐藏的右页', () => {
    assert.match(appJs, /function closeMobileContextPanel\(\)\s*{[\s\S]*restoreFocusBeforeHidingContextPanel\(\);[\s\S]*syncMobileContextPanelState\(\);/);
    assert.match(appJs, /function restoreFocusBeforeHidingContextPanel\(\)/);
    assert.match(appJs, /refs\.rightPage\.contains\(document\.activeElement\)/);
    assert.match(appJs, /refs\.rightPage\.toggleAttribute\('inert', !isOpen\);/);
    assert.match(appJs, /if \(supportsMobilePanel\) toggle\.setAttribute\('aria-expanded', String\(isOpen\)\);[\s\S]*toggle\.removeAttribute\('aria-expanded'\)/);
    assert.match(appJs, /toggle\.setAttribute\('aria-controls', supportsMobilePanel \? 'rightPage' : 'ledgerFilters'\)/);
    assert.match(appJs, /function openMobileContextPanel\(\)[\s\S]*syncMobileContextPanelState\(\);[\s\S]*refs\.rightPage\.scrollTop = 0;/);
});

test('移动端夹层忽略导入导出弹窗内冒泡的点击', () => {
    assert.match(appJs, /function isMobileContextPanelDismissTarget\(target\)\s*{[\s\S]*target\.closest\('\.paper-page-right\.context-panel, dialog'\)/);
    assert.match(appJs, /isMobileContextPanelOpen[\s\S]*isMobileContextPanelDismissTarget\(event\.target\)/);
    assert.match(dataTransferJs, /input\.addEventListener\('click', event => \{\s*event\.stopPropagation\(\);\s*\}\);/);
});

test('移动端夹层自身保留纵向触摸滚动能力', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.paper-page-right\.context-panel\s*{[\s\S]*height: calc\(100dvh - var\(--context-panel-inset-top\) - var\(--context-panel-inset-bottom\)\);[\s\S]*max-height: calc\(100dvh - var\(--context-panel-inset-top\) - var\(--context-panel-inset-bottom\)\);[\s\S]*min-height: 0;[\s\S]*overflow-y: auto;[\s\S]*-webkit-overflow-scrolling: touch;[\s\S]*touch-action: pan-y;/);
});

test('移动端夹层打开时锁定页面滚动且不被翻页透视捕获', () => {
    assert.match(appJs, /document\.documentElement\.classList\.toggle\('mobile-context-panel-open', isOpen\);/);
    assert.match(appJs, /function lockMobileContextPageScroll\(\)/);
    assert.match(appJs, /function unlockMobileContextPageScroll\(\)/);
    assert.match(appJs, /document\.body\.style\.position = 'fixed';/);
    assert.match(appJs, /window\.scrollTo\(0, mobileContextScrollY\);/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*html\.mobile-context-panel-open,\s*body\.mobile-context-panel-open\s*{[\s\S]*overflow: hidden;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.journal-shell\.mobile-context-panel-open \.page-spread\s*{[\s\S]*perspective: none;/);
});

test('移动端夹层滚动条轨道可以贴到底部', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.paper-page-right\.context-panel::-webkit-scrollbar-track\s*{[\s\S]*margin: 0;/);
});

test('日记目录筛选夹层在桌面和移动端保留底部滚动缓冲', () => {
    assert.match(journalCss, /\.paper-page-right\.context-panel\s*{[^}]*scroll-padding-block: 76px max\(28px, env\(safe-area-inset-bottom\)\);[^}]*}/);
    assert.match(journalCss, /\.paper-page-right\.context-panel \.ledger-feature-filters\s*{[^}]*padding-bottom: max\(28px, env\(safe-area-inset-bottom\)\);[^}]*}/);
    assert.match(journalCss, /\.paper-page-right\.context-panel \.ledger-feature-filters::after\s*{[^}]*content: "";[^}]*height: max\(36px, env\(safe-area-inset-bottom\)\);[^}]*}/);
});

test('日记目录左页将查找与年份组织为连续目录并保留真实滚动终点', () => {
    assert.match(appJs, /class="ledger-catalog-tools"[\s\S]*class="ledger-browse-row"[\s\S]*class="ledger-year-nav"/);
    assert.doesNotMatch(appJs, /class="result-count"/);
    assert.match(journalCss, /\.ledger-browse-row\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(appJs, /class="ledger-year-divider"[\s\S]*<h2>[\s\S]*<p>\$\{group\.records\.length\} \$\{unit\}<\/p>/);
    assert.match(appJs, /<h3>\$\{escapeHtml\(record\.title\)\}<\/h3>\s*<span class="entry-location">/);
    assert.match(journalCss, /\.ledger-page\s*{[^}]*min-height: max-content;[^}]*padding-bottom: 52px;/);
    assert.match(journalCss, /body\[data-route="ledger"\] \.paper-page-left\s*\{[^}]*scroll-padding-block-end: 52px;/);
    assert.match(journalCss, /\.paper-page\.paper-page-left::-webkit-scrollbar-track,\s*\.paper-page\.paper-page-right::-webkit-scrollbar-track\s*\{ margin: 20px 0; \}/);
    assert.doesNotMatch(journalCss, /body\[data-route="ledger"\] \.paper-page-left::-webkit-scrollbar-track(?:-piece)?\s*\{[^}]*margin: 0;/);
});

test('日记目录年份方框支持多选并在年份过多时横向滚动', () => {
    assert.match(appJs, /function yearToggleButton\(label, value, activeYears\)/);
    assert.match(appJs, /data-ledger-toggle="year"/);
    assert.match(appJs, /yearToggleButton\('全部', 'all', ledgerParams\.year\)/);
    assert.match(appJs, /\[\.\.\.travelModel\.years\]\.sort\(\(a, b\) => a\.localeCompare\(b\)\)\.map\(year => yearToggleButton\(year, year, ledgerParams\.year\)\)/);
    assert.match(appJs, /year: normalizeFilterValues\(params\.year\)/);
    assert.match(appJs, /const yearMatch = matchesLedgerFilterValue\(normalized\.year, record\.year\);/);
    assert.match(appJs, /appendLedgerFilterParams\(params, 'year', ledgerParams\.year\)/);
    assert.match(appJs, /function getYearBookmarksScrollLeft\(\)\s*\{\s*return refs\.leftPage\?\.querySelector\?\.\('\.year-bookmarks'\)\?\.scrollLeft \|\| 0;/);
    assert.match(appJs, /const yearBookmarksScrollLeft = getYearBookmarksScrollLeft\(\);[\s\S]*?restoreYearBookmarks\(refs\.leftPage, yearBookmarksScrollLeft\);/);
    assert.match(journalCss, /\.year-bookmark-buttons\s*\{[^}]*flex-wrap: wrap;[^}]*max-width: 100%;[^}]*round\(down,[^}]*var\(--year-width\)/);
    assert.match(journalCss, /\.year-bookmark\s*\{[^}]*flex: 0 0 var\(--year-width\);/);
    assert.match(journalCss, /\.year-bookmark-buttons:has\(> \.year-bookmark:nth-child\(10\)\)\s*\{[^}]*flex-wrap: nowrap;[^}]*max-width: none;/);
    assert.match(journalCss, /\.timeline-list\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
    assert.match(journalCss, /#ledgerList \.ledger-deferred\s*\{[^}]*content-visibility: auto;[^}]*contain-intrinsic-block-size: auto calc\(var\(--ledger-rows\) \* 109px\)/);
    assert.match(bookSnapshotJs, /yearBookmarks\.scrollLeft = yearBookmarksScrollLeft;/);
    assert.equal(bookPagesJs.match(/restoreYearBookmarks\(leaf, yearScroll\);/g).length, 2);
    assert.match(journalCss, /\.year-bookmarks\s*{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/);
    assert.match(journalCss, /\.year-bookmarks\s*{[^}]*border-bottom: 1px solid var\(--line\);/);
    assert.match(journalCss, /\.year-bookmarks::-webkit-scrollbar\s*{[^}]*height: 6px;/);
});

test('右侧档案页滚动条没有底部原生箭头占位', () => {
    assert.match(journalCss, /\.paper-page\.paper-page-right\s*\{[^}]*--edge-space: 13px;[^}]*border-right: var\(--edge-space\) solid transparent;[^}]*padding-right: calc\(var\(--page-gutter\) - var\(--edge-space\)\);/);
    assert.match(journalCss, /\.paper-page\.paper-page-right::-webkit-scrollbar-track\s*\{ margin: 20px 0; \}/);
    assert.match(journalCss, /\.paper-page-right\.map-pocket::-webkit-scrollbar-track,\s*\.paper-page-right\.dossier-page::-webkit-scrollbar-track\s*{[^{}]*margin: 0;/);
    assert.match(journalCss, /\.paper-page-right\.map-pocket::-webkit-scrollbar-track-piece,\s*\.paper-page-right\.dossier-page::-webkit-scrollbar-track-piece\s*{[^{}]*margin: 0;/);
    assert.match(journalCss, /\.paper-page-right\.map-pocket::-webkit-scrollbar-button,\s*\.paper-page-right\.dossier-page::-webkit-scrollbar-button\s*{[^{}]*width: 0;[^{}]*height: 0;[^{}]*min-width: 0;[^{}]*min-height: 0;[^{}]*-webkit-appearance: none;/);
    assert.match(journalCss, /\.paper-page-right\.map-pocket::-webkit-scrollbar-button:vertical:start:decrement,[^{}]*\.paper-page-right\.dossier-page::-webkit-scrollbar-button:vertical:increment\s*{[^{}]*display: none;[^{}]*height: 0;/);
});

test('地点详情右侧记录列表保留底部滚动缓冲', () => {
    assert.match(journalCss, /\.paper-page-right > \.place-records\s*{[\s\S]*min-height: max-content;[\s\S]*padding-bottom: 48px;/);
});

test('移动端夹层遮罩不使用全屏模糊', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.journal-shell\.mobile-context-panel-open::before\s*{[\s\S]*content: none;[\s\S]*display: none;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.journal-shell\.mobile-context-panel-open::before\s*{[\s\S]*pointer-events: none;/);
    assert.doesNotMatch(journalCss, /\.journal-shell\.mobile-context-panel-open::before\s*{[^}]*backdrop-filter/);
    assert.doesNotMatch(journalCss, /\.journal-shell\.mobile-context-panel-open::before\s*{[^}]*pointer-events: auto;/);
});

test('旅行档案优先使用本地字体并提供系统回退', () => {
    assert.match(journalCss, /--font-serif:\s*"Diary Kai", "KaiTi", "STKaiti", serif;/);
    assert.match(journalCss, /--font-code:\s*"Archive Code",\s*"Diary Kai", monospace;/);
    assert.match(journalCss, /\.journal-label\s*{[\s\S]*font-family:\s*var\(--font-serif\);/);
    assert.doesNotMatch(journalCss, /Courier New|Roboto|Google Sans|Segoe UI|Arial|JetBrains Mono|ui-monospace|SFMono-Regular|Menlo|Consolas/);
});

test('章节书签保留语义导航并贴合书页上沿', () => {
    assert.match(indexHtml, /<nav class="chapter-tabs"[^>]*aria-label="章节导航"/);
    assert.match(journalCss, /\.journal-spine\s*{[^}]*align-items: center;/);
    assert.match(journalCss, /\.chapter-tabs\s*{[^}]*align-self: end;/);
    assert.match(journalCss, /\.page-spread\s*{[^}]*--left-sheet: calc\(50% \+ var\(--book-height, 0px\) \* var\(--fold-ratio, 0\)\);[^}]*grid-template-columns: var\(--left-sheet\) minmax\(0, 1fr\);[^}]*gap: 0;/);
});

test('手机导航、页高与聚焦偏移共享安全区，所有宽度的章节与铭牌并排', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)\s*\{\s*:root\s*\{[^}]*--mobile-spine-height: calc\(56px \+ env\(safe-area-inset-top\)\);[^}]*--mobile-gutter:[^}]*safe-area-inset-left[^}]*safe-area-inset-right[^}]*scroll-padding-block: calc\(var\(--mobile-spine-height\) \+ 6px\)/);
    assert.match(journalCss, /\.journal-spine\s*\{[^}]*height: var\(--mobile-spine-height\);[^}]*padding: env\(safe-area-inset-top\)[^}]*safe-area-inset-right[^}]*safe-area-inset-left/);
    assert.match(journalCss, /\.page-spread\s*\{[^}]*min-height: calc\(100dvh - var\(--mobile-spine-height\)\);/);
    assert.equal(journalCss.match(/--mobile-spine-height:/g).length, 1);
    assert.match(journalCss, /\.journal-spine\s*\{[^}]*grid-template-columns: auto minmax\(0, 1fr\) auto;[^}]*grid-template-rows: 1fr;[^}]*height: var\(--mobile-spine-height\);/);
    assert.match(journalCss, /@media \(max-width: 379px\)\s*\{[^{}]*\.brand-lockup strong \{[^}]*min-width: 44px;[^}]*border-radius: 3px;[^}]*background: var\(--plaque-face\);/);
    assert.match(journalCss, /\.chapter-tabs\s*\{[^}]*grid-area: 1 \/ 2;[^}]*display: flex;[^}]*align-self: end;/);
    assert.match(journalCss, /@container entry-toolbar \(max-width: 306px\)[\s\S]*\.entry-toolbar-toggle\[aria-expanded="false"\] \+ \.sheet-record-actions \{ display: none; \}/);
    assert.match(journalCss, /\.paper-page \.ribbon-back,\s*\.place-page \.city-tags \.location-chip,\s*\.ink-field input,[^}]*min-height: 44px;/);
    assert.match(journalCss, /a:is\(\.location-chip, \.trip-stamp\)::after\s*\{[^}]*position: absolute;[^}]*inset: min\(0px, 50% - 22px\) 0;/);
});

test('窄屏合书铭牌居中复用标签页图标，宽屏保留书名', () => {
    const icon = 'assets/images/icons/travel-diary.svg?v=' + packageVersion;
    const brand = indexHtml.match(/<a class="brand-lockup"[^>]*>[\s\S]*?<\/a>/)?.[0];
    assert.ok(indexHtml.includes('rel="icon" type="image/svg+xml" sizes="any" href="' + icon + '"'));
    assert.ok(brand?.includes('class="brand-icon" src="' + icon + '"'));
    assert.match(brand, /<img [^>]*alt=""[^>]*width="30" height="30"[^>]*draggable="false"/);
    assert.match(journalCss, /\.brand-icon \{ display: none; \}/);
    const compact = journalCss.match(/@media \(max-width: 379px\)\s*\{([\s\S]*?)\n\}/)?.[1];
    assert.match(compact, /\.brand-lockup strong::before\s*\{[^}]*inset: 3px;[^}]*background: var\(--paper-grain\)/);
    assert.match(compact, /\.brand-lockup strong::after \{ content: none; \}/);
    assert.match(compact, /\.brand-icon\s*\{[^}]*display: block;[^}]*position: absolute;[^}]*inset: 0;[^}]*margin: auto;[^}]*pointer-events: none;/);
    assert.match(journalCss, /@media \(max-width: 519px\)\s*\{\s*\.brand-lockup strong \{ min-width: 94px; \}\s*\.brand-lockup strong::after \{ font-size: 16px; \}/);
});

test('手机书签按当前章分配宽度，未选中仍为完整章名和触控留位', () => {
    assert.match(journalCss, /\.chapter-tab\s*\{[^}]*flex: 1 1 62px;[^}]*min-width: 62px;/);
    assert.match(journalCss, /\.chapter-tab:first-child\s*\{[^}]*flex-basis: 44px;[^}]*min-width: 44px;/);
    assert.match(journalCss, /\.chapter-tab\[aria-current="page"\]\s*\{\s*flex-basis: 80px;/);
    assert.match(journalCss, /\.chapter-tab:nth-child\(3\)\s*\{[^}]*transition-property: flex-basis, min-height, transform;[^}]*min-height: 44px;[^}]*font-size: 13px;/);
    assert.match(journalCss, /\.chapter-tab-active:nth-child\(3\)\s*\{[^}]*min-height: 46px;[^}]*font-size: 14px;/);
});

test('悬停不搬动封面、相片或整行内容，纸张透视仅在翻页时启用', () => {
    assert.doesNotMatch(journalCss, /^\s*\*:(?:hover|active)\s*[{,]/m);
    assert.doesNotMatch(journalCss, /background-attachment:\s*fixed/);
    const ink = journalCss.match(/@media \(hover: hover\) and \(pointer: fine\) and \(prefers-reduced-motion: no-preference\) and \(forced-colors: none\) \{([\s\S]+?)\n\}/)?.[1];
    assert.match(ink, /--ink-fade: \d+ms steps\(\d+\);/);
    assert.match(ink, /:where\(#leftPage, #rightPage\)[^{}]*\.photo-sleeve-button[^{}]*:not\([^)]*:active[^)]*\)\s*\{\s*transition: border-color var\(--ink-fade\);/);
    assert.doesNotMatch(ink, /transition:[^;]*(?:box-shadow|filter|opacity|\ball\b)/);
    assert.doesNotMatch(journalCss, /\.(?:journal-stage|notebook|page-spread)\s*\{[^}]*perspective:\s*\d/);
    assert.match(journalCss, /\.page-spread:is\(\.turn-back, \.turn-forward\)\s*\{[^}]*perspective: 2600px;/);
    assert.match(journalCss, /\.book-turn-projection\s*\{[^}]*perspective: inherit/);
    assert.doesNotMatch(journalCss, /\.(?:archive-media-link|entry-neighbor)[^{}]*\bsvg\s*\{[^}]*(?:transition\s*:\s*transform|transform\s*:\s*translate)/);
    assert.match(journalCss, /\.archive-media-link:hover > span svg\s*\{\s*stroke-width: 2;/);
    assert.match(journalCss, /button\.entry-neighbor:hover svg\s*\{\s*stroke-width: 2;/);
    for (const selector of ['closed-book-cover', 'ledger-entry', 'archive-latest-entry', 'overview-insight', 'photo-sleeve-button']) {
        const rules = [...journalCss.matchAll(new RegExp('\\.' + selector + '(?::not\\(:disabled\\))?:hover\\s*\\{([^}]+)\\}', 'g'))];
        for (const [, body] of rules) {
            assert.doesNotMatch(body, /(?:transform|translate|rotate|scale|filter):\s*(?!none;)\S|z-index:/, selector);
        }
    }
    assert.match(journalCss, /\.photo-sleeve-button:not\(:disabled\):hover\s*\{[^}]*border-color:[^}]*box-shadow:/);
    assert.match(journalCss, /\.ledger-entry:hover\s*\{[^}]*background-color:/);
    assert.doesNotMatch(journalCss, /\.ledger-entry:hover\s*\{[^}]*(?:box-shadow|border-left):/);
    assert.match(journalCss, /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*body\[data-route='cover'\] \.closed-book-cover:hover \.closed-book-clasp i\s*\{\s*outline:/);
    assert.equal(journalCss.match(/\.closed-book-cover:hover/g)?.length, 1);
    assert.match(journalCss, /\.year-bookmark:where\(:not\(\.year-bookmark-active\)\):hover\s*\{[^}]*border-color:/);
});

test('桌面章节书签按已翻开和未翻开状态分处书页前后', () => {
    assert.match(journalCss, /\.chapter-tab-unturned\s*\{[^}]*--fold-x:\s*26px;/);
    assert.match(journalCss, /\.chapter-contact\s*\{[^}]*overflow:\s*hidden;[^}]*translate:\s*var\(--fold-x\);/);
    assert.match(journalCss, /\.chapter-tab\s*\{[^}]*clip-path:\s*polygon\(0 0, 100% 0, 91% 50%, 100% 100%, 0 100%\);/);
    assert.match(journalCss, /\.chapter-tab-unturned:hover,\s*\.chapter-tab-unturned:focus-visible\s*\{[^}]*--fold-x:\s*20px;/);
    assert.match(journalCss, /\.chapter-tabs\s*\{[\s\S]*?pointer-events:\s*none;/);
    assert.match(journalCss, /\.chapter-tab\s*\{[^}]*pointer-events:\s*none;/);
    assert.match(journalCss, /\.chapter-cloth\s*\{[^}]*pointer-events:\s*auto;[^}]*translate:\s*calc\(-1 \* var\(--fold-x\)\);/);
    assert.equal([...indexHtml.matchAll(/<a [^>]*class="chapter-tab"[^>]*>\s*<span class="chapter-contact" aria-hidden="true">\s*<span class="chapter-cloth"><span class="chapter-icon">/g)].length, 3);
    assert.deepEqual(Array.from(indexHtml.matchAll(/data-route-link="([^"]+)"/g), match => match[1]), ['preface', 'ledger', 'archive']);
    assert.match(appJs, /const material = travelModel\?\.book\?\.fitted;\s*updateChapterTabs\(refs\.spine, route, position, material\);/);
    assert.match(bookmarksJs, /const isTurned = seat\.page <= position;/);
    assert.match(bookmarksJs, /classList\.toggle\('chapter-tab-turned', isTurned\);/);
    assert.match(bookmarksJs, /classList\.toggle\('chapter-tab-unturned', !isTurned\);/);
    assert.match(journalCss, /\.journal-spine\s*{[^}]*z-index:\s*80;/);
    assert.match(journalCss, /\.page-spread:is\(\.turn-back, \.turn-forward\)\s*{\s*z-index:\s*10;/);
    assert.match(journalCss, /\.mobile-page-transition\s*{[^}]*z-index:\s*70;/);
    assert.doesNotMatch(journalCss, /:has\(\.book-turn-leaf\)[^{]*\.journal-stage\s*{[^}]*z-index/);
    assert.match(bookPagesJs, /refs\.shell\.append\(projection\);/);
    assert.match(journalCss, /\.chapter-depart-left,\s*\.chapter-depart-right\s*\{\s*opacity: 1 !important;/,
        '原签在准备期必须覆盖暂停在透明首帧的落页动画');
    assert.match(bookPagesJs, /refs\.spread\.append\(projection\);/);
    assert.match(journalCss, /\.journal-shell:has\(\.book-turn-preparing\) > \.book-turn-projection\s*\{[^}]*z-index: -1;[^}]*overflow: clip;/);
    assert.match(journalCss, /\.book-turn-projection\s*\{[^}]*z-index: 100;[^}]*pointer-events: none;/);
    assert.match(bookPagesJs, /refs\.shell\.append\(viewport\);/);
    assert.doesNotMatch(bookPagesJs, /refs\.spread\.append\(viewport\);/);
});

test('章节书签选中态用高亮细节表达且不产生位置缩进', () => {
    assert.match(journalCss, /\.chapter-tab\.chapter-tab-active,[\s\S]*?transform:\s*translateX\(0\) rotate\(\.35deg\);/);
    assert.match(journalCss, /\.chapter-tab-active \.chapter-cloth::before\s*\{[^}]*border-style:\s*solid;/);
    assert.match(journalCss, /\.chapter-tab-active \.chapter-icon\s*\{[\s\S]*?radial-gradient/);
    assert.match(journalCss, /\.chapter-tab-active:nth-child\(3\)\s*\{[\s\S]*?transform:\s*none;/);
    assert.doesNotMatch(journalCss, /\.chapter-tab\.chapter-tab-active,[^{]*\{[^}]*transform:\s*translateX\((?!0\))/);
});

test('手机吸顶栏内移动焦点不会把正文向上推，文字与底色同时切换', () => {
    assert.match(journalCss, /:root:has\(\.journal-spine:focus-within\)\s*\{\s*scroll-padding-block-start: 0;/);
    assert.match(journalCss, /\.journal-spine :is\(a, button\)\s*\{\s*scroll-margin-block: 0;/);
    assert.match(journalCss, /--bookmark-cloth-dark: #563b2d;\s*--chapter-switch-duration: 240ms;\s*transition-property: flex-basis, min-height, transform;\s*transition-duration: var\(--chapter-switch-duration\);\s*transition-timing-function: var\(--ease-settle\);/);
});

test('移动端当前章节以整片金棕材质高亮且标签不再套铭牌', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\.chapter-tab-active,[\s\S]*?background:\s*linear-gradient\(180deg, #fffbe7/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\.chapter-tab-active::before\s*\{\s*display:\s*none;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\.chapter-tab-active > span:last-child\s*\{[\s\S]*?background:\s*none;[\s\S]*?box-shadow:\s*none;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\.chapter-tab-active,[\s\S]*?text-shadow:\s*none;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\.chapter-tab-active > span:last-child\s*\{[\s\S]*?text-shadow:\s*0 1px 0 #fff2bf99;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\.chapter-tab-active,[\s\S]*?transform:\s*translateY\(-3px\);/);
});

test('空数据目录使用扉页内置头像并仅在自定义头像存在时替换', () => {
    assert.match(appJs, /class="preface-portrait-fallback"[^>]*>旅<\/span>/);
    assert.match(appJs, /<img data-profile-picture-image data-src="data\/profile\/profile-picture\.png"[^>]*hidden>/);
    assert.match(appJs, /function syncProfilePictureImages\(root = document, cacheKey = ''\)/);
    assert.match(appJs, /profilePicture\.naturalWidth > 1 \|\| profilePicture\.naturalHeight > 1/);
});

test('点击头像先验证密码，再选择常见图片并写入服务更新固定头像文件', () => {
    assert.match(appJs, /data-action="upload-profile-picture"/);
    assert.match(indexHtml, /id="profilePictureInput"[^>]*accept="image\/jpeg,image\/png,image\/gif,image\/webp"[^>]*hidden/);
    assert.match(appJs, /prepareProfilePicture/);
    assert.match(appJs, /createPasswordGate\(capability => \{\s*profilePictureCapability = capability;\s*refs\.profilePictureInput\?\.click\(\);/);
    assert.match(appJs, /const capability = profilePictureCapability;\s*profilePictureCapability = null;/);
    assert.match(appJs, /await uploadProfilePicture\(picture, capability,\s*\(loaded, total\) => progress\.update/);
    assert.match(profilePictureJs, /api\/travel-profile/);
    assert.match(profilePictureJs, /'X-Travel-Token': capability\.token/);
    assert.match(serverJs, /'\/api\/travel-profile'/);
    assert.match(recordWriteJs, /saveProfilePicture/);
});

test('扉页署名像头像一样验证后修改并随完整备份导出', () => {
    assert.match(appJs, /import \{ DEFAULT_OWNER_NAME, loadOwnerName, saveOwnerName \} from '\.\/profile-owner\.js\?v=[^']+';/);
    assert.match(appJs, /import \{ createOwnerNameDialog \} from '\.\/profile-owner-dialog\.js\?v=[^']+';/);
    assert.match(appJs, /let profileOwnerName = DEFAULT_OWNER_NAME;/);
    assert.match(appJs, /const \[ownerName, hydratedRecords\] = await Promise\.all\([\s\S]*loadOwnerName\(\)/);
    assert.match(appJs, /profileOwnerName = ownerName;/);
    assert.match(appJs, /<div class="preface-owner-plaque">/);
    assert.match(appJs, /<strong>\$\{escapeHtml\(profileOwnerName\)\}<\/strong>/);
    assert.match(appJs, /data-action="edit-owner-name">修改署名<\/button>/);
    assert.match(appJs, /const nextName = await ownerNameDialog\.open\(profileOwnerName\);/);
    assert.match(appJs, /profileOwnerName = await saveOwnerName\(nextName, capability\);/);
    assert.match(appJs, /function refreshProfileOwnerName\(\)/);
    assert.match(appJs, /refreshTravelModel\(getRefreshKey\(\), true\)/);
    assert.match(appJs, /reloadOwner \? loadOwnerName\(cacheKey\) : null[\s\S]*if \(reloadOwner\) profileOwnerName = ownerName;/);
    assert.match(profileOwnerJs, /const OWNER_NAME_PATH = 'data\/profile\/owner-name\.txt';/);
    assert.match(profileOwnerJs, /export const DEFAULT_OWNER_NAME = '山川过客';/);
    assert.match(profileOwnerJs, /export async function loadOwnerName\(cacheKey = ''\)/);
    assert.match(profileOwnerJs, /export async function saveOwnerName\(name, capability\)/);
    assert.match(profileOwnerJs, /api\/travel-profile/);
    assert.match(profileOwnerJs, /JSON\.stringify\(\{ name: normalized \}\)/);
    assert.match(profileOwnerDialogJs, /export function createOwnerNameDialog\(\)/);
    assert.match(profileOwnerDialogJs, /data-owner-name-input/);
    assert.match(profileOwnerDialogJs, /normalizeOwnerName\(input\.value\)/);
    assert.match(recordWriteJs, /owner-name\.txt/);
    assert.match(journalCss, /\.preface-button:focus-visible/);
    assert.match(journalCss, /\.profile-owner-dialog-card\s*{/);
    assert.match(journalCss, /dialog\.profile-owner-dialog\.entry-sheet/);
});

test('页脊不再显示新增与头像圆形快捷组件', () => {
    assert.doesNotMatch(indexHtml, /class="spine-tools"|class="spine-tool|class="spine-profile"/);
    assert.doesNotMatch(journalCss, /\.spine-tools|\.spine-tool|\.spine-profile|\.tool-divider/);
});

test('扉页头像不显示操作提示小字，章节入口使用实体书签细节', () => {
    assert.doesNotMatch(appJs, /点击照片 · 更换头像/);
    assert.doesNotMatch(journalCss, /\.preface-portrait small/);
    assert.match(journalCss, /clip-path:\s*polygon\(0 0, 100% 0, 91% 50%, 100% 100%, 0 100%\)/);
    assert.match(journalCss, /--bookmark-cloth-light:\s*#788a73;/);
    assert.match(journalCss, /--bookmark-cloth-dark:\s*#2f4537;/);
    assert.match(journalCss, /linear-gradient\(180deg, var\(--bookmark-cloth-light\), var\(--bookmark-cloth\) 34%, var\(--bookmark-cloth-dark\) 100%\)/);
    assert.match(journalCss, /\.chapter-icon\s*{[\s\S]*display:\s*grid;/);
    assert.match(journalCss, /\.chapter-cloth::before\s*{[^}]*border:\s*1px dashed/);
    assert.match(journalCss, /--bookmark-weave:\s*repeating-linear-gradient\(0deg,[^;]*repeating-linear-gradient\(90deg,/);
    assert.match(journalCss, /\.chapter-tab-unturned \.chapter-icon\s*\{\s*opacity: 0;/);
    assert.match(journalCss, /\.chapter-tab:focus-visible > span:last-child\s*\{[^}]*outline: 2px solid/);
    assert.match(journalCss, /\.chapter-tab-active:focus-visible > span:last-child \{ outline-color: #3f260f; \}/);
    assert.match(journalCss, /@media \(forced-colors: active\)[^{]*\{[^}]*\.chapter-tab\[aria-current="page"\][^{]*\{[^}]*text-decoration: underline/);
    assert.match(journalCss, /\.chapter-tab\s*\{[^}]*transform-origin: var\(--fold-x\) center;/);
    assert.doesNotMatch(journalCss, /\.chapter-tab(?:-unturned)?:hover[^{]*\{[^}]*(?:scale|rotate|filter|transform):/);
    assert.match(journalCss, /\.chapter-tab:hover > span:last-child\s*\{[^}]*text-decoration: underline;/);
    assert.match(journalCss, /\.chapter-contact,\s*\.chapter-cloth\s*\{ transition: translate 220ms var\(--ease-settle\); \}/);
    assert.match(journalCss, /\.chapter-tab-moving,\s*\.chapter-tab-moving \.chapter-contact,\s*\.chapter-tab-moving \.chapter-cloth,\s*\.chapter-tab-moving \.chapter-icon \{ transition: none; \}/);
    assert.doesNotMatch(journalCss, /\.chapter-tab:hover\s*\{[^}]*translateX\(/);
    assert.doesNotMatch(journalCss, /\.preface-(?:portrait|owner-plaque):hover/);
    assert.match(journalCss, /@container \(max-width: 245px\)[^@]*\.preface-inscription\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/);
});

test('省份详情页在左页提供返回与相邻省份导航', () => {
    assert.doesNotMatch(appJs, /<div class="place-page">\s*<a class="location-back location-close"/);
    assert.match(appJs, /<a class="ribbon-back" href="#archive">返回档案夹<\/a>/);
    assert.match(appJs, /function getPlaceAdminAreaNavigation/);
    assert.match(appJs, /aria-label="相邻\$\{escapeHtml\(adminAreaNavigation\.typeLabel\)\}"/);
    assert.match(appJs, /class="place-neighbors entry-neighbors"/);
    assert.match(appJs, /class="place-neighbor place-neighbor-\$\{direction\} entry-neighbor"/);
    assert.match(appJs, /class="place-neighbor place-neighbor-\$\{direction\} entry-neighbor entry-neighbor-empty"/);
    assert.match(appJs, /data-action="place-\$\{direction\}"/);
    assert.match(appJs, /direction: getTurnDirection\(fromHash \? parseRoute\(fromHash\) : previousRoute, route\)/);
    assert.doesNotMatch(appJs, /(?:placeNav|entryNav)\.dataset\.action === '[^']+' \? 'back' : 'forward'/);
    assert.match(journalCss, /\.place-neighbors\s*{/);
    assert.match(journalCss, /body\[data-route="place"\] \.paper-page-left\s*{[^}]*min-height: 0;/);
    assert.doesNotMatch(appJs, /class="location-back location-close route-location-close"/);
    assert.doesNotMatch(appJs, /aria-label="关闭地点详情"/);
    assert.doesNotMatch(appJs, /routeActionRoot|renderRouteActions|refs\.routeAction/);
    assert.doesNotMatch(appJs, /<div class="place-detail-actions"/);
    assert.match(appJs, /'dossier-page place-detail-page'/);
    assert.doesNotMatch(journalCss, /\.place-detail-actions/);
    assert.doesNotMatch(journalCss, /\.location-close/);
});

test('移动端日记、行程与地点详情依次显示顶部摘要、主要内容和相邻项导航', () => {
    assert.match(appJs, /class="place-summary"[\s\S]*class="place-neighbors entry-neighbors"/);
    assert.match(appJs, /class="entry-book-summary"[\s\S]*class="entry-neighbors"/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*body\[data-route="entry"\] \.page-spread,\s*body\[data-route="place"\] \.page-spread,[\s\S]*\{[\s\S]*display: flex;[\s\S]*flex-direction: column;[\s\S]*align-items: stretch;/);
    assert.match(journalCss, /body\[data-route="entry"\] \.page-spread,\s*body\[data-route="place"\] \.page-spread,[^{]*\{[^}]*gap: 0;[^}]*overflow: hidden;[^}]*border-inline: 0;[^}]*padding-inline: 5px;[^}]*background: transparent;/);
    assert.match(journalCss, /\.paper-page\s*\{[^}]*border-inline: 5px solid #bfa780;[^}]*background: transparent;/);
    assert.match(journalCss, /body\[data-route\]:not\(\[data-route="cover"\]\)::after\s*\{[^}]*position: fixed;[^}]*inset: 0;[^}]*var\(--page-art, url\("[^"]*left-page-ledger-travel-diary\.webp"\)\) center \/ cover,[^}]*var\(--paper-grain\)/);
    assert.match(journalCss, /body:is\(\[data-route="archive"\], \[data-route="preface"\]\)::after\s*\{[^}]*--page-art:[^}]*left-page-profile-travel-diary\.webp/);
    assert.match(journalCss, /\.mobile-page-paper\s*\{[^}]*position: absolute;[^}]*inset-inline: 0;[^}]*z-index: -1;[^}]*pointer-events: none;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*?\n    \.page-spread\s*\{[^}]*perspective: none;[^}]*grid-template-columns: 1fr;/);
    assert.match(journalCss, /\.mobile-page-snapshot \.year-bookmarks\s*\{\s*overflow: hidden;/, '冻结副本滚动层，还能用 scrollLeft 还原横向位置');
    assert.match(journalCss, /\.detail-page-turns\.mobile-page-controls\s*\{\s*position: absolute;[^}]*pointer-events: none;/);
    assert.doesNotMatch(journalCss, /\.(?:paper-page|page-spread|mobile-page-paper)\s*\{[^}]*background-attachment:\s*fixed/);
    assert.match(journalCss, /body\[data-route="entry"\] \.paper-page,\s*body\[data-route="place"\] \.paper-page,[\s\S]*\{[\s\S]*border-inline: 0;[\s\S]*background: transparent;[\s\S]*box-shadow: none;/);
    assert.match(journalCss, /body\[data-route="entry"\] \.paper-page-left,[\s\S]*body\[data-route="place"\] \.place-page,[\s\S]*\{[\s\S]*display: contents;/);
    assert.match(journalCss, /body\[data-route="entry"\] \.entry-book-summary,\s*body\[data-route="trip"\] \.place-summary,\s*body\[data-route="place"\] \.place-summary\s*{[\s\S]*order: 0;/);
    assert.match(journalCss, /body\[data-route="entry"\] \.page-spread > \.paper-page-right,\s*body\[data-route="trip"\] \.page-spread > \.paper-page-right,\s*body\[data-route="place"\] \.page-spread > \.paper-page-right,[\s\S]*\{[\s\S]*order: 1;/);
    assert.match(journalCss, /body\[data-route="entry"\] \.entry-neighbors,\s*body\[data-route="trip"\] \.place-neighbors,\s*body\[data-route="place"\] \.place-neighbors\s*{[\s\S]*order: 2;/);
});

test('日记媒体支持沉浸式查看，图片与视频共用基础变换操作', () => {
    assert.match(appJs, /function openPhotoViewer/);
    assert.match(appJs, /function renderPhotoViewer/);
    assert.match(appJs, /data-action="open-media-viewer"/);
    assert.match(appJs, /data-action="photo-zoom-in"/);
    assert.match(appJs, /data-action="photo-zoom-out"/);
    assert.match(appJs, /data-action="photo-rotate-left"/);
    assert.match(appJs, /data-action="photo-rotate-right"/);
    assert.match(appJs, /data-photo-viewer-image/);
    assert.match(appJs, /data-photo-viewer-media data-video-viewer-video/);
    assert.match(appJs, /handlePhotoPointerDown/);
    assert.match(appJs, /handlePhotoPointerMove/);
    assert.match(appJs, /handlePhotoWheel/);
    assert.match(journalCss, /\.photo-sleeve-button\s*{/);
    assert.match(journalCss, /\.photo-viewer\s*{/);
    assert.match(journalCss, /\.photo-viewer-image\s*{/);
});

test('相册媒体允许缩小，避免加载前的替代文本撑大虚拟行测量高度', () => {
    assert.match(journalCss, /\.photo-sleeve-button img,\s*\.photo-sleeve-button video\s*\{[^}]*min-width: 0;[^}]*min-height: 0;/);
});

test('日记页最多预览三行媒体且提供全集媒体页', () => {
    assert.match(appJs, /const ENTRY_PHOTO_PREVIEW_ROWS = 3;/);
    assert.doesNotMatch(appJs, /ENTRY_PHOTO_PREVIEW_LIMIT|limit: ENTRY_PHOTO_PREVIEW_LIMIT/);
    assert.match(appJs, /case 'photos':[\s\S]*id: params\.get\('id'\) \|\| ''/);
    assert.match(appJs, /case 'photos':[\s\S]*return `#photos\$\{params\.toString\(\) \? `\?\$\{params\}` : ''\}`;/);
    assert.match(appJs, /case 'photos':[\s\S]*renderEntryPhotosRoute\(route\.params\);/);
    assert.match(appJs, /renderPhotoSleeve\(record, \{[\s\S]*previewRows: ENTRY_PHOTO_PREVIEW_ROWS,[\s\S]*showViewAll: true[\s\S]*\}\)/);
    assert.match(appJs, /previewRows: ENTRY_PHOTO_PREVIEW_ROWS/);
    assert.match(appJs, /function syncPhotoSleevePreviewRows\(\)/);
    assert.match(appJs, /function getPhotoSleeveColumnCount\(sleeve\)/);
    assert.match(appJs, /const visibleLimit = columnCount \* previewRows;/);
    assert.match(appJs, /buttons\.slice\(count\)\.forEach/);
    assert.match(appJs, /media\.slice\(buttons\.length, count\)/);
    assert.match(journalCss, /\.photo-sleeve-button\[hidden\]\s*\{\s*display: none;\s*\}/);
    assert.match(appJs, /photo-sleeve-preview/);
    assert.match(appJs, /data-action="view-all-photos"/);
    assert.match(appJs, /查看全部媒体/);
    assert.match(appJs, /function renderEntryPhotosRoute\(params = \{\}\)/);
    assert.match(appJs, /renderMediaResults\(media\)/);
    assert.match(journalCss, /\.photo-sleeve-action\s*{/);
});

test('媒体附件页在移动端使用连续纸面并让摘要紧接媒体网格', () => {
    assert.match(appJs, /class="entry-photos-summary">[\s\S]*返回笔记[\s\S]*媒体附件[\s\S]*place-count/);
    assert.match(journalCss, /body\[data-route="photos"\] \.page-spread\s*\{[\s\S]*display: flex;[\s\S]*flex-direction: column;/);
    assert.match(journalCss, /body\[data-route="photos"\] \.paper-page-left,[\s\S]*body\[data-route="photos"\] \.place-page\s*\{[\s\S]*display: contents;/);
    assert.match(journalCss, /body\[data-route="photos"\] \.entry-photos-summary\s*\{[\s\S]*order: 0;/);
    assert.match(journalCss, /body\[data-route="photos"\] \.paper-page-right\.dossier-page\s*\{[\s\S]*min-height: 0;/);
});

test('相册和媒体整理搜索分别关联自己的标签，虚拟相纸按照片序号保持角度', async () => {
    const manager = await readFile(new URL('../js/media-manager.js', import.meta.url), 'utf8');
    assert.match(manager, /for="mediaManagerSearch"[\s\S]*id="mediaManagerSearch"[^>]*data-media-search/);
    assert.doesNotMatch(manager, /id="mediaSearch"/);
    assert.match(appJs, /for="mediaSearch"[\s\S]*id="mediaSearch"[^>]*aria-controls="mediaResults"/);
    assert.match(journalCss, /\.photo-sleeve-button:is\(\[data-media-index\$/);
    assert.doesNotMatch(journalCss, /\.photo-sleeve-button:nth-child/);
    assert.match(journalCss, /\.detail-page-turns:has\(:enabled\)::before\s*\{[^}]*pointer-events:\s*none/);
});

test('翻页箭头在悬停和按下时保持居中，只加深纸面压痕，右箭头保留镜像', () => {
    assert.match(journalCss, /\.detail-page-turn-next svg\s*\{\s*transform: scaleX\(-1\);/);
    assert.match(journalCss, /\.detail-page-turn:enabled:is\(:active, \[data-touch-press\]\)::before\s*\{[^}]*box-shadow: inset/);
    assert.doesNotMatch(journalCss, /\.detail-page-turn[^{}]*(?:hover|active|data-touch-press)[^{}]*\{[^}]*(?:translate|transform):/);
});

test('手机翻页区拦住纸面下的误触，按钮避开安全区且装饰不截获点按', () => {
    assert.match(journalCss, /\.detail-page-turn\s*\{[^}]*touch-action: pan-y pinch-zoom;/);
    assert.match(appJs, /const corner = event\.target\.closest\('\.detail-page-turn:enabled'\)/);
    assert.match(journalCss, /\.detail-page-turns\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*auto 0 0;[^}]*height:\s*calc\(\d+px \+ env\(safe-area-inset-bottom\)\)/);
    assert.match(journalCss, /\.detail-page-turns:has\(:enabled\)\s*\{[^}]*pointer-events:\s*auto/);
    assert.match(journalCss, /\.detail-page-turn\s*\{[^}]*bottom:\s*calc\(\d+px \+ env\(safe-area-inset-bottom\)\)/);
    assert.match(journalCss, /\.detail-page-turn-prev\s*\{[^}]*left:[^}]*safe-area-inset-left/);
    assert.match(journalCss, /\.detail-page-turn-next\s*\{[^}]*right:[^}]*safe-area-inset-right/);
    assert.doesNotMatch(journalCss, /\.detail-page-turns[^{]*\{[^}]*touch-action:\s*none/);
});

test('手机年份、页码和小印章在深色纸纹上保持可读', () => {
    const mobile = journalCss.match(/@media \(max-width: 760px\)\s*\{\s*:root\s*\{([^}]*--mobile-spine-height:[^}]*)\}/)[1];
    const luminance = hex => hex.match(/../g).reduce((sum, part, i) => {
        const v = parseInt(part, 16) / 255;
        return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
    const paper = luminance('d9c4ac');
    const inks = ['--stamp', '--ink-muted', '--ink-soft', '--green'].map(name => mobile.match(new RegExp(name + ':\\s*#([\\da-f]{6})', 'i'))[1]);
    for (const ink of inks) assert.ok((paper + 0.05) / (luminance(ink) + 0.05) >= 4.5, ink);
    assert.doesNotMatch(journalCss, /\.entry-neighbor-empty\s*\{[^}]*opacity\s*:/);
    assert.doesNotMatch(appJs, /entry-neighbor-empty">\s*<span>[^<]*<\/span>\s*<strong>/);
    assert.match(journalCss, /\.ledger-year-label\s*\{[^}]*color:\s*var\(--ink-soft\)/);
});

test('不存在的媒体引用显示可定位到日记字段的错误', () => {
    assert.match(appJs, /document\.addEventListener\('error', handleMediaLoadError, true\)/);
    assert.match(appJs, /data-media-name="\$\{escapeHtml\(item\.name\)\}"/);
    assert.match(appJs, /class="photo-sleeve-media-error" role="status" hidden/);
    assert.match(appJs, /photo_folder.*photos/);
    assert.match(appJs, /video_folder.*videos/);
    assert.match(appJs, /data-photo-viewer-media-error role="status" hidden/);
    assert.match(appJs, /if \(controls\) controls\.hidden = true;/);
    assert.match(appJs, /caption\.hidden = true;/);
    assert.match(journalCss, /\.photo-sleeve-media-error\s*{/);
    assert.match(journalCss, /\.photo-viewer-media-error\s*{/);
});

test('视频共用媒体入口并提供完整播放控制与键盘操作', () => {
    assert.match(recordEditorJs, /添加图片或视频/);
    assert.match(recordEditorJs, /accept="\.mp4,\.m4v,\.mov,\.webm,\.ogv,\.ogg,[^"]*video\/quicktime/);
    assert.match(recordEditorJs, /timeout: 8 \* 60 \* 60 \* 1000/);
    assert.match(recordStoreJs, /receiveArchive\(root, req, MAXIMUM_RECORD_ARCHIVE_BYTES\)/);
    assert.match(recordEditorJs, /loadThumbnail: \(\) => ensurePhotoPreviewUrl\(photo\)/);
    assert.match(appJs, /data-video-action="toggle-play"/);
    assert.match(appJs, /data-video-action="rewind"/);
    assert.match(appJs, /data-video-action="forward"/);
    assert.match(appJs, /data-video-seek/);
    assert.match(appJs, /data-video-volume/);
    assert.match(appJs, /data-video-rate/);
    assert.match(appJs, /data-video-action="fullscreen"/);
    assert.match(appJs, /void toggleViewerFullscreen\(\)\.catch\(showViewerFullscreenError\);/);
    assert.match(appJs, /video\.addEventListener\('click', handleViewerVideoClick, \{ signal \}\)/);
    assert.match(appJs, /view\.controller\.abort\(\);[\s\S]*media\.cancelVideoFrameCallback\?\.\(view\.videoFrame\)/);
    assert.match(appJs, /window\.clearTimeout\(view\.colorTimer\);[\s\S]*media\.pause\(\);[\s\S]*media\.removeAttribute\('src'\);[\s\S]*media\.load\(\);/);
    assert.match(appJs, /function handleViewerVideoClick\(event\)[\s\S]*handleVideoViewerAction\('toggle-play'\);/);
    assert.match(appJs, /photoGestureState\.videoTapPointerId = event\.target\.closest\?\.\('\[data-video-viewer-video\]'\)/);
    assert.match(appJs, /const shouldToggleVideo = event\.type === 'pointerup'[\s\S]*photoGestureState\.videoTapPointerId === event\.pointerId[\s\S]*handleVideoViewerAction\('toggle-play'\);/);
    assert.match(appJs, /event\.key === 'Escape' && document\.fullscreenElement/);
    assert.match(appJs, /event\.key === 'm' \|\| event\.key === 'M'/);
    assert.match(appJs, /event\.key === 'f' \|\| event\.key === 'F'/);
    assert.match(journalCss, /\.video-viewer-controls\s*{/);
    assert.match(journalCss, /\.video-viewer-video\s*{/);
    assert.match(journalCss, /\.video-viewer-big-play\[hidden\]\s*{\s*display: none;/);
    assert.match(appJs, /bigPlay\.hidden = isPlaying;/);
    assert.match(appJs, /renderRotateControls\(`\$\{mediaLabel\}旋转`\)/);
    assert.match(appJs, /VIDEO_PLAY_ICON_PATH[\s\S]*VIDEO_PAUSE_ICON_PATH/);
    assert.match(appJs, /class="video-viewer-play-icon"[\s\S]*data-video-play-icon/);
    assert.match(appJs, /play\.querySelector\('\[data-video-play-icon\]'\)\?\.setAttribute\('d', isPlaying \? VIDEO_PAUSE_ICON_PATH : VIDEO_PLAY_ICON_PATH\)/);
    assert.doesNotMatch(appJs, /data-video-play aria-label="播放视频">播放<\/button>/);
    assert.match(appJs, /<select id="videoPlaybackRate" data-custom-select data-video-rate/);
    assert.match(appJs, /enhanceCustomSelects\(root\.querySelector\('\[data-photo-viewer\]'\)\)/);
    assert.match(journalCss, /\.video-viewer-rate-label \.custom-select-trigger\s*{/);
    assert.match(journalCss, /\.video-viewer-rate-label \.custom-select-trigger > \[data-custom-select-label\]\s*{[\s\S]*?text-overflow: clip;/);
    assert.match(journalCss, /\.video-viewer-rate-label \.custom-select\.is-open \.custom-select-chevron/);
});

test('从照片全集页返回笔记不会把照片页保存为关闭后的背景页', () => {
    assert.match(appJs, /function getEntryBackgroundHash\(\)/);
    assert.match(appJs, /activeRoute\?\.name === 'photos'[\s\S]*return lastReadingHash \|\| '#ledger';/);
    assert.match(appJs, /if \(href\.startsWith\('#entry'\)\) \{[\s\S]*lastReadingHash = getEntryBackgroundHash\(\);/);
    assert.doesNotMatch(appJs, /href\.startsWith\('#entry'\)\) \{[\s\S]*lastReadingHash = serializeRoute\(activeRoute\?\.name === 'entry' \? parseRoute\(lastReadingHash\) : activeRoute\);/);
});

test('照片全集页打开照片查看器时不会挂载到隐藏的笔记弹层', () => {
    assert.match(appJs, /function getPhotoViewerRoot\(\)/);
    assert.doesNotMatch(appJs, /entry-sheet-root-open/);
    assert.match(appJs, /return document\.body;/);
    assert.match(appJs, /const root = getPhotoViewerRoot\(\);[\s\S]*root\.insertAdjacentHTML\('beforeend'/);
    assert.match(appJs, /root\.insertAdjacentHTML\('beforeend', viewerHtml\.trim\(\)\)/, '关闭后不能在宿主中留下查看器两端的空白文本');
    assert.match(appJs, /getPhotoViewerRoot\(\)\?\.querySelector\('\[data-photo-viewer-image\]'\)/);
    assert.match(journalCss, /\.photo-viewer\s*{[\s\S]*position: fixed;/);
});

test('移动端照片缩略图保持双列且旋转角度连续递增', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-sleeve\s*{[\s\S]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
    assert.doesNotMatch(journalCss, /\.photo-sleeve\s*\{[^}]*grid-template-columns: 1fr;/);
    assert.match(appJs, /const animation = frame\.animate\(\[[\s\S]*?duration: PHOTO_ROTATION_ANIMATION_MS, easing: 'cubic-bezier\(0\.2, 0\.8, 0\.2, 1\)'/);
    assert.match(appJs, /options\.animateRotation && previousScale && frame\.animate && !prefersReducedMotion\(\)/);
    assert.doesNotMatch(appJs, /void image\.offsetWidth/);
    assert.match(journalCss, /\.photo-viewer-media-frame::after\s*\{[^}]*inset: 0;[^}]*box-shadow:/);
    assert.match(appJs, /const PHOTO_ROTATION_ANIMATION_MS = 220;/);
    assert.match(appJs, /photoViewerState\.rotation \+= delta;/);
    assert.doesNotMatch(appJs, /photoViewerState\.rotation = normalizeRotation\(photoViewerState\.rotation \+ delta\);/);
});

test('媒体查看器顶部只保留切换，图片与视频控件统一放在底部', () => {
    for (const group of ['photo-viewer-nav-group', 'photo-viewer-zoom-group', 'photo-viewer-rotate-group']) {
        assert.match(appJs, new RegExp(`class="${group} photo-viewer-control-group"`));
    }
    assert.match(journalCss, /\.photo-viewer-fullscreen\s*\{[\s\S]*min-width: 52px;/);
    assert.match(appJs, /class="photo-viewer-toolbar">[\s\S]*class="photo-viewer-nav-group[\s\S]*<\/div>\s*<\/div>\s*<button class="photo-viewer-control photo-viewer-close"/);
    assert.match(appJs, /<\/div>\s*\$\{isVideo \? renderVideoControls\(\) : renderPhotoControls\(\)\}\s*<p class="photo-viewer-caption">/);
    assert.match(appJs, /class="photo-viewer-controls video-viewer-controls"/);
    assert.match(appJs, /function renderPhotoControls\(\)[\s\S]*class="photo-viewer-controls[^"]*"/);
    assert.match(appJs, /data-action="photo-fullscreen" data-photo-action="fullscreen" aria-label="全屏查看图片"/);
    assert.match(appJs, /case 'fullscreen':[\s\S]*toggleViewerFullscreen\(\)/);
    assert.match(appJs, /handlePhotoViewerAction\('fullscreen'\);/);
    assert.match(appJs, /function renderVideoControls\(\)[\s\S]*renderTransformControls\('视频', 'video-viewer-transform-controls'\)/);
    assert.match(appJs, /<\/div>\s*<button class="photo-viewer-control photo-viewer-close" type="button" data-action="close-photo-viewer"/);
    assert.match(appJs, /data-action="photo-reset"[\s\S]*aria-label="恢复到初始适配比例"[\s\S]*>适应<\/button>/);
    assert.match(appJs, /photoViewerState\.scale = photoViewerState\.initialScale \|\| 1;/);
    assert.match(journalCss, /\.photo-viewer-toolbar\s*{[\s\S]*display: flex;/);
    assert.match(journalCss, /\.photo-viewer-controls\s*{[\s\S]*display: flex;/);
    assert.match(journalCss, /\.photo-viewer-control-group\s*{[\s\S]*display: inline-flex;/);
    assert.match(journalCss, /\.photo-viewer-control\s*{[\s\S]*font-family: var\(--font-serif\);/);
    assert.match(journalCss, /\.photo-viewer-close\s*{[\s\S]*position: absolute;[\s\S]*top: 8px;[\s\S]*right: 8px;[\s\S]*width: 38px;[\s\S]*height: 36px;/);
    assert.doesNotMatch(appJs, /photo-viewer-separator/);
    assert.match(journalCss, /\.photo-viewer-media\s*{[\s\S]*width: auto;[\s\S]*height: auto;[\s\S]*max-width: none;[\s\S]*max-height: none;/);
    assert.doesNotMatch(journalCss, /\.photo-viewer-media\s*{[\s\S]*max-width: min/);
});

test('移动端照片查看器充分利用上下空间', () => {
    const compact = journalCss.match(/@media \(max-width: 760px\), \(max-width: 960px\) and \(max-height: 540px\) \{([\s\S]+?)\n\}/)?.[1];
    assert.match(compact, /\.photo-viewer\s*\{[^}]*padding: env\(safe-area-inset-top\) env\(safe-area-inset-right\) env\(safe-area-inset-bottom\) env\(safe-area-inset-left\);/);
    assert.match(compact, /\.photo-viewer-panel\s*\{[^}]*height: 100%;[^}]*max-height: 100dvh;[^}]*grid-template-rows: auto minmax\(0, 1fr\) auto;[^}]*gap: 0;/);
    assert.match(compact, /\.photo-viewer-control\s*\{[^}]*min-width: 44px;[^}]*height: 44px;/);
    assert.match(compact, /\.photo-viewer-stage \{ border: 0;/);
    assert.match(compact, /\.photo-viewer-controls\s*\{[^}]*padding: 4px 8px;[^}]*border-top: 0;/);
    assert.match(compact, /\.photo-viewer-caption \{ display: none; \}/);
    assert.doesNotMatch(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-panel\s*{[\s\S]*height: min\(720px, 100%\);/);
});

test('横屏查看器把常用操作合并到画面下方，保留文件说明且不受书本控件遮挡', () => {
    const landscape = journalCss.match(/@media \(min-width: 520px\) and \(max-width: 960px\) and \(max-height: 540px\) \{([\s\S]+?)\n\}/)?.[1];
    assert.match(landscape, /grid-template-rows: minmax\(0, 1fr\) auto;/);
    assert.match(landscape, /\.photo-viewer-stage,\s*\.photo-viewer-panel > \.operation-progress-floating \{ grid-area: 1 \/ 1 \/ 2 \/ -1; \}/);
    assert.match(landscape, /\.photo-viewer-controls:not\(\[hidden\]\) \{ display: contents; \}/);
    for (const control of ['photo-viewer-toolbar', 'photo-viewer-close', 'photo-viewer-image-primary-controls', 'video-viewer-primary-controls', 'video-viewer-seek-label', 'video-viewer-more-toggle']) {
        const rule = landscape.split('.' + control + ' {')[1]?.split('}')[0];
        assert.match(rule, /grid-area: 2 \//);
    }
    assert.match(landscape, /\.photo-viewer-description \{ top: auto; bottom:/);
    assert.match(journalCss, /body\.media-viewer-open \.book-view-lock \{ visibility: hidden; \}/);
    assert.match(appJs, /<summary class="photo-viewer-control" aria-label="文件说明"[\s\S]*data-viewer-dimensions/);
});

test('移动端图片查看器默认单排显示旋转并可折叠其余控件', () => {
    assert.match(appJs, /data-photo-action="toggle-controls" data-photo-more-toggle aria-expanded="false" aria-label="展开更多图片控制"/);
    assert.match(appJs, /class="photo-viewer-image-primary-controls">\s*\$\{renderRotateControls\('图片旋转'\)\}/);
    assert.match(appJs, /class="photo-viewer-image-secondary-controls">\s*\$\{renderZoomControls\('图片缩放'\)\}/);
    assert.doesNotMatch(appJs, /class="photo-viewer-image-secondary-controls">\s*<span class="photo-viewer-control-divider"/);
    assert.match(appJs, /function syncPhotoMoreControlsLayout\(\)[\s\S]*if \(layout === 'mobile'\) setPhotoMoreControlsOpen\(false\);/);
    assert.match(appJs, /function setPhotoMoreControlsOpen\(isOpen\)[\s\S]*classList\.toggle\('is-more-open', isOpen\)[\s\S]*schedulePhotoViewerFit\(\);/);
    assert.match(appJs, /function handlePhotoViewerAction\(action\)[\s\S]*case 'toggle-controls':[\s\S]*setPhotoMoreControlsOpen/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-image-controls\s*{[\s\S]*grid-template-columns: minmax\(0, 1fr\) auto auto minmax\(0, 1fr\);[\s\S]*flex-wrap: nowrap;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-image-primary-controls\s*{[\s\S]*grid-column: 2;[\s\S]*grid-row: 1;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-more-toggle\s*{[\s\S]*display: inline-grid;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-image-controls:not\(\.is-more-open\) \.photo-viewer-image-secondary-controls \{ display: none; \}/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-image-secondary-controls\s*{[\s\S]*grid-column: 1 \/ -1;[\s\S]*grid-template-columns: auto auto auto;/);
    assert.match(journalCss, /\.photo-viewer-image-secondary-controls::before,[\s\S]*\.photo-viewer-image-tail-controls::before\s*{[\s\S]*position: absolute;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-image-secondary-controls::before \{ display: none; \}/);
});

test('移动端视频查看器同排显示播放和进度并可折叠其余控件', () => {
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-toolbar\s*{[^}]*min-height: 52px;[^}]*padding: 4px 56px 4px 8px;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.photo-viewer-close\s*{[^}]*top: 4px;[^}]*right: 8px;[^}]*width: 44px;[^}]*padding: 0;/);
    assert.match(appJs, /data-video-action="toggle-controls" data-video-more-toggle aria-expanded="false" aria-label="展开更多视频控制"/);
    assert.match(appJs, /class="video-viewer-more-icon"[^>]*><path d="M1 6\.5 6 1\.5l5 5"><\/path>/);
    assert.match(appJs, /function syncVideoMoreControlsLayout\(\)[\s\S]*if \(layout === 'mobile'\) setVideoMoreControlsOpen\(false\);/);
    assert.match(appJs, /function setVideoMoreControlsOpen\(isOpen\)[\s\S]*classList\.toggle\('is-more-open', isOpen\)[\s\S]*schedulePhotoViewerFit\(\);/);
    assert.match(appJs, /case 'toggle-controls':[\s\S]*setVideoMoreControlsOpen/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-controls\s*{[\s\S]*grid-template-columns: auto minmax\(0, 1fr\) auto;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-primary-controls \{ grid-column: 1; grid-row: 1; \}/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-seek-label \{ grid-column: 2; grid-row: 1;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-more-toggle\s*{[\s\S]*grid-column: 3;[\s\S]*grid-row: 1;[\s\S]*display: inline-grid;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-controls:not\(\.is-more-open\) \.video-viewer-time,[\s\S]*\.video-viewer-controls:not\(\.is-more-open\) \.video-viewer-options { display: none; }/);
    assert.match(appJs, /<div class="video-viewer-options">\s*\$\{renderTransformControls\('视频', 'video-viewer-transform-controls'\)\}\s*<div class="video-viewer-secondary-controls">/);
    assert.match(journalCss, /\.video-viewer-options \{ display: contents; \}/, '桌面沿用原播放控件网格');
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-skip,\s*\.video-viewer-mute \{ display: none; \}/);
    assert.match(appJs, /class="photo-viewer-control video-viewer-skip"[\s\S]*data-video-action="rewind"/);
    assert.match(appJs, /class="photo-viewer-control video-viewer-mute"[\s\S]*data-video-action="toggle-mute"/);
    assert.match(appJs, /class="video-viewer-volume-text" aria-hidden="true">音量<\/span>[\s\S]*class="video-viewer-range video-viewer-volume"[\s\S]*data-video-volume aria-label="音量"/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-volume-label\s*\{[^}]*flex: 1;[^}]*margin-inline-end: 4px;/);
    assert.match(journalCss, /@media \(max-width: 760px\)[\s\S]*\.video-viewer-volume-text \{ display: inline; \}/);
    assert.match(appJs, /class="photo-viewer-control video-viewer-fullscreen"[\s\S]*data-video-action="fullscreen"/);
});

test('手机视频时间与进度共用一行，展开工具按可用宽度排布并保留组间空隙', () => {
    assert.match(journalCss, /\.video-viewer-controls\.is-more-open \.video-viewer-seek \{ height: 44px; padding-top: 16px; \}/);
    assert.match(journalCss, /\.video-viewer-time\s*\{[^}]*grid-area: 1 \/ 2;[^}]*pointer-events: none;/);
    assert.match(journalCss, /\.video-viewer-options\s*\{[^}]*grid-area: 2 \/ 1 \/ 3 \/ -1;[^}]*repeat\(auto-fit, minmax\(min\(100%, 308px\), 1fr\)\);[^}]*gap: 12px 16px;/);
    assert.match(journalCss, /\.video-viewer-transform-controls,\s*\.video-viewer-secondary-controls\s*\{[^}]*width: min\(100%, 344px\);[^}]*flex-wrap: nowrap;[^}]*gap: var\(--video-tool-gap\);/);
    assert.match(journalCss, /\.video-viewer-options \.photo-viewer-control\s*\{[^}]*flex: 0 0 44px;/);
    assert.match(journalCss, /\.video-viewer-transform-controls \.photo-viewer-zoom-group\s*\{ margin-inline-end: auto;/);
    assert.match(journalCss, /\.video-viewer-time \{ grid-area: 2 \/ 3;[^}]*\}\s*\.video-viewer-options\s*\{[^}]*grid-area: 3 \/ 1 \/ 4 \/ -1;/);
});

test('视频进度条使用原生 range 拖动并在拖动期间暂停自动同步', () => {
    assert.match(appJs, /<span class="video-viewer-seek-label"><input class="video-viewer-range video-viewer-seek"[\s\S]*aria-label="播放进度"><\/span>/);
    assert.doesNotMatch(appJs, /beginVideoSeek|updateVideoSeekFromPointer|VIDEO_SEEK_INPUT_HOLD_MS/);
    assert.doesNotMatch(appJs, /document\.activeElement !== (?:seek|volume)/);
    assert.match(journalCss, /\.video-viewer-seek\s*{[\s\S]*height: 32px;[\s\S]*touch-action: none;/);
    assert.match(journalCss, /--video-range-progress, 0%/);
    assert.match(appJs, /function syncVideoRangeProgress\(range\)[\s\S]*--video-range-progress/);
    assert.doesNotMatch(journalCss, /\.photo-viewer-toolbar::before/);
});

test('文件设置在常见手机宽度下改为单列并保持可读字号', () => {
    assert.match(recordEditorJs, /class="record-editor-grid record-editor-files-grid"/);
    assert.match(journalCss, /@media \(max-width: 540px\)[\s\S]*\.record-editor-files-grid\s*{[\s\S]*grid-template-columns: minmax\(0, 1fr\);[\s\S]*gap: 16px;/);
    assert.match(recordEditorJs, /dialog\.className = 'record-editor entry-sheet'[\s\S]*<details class="record-editor-files">/);
    assert.match(journalCss, /@media \(max-width: 760px\), \(pointer: coarse\)\s*\{\s*\.record-editor-workbench \{ --editor-font-size: 16px; \}\s*\.record-editor input:not\(\[type="file"\]\),\s*\.record-editor select,\s*\.record-editor textarea \{ font-size: 16px; \}/);
    assert.doesNotMatch(journalCss, /\.record-editor-files (?:input|textarea)[^{]*\{[^}]*font-size:\s*(?:[0-9]|1[0-5])px/);
});

test('图片与视频初始居中适配舞台且平移不会完全移出屏幕', () => {
    assert.match(appJs, /function fitPhotoToStage/);
    assert.match(appJs, /function getInitialPhotoScale/);
    assert.match(appJs, /function getMinimumPhotoScale/);
    assert.match(appJs, /function getMaximumPhotoScale/);
    assert.match(appJs, /function constrainPhotoViewerTransform\(\)/);
    assert.match(appJs, /function getPhotoViewerBounds\(\)/);
    assert.match(photoViewerTransformJs, /function getPhotoViewerAxisTranslateLimit/);
    assert.match(photoViewerTransformJs, /function getPhotoViewerRenderMetrics/);
    assert.match(appJs, /image\.addEventListener\('load', \(\) => \{ void revealPhotoViewerImage\(image\); \}, \{ once: true, signal \}\)/);
    assert.match(appJs, /await image\.decode\(\);[\s\S]*photoViewerRevealFrame = requestAnimationFrame\(\(\) => \{[\s\S]*if \(image !== getViewerMedia\(\)\) return;[\s\S]*fitPhotoToStage\(\);[\s\S]*layer\.animate/);
    assert.match(appJs, /cancelAnimationFrame\(photoViewerRevealFrame\);/);
    assert.match(appJs, /view\.handoff\.animation\.cancel\(\);/);
    assert.match(photoViewerTransformJs, /const fitScale = Math\.min\(stageWidth \/ naturalWidth, stageHeight \/ naturalHeight\);/);
    assert.match(photoViewerTransformJs, /return allowUpscale \? fitScale : Math\.min\(1, fitScale\);/);
    assert.match(appJs, /allowUpscale: media\.matches\('\[data-video-viewer-video\]'\)/);
    assert.match(appJs, /photoViewerState\.scale = getInitialPhotoScale\(stage, media\);/);
    assert.match(appJs, /photoViewerState\.initialScale = photoViewerState\.scale;/);
    assert.match(appJs, /document\.addEventListener\('fullscreenchange', handlePhotoViewerFullscreenChange\);/);
    assert.match(appJs, /function handleViewportResize\(\)[\s\S]*schedulePhotoViewerFit\(\);/);
    assert.match(appJs, /new ResizeObserver\(\(\) => schedulePhotoViewerFit\(\)\)/);
    assert.match(appJs, /function stopObservingPhotoViewerStage\(\)[\s\S]*photoViewerStageResizeObserver\?\.disconnect\(\);/);
    assert.match(photoViewerTransformJs, /return Math\.min\(PHOTO_VIEWER_MIN_SCALE_BASE, initialScale \* PHOTO_VIEWER_MIN_SCALE_RATIO\);/);
    assert.match(photoViewerTransformJs, /return Math\.max\(PHOTO_VIEWER_MAX_SCALE_BASE, initialScale \* PHOTO_VIEWER_MAX_SCALE_RATIO\);/);
    assert.doesNotMatch(appJs, /const PHOTO_VIEWER_MIN_SCALE = 0\.5;/);
    assert.doesNotMatch(appJs, /const PHOTO_VIEWER_MAX_SCALE = 5;/);
    assert.match(appJs, /clamp\(previousScale \* factor, getMinimumPhotoScale\(\), getMaximumPhotoScale\(\)\)/);
    assert.match(appJs, /clamp\(start\.scale \* \(current\.distance \/ Math\.max\(start\.distance, 1\)\), getMinimumPhotoScale\(\), getMaximumPhotoScale\(\)\)/);
    assert.match(appJs, /constrainPhotoViewerTransform\(\);[\s\S]*frame\.style\.transform/);
    assert.match(appJs, /photoViewerState\.translateX = 0;[\s\S]*photoViewerState\.translateY = 0;/);
    assert.match(appJs, /function getViewerMediaSourceSize\([\s\S]*media\.videoWidth[\s\S]*media\.naturalWidth/);
    assert.match(appJs, /getPhotoViewerRenderMetrics\(\{[\s\S]*naturalWidth: sourceSize\.width,[\s\S]*naturalHeight: sourceSize\.height,[\s\S]*scale: photoViewerState\.scale/);
    assert.match(appJs, /function handlePhotoWheel\(event\) \{\s*if \(!photoViewerState \|\| !event\.target\.closest\?\.\('\[data-photo-viewer-stage\]'\)\) \{/);
    assert.match(appJs, /photoGestureState\.suppressClick = true;[\s\S]*updatePhotoViewerTransform\(\);/);
    assert.match(appJs, /if \(photoGestureState\.suppressClick\) \{[\s\S]*photoGestureState\.suppressClick = false;[\s\S]*return;/);
    assert.doesNotMatch(appJs, /frame\.style\.transform = `translate3d/);
    assert.doesNotMatch(appJs, /image\.style\.transform = `[^`]*scale\(/);
    assert.doesNotMatch(journalCss, /\.photo-viewer-(?:media-frame|media)\s*\{[^}]*will-change:\s*transform/);
    assert.doesNotMatch(photoViewerTransformJs, /initialScale > 0 \? initialScale : 1/);
    assert.doesNotMatch(appJs, /initialScale: photoViewerState\.initialScale/);
    assert.doesNotMatch(appJs, /photoViewerState\.rotation = start\.rotation \+ current\.angle - start\.angle;/);
    assert.doesNotMatch(appJs, /pinchStart = \{[\s\S]*rotation: photoViewerState\.rotation/);
});
