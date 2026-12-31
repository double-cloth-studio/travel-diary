import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';
import { normalizeTravelLocation } from '../js/location.mjs';
import { createMobilePageCurlFrames, createPageCurlFrames } from '../js/page-curl.mjs';
import * as bookSnapshot from '../js/book-snapshot.mjs';
import { mountDesktopTurn } from '../js/book-pages.mjs';
import { bindRibbon } from '../js/book-ribbon.mjs';
import { createPaper, solvePaper } from '../js/paper-model.mjs';
import { BOOK, bookSection, coverCamera, coverHinge, coverPlane, projectBookPoint, sampleCover, spineOpening } from '../js/book-model.mjs';

globalThis.document = { addEventListener() {} };
const app = await loadBrowserModule(new URL('../js/app.js', import.meta.url), `
export { getRecordMedia, buildMediaGallery, renderPhotoSleeveItem, parseRoute, deriveTravelModel, normalizePhotoIndex, hasRecordNoteContent, renderMediaOverview,
    renderLedgerGroups, restoreYearBookmarks, bindGlobalEvents, scheduleSheetViewport, beginTouchPress, loadJournalFonts, renderWithPageTurn, renderWithBookCover, clearPageTurn, waitForPageTurnAssets, observePhotoSleeveMedia, getTurnDirection, scheduleSearchRouteUpdate, syncRouteFromHash,
    applySearchRouteUpdate, syncPhotoSleevePreviewRows, queuePhotoSleevePreviewSync, syncProfilePictureImages, isMobileContextPanelDismissTarget, createCoverMotion, getEntryTitleSize,
    deleteTravelRecord, requestRecordDeletion, renderEmptyArchiveState, matchesMediaFilter, formatMediaReferenceError, trapPanelFocus, handleDocumentClick,
    restoreFocus, handleDocumentKeydown, updateLedgerRoute, serializeRoute, getRememberedLedgerView, rememberLedgerView, getTripRoutePlaces,
    syncPhotoMoreControlsLayout, syncVideoMoreControlsLayout, fitPhotoToStage, updatePhotoViewerTransform, stopPhotoRotation, getInitialPhotoScale,
    getPhotoViewerBounds, constrainPhotoViewerTransform, getPhotoViewerBackgroundColor, updatePhotoViewerBackground, toggleViewerFullscreen, syncViewerFullscreenButton };
export function stubStorageImport(importer) {
    const saved = { activeRoute, openMediaManager, pendingStorageAction, media: storageImports.media };
    storageImports.media = importer;
    openMediaManager = null;
    return {
        open() {
            activeRoute = { name: 'preface', params: { panel: 'media' } };
            return useStorageTool('media', () => openMediaManager());
        },
        leave() { activeRoute = { name: 'ledger', params: {} }; },
        restore() {
            ({ activeRoute, openMediaManager, pendingStorageAction } = saved);
            storageImports.media = saved.media;
            storageLoads.clear();
        }
    };
}
export function stubSearchNavigation(route) {
    const originals = { navigateTo, activeRoute };
    const calls = [];
    activeRoute = route;
    navigateTo = (next, options) => calls.push({ next, options });
    return { calls, restore() { ({ navigateTo, activeRoute } = originals); } };
}
export function testReadingDirection(records, previous, next, context = '#ledger') {
    const saved = { travelModel, lastReadingHash };
    travelModel = deriveTravelModel(records);
    lastReadingHash = context;
    try { return getTurnDirection(previous === null ? null : parseRoute(previous), parseRoute(next)); }
    finally { ({ travelModel, lastReadingHash } = saved); }
}
export function stubReadingOrder(records, pages) {
    const saved = { travelModel, lastReadingHash, activeRoute };
    const previous = { leftPage: refs.leftPage, rightPage: refs.rightPage, status: refs.status };
    Object.assign(refs, pages);
    travelModel = deriveTravelModel(records);
    return {
        records: travelModel.records,
        areas: travelModel.countries.flatMap(country => country.areas),
        ledger: getLedgerRecords,
        renderDirectory(params) {
            const original = setPages;
            setPages = () => {};
            try { renderLedger(params, { updateLedgerList: true }); }
            finally { setPages = original; }
        },
        read(record, hash) {
            activeRoute = { name: 'entry', params: { id: record.id } };
            lastReadingHash = hash;
            return getEntryNavigation(record);
        },
        retry: retryEntryMarkdown,
        restore() {
            ({ travelModel, lastReadingHash, activeRoute } = saved);
            Object.assign(refs, previous);
        }
    };
}
export function stopTestPageMedia(...images) {
    images.forEach(image => pageMediaObservers.get(image)?.());
}
export function getTestPageMediaLoad(image) {
    return pageMediaLoads.get(image);
}
export function getTestPreviewMedia(html) {
    return pendingPhotoSleeves.get(/data-preview-photos="([0-9]+)"/.exec(html)?.[1])?.media;
}
export { pageEdgeTurn, renderDetailPageTurns };
export function stubPageTurns(pageTurns, pages = {}) {
    const previous = { pageTurns: refs.pageTurns, leftPage: refs.leftPage, rightPage: refs.rightPage, spread: refs.spread };
    Object.assign(refs, pages, { pageTurns });
    return () => Object.assign(refs, previous);
}
export function renderTestEntry(record, navigation, { returnHash = '#ledger', missing = false, from } = {}) {
    const originals = { setPages, getEntryNavigation, travelModel, lastReadingHash };
    let result;
    setPages = (left, right, mode, options = {}) => { result = { left, right, ...options }; };
    getEntryNavigation = () => navigation;
    travelModel = { ...deriveTravelModel([record]), recordsById: new Map(missing ? [] : [[record.id, record]]) };
    lastReadingHash = returnHash;
    try { renderEntryRoute({ id: record.id, from }); return result; }
    finally { ({ setPages, getEntryNavigation, travelModel, lastReadingHash } = originals); }
}
export function renderTestPlace(records, params, photos = false) {
    const originals = { setPages, travelModel };
    let result;
    setPages = (left, right, mode, options = {}) => { result = { left, right, ...options }; };
    travelModel = deriveTravelModel(records);
    try {
        if (photos) renderEntryPhotosRoute(params);
        else renderPlace(params);
        return result;
    }
    finally { ({ setPages, travelModel } = originals); }
}
export function renderTestTrip(records, params) {
    const originals = { setPages, travelModel };
    let result;
    setPages = (left, right, mode, options = {}) => { result = { left, right, mode, ...options }; };
    travelModel = deriveTravelModel(records);
    try { renderTrip(params); return result; }
    finally { ({ setPages, travelModel } = originals); }
}
export function syncTestMediaOverview(overview) {
    const original = refs.leftPage;
    refs.leftPage = { querySelector: () => overview };
    try { syncMediaOverviewDisclosure(); }
    finally { refs.leftPage = original; }
}
export function renderTestSummary(records, route, params = {}) {
    const originals = { setPages, travelModel };
    let result;
    setPages = (left, right) => { result = { left, right }; };
    travelModel = deriveTravelModel(records);
    try {
        if (route === 'preface') renderPreface();
        else if (route === 'archive') renderArchive(params);
        else renderLedger(params);
        return result;
    }
    finally { ({ setPages, travelModel } = originals); }
}
export function stubViewerNavigation(state) {
    const originals = { photoViewerState, renderPhotoViewer, resetPhotoTransform };
    const calls = [];
    photoViewerState = state;
    renderPhotoViewer = () => calls.push('render');
    resetPhotoTransform = () => calls.push('reset');
    return {
        calls, show: showPhotoAt, action: handlePhotoViewerAction,
        restore() { ({ photoViewerState, renderPhotoViewer, resetPhotoTransform } = originals); }
    };
}
export function stubViewerImageReveal(image) {
    const originals = { getViewerMedia, getPhotoViewerRoot, fitPhotoToStage, updatePhotoViewerBackground, showViewerMediaError, clearPhotoViewerLoading };
    const calls = [];
    let current = image;
    getViewerMedia = () => current;
    getPhotoViewerRoot = () => ({ querySelector: selector => ({ remove: () => calls.push(
        selector === '.photo-viewer-preview' ? 'remove-preview' : 'remove-previous') }) });
    fitPhotoToStage = () => calls.push('fit');
    updatePhotoViewerBackground = () => calls.push('background');
    showViewerMediaError = () => calls.push('error');
    clearPhotoViewerLoading = () => calls.push('clear-loading');
    image.closest = () => ({ style: { set visibility(value) { calls.push(['visibility', value]); } } });
    return {
        calls, reveal: () => revealPhotoViewerImage(image), change: value => { current = value; },
        restore() { ({ getViewerMedia, getPhotoViewerRoot, fitPhotoToStage, updatePhotoViewerBackground, showViewerMediaError, clearPhotoViewerLoading } = originals); }
    };
}
export function stubReadingRoutes(records) {
    const originals = { renderLedger, renderCover, renderPreface, renderEntryRoute, renderEntryPhotosRoute,
        renderWithPageTurn, clearPageTurn, restoreFocus,
        restoreReadingScrollPosition, travelModel, activeRoute, renderedPageHash, lastReadingHash,
        shell: refs.shell, spine: refs.spine, lastLedgerView, pageTurnCleanup, pendingPageTurn, pendingPageFocus,
        closedBookReadingContext };
    const calls = [];
    const turns = [];
    let deferred = false;
    let pending;
    renderLedger = () => calls.push('ledger');
    renderCover = () => calls.push('cover');
    renderPreface = () => calls.push('preface');
    renderEntryRoute = params => calls.push('entry:' + params.id);
    renderEntryPhotosRoute = () => calls.push('photos');
    clearPageTurn = () => {};
    refs.spine = { querySelectorAll: () => [] };
    restoreFocus = () => {};
    restoreReadingScrollPosition = () => {};
    renderWithPageTurn = (render, options) => {
        calls.push(options.animate ? 'turn' : 'direct');
        turns.push(options);
        if (deferred) pending = render;
        else render();
    };
    refs.shell = { dataset: {} };
    travelModel = records ? deriveTravelModel(records) : { recordsById: new Map([['a', { id: 'a' }], ['b', { id: 'b' }]]) };
    activeRoute = null;
    renderedPageHash = '';
    lastReadingHash = '#ledger?view=notes';
    return {
        calls,
        turns,
        defer: () => { deferred = true; },
        finish: () => pending?.(),
        render: renderRoute,
        navigate: navigateTo,
        enableMotion() {
            ({ renderWithPageTurn, clearPageTurn, restoreReadingScrollPosition } = originals);
            refs.shell.append = (...children) => originals.shell.append(...children);
            refs.spine.getBoundingClientRect = () => ({ bottom: 80 });
        },
        moving: () => { pageTurnCleanup = () => {}; },
        queue: () => { pendingPageTurn = { renderFn: () => calls.push('queued') }; },
        queued: () => Boolean(pendingPageTurn),
        turnDirection: () => pendingPageTurn?.options.direction,
        closed: () => closedBookReadingContext,
        invalidate: () => { renderedPageHash = ''; },
        restore() {
            ({ renderLedger, renderCover, renderPreface, renderEntryRoute, renderEntryPhotosRoute,
                renderWithPageTurn, clearPageTurn, restoreFocus,
                restoreReadingScrollPosition, travelModel, activeRoute, renderedPageHash,
                lastReadingHash, lastLedgerView, pageTurnCleanup, pendingPageTurn, pendingPageFocus,
                closedBookReadingContext } = originals);
            refs.shell = originals.shell;
            refs.spine = originals.spine;
        }
    };
}
export function setTestState(values) {
    if (values.shell) refs.shell = values.shell;
    if ('ribbonBinding' in values) ribbonBinding = values.ribbonBinding;
    if (values.closedBookCover) refs.closedBookCover = values.closedBookCover;
    if (values.spread) refs.spread = values.spread;
    if (values.leftPage) refs.leftPage = values.leftPage;
    if ('pageTurns' in values) refs.pageTurns = values.pageTurns;
    if (values.rightPage) refs.rightPage = values.rightPage;
    if (values.route) activeRoute = values.route;
    if (values.stage) refs.stage = values.stage;
    if (values.observer) photoSleeveResizeObserver = values.observer;
    if (values.sleeve) observedPhotoSleeves.add(values.sleeve);
}
export { refreshTravelModel, focusMobileContextPanel, captureReadingAnchor, restoreReadingAnchor };
export function stubReadingStack(stack) {
    const saved = { readingStack, readingAnchor, spine: refs.spine };
    readingStack = () => stack;
    refs.spine = { getBoundingClientRect: () => ({ bottom: 84 }) };
    return () => {
        ({ readingStack, readingAnchor } = saved);
        refs.spine = saved.spine;
    };
}
export function getTestJournal() { return { travelModel, profileOwnerName }; }
export function stubContextPanel(panel) {
    const previous = { panel: refs.rightPage, isMobileContextPanelOpen };
    refs.rightPage = panel;
    isMobileContextPanelOpen = true;
    return () => {
        refs.rightPage = previous.panel;
        isMobileContextPanelOpen = previous.isMobileContextPanelOpen;
    };
}
export function stubBookReadingRoutes() {
    const originals = { restoreReadingScrollPosition, closedBookReadingContext,
        lastReadingScrollPosition, leftPage: refs.leftPage, rightPage: refs.rightPage };
    const scenario = stubReadingRoutes();
    restoreReadingScrollPosition = originals.restoreReadingScrollPosition;
    closedBookReadingContext = null;
    refs.leftPage = { scrollTop: 0 };
    refs.rightPage = { scrollTop: 0 };
    return {
        render(hash) {
            scenario.render(parseRoute(hash), { animate: false });
        },
        position(left, right, windowY) {
            refs.leftPage.scrollTop = left;
            refs.rightPage.scrollTop = right;
            window.scrollTo(0, windowY);
        },
        getPosition: () => [refs.leftPage.scrollTop, refs.rightPage.scrollTop, window.scrollY],
        setLedgerGroups(groups, years = null) {
            refs.leftPage.querySelector = selector => selector === '.year-bookmarks' ? years : null;
            refs.leftPage.querySelectorAll = selector => {
                if (selector === '.year-bookmarks' && years) return [years];
                return selector === '#ledgerList .ledger-deferred' ? groups : [];
            };
        },
        rememberBackground: rememberReadingContext,
        open() {
            const original = navigateTo;
            let hash;
            navigateTo = next => { hash = next; };
            try {
                handleDocumentClick({ preventDefault() {}, target: {
                    closest: selector => selector === '[data-action="open-book"]' ? {} : null
                } });
                return hash;
            } finally { navigateTo = original; }
        },
        restore() {
            scenario.restore();
            ({ closedBookReadingContext, lastReadingScrollPosition } = originals);
            refs.leftPage = originals.leftPage;
            refs.rightPage = originals.rightPage;
        }
    };
}
`);
delete globalThis.document;

test('章节链接只在有查询时添加问号，地点与筛选中的保留符号完整往返', () => {
    assert.equal(app.serializeRoute({ name: 'archive', params: {} }), '#archive');
    assert.equal(app.serializeRoute({ name: 'entry', params: { id: 'a &+?#' } }), '#entry?id=a+%26%2B%3F%23');
    const place = { country: 'CN', area: '上海', locality: '外滩 + #1' };
    assert.deepEqual(app.parseRoute(app.serializeRoute({ name: 'place', params: place })).params, place);
    const params = { q: '海 & 风+#', year: ['2024', '2025'], view: 'notes' };
    const link = app.serializeRoute({ name: 'ledger', params });
    assert.equal(app.parseRoute(link).params.q, params.q);
    assert.deepEqual(app.parseRoute(link).params.year, params.year);
    assert.equal(app.serializeRoute({ name: 'unknown', params }), '#cover');
});

test('媒体概览仅统计可展示的附件，日期按日记排序并链接到媒体最多的一篇', () => {
    const records = app.deriveTravelModel([
        { date: '2026-10-02', descTitle: '河边 <散步>', photo_folder: 'data/photos/a', photos: ['a.jpg', 'b.jpg'], video_folder: 'data/videos/a', videos: ['a.mp4'], locality: '南京市' },
        { date: '2026-10-01', descTitle: '园林', photo_folder: 'data/photos/b', photos: ['c.jpg'], locality: '苏州市' },
        { date: '2026-09-01', descTitle: '无附件', photos: [], locationKey: 'CN|浙江|杭州' },
        { date: '2026-08-01', descTitle: '缺少目录', photos: ['unavailable.jpg'] }
    ].map(record => normalizeTravelLocation({ country_code: 'CN', admin_area: '江苏省', ...record }))).records;
    const html = app.renderMediaOverview(records);
    assert.match(html, /<dt>附件总数<\/dt><dd>4 项/);
    assert.match(html, /<dt>所属日记<\/dt><dd>2 篇/);
    assert.match(html, /2026-10-01 — 2026-10-02/);
    assert.match(html, /2 个记录日、2 个地点/);
    assert.match(html, /图片占 75%，视频占 25%/);
    assert.match(html, /平均 2\.0 项附件/);
    assert.match(html, /媒体最多的一篇 · 3 项/);
    assert.match(html, /河边 &lt;散步&gt;/);
    assert.match(html, new RegExp(`href="#entry\\?id=${encodeURIComponent(records.find(record => record.descTitle === '河边 <散步>').id)}"`));
    assert.doesNotMatch(html, /2026-09-01|2026-08-01|NaN|Infinity/);
});

test('筛选和虚拟行重挂载不会改变相纸朝向或混用查看器序号', () => {
    const { media } = app.buildMediaGallery([
        { photo_folder: 'data/photos/a', photos: ['one.jpg', 'two.jpg'] },
        { video_folder: 'data/videos/b', videos: ['lake.webm'] }
    ], true);
    assert.deepEqual(media.map(item => item.albumIndex), [0, 1, 2]);
    const result = app.renderPhotoSleeveItem(media[2], 0);
    assert.match(result, /data-media-index="0" data-album-index="2"/);
    assert.equal(app.renderPhotoSleeveItem(media[2], 0), result);
    assert.doesNotMatch(app.renderPhotoSleeveItem(media[2], 2), /data-album-index/);
});

test('单篇和空媒体概览不产生误导的比例或最多日记', () => {
    const html = app.renderMediaOverview([{ date: '2026-10-01', video_folder: 'data/videos/a', videos: ['a.mp4'] }]);
    assert.match(html, /本批附件全部为视频/);
    assert.match(html, /1 个记录日/);
    assert.doesNotMatch(html, /平均|媒体最多的一篇|—/);
    const empty = app.renderMediaOverview([]);
    assert.match(empty, /暂无可统计的图片或视频/);
    assert.doesNotMatch(empty, /NaN|Infinity|占|平均|暂无日期/);
});

test('媒体概览桌面固定展开且禁止开合，手机默认收起并保留手动开关', t => {
    const original = globalThis.window;
    t.after(() => { globalThis.window = original; });
    let mobile = false;
    globalThis.window = { matchMedia: () => ({ matches: mobile }) };
    const attributes = {};
    const summary = {
        setAttribute: (key, value) => { attributes[key] = value; },
        removeAttribute: key => { delete attributes[key]; },
    };
    const overview = { dataset: {}, open: false, querySelector: () => summary };
    app.syncTestMediaOverview(overview);
    assert.equal(overview.open, true);
    assert.equal(summary.tabIndex, -1);
    assert.equal(attributes.role, 'heading');
    let prevented = false;
    summary.onclick({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    mobile = true;
    app.syncTestMediaOverview(overview);
    assert.equal(overview.open, false);
    assert.equal(summary.tabIndex, 0);
    assert.equal(attributes.role, undefined);
    prevented = false;
    summary.onclick({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false);
    overview.open = true;
    app.syncTestMediaOverview(overview);
    assert.equal(overview.open, true);
    mobile = false;
    app.syncTestMediaOverview(overview);
    assert.equal(overview.open, true);
});

test('省份媒体汇总覆盖各篇日记，排除其他省份和同名国外行政区', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    const records = [
        { date: '2026-10-01', country_code: 'CN', admin_area: '江苏省', locality: '苏州市', photo_folder: 'data/photos/suzhou', photos: ['river.jpg', 'garden.jpg'], videos: [] },
        { date: '2026-10-02', country_code: 'CN', admin_area: '江苏省', locality: '南京市', photo_folder: 'data/photos/nanjing', photos: ['gate.jpg', 'lake.jpg'], video_folder: 'data/videos/nanjing', videos: ['walk.mp4'] },
        { date: '2026-10-03', country_code: 'CN', admin_area: '浙江省', locality: '杭州市', photo_folder: 'data/photos/hangzhou', photos: ['other.jpg'] },
        { date: '2026-10-04', country_code: 'US', admin_area: '江苏省', locality: '海外', photo_folder: 'data/photos/foreign', photos: ['foreign.jpg'] }
    ].map(normalizeTravelLocation);
    const params = { country: 'CN', area: '江苏省', locality: '' };
    const preview = app.renderTestPlace(records, params);
    assert.equal((preview.left.match(/data-action="open-media-viewer"/g) || []).length, 0, '预览挂载后才按实际列数创建三行');
    assert.equal(app.getTestPreviewMedia(preview.left).length, 5);
    assert.match(preview.left, /photo-sleeve-preview/);
    assert.match(preview.left, /data-preview-rows="3"/);
    assert.match(preview.left, /href="#photos\?country=CN&amp;area=%E6%B1%9F%E8%8B%8F%E7%9C%81"/);
    assert.doesNotMatch(preview.left, /other\.jpg|foreign\.jpg/);
    assert.match(preview.right, /苏州市/);
    assert.match(preview.right, /南京市/);

    const route = app.parseRoute(app.serializeRoute({ name: 'photos', params }));
    assert.deepEqual(route.params, params);
    const full = app.renderTestPlace(records, route.params, true);
    assert.equal((full.right.match(/data-action="open-media-viewer"/g) || []).length, 5);
    assert.doesNotMatch(full.right, /photo-sleeve-preview|other\.jpg|foreign\.jpg/);
    assert.match(full.left, /4 张图片 · 1 个视频/);
    assert.equal((full.right.match(/class="photo-sleeve-group-heading"/g) || []).length, 2);
    assert.ok(full.right.indexOf('2026-10-02') < full.right.indexOf('data-media-name="gate.jpg"'));
    assert.ok(full.right.indexOf('data-media-name="walk.mp4"') < full.right.indexOf('2026-10-01'));
    assert.ok(full.right.indexOf('2026-10-01') < full.right.indexOf('data-media-name="river.jpg"'));
    assert.deepEqual([...full.right.matchAll(/data-media-index="(\d+)"/g)].map(match => Number(match[1])), [0, 1, 2, 3, 4]);
    assert.doesNotMatch(preview.left, /photo-sleeve-group-heading/);
    assert.match(full.left, /href="#place\?country=CN&amp;area=%E6%B1%9F%E8%8B%8F%E7%9C%81"/);

    const locality = app.renderTestPlace(records, { ...params, locality: '苏州市' }, true);
    assert.equal((locality.right.match(/data-action="open-media-viewer"/g) || []).length, 2);
    assert.doesNotMatch(locality.right, /gate\.jpg|walk\.mp4/);
    assert.match(locality.left, /locality=%E8%8B%8F%E5%B7%9E%E5%B8%82/);
    assert.deepEqual(app.parseRoute('#photos?id=note').params, { id: 'note' });
    assert.equal(app.serializeRoute({ name: 'photos', params: { id: 'note' } }), '#photos?id=note');
});

test('归档入口汇总所有日记的媒体，按日期分组并向后翻页', () => {
    const records = [
        { date: '2026-10-01', country_code: 'CN', admin_area: '江苏省', locality: '苏州市', descTitle: '园林', photo_folder: 'data/photos/old', photos: ['garden.jpg'] },
        { date: '2026-10-03', country_code: 'JP', admin_area: '京都府', locality: '京都市', descTitle: '街头', photo_folder: 'data/photos/new', photos: ['street.jpg'], video_folder: 'data/videos/new', videos: ['walk.mp4'], media_order: ['video:walk.mp4', 'photo:street.jpg'] },
        { date: '2026-10-04', country_code: 'CN', admin_area: '浙江省', locality: '杭州市', descTitle: '无附件', photos: [], videos: [] }
    ].map(normalizeTravelLocation);
    const archive = app.renderTestSummary(records, 'archive', { q: '不匹配的地点' });
    assert.match(archive.left, /href="#photos\?all=1"/);
    assert.match(archive.left, /2 张图片 · 1 个视频/);

    const route = app.parseRoute(app.serializeRoute({ name: 'photos', params: { all: true } }));
    assert.deepEqual(route.params, { all: true });
    const full = app.renderTestPlace(records, route.params, true);
    assert.match(full.left, /<h1>全部媒体<\/h1>/);
    assert.match(full.left, /href="#archive">返回日记归档/);
    assert.match(full.left, /2 张图片 · 1 个视频/);
    assert.match(full.left, /data-media-filters/);
    assert.equal(full.mediaGallery.groupByRecord, true);
    assert.deepEqual(full.mediaGallery.media.map(item => item.name), ['walk.mp4', 'street.jpg', 'garden.jpg']);
    assert.equal((full.right.match(/class="photo-sleeve-group-heading"/g) || []).length, 2);
    assert.ok(full.right.indexOf('2026-10-03') < full.right.indexOf('2026-10-01'));
    assert.doesNotMatch(full.right, /无附件/);
    assert.equal(app.getTurnDirection({ name: 'archive' }, route), 'forward');
    assert.equal(app.getTurnDirection(route, { name: 'archive' }), 'back');

    assert.deepEqual(app.parseRoute('#photos?id=note&all=1').params, { id: 'note' });
    assert.deepEqual(app.parseRoute('#photos?trip=holiday&all=1').params, { trip: 'holiday' });
    assert.equal(app.serializeRoute({ name: 'photos', params: { id: 'note', all: true } }), '#photos?id=note');
    assert.equal(app.serializeRoute({ name: 'photos', params: { trip: 'holiday', all: true } }), '#photos?trip=holiday');
});

test('全部媒体在空档案或无附件时保留归档入口和空状态', () => {
    const noMedia = [{ date: '2026-10-01', country_code: 'CN', admin_area: '江苏省', locality: '苏州市', photos: [], videos: [] }].map(normalizeTravelLocation);
    for (const records of [[], noMedia]) {
        const archive = app.renderTestSummary(records, 'archive');
        assert.match(archive.left, /href="#photos\?all=1"/);
        assert.match(archive.left, /0 张图片 · 0 个视频/);
        const full = app.renderTestPlace(records, { all: true }, true);
        assert.match(full.left, /href="#archive">返回日记归档/);
        assert.match(full.right, /日记中还没有图片或视频附件/);
        assert.doesNotMatch(full.left, /data-media-filters/);
        assert.deepEqual(full.mediaGallery.media, []);
    }
});

test('归档搜索合并同一区域的正文，保留大小写和跨记录短语的匹配规则', () => {
    const records = [
        { admin_area: '江苏省', locality: '苏州市', searchText: 'First Garden' },
        { admin_area: '浙江省', locality: '杭州市', searchText: '西湖' },
        { admin_area: '江苏省', locality: '南京市', searchText: 'Second Bridge' }
    ].map((record, index) => normalizeTravelLocation({ country: '中国', country_code: 'CN', date: '2026-10-01', desc_md: `data/${index}.md`, ...record }));
    const { left } = app.renderTestSummary(records, 'archive', { q: 'GARDEN SECOND' });
    assert.match(left, /江苏省/);
    assert.doesNotMatch(left, /浙江省/);
    assert.match(app.renderTestSummary(records, 'archive', { q: '西湖 bridge' }).left, /没有找到匹配的地点/);
    const all = app.renderTestSummary(records, 'archive', { q: '中国' }).left;
    assert.match(all, /<h2><a href="#place\?country=CN">中国<\/a><\/h2>/);
    assert.match(all, /江苏省/);
    assert.match(all, /浙江省/);
});

test('归档引文只在页首出现，地点纸签和摘要区分日记、行程与目的地', () => {
    const records = [
        ['2026-05-01', 'spring', '洛阳市'],
        ['2026-05-02', 'spring', '开封市'],
        ['2026-05-02', 'spring', '开封市'],
        ['2026-10-04', 'autumn', '洛阳市']
    ].map(([date, trip_id, locality], index) => normalizeTravelLocation({
        country: '中国', country_code: 'CN', admin_area: '河南省', locality, trip_id, date,
        desc_md: `data/note-${index}.md`, descTitle: '再看 <洛阳> & 秋色', searchText: locality
    }));
    const { left, right } = app.renderTestSummary(records, 'archive');
    assert.equal(left.match(/<blockquote/g)?.length, 1);
    assert.match(left, /<h1>日记归档<\/h1>[\s\S]*<blockquote class="page-copy" lang="en">“I was surprised,[\s\S]*<\/blockquote>\s*<\/header>[\s\S]*id="archiveSearch"[\s\S]*class="archive-country-list"/);
    const tag = left.match(/<a class="luggage-tag" href="([^"]+)">([\s\S]*?)<\/a>/);
    assert.equal(app.parseRoute(tag[1]).params.area, records[0].adminAreaKey);
    assert.match(tag[2], /<strong>河南省<\/strong>[\s\S]*2 次到访[\s\S]*2 个地点[\s\S]*最近到访 <time>2026-10-04<\/time>/);
    assert.deepEqual([...right.matchAll(/<dt>(\d+)<\/dt><dd>([^<]+)<\/dd>/g)].map(match => match.slice(1)), [
        ['4', '篇日记'], ['2', '趟行程'], ['2', '个目的地']
    ]);
    assert.match(right, /复访地点<\/span>\s*<strong>1<\/strong>/);
    assert.match(right, /href="#entry\?id=note-3">\s*<span>最新日记<\/span>\s*<time>2026-10-04<\/time>\s*<strong>再看 &lt;洛阳&gt; &amp; 秋色<\/strong>\s*<small>中国 · 河南省 · 洛阳市<\/small>/);
    assert.match(right, /到访最多 · 覆盖最广/);
    assert.doesNotMatch(right, /overview-location-secondary/);
    assert.match(right, /overview-repeat-location[\s\S]*河南省 · 洛阳市[\s\S]*<time>2026-05-01<\/time> 至 <time>2026-10-04<\/time>/);
    assert.equal(app.renderTestSummary(records, 'archive', { q: '无匹配地点' }).right, right);
});

test('到访最多与覆盖最广的地区不同则分别保留链接，复访地点完整列出', () => {
    const records = ['春', '秋'].flatMap((trip_id, index) => ['郑州', '洛阳', '开封', '安阳'].map(locality => ({
        trip_id, date: index ? '2025-10-01' : '2025-04-01', admin_area: '河南省', locality
    }))).concat(['苏州', '南京', '扬州', '常州', '无锡'].map(locality => ({
        trip_id: '夏', date: '2025-07-01', admin_area: '江苏省', locality
    }))).map((record, index) => normalizeTravelLocation({ ...record, country: '中国', country_code: 'CN', desc_md: `data/${index}.md` }));
    const { right } = app.renderTestSummary(records, 'archive');
    const places = [...right.matchAll(/class="overview-insight overview-[^"]+" href="([^"]+)"/g)].map(match => app.parseRoute(match[1]).params);
    assert.deepEqual(places.map(place => place.area), ['CN|河南省', 'CN|江苏省', ...Array(4).fill('CN|河南省')]);
    assert.deepEqual(places.slice(2).map(place => place.locality), records.slice(0, 4).map(record => record.locationKey));
    assert.match(right, /到访最多<\/span>\s*<strong>河南省<\/strong>/);
    assert.match(right, /覆盖最广<\/span>\s*<strong>江苏省<\/strong>/);
});

test('足迹摘要在无记录时提供引导，正文失败时保留可重试的日记入口', () => {
    const empty = app.renderTestSummary([], 'archive').right;
    assert.match(empty, /足迹摘要[\s\S]*写下第一篇日记/);
    assert.doesNotMatch(empty, /统计时段|最新日记|0 \/ 0|未知/);
    const record = normalizeTravelLocation({
        country: '新加坡', country_code: 'SG', date: '2025-03-10', locality: '新加坡',
        desc_md: 'data/missing.md', descLoadFailed: true
    });
    const { right } = app.renderTestSummary([record], 'archive');
    assert.match(right, /href="#entry\?id=missing"[\s\S]*新加坡[\s\S]*正文加载失败，打开日记可重试/);
    assert.doesNotMatch(right, /最长记录间隔|地点回顾|暂无地点/);
});

test('行程跨日期排序，同日维持录入顺序，筛选单篇仍显示整段行程', () => {
    const records = [
        { date: '2026-10-02', trip_id: 'holiday', locality: '杭州', searchText: '唯一命中' },
        { date: '2026-10-01', trip_id: 'other', locality: '北京', searchText: '' },
        { date: '2026-10-01', trip_id: 'holiday', locality: '苏州', searchText: '' },
        { date: '2026-10-01', trip_id: 'holiday', locality: '南京', searchText: '' }
    ].map((record, index) => normalizeTravelLocation({ country_code: 'CN', desc_md: `data/${index}.md`, ...record }));
    const { left } = app.renderTestSummary(records, 'ledger', { q: '唯一命中', view: 'trips' });
    assert.match(left, /苏州 → 南京 → 杭州/);
    assert.match(left, /3 篇笔记/);
    assert.match(left, /打开行程 2/);
    assert.doesNotMatch(left, /北京/);
});

test('没有媒体的省份保留记录列表，空附件页提供返回入口', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    const records = [{ date: '2026-10-01', country_code: 'CN', admin_area: '江苏省', locality: '苏州市', photos: [], videos: [] }].map(normalizeTravelLocation);
    const params = { country: 'CN', area: '江苏省', locality: '' };
    const preview = app.renderTestPlace(records, params);
    assert.doesNotMatch(preview.left, /photo-sleeve/);
    assert.match(preview.right, /ledger-entry/);
    for (const data of [records, []]) {
        const full = app.renderTestPlace(data, params, true);
        assert.match(full.left, /返回地点档案/);
        assert.match(full.left, /0 张图片 · 0 个视频/);
        assert.match(full.right, /这个地点还没有图片或视频附件/);
    }
});

test('行程媒体覆盖沿途日记，附件路由保持行程范围、分组和返回入口', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    const records = [
        { date: '2026-10-02', trip_id: 'holiday', locality: '南京市', descTitle: '南京', photos: ['gate.jpg'], videos: ['walk.mp4'] },
        { date: '2026-10-01', trip_id: 'holiday', locality: '苏州市', descTitle: '苏州', photos: ['river.jpg', 'street.jpg', 'garden.jpg'] },
        { date: '2026-10-03', trip_id: 'other', locality: '苏州市', photos: ['other.jpg'] }
    ].map(record => normalizeTravelLocation({ country_code: 'CN', admin_area: '江苏省', photo_folder: 'data/photos', video_folder: 'data/videos', ...record }));
    const preview = app.renderTestTrip(records, { id: 'trip:holiday' });
    assert.match(preview.left, /href="#photos\?trip=trip%3Aholiday"/);
    const single = app.renderTestTrip(records, { id: 'trip:other' });
    assert.match(single.left, /href="#photos\?trip=trip%3Aother"[^>]+data-trip-album>\s*查看行程相册（1 项）/);
    assert.doesNotMatch(app.renderTestTrip([{ ...records[2], photos: [] }], { id: 'trip:other' }).left, /#photos/);
    assert.match(preview.left, /2 篇日记<\/span> · <span>2 个目的地<\/span> · <span>4 张图片<\/span> · <span>1 个视频/);
    assert.match(preview.left, /data-preview-rows="3"/);
    assert.deepEqual(app.getTestPreviewMedia(preview.left).map(item => item.name).sort(), ['garden.jpg', 'gate.jpg', 'river.jpg', 'street.jpg', 'walk.mp4']);
    assert.doesNotMatch(preview.left + preview.right, /other\.jpg/);
    const params = { trip: 'trip:holiday' };
    const route = app.parseRoute(app.serializeRoute({ name: 'photos', params }));
    assert.deepEqual(route.params, params);
    const full = app.renderTestPlace(records, route.params, true);
    assert.match(full.left, /href="#trip\?id=trip%3Aholiday">返回行程详情/);
    assert.match(full.left, /4 张图片 · 1 个视频/);
    assert.equal((full.right.match(/class="photo-sleeve-group-heading"/g) || []).length, 2);
    assert.equal((full.right.match(/data-action="open-media-viewer"/g) || []).length, 5);
    assert.ok(full.right.indexOf('river.jpg') < full.right.indexOf('gate.jpg'));
    assert.doesNotMatch(full.right, /photo-sleeve-preview|other\.jpg/);
    const empty = app.renderTestPlace([], params, true);
    assert.match(empty.left, /没有找到这次行程/);
    assert.match(empty.right, /这次行程还没有图片或视频附件/);
});

test('搜索保留原输入和中间选区，Tab 离开后保持下一控件焦点', t => {
    const previous = globalThis.document;
    const input = { id: 'ledgerSearch', value: ' axbc ', selectionStart: 2, selectionEnd: 3, selectionDirection: 'backward' };
    const navigation = app.stubSearchNavigation({ name: 'ledger', params: { q: 'abc' } });
    globalThis.document = { activeElement: input, getElementById: () => input };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    app.applySearchRouteUpdate({ id: input.id, value: input.value });
    assert.deepEqual(navigation.calls[0].options.searchInputState, { value: ' axbc ', start: 2, end: 3, direction: 'backward' });
    globalThis.document.activeElement = { id: 'ledgerFilterButton' };
    app.applySearchRouteUpdate({ id: input.id, value: 'abcz' });
    assert.equal(navigation.calls[1].options.focusId, 'ledgerFilterButton');
    assert.equal(navigation.calls[1].options.searchInputState, null);
});

test('恢复搜索焦点保留选区，单选排序聚焦可见按钮', t => {
    const previous = { document: globalThis.document, frame: globalThis.requestAnimationFrame };
    const calls = [];
    const input = { value: 'axbc', focus: () => calls.push('input'), setSelectionRange: (...args) => calls.push(args) };
    const sortButton = { focus: () => calls.push('sort') };
    globalThis.document = { getElementById: id => ({ ledgerSearch: input, ledgerSortButton: sortButton })[id] };
    globalThis.requestAnimationFrame = callback => callback();
    t.after(() => { globalThis.document = previous.document; globalThis.requestAnimationFrame = previous.frame; });
    app.restoreFocus({ focusId: 'ledgerSearch', searchInputState: { value: ' axbc ', start: 2, end: 3, direction: 'backward' } });
    assert.equal(input.value, ' axbc ');
    assert.deepEqual(calls, ['input', [2, 3, 'backward']]);
    app.restoreFocus({ focusId: 'ledgerSort' });
    assert.equal(calls.at(-1), 'sort');
});

test('点击年份筛选纳入尚未完成防抖的搜索，重置仍清空全部条件', t => {
    const previous = globalThis.document;
    const navigation = app.stubSearchNavigation({ name: 'ledger', params: { q: '' } });
    globalThis.document = { getElementById: () => ({ value: '杭州' }) };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    app.updateLedgerRoute({ year: ['2025'] });
    assert.equal(navigation.calls[0].next.params.q, '杭州');
    assert.deepEqual(navigation.calls[0].next.params.year, ['2025']);
    app.updateLedgerRoute({ q: '', year: [] });
    assert.equal(navigation.calls[1].next.params.q, '');
});

test('独立条件保留目录菜单，切换国家与行政区或重置必须重建依赖选项', t => {
    const previous = globalThis.document;
    const navigation = app.stubSearchNavigation({ name: 'ledger', params: {} });
    globalThis.document = { getElementById: () => null };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    for (const key of ['locality', 'month', 'media', 'visit', 'note', 'view', 'sort', 'year', 'q']) {
        app.updateLedgerRoute({ [key]: '' });
        assert.equal(navigation.calls.at(-1).options.updateLedgerList, true, key);
    }
    for (const params of [{ country: ['CN'] }, { area: ['云南省'] }, { country: [], area: [], locality: [] }]) {
        app.updateLedgerRoute(params);
        assert.equal(navigation.calls.at(-1).options.updateLedgerList, false);
    }
});

test('原生对话框打开时媒体和夹层的 Escape 快捷键不响应', t => {
    const previous = globalThis.document;
    globalThis.document = { querySelector: selector => selector === 'dialog[open]' ? {} : null };
    t.after(() => { globalThis.document = previous; });
    assert.doesNotThrow(() => app.handleDocumentKeydown({ key: 'Escape' }));
});

test('原生对话框内的媒体查看器接收切换快捷键，背景对话框不响应', t => {
    const previous = globalThis.document;
    const state = { photos: [{ kind: 'image' }, { kind: 'video' }], index: 0 };
    const navigation = app.stubViewerNavigation(state);
    globalThis.document = {
        querySelector: selector => ['dialog[open]', '[data-photo-viewer]'].includes(selector) ? {} : null,
        body: { querySelector: () => null }
    };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    let prevented = 0;
    app.handleDocumentKeydown({
        key: 'ArrowRight', preventDefault: () => prevented++,
        target: { closest: selector => selector === '[data-photo-viewer]' ? {} : null }
    });
    assert.equal(state.index, 1);
    assert.equal(prevented, 1);
    app.handleDocumentKeydown({
        key: 'ArrowLeft', preventDefault: () => prevented++, target: { closest: () => null }
    });
    assert.equal(state.index, 1);
    assert.equal(prevented, 1);
});

test('播放中的视频在面板、画面和按钮上使用左右键只调整进度', t => {
    const previous = globalThis.document;
    const state = { photos: [{ kind: 'video' }, { kind: 'image' }], index: 0 };
    const navigation = app.stubViewerNavigation(state);
    const video = { paused: false, ended: false, currentTime: 12, duration: 120 };
    globalThis.document = {
        querySelector: selector => selector === '[data-photo-viewer]' ? {} : null,
        body: { querySelector: selector => selector === '[data-video-viewer-video]' ? video : null }
    };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    for (const focus of ['', '.video-viewer-controls', '[data-video-viewer-video]', 'button']) {
        const target = { closest: selector => focus && selector.includes(focus) ? {} : null,
            matches: () => focus === 'button' };
        let prevented = 0;
        app.handleDocumentKeydown({ key: 'ArrowRight', target, preventDefault: () => prevented++ });
        assert.equal(video.currentTime, 18);
        app.handleDocumentKeydown({ key: 'ArrowLeft', target, preventDefault: () => prevented++ });
        assert.equal(video.currentTime, 12);
        assert.equal(state.index, 0);
        assert.equal(prevented, 2);
        assert.deepEqual(navigation.calls, []);
    }
    const target = { closest: () => null };
    video.currentTime = 118;
    app.handleDocumentKeydown({ key: 'ArrowRight', target, preventDefault() {} });
    assert.equal(video.currentTime, 120);
    video.currentTime = 2;
    app.handleDocumentKeydown({ key: 'ArrowLeft', target, preventDefault() {} });
    assert.equal(video.currentTime, 0);
});

test('视频方向键按总时长计算步长，限制绝对秒数并在时长无效时兜底', t => {
    const previous = globalThis.document;
    const navigation = app.stubViewerNavigation({ photos: [{ kind: 'video' }], index: 0 });
    const video = { paused: false, ended: false, currentTime: 0, duration: 0 };
    globalThis.document = {
        querySelector: selector => selector === '[data-photo-viewer]' ? {} : null,
        body: { querySelector: selector => selector === '[data-video-viewer-video]' ? video : null }
    };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    const event = { target: { closest: () => null }, preventDefault() {} };
    for (const [duration, start, expected] of [
        [10, 4, 5], [20, 5, 6], [50, 10, 12.5], [120, 12, 18],
        [600, 60, 90], [7200, 60, 90],
        [NaN, 12, 17], [Infinity, 12, 17], [0, 12, 17], [-1, 12, 17]
    ]) {
        video.duration = duration;
        video.currentTime = start;
        app.handleDocumentKeydown({ ...event, key: 'ArrowRight' });
        assert.equal(video.currentTime, expected, `时长 ${duration} 的快进位置`);
        app.handleDocumentKeydown({ ...event, key: 'ArrowLeft' });
        assert.equal(video.currentTime, start, `时长 ${duration} 的快退位置`);
        video.currentTime = 0;
        app.handleDocumentKeydown({ ...event, key: 'ArrowLeft' });
        assert.equal(video.currentTime, 0, '快退不越过起点');
    }
    video.duration = 0.4;
    video.currentTime = 0.1;
    app.handleDocumentKeydown({ ...event, key: 'ArrowRight' });
    assert.equal(video.currentTime, 0.4, '超短视频快进不越过终点');
    app.handleDocumentKeydown({ ...event, key: 'ArrowLeft' });
    assert.equal(video.currentTime, 0);
    assert.deepEqual(navigation.calls, []);
});

test('视频暂停或结束时左右键切换媒体，单项媒体不改变进度', t => {
    const previous = globalThis.document;
    const state = { photos: [{ kind: 'video' }, { kind: 'image' }], index: 0 };
    const navigation = app.stubViewerNavigation(state);
    const video = { paused: true, ended: false, currentTime: 12, duration: 120 };
    globalThis.document = {
        querySelector: selector => selector === '[data-photo-viewer]' ? {} : null,
        body: { querySelector: selector => selector === '[data-video-viewer-video]' ? video : null }
    };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    for (const focus of ['', '.video-viewer-controls', '[data-video-viewer-video]', 'button']) {
        const target = { closest: selector => focus && selector.includes(focus) ? {} : null,
            matches: () => focus === 'button' };
        let prevented = 0;
        app.handleDocumentKeydown({ key: 'ArrowRight', target, preventDefault: () => prevented++ });
        assert.equal(state.index, 1);
        app.handleDocumentKeydown({ key: 'ArrowLeft', target, preventDefault: () => prevented++ });
        assert.equal(state.index, 0);
        assert.equal(video.currentTime, 12);
        assert.equal(prevented, 2);
    }
    video.paused = false;
    video.ended = true;
    const target = { closest: () => null };
    app.handleDocumentKeydown({ key: 'ArrowRight', target, preventDefault() {} });
    assert.equal(state.index, 1);
    state.photos = [{ kind: 'video' }];
    state.index = 0;
    navigation.calls.length = 0;
    app.handleDocumentKeydown({ key: 'ArrowLeft', target, preventDefault() {} });
    assert.equal(video.currentTime, 12);
    assert.deepEqual(navigation.calls, []);
    video.ended = false;
    app.handleDocumentKeydown({ key: 'ArrowRight', target, preventDefault() {} });
    assert.equal(video.currentTime, 18);
});

test('视频方向键保留输入控件、修饰键及已处理事件的行为', t => {
    const previous = globalThis.document;
    const state = { photos: [{ kind: 'video' }, { kind: 'image' }], index: 0 };
    const navigation = app.stubViewerNavigation(state);
    const video = { paused: false, ended: false, currentTime: 12, duration: 120 };
    globalThis.document = {
        querySelector: selector => selector === '[data-photo-viewer]' ? {} : null,
        body: { querySelector: selector => selector === '[data-video-viewer-video]' ? video : null }
    };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    for (const paused of [false, true]) {
        video.paused = paused;
        const event = { key: 'ArrowRight', target: { closest: () => null },
            preventDefault() { assert.fail('不应拦截原生键盘行为'); } };
        for (const control of ['input', 'textarea', 'select', '[role="slider"]', '[role="listbox"]', '[contenteditable]']) {
            app.handleDocumentKeydown({ ...event,
                target: { closest: selector => selector.includes(control) ? {} : null } });
        }
        for (const flag of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'isComposing', 'defaultPrevented']) {
            app.handleDocumentKeydown({ ...event, [flag]: true });
        }
        assert.equal(state.index, 0);
        assert.equal(video.currentTime, 12);
        assert.deepEqual(navigation.calls, []);
    }
});

test('日记方向键调用可用的翻页按钮，并保留输入框和修饰键行为', t => {
    const previous = globalThis.document;
    const navigation = app.stubSearchNavigation({ name: 'entry', params: {} });
    const calls = [];
    const restoreTurns = app.stubPageTurns({ querySelector: selector => selector.includes('entry-next')
        ? { click: () => calls.push('next') } : null });
    globalThis.document = { querySelector: () => null, body: { querySelector: () => null } };
    t.after(() => { globalThis.document = previous; navigation.restore(); restoreTurns(); });
    const event = { key: 'ArrowRight', preventDefault: () => calls.push('prevent'), target: { closest: () => null } };
    app.handleDocumentKeydown(event);
    app.handleDocumentKeydown({ ...event, key: 'ArrowLeft' });
    app.handleDocumentKeydown({ ...event, ctrlKey: true });
    app.handleDocumentKeydown({ ...event, target: { closest: selector => selector.includes('input') ? {} : null } });
    assert.deepEqual(calls, ['prevent', 'next']);
});

test('连续方向键从排队目标继续选页，遵守日记、行程和地点的顺序与历史策略', t => {
    const previous = globalThis.document;
    globalThis.document = { querySelector: () => null };
    const scenario = app.stubReadingRoutes(['杭州', '湖州', '绍兴'].map((locality, i) => normalizeTravelLocation({
        country_code: 'CN', admin_area: '浙江省', locality, record_id: 'note-' + i,
        desc_md: 'data/' + i + '.md', date: '2026-03-0' + (i + 1), trip_id: 'trip-' + i, searchText: ''
    })));
    const restoreTurns = app.stubPageTurns({ querySelector() { assert.fail('不能使用旧页按钮'); } });
    t.after(() => { restoreTurns(); scenario.restore(); globalThis.document = previous; });
    scenario.queue();
    for (const [hash, key, params, replace] of [
        ['#entry?id=note-1', 'ArrowRight', { id: 'note-2' }, true],
        ['#entry?id=note-1', 'ArrowLeft', { id: 'note-0' }, true],
        ['#trip?id=trip%3Atrip-1', 'ArrowRight', { id: 'trip:trip-2' }, false],
        ['#place?country=CN&area=浙江省&locality=杭州', 'ArrowRight', { country: 'CN', area: '浙江省', locality: '湖州' }, true],
        ['#entry?id=note-2', 'ArrowRight', null]
    ]) {
        const route = app.parseRoute(hash);
        const navigation = app.stubSearchNavigation(route);
        let prevented = false;
        try {
            app.handleDocumentKeydown({ key, preventDefault() { prevented = true; }, target: { closest: () => null } });
            assert.equal(prevented, Boolean(params));
            assert.deepEqual(navigation.calls, params ? [{ next: { name: route.name, params }, options: { replace } }] : []);
        } finally { navigation.restore(); }
    }
});

test('拖选目录文字不触发整行跳转，保留原生复制行为', t => {
    const previous = globalThis.document;
    const entry = { dataset: { openEntry: 'a' } };
    const navigation = app.stubSearchNavigation({ name: 'ledger', params: {} });
    globalThis.document = { getSelection: () => ({
        type: 'Range', containsNode: (node, partial) => node === entry && partial
    }) };
    t.after(() => { globalThis.document = previous; navigation.restore(); });
    app.handleDocumentClick({
        preventDefault: () => assert.fail('选中文字时不能拦截原生操作'),
        target: { closest: selector => selector === '[data-open-entry]' ? entry : null }
    });
    assert.equal(navigation.calls.length, 0);
});

test('跳到内容直接聚焦正文，不改变章节路由', t => {
    const previous = globalThis.document;
    const calls = [];
    const stage = { focus: () => calls.push('focus'), scrollIntoView: () => calls.push('scroll') };
    t.after(() => { globalThis.document = previous; });
    app.setTestState({ stage });
    app.handleDocumentClick({
        preventDefault: () => calls.push('prevent'),
        target: { closest: selector => selector === '.skip-link' ? {} : null }
    });
    assert.deepEqual(calls, ['prevent', 'focus', 'scroll']);
});

test('行程快捷翻页打开对应行程路由', t => {
    const navigation = app.stubSearchNavigation({ name: 'trip', params: { id: 'trip:first' } });
    t.after(() => navigation.restore());
    let prevented = false;
    app.handleDocumentClick({
        preventDefault() { prevented = true; },
        target: { closest: selector => selector === '[data-action="open-trip"]'
            ? { dataset: { tripKey: 'trip:next' } } : null }
    });
    assert.equal(prevented, true);
    assert.deepEqual(navigation.calls[0].next, { name: 'trip', params: { id: 'trip:next' } });
});

test('桌面鼠标从左右书口任意高度起拖，避开正文、滚动槽、无相邻项和手机布局', t => {
    const previous = { window: globalThis.window, getComputedStyle: globalThis.getComputedStyle };
    const book = { getBoundingClientRect: () => ({ left: 81, right: 1319, top: 40, bottom: 840 }) };
    const leftPage = { getBoundingClientRect: () => ({ left: 100, right: 700 }) };
    const rightPage = {
        getBoundingClientRect: () => ({ left: 700, right: 1300 }),
        scrollHeight: 960, clientHeight: 758, clientLeft: 14, clientWidth: 563
    };
    const turns = { hidden: false, querySelector: selector => selector };
    const restore = app.stubPageTurns(turns, { leftPage, rightPage, spread: { parentElement: book } });
    globalThis.window = { innerWidth: 1400 };
    globalThis.getComputedStyle = () => ({ borderRightWidth: '13px' });
    t.after(() => { restore(); Object.assign(globalThis, previous); });
    const hit = (target, clientX, clientY = 400, pointerType = 'mouse') =>
        app.pageEdgeTurn({ target, clientX, clientY, pointerType });
    for (const y of [65, 405, 810]) {
        assert.equal(hit(leftPage, 136, y), '.detail-page-turn-prev:enabled');
        assert.equal(hit(book, 86, y), '.detail-page-turn-prev:enabled');
        assert.equal(hit(rightPage, 1294, y), '.detail-page-turn-next:enabled');
        assert.equal(hit(rightPage, 1265, y), '.detail-page-turn-next:enabled');
        assert.equal(hit(book, 1310, y), '.detail-page-turn-next:enabled');
    }
    assert.equal(hit(rightPage, 1281), undefined);
    assert.equal(hit(leftPage, 186), undefined);
    assert.equal(hit({}, 113), undefined);
    assert.equal(hit(book, 84, 35), undefined);
    assert.equal(hit(rightPage, 1294, 480, 'touch'), undefined);
    turns.hidden = true;
    assert.equal(hit(leftPage, 104), undefined);
    turns.hidden = false;
    window.innerWidth = 760;
    assert.equal(hit(leftPage, 104), undefined);
});

test('行程与地点的方向键沿用页角控件，保留浏览器和输入框快捷键', t => {
    const previous = globalThis.document;
    globalThis.document = { querySelector: () => null, body: { querySelector: () => null } };
    t.after(() => { globalThis.document = previous; });
    for (const name of ['trip', 'place']) {
        const navigation = app.stubSearchNavigation({ name, params: {} });
        const calls = [];
        const restore = app.stubPageTurns({ querySelector: selector => ({ click: () => calls.push(selector) }) });
        try {
            const event = { key: 'ArrowLeft', preventDefault() {}, target: { closest: () => null } };
            app.handleDocumentKeydown(event);
            app.handleDocumentKeydown({ ...event, key: 'ArrowRight' });
            app.handleDocumentKeydown({ ...event, altKey: true });
            app.handleDocumentKeydown({ ...event, target: { closest: selector => selector.includes('textarea') } });
            assert.deepEqual(calls, ['.detail-page-turn-prev:not(:disabled)', '.detail-page-turn-next:not(:disabled)']);
        } finally { restore(); navigation.restore(); }
    }
});

test('目录记住分类，明确链接和历史记录覆盖偏好，存储不可用时保留会话状态', t => {
    const previous = { window: globalThis.window, document: globalThis.document };
    const scenario = app.stubReadingRoutes();
    const storage = new Map();
    globalThis.window = { matchMedia: () => ({ matches: false }), localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } };
    globalThis.document = { body: { dataset: {} } };
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    scenario.render(app.parseRoute('#ledger?view=trips'), { animate: false });
    assert.equal(app.parseRoute('#ledger').params.view, 'trips');
    assert.equal(storage.get('travel-diary-ledger-view'), 'trips');
    const notes = app.parseRoute('#ledger?view=notes');
    assert.equal(app.serializeRoute(notes), '#ledger?view=notes');
    assert.equal(app.parseRoute('#ledger?view=trips').params.view, 'trips');
    scenario.render(notes, { animate: false });
    assert.equal(app.parseRoute('#ledger').params.view, 'notes');
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('存储不可用'); } });
    app.rememberLedgerView('trips');
    assert.equal(app.getRememberedLedgerView(), 'trips');
    assert.equal(app.parseRoute('#ledger?view=invalid').params.view, 'trips');
});

test('路线保留起终点和重访，超过三个途经点时收起中间站', () => {
    const route = places => app.getTripRoutePlaces(places.map(locality => ({ locality })));
    assert.deepEqual(route(['甲', '甲', '乙']), ['甲', '乙']);
    assert.deepEqual(route(['甲', '乙', '甲']), ['甲', '乙', '甲']);
    assert.deepEqual(route(['甲', '乙', '丙', '甲']), ['甲', '...', '甲']);
    assert.deepEqual(route([]), []);
    assert.deepEqual(app.getTripRoutePlaces([{ adminArea: '浙江省' }, { country: '日本' }]), ['浙江省', '日本']);
});

test('触摸按住才补充按压外观，拖动、滚动及第二根手指均取消且不拦截默认事件', t => {
    const previous = {
        document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame,
        cancelAnimationFrame: globalThis.cancelAnimationFrame
    };
    const frames = new Map();
    let time = 0;
    let nextFrameId = 0;
    t.mock.method(performance, 'now', () => time);
    globalThis.requestAnimationFrame = callback => { frames.set(++nextFrameId, callback); return nextFrameId; };
    globalThis.cancelAnimationFrame = id => frames.delete(id);
    const tick = elapsed => {
        time += elapsed;
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach(callback => callback(time));
    };
    const signals = new Set();
    const events = new EventTarget();
    globalThis.document = {
        addEventListener(type, listener, options) {
            assert.equal(options.passive, true);
            signals.add(options.signal);
            events.addEventListener(type, listener, options);
        }
    };
    t.after(() => Object.assign(globalThis, previous));
    const pressed = new Set();
    const button = {
        isConnected: true,
        matches() { return this.excluded; },
        closest() { return this.inert; },
        setAttribute(name) { pressed.add(name); },
        removeAttribute(name) { pressed.delete(name); }
    };
    const down = (options = {}) => app.beginTouchPress({
        pointerType: 'touch', pointerId: 1, isPrimary: true, timeStamp: time, clientX: 30, clientY: 50,
        target: { closest: () => button }, ...options
    });
    const dispatch = (type, attrs = {}) => {
        const event = Object.assign(new Event(type, { cancelable: true }), attrs);
        assert.ok(events.dispatchEvent(event));
    };
    down({ pointerType: 'mouse' });
    button.excluded = true;
    down();
    button.excluded = false;
    assert.equal(signals.size, 0);

    tick(100);
    down({ timeStamp: time - 70 });
    tick(5);
    assert.ok(pressed.has('data-touch-press'));
    dispatch('pointerup');
    down({ timeStamp: Date.now() });
    tick(16);
    assert.equal(pressed.size, 0);
    tick(17);
    assert.ok(pressed.has('data-touch-press'));
    dispatch('pointerup');

    down();
    dispatch('pointermove', { pointerId: 1, clientX: 31, clientY: 63 });
    tick(100);
    assert.equal(pressed.size, 0);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'scroll', 'contextmenu', '多指']) {
        down();
        assert.equal(pressed.size, 0);
        dispatch('pointermove', { pointerId: 1, clientX: 32, clientY: 49 });
        tick(16);
        assert.equal(pressed.size, 0);
        tick(24);
        assert.equal(frames.size, 0);
        assert.ok(pressed.has('data-touch-press'));
        if (type === '多指') down({ pointerId: 2, isPrimary: false });
        else dispatch(type);
        assert.equal(pressed.size, 0);
    }
    for (const change of [{ inert: true }, { disabled: true }, { isConnected: false }]) {
        down();
        Object.assign(button, change);
        tick(100);
        assert.equal(pressed.size, 0);
        Object.assign(button, { inert: false, disabled: false, isConnected: true });
    }
    assert.equal(frames.size, 0);
    assert.ok([...signals].every(signal => signal.aborted));
});

test('夹层与媒体面板的 Tab 焦点循环跳过禁用和隐藏控件', t => {
    const previous = globalThis.document;
    t.after(() => { globalThis.document = previous; });
    const control = (settings = {}) => ({
        disabled: false, tabIndex: 0, closest: () => null, getClientRects: () => [{}],
        focus(options) {
            assert.ok(!options?.preventScroll, '焦点跨过首尾时必须允许夹层滚到目标控件');
            globalThis.document.activeElement = this;
        }, ...settings
    });
    const first = control();
    const last = control();
    const panel = { querySelectorAll: selector => {
        assert.match(selector, /\bsummary\b/);
        return [first, control({ disabled: true }), control({ closest: hiddenSelector => {
            assert.match(hiddenSelector, /details:not\(\[open\]\) > :not\(summary\)/);
            return {};
        } }), last];
    } };
    globalThis.document = { activeElement: last };
    let prevented = 0;
    assert.equal(app.trapPanelFocus({ key: 'Tab', preventDefault: () => prevented++ }, panel), true);
    assert.equal(globalThis.document.activeElement, first);
    assert.equal(app.trapPanelFocus({ key: 'Tab', shiftKey: true, preventDefault: () => prevented++ }, panel), true);
    assert.equal(globalThis.document.activeElement, last);
    assert.equal(prevented, 2);
    assert.equal(app.trapPanelFocus({ key: 'Escape' }, panel), false);
});

test('长短篇详情正文只渲染一次，左页相邻篇目与管理入口不重复', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    for (const body of ['只有一句旅行笔记。', '旅行经过只应出现一次。'.repeat(20)]) {
        const record = normalizeTravelLocation({ id: 'current', date: '2026-08-28', country_code: 'CN', locality: '重庆市', title: '重庆',
            descMarkdown: '# 重庆\n\n' + body, descBodyHtml: '<p>' + body + '</p>', photos: [], videos: [] });
        const result = app.renderTestEntry(record, { index: 1, total: 3, previous: { id: 'prev', title: '前一篇' }, next: { id: 'next', title: '后一篇' } });
        assert.equal(result.left.includes(body), false);
        assert.equal(result.right.split(body).length - 1, 1);
        assert.match(result.left, /相邻篇目/);
        assert.equal((result.left.match(/data-action="entry-next"/g) || []).length, 1);
        assert.equal((result.left.match(/data-action="entry-prev"/g) || []).length, 1);
        assert.match(result.left, /data-action="entry-next" data-entry-id="next"/);
        assert.match(result.left, /data-action="entry-prev" data-entry-id="prev"/);
        assert.match(result.pageTurns, /data-action="entry-prev" data-entry-id="prev"/);
        assert.match(result.pageTurns, /data-action="entry-next" data-entry-id="next"/);
        assert.match(result.pageTurns, /aria-label="上一篇：前一篇"/);
        assert.doesNotMatch(result.right, /data-action="entry-next"|data-action="entry-prev"|class="sheet-nav"/);
        const toolbar = result.left.match(/<header class="entry-book-toolbar">([\s\S]*?)<\/header>/)?.[1] || '';
        assert.match(toolbar, /返回日记目录[\s\S]*data-action="edit-record"[\s\S]*data-action="delete-record"/);
        assert.equal((result.left.match(/data-action="edit-record"/g) || []).length, 1);
        assert.equal((result.left.match(/data-action="delete-record"/g) || []).length, 1);
        assert.doesNotMatch(result.left, /entry-management/);
        assert.doesNotMatch(result.right, /没有图片或视频附件/);
        assert.match(result.right, /02 \/ 3/);
    }
});

test('单篇导出明确指向当前记录，未写正文与正文加载失败使用不同操作', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    const record = normalizeTravelLocation({ id: 'note', date: '2026-11-04', country_code: 'CN', locality: '大理市', photos: [], videos: [] });
    const position = { index: 0, total: 1 };
    const blank = app.renderTestEntry(record, position);
    assert.match(blank.left, /data-action="export-record" data-record-id="note"/);
    assert.match(blank.right, /这篇日记还没有正文/);
    assert.doesNotMatch(blank.right, /retry-markdown/);
    const failed = app.renderTestEntry({ ...record, descLoadFailed: true, descBodyHtml: '<p>读取失败</p>' }, position);
    assert.match(failed.right, /读取失败[\s\S]*data-action="retry-markdown"/);
    assert.doesNotMatch(failed.right, /这篇日记还没有正文/);
});

test('日记返回入口按来源命名，缺失日记与管理页面来源保持相同返回目标', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    const record = normalizeTravelLocation({ id: 'current', date: '2026-11-04', country_code: 'CN', locality: '昆明市', photos: [], videos: [] });
    for (const [returnHash, label] of [
        ['#ledger?view=notes&q=昆明', '返回日记目录'], ['#ledger?view=trips', '返回日记目录'],
        ['#archive?q=云南', '返回日记归档'], ['#place?country=CN&area=云南省&locality=昆明市', '返回地点档案'],
        ['#trip?id=trip-1', '返回行程详情'], ['#preface', '返回扉页'],
        ['#preface?panel=recycle', '返回回收站'], ['#preface?panel=media', '返回媒体整理'],
        ['#preface?panel=delete', '返回删除日记'], ['#preface?panel=export', '返回导出日记'], ['#cover', '返回封面']
    ]) {
        for (const missing of [false, true]) {
            const { left } = app.renderTestEntry(record, { index: 0, total: 1 }, { returnHash, missing });
            assert.ok(left.includes(`href="${returnHash.replaceAll('&', '&amp;')}">${label}</a>`), `${returnHash}，缺失：${missing}`);
            assert.doesNotMatch(left, /返回原处|返回旅行路径/);
        }
    }
    const { left } = app.renderTestEntry(record, { index: 0, total: 1 }, { returnHash: '#ledger', from: 'recycle' });
    assert.match(left, /href="#preface\?panel=recycle">返回回收站<\/a>/);
    for (const missing of [false, true]) {
        const result = app.renderTestEntry(record, { index: 0, total: 1 }, { returnHash: '#ledger', from: 'media', missing });
        assert.match(result.left, /href="#preface\?panel=media">返回媒体整理<\/a>/);
        const deletion = app.renderTestEntry(record, { index: 0, total: 1 }, { returnHash: '#ledger', from: 'delete', missing });
        assert.match(deletion.left, /href="#preface\?panel=delete">返回删除日记<\/a>/);
        const exporting = app.renderTestEntry(record, { index: 0, total: 1 }, { returnHash: '#ledger', from: 'export', missing });
        assert.match(exporting.left, /href="#preface\?panel=export">返回导出日记<\/a>/);
    }
});

test('首末篇在相邻篇目中显示不可点击的边界提示', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    const record = normalizeTravelLocation({ id: 'only', date: '2026-08-28', country_code: 'CN', locality: '重庆市', title: '重庆', photos: [], videos: [] });
    const result = app.renderTestEntry(record, { index: 0, total: 1, previous: null, next: null });
    assert.match(result.left, /已到首篇/);
    assert.match(result.left, /已到末篇/);
    assert.doesNotMatch(result.left, /data-action="entry-next"|data-action="entry-prev"/);
    assert.equal((result.pageTurns.match(/ disabled/g) || []).length, 2);
    assert.doesNotMatch(result.pageTurns, /data-action=/);
});

test('地点快捷翻页沿用省份顺序，目的地仅在当前行政区内切换', t => {
    const previous = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    t.after(() => { globalThis.requestAnimationFrame = previous; });
    const records = [
        { date: '2026-10-01', country_code: 'CN', admin_area: '江苏省', locality: '南京市' },
        { date: '2026-10-02', country_code: 'CN', admin_area: '江苏省', locality: '苏州市' },
        { date: '2026-10-03', country_code: 'CN', admin_area: '江苏省', locality: '苏州市' },
        { date: '2026-10-04', country_code: 'CN', admin_area: '浙江省', locality: '杭州市' },
        { date: '2026-10-05', country_code: 'MY', admin_area: '马六甲州', locality: '马六甲' }
    ].map(normalizeTravelLocation);
    const province = app.renderTestPlace(records, { country: 'CN', area: '江苏省' });
    assert.match(province.pageTurns, /data-action="place-next"[^>]*data-admin-area="浙江省"/);
    assert.ok(province.pageTurns.includes(province.left.match(/aria-label="下一[^"]+：浙江省"/)[0]));
    const city = app.renderTestPlace(records, { country: 'CN', area: '江苏省', locality: records[0].locationKey });
    assert.match(city.pageTurns, /data-action="place-next"[^>]*data-locality="苏州市"/);
    assert.match(city.pageTurns, /aria-label="下一地点：苏州市"/);
    assert.doesNotMatch(city.pageTurns, /杭州市|马六甲/);
    const last = app.renderTestPlace(records, { country: 'CN', area: '江苏省', locality: '苏州市' });
    assert.match(last.pageTurns, /aria-label="已到末个地点"/);
    assert.doesNotMatch(last.pageTurns, /data-action="place-next"/);
    const country = app.renderTestPlace(records, { country: 'CN' });
    assert.match(country.pageTurns, /data-country-key="MY" data-admin-area="" data-locality=""/);
    const photos = app.renderTestPlace(records, { country: 'CN', area: '江苏省' }, true);
    assert.equal(photos.pageTurns, undefined);
});

test('单篇删除只提交原索引和成功读取的正文快照，正文读取失败仍可清理记录', async t => {
    const sourceRecord = { desc_md: 'data/travel-diary/2026/test.md', city: '苏州' };
    const record = { ...sourceRecord, sourceRecord, title: '派生标题', descMarkdown: '' };
    const capability = { methods: new Set(['DELETE']), endpoint: '/api/travel-records' };
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_, options) => {
        requests.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ deleted: true }) };
    });
    await app.requestRecordDeletion(record, capability);
    await app.requestRecordDeletion({ ...record, descLoadFailed: true }, capability);
    const expected = { desc_md: sourceRecord.desc_md, expectedRecords: [sourceRecord] };
    assert.deepEqual(requests, [{ ...expected, expectedMarkdown: '' }, expected]);
});

test('删除已提交但数据刷新失败时返回已删除状态，避免误报删除失败', async t => {
    const previous = { window: globalThis.window, fetch: globalThis.fetch };
    t.after(() => Object.assign(globalThis, previous));
    globalThis.window = { location: { hostname: 'diary.example', href: 'https://diary.example/' } };
    let requests = 0;
    globalThis.fetch = async () => {
        requests += 1;
        if (requests > 2) throw new Error('模拟刷新失败');
        return { ok: true, json: async () => requests === 1
            ? { service: 'travel-diary-writer-v2', authenticated: true, token: 'test', methods: ['DELETE'], writeMode: 'remote' }
            : { deleted: true } };
    };
    assert.deepEqual(await app.deleteTravelRecord({ desc_md: 'data/travel-diary/2026/test.md' }), { refreshFailed: true });
});

test('路由搜索保留查询值中的后续问号', () => {
    assert.equal(app.parseRoute('#preface').name, 'preface');
    assert.equal(app.parseRoute('#ledger?q=去哪?怎么去?&year=2026').params.q, '去哪?怎么去?');
    assert.equal(app.parseRoute('#archive?q=?').params.q, '?');
});

test('目录地点筛选保留同一维度的多个选项，记录特征只保留单个选项', () => {
    const route = app.parseRoute('#ledger?year=2025&year=2026&month=07&month=08&visit=first&visit=repeat&media=photos&media=videos');
    assert.deepEqual(route.params.year, ['2025', '2026']);
    assert.deepEqual(route.params.month, ['07', '08']);
    assert.deepEqual(route.params.visit, ['first']);
    assert.deepEqual(route.params.media, ['photos']);
});

test('同名或缺少正文路径的记录保留独立身份及原始顺序', () => {
    const records = [
        { date: '2026-01-02', desc_md: 'data/a/note.md', locality: '甲' },
        { date: '2025-01-01', desc_md: 'data/b/note.md', locality: '乙' },
        { date: '2024-01-01', locality: '丙' },
        { date: '2024-01-01', locality: '丙' }
    ].map(normalizeTravelLocation);
    const model = app.deriveTravelModel(records);
    assert.equal(model.recordsById.size, 4);
    assert.deepEqual(model.records.map(item => item.date), records.map(item => item.date));
    assert.deepEqual(model.records.map(item => item.locality), ['甲', '乙', '丙', '丙']);
    assert.equal(model.records[0].id, 'note');
    assert.equal(model.records[1].id, 'note-2');
    assert.equal(model.stats.total, 4);
    assert.equal(app.deriveTravelModel([]).recordsById.size, 0);
});

test('扉页右页按三个默认展开模块组织操作，主要入口、文字操作与整理列表分层排列', () => {
    const { left, right } = app.renderTestSummary([], 'preface');
    assert.doesNotMatch(left, /data-action="(?:add-record|upload-profile-picture|edit-owner-name)"|preface-entry-actions/);
    assert.doesNotMatch(left + right, /浏览日记|查看行程|个人资料与安全/);
    const modules = [...right.matchAll(/<details class="preface-tool-section" open aria-labelledby="[^"]+">([\s\S]*?)<\/details>/g)]
        .map(match => match[1]);
    assert.equal(modules.length, 3);
    assert.equal(right.match(/<details /g)?.length, 3);
    assert.deepEqual([...right.matchAll(/<h3[^>]*>(.*?)<\/h3>/g)].map(match => match[1]), ['日记资料管理', '备份与恢复', '数据管理']);
    const expectedActions = [
        ['add-record', 'upload-profile-picture', 'edit-owner-name', 'delete-records'],
        ['export-records', 'export-all-data', 'import-records', 'import-all-data'],
        ['media-health', 'recycle-bin', 'change-password', 'password-reset-help', 'clear-all-data']
    ];
    const commandActions = ['upload-profile-picture', 'edit-owner-name', 'media-health', 'recycle-bin'];
    const dangerActions = ['delete-records', 'clear-all-data'];
    modules.forEach((markup, index) => {
        assert.match(markup, /<summary class="preface-module-heading"><h3/);
        assert.deepEqual([...markup.matchAll(/data-action="([^"]+)"/g)].map(match => match[1]), expectedActions[index]);
        for (const action of expectedActions[index]) {
            const button = markup.match(new RegExp(`<button class="([^"]+)"[^>]*data-action="${action}"`));
            assert.ok(button);
            if (action === 'password-reset-help') {
                assert.equal(button[1], 'password-reset-help');
            } else if (action === 'add-record') {
                assert.equal(button[1], 'paper-button preface-write-entry');
            } else if (index === 1 || commandActions.includes(action)) {
                assert.ok(button[1].split(' ').includes('preface-tool-command'));
            } else {
                assert.ok(button[1].split(' ').includes('preface-button'));
                assert.equal(button[1].includes('preface-button-danger'), dangerActions.includes(action));
            }
        }
    });
    assert.match(modules[0], /class="preface-writing-actions"/);
    assert.match(modules[0], /class="paper-button preface-write-entry"/);
    assert.match(modules[0], /class="preface-writing-note">把新的旅途，写进下一篇日记。/);
    const writingActions = modules[0].match(/class="preface-writing-actions">([\s\S]*?)<\/div>/)[1];
    assert.deepEqual([...writingActions.matchAll(/data-action="([^"]+)"/g)].map(match => match[1]), ['add-record']);
    const profileActions = modules[0].match(/class="preface-utility-actions preface-profile-actions"[^>]*>([\s\S]*?)<\/div>/)[1];
    assert.deepEqual([...profileActions.matchAll(/data-action="([^"]+)"/g)].map(match => match[1]), ['upload-profile-picture', 'edit-owner-name', 'delete-records']);
    assert.match(modules[0], /class="preface-utility-actions preface-profile-actions"/);
    assert.match(modules[0], /aria-labelledby="prefaceProfileLabel">\s*<span class="preface-profile-label" id="prefaceProfileLabel">扉页资料<\/span>/);
    assert.match(modules[2], /class="preface-management-actions"/);
    for (const note of ['Media', 'Recycle']) {
        assert.match(right, new RegExp(`aria-labelledby="preface${note}Label" aria-describedby="preface${note}Note"`));
        assert.match(right, new RegExp(`<span class="preface-command-description" id="preface${note}Note">[^<]+</span>`));
    }
    assert.doesNotMatch(right, /prefaceClearNote|prefaceClearLabel|全部内容移入回收站/);
    assert.deepEqual([...modules[1].matchAll(/<h4[^>]*>(.*?)<\/h4>/g)].map(match => match[1]), ['导出 · 保存备份到本机', '导入 · 使用已有备份']);
    assert.equal(modules[1].match(/class="preface-tool-command"/g)?.length, 4);
    assert.equal(modules[1].match(/class="preface-command-description"/g)?.length, 4);
    assert.match(modules[1], /class="preface-command-kind">合并/);
    assert.match(modules[1], /class="preface-command-kind">替换/);
    assert.match(modules[2], /class="preface-password-actions"[^>]*>[\s\S]*data-action="change-password"[\s\S]*data-action="password-reset-help" aria-haspopup="dialog" aria-label="忘记密码？查看重置方法"/);
    assert.match(modules[2], /class="preface-utility-actions preface-data-actions"/);
    assert.match(modules[2], /<svg class="password-reset-help-mark"[^>]*aria-hidden="true"/);
    assert.doesNotMatch(right, /prefacePasswordNote|preface-tool-note|npm run auth:set/);
});

test('扉页和足迹摘要显示全量媒体，高级筛选显示结果集媒体数量', () => {
    const records = [
        { date: '2026-01-02', country_code: 'CN', admin_area: '江苏省', locality: '南京市', photos: ['a.jpg', 'b.jpg'], videos: ['a.mp4'] },
        { date: '2025-01-01', country_code: 'CN', admin_area: '浙江省', locality: '杭州市', photos: ['c.jpg'], videos: ['b.mp4', 'c.mp4'] }
    ].map(normalizeTravelLocation);
    const preface = app.renderTestSummary(records, 'preface').left;
    assert.match(preface, /<dt>3<\/dt><dd>张图片/);
    assert.match(preface, /<dt>3<\/dt><dd>个视频/);
    assert.doesNotMatch(preface, /个一级行政区/);
    const archive = app.renderTestSummary(records, 'archive').right;
    assert.match(archive, /图片<\/span>\s*<strong>3<\/strong>/);
    assert.match(archive, /视频<\/span>\s*<strong>3<\/strong>/);
    assert.doesNotMatch(archive, /<span>一级行政区<\/span>/);
    const filtered = app.renderTestSummary(records, 'ledger', { year: ['2026'] }).right;
    assert.match(filtered, /<strong>2<\/strong> 张图片/);
    assert.match(filtered, /<strong>1<\/strong> 个视频/);
    assert.doesNotMatch(filtered, /个一级行政区/);
    const empty = app.renderTestSummary(records, 'ledger', { year: ['2024'] }).right;
    assert.match(empty, /<strong>0<\/strong> 张图片/);
    assert.match(empty, /<strong>0<\/strong> 个视频/);
});

test('空档案提供新增与导入入口，不再显示不可用死路', () => {
    const state = app.renderEmptyArchiveState();
    assert.match(state, /档案盒已经准备好了/);
    assert.match(state, /data-action="add-record"/);
    assert.match(state, /data-action="import-all-data"/);
    assert.doesNotMatch(state, /暂时打不开/);
});

test('重复文件名生成的后缀不会占用已有日记链接', () => {
    const records = ['a/note.md', 'b/note.md', 'note-2.md'].map(desc_md => normalizeTravelLocation({ date: '2026-01-01', desc_md }));
    assert.deepEqual(app.deriveTravelModel(records).records.map(record => record.id), ['note', 'note-3', 'note-2']);
});

test('正文加载失败不会被识别为有笔记', () => {
    assert.equal(app.hasRecordNoteContent({ descLoadFailed: true, descBodyHtml: '<p>加载失败</p>' }), false);
    assert.equal(app.hasRecordNoteContent({ descMarkdown: '# 标题\n\n正文' }), true);
    assert.equal(app.hasRecordNoteContent({ descMarkdown: '# 标题' }), false);
});

test('媒体筛选匹配对应的图片或视频记录', () => {
    assert.equal(app.matchesMediaFilter({ photos: ['a.jpg'], videos: [] }, 'any'), true);
    assert.equal(app.matchesMediaFilter({ photos: [], videos: ['a.mp4'] }, 'any'), true);
    assert.equal(app.matchesMediaFilter({ photos: [], videos: [] }, 'any'), false);
    assert.equal(app.matchesMediaFilter({ photos: ['a.jpg'], videos: [] }, 'videos'), false);
    assert.equal(app.matchesMediaFilter({ photos: [], videos: [] }, 'none'), true);
    assert.equal(app.matchesMediaFilter({ photos: ['a.jpg'], videos: [] }, 'photos'), true);
});

test('媒体引用错误指出文件、索引字段与实际路径', () => {
    globalThis.window = { location: { href: 'https://diary.example/' } };
    assert.equal(
        app.formatMediaReferenceError({ kind: 'image', name: 'missing.jpg', src: 'data/photos/test/missing.jpg' }),
        '图片文件“missing.jpg”不存在或无法读取。请检查日记中 photo_folder 与 photos 的引用（当前路径：data/photos/test/missing.jpg）。'
    );
    assert.match(
        app.formatMediaReferenceError({ kind: 'video', name: 'missing.mp4', src: 'data/videos/test/missing.mp4' }),
        /视频文件“missing\.mp4”不存在、无法读取或编码不受支持.*video_folder 与 videos/
    );
    for (const src of ['blob:https://diary.example/abc', 'data:image/jpeg;base64,AAAA']) {
        const error = app.formatMediaReferenceError({ name: '未上传.jpg', src });
        assert.match(error, /未上传\.jpg.*重新选择/);
        assert.doesNotMatch(error, /diary\.example|AAAA|travel_data\.json/);
    }
    delete globalThis.window;
});

test('异常照片索引回退且循环切换始终得到整数下标', () => {
    for (const value of [NaN, Infinity, '坏值', undefined]) assert.equal(app.normalizePhotoIndex(value, 3), 0);
    assert.equal(app.normalizePhotoIndex(1.9, 3), 1);
    assert.equal(app.normalizePhotoIndex(-1, 3), 2);
    assert.equal(app.normalizePhotoIndex(3, 3), 0);
    assert.equal(app.normalizePhotoIndex(1, 0), 0);
});

test('全屏包含整个查看器的切换按钮，再次点击退出全屏', async t => {
    const previousDocument = globalThis.document;
    t.after(() => { globalThis.document = previousDocument; });
    const calls = [];
    const viewer = { requestFullscreen: async () => calls.push('enter') };
    globalThis.document = {
        body: { querySelector(selector) {
            assert.equal(selector, '[data-photo-viewer]');
            return viewer;
        } },
        exitFullscreen: async () => calls.push('exit')
    };
    await app.toggleViewerFullscreen();
    assert.deepEqual(calls, ['enter']);
    document.fullscreenElement = viewer;
    await app.toggleViewerFullscreen();
    assert.deepEqual(calls, ['enter', 'exit']);
});

test('图片与视频全屏按钮同步文字、无障碍标签和按下状态', t => {
    const previousDocument = globalThis.document;
    t.after(() => { globalThis.document = previousDocument; });
    const buttons = [false, true].map(isVideo => ({
        attributes: {},
        matches: () => isVideo,
        setAttribute(name, value) { this.attributes[name] = value; }
    }));
    const viewer = { querySelectorAll: () => buttons };
    globalThis.document = { body: { querySelector: () => viewer }, fullscreenElement: viewer };
    app.syncViewerFullscreenButton();
    for (const button of buttons) {
        assert.equal(button.textContent, '退出全屏');
        assert.deepEqual(button.attributes, { 'aria-label': '退出全屏', 'aria-pressed': 'true' });
    }
    document.fullscreenElement = null;
    app.syncViewerFullscreenButton();
    assert.deepEqual(buttons.map(button => button.textContent), ['全屏', '全屏']);
    assert.deepEqual(buttons.map(button => button.attributes['aria-label']), ['全屏查看图片', '全屏播放']);
    assert.ok(buttons.every(button => button.attributes['aria-pressed'] === 'false'));
});

test('查看器背景避开媒体边缘颜色，黑白混合边缘采用中间色阶', () => {
    const size = 32;
    for (const [edge, expected] of [
        [() => [0, 0, 0], '#e3dfd5'],
        [() => [255, 255, 255], '#3a3e3b'],
        [() => [184, 181, 173], '#3a3e3b'],
        [x => x < 16 ? [0, 0, 0] : [255, 255, 255], '#636966']
    ]) {
        for (const center of [[0, 0, 0], [255, 255, 255]]) {
            const pixels = new Uint8ClampedArray(size * size * 4);
            for (let y = 0; y < size; y += 1) {
                for (let x = 0; x < size; x += 1) {
                    const color = x < 2 || x >= 30 || y < 2 || y >= 30 ? edge(x) : center;
                    pixels.set([...color, 255], (y * size + x) * 4);
                }
            }
            assert.equal(app.getPhotoViewerBackgroundColor(pixels, size, size), expected);
        }
    }
});

test('透明边缘不参与背景选色，完全透明时沿用默认暖灰', () => {
    const pixels = new Uint8ClampedArray(32 * 32 * 4);
    assert.equal(app.getPhotoViewerBackgroundColor(pixels, 32, 32), '#b8b5ad');
    pixels.set([255, 255, 255, 255], 0);
    assert.equal(app.getPhotoViewerBackgroundColor(pixels, 32, 32), '#3a3e3b');
});

test('背景取色更新当前媒体，忽略旧媒体回调并容忍像素读取失败', t => {
    const previousDocument = globalThis.document;
    t.after(() => { globalThis.document = previousDocument; });
    const writes = [];
    const stage = { style: { setProperty: (...args) => writes.push(args) } };
    const media = { closest: () => stage };
    const pixels = new Uint8ClampedArray(32 * 32 * 4).fill(255);
    let reads = 0;
    let fail = false;
    globalThis.document = {
        body: { querySelector: () => media },
        createElement: () => ({ getContext: () => ({
            drawImage(source) { assert.equal(source, media); },
            getImageData() {
                reads += 1;
                if (fail) throw new Error('无法读取跨域媒体');
                return { data: pixels };
            }
        }) })
    };
    app.updatePhotoViewerBackground(media);
    assert.deepEqual(writes, [['--viewer-screen', '#3a3e3b']]);
    app.updatePhotoViewerBackground({ closest() { throw new Error('不应读取旧媒体'); } });
    assert.equal(reads, 1);
    fail = true;
    assert.doesNotThrow(() => app.updatePhotoViewerBackground(media));
    assert.equal(writes.length, 1);
});

test('视频首帧暂不可读时不使用透明像素选背景，读到画面后再更新', t => {
    const previousDocument = globalThis.document;
    t.after(() => { globalThis.document = previousDocument; });
    const writes = [];
    const pixels = new Uint8ClampedArray(32 * 32 * 4);
    const media = {
        matches: () => true,
        closest: () => ({ style: { setProperty: (...args) => writes.push(args) } })
    };
    globalThis.document = {
        body: { querySelector: () => media },
        createElement: () => ({ getContext: () => ({
            drawImage() {}, getImageData: () => ({ data: pixels })
        }) })
    };
    assert.equal(app.updatePhotoViewerBackground(media), false);
    assert.deepEqual(writes, []);
    pixels.fill(255);
    assert.equal(app.updatePhotoViewerBackground(media), true);
    assert.deepEqual(writes, [['--viewer-screen', '#3a3e3b']]);
});

test('图片和视频进入紧凑布局时收起更多，同一布局内改变尺寸保留用户选择', t => {
    const { window, document } = globalThis;
    t.after(() => Object.assign(globalThis, { window, document }));
    let width, height;
    globalThis.window = { matchMedia: query => ({ matches: {
        '(max-width: 760px)': width <= 760,
        '(max-width: 960px) and (max-height: 540px)': width <= 960 && height <= 540
    }[query] }) };
    for (const [sync, label] of [[app.syncPhotoMoreControlsLayout, '图片'], [app.syncVideoMoreControlsLayout, '视频']]) {
        const changes = [];
        const attributes = {};
        const controls = {
            dataset: {},
            classList: { toggle: (name, active) => changes.push([name, active]) },
            querySelector: () => ({ setAttribute: (name, value) => { attributes[name] = value; } })
        };
        globalThis.document = { body: { querySelector: () => controls } };
        for ([width, height] of [[1024, 768], [961, 540], [960, 541]]) sync();
        assert.deepEqual(changes, []);
        for ([width, height] of [[960, 540], [844, 390], [390, 844]]) sync();
        assert.deepEqual(changes, [['is-more-open', false]]);
        assert.equal(attributes['aria-expanded'], 'false');
        assert.equal(attributes['aria-label'], '展开更多' + label + '控制');
        for ([width, height] of [[761, 800], [760, 800]]) sync();
        assert.equal(changes.length, 2);
    }
});

test('媒体适配与拖动使用边框内的可见尺寸，旋转后仍能在边缘留白', t => {
    const previousDocument = globalThis.document;
    t.after(() => { globalThis.document = previousDocument; });
    for (const border of [5, 3, 0]) {
        for (const rotation of [0, 90]) {
            const stage = {
                clientWidth: 350, clientHeight: 600,
                getBoundingClientRect: () => ({ width: 350 + border * 2, height: 600 + border * 2 })
            };
            const media = { naturalWidth: 1200, naturalHeight: 800, matches: () => false };
            globalThis.document = { body: { querySelector: selector => ({
                '[data-photo-viewer-stage]': stage,
                '[data-photo-viewer-media]': media
            })[selector] || null } };
            const state = { scale: 1, rotation, translateX: 10000, translateY: -10000 };
            const viewer = app.stubViewerNavigation(state);
            try {
                assert.equal(app.getInitialPhotoScale(stage, media), rotation ? 350 / 800 : 350 / 1200);
                const bounds = app.getPhotoViewerBounds();
                assert.equal(bounds.stageWidth, 350);
                assert.equal(bounds.stageHeight, 600);
                app.constrainPhotoViewerTransform();
                const imageWidth = rotation ? 800 : 1200;
                const imageHeight = rotation ? 1200 : 800;
                assert.ok(Math.abs(state.translateX - ((imageWidth - 350) / 2 + 21)) < 1e-9);
                assert.ok(Math.abs(state.translateY + ((imageHeight - 600) / 2 + 32)) < 1e-9);
            } finally { viewer.restore(); }
        }
    }
});

test('查看器缓存舞台边界，重复拖动只写平移，旋转中途反向沿用当帧倍率与角度', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    t.after(() => Object.assign(globalThis, previous));
    globalThis.document = { fullscreenElement: null };
    globalThis.window = { matchMedia: () => ({ matches: false }) };
    const writes = [], animations = [];
    let reads = 0;
    const style = new Proxy({}, { set(target, name, value) { writes.push(name); target[name] = value; return true; } });
    const stage = {
        get clientWidth() { reads++; return 900; },
        get clientHeight() { reads++; return 600; },
        getBoundingClientRect() { reads++; return { left: 0, top: 0, width: 910, height: 610 }; }
    };
    const frame = {
        style,
        animate(frames, options) {
            const motion = { frames, options, cancelled: false, cancel() { this.cancelled = true; },
                effect: { getComputedTiming: () => ({ progress: .5 }) } };
            animations.push(motion);
            return motion;
        }
    };
    const media = { naturalWidth: 1800, naturalHeight: 1200, matches: () => false, style };
    const state = { rotation: 0, scale: 1, translateX: 0, translateY: 0, view: { stage, frame, media } };
    const viewer = app.stubViewerNavigation(state);
    try {
        app.fitPhotoToStage();
        assert.equal(state.scale, .5);
        assert.equal(reads, 3);
        writes.length = 0;
        for (let i = 0; i < 120; i++) {
            state.translateX = i % 10;
            app.updatePhotoViewerTransform();
        }
        assert.equal(reads, 3);
        assert.equal(writes.length, 119);
        assert.ok(writes.every(name => name === 'translate'));
        state.translateX = 0;
        viewer.action('rotate-right');
        assert.equal(state.scale, 1 / 3);
        assert.equal(animations[0].options.duration, 220);
        assert.equal(animations[0].frames[0].transform, 'rotate(0deg) scale(1.5)');
        viewer.action('rotate-left');
        assert.ok(animations[0].cancelled);
        assert.equal(state.scale, .5);
        assert.match(animations[1].frames[0].transform, /^rotate\(45deg\) scale\(0\.8333/);
        assert.equal(style.transform, 'rotate(0deg)');
        assert.equal(reads, 3);
        state.scale = 1.25;
        app.updatePhotoViewerTransform();
        assert.ok(animations[1].cancelled);
        globalThis.window.matchMedia = () => ({ matches: true });
        viewer.action('rotate-right');
        assert.equal(state.scale, 1.25);
        assert.equal(style.width, '2250px');
        assert.equal(animations.length, 2);
        assert.equal(style.transform, 'rotate(90deg)');
    } finally {
        app.stopPhotoRotation();
        viewer.restore();
    }
});

test('单项图片和视频切换保留媒体及查看状态，不重新渲染或重置', t => {
    for (const kind of ['image', 'video']) {
        const state = { photos: [{ kind }], index: 0, scale: 2, rotation: 90,
            translateX: 12, translateY: 20, videoVolume: .6, videoRate: 1.5 };
        const original = structuredClone(state);
        const viewer = app.stubViewerNavigation(state);
        try {
            viewer.action('prev');
            viewer.action('next');
            viewer.show(-1);
            viewer.show(1);
            assert.deepEqual(viewer.calls, []);
            assert.deepEqual(state, original);
        } finally { viewer.restore(); }
    }
});

test('新图完成解码后在同一帧先适配、取色，再显示并移除旧图', async t => {
    let finishDecode;
    const frames = [];
    const previousFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = callback => frames.push(callback);
    t.after(() => { globalThis.requestAnimationFrame = previousFrame; });
    const viewer = app.stubViewerImageReveal({ decode: () => new Promise(resolve => { finishDecode = resolve; }) });
    t.after(() => viewer.restore());
    const reveal = viewer.reveal();
    assert.deepEqual(viewer.calls, []);
    assert.equal(frames.length, 0);
    finishDecode();
    await reveal;
    assert.deepEqual(viewer.calls, []);
    frames.shift()();
    assert.deepEqual(viewer.calls, ['fit', 'background', ['visibility', ''], 'clear-loading', 'remove-preview', 'remove-previous']);
});

test('切图或关闭后，解码等待和绘制等待中的旧任务不能改变当前画面', async t => {
    const frames = [];
    const previousFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = callback => frames.push(callback);
    t.after(() => { globalThis.requestAnimationFrame = previousFrame; });
    for (const duringDecode of [true, false]) {
        let finishDecode;
        const viewer = app.stubViewerImageReveal({ decode: () => new Promise(resolve => { finishDecode = resolve; }) });
        try {
            const reveal = viewer.reveal();
            if (duringDecode) viewer.change(null);
            finishDecode();
            await reveal;
            if (!duringDecode) {
                viewer.change({});
                frames.shift()();
            }
            assert.equal(frames.length, 0);
            assert.deepEqual(viewer.calls, []);
        } finally { viewer.restore(); }
    }
});

test('不支持 decode 时仍先适配再显示，解码失败只提示当前图片错误', async t => {
    const frames = [];
    const previousFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = callback => frames.push(callback);
    t.after(() => { globalThis.requestAnimationFrame = previousFrame; });
    for (const current of [true, false]) {
        const viewer = app.stubViewerImageReveal({ decode: async () => { throw new Error('图片解码失败'); } });
        try {
            if (!current) viewer.change(null);
            await viewer.reveal();
            assert.deepEqual(viewer.calls, current ? ['error'] : []);
            assert.equal(frames.length, 0);
        } finally { viewer.restore(); }
    }
    const viewer = app.stubViewerImageReveal({});
    try {
        await viewer.reveal();
        frames.shift()();
        assert.deepEqual(viewer.calls, ['fit', 'background', ['visibility', ''], 'clear-loading', 'remove-preview', 'remove-previous']);
    } finally { viewer.restore(); }
});

test('多项媒体继续循环切换，归一化后仍是当前项时不重新加载', () => {
    const state = { photos: [{ kind: 'image' }, { kind: 'video' }], index: 0 };
    const viewer = app.stubViewerNavigation(state);
    try {
        viewer.show(2);
        assert.deepEqual(viewer.calls, []);
        viewer.action('prev');
        assert.equal(state.index, 1);
        assert.deepEqual(viewer.calls, ['reset', 'render']);
        viewer.action('next');
        assert.equal(state.index, 0);
        assert.deepEqual(viewer.calls, ['reset', 'render', 'reset', 'render']);
    } finally { viewer.restore(); }
});

test('字体样式异步到达后再等目标字形，样式失败用回退字体，迟到不补播翻页', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
    t.after(() => Object.assign(globalThis, previous));
    let link;
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const fonts = { ready: Promise.resolve() };
    globalThis.document = {
        fonts, createElement: tag => ({ tag }),
        head: { append(node) { link = node; } }
    };
    globalThis.getComputedStyle = () => ({ backgroundImage: 'none', getPropertyValue: () => '' });
    const calls = [];
    const wait = () => app.waitForPageTurnAssets([], ready => calls.push(ready));
    const flush = () => new Promise(resolve => setImmediate(resolve));

    app.loadJournalFonts('fonts.css');
    assert.equal(link.tag, 'link');
    assert.equal(link.rel, 'stylesheet');
    assert.equal(link.href, 'fonts.css');
    wait();
    await flush();
    assert.deepEqual(calls, [], '不能把加载字集前的就绪状态当作已经排版完成');
    link.onload();
    fonts.ready = pending;
    await flush();
    assert.equal(link.onload, null);
    assert.equal(link.onerror, null);
    assert.deepEqual(calls, []);
    finish();
    await flush();
    assert.deepEqual(calls, [true]);

    app.loadJournalFonts('missing.css');
    wait();
    link.onerror();
    await flush();
    assert.deepEqual(calls, [true, true], '字体样式失败仍可用系统字体翻阅');

    app.loadJournalFonts('slow.css');
    wait();
    t.mock.timers.tick(2000);
    assert.deepEqual(calls, [true, true, false], '样式和解码共用两秒上限');
    link.onload();
    await flush();
    assert.deepEqual(calls, [true, true, false]);
});

test('翻页等待纸面、可见图片和字体解码，忽略屏外图片并能取消、失败和超时回退', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { document: globalThis.document, window: globalThis.window,
        Image: globalThis.Image, getComputedStyle: globalThis.getComputedStyle };
    t.after(() => Object.assign(globalThis, previous));
    const deferred = () => {
        let resolve, reject;
        const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
        return { promise, resolve, reject };
    };
    let background = deferred();
    let fonts = deferred();
    const photo = deferred();
    const requests = [];
    globalThis.document = { fonts: { get ready() { return fonts.promise; } } };
    globalThis.window = { innerHeight: 800 };
    globalThis.Image = class {
        set src(value) { requests.push(value); }
        decode() { return background.promise; }
    };
    globalThis.getComputedStyle = () => ({ backgroundImage: 'url("paper.webp"), url("paper.webp")' });
    let decodes = 0;
    const visible = { getBoundingClientRect: () => ({ width: 100, height: 100, top: 40, bottom: 140 }),
        decode() { decodes++; return photo.promise; } };
    const offscreen = { getBoundingClientRect: () => ({ width: 100, height: 100, top: 900, bottom: 1000 }),
        decode() { assert.fail('屏外懒加载图片不阻塞翻页'); } };
    const page = { getBoundingClientRect: () => ({ top: 0, bottom: 800 }), querySelectorAll: () => [visible, offscreen] };
    const calls = [];
    app.waitForPageTurnAssets([page, page], ready => calls.push(ready));
    assert.deepEqual(requests, ['paper.webp'], '两页共用纸面只准备一次');
    assert.equal(decodes, 1, '同一张可见照片只能加入一次等待');
    background.resolve();
    fonts.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, [], '可见照片未解码时不开始动画');
    photo.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, [true]);

    fonts = deferred();
    const cancel = app.waitForPageTurnAssets([page], ready => calls.push(ready));
    cancel();
    fonts.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, [true], '取消后的旧资源回调不重启动画');

    background = deferred();
    app.waitForPageTurnAssets([page], ready => calls.push(ready));
    background.reject(new Error('纸面加载失败'));
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(calls, [true, false]);

    background = deferred();
    app.waitForPageTurnAssets([page], ready => calls.push(ready));
    t.mock.timers.tick(2000);
    assert.deepEqual(calls, [true, false, false], '过慢资源直接切页，不无限等待');
    background.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(calls.length, 3, '超时后的迟到回调不重复播放');
});

test('慢缩略图不拖住内页翻动，字体仍须就绪，取消与迟到的图片不会重复交接', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { document: globalThis.document, window: globalThis.window, getComputedStyle: globalThis.getComputedStyle };
    t.after(() => Object.assign(globalThis, previous));
    let finishImage, finishFont;
    const image = new Promise(resolve => { finishImage = resolve; });
    const fonts = new Promise(resolve => { finishFont = resolve; });
    globalThis.document = { fonts: { ready: fonts } };
    globalThis.window = { innerHeight: 800 };
    globalThis.getComputedStyle = () => ({});
    const photo = { getBoundingClientRect: () => ({ top: 20, bottom: 80, width: 80, height: 60 }),
        closest: selector => selector === '.photo-sleeve' };
    const page = { getBoundingClientRect: () => ({ top: 0, bottom: 700 }), querySelectorAll: () => [photo] };
    const calls = [];
    const wait = (name, limit) => bookSnapshot.waitForVisibleAssets([page], ok => calls.push([name, ok]), null, () => image, limit);
    const flush = () => new Promise(resolve => setImmediate(resolve));
    wait('内页', 96);
    wait('开合');
    const cancel = wait('取消', 48);
    cancel();
    t.mock.timers.tick(96);
    await flush();
    assert.deepEqual(calls, []);
    finishFont();
    await flush();
    assert.deepEqual(calls, [['内页', true]]);
    finishImage();
    await flush();
    t.mock.timers.tick(2000);
    assert.deepEqual(calls, [['内页', true], ['开合', true]]);
});

test('手机独立衬底参与翻页资源等待，副本保留已冻结的纸面材质', async t => {
    const previous = { document: globalThis.document, window: globalThis.window, getComputedStyle: globalThis.getComputedStyle, Image: globalThis.Image };
    t.after(() => Object.assign(globalThis, previous));
    let finish;
    const decoded = new Promise(resolve => { finish = resolve; });
    const body = {};
    globalThis.document = { body, fonts: { ready: Promise.resolve() }, createElement: () => ({ style: {} }) };
    globalThis.window = { innerHeight: 844 };
    let enabled = true;
    let backdropReads = 0;
    const paper = {
        height: '844px', background: 'url("https://example.test/paper.webp") center / cover #f3e8cf',
        backgroundImage: 'url("https://example.test/paper.webp")', backgroundBlendMode: 'normal, multiply'
    };
    globalThis.getComputedStyle = (node, pseudo) => {
        if (node === body && pseudo === '::after') {
            backdropReads += 1;
            return paper;
        }
        return { backgroundImage: 'none', getPropertyValue: () => node === body && enabled ? '1' : '' };
    };
    const sources = [];
    globalThis.Image = class { set src(value) { sources.push(value); } decode() { return decoded; } };
    const page = { getBoundingClientRect: () => ({ top: 0, bottom: 844 }), querySelectorAll: () => [] };
    const ready = [];
    app.waitForPageTurnAssets([page, page], value => ready.push(value));
    assert.deepEqual(sources, ['https://example.test/paper.webp']);
    assert.equal(backdropReads, 1, '一组页面共享一次衬底读取');
    const layers = [];
    const snapshot = { append: layer => layers.push(layer) };
    bookSnapshot.freezeMobilePaperBackground(snapshot, -228800);
    assert.equal(layers[0].className, 'mobile-page-paper');
    assert.deepEqual(layers[0].style, {
        top: '228800px', height: '844px', background: paper.background, backgroundBlendMode: paper.backgroundBlendMode
    }, '深滚动纸面仅在原视口高度上按原混合方式绘制背景');
    bookSnapshot.freezeMobilePaperBackground(snapshot, 112);
    assert.equal(layers[1].style.top, '-112px', '顶部排除导航占位后仍对齐视口');
    enabled = false;
    bookSnapshot.freezeMobilePaperBackground(snapshot);
    assert.equal(layers.length, 2);
    assert.equal(layers[0].style.background, paper.background, '切换到没有衬底的路由后，旧副本仍保留原材质');
    assert.deepEqual(ready, []);
    finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(ready, [true]);
});

test('翻页等待尚无 src 和正在读取的可见缩略图，复用懒加载任务并等到解码完成', async t => {
    const previous = { document: globalThis.document, window: globalThis.window,
        fetch: globalThis.fetch, getComputedStyle: globalThis.getComputedStyle,
        IntersectionObserver: globalThis.IntersectionObserver };
    t.after(() => Object.assign(globalThis, previous));
    let finishFetch, finishDecode, startDecode;
    const response = new Promise(resolve => { finishFetch = resolve; });
    const decoded = new Promise(resolve => { finishDecode = resolve; });
    const decoding = new Promise(resolve => { startDecode = resolve; });
    const requests = [];
    let observer, decodeCount = 0;
    globalThis.fetch = async url => {
        if (url === 'index.html') return new Response(null, { headers: { 'X-Travel-Media-Cache': 'disk-v1' } });
        requests.push(url);
        return response;
    };
    globalThis.IntersectionObserver = class {
        constructor(callback) { observer = callback; }
        observe() {}
        unobserve() {}
        disconnect() {}
    };
    globalThis.window = { innerHeight: 800, IntersectionObserver: true };
    globalThis.getComputedStyle = () => ({ backgroundImage: 'none' });
    const visible = Object.assign(new EventTarget(), {
        dataset: { src: '.cache/media-previews/photos/trip/turn.png.jpg' }, isConnected: true,
        closest: selector => selector === '[hidden]' ? null : ({ dataset: { mediaSrc: 'data/photos/trip/turn.png', mediaKind: 'image' } }),
        getBoundingClientRect: () => ({ width: 100, height: 100, top: 40, bottom: 140 }),
        decode() { decodeCount += 1; startDecode(); return decoded; }
    });
    t.after(() => { if (visible.src) URL.revokeObjectURL(visible.src); });
    const offscreen = { dataset: { src: 'offscreen.jpg' },
        getBoundingClientRect: () => ({ width: 100, height: 100, top: 900, bottom: 1000 }),
        closest() { assert.fail('屏外图片不应提前读取'); } };
    t.after(() => app.stopTestPageMedia(visible, offscreen));
    const page = { getBoundingClientRect: () => ({ top: 0, bottom: 800 }), querySelectorAll: () => [visible, offscreen] };
    globalThis.document = { querySelectorAll: () => [visible, offscreen] };
    app.observePhotoSleeveMedia();
    const ready = [];
    app.waitForPageTurnAssets([page], value => ready.push(value));
    observer([{ target: visible, isIntersecting: true }]);
    const mobilePage = { ...page, getBoundingClientRect: () => ({ top: 0, bottom: 0 }) };
    app.waitForPageTurnAssets([mobilePage], value => ready.push(value));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(visible.src, undefined);
    assert.equal(visible.loading, 'eager');
    assert.deepEqual(ready, [], '尚未获得 Blob URL 时不能复制新页');
    assert.deepEqual(requests, ['.cache/media-previews/photos/trip/turn.png.jpg?cached=1'], '观察器和两次翻页共用一次读取');
    finishFetch(new Response(new Blob(['preview'], { type: 'image/jpeg' })));
    await decoding;
    assert.match(visible.src, /^blob:/);
    assert.equal(decodeCount, 1);
    assert.deepEqual(ready, [], '设置 src 后还要等待解码');
    finishDecode();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(ready, [true, true], '手机 display: contents 纸页也等待可见缩略图');
    assert.equal(offscreen.dataset.src, 'offscreen.jpg');
});

test('翻页等待仍隐藏且尚无 src 的头像读取与解码，用相框判断可见性', async t => {
    const previous = { document: globalThis.document, window: globalThis.window,
        fetch: globalThis.fetch, getComputedStyle: globalThis.getComputedStyle };
    t.after(() => Object.assign(globalThis, previous));
    let finishFetch, finishDecode, startDecode;
    const response = new Promise(resolve => { finishFetch = resolve; });
    const decoded = new Promise(resolve => { finishDecode = resolve; });
    const decoding = new Promise(resolve => { startDecode = resolve; });
    globalThis.fetch = async url => url === 'index.html'
        ? new Response(null, { headers: { 'X-Travel-Media-Cache': 'disk-v1' } }) : response;
    globalThis.window = { innerHeight: 800, location: { href: 'http://localhost/' } };
    globalThis.getComputedStyle = () => ({ backgroundImage: 'none' });
    const avatar = Object.assign(new EventTarget(), {
        dataset: { src: 'data/profile/profile-picture.png' }, isConnected: true, hidden: true,
        hasAttribute: name => name === 'data-profile-picture-image',
        parentElement: { isConnected: true, getBoundingClientRect: () => ({ width: 100, height: 100, top: 40, bottom: 140 }) },
        getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
        decode() { startDecode(); return decoded; }
    });
    t.after(() => app.stopTestPageMedia(avatar));
    const page = { querySelectorAll: () => [avatar], getBoundingClientRect: () => ({ top: 0, bottom: 800 }) };
    globalThis.document = { querySelectorAll: () => [avatar] };
    app.syncProfilePictureImages();
    const ready = [];
    app.waitForPageTurnAssets([page], value => ready.push(value));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(ready, [], '头像仍隐藏且无 src 时也不能提前开始动画');
    finishFetch(new Response(new Blob(['avatar-preview'], { type: 'image/jpeg' })));
    await decoding;
    avatar.naturalWidth = avatar.naturalHeight = 100;
    avatar.onload();
    assert.equal(avatar.hidden, false);
    assert.deepEqual(ready, [], '头像读取后继续等待解码');
    finishDecode();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(ready, [true]);
});

async function checkPageReversal({ animations, spread, mobile, tick }) {
    const scenario = app.stubReadingRoutes();
    const source = app.parseRoute(mobile ? '#ledger?view=notes' : '#preface');
    const target = app.parseRoute(mobile ? '#preface' : '#ledger?view=notes');
    const select = () => animations.filter(item => item.owner?.className === (mobile ? 'mobile-page-strip' : 'book-curl-strip'));
    try {
        scenario.enableMotion();
        spread.contains = () => false;
        globalThis.document.body = { dataset: {} };
        globalThis.window.scrollTo = ({ top }) => { globalThis.window.scrollY = top; };
        scenario.render(source, { initial: true });
        globalThis.window.scrollY = 1209;
        const start = animations.length;
        scenario.render(target);
        const first = animations[start];
        const strips = select().filter(item => !item.cancelled);
        assert.ok(strips.length >= 12);
        first.currentTime = first.timing.duration / 2;
        scenario.queue();
        const reverse = animations.length;
        scenario.render(source);
        assert.equal(first.cancelled, true);
        assert.equal(scenario.queued(), false);
        assert.deepEqual(scenario.calls, [source.name, target.name], '折返时不重排正文');
        const active = select().filter(item => !item.cancelled);
        assert.equal(active.length, strips.length);
        active.forEach((item, i) => {
            assert.equal(item.owner, strips[i].owner, '沿用同一条纸带');
            const poses = strips[i].keyframes;
            assert.equal(item.keyframes[0].transform, poses[(poses.length - 1) / 2].transform, '从当前曲面起步');
            assert.equal(item.keyframes.at(-1).transform, (mobile ? poses.at(-1) : poses[0]).transform, '原路回到起点');
        });
        first.finish?.();
        await Promise.resolve();
        assert.equal(animations[reverse].cancelled === true, false, '原来的完成通知不能提早落页');
        // 非整数合成帧处，浏览器显示的变换可能与模型重新投影略有差异。
        const sample = 'matrix(1, 0, 0, 1, 120, 45)';
        const measured = active[0];
        measured.effect = { target: measured.owner };
        measured.owner.matches = selector => selector.includes('.' + measured.owner.className);
        const computed = globalThis.getComputedStyle;
        const resume = animations.length;
        animations[reverse].currentTime = animations[reverse].timing.duration * .37;
        try {
            globalThis.getComputedStyle = node => node === measured.owner ? { transform: sample } : computed(node);
            scenario.render(target);
        } finally {
            globalThis.getComputedStyle = computed;
        }
        assert.equal(select().find(item => !item.cancelled).keyframes[0].transform, sample);
        assert.ok(active.every(item => item.cancelled));
        animations[resume].currentTime = animations[resume].timing.duration * .49;
        const final = animations.length;
        scenario.render(source);
        assert.ok(select().filter(item => !item.cancelled).every((item, i) => item.owner === strips[i].owner));
        if (tick) tick(2000);
        else animations[final].finish();
        await Promise.resolve();
        assert.deepEqual(scenario.calls, [source.name, target.name, source.name]);
        assert.equal(globalThis.window.scrollY, 1209);
        assert.ok(animations.slice(start).every(item => item.cancelled));
        assert.equal(spread.inert === true, false);

        // 折返未落地时合书，底层 DOM 仍是刚才撤销的页面。合书和再开都应以原页为准。
        const next = animations.length;
        scenario.render(app.parseRoute('#photos?all=1'));
        animations[next].currentTime = animations[next].timing.duration * .42;
        globalThis.window.scrollY = 0;
        scenario.render(source);
        scenario.render(app.parseRoute('#archive'));
        assert.equal(scenario.turnDirection(), 'forward', '归档在折返原页之后，被撤销的全部相册之前');
        scenario.render(app.parseRoute('#cover'), { animate: false });
        assert.equal(scenario.queued(), false);
        assert.equal(scenario.closed().hash, app.serializeRoute(source), '合书保存折返目标');
        assert.equal(scenario.closed().windowY, 1209);
        assert.ok(animations.slice(next).every(item => item.cancelled));
        globalThis.window.scrollY = 0;
        scenario.render(source, { animate: false });
        assert.equal(globalThis.window.scrollY, 1209);
        assert.equal(scenario.calls.at(-1), source.name);
    } finally {
        app.clearPageTurn();
        scenario.restore();
    }
}

test('桌面正反翻页只合成书口、纸边和中缝，厚叠混合两端落影，手持和撤销均清理', t => {
    const saved = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
    t.after(() => Object.assign(globalThis, saved));
    const shadows = [];
    const createNode = () => {
        const classes = new Set();
        return {
            classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
            style: { setProperty(name, value) { this[name] = value; } },
            cloneNode: createNode, querySelectorAll: () => [], setAttribute() {}, removeAttribute() {},
            append() {}, before(node) { shadows.push(node); }, remove() { this.removed = true; },
            width: 600, getBoundingClientRect() { return { width: this.width, height: 800 }; }
        };
    };
    globalThis.document = { createElement: createNode };
    globalThis.getComputedStyle = () => ({ perspective: '2600px' });
    for (const [from, to] of [[8, 152], [152, 8], [8, 9]]) {
        const backwards = from > to;
        const paper = createPaper({ from, to, backwards });
        const spread = createNode(), seam = createNode(), leftPage = createNode(), rightPage = createNode();
        const stacks = [createNode(), createNode()];
        stacks[0].classList.add('book-page-stack-left');
        spread.parentElement = createNode();
        spread.parentElement.querySelectorAll = selector => selector === '.book-page-stack' ? stacks : [];
        spread.querySelector = selector => selector === '.book-binding' ? seam : null;
        const shift = 800 * (to - from) * paper.fitted.paper / paper.fitted.height;
        const surface = mountDesktopTurn({ spread, leftPage, rightPage }, () => {
            leftPage.width += shift;
            rightPage.width -= shift;
        }, { backwards, paper, overlap: 1, stripCount: () => 12, getYearBookmarksScrollLeft: () => 0 });
        surface.reserve();
        surface.prepare(ok => assert.ok(ok));
        const poses = new Map();
        const track = solvePaper(paper);
        assert.ok(surface.project(track, (node, keys) => poses.set(node, keys)));
        const trims = [...poses.keys()].filter(node => node.className?.startsWith('book-turn-trim'));
        assert.equal(trims.length, 2);
        assert.equal(shadows.length, Math.abs(shift) >= 1 ? 4 : 0);
        for (const node of [seam, ...trims, ...stacks, ...shadows]) {
            assert.ok(poses.get(node).every(key => key.transform && Object.keys(key).every(
                name => ['offset', 'transform', 'opacity'].includes(name))));
        }
        const end = node => poses.get(node).at(-1).transform;
        const close = (a, b) => assert.ok(Math.abs(a - b) < .00001);
        close(parseFloat(end(seam).slice('translateX('.length)), shift);
        for (const [i, side] of [1, -1].entries()) {
            close(parseFloat(end(trims[i]).slice('scaleX('.length)), 1 + side * shift / 600);
            close(parseFloat(end(stacks[i]).split('scale(')[1]), 1 + side * shift / 600);
        }
        for (const [i, shadow] of shadows.entries()) {
            close(poses.get(shadow)[0].opacity, 1 - i % 2);
            close(poses.get(shadow).at(-1).opacity, i % 2);
        }
        surface.project({ poses: [track.poses[1]] }, (node, [key]) => { node.style.transform = key.transform; });
        assert.ok(seam.style.transform && stacks.every(stack => stack.style.transform));
        surface.clear();
        assert.ok([...trims, ...shadows].every(node => node.removed));
        assert.ok(stacks.every(stack => !stack.style.transform && !stack.classList.contains('book-stack-moving')));
        assert.equal(seam.style.transform, '');
        assert.equal(spread.classList.contains('book-turn-trimmed'), false);
        shadows.length = 0;
    }
});

test('桌面连续翻页加速落稳后衔接最新目标，取消会清理副本', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { window: globalThis.window, document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    t.after(() => { app.clearPageTurn(); Object.assign(globalThis, previous); });
    let tick = 0;
    const autoFrame = callback => { callback(performance.now() + (tick += 16)); return 1; };
    globalThis.requestAnimationFrame = autoFrame;
    globalThis.cancelAnimationFrame = () => {};
    const copies = new Set();
    const animations = [];
    const createNode = () => ({
        classList: {
            values: new Set(),
            add(...names) { names.forEach(name => this.values.add(name)); },
            remove(...names) { names.forEach(name => this.values.delete(name)); }
        },
        style: { setProperty() {} },
        scrollTop: 45,
        children: [],
        getBoundingClientRect: () => ({ width: 600, height: 800 }),
        animate(keyframes, timing) {
            const animation = { owner: this, keyframes, timing, cancelled: false, pause() {}, play() {}, cancel() { this.cancelled = true; } };
            animations.push(animation);
            return animation;
        },
        cloneNode: createNode,
        querySelectorAll: () => [],
        setAttribute() {},
        removeAttribute() {},
        append(...nodes) { this.children.push(...nodes); nodes.forEach(node => copies.add(node)); },
        remove() { copies.delete(this); }
    });
    const spread = createNode();
    globalThis.document = { createElement: createNode };
    globalThis.getComputedStyle = () => ({ background: '#fff', padding: '42px 40px 36px' });
    globalThis.window = { matchMedia: () => ({ matches: false }) };
    const leftPage = createNode();
    const rightPage = createNode();
    leftPage.inert = rightPage.inert = false;
    app.setTestState({ spread, leftPage, rightPage });
    let rendered = '';
    app.renderWithPageTurn(() => { rendered = '第一页'; });
    assert.equal(spread.classList.values.has('turn-forward'), true);
    assert.equal(leftPage.inert, true);
    assert.equal(rightPage.inert, true);
    const firstLeaf = [...copies].find(node => node.className === 'book-turn-leaf');
    assert.equal(firstLeaf.inert, true);
    const projection = [...copies].find(node => node.className === 'book-turn-projection');
    assert.equal(projection.children[0], firstLeaf);
    assert.equal(projection.inert, true);
    assert.equal(animations.find(a => a.owner === projection).keyframes.at(-1).opacity, 0);
    assert.ok(animations.every(a => a.owner !== firstLeaf), '组透明度只能影响完成投影后的画面');
    const strips = firstLeaf.children;
    assert.ok(strips.length >= 12);
    for (const strip of strips) {
        assert.equal(strip.children.length, 2);
        for (const face of strip.children) {
            const [surface] = face.children;
            const [page, shade] = surface.children;
            assert.ok(parseFloat(surface.style.width) < 600);
            assert.equal(page.style.width, '600px', '局部绘制不改变纸页原始排版宽度');
            assert.equal(page.scrollTop, 45);
            assert.equal(shade.className, 'book-curl-shade');
        }
    }
    assert.equal(animations[0].keyframes.find(frame => frame.offset === .72).opacity, 1);
    assert.equal(animations[0].keyframes.at(-1).opacity, 0, '对页副本在落页前完成交接');
    t.mock.timers.tick(100);
    app.renderWithPageTurn(() => { rendered = '第二页'; }, { direction: 'back' });
    assert.equal(copies.has(firstLeaf), true, '打断时保留当前卷曲纸面');
    assert.equal(rendered, '第一页', '先落稳旧纸页，再渲染新目标');
    assert.equal(animations.every(animation => animation.playbackRate === 920 / 160), true, '纸带与阴影同步加速');
    app.renderWithPageTurn(() => { rendered = '最新目标'; }, { direction: 'back' });
    t.mock.timers.tick(159);
    assert.equal(copies.has(firstLeaf), true);
    t.mock.timers.tick(1);
    assert.equal(rendered, '最新目标', '连点只渲染最后一次目标');
    assert.equal(copies.has(firstLeaf), false);
    assert.equal(copies.has(projection), false);
    assert.equal(animations.slice(0, 12).every(animation => animation.cancelled), true);
    assert.equal(spread.classList.values.has('turn-back'), true);
    const secondLeaf = [...copies].find(node => node.className === 'book-turn-leaf');
    assert.equal(secondLeaf.children.length, 12, '连续翻动时减少双面纸带副本');
    t.mock.timers.tick(620);
    assert.equal(copies.has(secondLeaf), true);
    app.renderWithPageTurn(() => { rendered = '最后一页'; }, { animate: false });
    t.mock.timers.tick(1000);
    assert.equal(rendered, '最后一页');
    assert.equal(copies.has(secondLeaf), false);
    assert.equal(leftPage.inert, false);
    assert.equal(rightPage.inert, false);
    assert.equal(spread.classList.values.size, 0);
    globalThis.window.matchMedia = () => ({ matches: true });
    app.renderWithPageTurn(() => { rendered = '减少动态效果'; });
    assert.equal(rendered, '减少动态效果');
    assert.equal(spread.classList.values.size, 0);
    globalThis.window.matchMedia = () => ({ matches: false });
    const pendingFrames = [];
    globalThis.requestAnimationFrame = callback => { pendingFrames.push(callback); return 2; };
    app.renderWithPageTurn(() => { rendered = '等待首帧'; });
    const startingPage = [...copies].find(node => node.classList.values.has('book-turn-starting'));
    assert.ok(startingPage, '首次建层时使用平面旧页覆盖真实新页');
    assert.equal(startingPage.style.padding, '42px 40px 36px', '旧页内边距不受新路由样式影响');
    assert.equal(startingPage.scrollTop, 45, '准备帧保留旧页阅读位置');
    assert.equal([...copies].some(node => node.className === 'book-turn-lift'), false, '准备时只有平页，不叠加独立卷角');
    const waitingAnimations = animations.length;
    app.renderWithPageTurn(() => assert.fail('首帧等待时不应绘制中间目标'));
    const begin = performance.now();
    pendingFrames.shift()(begin);
    assert.equal(copies.has(startingPage), true, '首次绘制完成前保留平面旧页');
    app.renderWithPageTurn(() => { rendered = '首帧期间的最终目标'; });
    assert.equal(animations.length, waitingAnimations, '准备期间只建一组曲面');
    pendingFrames.shift()(begin + 16);
    assert.equal(copies.has(startingPage), true, '两次合成回调仍不足以确认双面纸带已栅格化');
    pendingFrames.shift()(begin + 32);
    assert.equal(copies.has(startingPage), false, '播放动画时交接给曲面纸带');
    t.mock.timers.tick(159);
    assert.equal(rendered, '等待首帧');
    t.mock.timers.tick(1);
    assert.equal(rendered, '首帧期间的最终目标');
    app.clearPageTurn();
    pendingFrames.splice(0).forEach(callback => callback());
    app.renderWithPageTurn(() => { rendered = '首帧仍在合成'; });
    const delayed = pendingFrames.shift();
    const beforeDeadline = animations.length;
    app.renderWithPageTurn(() => assert.fail('不应显示中间页'));
    t.mock.timers.tick(100);
    app.renderWithPageTurn(() => { rendered = '合成期间最后一次导航'; });
    t.mock.timers.tick(59);
    assert.equal(rendered, '首帧仍在合成');
    t.mock.timers.tick(1);
    assert.equal(rendered, '合成期间最后一次导航');
    assert.equal(leftPage.inert || rightPage.inert, false);
    delayed();
    assert.equal(animations.length, beforeDeadline);
    assert.equal(pendingFrames.length, 0);
    app.renderWithPageTurn(() => { rendered = '跨越多张纸'; }, { position: 80 });
    const bundle = [...copies].find(node => node.className === 'book-turn-leaf');
    const bundleStrips = bundle.children.filter(item => item.className === 'book-curl-strip');
    assert.equal(bundleStrips.length, 12);
    for (const strip of bundleStrips) {
        assert.ok(animations.some(item => item.owner === strip));
        for (const face of strip.children.slice(0, 2)) {
            const [surface] = face.children;
            assert.match(surface.style.transform, /^matrix\(/);
            assert.ok(!animations.some(item => item.owner === surface), '厚叠的正反面取样固定，不单独建动画');
            assert.ok(animations.some(item => item.owner === surface.children[1]), '仍保留随曲面运动的光影');
        }
    }
    app.clearPageTurn();
    pendingFrames.splice(0).forEach(callback => callback());
    app.renderWithPageTurn(() => { rendered = '取消前的准备帧'; });
    const cancelledStartingPage = [...copies].find(node => node.classList.values.has('book-turn-starting'));
    app.renderWithPageTurn(() => { rendered = '取消待开始的翻页'; }, { animate: false });
    assert.equal(copies.has(cancelledStartingPage), false, '取消首帧时清理平面旧页');
    pendingFrames.forEach(callback => callback());
    t.mock.timers.tick(2000);
    assert.equal(rendered, '取消待开始的翻页');
    assert.equal(spread.classList.values.size, 0);
    assert.equal(animations.every(animation => animation.cancelled), true);
    pendingFrames.length = 0;

    const hand = { progress: 1, grip: 1, y: .1, span: 1200 };
    const results = [];
    app.renderWithPageTurn(() => { rendered = '手持翻页'; }, {
        preview: { hand, settle: accepted => results.push(accepted) }
    });
    const oldPage = [...copies].find(node => node.classList.values.has('book-turn-starting'));
    const resting = [...copies].find(node => node.classList.values.has('book-turn-resting'));
    const held = [...copies].find(node => node.className === 'book-turn-projection');
    pendingFrames.shift()(0);
    assert.ok(copies.has(oldPage), '按住时也要等纸带完成首幅绘制');
    pendingFrames.shift()(16);
    assert.ok(!copies.has(oldPage));
    let now = 16;
    for (const progress of [1, .99, .35, 1]) {
        hand.progress = progress;
        hand.wake();
        while (pendingFrames.length) {
            assert.ok(now < 5000);
            pendingFrames.shift()(now += 16);
            for (const node of [resting, held]) {
                assert.ok(copies.has(node));
                assert.equal(Number(node.style.opacity ?? 1), 1, '拖到底再折返也不能把两张纸叠成半透明');
            }
        }
    }
    assert.deepEqual(results, []);
    hand.released = true;
    hand.wake();
    pendingFrames.shift()(now + 16);
    assert.deepEqual(results, [true]);
    assert.equal(animations.find(a => a.owner === held).keyframes.at(-1).opacity, 0);
    app.clearPageTurn();
    assert.equal(rendered, '手持翻页');
    assert.equal(spread.classList.values.size, 0);
    assert.equal(animations.every(animation => animation.cancelled), true);
    globalThis.requestAnimationFrame = autoFrame;
    app.renderWithPageTurn(() => { rendered = '调整窗口前'; });
    app.renderWithPageTurn(() => { rendered = '窗口调整后的目标'; });
    app.clearPageTurn();
    assert.equal(rendered, '窗口调整后的目标', '尺寸变化清理动画时仍呈现最新路由');
    const listeners = {};
    const listen = (type, callback) => { listeners[type] = callback; };
    globalThis.document.addEventListener = listen;
    globalThis.window.addEventListener = listen;
    globalThis.window.matchMedia = query => query.includes('reduced-motion')
        ? { matches: false, addEventListener(type, callback) { listeners.preference = callback; } }
        : { matches: false };
    app.bindGlobalEvents();
    for (const action of ['preference', 'visibilitychange', 'blur']) {
        app.renderWithPageTurn(() => { rendered = '翻动中'; });
        let landed = 0;
        app.renderWithPageTurn(() => { rendered = action; landed++; });
        listeners.preference({ matches: false });
        listeners.visibilitychange();
        assert.equal(rendered, '翻动中');
        if (action === 'visibilitychange') globalThis.document.hidden = true;
        listeners[action]({ matches: true });
        assert.equal(rendered, action, '中断时应立即显示队列末尾目标');
        assert.equal(leftPage.inert || rightPage.inert, false);
        assert.equal(spread.classList.values.size, 0);
        assert.ok(animations.every(animation => animation.cancelled));
        if (globalThis.document.hidden) {
            const before = animations.length;
            app.renderWithPageTurn(() => { rendered = '后台新路由'; });
            assert.equal(rendered, '后台新路由');
            assert.equal(animations.length, before);
            globalThis.document.hidden = false;
        }
        t.mock.timers.tick(2000);
        assert.equal(landed, 1, '不重复渲染已中断的导航');
    }
    t.mock.timers.tick(2000);
    assert.equal(spread.classList.values.size, 0);
    assert.equal(leftPage.inert, false);

    let finishFonts;
    globalThis.document.fonts = { ready: new Promise(resolve => { finishFonts = resolve; }) };
    const count = animations.length;
    app.renderWithPageTurn(() => { rendered = '首次加载资源'; });
    assert.equal(animations.length, count, '目标资源就绪前不生成曲面动画');
    assert.ok([...copies].some(node => node.classList.values.has('book-turn-starting')), '加载时由平面旧页覆盖');
    finishFonts();
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(animations.length > count, '资源就绪后生成纸背副本并翻页');
    app.clearPageTurn();

    globalThis.document.fonts = { ready: new Promise(resolve => { finishFonts = resolve; }) };
    const beforeTimeout = animations.length;
    app.renderWithPageTurn(() => { rendered = '回退字体'; }, { direction: 'back' });
    t.mock.timers.tick(240);
    const fallbackStrips = animations.slice(beforeTimeout).filter(item => item.owner.className === 'book-curl-strip');
    assert.ok(fallbackStrips.length >= 12, '字体超时仍按原曲面翻动');
    const edge = fallbackStrips.at(-1);
    assert.equal(edge.timing.duration, 920);
    assert.equal(edge.owner.children[0].className, 'book-curl-face book-curl-front');
    assert.equal(edge.owner.children[1].className, 'book-curl-face book-curl-back');
    const x = pose => Number(pose.transform.slice(9, -1).split(',')[12]);
    assert.ok(x(edge.keyframes[0]) < 300 && x(edge.keyframes.at(-1)) > 600, '纸带从左页越过书脊到达右页');
    assert.ok(leftPage.inert && rightPage.inert);
    finishFonts();
    await Promise.resolve();
    await Promise.resolve();
    t.mock.timers.tick(919);
    assert.equal(edge.cancelled, false);
    t.mock.timers.tick(1);
    assert.equal(edge.cancelled, true);
    assert.equal(leftPage.inert || rightPage.inert, false);
    assert.equal(spread.classList.values.size, 0);

    globalThis.document.fonts = { ready: new Promise(resolve => { finishFonts = resolve; }) };
    const beforeSlow = animations.length;
    app.renderWithPageTurn(() => { rendered = '资源尚未就绪'; });
    app.renderWithPageTurn(() => assert.fail('慢资源不应导致中间页闪现'));
    t.mock.timers.tick(100);
    app.renderWithPageTurn(() => { rendered = '跳过等待的最新目标'; });
    t.mock.timers.tick(59);
    assert.equal(rendered, '资源尚未就绪');
    t.mock.timers.tick(1);
    assert.equal(rendered, '跳过等待的最新目标');
    assert.equal(spread.classList.values.size, 0);
    finishFonts();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(animations.length, beforeSlow, '迟到的资源不能启动已跳过的动画');

    globalThis.document.fonts = { ready: new Promise(resolve => { finishFonts = resolve; }) };
    app.renderWithPageTurn(() => { rendered = '取消资源准备'; });
    app.renderWithPageTurn(() => { rendered = '直接显示最新页'; }, { animate: false });
    const afterCancel = animations.length;
    finishFonts();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(animations.length, afterCancel, '取消资源准备后不创建旧动画');
    assert.equal(rendered, '直接显示最新页');
    delete globalThis.document.fonts;
    await checkPageReversal({ animations, spread, mobile: false, tick: ms => t.mock.timers.tick(ms) });
    assert.equal(spread.classList.values.size, 0);
    assert.equal(leftPage.inert, false);
});

test('翻页时横向年份只复制可见按钮及相邻两枚，保留两端宽度和真实滚动位置', () => {
    const copied = [];
    const group = {
        parentElement: { clientWidth: 168, scrollWidth: 2000, scrollLeft: 615,
            getBoundingClientRect: () => ({ left: 0, right: 168 }) },
        children: Array.from({ length: 24 }, (_, index) => ({
            getBoundingClientRect: () => ({ left: index * 80 - 615, right: index * 80 - 547 }),
            cloneNode(deep) {
                assert.equal(deep, true);
                copied.push(index);
                return { style: {} };
            }
        })),
        cloneNode(deep) {
            assert.equal(deep, false);
            return { style: {}, appendChild(child) { this.firstElementChild ??= child; this.lastElementChild = child; } };
        }
    };
    const copy = bookSnapshot.cloneTransitionYears(group);
    assert.deepEqual(copied, [6, 7, 8, 9, 10]);
    assert.equal(copy.firstElementChild.style.marginInlineStart, '480px');
    assert.equal(copy.lastElementChild.style.marginInlineEnd, '1040px');
    assert.equal(copy.style.flexWrap, 'nowrap');
    assert.equal(group.parentElement.scrollLeft, 615);
    group.parentElement.scrollWidth = group.parentElement.clientWidth;
    assert.equal(bookSnapshot.cloneTransitionYears(group), undefined, '完整显示或自然换行时沿用原结构');
});

test('窄屏翻页副本保留年份栏包含原生滚动条的实测高度，下面的目录不跳行', t => {
    const previous = { getComputedStyle: globalThis.getComputedStyle, document: globalThis.document, window: globalThis.window };
    t.after(() => Object.assign(globalThis, previous));
    globalThis.document = { body: {} };
    globalThis.window = { innerHeight: 844 };
    globalThis.getComputedStyle = () => ({});
    const empty = () => [];
    for (const height of [51.25, 57.25, 102]) {
        const bar = { style: {}, getBoundingClientRect: () => ({ height }) };
        const copy = { style: {} };
        const snapshot = {
            style: {}, classList: { add() {} }, setAttribute() {}, removeAttribute() {},
            querySelectorAll: empty, querySelector: key => key === '.year-bookmarks' ? copy : null
        };
        const spread = {
            querySelectorAll: empty, querySelector: key => key === '.year-bookmarks' ? bar : null,
            getBoundingClientRect: () => ({ top: 116, height: 1200 }), cloneNode: () => snapshot
        };
        bookSnapshot.captureMobilePage(spread, { width: 380 }, 116);
        assert.equal(copy.style.height, `${height}px`);
        assert.deepEqual(bar.style, {}, '真实年份栏留给浏览器重新排版');
    }
});

test('翻页复制前裁掉屏外记录，保持占位且不深拷贝屏外媒体', t => {
    const previous = globalThis.getComputedStyle;
    t.after(() => { globalThis.getComputedStyle = previous; });
    globalThis.getComputedStyle = () => ({ marginTop: '0px', marginBottom: '0px' });
    const depths = [];
    const makeRow = (top, height) => ({
        classList: { contains: () => false }, matches: () => false,
        style: {}, getBoundingClientRect: () => ({ top, bottom: top + height, height }),
        cloneNode(deep) { depths.push({ top, deep }); return { style: {}, deep }; }
    });
    const visible = makeRow(850, 120);
    const outside = makeRow(1100, 150);
    const cloneNode = () => ({ children: [], appendChild(child) { this.children.push(child); } });
    const stack = { children: [visible, outside], cloneNode };
    const source = { childNodes: [stack], cloneNode,
        querySelectorAll: selector => selector.includes('.place-records') ? [stack] : [] };
    stack.parentNode = source;
    visible.firstElementChild = {
        classList: { contains: name => name === 'clipped-date' }, firstElementChild: { offsetWidth: 16 },
        getBoundingClientRect: () => ({ left: 118, top: 887 })
    };
    Object.defineProperty(outside, 'firstElementChild', {
        get() { assert.fail('不能访问屏外日期牌'); }
    });
    const attachments = { left: 80, top: 100, height: 800, clips: [] };
    const copy = bookSnapshot.cloneTransitionContent(source, { top: 100, bottom: 900 }, attachments).children[0];
    assert.deepEqual(attachments.clips, [{ x: 38, y: 787, wire: 16, height: 800 }]);
    assert.equal(copy.children[0].deep, true, '跨越可视边界的记录仍需保留');
    assert.equal(copy.children[1].deep, false, '屏外媒体不得进入深拷贝');
    assert.equal(copy.children[1].style.height, '150px');
    assert.equal(copy.children[1].style.visibility, 'hidden');
    assert.deepEqual(outside.style, {}, '真实记录保持原样');
    assert.deepEqual(depths, [{ top: 850, deep: true }, { top: 1100, deep: false }]);
});

test('深滚动的多年目录及正文只测量边界，合并区间保留间距、小数高度与外边距', t => {
    const previous = globalThis.getComputedStyle;
    t.after(() => { globalThis.getComputedStyle = previous; });
    globalThis.getComputedStyle = item => ({ marginTop: '4px', marginBottom: item.bottomMargin || '8px' });
    let reads = 0;
    const row = (top, height, className, children = []) => ({
        top, children, classList: { contains: name => name === className },
        matches: selector => selector.includes('.' + className),
        getBoundingClientRect() { reads += 1; return { top, bottom: top + height, height }; },
        cloneNode(deep) {
            return { top, deep, style: {}, className, children: [], appendChild(n) { this.children.push(n); } };
        }
    });
    const rows = Array.from({ length: 3000 }, (_, i) => row((i - 1700) * 101, 90.5, 'ledger-entry'));
    rows[1699].bottomMargin = '9.5px';
    const entries = row(-171700, 302989.5, 'ledger-year-entries', rows);
    const years = row(-172500, 305000, 'timeline-list', [
        row(-172500, 700, 'ledger-year-group'),
        row(-171756, 303045.5, 'ledger-year-group', [row(-171756, 36, 'ledger-year-divider'), entries]),
        row(131335, 1165, 'ledger-year-group')
    ]);
    const snapshot = (stack, selector) => {
        const source = { childNodes: [stack], cloneNode: stack.cloneNode,
            querySelectorAll: query => query.includes(selector) ? [stack] : [] };
        stack.parentNode = source;
        return bookSnapshot.cloneTransitionContent(source, { top: 25, bottom: 260 }).children[0];
    };
    const yearsCopy = snapshot(years, '.timeline-list');
    assert.equal(yearsCopy.children[0].className, 'ledger-year-group');
    assert.equal(yearsCopy.children[0].style.height, '700px');
    assert.equal(yearsCopy.children[2].style.height, '1165px');
    const entriesCopy = yearsCopy.children[1].children[1];
    for (const copy of [entriesCopy, snapshot(entries, '.markdown-content')]) {
        assert.equal(copy.children.length, 5);
        assert.deepEqual(copy.children.filter(n => n.deep).map(n => n.top), [0, 101, 202]);
        assert.equal(copy.children[0].style.height, '171689.5px');
        assert.equal(copy.children[0].style.marginBottom, '9.5px');
        assert.equal(copy.children.at(-1).style.height, '130986.5px');
        assert.equal(copy.children.at(-1).style.marginTop, '4px');
    }
    assert.ok(reads < 90, '二分定位不逐条读取整个列表的矩形');
    assert.equal(rows.length, 3000);
    const list = row(entries.top, 302989.5, 'ol', rows);
    list.matches = selector => selector.split(', ').includes('ol');
    const article = row(entries.top, 302989.5, 'markdown-content', [list]);
    const visible = snapshot(article, '.markdown-content').children[0].children;
    assert.deepEqual(visible.filter(item => item.deep).map(item => item.top), [0, 101, 202]);
    assert.equal(visible.length, 5, '长编号列表只保留可见行和上下两段占位');
});

test('扉页与纸带各自保留环形印字的本地路径，清掉业务 id 且副本之间无重名', () => {
    const snapshot = (id = 'prefaceSealTextRing') => {
        const path = { id };
        const button = { id: 'editProfile', removeAttribute(name) { delete this[name]; } };
        const text = { href: '#' + id, getAttribute(name) { return this[name]; },
            setAttribute(name, value) { this[name] = value; } };
        const clone = { id: 'leftPage', removeAttribute: button.removeAttribute,
            querySelectorAll: selector => selector === '[id]' ? [path, button] : [text] };
        assert.equal(bookSnapshot.isolateTransitionIds(clone), clone);
        assert.equal(clone.id, undefined);
        assert.equal(button.id, undefined);
        assert.equal(text.href, '#' + path.id);
        assert.notEqual(path.id, id);
        return path.id;
    };
    const template = snapshot();
    assert.equal(new Set(Array.from({ length: 24 }, () => snapshot(template))).size, 24);
});

test('翻页附件网格只复制可见项，保留尺寸、位置和原始旋转', t => {
    const previous = globalThis.getComputedStyle;
    t.after(() => { globalThis.getComputedStyle = previous; });
    globalThis.getComputedStyle = () => ({ transform: 'rotate(0.9deg)' });
    const copyNode = () => ({
        style: {}, children: [],
        appendChild(child) { this.children.push(child); },
        replaceChildren() { this.children = []; },
        querySelectorAll(selector) { return selector === '.photo-sleeve' ? this.children : []; },
        cloneNode(deep) {
            const copy = copyNode();
            Object.assign(copy.style, this.style);
            if (deep) this.children.forEach(child => copy.appendChild(child.cloneNode(true)));
            return copy;
        }
    });
    let measures = 0;
    const visible = { offsetWidth: 100, offsetHeight: 80, cloneNode: copyNode,
        getBoundingClientRect() {
            measures++;
            return { left: 25, right: 125, top: 1100, bottom: 1180, width: 100, height: 80 };
        } };
    const outside = { offsetWidth: 100, offsetHeight: 80,
        cloneNode() { assert.fail('屏外附件不得复制'); },
        getBoundingClientRect: () => ({ left: 25, top: 1900, bottom: 1980, width: 100, height: 80 }) };
    const sleeve = { children: [visible, outside], clientLeft: 1, clientTop: 1, cloneNode: copyNode,
        getBoundingClientRect: () => ({ left: 10, top: 1000, width: 400, height: 5000 }) };
    const source = { childNodes: [sleeve], cloneNode: copyNode,
        querySelectorAll: selector => selector === '.photo-sleeve' ? [sleeve]
            : selector === '.photo-sleeve-button' ? [visible, outside] : [] };
    visible.parentNode = outside.parentNode = sleeve;
    sleeve.parentNode = source;
    const page = bookSnapshot.cloneTransitionContent(source, { top: 1000, bottom: 1600 }, { clips: [], left: 5 });
    const copy = page.children[0];
    assert.equal(measures, 1, '本次快照采集和排版必须复用相纸边界');
    assert.equal(copy.style.height, '5000px');
    assert.equal(copy.style.width, '400px');
    assert.equal(copy.children.length, 1);
    assert.equal(copy.children[0].style.left, '14px');
    assert.equal(copy.children[0].style.top, '99px');
    const sample = bookSnapshot.createPaperSampler(page);
    const photos = (left, width) => sample(left, width).children[0].children;
    assert.equal(photos(0, 2).length, 0);
    assert.equal(photos(0, 3).length, 1, '只接触左侧阴影仍需保留相纸');
    assert.deepEqual(photos(60, 8)[0].style, copy.children[0].style);
    assert.equal(photos(137, 8).length, 1);
    assert.equal(photos(138, 8).length, 0);
    assert.equal(copy.children.length, 1, '已显示的起始页不随采样窗口裁剪');
    assert.equal(bookSnapshot.createPaperSampler(page.cloneNode(true))(150, 20).children[0].children.length, 1,
        '二次复制没有原卡片的边界时保留图片');
    assert.equal(measures, 1, '纸带采样不重新读取真实页面');
    bookSnapshot.cloneTransitionContent(source, { top: 1000, bottom: 1600 });
    assert.equal(measures, 2, '换页或转屏后的下一次快照必须重新测量');
    assert.equal(copy.children[0].style.transform, 'rotate(0.9deg)');
});

test('活动页仅对视口余量之外的控制区保留原高度，忽略没有独立盒子的容器', () => {
    const offsets = [[10, 75], [10, 76], [224, 260], [225, 267.5], [20, 20]];
    const source = {
        cloneNode: () => ({ children: [], appendChild(child) { this.children.push(child); } }),
        querySelectorAll(selector) { return selector.includes('.entry-neighbors') ? this.childNodes : []; }
    };
    source.childNodes = offsets.map(([top, bottom]) => ({
        parentNode: source,
        getBoundingClientRect: () => ({ top, bottom, height: bottom - top }),
        cloneNode: deep => ({ deep, style: {} })
    }));
    const copy = bookSnapshot.cloneTransitionContent(source, { top: 100, bottom: 200 }, { clips: [] });
    assert.deepEqual(copy.children.map(child => child.deep), [false, true, true, false, true]);
    assert.deepEqual(copy.children[3].style, {
        height: '42.5px', minHeight: '42.5px', visibility: 'hidden', boxSizing: 'border-box'
    });
});

test('内衬跳过独立绘制的封板和扣带，保留纸页本身', () => {
    const copyNode = () => ({ children: [], appendChild(child) { this.children.push(child); } });
    const face = { cloneNode() { assert.fail('不复制外壳和皮带'); } };
    const paper = { cloneNode: deep => ({ deep }) };
    const source = { childNodes: [face, paper], cloneNode: copyNode, querySelectorAll: () => [] };
    paper.parentNode = face.parentNode = source;
    const copy = bookSnapshot.cloneTransitionContent(source, { top: 0, bottom: 900 }, null, [face]);
    assert.deepEqual(copy.children, [{ deep: true }]);
    assert.deepEqual(source.childNodes, [face, paper]);
});

test('翻页视频画面缩为静态图片，未解码和跨源失败保留占位', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    t.after(() => Object.assign(globalThis, previous));
    let fails = false;
    let canvas;
    globalThis.window = { devicePixelRatio: 3 };
    globalThis.document = { createElement: tag => {
        if (tag === 'img') return { style: {} };
        canvas = { getContext: () => ({ drawImage() { if (fails) throw new Error('跨源'); } }),
            toDataURL: type => { assert.equal(type, 'image/webp'); return 'data:image/webp;base64,snapshot'; } };
        return canvas;
    } };
    const video = { videoWidth: 3840, videoHeight: 2160,
        getBoundingClientRect: () => ({ width: 800, height: 600 }) };
    const image = bookSnapshot.createTransitionMediaImage(video);
    assert.equal(image.src, 'data:image/webp;base64,snapshot');
    assert.equal(image.style.visibility, '');
    assert.equal(canvas.width, 512);
    assert.equal(canvas.height, 384);
    fails = true;
    assert.equal(bookSnapshot.createTransitionMediaImage(video).style.visibility, 'hidden');
    assert.equal(bookSnapshot.createTransitionMediaImage({ ...video, videoWidth: 0 }).src, undefined);
});

test('翻页相册快照按实际显示大小同步读回，沿用 JPEG 且最长边不超过 512', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    t.after(() => Object.assign(globalThis, previous));
    const calls = [];
    globalThis.window = { devicePixelRatio: 3 };
    globalThis.document = { createElement: tag => tag === 'img' ? { style: {} } : {
        getContext(type, options) {
            calls.push([type, options.willReadFrequently, this.width, this.height]);
            return { drawImage() {} };
        },
        toDataURL(type) { return 'data:' + type; }
    } };
    const image = { naturalWidth: 640, naturalHeight: 480,
        matches: selector => selector === '.photo-sleeve-button img',
        getBoundingClientRect: () => ({ width: 400, height: 300 }) };
    const frame = bookSnapshot.createTransitionMediaImage(image);
    assert.equal(frame.src, 'data:image/jpeg');
    assert.equal(frame.decoding, 'sync');
    assert.deepEqual(calls, [['2d', true, 512, 384]]);
});

test('翻页头像共用静态快照，不复制已释放的 Blob 地址，保留缺省头像隐藏状态', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    t.after(() => Object.assign(globalThis, previous));
    globalThis.window = { devicePixelRatio: 1 };
    globalThis.document = { createElement: tag => tag === 'img' ? { style: {} } : {
        getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/webp;base64,avatar'
    } };
    const copyNode = () => ({ children: [], appendChild(child) { this.children.push(child); } });
    const avatar = { src: 'blob:already-released', hidden: false, naturalWidth: 640, naturalHeight: 640,
        getBoundingClientRect: () => ({ width: 100, height: 100 }), closest: () => null };
    const source = { childNodes: [avatar], cloneNode: copyNode,
        querySelectorAll: selector => selector.includes('[data-profile-picture-image]') ? [avatar] : [] };
    avatar.parentNode = source;
    const copy = bookSnapshot.cloneTransitionContent(source, { top: 0, bottom: 800 });
    assert.equal(copy.children[0].src, 'data:image/webp;base64,avatar');
    assert.equal(copy.children[0].hidden, false);
    assert.equal(avatar.src, 'blob:already-released', '真实头像不受副本处理影响');
    avatar.hidden = true;
    avatar.getBoundingClientRect = () => ({ width: 0, height: 0 });
    const placeholder = bookSnapshot.cloneTransitionContent(source, { top: 0, bottom: 800 }).children[0];
    assert.equal(placeholder.hidden, true);
    assert.equal(placeholder.src, undefined);
});

test('图片与视频封面只在进入视口后读取预览缓存，换页解除旧观察', async t => {
    const previous = { document: globalThis.document, window: globalThis.window,
        IntersectionObserver: globalThis.IntersectionObserver, fetch: globalThis.fetch, getComputedStyle: globalThis.getComputedStyle };
    t.after(() => Object.assign(globalThis, previous));
    const observers = [];
    globalThis.window = { innerWidth: 1200, innerHeight: 800 };
    globalThis.getComputedStyle = () => ({ overflowY: 'visible', overflowX: 'visible' });
    globalThis.IntersectionObserver = class {
        constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this); }
        observe(target) { this.targets.add(target); }
        unobserve(target) { this.targets.delete(target); }
        disconnect() { this.targets.clear(); }
    };
    const requests = [];
    globalThis.fetch = async url => {
        requests.push(url);
        return url === 'index.html'
            ? { headers: new Headers({ 'X-Travel-Media-Cache': 'disk-v1' }) }
            : new Response(new Blob(['cached-preview'], { type: 'image/jpeg' }));
    };
    const video = { dataset: { src: '.cache/media-previews/videos/trip/movie.mp4.jpg' },
        isConnected: true, addEventListener() {},
        getBoundingClientRect: () => ({ width: 100, height: 100, top: 20, bottom: 120, left: 0, right: 100 }),
        closest: selector => selector === '[hidden]' ? null : ({ dataset: { mediaSrc: 'data/videos/trip/movie.mp4', mediaKind: 'video' } }) };
    t.after(() => app.stopTestPageMedia(video));
    globalThis.document = { querySelectorAll: () => [video] };
    app.observePhotoSleeveMedia();
    const first = observers[0];
    first.callback([{ target: video, isIntersecting: false }]);
    assert.equal(video.src, undefined);
    assert.equal(requests.length, 0);
    first.callback([{ target: video, isIntersecting: true }]);
    await app.getTestPageMediaLoad(video);
    assert.match(video.src, /^blob:/);
    URL.revokeObjectURL(video.src);
    assert.ok(requests.includes('.cache/media-previews/videos/trip/movie.mp4.jpg?cached=1'));
    assert.equal(requests.some(url => url.startsWith('data/')), false);
    assert.equal(video.preload, undefined);
    assert.equal(first.targets.size, 0);
    assert.ok(video.dataset.src, '保留预览来源，取消队列读取后仍可重新观察');
    app.observePhotoSleeveMedia();
    const second = observers.at(-1);
    second.callback([{ target: video, isIntersecting: true }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(second.targets.size, 0);
    delete globalThis.IntersectionObserver;
    const fallback = { ...video, dataset: { src: 'fallback.mp4.jpg' }, closest: selector => selector === '[hidden]' ? null : video.closest() };
    globalThis.document.querySelectorAll = () => [fallback];
    app.observePhotoSleeveMedia();
    await new Promise(resolve => setTimeout(resolve, 0));
    await app.getTestPageMediaLoad(fallback);
    assert.match(fallback.src, /^blob:/);
    URL.revokeObjectURL(fallback.src);
});

test('翻页方向与书签顺序及返回按钮一致', () => {
    for (const [from, to, direction] of [
        ['cover', 'ledger', 'forward'], ['ledger', 'archive', 'forward'],
        ['archive', 'ledger', 'back'], ['ledger', 'cover', 'back'],
        ['archive', 'place', 'forward'], ['place', 'archive', 'back'],
        ['archive', 'entry', 'back'], ['entry', 'archive', 'forward'],
        ['ledger', 'trip', 'forward'], ['trip', 'ledger', 'back'],
        ['entry', 'trip', 'back'], ['trip', 'entry', 'forward'],
        ['entry', 'photos', 'forward'], ['photos', 'entry', 'back']
    ]) assert.equal(app.getTurnDirection({ name: from }, { name: to }), direction);
});

test('档案按独立跨页装订，旧链接、同日记录、筛选和共享相册不重算纸量', () => {
    const empty = app.deriveTravelModel([]).book;
    assert.equal(empty.material.sheets, 5);
    assert.equal(empty.pages, 8);
    assert.deepEqual(empty.material.chapters, { cover: 0, preface: 1, ledger: 2, archive: 3 });
    assert.equal(empty.position({ name: 'photos', params: { all: true } }), 4);
    const records = Array.from({ length: 200 }, (_, i) => normalizeTravelLocation({
        date: '2026-02-03', trip_id: 'lake', country_code: 'CN', admin_area: '浙江省', locality: '杭州',
        record_id: 'note-' + i, desc_md: 'data/old-' + i + '.md',
        photos: i === 0 ? ['one.jpg', 'two.jpg'] : [], videos: i === 1 ? ['film.mp4'] : []
    }));
    const { book, records: [first] } = app.deriveTravelModel(records);
    const at = (name, params) => book.position({ name, params });
    const place = { country: first.countryKey, area: first.adminAreaKey, locality: first.locationKey };
    assert.deepEqual(['cover', 'preface', 'ledger', 'archive'].map(name => at(name)), [0, 1, 2, 205]);
    assert.equal(at('ledger', { view: 'trips', q: '湖', sort: 'desc' }), 2);
    assert.equal(at('archive', { q: '不存在' }), 205);
    assert.equal(at('preface', { panel: 'delete' }), 1);
    assert.equal(at('place', { country: place.country }), 206);
    assert.equal(at('place', { area: place.area }), 207);
    assert.equal(at('place', place), 208);
    assert.equal(at('trip', { id: first.visitKey }), 3);
    for (let i = 0; i < records.length; i++) {
        assert.equal(at('entry', { id: 'note-' + i }), 4 + i);
        assert.equal(at('entry', { id: 'old-' + i }), 4 + i);
    }
    const albums = [{ country: place.country }, { area: place.area }, place, { trip: first.visitKey },
        { id: 'old-0' }, { id: 'note-1' }, { all: '1' }];
    assert.deepEqual(albums.map(params => at('photos', params)), [206, 207, 208, 204, 4, 5, 209]);
    assert.equal(book.material.sheets, 210);
    assert.equal(book.pages, 418);
    assert.equal(book.fitted.sheets, book.material.sheets);
    assert.equal(app.deriveTravelModel(records.slice(1)).book.material.sheets, 209);
    assert.equal(app.deriveTravelModel(records.slice(2)).book.material.sheets, 207);
    assert.equal(app.testReadingDirection(records, null, '#cover'), 'forward');
    assert.equal(app.testReadingDirection(records, '#photos?id=old-1', '#photos?country=CN&area=浙江省'), 'forward');
});

test('出发日期相同和相互交错的行程连续装订，空相册不占页，翻页方向与筛选及阅读次序无关', t => {
    const records = [
        ['a', '04', '北京', '尾声'], ['z', '02', '上海', '出发'], ['a', '02', '南京', '乙'],
        ['a', '02', '杭州', '甲'], ['b', '03', '西安', '中途'], ['', '05', '苏州', '散记']
    ].map(([trip_id, day, locality, descTitle], i) => normalizeTravelLocation({
        trip_id, country_code: 'CN', locality, descTitle, date: '2026-01-' + day, desc_md: 'data/' + i + '.md',
        searchText: descTitle, photos: i === 1 ? ['lake.jpg'] : [], videos: i === 0 ? ['walk.mp4'] : []
    }));
    const { book } = app.deriveTravelModel(records);
    const routes = [
        '#trip?id=trip:z', '#entry?id=1', '#photos?trip=trip:z',
        '#trip?id=trip:a', '#entry?id=2', '#entry?id=3', '#entry?id=0', '#photos?trip=trip:a',
        '#trip?id=trip:b', '#entry?id=4', '#trip?id=record:5', '#entry?id=5', '#archive'
    ];
    assert.deepEqual(routes.map(hash => book.position(app.parseRoute(hash))), routes.map((_, i) => 3 + i));
    assert.equal(book.position(app.parseRoute('#photos?trip=trip:b')), 11);
    assert.equal(book.position(app.parseRoute('#entry?id=0&from=recycle')), 9);
    assert.equal(book.position(app.parseRoute('#photos?id=0')), 9);
    const reading = app.stubReadingOrder(records, {});
    t.after(() => reading.restore());
    assert.equal(reading.read(reading.records[4], '#ledger').next.id, '0', '下一篇仍是日期更晚的日记');
    assert.equal(reading.read(reading.records[3], '#trip?id=trip:a').next.id, '0');
    for (const context of ['#ledger', '#ledger?sort=title', '#ledger?view=trips&q=中途', '#trip?id=trip:a']) {
        for (const [from, to] of [['#entry?id=0', '#entry?id=4'], ['#entry?id=2', '#entry?id=3'],
            ['#entry?id=0', '#photos?id=0'], ['#photos?trip=trip:a', '#trip?id=trip:b'],
            ['#entry?id=5', '#archive?q=苏州']]) {
            assert.equal(app.testReadingDirection(records, from, to, context), 'forward');
            assert.equal(app.testReadingDirection(records, to, from, context), 'back');
        }
    }
});

test('归档逐国逐区收纳地点，无行政区、跨层同名及旧相册链接都能回到所属纸页', () => {
    const records = [
        ['CN', '中国', '江苏省', '苏州'], ['SG', '新加坡', '', '滨海湾'], ['CN', '中国', '浙江省', '杭州'],
        ['CN', '中国', '江苏省', '南京'], ['CN', '中国', '', '浙江省'], ['CN', '中国', '江苏省', '南京']
    ].map(([country_code, country, admin_area, locality], i) => normalizeTravelLocation({
        country_code, country, admin_area, locality, date: '2026-01-0' + (i + 1), desc_md: 'data/' + i + '.md'
    }));
    const { book } = app.deriveTravelModel(records);
    const params = [
        { country: 'CN' }, { area: 'CN|江苏省' }, { locality: 'CN|江苏省|南京' }, { locality: 'CN|江苏省|苏州' },
        { area: 'CN|浙江省' }, { locality: 'CN|浙江省|杭州' }, { locality: 'CN|浙江省' },
        { country: 'SG' }, { locality: 'SG|滨海湾' }
    ];
    for (const name of ['place', 'photos']) {
        assert.deepEqual(params.map(item => book.logicalPosition({ name, params: item })),
            [16, 17, 18, 19, 20, 21, 22, 23, 24]);
    }
    assert.equal(book.position(app.parseRoute('#photos?all=1')), 25);
    for (const [from, to] of [
        ['#place?country=CN&province=江苏省&city=苏州', '#place?country=CN&area=浙江省'],
        ['#place?country=CN&area=浙江省', '#place?country=SG'],
        ['#place?country=CN&area=江苏省&locality=南京', '#photos?country=CN&province=江苏省&city=南京']
    ]) {
        assert.equal(app.testReadingDirection(records, from, to), 'forward');
        assert.equal(app.testReadingDirection(records, to, from), 'back');
    }
});

test('666 页封顶后保留逻辑页和三枚布签，均分纸折且共享页位仍能正反翻', () => {
    const records = Array.from({ length: 1600 }, (_, i) => normalizeTravelLocation({
        date: '2026-02-03', trip_id: 'lake', country_code: 'CN', admin_area: '浙江省', locality: '杭州',
        record_id: 'note-' + i, desc_md: 'data/old-' + i + '.md', photos: i ? [] : ['one.jpg'], videos: []
    }));
    let limit;
    for (const count of [319, 320, 321, 323, 324, 325, 1600]) {
        const { book, records: [first] } = app.deriveTravelModel(records.slice(0, count));
        const routes = [
            ...['cover', 'preface', 'ledger'].map(name => ({ name })),
            { name: 'trip', params: { id: first.visitKey } },
            ...Array.from({ length: count }, (_, i) => ({ name: 'entry', params: { id: 'old-' + i } })),
            { name: 'photos', params: { trip: first.visitKey } },
            { name: 'archive' },
            ...[{ country: first.countryKey }, { area: first.adminAreaKey }, { locality: first.locationKey }]
                .map(params => ({ name: 'place', params })),
            { name: 'photos', params: { all: '1' } }
        ];
        assert.equal(book.pages, (count + 9) * 2);
        assert.equal(book.material.sheets, Math.min(334, count + 10));
        const positions = routes.map(book.position);
        assert.deepEqual(routes.map(book.logicalPosition), routes.map((_, i) => i));
        assert.deepEqual(positions.slice(0, 5), [0, 1, 2, 3, count === 1600 ? 3 : 4]);
        assert.equal(positions.at(-1), book.material.sheets - 1);
        const archive = positions.at(-5);
        assert.deepEqual(book.material.chapters, { cover: 0, preface: 1, ledger: 2, archive });
        assert.deepEqual(book.fitted.chapters, book.material.chapters);
        assert.ok(positions.at(-6) < archive && archive < positions.at(-4));
        assert.ok(Math.abs((archive - 3) - (count + 2) * (book.material.sheets - 4) / (count + 6)) <= .5);
        assert.equal(book.position({ name: 'photos', params: { id: 'note-0' } }), positions[4]);
        assert.equal(book.position({ name: 'photos', params: { locality: first.locationKey } }), positions.at(-2));
        const sizes = Array(book.material.sheets).fill(0);
        positions.forEach((position, i) => {
            if (book.pages <= 666) assert.equal(position, i);
            if (i) assert.ok(position >= positions[i - 1]);
            sizes[position]++;
        });
        assert.ok(sizes.every(n => n > 0));
        assert.equal(sizes[archive], 1);
        for (const group of [sizes.slice(3, archive), sizes.slice(archive + 1)]) {
            assert.ok(Math.max(...group) - Math.min(...group) <= 1);
        }
        const closed = bookSection(0, 0, 0, book.material).closed;
        if (count === 323) assert.equal((closed * 1000).toFixed(2), '40.35');
        if (count === 324) limit = book;
        if (count >= 324) {
            assert.equal((closed * 1000).toFixed(2), '40.45');
            assert.deepEqual(book.fitted, { ...limit.fitted, chapters: book.material.chapters });
        }
    }
    const shared = records.slice(0, 325);
    const { book } = app.deriveTravelModel(shared);
    const last = '#entry?id=old-324', album = '#photos?trip=trip%3Alake';
    assert.equal(book.position(app.parseRoute(last)), book.position(app.parseRoute(album)));
    assert.equal(app.testReadingDirection(shared, last, album), 'forward');
    assert.equal(app.testReadingDirection(shared, album, last), 'back');
    assert.equal(app.testReadingDirection(shared, '#photos?all=1', '#photos?id=old-0'), 'back');
    assert.equal(app.testReadingDirection(shared, '#photos?id=old-0', '#photos?all=1'), 'forward');
});

test('同名路由按行程顺序、日记时间和地点层级翻动，历史回退与普通链接同向', () => {
    const records = ['z', 'z', 'a'].map((trip_id, index) => normalizeTravelLocation({
        country_code: 'CN', admin_area: '浙江省', locality: ['杭州', '绍兴', '湖州'][index],
        record_id: 'note-' + index, date: index === 2 ? '2026-02-07' : '2026-01-20',
        desc_md: 'data/' + index + '.md', trip_id, searchText: ''
    }));
    const context = '#trip?id=trip%3Az';
    for (const [earlier, later] of [
        [context, '#trip?id=trip%3Aa'],
        ['#entry?id=note-0', '#entry?id=note-2'],
        ['#entry?id=note-0', '#entry?id=note-1'],
        ['#place?country=CN', '#place?country=CN&area=浙江省'],
        ['#place?country=CN&area=浙江省&locality=杭州', '#place?country=CN&area=浙江省&locality=绍兴']
    ]) {
        assert.equal(app.testReadingDirection(records, later, earlier, context), 'back', earlier);
        assert.equal(app.testReadingDirection(records, earlier, later, context), 'forward', later);
    }
});

test('相邻篇目复用阅读顺序，同日跟随目录排序，筛选变更和正文重试会更新索引', async t => {
    const saved = { fetch: globalThis.fetch, document: globalThis.document, window: globalThis.window };
    t.after(() => Object.assign(globalThis, saved));
    globalThis.window = { location: { href: 'https://example.test/' } };
    globalThis.document = {};
    globalThis.fetch = async () => new Response('# A\n\n湖边');
    const node = {
        isConnected: true, dataset: {}, setAttribute() {}, removeAttribute() {}, remove() {},
        querySelector() { return this; }, closest() { return this; }
    };
    const records = ['Z', 'B', 'C'].map((descTitle, index) => normalizeTravelLocation({
        country_code: 'CN', admin_area: '江苏省', locality: '苏州',
        record_id: 'note-' + index, date: index === 2 ? '2026-03-01' : '2026-02-01',
        desc_md: 'data/travel-diary/2026/test-' + index + '.md', descTitle, descLoadFailed: !index,
        searchText: index ? '湖边' : ''
    }));
    const status = {};
    const reading = app.stubReadingOrder(records, { leftPage: node, rightPage: node, status });
    t.after(reading.restore);
    const [a, b, c] = reading.records;
    const hash = '#ledger?sort=title', filtered = hash + '&q=湖边';
    const full = reading.ledger({ sort: 'title' });
    assert.deepEqual(full, [b, c, a]);
    assert.deepEqual(reading.ledger({ sort: 'title', month: '02' }), [b, a]);
    assert.equal(reading.ledger({ sort: 'title' }), full);
    const first = reading.read(a, hash);
    assert.deepEqual(first, { index: 2, total: 3, previous: b, next: c });
    assert.equal(reading.read(b, hash).next, a);
    assert.equal(reading.read(a, hash), first);
    assert.deepEqual(reading.read(a, filtered), { index: -1, total: 2, previous: null, next: null });
    assert.doesNotMatch(reading.areas[0].searchText, /a 湖边/);
    await reading.retry(node);
    assert.match(reading.areas[0].searchText, /a 湖边 湖边 湖边/, '重试成功后归档检索可命中新正文和同组其他记录');
    assert.equal(status.textContent, '正文已重新加载。');
    assert.deepEqual(reading.read(a, filtered), { index: 0, total: 3, previous: null, next: b });
    assert.deepEqual(reading.ledger({ sort: 'title' }), [a, b, c]);
});

test('不同宽高比的封板和纸芯共用转轴，正面保持山景比例，落稳抵消板厚', () => {
    for (const [mobile, width, height, targetWidth, targetHeight] of [
        [false, 568, 800, 291.5, 800], [false, 338.15, 476.27, 423, 476.27],
        [true, 342, 342 / .71, 390, 732], [true, 220.81, 311, 667, 263]
    ]) {
        const cover = { width, height, top: 32, left: 25, transform: 'none' };
        const target = { width: targetWidth, height: targetHeight, left: mobile ? 0 : 501.5, top: 112 };
        const { frames, track, body, thickness, fold, joint, scale } = app.createCoverMotion(cover, target, { mobile, position: 128 });
        const { scene: movement, leaf: board, cast: shadow } = frames;
        const close = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) < epsilon, `${a} 与 ${b} 不一致`);
        close(thickness, (BOOK.core + BOOK.leather + BOOK.lining) * width / BOOK.width);
        const coordinates = frame => frame.transform.match(/translate3d\(([^)]+)\)/)[1].split(',').map(parseFloat);
        for (const part of Object.values(frames)) assert.deepEqual(part.map(k => k.offset), movement.map(k => k.offset));
        movement.forEach((frame, index) => {
            const { angle } = sampleCover(track, frame.offset * track.duration);
            const { zoom, x, y, pitch, yaw } = coverCamera(cover, target, angle, undefined, mobile);
            const [sx, sy, sz] = frame.transform.match(/scale3d\(([^)]+)\)/)[1].split(',').map(Number);
            assert.ok(sx > 0 && sy > 0 && sz > 0);
            close(sx, zoom);
            close(sx, sy);
            close(sy, sz);
            const [tx, ty] = coordinates(frame);
            close(tx + cover.left, x, 1e-6);
            close(ty + cover.top + height / 2, y, 1e-6);
            const [ax, ay, az] = coordinates(board[index]);
            const hinge = coverHinge(body, angle);
            const { left, right, board: depth } = body.section;
            const reference = coverPlane(body, angle);
            const [rearX, rearY, rearZ] = coordinates(frames.rear[index]);
            const projectedDepth = body.section.closed * (.5 + .5 * Math.cos(angle)) * width / BOOK.width;
            close(rearX, BOOK.edgeX * projectedDepth, 1e-6);
            close(rearX, 0);
            close(rearY, BOOK.edgeY * projectedDepth, 1e-6);
            close(rearZ, 0);
            assert.match(frames.fore[index].transform, /^rotateY\(90deg\) scaleX\([^)]+\)$/);
            const aperture = frames.aperture[index].transform;
            if (mobile) assert.equal(aperture, `scale(${width / targetWidth}, ${height / targetHeight})`);
            else {
                close(fold, (left - right) * targetHeight / (2 * BOOK.height));
                close(joint, targetWidth * BOOK.joint / (2 * BOOK.width + BOOK.joint));
                const [seam, top, rise] = coordinates(frames.aperture[index]);
                const [rx, ry] = aperture.match(/scale\(([^)]+)\)/)[1].split(',').map(Number);
                const tilt = parseFloat(aperture.split('rotateY(')[1]);
                close(top, 0);
                close(ry * targetHeight, height);
                close(seam + rx * (targetWidth - fold) * Math.cos(tilt), width, 1e-6);
                close(rise - rx * (targetWidth - fold) * Math.sin(tilt), 0, 1e-6);
                if (angle <= Math.PI / 2) close(seam, 0, 1e-6);
                if (angle === Math.PI) close(seam, (fold - joint) * width / (targetWidth - joint), 1e-6);
                close(az - (depth / 2 + left) * scale * Math.cos(angle),
                    BOOK.clearance * scale * (1 - spineOpening(angle) / BOOK.joint), 1e-6);
            }
            close(ax, hinge.x * width / BOOK.width, 1e-6);
            close(ay, 0);
            close(az, (hinge.z - reference) * width / BOOK.width, 1e-6);
            close(parseFloat(board[index].transform.split('rotateY(')[1]), -angle);
            assert.doesNotMatch(board[index].transform, /scale/);
            if (!index || frame.offset === 1) {
                const bounds = index ? target : cover;
                const lip = index && !mobile ? bounds.width * BOOK.joint / (2 * BOOK.width + BOOK.joint) : 0;
                close(x, bounds.left + lip);
                close(y, bounds.top + bounds.height / 2);
                close(zoom * Math.cos(yaw) * width, bounds.width - lip);
                close(zoom * Math.cos(pitch) * height, bounds.height);
                const camera = coverCamera(cover, target, angle, undefined, mobile);
                const edge = projectBookPoint({ x: BOOK.width, y: 0, z: 0 }, camera, width / BOOK.width);
                close(edge.x, bounds.left + bounds.width, .001);
                if (index && !mobile) {
                    const project = x => projectBookPoint({ x, y: 0, z: 0 }, camera, width / BOOK.width).x;
                    close(project(-BOOK.joint / 2), bounds.left, .001);
                    close(project(-BOOK.joint), bounds.left - lip, .001);
                    close(project(-BOOK.joint - BOOK.width), bounds.left - bounds.width, .001);
                }
                if (index) close(az + (depth / 2 + left) * width / BOOK.width, 0, 1e-6);
            }
        });
        close(shadow[0].opacity, 0);
        close(shadow.at(-1).opacity, 0);
        assert.ok(Math.max(...shadow.map(k => k.opacity)) > .5);
    }
});

test('日记和附件标题按照汉字与拉丁文本的字宽选档', () => {
    assert.equal(app.getEntryTitleSize('西湖畔，等一场桂花雨'), 'regular');
    assert.equal(app.getEntryTitleSize('湖'.repeat(20)), 'medium');
    assert.equal(app.getEntryTitleSize('A'.repeat(24)), 'regular');
    assert.equal(app.getEntryTitleSize('潮汐留下的画'.repeat(11)), 'compact');
    assert.equal(app.getEntryTitleSize('1234567890'.repeat(9)), 'compact');
});

function mockHardwareConcurrency(t, hardwareConcurrency) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const device = { hardwareConcurrency };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: device });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'navigator', previous);
        else delete globalThis.navigator;
    });
    return device;
}

test('书芯丝带只在桌面落页后短暂回摆，新扰动替换上一次，减少动态效果时静止', t => {
    const device = mockHardwareConcurrency(t, 8);
    let mobile = false;
    let reduced = false;
    const played = [];
    const createNode = () => ({
        style: { setProperty() {} },
        append(...nodes) { nodes.forEach(node => { node.parentElement = this; }); },
        animate(frames, options) {
            const animation = { part: this, frames, options, currentTime: 0, cancel() { this.cancelled = true; } };
            played.push(animation);
            return animation;
        }
    });
    const saved = globalThis.document;
    globalThis.document = { createElement: createNode };
    t.after(() => { globalThis.document = saved; });
    const ribbon = createNode(), depth = createNode(), mount = createNode();
    const nodes = { '.book-ribbon': ribbon, '.closed-book-depth': depth, '.book-open-fastener .book-transition-mount': mount };
    const binding = bindRibbon({ querySelector: name => nodes[name] }, {
        mobile: () => mobile, reduced: () => reduced, compact: () => device.hardwareConcurrency <= 4
    });
    assert.equal(ribbon.parentElement, depth);
    binding.show(2, true);
    assert.equal(ribbon.parentElement, mount);

    function turn(from, to, landed = true) {
        const launch = [];
        binding.begin();
        binding.show(to, true);
        const paper = createPaper({ from, to });
        binding.join({ from, to, backwards: from > to, track: solvePaper(paper) }, { duration: 920 }, launch);
        const start = played.length;
        binding.end(landed);
        return { launch, release: played.slice(start) };
    }

    const first = turn(2, 10);
    assert.ok(first.release.length > 0);
    for (const a of first.release) {
        const moving = first.launch.find(b => b.part === a.part);
        assert.equal(moving.frames.at(-1).transform, a.frames[0].transform, '从落页的真实状态续算');
        assert.equal(a.frames.at(-1).transform, a.part.style.transform, '回到静止姿态');
        assert.ok(a.frames.some(k => k.offset > 0 && k.transform !== a.frames[0].transform));
        assert.ok(a.options.duration > 0 && a.options.duration < 500 && (a.options.iterations ?? 1) === 1);
        assert.notEqual(a.part.className, 'ribbon-fold', '自由端受力不会拖走夹持点');
        a.currentTime = a.frames[1].offset * a.options.duration;
    }
    const second = turn(10, 24);
    assert.ok(first.release.every(a => a.cancelled));
    const previous = first.release.at(-1);
    assert.equal(second.launch.find(a => a.part === previous.part).frames[0].transform,
        previous.frames[1].transform, '再次扰动继承当前姿态');
    assert.ok(second.release.length > 0);
    binding.stop();
    assert.ok(second.release.every(a => a.cancelled));
    mobile = true;
    assert.equal(turn(24, 10).release.length, 0);
    mobile = false;
    reduced = true;
    assert.equal(turn(10, 24).release.length, 0);
    reduced = false;
    device.hardwareConcurrency = 4;
    assert.equal(turn(24, 10).release.length, 0);
    device.hardwareConcurrency = 8;
    assert.equal(turn(10, 2, false).release.length, 0, '取消后不补播');
});

test('封面沿书脊翻转，合书落稳后提交且中断不重复渲染', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { window: globalThis.window, document: globalThis.document,
        getComputedStyle: globalThis.getComputedStyle, requestAnimationFrame: globalThis.requestAnimationFrame,
        cancelAnimationFrame: globalThis.cancelAnimationFrame };
    t.after(() => { app.clearPageTurn(); Object.assign(globalThis, previous); });
    const nodes = new Set();
    const animations = [];
    const frames = [];
    const swaps = [];
    const createNode = () => ({
        inert: false, scrollTop: 80, style: { setProperty() {} }, attributes: new Map(),
        classList: { values: new Set(), add(...names) { names.forEach(name => this.values.add(name)); },
            remove(...names) { names.forEach(name => this.values.delete(name)); } },
        cloneNode: createNode, querySelectorAll: () => [],
        querySelector: selector => Object.assign(createNode(), { className: selector.slice(1) }),
        replaceWith(next) { swaps.push([this, next]); },
        getBoundingClientRect: () => ({ top: 0, left: 0, width: 560, height: 800, bottom: 800 }),
        setAttribute(name, value) { this.attributes.set(name, value); },
        removeAttribute(name) { this.attributes.delete(name); },
        append(...children) { children.forEach(child => nodes.add(child)); },
        remove() { nodes.delete(this); }, focus() { this.focused = true; },
        animate(keyframes, timing) { const animation = { target: this, timing, keyframes, state: 'running',
            pause() { this.state = 'paused'; }, play() { this.state = 'running'; }, cancel() { this.cancelled = true; } };
            animations.push(animation); return animation; }
    });
    const shell = createNode();
    const leftPage = createNode();
    const rightPage = createNode();
    const closedBookCover = createNode();
    const spread = createNode();
    spread.parentElement = createNode();
    spread.closest = () => shell;
    let reduced = false;
    let mobile = false;
    globalThis.window = { matchMedia: query => ({ matches: query.includes('reduced-motion') ? reduced : mobile }) };
    globalThis.document = { createElement: createNode, body: createNode() };
    globalThis.document.activeElement = closedBookCover;
    shell.contains = node => node === closedBookCover;
    closedBookCover.blur = () => { globalThis.document.activeElement = null; };
    const setCoverAttribute = closedBookCover.setAttribute;
    closedBookCover.setAttribute = function (name, value) {
        if (name === 'aria-hidden') assert.notEqual(globalThis.document.activeElement, this, '隐藏封面前必须释放焦点');
        setCoverAttribute.call(this, name, value);
    };
    globalThis.getComputedStyle = () => ({ background: '#eee' });
    globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
    globalThis.cancelAnimationFrame = () => {};
    const ribbonScenes = [];
    const ribbonBinding = { begin(scene) { ribbonScenes.push(scene); }, join() {}, end() {} };
    app.setTestState({ shell, spread, leftPage, rightPage, closedBookCover, ribbonBinding });
    t.after(() => app.setTestState({ ribbonBinding: undefined }));
    let renders = 0;
    app.renderWithBookCover(() => { renders += 1; }, 'closing');
    assert.equal(renders, 0, '合书开始时不能清空当前正文');
    assert.equal([...nodes].some(node => node.className === 'book-transition-overlay'), true);
    assert.equal(animations.length, 0, '书页仍可见时尚未开始合书');
    assert.equal(shell.classList.values.has('book-under-cover'), false, '等待资源时仍保留阅读画面');
    assert.equal(ribbonScenes.length, 0, '合书准备期间不能把红织带移入隐藏的动画层');
    assert.equal([...nodes].findLast(node => node.className === 'book-transition-backdrop').style.background,
        undefined, '桌面端共用 body 的桌面，不再拷贝整屏背景');
    frames.shift()();
    const moving = name => animations.findLast(a => a.target.className === 'book-transition-' + name);
    assert.ok(shell.classList.values.has('book-under-cover'), '内衬准备好才交接');
    assert.equal(ribbonScenes.length, 1);
    assert.equal(ribbonScenes[0], moving('scene').target, '红织带随阅读画面一起交给合书首帧');
    const desktop = ['book-transition-back', 'book-page-stack-left', 'book-ribbon'];
    const parts = animations.length - desktop.length;
    const present = () => {
        const current = animations.slice(-parts - (mobile ? 0 : desktop.length));
        for (const name of desktop) {
            const matched = current.filter(a => a.target.className === name);
            assert.equal(matched.length, mobile ? 0 : 1, name);
            if (!mobile) assert.deepEqual(matched[0].keyframes.map(k => k.offset), moving('scene').keyframes.map(k => k.offset));
        }
        assert.ok(current.every(a => a.state === 'paused' && a.currentTime === 0));
        const start = performance.now();
        for (const step of mobile ? [0, 6] : [0, 6, 12, 18, 24]) {
            frames.shift()(start + step);
            assert.ok(current.every(a => a.state === 'paused'), '等待完整书壳的首帧');
        }
        frames.shift()(start + (mobile ? 12 : 30));
        assert.ok(current.every(a => a.state === 'running'));
    };
    present();
    const rear = animations.filter(a => a.target.className === 'book-backboard');
    const joints = ['stem-shadow', 'clasp-shadow', 'crease', 'window'];
    for (const name of joints) assert.equal(animations.filter(a => a.target.className === 'book-transition-' + name).length, 1);
    assert.equal(parts - rear.length - joints.length, 15);
    assert.equal(rear.length, 1);
    assert.deepEqual(rear[0].keyframes.map(k => k.offset), moving('scene').keyframes.map(k => k.offset));
    assert.ok(rear[0].keyframes.every(k => /^translate3d\([^)]+\)$/.test(k.transform)), '后板只平移投影');
    assert.deepEqual(rear[0].keyframes[0].transform.slice(12, -1).split(',').map(parseFloat), [0, 0, 0]);
    assert.equal(animations.filter(a => a.target.className === 'book-transition-spine').length, 6);
    assert.equal([...nodes].filter(node => node.className === 'book-transition-inner').length, 1);
    assert.equal([...nodes].filter(node => node.className === 'book-transition-block').length, 1);
    assert.equal([...nodes].filter(node => node.className === 'book-transition-corner').length, 2);
    assert.equal(animations.every(a => a.timing.duration === 1180 && a.timing.direction !== 'reverse'), true);
    assert.equal(swaps.length, 4);
    assert.equal(swaps[2][1], swaps[0][0], '内衬接收原有的左页副本');
    assert.equal(swaps[3][1], swaps[1][0], '纸芯保留原有的右页副本');
    const angles = () => moving('leaf').keyframes.map(frame => -parseFloat(frame.transform.split('rotateY(')[1]));
    const closed = angles();
    assert.equal(closed[0], Math.PI);
    assert.ok(closed.at(-1) === 0);
    assert.ok(closed.some(a => Math.abs(a - Math.PI / 2) < .04), '侧立时能看到板芯厚度');
    assert.ok(closed.every((a, i) => !i || a <= closed[i - 1]));
    assert.ok(closed.indexOf(0) < closed.length - 2, '落稳后才扣合');
    assert.ok(!moving('volume'), '后板不得通过改变自身宽高交接');
    assert.match(moving('fore').keyframes[0].transform, /scaleX\(0\)/, '展开后书口转入纸叠截面');
    assert.match(moving('foot').keyframes[0].transform, /scaleY\(0\)/);
    assert.match(moving('fore').keyframes.at(-1).transform, /scaleX\(1\)/, '合起时露出完整截面');
    assert.match(moving('foot').keyframes.at(-1).transform, /scaleY\(1\)/);
    for (const item of ['leaf', 'cast-shadow', 'fore', 'foot', 'stem', 'spine', ...joints]) {
        assert.deepEqual(moving(item).keyframes.map(k => k.offset), moving('scene').keyframes.map(k => k.offset));
    }
    t.mock.timers.tick(1179);
    assert.equal(renders, 0);
    t.mock.timers.tick(1);
    assert.equal(renders, 1);
    assert.equal(closedBookCover.focused, true);
    assert.equal(closedBookCover.attributes.has('aria-hidden'), false);
    assert.equal(shell.classList.values.has('book-under-cover'), false, '交还真实封面');
    assert.equal([...nodes].some(node => node.className === 'book-transition-overlay'), false);

    app.renderWithBookCover(() => { renders += 1; }, 'closing');
    app.clearPageTurn();
    frames.shift()();
    t.mock.timers.tick(1200);
    assert.equal(renders, 2, '取消首帧或调整视口不得重复提交目标画面');
    assert.equal(ribbonScenes.length, 1, '取消合书准备不移动织带');
    assert.equal(shell.classList.values.has('book-under-cover'), false, '取消首帧仍能看到正文');
    assert.equal(animations.every(animation => animation.cancelled), true);

    reduced = true;
    app.renderWithBookCover(() => { renders += 1; }, 'opening');
    assert.equal(renders, 3);
    assert.equal(shell.focused, true, '无动画开书也聚焦阅读区');
    shell.focused = false;
    closedBookCover.focused = false;
    app.renderWithBookCover(() => {}, 'closing');
    assert.equal(closedBookCover.focused, true, '无动画合书后键盘可以直接再打开');
    reduced = false;
    mobile = true;
    globalThis.window.innerWidth = 390;
    globalThis.window.innerHeight = 844;
    closedBookCover.getBoundingClientRect = () => ({ width: 0, height: 0 });
    leftPage.getBoundingClientRect = () => ({ top: 112, left: 0, width: 390, height: 5000 });
    spread.parentElement.getBoundingClientRect = leftPage.getBoundingClientRect;
    swaps.length = 0;
    app.renderWithBookCover(() => { renders += 1; }, 'opening');
    assert.equal(renders, 4, '开书时立即在静态封面下绘制新页');
    assert.equal(ribbonScenes.length, 2, '开书时织带立即随封面进入可见的动画层');
    const mobileOverlay = [...nodes].find(node => node.className === 'book-transition-overlay');
    assert.ok(mobileOverlay);
    assert.equal(shell.classList.values.has('book-under-cover'), false, '手机沿用独立画布');
    const mobileCase = [...nodes].findLast(node => node.className === 'book-transition-scene').style;
    assert.equal(mobileCase.width, '314px', '无法测量时仍为合书布签和书背预留足够空间');
    assert.ok(Math.abs(parseFloat(mobileCase.height) * .71 - 314) < .01, '保持原始山景比例');
    frames.shift()(performance.now() + 1000);
    present();
    assert.equal(swaps.length, 0, '连续纸面不拆开内容');
    const scales = moving('scene').keyframes.map(frame => Number(frame.transform.match(/scale3d\(([^,]+)/)[1]));
    assert.ok(scales.every(n => n > .5 && n < 2), '连续滚动的手机书页不能把封皮拉伸到整页高度');
    assert.equal(moving('scene').timing.duration, 1040, '手机开书应以稍慢于原版的节奏完成');
    const opened = angles();
    assert.ok(opened[0] === 0 && opened.at(-1) === Math.PI);
    assert.ok(opened.some(a => Math.abs(a - Math.PI / 2) < .04));
    assert.ok(opened.every((a, i) => !i || a >= opened[i - 1]));
    assert.ok(opened.findIndex(a => a > 0) > 4, '先揭扣再抬起封板');
    assert.ok(!moving('backdrop') && !moving('overlay'), '背景贯穿全过程，不依靠整屏淡出交接');
    const mobileBackdrop = [...nodes].findLast(node => node.className === 'book-transition-backdrop');
    assert.equal(mobileBackdrop.style.background, '#eee', '手机动画应复用封面画布背景');
    t.mock.timers.tick(1039);
    assert.equal([...nodes].some(node => node.className === 'book-transition-overlay'), true);
    t.mock.timers.tick(1);
    assert.equal(shell.focused, true);
    assert.equal([...nodes].some(node => node.className === 'book-transition-overlay'), false);

    app.renderWithBookCover(() => { renders += 1; }, 'closing');
    assert.equal([...nodes].findLast(node => node.className === 'book-transition-scene').style.width, '314px', '合书回到相同的开本');
    frames.shift()();
    present();
    assert.equal(moving('scene').timing.duration, 920, '手机合书速度应保持利落');
    t.mock.timers.tick(920);
    assert.equal(renders, 5);

    let finishFonts;
    globalThis.document.fonts = { ready: new Promise(resolve => { finishFonts = resolve; }) };
    const frameCount = frames.length;
    const animationCount = animations.length;
    app.renderWithBookCover(() => { renders += 1; }, 'opening');
    assert.equal(frames.length, frameCount, '开书也要先等待页面资源再复制纸芯');
    finishFonts();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(frames.length, frameCount + 1);
    frames.pop()(performance.now() + 1000);
    assert.equal(animations.length, animationCount + parts);
    app.clearPageTurn();
    frames.shift()();
    assert.ok(animations.slice(-parts).every(a => a.cancelled && a.state === 'paused'));

    globalThis.document.fonts = undefined;
    app.renderWithBookCover(() => {}, 'opening');
    frames.shift()();
    assert.equal(animations.length, animationCount + 2 * parts, '先将全套书壳和内衬放在初始位置');
    const start = performance.now();
    const firstFrame = animations.slice(-parts);
    for (const time of [0, 4, 39, 43]) {
        frames.shift()(start + time);
        assert.ok(firstFrame.every(a => a.state === 'paused' && a.currentTime === 0), '慢帧后需重新累计稳定帧');
    }
    frames.shift()(start + 47);
    assert.ok(firstFrame.every(a => a.state === 'running'), '资源齐全且手机连续两帧稳定即开始');
    app.clearPageTurn();

    globalThis.document.fonts = { ready: new Promise(resolve => { finishFonts = resolve; }) };
    app.renderWithBookCover(() => { renders += 1; }, 'opening');
    app.clearPageTurn();
    finishFonts();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(frames.length, frameCount, '取消开书后迟到资源不能重启动画');

    globalThis.document.fonts = undefined;
    // 打开之前先折回，不克隆新内页。已经在移动的封板则从原铰轴和角速度继续。
    const reversed = [];
    const turn = mode => app.renderWithBookCover(() => reversed.push(mode), mode, 48, '#entry?id=a');
    turn('closing');
    turn('opening');
    frames.shift()();
    assert.deepEqual(reversed, []);
    assert.equal(shell.inert, false);
    assert.equal([...nodes].some(node => node.className === 'book-transition-overlay'), false);

    turn('closing');
    frames.shift()();
    present();
    const previousScene = moving('scene');
    const previousLeaf = moving('leaf');
    const previousLength = swaps.length;
    const turning = moving('leaf').keyframes.find(frame => frame.offset > .4);
    previousScene.currentTime = turning.offset * previousScene.timing.duration;
    turn('opening');
    assert.equal(previousScene.cancelled, true);
    assert.equal(moving('leaf').target, previousLeaf.target, '反向保留原封板');
    assert.equal(swaps.length, previousLength, '反向沿用已绘制内衬');
    assert.equal(moving('leaf').keyframes[0].transform, turning.transform);
    assert.ok(angles()[1] < angles()[0] && angles().at(-1) === Math.PI, '以原速度刹车后转向');
    assert.equal(moving('scene').state, 'running');
    assert.deepEqual(reversed, []);
    moving('scene').currentTime = moving('scene').timing.duration * .56;
    turn('closing');
    assert.ok(angles()[1] > angles()[0] && angles().at(-1) === 0);
    assert.equal(shell.inert, true);
    assert.equal(moving('scene').target, previousScene.target);
    assert.deepEqual(reversed, []);
    t.mock.timers.tick(3000);
    assert.deepEqual(reversed, ['closing'], '只有最后一次合书能清掉正文');
    assert.equal(shell.inert, false);
    assert.equal(animations.every(a => a.cancelled), true);
    assert.equal(frames.length, frameCount);

    const sourceRect = spread.parentElement.getBoundingClientRect;
    spread.parentElement.getBoundingClientRect = () => ({ ...sourceRect(), left: NaN });
    const countBeforeInvalid = animations.length;
    closedBookCover.focused = false;
    app.renderWithBookCover(() => {}, 'closing');
    frames.shift()();
    assert.equal(animations.length, countBeforeInvalid);
    assert.equal(shell.inert, false);
    assert.equal(closedBookCover.focused, true);
    assert.equal([...nodes].some(node => node.className === 'book-transition-overlay'), false);
    spread.parentElement.getBoundingClientRect = sourceRect;

    globalThis.document.fonts = { ready: new Promise(resolve => { finishFonts = resolve; }) };
    const beforeClose = renders;
    const beforeTimeout = ribbonScenes.length;
    app.renderWithBookCover(() => { renders += 1; }, 'closing');
    assert.equal(frames.length, frameCount, '深链接合书也要等待封皮字体');
    t.mock.timers.tick(2000);
    assert.equal(renders, beforeClose + 1, '资源超时后直接显示封面');
    assert.equal(shell.inert, false);
    finishFonts();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(frames.length, frameCount, '超时后不补播动画');
    assert.equal(ribbonScenes.length, beforeTimeout, '合书资源超时不把织带交给未显示的动画层');

    globalThis.document.fonts = undefined;
    const startCount = animations.length;
    app.renderWithBookCover(() => { renders++; }, 'closing');
    frames.shift()();
    animations[startCount + 2].play = () => { throw new DOMException('播放被拒绝', 'NotSupportedError'); };
    const failedAt = performance.now();
    for (const time of [0, 6, 12]) frames.shift()(failedAt + time);
    assert.equal(renders, beforeClose + 2);
    assert.equal(shell.inert, false);
    assert.ok(animations.slice(startCount).every(a => a.cancelled));
    assert.ok(![...nodes].some(node => node.className === 'book-transition-overlay'));
    assert.equal(closedBookCover.attributes.has('aria-hidden'), false);
    assert.equal(shell.classList.values.has('book-under-cover'), false, '交还真实封面');
    t.mock.timers.tick(5000);
    assert.equal(renders, beforeClose + 2, '播放失败后不能再次提交');
});

test('卷曲从下角向内扩散，纸面共享边界且正反向准确落页', () => {
    for (const backwards of [false, true]) {
        const frames = createPageCurlFrames(600, 800, backwards);
        assert.equal(frames.length, 18);
        for (const band of frames) {
            assert.equal(band[0].first.z, 0);
            assert.equal(band[0].last.z, 0);
            assert.ok(Math.abs(band.at(-1).first.u + band[0].first.u) < 1e-8);
            assert.equal(band.at(-1).first.z, 0);
        }
        const early = frames.map(band => band[10]);
        assert.ok(early[0].first.z === 0 && early[10].first.z === 0, '靠近书脊的纸张仍贴在底页');
        assert.ok(early[15].last.z > 0, '外侧下角已经开始卷动');
        assert.ok(early[0].tilt > 0.18 && early[0].tilt < 0.25, '下角轻微先行，避免整张纸大幅斜飞');
        for (let frame = 0; frame <= 48; frame += 1) {
            for (let index = 0; index < frames.length - 1; index += 1) {
                assert.ok(Math.abs(frames[index][frame].last.u - frames[index + 1][frame].first.u) < 1e-8);
                assert.ok(Math.abs(frames[index][frame].last.z - frames[index + 1][frame].first.z) < 1e-8);
            }
        }
        assert.equal(frames[0].at(-1).tilt, 0, '落页时与书脊平行');
    }
});

test('手机柔性纸页始终固定左侧装订边，分段曲面连续并能反向展开', () => {
    for (const width of [360, 640, 760]) {
        const frames = createMobilePageCurlFrames(width);
        for (let frame = 0; frame <= 48; frame += 1) {
            assert.deepEqual(frames[0][frame].first, { x: 0, z: 0 }, '左侧装订边不得位移');
            for (let index = 0; index < frames.length - 1; index += 1) {
                assert.deepEqual(frames[index][frame].last, frames[index + 1][frame].first, '相邻纸面必须共享边界');
            }
        }
        assert.ok(Math.abs(frames.at(-1)[0].last.x - width) < 1e-8);
        assert.ok(Math.abs(frames.at(-1).at(-1).last.x + width) < 1e-8);
        assert.ok(Math.abs(frames.at(-1).at(-1).last.z) < 1e-8);
        assert.notEqual(frames[0][24].transform.split(',')[0], frames.at(-1)[24].transform.split(',')[0], '纸面各段倾角不同，避免整张刚性旋转');
        const angle = segment => Math.atan2((segment.last.z - segment.first.z), (segment.last.x - segment.first.x));
        const bend = angle(frames.at(-1)[24]) - angle(frames[0][24]);
        assert.ok(bend > 1.05 && bend < 1.2, '纸面弯曲稍微加深，保持连续舒展');
    }
});

test('管理页面位置和日记来源在路由规范化后保留，普通页面不携带额外来源', () => {
    for (const hash of ['#preface?panel=recycle', '#entry?id=note&from=recycle', '#preface?panel=media', '#entry?id=note&from=media', '#preface?panel=delete', '#entry?id=note&from=delete', '#preface?panel=export', '#entry?id=note&from=export']) {
        assert.equal(app.serializeRoute(app.parseRoute(hash)), hash);
    }
    assert.equal(app.serializeRoute(app.parseRoute('#preface?panel=unknown')), '#preface');
    assert.equal(app.serializeRoute(app.parseRoute('#entry?id=note&from=unknown')), '#entry?id=note');
});

test('外部路由变化取消搜索定时器并忽略离开页面后的搜索回调', () => {
    let cancelled = false;
    globalThis.window = { setTimeout: () => 1, clearTimeout: () => { cancelled = true; } };
    app.scheduleSearchRouteUpdate({ id: 'ledgerSearch', value: '苏州' });
    app.syncRouteFromHash();
    assert.equal(cancelled, true);
    app.setTestState({ route: { name: 'cover', params: {} } });
    assert.doesNotThrow(() => app.applySearchRouteUpdate({ id: 'ledgerSearch', value: '苏州' }));
    delete globalThis.window;
});

test('移动端足迹摘要不会把数据操作弹窗中的点击当作外部点击', () => {
    const contextPanelTarget = { closest: selector => selector.includes('.paper-page-right.context-panel') ? {} : null };
    const dialogTarget = { closest: selector => selector.includes('dialog') ? {} : null };
    const outsideTarget = { closest: () => null };

    assert.equal(app.isMobileContextPanelDismissTarget(contextPanelTarget), false);
    assert.equal(app.isMobileContextPanelDismissTarget(dialogTarget), false);
    assert.equal(app.isMobileContextPanelDismissTarget(outsideTarget), true);
});

test('窗口和相纸容器在同一帧多次改变尺寸只测量一次，后续帧可继续同步', t => {
    const saved = { document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame };
    t.after(() => Object.assign(globalThis, saved));
    let reads = 0;
    const frames = [];
    globalThis.document = { querySelectorAll() { reads++; return []; } };
    globalThis.requestAnimationFrame = callback => frames.push(callback) - 1;
    for (let i = 0; i < 10; i++) app.queuePhotoSleevePreviewSync();
    assert.equal(reads, 0);
    assert.equal(frames.length, 1);
    frames.shift()();
    app.queuePhotoSleevePreviewSync();
    frames.shift()();
    assert.equal(reads, 2);
});

test('照片预览同步时释放已移除节点并保留仍连接的节点', () => {
    const removed = { isConnected: false };
    const retained = { isConnected: true };
    const unobserved = [];
    globalThis.document = { querySelectorAll: () => [] };
    app.setTestState({ observer: { unobserve: node => unobserved.push(node) }, sleeve: removed });
    app.setTestState({ sleeve: retained });
    app.syncPhotoSleevePreviewRows();
    app.syncPhotoSleevePreviewRows();
    assert.deepEqual(unobserved, [removed]);
    delete globalThis.document;
});


test('详情、附件与返回都作为书页路由参与翻页', t => {
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    const scrolls = [];
    globalThis.window = { matchMedia: () => ({ matches: true }), scrollTo: options => scrolls.push(options) };
    globalThis.document = { body: { dataset: {} } };
    const scenario = app.stubReadingRoutes();
    t.after(() => { scenario.restore(); globalThis.document = previousDocument; globalThis.window = previousWindow; });
    const ledger = app.parseRoute('#ledger');
    scenario.render(ledger, { initial: true });
    scenario.render(app.parseRoute('#entry?id=a'));
    scenario.render(app.parseRoute('#entry?id=b'));
    scenario.render(ledger);
    assert.deepEqual(scenario.calls, ['direct', 'ledger', 'turn', 'entry:a', 'turn', 'entry:b', 'turn', 'ledger']);
    assert.deepEqual(scrolls, [{ top: 0, behavior: 'instant' }, { top: 0, behavior: 'instant' }], '手机打开与切换日记回到页首，返回列表保留原阅读位置');
    scenario.render(app.parseRoute('#photos?id=b'));
    scenario.render(app.parseRoute('#entry?id=b'));
    assert.deepEqual(scenario.calls.slice(-4), ['turn', 'photos', 'turn', 'entry:b']);
    scenario.invalidate();
    scenario.render(app.parseRoute('#entry?id=a'));
    assert.deepEqual(scenario.calls.slice(-2), ['turn', 'entry:a']);
});

test('扉页弹窗路由沿用现有纸页，数据刷新或跨页返回仍重新渲染', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    const scrolls = [];
    globalThis.window = { matchMedia: () => ({ matches: true }), scrollTo: value => scrolls.push(value) };
    globalThis.document = { body: { dataset: {} } };
    const scenario = app.stubReadingRoutes();
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    scenario.render(app.parseRoute('#preface'), { initial: true });
    for (const panel of ['delete', 'media', 'recycle', 'export']) {
        scenario.render(app.parseRoute('#preface?panel=' + panel));
        scenario.render(app.parseRoute('#preface'));
    }
    assert.deepEqual(scenario.calls, ['direct', 'preface'], '打开和关闭弹窗不重建工具箱');
    assert.deepEqual(scrolls, [], '弹窗切换不改变移动端背景滚动位置');
    scenario.render(app.parseRoute('#preface?panel=media'));
    scenario.invalidate();
    scenario.render(app.parseRoute('#preface'));
    assert.deepEqual(scenario.calls.slice(-2), ['direct', 'preface'], '数据失效后仍更新扉页');
    scenario.render(app.parseRoute('#ledger'));
    scenario.render(app.parseRoute('#preface?panel=recycle'));
    assert.deepEqual(scenario.calls.slice(-2), ['turn', 'preface'], '从其他章节进入仍渲染扉页');
});

test('手机已在页首时省去换页后的滚动写入，深滚动仍回到新章节顶部', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    const scrolls = [];
    globalThis.window = { scrollY: 0, matchMedia: () => ({ matches: true }), scrollTo: options => scrolls.push(options) };
    globalThis.document = { body: { dataset: {} } };
    const scenario = app.stubReadingRoutes();
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    scenario.render(app.parseRoute('#preface'), { initial: true });
    scenario.render(app.parseRoute('#ledger'));
    assert.deepEqual(scrolls, []);
    window.scrollY = 580;
    scenario.render(app.parseRoute('#preface'));
    assert.deepEqual(scrolls, [{ top: 0, behavior: 'instant' }]);
});

test('覆盖式键盘按帧同步弹窗高度与偏移，收起或手势缩放时还原纸面', t => {
    const previous = { window: globalThis.window, document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame };
    t.after(() => Object.assign(globalThis, previous));
    const frames = [];
    const values = new Map();
    const viewport = { scale: 1, height: 230, offsetTop: 0 };
    const moves = [];
    let sheetOpen = false;
    globalThis.requestAnimationFrame = callback => frames.push(callback);
    globalThis.window = { innerHeight: 375, visualViewport: viewport };
    globalThis.document = {
        documentElement: {
            hasAttribute: key => values.has(key),
            getAttribute: key => values.get(key),
            setAttribute: (key, value) => values.set(key, value),
            removeAttribute: key => values.delete(key),
            style: { setProperty: (key, value) => values.set(key, value), removeProperty: key => values.delete(key) }
        },
        querySelector: () => sheetOpen,
        activeElement: { matches: () => true, closest: () => sheetOpen, scrollIntoView: options => moves.push(options) }
    };

    app.scheduleSheetViewport();
    assert.equal(frames.length, 0);
    sheetOpen = true;
    app.scheduleSheetViewport();
    Object.assign(viewport, { height: 201, offsetTop: 42 });
    app.scheduleSheetViewport();
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(values.get('data-keyboard'), 'short');
    assert.equal(values.get('--sheet-visible-height'), '201px');
    assert.equal(values.get('--sheet-visible-top'), '42px');
    assert.deepEqual(moves, [{ block: 'nearest', inline: 'nearest' }]);

    viewport.scale = 1.5;
    app.scheduleSheetViewport();
    frames.shift()();
    assert.equal(values.size, 0);
    assert.equal(moves.length, 1);
    globalThis.window.innerHeight = 844;
    Object.assign(viewport, { scale: 1, height: 438, offsetTop: 0 });
    app.scheduleSheetViewport();
    frames.shift()();
    assert.equal(values.get('data-keyboard'), '');
    sheetOpen = false;
    viewport.height = 844;
    app.scheduleSheetViewport();
    frames.shift()();
    assert.equal(values.size, 0);
    assert.equal(moves.length, 2);
});

test('在双页与连续纸面间切换保留首个可见条目和段内比例，忽略失效的阅读位置', t => {
    const previous = globalThis.window;
    const moves = [];
    globalThis.window = { innerWidth: 761, scrollBy: options => moves.push(options.top) };
    const page = { scrollTop: 134, getBoundingClientRect: () => ({ top: 60 }) };
    const row = (top, height, children = []) => ({
        children, matches: () => children.length > 0,
        getBoundingClientRect: () => ({ top, bottom: top + height, height })
    });
    const list = row(-140, 720, [row(-140, 160), row(20, 160), row(180, 400)]);
    const stack = { ...row(-160, 740, [list]), closest: () => page };
    const restore = app.stubReadingStack(stack);
    t.after(() => { restore(); globalThis.window = previous; });
    const anchor = app.captureReadingAnchor();
    assert.deepEqual(anchor.path, [0, 1]);
    assert.equal(anchor.fraction, .25);
    page.clientTop = 24;
    const trimmed = app.captureReadingAnchor();
    assert.deepEqual(trimmed.path, anchor.path);
    assert.equal(trimmed.fraction, .4);
    page.clientTop = 0;
    window.innerWidth = 760;
    list.children[1] = row(210, 240);
    app.restoreReadingAnchor(anchor);
    assert.deepEqual(moves, [210 - 84 + 60]);
    app.restoreReadingAnchor({ ...anchor, hash: '#stale' });
    list.children.length = 1;
    app.restoreReadingAnchor(anchor);
    assert.equal(moves.length, 1);
    window.innerWidth = 1360;
    list.children.push(row(170, 120));
    app.restoreReadingAnchor(anchor);
    assert.equal(page.scrollTop, 134 + 170 - 60 + 30);
    page.clientTop = 24;
    const restored = page.scrollTop;
    app.restoreReadingAnchor(trimmed);
    assert.equal(page.scrollTop, restored + 170 - 84 + 48);
});

test('合书后重开保留筛选、详情与附件位置，且不覆盖详情返回目录的位置', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    globalThis.window = { scrollY: 0, matchMedia: () => ({ matches: false }),
        scrollTo(options, y) { this.scrollY = typeof options === 'object' ? options.top : y; } };
    globalThis.document = { body: { dataset: {}, scrollTop: 0 }, documentElement: { scrollTop: 0 } };
    const scenario = app.stubBookReadingRoutes();
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    scenario.render('#cover');
    assert.equal(scenario.open(), '#preface', '首次翻开仍进入扉页');
    const ledger = '#ledger?q=旅行&sort=asc';
    scenario.render(ledger);
    scenario.position(180, 320, 0);
    scenario.rememberBackground();
    for (const hash of [ledger, '#entry?id=a', '#photos?id=a']) {
        scenario.render(hash);
        scenario.position(240, 560, 720);
        scenario.render('#cover');
        scenario.position(0, 0, 0);
        assert.equal(scenario.open(), app.serializeRoute(app.parseRoute(hash)));
        scenario.render(scenario.open());
        assert.deepEqual(scenario.getPosition(), [240, 560, 720]);
    }
    scenario.render(ledger);
    assert.deepEqual(scenario.getPosition(), [180, 320, 0], '返回目录仍恢复进入详情前的位置');
    scenario.render('#cover');
    scenario.position(0, 0, 0);
    scenario.render('#ledger?q=other');
    assert.deepEqual(scenario.getPosition(), [0, 0, 0], '打开其他页面不套用合书位置');
});

test('连续搜索保留相同的目录和统计节点，标签、排序或结果变化时同步更新', t => {
    const previous = globalThis.document;
    globalThis.document = { hidden: true };
    t.after(() => { globalThis.document = previous; });
    for (const view of ['notes', 'trips']) {
        const lists = [], dashboards = [];
        const controls = {
            '.ledger-view-switch': { dataset: { view } },
            '#ledgerList': { set innerHTML(value) { lists.push(value); } },
            '#ledgerFilterButton': { setAttribute() {}, querySelector: () => ({}) },
            '#ledgerSearch': { value: '' },
            '.index-dashboard': { set outerHTML(value) { dashboards.push(value); } }
        };
        const page = { querySelector: selector => controls[selector] || {}, querySelectorAll: () => [] };
        const status = {};
        const reader = app.stubReadingOrder(['海边', '海岛'].map((title, index) => normalizeTravelLocation({
            date: '2026-04-0' + (index + 1), country_code: 'CN', locality: '泉州', admin_area: '福建',
            desc_md: 'data/' + index + '.md', descTitle: title, searchText: title + '日记'
        })), { leftPage: page, rightPage: page, status });
        try {
            const search = (q, sort) => reader.renderDirectory({ view, q, sort });
            search('');
            search('海');
            assert.match(dashboards[0], view === 'notes' ? /筛选结果 · 全部 2 条/ : /匹配行程 · 2 次/);
            assert.equal(lists.length, 0);
            search('海边');
            search('海边日');
            assert.equal(dashboards.length, 2);
            assert.equal(lists.length, 1);
            assert.match(status.textContent, view === 'notes' ? /全部 1 条/ : /匹配行程 · 1 次/);
            search('海岛');
            assert.equal(lists.length, 2);
            assert.notEqual(lists[0], lists[1]);
            search('海岛', 'title');
            assert.equal(lists.length, 3);
            search('无匹配');
            search('无匹配日记');
            assert.equal(lists.length, 4);
            assert.match(lists.at(-1), /查看全部日记/);
        } finally { reader.restore(); }
    }
});

test('长目录先按逻辑分组，再分段排版，保留分隔线、全部链接和组内下标', () => {
    const records = Array.from({ length: 130 }, (_, i) => ({ id: i, year: i < 65 ? '2026' : '2025' }));
    const entry = (row, index) => `<a href="#entry?id=${row.id}" data-index="${index}">${row.id}</a>`;
    const check = (params, counts, groupCount, expectedIndex) => {
        const html = app.renderLedgerGroups(records, params, entry);
        assert.equal((html.match(/class="ledger-year-divider"/g) || []).length, groupCount);
        assert.equal((html.match(/class="ledger-year-entries"/g) || []).length, 1);
        assert.equal((html.match(/class="ledger-year-entries ledger-deferred"/g) || []).length, counts.length - 1);
        assert.deepEqual([...html.matchAll(/--ledger-rows: (\d+)/g)].map(m => Number(m[1])), counts);
        const links = [...html.matchAll(/href="#entry\?id=(\d+)" data-index="(\d+)"/g)];
        assert.deepEqual(links.map(m => Number(m[1])), records.map(row => row.id));
        assert.deepEqual(links.map(m => Number(m[2])), records.map((_, i) => expectedIndex(i)));
    };
    check({ sort: 'title' }, [64, 64, 2], 1, i => i);
    check({}, [64, 1, 64, 1], 2, i => i % 65);
    assert.equal(app.renderLedgerGroups([]), '');
});

test('年份横向位置在只有一组记录时也可还原，所有纸带一起对齐', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    globalThis.window = { innerWidth: 390, scrollY: 0, matchMedia: () => ({ matches: false }),
        scrollTo(options, y) { this.scrollY = typeof options === 'object' ? options.top : y; } };
    globalThis.document = { body: { dataset: {}, scrollTop: 0 }, documentElement: { scrollTop: 0 } };
    const scenario = app.stubBookReadingRoutes();
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    scenario.render('#ledger');
    scenario.setLedgerGroups([], { scrollLeft: 2077.5 });
    scenario.rememberBackground();
    scenario.render('#entry?id=a');
    const bar = { scrollLeft: 0 };
    scenario.setLedgerGroups([], bar);
    scenario.render('#ledger');
    assert.equal(bar.scrollLeft, 2077.5);
    scenario.render('#cover');
    bar.scrollLeft = 0;
    scenario.render('#ledger');
    assert.equal(bar.scrollLeft, 2077.5);
    scenario.render('#cover');
    bar.scrollLeft = 0;
    window.innerWidth = 1360;
    scenario.render('#ledger');
    assert.equal(bar.scrollLeft, 0);

    const bars = Array.from({ length: 18 }, () => ({ scrollLeft: 0 }));
    app.restoreYearBookmarks({ querySelectorAll(selector) {
        assert.equal(selector, '.year-bookmarks');
        return bars;
    } }, 248);
    assert.ok(bars.every(years => years.scrollLeft === 248));
    app.restoreYearBookmarks({ querySelectorAll() { assert.fail('未横向滚动时不应查询所有副本'); } }, 0);
});

test('返回目录先还原离屏年份的布局高度，视口和分组改变时不套用旧尺寸', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    globalThis.window = { innerWidth: 1360, scrollY: 0, matchMedia: () => ({ matches: false }),
        scrollTo(options, y) { this.scrollY = typeof options === 'object' ? options.top : y; } };
    globalThis.document = { body: { dataset: {}, scrollTop: 0 }, documentElement: { scrollTop: 0 } };
    const scenario = app.stubBookReadingRoutes();
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    const group = height => ({ style: {}, getBoundingClientRect: () => ({ height }) });
    scenario.render('#ledger');
    scenario.setLedgerGroups([group(6123.25), group(832)]);
    scenario.position(6690, 0, 0);
    scenario.rememberBackground();
    for (const [width, count, restore] of [[1360, 2, true], [1360, 1, false], [390, 2, false]]) {
        scenario.render('#entry?id=a');
        window.innerWidth = width;
        const groups = Array.from({ length: count }, () => group(100));
        scenario.setLedgerGroups(groups);
        scenario.render('#ledger');
        assert.equal(groups[0].style.containIntrinsicBlockSize, restore ? 'auto 6123.25px' : undefined);
        if (restore) assert.equal(groups[1].style.containIntrinsicBlockSize, 'auto 832px');
        assert.deepEqual(scenario.getPosition(), [6690, 0, 0]);
    }
});

test('翻页期间重复选择同一章节不写历史，选回已显示页面只撤销候选', t => {
    const previous = { document: globalThis.document, window: globalThis.window, history: globalThis.history };
    globalThis.window = { matchMedia: () => ({ matches: false }), location: { hash: '#ledger?view=notes' } };
    globalThis.document = { body: { dataset: {} } };
    globalThis.history = { pushState() { assert.fail('不应追加同一目标'); } };
    const scenario = app.stubReadingRoutes();
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    scenario.render(app.parseRoute(window.location.hash), { initial: true });
    const rendered = [...scenario.calls];
    scenario.navigate('#ledger');
    scenario.navigate('#ledger?view=notes');
    assert.deepEqual(scenario.calls, rendered, '静止时选择相同章节也不应刷新和追加历史');
    scenario.moving();
    scenario.navigate('#ledger');
    scenario.navigate('#ledger?view=notes');
    scenario.queue();
    scenario.render(app.parseRoute('#ledger?view=notes'));
    assert.equal(scenario.queued(), false);
    assert.deepEqual(scenario.calls, rendered);
});

test('合并连续导航时以实际显示的页面计算翻页方向', t => {
    const previous = { document: globalThis.document, window: globalThis.window };
    globalThis.window = { matchMedia: () => ({ matches: false }) };
    globalThis.document = { body: { dataset: {} } };
    const scenario = app.stubReadingRoutes();
    t.after(() => { scenario.restore(); Object.assign(globalThis, previous); });
    scenario.render(app.parseRoute('#ledger'), { initial: true });
    scenario.defer();
    scenario.render(app.parseRoute('#photos?id=b'));
    scenario.render(app.parseRoute('#entry?id=b'));
    assert.deepEqual(scenario.turns.slice(-2).map(turn => turn.direction), ['forward', 'forward']);
    scenario.finish();
    assert.equal(scenario.calls.at(-1), 'entry:b', '只渲染合并后的目标');
});

async function checkMobilePageTurn(t, cores, expectedStrips) {
    mockHardwareConcurrency(t, cores);
    const previous = { window: globalThis.window, document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    t.after(() => { app.clearPageTurn(); Object.assign(globalThis, previous); });
    const nodes = new Set();
    const animations = [];
    const createNode = () => ({
        inert: false,
        style: { setProperty(name, value) { this[name] = value; } },
        classList: { add() {}, remove() {}, contains() { return false; } },
        setAttribute() {}, removeAttribute() {}, querySelectorAll() { return []; }, querySelector() { return null; },
        getBoundingClientRect() { return { left: 0, top: -120, width: 390, height: 4000 }; },
        cloneNode: createNode,
        append(...children) { children.forEach(child => nodes.add(child)); },
        remove() { nodes.delete(this); },
        animate(keyframes, timing) {
            let finish;
            const finished = new Promise(resolve => { finish = resolve; });
            const animation = { owner: this, finished, finish, keyframes, timing, pause() {}, play() {}, cancel() { this.cancelled = true; } };
            animations.push(animation);
            return animation;
        }
    });
    globalThis.document = { createElement: createNode, body: createNode() };
    globalThis.window = { devicePixelRatio: 2.625, matchMedia: query => ({ matches: !query.includes('reduced-motion') }) };
    globalThis.getComputedStyle = () => ({
        background: '#fff', border: '', borderWidth: '0px 5px', borderStyle: 'none solid', borderColor: 'black tan'
    });
    globalThis.requestAnimationFrame = callback => { callback(); return 1; };
    globalThis.cancelAnimationFrame = () => {};
    const spread = createNode();
    const snapshots = [];
    spread.cloneNode = () => {
        const copy = createNode();
        snapshots.push(copy);
        return copy;
    };
    const controls = [];
    const pageTurns = { ...createNode(), hidden: false, cloneNode() {
        const copy = createNode();
        controls.push(copy);
        return copy;
    } };
    app.setTestState({ shell: createNode(), spread, leftPage: createNode(), rightPage: createNode(), pageTurns });
    t.after(() => app.setTestState({ pageTurns: null }));
    let rendered;
    app.renderWithPageTurn(() => { rendered = '第一页'; pageTurns.hidden = true; });
    const viewport = [...nodes].find(node => node.className === 'mobile-page-transition');
    assert.equal(viewport.style.perspective, '1400px');
    const offsets = [...nodes].filter(node => node.style.transform?.startsWith('translateX('));
    assert.equal(offsets.length, expectedStrips);
    for (const [i, node] of offsets.entries()) {
        const left = Number(node.style.transform.slice(11, -3));
        assert.ok(Math.abs(left * 2.625 + Math.round(i * 390 * 2.625 / expectedStrips)) < 1e-8);
    }
    assert.equal(controls.length, 1, '固定页角只需一份，不随各段纸面复制');
    assert.equal(controls[0].inert, true);
    assert.ok(nodes.has(controls[0]));
    const fadeOut = animations.at(-1);
    assert.equal(fadeOut.timing.direction, 'normal');
    assert.deepEqual(fadeOut.keyframes.map(frame => frame.opacity), [1, 0, 0]);
    const first = animations[0];
    assert.equal(first.timing.direction, 'normal');
    assert.equal(first.timing.duration, 760);
    assert.equal(snapshots[0].style.borderWidth, '0px 5px');
    assert.equal(snapshots[0].style.borderStyle, 'none solid');
    assert.equal(snapshots[0].style.borderColor, 'black tan');
    assert.equal([...nodes].findLast(node => node.className === 'mobile-page-leaf').style.transformOrigin, 'left center');
    const secondStart = animations.length;
    assert.equal(spread.inert, true);
    first.currentTime = 380;
    app.renderWithPageTurn(() => { rendered = '第二页'; }, { direction: 'back' });
    assert.equal(rendered, '第一页');
    assert.equal(animations.length, secondStart, '落稳前不创建另一组纸带');
    assert.equal(animations.every(animation => animation.playbackRate === 380 / 160), true);
    app.renderWithPageTurn(() => { rendered = '最新页'; pageTurns.hidden = false; }, { direction: 'back' });
    assert.equal(first.playbackRate, 380 / 160, '重复打断不重置落页时间');
    first.finish();
    await Promise.resolve();
    const second = animations[secondStart];
    assert.equal(fadeOut.cancelled, true);
    assert.equal(controls.length, 2);
    assert.equal(controls[1].inert, true);
    const fadeIn = animations.find((animation, i) => i >= secondStart && animation.keyframes[1]?.offset === .16);
    assert.equal(fadeIn.timing.direction, 'reverse', '新页角在落稳前淡入，方向独立于纸面');
    assert.deepEqual(fadeIn.keyframes, fadeOut.keyframes);
    assert.equal(second.timing.direction, 'reverse');
    assert.deepEqual(second.keyframes, first.keyframes, '返回反放相同左侧曲面');
    assert.equal([...nodes].findLast(node => node.className === 'mobile-page-leaf').style.transformOrigin, 'left center');
    assert.equal([...nodes].find(node => node.className === 'mobile-page-transition').style.top, '0px');
    first.finish();
    await Promise.resolve();
    assert.equal(rendered, '最新页');
    assert.equal(first.cancelled, true);
    assert.equal(second.cancelled, undefined);
    assert.equal([...nodes].filter(node => node.className === 'mobile-page-transition').length, 1);
    second.finish();
    await Promise.resolve();
    assert.equal(second.cancelled, true);
    assert.equal(fadeIn.cancelled, true);
    assert.equal([...nodes].filter(node => node.className === 'mobile-page-transition').length, 0);
    assert.equal(spread.inert, false);
    const pendingFrames = [];
    globalThis.requestAnimationFrame = callback => { pendingFrames.push(callback); return 2; };
    app.renderWithPageTurn(() => { rendered = '等待首帧'; });
    assert.equal([...nodes].some(node => node.className === 'book-turn-lift'), false, '手机直接等待真实翻页首帧');
    app.renderWithPageTurn(() => { rendered = '取消翻页'; }, { animate: false });
    pendingFrames.forEach(callback => callback());
    assert.equal(rendered, '取消翻页');
    assert.equal(spread.inert, false);
    assert.equal([...nodes].filter(node => node.className === 'mobile-page-transition').length, 0);
    globalThis.window.matchMedia = () => ({ matches: true });
    const animationCount = animations.length;
    app.renderWithPageTurn(() => { rendered = '减少动态效果'; });
    assert.equal(rendered, '减少动态效果');
    assert.equal(animations.length, animationCount);
    globalThis.window.matchMedia = query => ({ matches: !query.includes('reduced-motion') });
    globalThis.requestAnimationFrame = callback => { callback(); return 1; };
    app.renderWithPageTurn(() => { rendered = '取消前'; });
    const cancelledTurn = animations[animationCount];
    app.renderWithPageTurn(() => { rendered = '不应出现的旧请求'; });
    app.renderWithPageTurn(() => { rendered = '直接切换'; }, { animate: false });
    cancelledTurn.finish();
    await Promise.resolve();
    assert.equal(rendered, '直接切换', '显式取消丢弃排队目标，过期完成回调不重放');
    await checkPageReversal({ animations, spread, mobile: true });
    assert.equal(spread.inert, false);
    assert.equal([...nodes].filter(node => node.className === 'mobile-page-transition').length, 0);
}

test('手机翻页保留当前曲面加速落稳，过期回调不清理新动画，取消与完成恢复交互', t => checkMobilePageTurn(t, 8, 18));

test('四核设备使用 12 条纸带，手机正反翻页保持像素对齐和中断清理', t => checkMobilePageTurn(t, 4, 12));

test('相册与查看器读取统一图片视频顺序，旧记录保留原有顺序', () => {
    const record = { title: '沿河散步', photo_folder: 'data/photos/trip', photos: ['early.jpg', 'late.jpg'],
        video_folder: 'data/videos/trip', videos: ['middle.mp4'],
        media_order: ['photo:early.jpg', 'video:middle.mp4', 'photo:late.jpg'] };
    assert.deepEqual(app.getRecordMedia(record).map(item => item.name), ['early.jpg', 'middle.mp4', 'late.jpg']);
    assert.deepEqual(app.getRecordMedia({ ...record, media_order: undefined }).map(item => item.name), ['early.jpg', 'late.jpg', 'middle.mp4']);
});

test('单篇媒体页的概览、列表和查看器仅使用可展示附件，每个文件只构造一次', () => {
    let reads = 0;
    const photos = ['街景.jpg', '../invalid.jpg', '树.jpg'];
    const record = normalizeTravelLocation({
        date: '2026-11-02', desc_md: 'data/suzhou.md', locality: '苏州', photo_folder: 'data/photos/trip',
        photos: new Proxy(photos, {
            get(target, key) {
                if (key === '0') reads++;
                return target[key];
            }
        }),
        video_folder: 'data/videos/trip', videos: ['garden.mp4'],
        media_order: ['video:garden.mp4', 'photo:树.jpg']
    });
    const page = app.renderTestPlace([record], { id: 'suzhou' }, true);
    assert.match(page.left, /2 张图片 · 1 个视频/);
    assert.match(page.left, /附件总数<\/dt><dd>3 项/);
    assert.deepEqual(page.mediaGallery.media.map(item => item.name), ['garden.mp4', '树.jpg', '街景.jpg']);
    assert.doesNotMatch(page.right, /invalid\.jpg/);
    assert.equal(reads, 1);
});

test('目录保留同名旧书签的数字后缀，固定标识和同日次序不受影响', () => {
    const records = ['a/note.md', 'b/note.md', 'c/note-2.md'].map((desc_md, index) => normalizeTravelLocation({
        record_id: `r-${String(index).repeat(32)}`, date: '2026-01-01', desc_md,
        country_code: 'CN', admin_area: '江苏省', locality: '苏州市'
    }));
    const model = app.deriveTravelModel(records);
    for (const [index, alias] of ['note', 'note-3', 'note-2'].entries()) {
        const item = model.records[index];
        assert.equal(model.recordsById.get(alias), item);
        assert.equal(model.recordsById.get(records[index].record_id), item);
        assert.equal(item.desc_md, records[index].desc_md);
    }
    assert.deepEqual(app.parseRoute('#ledger?month=1&month=01&month=13').params.month, ['01']);
});

test('刷新后的输入控件不被过时的选区回调重写，移动端夹层保留菜单焦点', t => {
    const previous = { document: globalThis.document, frame: globalThis.requestAnimationFrame };
    let nextFrame;
    let focused = 0;
    const input = { value: '初始', isConnected: true, focus() { focused++; }, setSelectionRange() {} };
    const menu = {};
    globalThis.document = { activeElement: menu, getElementById: () => input };
    globalThis.requestAnimationFrame = callback => { nextFrame = callback; };
    const restore = app.stubContextPanel({ contains: element => element === menu, focus() { focused++; } });
    t.after(() => { globalThis.document = previous.document; globalThis.requestAnimationFrame = previous.frame; restore(); });
    app.focusMobileContextPanel();
    app.restoreFocus({ focusId: 'ledgerSearch', searchInputState: { value: '旧搜索词' } });
    input.value = '新的输入';
    nextFrame();
    assert.equal(input.value, '新的输入');
    app.restoreFocus({ focusId: 'ledgerSearch' });
    input.isConnected = false;
    nextFrame();
    assert.equal(focused, 0);
    globalThis.document.activeElement = null;
    app.focusMobileContextPanel();
    assert.equal(focused, 1);
});

test('并发刷新按发起顺序保留最新正文与署名，加载失败仍能使用现有档案', async t => {
    const previous = globalThis.window;
    globalThis.window = { location: { href: 'https://example.test/diary/' } };
    t.after(() => { globalThis.window = previous; });
    const delayed = Promise.withResolvers();
    const started = Promise.withResolvers();
    t.mock.method(globalThis, 'fetch', async address => {
        const url = new URL(address);
        if (url.pathname.endsWith('owner-name.txt')) return new Response(url.searchParams.get('v'));
        if (url.pathname.endsWith('countries.json')) return Response.json({ countries: [] });
        if (url.pathname.endsWith('api/diary')) {
            if (url.searchParams.get('refresh') === 'bad') return new Response('', { status: 503 });
            return Response.json([{ date: '2026-01-01', desc_md: 'data/test.md' }]);
        }
        if (url.searchParams.get('refresh') === 'old') {
            started.resolve();
            await delayed.promise;
            return new Response('# 旧档案');
        }
        return new Response('# 最新档案');
    });
    const old = app.refreshTravelModel('old', true);
    await started.promise;
    assert.equal(await app.refreshTravelModel('new', true), true);
    delayed.resolve();
    assert.equal(await old, false);
    await assert.rejects(app.refreshTravelModel('bad', true), /503/);
    const { travelModel, profileOwnerName } = app.getTestJournal();
    assert.equal(travelModel.records[0].title, '最新档案');
    assert.equal(profileOwnerName, 'new');
});

test('纸带分配失败、播放失败、主时钟和子动画被取消，都能撤去副本与交互锁', async t => {
    const previous = { window: globalThis.window, document: globalThis.document, getComputedStyle: globalThis.getComputedStyle,
        requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    t.after(() => { app.clearPageTurn(); Object.assign(globalThis, previous); });
    let tick = 0;
    globalThis.requestAnimationFrame = fn => { fn(performance.now() + (tick += 16)); return 1; };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.getComputedStyle = () => ({ background: 'white' });
    for (const mobile of [false, true]) for (const reason of ['create', 'play', 'reject', 'child', 'bug']) {
        const nodes = new Set(), animations = [];
        const error = new DOMException('拒绝建层', 'NotSupportedError');
        const makeNode = () => ({
            inert: false, classList: { add() {}, remove() {}, contains: () => false }, style: { setProperty() {} },
            getBoundingClientRect: () => ({ width: 390, height: 700, top: 0, left: 0, bottom: 700 }),
            setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [], querySelector: () => null, cloneNode: makeNode,
            append(...children) { children.forEach(child => nodes.add(child)); },
            remove() { nodes.delete(this); },
            animate() {
                if (animations.length === 3 && reason === 'create') throw error;
                if (animations.length === 2 && reason === 'bug') throw new TypeError('模拟程序错误');
                const index = animations.length;
                const a = {
                    oncancel: null, pause() {}, play() { if (index === 1 && reason === 'play') throw error; },
                    cancel() { this.cancelled = true; }
                };
                if (!index) a.finished = new Promise((resolve, reject) => { a.reject = reject; });
                animations.push(a);
                return a;
            }
        });
        const shell = makeNode(), spread = makeNode(), leftPage = makeNode(), rightPage = makeNode();
        rightPage.inert = true;
        app.setTestState({ shell, spread, leftPage, rightPage, pageTurns: null });
        globalThis.document = { body: makeNode(), createElement: makeNode };
        globalThis.window = { innerHeight: 812, matchMedia: query => ({ matches: mobile && !query.includes('reduced-motion') }) };
        let rendered;
        const open = () => app.renderWithPageTurn(() => { rendered = '目标页'; });
        if (reason === 'bug') assert.throws(open, /模拟程序错误/);
        else open();
        if (reason === 'reject') {
            app.renderWithPageTurn(() => { rendered = '排队的最后一页'; });
            animations[0].reject(new DOMException('被打断', 'AbortError'));
            await Promise.resolve();
        }
        if (reason === 'child') animations[3].oncancel();
        assert.equal(rendered, reason === 'reject' ? '排队的最后一页' : '目标页');
        assert.equal(spread.inert, false, reason);
        assert.equal(leftPage.inert, false, reason);
        assert.equal(rightPage.inert, true, '恢复原有禁用状态');
        assert.ok(animations.every(a => a.cancelled), reason);
        assert.ok(![...nodes].some(n => ['book-turn-projection', 'book-turn-leaf', 'mobile-page-transition'].includes(n.className)));
    }
});

test('档案一次排序建立行程和时间线，倒序阅读保留同日顺序并兼容未来日期', () => {
    const records = ['2026-01-04', '2026-01-02', '2026-01-02', '2026-01-03'].map((date, i) =>
        Object.freeze(normalizeTravelLocation({ date, country_code: 'CN', locality: '苏州',
            desc_md: 'data/' + i + '.md', trip_id: ['a', 'b', 'a', 'c'][i] })));
    const model = app.deriveTravelModel(records, '2026-01-01');
    assert.deepEqual(model.recordsDesc.map(item => item.id), ['0', '3', '1', '2']);
    assert.deepEqual(model.records.map(item => item.tripGroupLabel), ['2', '1', '2', '3']);
    assert.deepEqual(model.records.map(item => item.tripRecordCount), [2, 1, 2, 1]);
    assert.equal(model.recordsByTrip.get('trip:a')[0], model.records[2]);
    assert.equal(model.tripNavigation('trip:a').previous.label, '行程 1');
    assert.equal(model.tripNavigation('trip:a').next.key, 'trip:c');
    assert.equal(model.tripNavigation('missing'), null);
    assert.equal(model.dateRangeLabel, '2026.01.02 - 2026.01.04');
    assert.equal(app.deriveTravelModel(records, '2026-01-05').dateRangeLabel, '2026.01.02 - 2026.01.05');
});

test('管理工具共享下载，只响应仍停留在当前页的最后一次请求，失败后可重试', async t => {
    const attempts = [];
    const calls = [];
    const tool = app.stubStorageImport(suffix => {
        const attempt = { ...Promise.withResolvers(), suffix };
        attempts.push(attempt);
        return attempt.promise;
    });
    const previous = globalThis.document;
    globalThis.document = {};
    t.after(() => { tool.restore(); globalThis.document = previous; });
    const pending = [tool.open(), tool.open()];
    assert.equal(attempts.length, 1);
    tool.leave();
    attempts[0].reject(new Error('网络中断'));
    await Promise.all(pending);
    const second = tool.open();
    assert.equal(attempts[1].suffix, '&retry=1');
    tool.leave();
    attempts[1].resolve({ createMediaManager() {
        calls.push('初始化');
        return () => calls.push('打开');
    } });
    await second;
    assert.deepEqual(calls, []);
    await Promise.all([tool.open(), tool.open()]);
    assert.deepEqual(calls, ['初始化', '打开']);
    await tool.open();
    assert.deepEqual(calls, ['初始化', '打开', '打开']);
    assert.equal(attempts.length, 2);
});

test('手机详情页仅在未缩放、无选区的可用纸边接管单指横拖', t => {
    const saved = globalThis.window;
    const turns = { hidden: false, querySelector: selector => selector };
    const target = { closest: () => null };
    const restore = app.stubPageTurns(turns, { spread: { contains: node => node === target } });
    globalThis.window = { innerWidth: 390, visualViewport: { scale: 1 } };
    t.after(() => { restore(); globalThis.window = saved; });
    const hit = (clientX, pointerType = 'touch', node = target) =>
        app.pageEdgeTurn({ pointerType, target: node, clientX, clientY: 400 });
    for (const x of [0, 15, 47, 195, 343, 375, 390]) assert.equal(hit(x), undefined);
    assert.equal(hit(16), '.detail-page-turn-prev:enabled');
    assert.equal(hit(344), '.detail-page-turn-next:enabled');
    assert.equal(hit(24, 'mouse'), undefined);
    assert.equal(hit(24, 'touch', {}), undefined);
    turns.hidden = true;
    assert.equal(hit(24), undefined);
    turns.hidden = false;
    window.visualViewport.scale = 1.5;
    assert.equal(hit(24), undefined);
    window.visualViewport.scale = 1;
    window.getSelection = () => ({ isCollapsed: false });
    assert.equal(hit(24), undefined);
    window.getSelection = () => null;
    for (const interactive of ['a,', 'button', 'textarea', 'pre,', 'video', '[contenteditable]']) {
        target.closest = selector => selector.includes(interactive);
        assert.equal(hit(24), undefined);
    }
});

test('详情页快捷栏按来源显示页码，末页不可越界，单页仍能回到页首', () => {
    for (const kind of ['place', 'trip', 'entry']) {
        const html = app.renderDetailPageTurns({ index: 8, total: 9, typeLabel: '地点', previous: { id: '8', key: '8', countryKey: 'CN' } }, kind);
        assert.match(html, /detail-page-turn-prev.*aria-keyshortcuts="ArrowLeft"/);
        assert.match(html, /class="detail-page-top" type="button" aria-label="回到页首，当前 09 \/ 9"/);
        assert.match(html, /detail-page-turn-next" type="button" disabled/);
    }
    const single = app.renderDetailPageTurns({ index: 0, total: 1 }, 'entry');
    assert.match(single, /回到页首，当前 01 \/ 1/);
    assert.equal(single.match(/ disabled/g).length, 2);
    assert.equal(app.renderDetailPageTurns(null, 'entry'), '');
});
