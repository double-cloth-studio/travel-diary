import { buildMediaGallery, getRecordMedia } from './media-gallery.js?v=2.1.159';
import { createRecycleManager } from './recycle-manager.js?v=2.1.159';
import { loadTravelData, loadTravelRecords } from './data.js?v=2.1.159';
import { createPasswordChangeDialog, createPasswordGate } from './record-password.js?v=2.1.159';
import { createDataTransfer } from './data-transfer.js?v=2.1.159';
import { createMediaManager } from './media-manager.js?v=2.1.159';
import { detectWriterCapability } from './writer-capability.js?v=2.1.159';
import { createRecordDeleteDialog } from './record-delete-dialog.js?v=2.1.159';
import { confirmFeedback, showFeedback } from './feedback-dialog.js?v=2.1.159';
import { prepareProfilePicture, uploadProfilePicture } from './profile-picture.js?v=2.1.159';
import { DEFAULT_OWNER_NAME, loadOwnerName, saveOwnerName } from './profile-owner.js?v=2.1.159';
import { createOwnerNameDialog } from './profile-owner-dialog.js?v=2.1.159';
import { createOperationProgress, downloadWithProgress, saveBlobDownload } from './operation-progress.js?v=2.1.159';
import { buildLedgerIndex, compareLedgerRecords, legacyRecordIds, resolveLedgerLocations, resolvePlace } from './ledger-index.mjs?v=2.1.159';
import { buildRecordSetSnapshot, deriveOverviewAnalytics } from './analytics.mjs?v=2.1.159';
import { buildFallbackTitle, escapeHtml } from './utils.js?v=2.1.159';
import { createMediaPreview, getMediaPreviewUrl, loadMediaPreview, releaseMediaPreview, saveMediaPreview, clearMediaPreviewCache, observeMediaVisibility, isMediaPreviewVisible, prefetchMediaPreview } from './media-preview.mjs?v=2.1.159';
import { loadOriginalImage, releaseOriginalImage, clearOriginalImageCache } from './media-original.mjs?v=2.1.159';
import { BOOK, bookPosition, sampleCover } from './book-model.mjs?v=2.1.159';
import { createCoverMotion, createCoverScene, createCoverView, holdCover, installBookDimensions, liftClasp, mountCoverPages, setBookSection } from './book-cover.mjs?v=2.1.159';
import { createBookmarkPress, prepareChapterTabs, updateChapterTabs } from './bookmarks.mjs?v=2.1.159';
import { createBookDrag, completesSwipe } from './book-drag.mjs?v=2.1.159';
import { createTurnPlayback } from './book-motion.mjs?v=2.1.159';
import { bindRibbon } from './book-ribbon.mjs?v=2.1.159';
import { createPaper, solvePaper } from './paper-model.mjs?v=2.1.159';
import { createClipFrames, createMobilePageCurlFrames, createStackFrames, createPageCurlFrames, getCurlDimensions, MOBILE_PAGE_PERSPECTIVE } from './page-curl.mjs?v=2.1.159';
import { mountVirtualPhotoSleeve } from './photo-sleeve-virtual.mjs?v=2.1.159';
import { enhanceCustomSelects } from './custom-select.js?v=2.1.159';
import { buildItineraryGroups, countDistinctVisits, getVisitKey } from './visits.mjs?v=2.1.159';
import {
    formatLocationText,
    getAdminAreaFilterLabel,
    isDomesticLocation
} from './location.mjs?v=2.1.159';
import {
    constrainPhotoViewerTranslate,
    getInitialPhotoScale as calculateInitialPhotoScale,
    getMaximumPhotoScale as calculateMaximumPhotoScale,
    getMinimumPhotoScale as calculateMinimumPhotoScale,
    getPhotoViewerBounds as calculatePhotoViewerBounds,
    getPhotoViewerRenderMetrics,
    getPhotoViewerZoomTranslate
} from './photo-viewer-transform.mjs?v=2.1.159';

const DEFAULT_LEDGER_SORT = 'desc';
const LEDGER_VIEW_STORAGE_KEY = 'travel-diary-ledger-view';
const LEDGER_SORT_OPTIONS = new Set(['desc', 'asc', 'location', 'area', 'title']);
const LEDGER_FILTER_DEFAULTS = {
    year: [],
    month: [],
    country: [],
    area: [],
    locality: [],
    visit: [],
    media: [],
    note: [],
    q: '',
    sort: DEFAULT_LEDGER_SORT
};
const PAGE_TURN_MS = 920;
const MOBILE_PAGE_TURN_MS = 760;
const PAGE_TURN_INTERRUPT_MS = 160;
const PAGE_TURN_ASSET_WAIT_MS = 2000;
const BOOK_COVER_TURN_MS = 1180;
const MOBILE_BOOK_COVER_OPEN_MS = 1040;
const MOBILE_BOOK_COVER_CLOSE_MS = 920;
const MOBILE_BOOK_COVER_PAINT_WAIT_MS = 240;
const SEARCH_UPDATE_DELAY_MS = 180;
const LEDGER_BLOCK_SIZE = 64;
const ledgerRowsByList = new WeakMap();
const ENTRY_PHOTO_PREVIEW_ROWS = 3;
const MOBILE_CONTEXT_PANEL_QUERY = '(max-width: 760px)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const DEFAULT_VIDEO_VOLUME = 0.85;
const VIDEO_PLAY_ICON_PATH = 'M8 5.5v13l10-6.5z';
const VIDEO_PAUSE_ICON_PATH = 'M7 5h4v14H7zm6 0h4v14h-4z';

const refs = {};
let openRecordEditor;
let openEditRecord;
let openDeleteRecord;
let openDataExport;
let openDataClear;
let openProfilePictureUpload;
let openOwnerNameChange;
let openPasswordChange;
let profilePictureCapability = null;
let profileOwnerName = DEFAULT_OWNER_NAME;
let ownerNameDialog;
let dataTransfer;
let openMediaManager;
let openRecycleManager;
let travelModel = null;
// 复用按日期遍历的序号。派生记录刷新后，旧页位随对象一起释放，不写回日记。
const recordOrder = new WeakMap();
let pendingRefresh = null;
let pendingFontStyles = null;
let activeRoute = null;
let lastLedgerView = 'notes';
let cancelTouchPress = null;
let mousePressPoint = null;
const bookmarkPress = createBookmarkPress({ mobile: isMobileLayout, reduced: prefersReducedMotion });
let ribbonBinding;
const bookDrag = createBookDrag();
let coverTurn = null;
let pageTurnCleanup = null;
let pageTurnInterrupt = null;
let pendingPageTurn = null;
let lastReadingHash = '#ledger';
let renderedPageHash = '';
let lastReadingScrollPosition = null;
let readingAnchor = null;
let readingResizeFrame = 0;
let indexPosition = null;
let albumPosition = null;
let pendingPageFocus = null;
let closedBookReadingContext = null;
let pendingEntryRetry = null;
let searchRouteTimer = null;
let isSearchComposing = false;
let isMobileContextPanelOpen = false;
let isMobileContextPageScrollLocked = false;
let mobileContextScrollY = 0;
let photoPreviewResizeTimer = null;
let photoPreviewLateResizeTimer = null;
let photoSleeveResizeObserver = null;
const pageMediaLoads = new WeakMap();
const pageMediaObservers = new WeakMap();
const pendingPhotoSleeves = new Map();
const photoSleeveMedia = new WeakMap();
let photoSleeveSequence = 0;
let disposePhotoSleeves = [];
const observedPhotoSleeves = new Set();
const PHOTO_ROTATION_ANIMATION_MS = 220;
const PHOTO_VIEWER_LOADING_DELAY_MS = 500;
let photoViewerState = null;
let photoViewerDialog = null;
let photoViewerTrigger = null;
let photoViewerShellWasInert = false;
let photoGestureState = createPhotoGestureState();
let photoRotationMotion = null;
let photoViewerFitFrame = null;
let photoViewerStageResizeObserver = null;
let photoViewerLoadingTimer = null;
let photoViewerRevealFrame = null;
const mediaFileSizeCache = new Map();

document.addEventListener('DOMContentLoaded', () => {
    void initApp();
});

function getRefreshKey() {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function clearMediaCaches() {
    mediaFileSizeCache.clear();
    clearMediaPreviewCache();
    clearOriginalImageCache();
}

async function loadJournal(cacheKey, signal) {
    const records = await loadTravelData(cacheKey, signal);
    return loadTravelRecords(records, cacheKey, signal);
}

async function refreshTravelModel(cacheKey, reloadOwner = false) {
    pendingRefresh?.abort();
    const controller = new AbortController();
    pendingRefresh = controller;
    try {
        const [hydrated, ownerName] = await Promise.all([
            loadJournal(cacheKey, controller.signal),
            reloadOwner ? loadOwnerName(cacheKey) : null
        ]);
        if (controller.signal.aborted) return false;
        travelModel = deriveTravelModel(hydrated);
        if (reloadOwner) profileOwnerName = ownerName;
        if (cacheKey) clearMediaCaches();
        renderedPageHash = '';
        return true;
    } catch (error) {
        // 连续写入后的刷新以最新请求为准，旧请求不能重绘页面或覆盖最新路由。
        if (controller.signal.aborted) return false;
        throw error;
    } finally {
        if (pendingRefresh === controller) pendingRefresh = null;
    }
}

async function refreshTransferredData() {
    if (await refreshTravelModel(getRefreshKey(), true)) syncRouteFromHash({ initial: true });
}

// 冷启动可能还在生成字集。先用系统字体显示纸面，字库到达后交给浏览器切换。
function loadJournalFonts(href) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    pendingFontStyles = new Promise(resolve => {
        link.onload = link.onerror = () => {
            link.onload = link.onerror = null;
            pendingFontStyles = null;
            resolve();
        };
    });
    document.head.append(link);
}

async function initApp() {
    loadJournalFonts(new URL('../.cache/fonts/diary-kai-core.css?v=2.1.159', import.meta.url));
    cacheRefs();
    installBookDimensions(document.documentElement, refs.spread?.parentElement, refs.spine);
    ribbonBinding = bindRibbon(refs.spread?.parentElement, {
        mobile: isMobileLayout, reduced: prefersReducedMotion, compact: isConstrainedDevice
    });
    bindGlobalEvents();
    syncProfilePictureImages(refs.spine);
    const recordDeleteDialog = createRecordDeleteDialog();
    const getRecords = () => travelModel?.records || [];
    // 阅读无需下载 Markdown 工具、草稿解析器和拼音字典。首次写作才建立两份独立草稿。
    let loadingEditor = false;
    async function prepareEditor(record) {
        if (loadingEditor) return;
        loadingEditor = true;
        const route = activeRoute;
        const trigger = document.activeElement;
        trigger?.setAttribute('aria-busy', 'true');
        refs.status.textContent = '正在打开日记编辑器…';
        try {
            const editor = await import('./record-editor.js?v=2.1.159');
            initializeEditors(editor);
        } catch (error) {
            throw new Error('日记编辑器加载失败，请检查网络后重试。', { cause: error });
        } finally {
            loadingEditor = false;
            trigger?.removeAttribute('aria-busy');
            refs.status.textContent = '';
        }
        if (route !== activeRoute) return;
        return record ? openEditRecord(record) : openRecordEditor();
    }
    openRecordEditor = openEditRecord = prepareEditor;

    function initializeEditors({ createRecordEditor }) {
        const handleRecordSaved = async (savedRecord, context = {}) => {
            if (!await refreshTravelModel(getRefreshKey())) return;
            if (context.mode === 'edit') {
                const updatedRecord = travelModel.records.find(record => record.desc_md === savedRecord.desc_md);
                window.location.hash = updatedRecord
                    ? serializeRoute({ name: 'entry', params: { id: updatedRecord.id } })
                    : (lastReadingHash || '#ledger');
            } else {
                window.location.hash = '#ledger';
            }
            syncRouteFromHash({ initial: true });
        };
        const openCreateEditor = createRecordEditor(handleRecordSaved, getRecords);
        const openUpdateEditor = createRecordEditor(handleRecordSaved, getRecords);
        const requestCreateAuthorization = createPasswordGate(
            capability => openCreateEditor(null, capability, true),
            {
                title: '新增记录验证',
                description: '输入 6 位数字密码后继续。',
                verifying: '正在验证并打开编辑器…',
                actionError: '无法打开编辑器，请重试。',
                beforePrompt: () => openCreateEditor.beforePrompt(),
            }
        );
        openRecordEditor = requestCreateAuthorization;
        const requestEditAuthorization = createPasswordGate((capability, record) => openUpdateEditor(record, capability, true), {
            title: '修改记录验证',
            description: '输入 6 位数字密码后修改这条旅行记录。',
            verifying: '正在验证并打开编辑器…',
            actionError: '无法打开修改窗口，请重试。',
            beforePrompt: record => openUpdateEditor.beforePrompt(record),
        });
        openEditRecord = requestEditAuthorization;
    }

    const requestDeleteAuthorization = createPasswordGate(async (capability, record) => {
        try {
            if (!record) throw new Error('要删除的旅行记录已失效，请重新打开后再试。');
            const result = await deleteTravelRecord(record, capability);
            recordDeleteDialog.showSuccess(record, result);
        } catch (error) {
            recordDeleteDialog.showError(error);
        }
    }, {
        title: '删除记录验证',
        description: '输入 6 位数字密码后，将这条记录移入回收站。',
        verifying: '正在验证并删除记录…',
        actionError: '删除记录失败，请重试。',
        beforePrompt: record => recordDeleteDialog.confirm(record)
    });
    refs.openEditRecord = record => openEditRecord(record);
    openDeleteRecord = requestDeleteAuthorization;
    refs.openDeleteRecord = openDeleteRecord;
    dataTransfer = createDataTransfer(refreshTransferredData, getRecords, {
        isDeleteActive: () => activeRoute?.name === 'preface' && activeRoute.params.panel === 'delete',
        onDeleteClose: () => {
            if (activeRoute?.name === 'preface' && activeRoute.params.panel === 'delete') {
                navigateTo('#preface', { replace: true, animate: false });
            }
        },
        onExportClose: () => {
            if (activeRoute?.name === 'preface' && activeRoute.params.panel === 'export') {
                navigateTo('#preface', { replace: true, animate: false });
            }
        }
    });
    openMediaManager = createMediaManager(async () => {
        if (await refreshTravelModel(getRefreshKey())) syncRouteFromHash({ initial: true });
    }, {
        isActive: () => activeRoute?.name === 'preface' && activeRoute.params.panel === 'media',
        onClose: () => {
            if (activeRoute?.name === 'preface' && activeRoute.params.panel === 'media') {
                navigateTo('#preface', { replace: true, animate: false });
            }
        }
    });
    openRecycleManager = createRecycleManager(async () => {
        resetProfilePicture();
        await refreshTransferredData();
    }, {
        isActive: () => activeRoute?.name === 'preface' && activeRoute.params.panel === 'recycle',
        onClose: () => {
            if (activeRoute?.name === 'preface' && activeRoute.params.panel === 'recycle') {
                navigateTo('#preface', { replace: true, animate: false });
            }
        }
    });
    const requestDataExportAuthorization = createPasswordGate(
        capability => dataTransfer.exportAll(`travel-diary-data-${getTodayDate()}.zip`, capability),
        {
            title: '导出数据验证',
            description: '输入 6 位数字密码后导出全部旅行数据和认证配置。',
            verifying: '正在验证并准备下载…',
            actionError: '无法导出全部数据，请重试。',
        }
    );
    openDataExport = requestDataExportAuthorization;
    openDataClear = createPasswordGate(async capability => {
        const result = await dataTransfer.clearAll(capability);
        resetProfilePicture();
        void showFeedback(
            result.refreshFailed
                ? '全部旅行数据已清空，但页面刷新失败。请手动刷新后查看。'
                : '所有旅行记录、正文、照片、视频、自定义头像和扉页署名均已清空，访问密码保持不变。',
            { label: '数据管理', title: '全部数据已清空' }
        );
    }, {
        title: '清空数据验证',
        description: '输入 6 位数字密码后，将全部旅行数据移入回收站。',
        verifying: '正在验证并清空数据…',
        actionError: '无法清空全部数据，请重试。',
        beforePrompt: () => confirmFeedback(
            '所有日记、正文、图片、视频、头像和署名将移入回收站，可以恢复。访问密码会保留。',
            {
                label: '危险操作',
                title: '确定清空全部数据？',
                cancelLabel: '暂不清空',
                confirmLabel: '继续验证'
            }
        )
    });
    openProfilePictureUpload = createPasswordGate(capability => {
        profilePictureCapability = capability;
        refs.profilePictureInput?.click();
    }, {
        title: '更换头像验证',
        description: '输入 6 位数字密码后选择新头像。',
        verifying: '正在验证并打开文件选择器…',
        actionError: '无法打开头像选择器，请重试。',
    });
    ownerNameDialog = createOwnerNameDialog();
    openOwnerNameChange = createPasswordGate(async capability => {
        try {
            const nextName = await ownerNameDialog.open(profileOwnerName);
            if (!nextName) return;
            profileOwnerName = await saveOwnerName(nextName, capability);
            refreshProfileOwnerName();
            document.querySelector('.preface-tools-panel [data-action="edit-owner-name"]')?.focus();
            void showFeedback('扉页署名已更新。', { label: '扉页署名', title: '署名更新成功' });
        } catch (error) {
            void showFeedback(error?.message || '署名保存失败，请重试。', {
                label: '扉页署名',
                title: '无法保存署名'
            });
        }
    }, {
        title: '修改署名验证',
        description: '输入 6 位数字密码后修改扉页署名。',
        verifying: '正在验证并准备修改署名…',
        actionError: '无法修改署名，请重试。',
    });
    const showPasswordChange = createPasswordChangeDialog(async () => {
        await showFeedback(
            '访问密码已安全更新，其他设备上的旧登录会话已失效。',
            { label: '访问安全', title: '密码修改成功' }
        );
    });
    openPasswordChange = createPasswordGate(capability => showPasswordChange(capability), {
        title: '修改密码验证',
        description: '请先输入当前的 6 位数字密码。',
        verifying: '正在验证当前密码…',
        actionError: '无法开始修改密码，请重试。',
    });
    const onCover = parseRoute().name === 'cover';
    renderLoading(onCover);

    try {
        const [ownerName, hydratedRecords] = await Promise.all([
            loadOwnerName(),
            loadJournal()
        ]);
        profileOwnerName = ownerName;
        travelModel = deriveTravelModel(hydratedRecords);
        refs.status.textContent = '';
        refs.closedBookCover.removeAttribute('aria-busy');
        // 资料加载期间已按封面时，沿用正常开书路径，并以最新的地址为准。
        syncRouteFromHash({ initial: !onCover || !activeRoute });
    } catch (error) {
        renderFatalError(error);
    }
}

function cacheRefs() {
    refs.shell = document.getElementById('appShell');
    refs.status = document.getElementById('journalStatus');
    refs.spine = document.querySelector('.journal-spine');
    refs.stage = document.getElementById('journalStage');
    refs.spread = document.getElementById('pageSpread');
    refs.pageTurns = document.getElementById('detailPageTurns');
    refs.leftPage = document.getElementById('leftPage');
    refs.rightPage = document.getElementById('rightPage');
    refs.closedBookCover = document.getElementById('closedBookCover');
    refs.profilePictureInput = document.getElementById('profilePictureInput');
    refs.profilePictureInput?.addEventListener('cancel', () => {
        profilePictureCapability = null;
    });
}

function refreshProfilePicture() {
    clearMediaCaches();
    syncProfilePictureImages(document, getRefreshKey());
}

function refreshProfileOwnerName() {
    renderedPageHash = '';
    if (activeRoute) renderRoute(activeRoute, { initial: true });
}

function resetProfilePicture() {
    clearMediaCaches();
    document.querySelectorAll('[data-profile-picture-image]').forEach((profilePicture) => {
        pageMediaObservers.get(profilePicture)?.();
        pageMediaLoads.delete(profilePicture);
        profilePicture.hidden = true;
        profilePicture.removeAttribute('src');
    });
}

function syncProfilePictureImages(root = document, cacheKey = '') {
    root.querySelectorAll?.('[data-profile-picture-image]').forEach((profilePicture) => {
        const source = profilePicture.dataset.src || 'data/profile/profile-picture.png';
        const profilePictureUrl = new URL(source, window.location.href);
        if (cacheKey) profilePictureUrl.searchParams.set('v', cacheKey);
        pageMediaObservers.get(profilePicture)?.();
        pageMediaLoads.delete(profilePicture);
        profilePicture.dataset.previewSource = source + profilePictureUrl.search;
        profilePicture.hidden = true;
        profilePicture.onload = () => {
            if (profilePicture.naturalWidth > 1 || profilePicture.naturalHeight > 1) {
                profilePicture.hidden = false;
            }
        };
        profilePicture.onerror = () => {
            profilePicture.hidden = true;
        };
        observePageMedia(profilePicture, profilePicture.parentElement, () => loadProfilePicture(profilePicture));
    });
}

function loadProfilePicture(image) {
    if (!pageMediaLoads.has(image)) {
        const ready = loadMediaPreview(image, image.dataset.previewSource, 'image', () => isMediaPreviewVisible(image.parentElement));
        pageMediaLoads.set(image, ready);
    }
    return pageMediaLoads.get(image);
}

function observePageMedia(image, target, load) {
    pageMediaObservers.get(image)?.();
    const stop = observeMediaVisibility(target, async () => {
        try { await load(); }
        catch (error) {
            if (error.name === 'AbortError' && image.isConnected && pageMediaObservers.get(image) === stop) {
                pageMediaLoads.delete(image);
                observePageMedia(image, target, load);
            }
        }
    });
    pageMediaObservers.set(image, stop);
}

async function handleProfilePictureSelection(input) {
    const [file] = input.files || [];
    const capability = profilePictureCapability;
    profilePictureCapability = null;
    input.value = '';
    if (!file) return;
    if (!capability) {
        void showFeedback('请先点击头像并完成密码验证。', {
            label: '个人头像',
            title: '需要验证密码'
        });
        return;
    }
    const trigger = document.activeElement;
    let failure;
    const profilePictureButtons = [...document.querySelectorAll('[data-action="upload-profile-picture"]')];
    profilePictureButtons.forEach((button) => {
        button.setAttribute('aria-busy', 'true');
        button.disabled = true;
    });
    const progress = createOperationProgress('更新个人头像');
    try {
        const picture = await prepareProfilePicture(file, message => {
            progress.throwIfCancelled();
            progress.phase(message);
        });
        progress.throwIfCancelled();
        progress.phase('正在上传头像…');
        await uploadProfilePicture(picture, capability,
            (loaded, total) => progress.update(loaded, total, '正在上传头像…'),
            () => {
                progress.setCancelable(false);
                progress.phase('头像上传完成，正在保存…');
            }, progress.signal);
        try { await saveMediaPreview('data/profile/profile-picture.png', await createMediaPreview(file, 'image')); }
        catch { /* 头像已保存，缓存失败可用批量命令补齐。 */ }
        refreshProfilePicture();
    } catch (error) {
        failure = error;
    } finally {
        // 更新结果由对话框播报，避免同一消息同时出现在进度浮层和对话框中。
        if (progress.signal.aborted) progress.fail(failure);
        else progress.remove();
        profilePictureButtons.forEach((button) => {
            button.removeAttribute('aria-busy');
            button.disabled = false;
        });
    }
    if (document.activeElement === document.body) {
        const button = profilePictureButtons.includes(trigger) ? trigger
            : profilePictureButtons.find(item => item.getClientRects().length && !item.closest('[inert]'));
        button?.focus({ preventScroll: true });
    }
    if (progress.signal.aborted) return;
    if (failure) {
        void showFeedback(failure.message || '头像处理失败，请换一张图片后重试。', {
            label: '个人头像',
            title: '无法使用这张图片'
        });
    } else {
        void showFeedback('新头像已保存。', { label: '个人头像', title: '头像更新成功' });
    }
}

function bindGlobalEvents() {
    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('error', handleMediaLoadError, true);
    document.addEventListener('keydown', handleDocumentKeydown);
    document.addEventListener('input', handleDocumentInput);
    document.addEventListener('change', handleDocumentChange);
    document.addEventListener('compositionstart', handleSearchCompositionStart);
    document.addEventListener('compositionend', handleSearchCompositionEnd);
    document.addEventListener('pointerdown', event => {
        // 点击已有选区时，部分浏览器在 click 后才清除它。仅记录坐标以区分单击和本次拖选。
        mousePressPoint = event.pointerType === 'mouse' ? { x: event.clientX, y: event.clientY } : null;
        bookDrag.reset();
        beginBookDrag(event);
        bookmarkPress.press(event);
        beginTouchPress(event);
    }, { capture: true, passive: true });
    document.addEventListener('pointerdown', handlePhotoPointerDown);
    document.addEventListener('pointermove', handlePhotoPointerMove);
    document.addEventListener('pointerup', handlePhotoPointerEnd);
    document.addEventListener('pointercancel', handlePhotoPointerEnd);
    document.addEventListener('lostpointercapture', handlePhotoPointerEnd);
    document.addEventListener('dblclick', handlePhotoDoubleClick);
    document.addEventListener('fullscreenchange', handlePhotoViewerFullscreenChange);
    window.addEventListener('hashchange', () => syncRouteFromHash());
    window.addEventListener('resize', handleViewportResize);
    document.addEventListener('onscrollend' in document ? 'scrollend' : 'scroll', rememberReadingAnchor, { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', scheduleSheetViewport);
    window.visualViewport?.addEventListener('scroll', scheduleSheetViewport, { passive: true });
    window.matchMedia(REDUCED_MOTION_QUERY).addEventListener('change', event => {
        if (event.matches) finishReadingMotion();
    });
    window.addEventListener('blur', handleReadingInterruption);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) handleReadingInterruption();
    });
}

function beginBookDrag(event) {
    if (!event.isPrimary || !travelModel || pageTurnCleanup || isMobileContextPanelOpen || photoViewerState
        || event.target.closest('dialog, [inert]')) return;
    const opening = activeRoute?.name === 'cover';
    const handle = event.target.closest(opening ? '#closedBookCover' : '.brand-lockup');
    if (!handle) return;
    const bounds = () => {
        if (opening) return handle.getBoundingClientRect();
        const book = refs.spread.getBoundingClientRect();
        return { left: book.left, top: book.top, height: book.height, width: book.width / (isMobileLayout() ? 1 : 2) };
    };
    bookDrag.press(event, opening ? -1 : 1, bounds, hand => {
        const hash = opening ? closedBookReadingContext?.hash || '#preface' : '#cover';
        previewBookTurn(hash, hand);
    });
}

// 拖动时先铺目标纸面，只有松手并确认越过书脊才写历史。取消不调用 history.back，以免跳出站点。
function previewBookTurn(hash, hand) {
    cancelTouchPress?.();
    if (prefersReducedMotion() || !refs.closedBookCover?.animate) {
        hand.wake = () => {
            if (hand.released && completesSwipe(hand)) navigateTo(hash);
        };
        return;
    }
    const origin = activeRoute;
    const context = closedBookReadingContext;
    const ledgerView = lastLedgerView;
    const route = canonicalizeLocationRoute(parseRoute(hash));
    const preview = {
        hand,
        settle(accepted) {
            hand.wake = null;
            if (accepted) {
                history.pushState(null, document.title, serializeRoute(route));
            } else {
                activeRoute = origin;
                lastLedgerView = ledgerView;
                closedBookReadingContext = context;
            }
        }
    };
    renderRoute(route, { preview });
}

// 部分触屏要到抬手时才匹配 :active。只补按住时的外观，让浏览器处理点击、滚动和缩放。
function beginTouchPress(event) {
    if (event.pointerType !== 'touch') return;
    cancelTouchPress?.();
    if (!event.isPrimary) return;
    const button = event.target.closest?.('button, a[href], [data-open-entry]');
    if (!button || button.matches(':disabled, [aria-disabled="true"], [data-media-drag]')) return;

    const { pointerId, clientX, clientY } = event;
    const controller = new AbortController();
    const options = { capture: true, passive: true, signal: controller.signal };
    // 从按下算起，为起手滚动留出判断时间。事件排队的时间也算在内，旧式时间戳回退到当前时刻。
    const start = Math.min(event.timeStamp, performance.now());
    let frame = requestAnimationFrame(show);
    function show(time) {
        if (time - start < 32) {
            frame = requestAnimationFrame(show);
            return;
        }
        frame = null;
        if (!button.isConnected || button.disabled || button.closest('[inert]')) finish();
        else button.setAttribute('data-touch-press', '');
    }
    function finish() {
        if (frame !== null) cancelAnimationFrame(frame);
        controller.abort();
        button.removeAttribute('data-touch-press');
        cancelTouchPress = null;
    }
    cancelTouchPress = finish;
    document.addEventListener('pointermove', move => {
        if (move.pointerId === pointerId && (Math.abs(move.clientX - clientX) > 8 || Math.abs(move.clientY - clientY) > 8)) finish();
    }, options);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'contextmenu', 'scroll']) {
        document.addEventListener(type, finish, options);
    }
}

function handleReadingInterruption() {
    resetPhotoGestures();
    finishReadingMotion();
}

function finishReadingMotion() {
    bookDrag.cancel();
    cancelTouchPress?.();
    // 保留已选中的路由与旋转角度。只清理阅读动效，不打断编辑、播放或进度反馈。
    if (pageTurnCleanup || pendingPageTurn) clearPageTurn();
    bookmarkPress.stop();
    ribbonBinding?.stop();
    const thumb = refs.leftPage?.querySelector?.('.ledger-view-thumb');
    thumb?.getAnimations?.().forEach(animation => animation.cancel());
    stopPhotoRotation();
    cancelPhotoHandoff(photoViewerState?.view);
}

function parseRoute(hash = window.location.hash) {
    const source = (hash || '#cover').replace(/^#/, '');
    const queryIndex = source.indexOf('?');
    const routeName = queryIndex < 0 ? source : source.slice(0, queryIndex);
    const query = queryIndex < 0 ? '' : source.slice(queryIndex + 1);
    const params = new URLSearchParams(query);

    switch (routeName || 'cover') {
        case 'cover':
            return { name: 'cover', params: {}, valid: true };
        case 'preface':
            return { name: 'preface', params: ['recycle', 'media', 'delete', 'export'].includes(params.get('panel')) ? { panel: params.get('panel') } : {}, valid: true };
        case 'ledger':
            return {
                name: 'ledger',
                params: {
                    year: normalizeFilterValues(params.getAll('year')),
                    month: normalizeMonth(params.getAll('month')),
                    country: normalizeFilterValues(params.getAll('country')),
                    area: normalizeFilterValues(params.getAll('area').length ? params.getAll('area') : params.getAll('province')),
                    locality: normalizeFilterValues(params.getAll('locality').length ? params.getAll('locality') : params.getAll('city')),
                    visit: normalizeVisit(params.getAll('visit')),
                    media: normalizeMedia(params.getAll('media')),
                    note: normalizeNote(params.getAll('note')),
                    q: (params.get('q') || '').trim(),
                    view: ['notes', 'trips'].includes(params.get('view')) ? params.get('view') : getRememberedLedgerView(),
                    sort: normalizeLedgerSort(params.get('sort'))
                },
                valid: true
            };
        case 'archive':
            return {
                name: 'archive',
                params: {
                    q: (params.get('q') || '').trim()
                },
                valid: true
            };
        case 'place':
            return {
                name: 'place',
                params: {
                    country: params.get('country') || '',
                    area: params.get('area') || params.get('province') || '',
                    locality: params.get('locality') || params.get('city') || ''
                },
                valid: true
            };
        case 'trip':
            return { name: 'trip', params: { id: params.get('id') || '' }, valid: true };
        case 'entry':
            return {
                name: 'entry',
                params: {
                    id: params.get('id') || '',
                    ...(['recycle', 'media', 'delete', 'export'].includes(params.get('from')) ? { from: params.get('from') } : {})
                },
                valid: true
            };
        case 'photos':
            return {
                name: 'photos',
                params: params.has('id') ? {
                    id: params.get('id') || ''
                } : params.has('trip') ? {
                    trip: params.get('trip') || ''
                } : params.get('all') === '1' ? {
                    all: true
                } : {
                    country: params.get('country') || '',
                    area: params.get('area') || params.get('province') || '',
                    locality: params.get('locality') || params.get('city') || ''
                },
                valid: true
            };
        default:
            return { name: 'cover', params: {}, valid: false };
    }
}

function serializeRoute(route) {
    if (!route) {
        return '#cover';
    }

    const params = new URLSearchParams();

    switch (route.name) {
        case 'cover':
            return '#cover';
        case 'preface':
            return ['recycle', 'media', 'delete', 'export'].includes(route.params?.panel) ? `#preface?panel=${route.params.panel}` : '#preface';
        case 'ledger':
            {
                const ledgerParams = normalizeLedgerParams(route.params);
                appendLedgerFilterParams(params, 'year', ledgerParams.year);
                appendLedgerFilterParams(params, 'month', ledgerParams.month);
                appendLedgerFilterParams(params, 'country', ledgerParams.country);
                appendLedgerFilterParams(params, 'area', ledgerParams.area);
                appendLedgerFilterParams(params, 'locality', ledgerParams.locality);
                appendLedgerFilterParams(params, 'visit', ledgerParams.visit);
                appendLedgerFilterParams(params, 'media', ledgerParams.media);
                appendLedgerFilterParams(params, 'note', ledgerParams.note);
                if (ledgerParams.q) params.set('q', ledgerParams.q);
                params.set('view', ledgerParams.view);
                if (ledgerParams.sort !== DEFAULT_LEDGER_SORT) params.set('sort', ledgerParams.sort);
            }
            break;
        case 'archive':
            if (route.params.q) params.set('q', route.params.q);
            break;
        case 'place':
            if (route.params.country) params.set('country', route.params.country);
            if (route.params.area) params.set('area', route.params.area);
            if (route.params.locality) params.set('locality', route.params.locality);
            break;
        case 'trip':
            if (route.params.id) params.set('id', route.params.id);
            break;
        case 'entry':
            if (route.params.id) params.set('id', route.params.id);
            if (['recycle', 'media', 'delete', 'export'].includes(route.params.from)) params.set('from', route.params.from);
            break;
        case 'photos':
            if (route.params.id) params.set('id', route.params.id);
            else if (route.params.trip) params.set('trip', route.params.trip);
            else if (route.params.all) params.set('all', '1');
            else {
                if (route.params.country) params.set('country', route.params.country);
                if (route.params.area) params.set('area', route.params.area);
                if (route.params.locality) params.set('locality', route.params.locality);
            }
            return `#photos${params.toString() ? `?${params}` : ''}`;
        default:
            return '#cover';
    }
    // 一张日记卡片会生成多种链接，集中编码一次，尤其避免重复处理较长的地点参数。
    const query = params.toString();
    return query ? `#${route.name}?${query}` : `#${route.name}`;
}

function appendLedgerFilterParams(params, key, values) {
    values.forEach(value => params.append(key, value));
}

function syncRouteFromHash(options = {}) {
    bookDrag.cancel();
    if (coverTurn?.held) clearPageTurn();
    clearSearchRouteTimer();
    isSearchComposing = false;
    if (!travelModel) return;

    const parsed = canonicalizeLocationRoute(parseRoute(window.location.hash));
    const normalizedHash = serializeRoute(parsed);

    if (!parsed.valid || !window.location.hash || normalizedHash !== window.location.hash || hasLegacyLocationQuery(window.location.hash)) {
        history.replaceState(null, document.title, normalizedHash);
    }

    const recycleActive = parsed.name === 'preface' && parsed.params.panel === 'recycle';
    const mediaActive = parsed.name === 'preface' && parsed.params.panel === 'media';
    const deleteActive = parsed.name === 'preface' && parsed.params.panel === 'delete';
    const exportActive = parsed.name === 'preface' && parsed.params.panel === 'export';
    if (!recycleActive) openRecycleManager?.suspend();
    if (!mediaActive) openMediaManager?.suspend();
    if (!deleteActive) dataTransfer?.suspendRecordDelete();
    if (!exportActive) dataTransfer?.suspendRecordExport();
    renderRoute(parsed, options);
    if (recycleActive) void openRecycleManager?.();
    if (mediaActive) void openMediaManager?.();
    if (deleteActive) void dataTransfer?.chooseRecordDelete();
    if (exportActive) void dataTransfer?.chooseRecordExport();
}

function navigateTo(route, options = {}) {
    clearSearchRouteTimer();
    const nextHash = typeof route === 'string' ? route : serializeRoute(route);
    // 章节链接可能省略目录视图。静止或移动中都不重复入栈，筛选更新仍能显式替换当前页。
    if (activeRoute && !options.replace && options.animate !== false
        && serializeRoute(parseRoute(nextHash)) === window.location.hash) return;

    if (options.replace) {
        history.replaceState(null, document.title, nextHash);
    } else {
        history.pushState(null, document.title, nextHash);
    }

    syncRouteFromHash(options);
}

function showSurface(route, position) {
    refs.shell.dataset.route = route.name;
    document.body.dataset.route = route.name;
    readingAnchor = null;
    updateChapterTabs(refs.spine, route, position);
    setBookSection(refs.spread?.parentElement, position);
    ribbonBinding?.show(position, route.name !== 'cover');
}

function renderRoute(route, options = {}) {
    cancelTouchPress?.();
    pendingEntryRetry?.abort();
    pendingEntryRetry = null;
    if (photoViewerState) closePhotoViewerDialog();
    const previousRoute = activeRoute;
    const targetHash = serializeRoute(route);
    // 落稳前又选回正在显示的页面时，撤回候选页即可，避免把同一张纸再翻一次。
    if (pendingPageTurn && options.animate !== false && targetHash === renderedPageHash) {
        pendingPageTurn = null;
        activeRoute = route;
        if (pendingPageFocus) pendingPageFocus.route = route;
        return;
    }
    const fromIndex = ['ledger', 'archive'].includes(previousRoute?.name);
    const fromDetail = ['trip', 'place'].includes(previousRoute?.name);
    const toDetail = ['trip', 'place'].includes(route.name);
    if (fromIndex && toDetail) {
        indexPosition = captureReadingPosition();
    } else if (toDetail && !fromDetail && previousRoute?.name !== 'cover'
        && targetHash !== lastReadingHash && targetHash !== albumPosition?.hash) {
        indexPosition = null;
    }
    if (route.name === 'photos' && previousRoute && previousRoute.name !== 'cover' && previousRoute.name !== 'photos') {
        albumPosition = captureReadingPosition();
    }
    const returnPosition = fromDetail && targetHash === indexPosition?.hash ? indexPosition
        : previousRoute?.name === 'photos' && targetHash === albumPosition?.hash ? albumPosition : null;
    const shouldRestoreReadingScroll = isReturningToReadingBackground(previousRoute, route);
    if (route.name === 'cover' && previousRoute?.name !== 'cover'
        && renderedPageHash && renderedPageHash !== '#cover') {
        // 合书位置独立于详情页的返回目录，避免覆盖原有阅读上下文。
        closedBookReadingContext = captureReadingPosition();
    }
    const reopeningPosition = previousRoute?.name === 'cover'
        && targetHash === closedBookReadingContext?.hash
        ? closedBookReadingContext : null;
    activeRoute = route;
    if (route.name === 'ledger') rememberLedgerView(route.params.view);

    // 弹窗路由切换沿用当前扉页，保留滚动、折叠模块和移动端工具箱状态。
    if (route.name === 'preface' && previousRoute?.name === 'preface'
        && renderedPageHash === serializeRoute(previousRoute)
        && previousRoute.params.panel !== route.params.panel) {
        renderedPageHash = targetHash;
        restoreFocus(options);
        return;
    }

    if (shouldRestoreReadingScroll && renderedPageHash === serializeRoute(route)) {
        clearPageTurn();
        restoreReadingScrollPosition();
        restoreFocus(options);
        return;
    }
    const isSameChapter = previousRoute?.name === route.name
        && ['cover', 'preface', 'ledger', 'archive'].includes(route.name);
    const crossesCover = previousRoute && (previousRoute.name === 'cover' || route.name === 'cover')
        && previousRoute.name !== route.name;
    const position = physicalPosition(route);
    const render = () => {
        // 写入新纸面后再滚动会立即触发布局。夹层锁定时，解锁仍可能带回旧位置。
        const resetMobileScroll = !isSameChapter && !options.initial && isMobileLayout()
            && (isMobileContextPageScrollLocked || window.scrollY !== 0);
        showSurface(route, position);
        switch (route.name) {
            case 'cover':
                renderCover();
                break;
            case 'preface':
                renderPreface();
                break;
            case 'ledger':
                renderLedger(route.params, options);
                break;
            case 'archive':
                renderArchive(route.params, options);
                break;
            case 'place':
                renderPlace(route.params);
                break;
            case 'trip':
                renderTrip(route.params);
                break;
            case 'entry':
                renderEntryRoute(route.params);
                break;
            case 'photos':
                renderEntryPhotosRoute(route.params);
                break;
            default:
                renderCover();
        }
        renderedPageHash = targetHash;
        if (shouldRestoreReadingScroll) {
            restoreReadingScrollPosition();
        } else if (reopeningPosition || returnPosition) {
            restoreReadingScrollPosition(reopeningPosition || returnPosition);
        } else if (resetMobileScroll) {
            window.scrollTo({ top: 0, behavior: 'instant' });
        }
        if (!isSameChapter && !options.initial && !options.focusId && !route.params?.panel && !crossesCover) {
            const position = shouldRestoreReadingScroll ? lastReadingScrollPosition : returnPosition;
            pendingPageFocus = { route, anchor: position?.anchor };
        }
        restoreFocus(options);
    };
    const shouldAnimate = options.animate !== false && !options.initial && !isSameChapter;
    if (crossesCover && shouldAnimate) {
        const closing = route.name === 'cover';
        const readingHash = closing ? renderedPageHash : targetHash;
        renderWithBookCover(render, closing ? 'closing' : 'opening',
            closing ? physicalPosition(parseRoute(readingHash)) : position, readingHash, options.preview);
        return;
    }
    renderWithPageTurn(render, {
        animate: shouldAnimate,
        position,
        direction: options.direction || getTurnDirection(renderedPageHash ? parseRoute(renderedPageHash) : previousRoute, route)
    });
}

function deriveTravelModel(records) {
    const legacyIds = legacyRecordIds(records);
    const chronological = records.map((record, index) => ({ record, index }))
        .sort((a, b) => (a.record.date || '').localeCompare(b.record.date || ''));
    const firstVisitsByLocation = new Map();
    const enhancedAsc = chronological.map(({ record, index }) => {
        const id = record.record_id || legacyIds[index];
        const year = (record.date || '').slice(0, 4) || '未知';
        const month = (record.date || '').slice(5, 7) || '';
        const locationKey = record.locationKey || [record.countryKey || record.country, record.adminArea, record.locality].filter(Boolean).join('|');
        const visitKey = getVisitKey({ ...record, id });
        const firstVisitKey = firstVisitsByLocation.get(locationKey);
        const isRepeated = Boolean(firstVisitKey && firstVisitKey !== visitKey);
        if (!firstVisitKey) {
            firstVisitsByLocation.set(locationKey, visitKey);
        }

        return {
            ...record,
            id,
            year,
            month,
            locationKey,
            visitKey,
            isRepeated,
            title: record.descTitle || buildFallbackTitle(record)
        };
    });
    const itineraryGroups = buildItineraryGroups(enhancedAsc);
    const recordsByTrip = new Map();
    const enhanced = new Array(records.length);
    const recordsById = new Map();
    enhancedAsc.forEach((record, index) => {
        const tripGroup = itineraryGroups.get(record.visitKey);
        const entry = {
            ...record,
            tripRecordCount: tripGroup?.count || 0,
            tripGroupLabel: tripGroup?.label || ''
        };
        if (!recordsByTrip.has(record.visitKey)) recordsByTrip.set(record.visitKey, []);
        recordsByTrip.get(record.visitKey).push(entry);
        enhanced[chronological[index].index] = entry;
        recordOrder.set(entry, index);
        recordsById.set(entry.id, entry);
    });
    legacyIds.forEach((id, index) => {
        if (!recordsById.has(id)) recordsById.set(id, enhanced[index]);
    });
    const recordsDesc = [...enhanced].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const firstDate = enhancedAsc.find(record => record.date)?.date || '';
    const todayDate = getTodayDate();
    const dateRangeLabel = formatDateRange(firstDate, todayDate, 'day');
    const latestRecord = recordsDesc[0] || null;
    const ledger = buildLedgerIndex(enhanced);
    const snapshot = buildRecordSetSnapshot(enhanced);

    return {
        records: enhanced,
        recordsDesc,
        recordsById,
        recordsByTrip,
        years: ledger.yearStats.map(item => item.year),
        dateRangeLabel: latestRecord?.date > todayDate ? formatDateRange(firstDate, latestRecord.date, 'day') : dateRangeLabel,
        ...ledger,
        overviewAnalytics: deriveOverviewAnalytics(enhanced, todayDate),
        stats: {
            total: enhanced.length,
            photos: snapshot.photoCount,
            videos: snapshot.videoCount,
            countries: ledger.countries.length,
            adminAreas: ledger.countries.reduce((sum, country) => sum + country.adminAreas.length, 0),
            localities: snapshot.localityCount
        },
        latestRecord
    };
}

function physicalPosition(route) {
    const name = route?.name;
    const params = route?.params || {};
    if (name === 'photos' && params.all) return bookPosition(name, 1, 2);
    if (name === 'place') {
        const level = params.locality ? 2 : params.area ? 1 : 0;
        return bookPosition(name, level, 3);
    }
    const record = name === 'trip' ? travelModel?.recordsByTrip?.get(params.id)?.[0]
        : travelModel?.recordsById?.get(params.id);
    return bookPosition(name, recordOrder.get(record), travelModel?.records?.length);
}

function renderCover() {
    // 首页只保留合上的实体封面；真实书页在翻开后才进入可访问树。
    setPages('', '');
}

function renderPreface() {
    setPages(`
        <article class="preface-profile-page" aria-labelledby="prefaceTitle">
            <header class="preface-heading">
                <h1 id="prefaceTitle">扉页</h1>
                ${renderMobileContextToggle('打开日记工具箱')}
                <p>Travel far enough, you meet yourself.</p>
            </header>

            <section class="preface-identity-sheet" aria-label="日记主人与旅程概况">
                <div class="preface-sheet-kicker" aria-hidden="true">
                    <span>TRAVEL DIARY</span>
                    <span>PERSONAL EDITION</span>
                </div>

                <div class="preface-profile-composition">
                    <div class="preface-portrait">
                        <span class="preface-portrait-fallback" aria-hidden="true">旅</span>
                        <img data-profile-picture-image data-src="data/profile/profile-picture.png" alt="日记主人的头像" hidden>
                        <span class="preface-photo-corner preface-photo-corner-left" aria-hidden="true"></span>
                        <span class="preface-photo-corner preface-photo-corner-right" aria-hidden="true"></span>
                    </div>

                    <div class="preface-owner-copy">
                        <p class="preface-owner-index">No.007</p>
                        <div class="preface-owner-plaque">
                            <span>TRAVEL DIARY OWNER</span>
                            <strong>${escapeHtml(profileOwnerName)}</strong>
                        </div>
                    </div>
                </div>

                <div class="preface-inscription">
                    <blockquote class="preface-signature">且将新火试新茶，<br>诗酒趁年华</blockquote>
                    <span class="preface-seal" aria-hidden="true">
                        <svg class="preface-seal-art" viewBox="0 0 100 100" focusable="false">
                            <defs>
                                <path id="prefaceSealTextRing" d="M14 50a36 36 0 1 1 72 0a36 36 0 1 1-72 0"/>
                            </defs>
                            <g fill="none" stroke="currentColor">
                                <circle cx="50" cy="50" r="47" stroke-width="1.6" opacity=".68"/>
                                <circle cx="50" cy="50" r="47" stroke-width="2.4" stroke-dasharray="39 3 13 1 7 2 19 6 4 2" opacity=".6"/>
                                <circle cx="50" cy="50" r="30" stroke-width="1.1" opacity=".82"/>
                                <path d="M20 75q9 11 22 13m16 0q13-2 22-13" stroke-width="1.5"/>
                                <path d="m50 85 3 4-3 4-3-4Z" fill="currentColor"/>
                            </g>
                            <text><textPath href="#prefaceSealTextRing" startOffset="25%" text-anchor="middle">MEMORY · ARCHIVE</textPath></text>
                            <g transform="translate(34 34)" fill="none" stroke="currentColor" stroke-width="1.2">
                                <path d="M16 2 19 13 30 16 19 19 16 30 13 19 2 16 13 13Z"/>
                                <path d="m16 2 0 11 3 3 11 0M16 30V19l-3-3H2"/>
                                <circle cx="16" cy="16" r="3"/>
                            </g>
                        </svg>
                    </span>
                </div>

                <div class="preface-route-rule" aria-hidden="true"><span></span><i></i><span></span></div>

                <dl class="preface-facts" aria-label="日记概况">
                    <div><dt>${travelModel.stats.total}</dt><dd>篇日记</dd></div>
                    <div><dt>${travelModel.stats.localities}</dt><dd>个目的地</dd></div>
                    <div><dt>${travelModel.stats.photos}</dt><dd>张图片</dd></div>
                    <div><dt>${travelModel.stats.videos}</dt><dd>个视频</dd></div>
                </dl>
            </section>
        </article>
    `, `
        ${renderContextPanelHeading('扉页', '日记工具箱')}

        <details class="preface-tool-section" open aria-labelledby="prefaceOrganizeTitle">
            <summary class="preface-module-heading"><h3 id="prefaceOrganizeTitle">日记资料管理</h3></summary>
            <div class="preface-module-content">
                <div class="preface-writing-actions">
                    <p class="preface-writing-note">把新的旅途，写进下一篇日记。</p>
                    <button class="paper-button preface-write-entry" type="button" data-action="add-record">
                        新增旅行日记
                    </button>
                </div>
                <div class="preface-utility-actions preface-profile-actions" role="group" aria-labelledby="prefaceProfileLabel">
                    <span class="preface-profile-label" id="prefaceProfileLabel">扉页资料</span>
                    <button class="preface-tool-command" type="button" data-action="upload-profile-picture">更改头像</button>
                    <button class="preface-tool-command" type="button" data-action="edit-owner-name">修改署名</button>
                    <span class="preface-utility-end">
                        <span id="prefaceDeleteHint">所选日记将移入回收站</span>
                        <button class="preface-button preface-button-danger" type="button" aria-describedby="prefaceDeleteHint" data-action="delete-records">批量删除日记</button>
                    </span>
                </div>
            </div>
        </details>

        <details class="preface-tool-section" open aria-labelledby="prefaceDataTitle">
            <summary class="preface-module-heading"><h3 id="prefaceDataTitle">备份与恢复</h3></summary>
            <div class="preface-module-content">
                <div class="preface-backup-group" role="group" aria-labelledby="prefaceExportTitle">
                    <h4 id="prefaceExportTitle">导出 · 保存备份到本机</h4>
                    <div class="preface-tool-choices">
                        <button class="preface-tool-command" type="button" data-action="export-records">
                            <span class="preface-command-title">导出部分记录</span>
                            <span class="preface-command-description">选择日记及其附件，适合增量备份。</span>
                        </button>
                        <button class="preface-tool-command" type="button" data-action="export-all-data">
                            <span class="preface-command-title">导出全部数据</span>
                            <span class="preface-command-description">备份日记、附件、个人资料和密码配置。</span>
                        </button>
                    </div>
                </div>
                <div class="preface-backup-group" role="group" aria-labelledby="prefaceImportTitle">
                    <h4 id="prefaceImportTitle">导入 · 使用已有备份</h4>
                    <div class="preface-tool-choices">
                        <button class="preface-tool-command" type="button" data-action="import-records">
                            <span class="preface-command-title">导入部分记录<span class="preface-command-kind">合并</span></span>
                            <span class="preface-command-description">导入所选日记内容，其他日记、资料和密码不变。</span>
                        </button>
                        <button class="preface-tool-command" type="button" data-action="import-all-data">
                            <span class="preface-command-title">导入全部数据<span class="preface-command-kind">替换</span></span>
                            <span class="preface-command-description">用完整备份替换当前数据，密码也恢复为备份时的密码。</span>
                        </button>
                    </div>
                </div>
                <p class="archive-data-status preface-transfer-status" data-data-transfer-status role="status" aria-live="polite"></p>
            </div>
        </details>

        <details class="preface-tool-section" open aria-labelledby="prefaceManageTitle">
            <summary class="preface-module-heading"><h3 id="prefaceManageTitle">数据管理</h3></summary>
            <div class="preface-module-content">
                <div class="preface-management-actions">
                    <button class="preface-tool-command" type="button" data-action="media-health" aria-labelledby="prefaceMediaLabel" aria-describedby="prefaceMediaNote">
                        <span class="preface-command-title" id="prefaceMediaLabel">媒体整理</span>
                        <span class="preface-command-description" id="prefaceMediaNote">检查并整理未引用附件</span>
                    </button>
                    <button class="preface-tool-command" type="button" data-action="recycle-bin" aria-labelledby="prefaceRecycleLabel" aria-describedby="prefaceRecycleNote">
                        <span class="preface-command-title" id="prefaceRecycleLabel">回收站</span>
                        <span class="preface-command-description" id="prefaceRecycleNote">恢复或永久删除已移除内容</span>
                    </button>
                </div>
                <div class="preface-utility-actions preface-data-actions">
                    <div class="preface-password-actions" role="group" aria-label="访问密码">
                        <button class="preface-button" type="button" data-action="change-password">修改访问密码</button>
                        <button class="password-reset-help" type="button" data-action="password-reset-help" aria-haspopup="dialog" aria-label="忘记密码？查看重置方法" title="忘记密码？查看重置方法">
                            <svg class="password-reset-help-mark" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                                <circle cx="8" cy="8" r="6.25"/>
                                <path d="M6.5 6a1.5 1.5 0 0 1 3 .15c0 1.1-1.5 1.25-1.5 2.35M8 10.75h.01"/>
                            </svg>
                        </button>
                    </div>
                    <span class="preface-utility-end">
                        <span id="prefaceResetHint">日记与个人资料将移入回收站，保留访问密码</span>
                        <button class="preface-button preface-button-danger" type="button" aria-describedby="prefaceResetHint" data-action="clear-all-data">清空全部数据</button>
                    </span>
                </div>
            </div>
        </details>
    `, 'dossier-page context-panel preface-tools-panel');
}

function renderRecordPaperclip(dateChip) {
    return `<span class="clipped-date">
            <span class="record-paperclip record-paperclip-back" aria-hidden="true"></span>
            ${dateChip}
            <span class="record-paperclip record-paperclip-front" aria-hidden="true"></span>
        </span>`;
}

function getYearBookmarksScrollLeft() {
    return refs.leftPage?.querySelector?.('.year-bookmarks')?.scrollLeft || 0;
}

// 横向位置不能被 cloneNode 复制。等整组纸带挂载后再写入，避免逐条纸带触发布局。
function restoreYearBookmarks(scope, yearBookmarksScrollLeft) {
    if (!yearBookmarksScrollLeft) return;
    scope.querySelectorAll('.year-bookmarks').forEach(yearBookmarks => {
        yearBookmarks.scrollLeft = yearBookmarksScrollLeft;
    });
}

function renderLedger(params = {}, options = {}) {
    const ledgerParams = normalizeLedgerParams(params);
    const viewSwitch = refs.leftPage?.querySelector('.ledger-view-switch');
    const previousView = viewSwitch?.dataset.view;
    const yearBookmarksScrollLeft = getYearBookmarksScrollLeft();
    const filtered = getLedgerRecords(ledgerParams);
    const trips = ledgerParams.view === 'trips' ? getLedgerTrips(filtered) : [];
    const resultLabel = ledgerParams.view === 'trips'
        ? `${hasActiveLedgerFilter(ledgerParams) ? '匹配行程' : '全部行程'} · ${trips.length} 次`
        : createLedgerResultLabel(filtered.length, ledgerParams);
    const snapshot = buildRecordSetSnapshot(ledgerParams.view === 'trips' ? trips.flatMap(trip => trip.tripRecords) : filtered);

    const renderList = () => filtered.length
        ? (ledgerParams.view === 'trips' ? renderLedgerGroups(trips, ledgerParams, renderLedgerTripEntry, '次') : renderLedgerGroups(filtered, ledgerParams))
        : (travelModel.records.length ? renderNoResultsState('ledger') : renderEmptyArchiveState());
    const list = options.updateLedgerList && refs.leftPage?.querySelector('#ledgerList');
    const previous = list && ledgerRowsByList.get(list);
    if (previous && viewSwitch) {
        // 排序还会改变分组标题。其余条件若命中相同的有序记录，保留原有链接和浏览器已量过的行高。
        if (previousView !== ledgerParams.view || previous.sort !== ledgerParams.sort
            || previous.rows.length !== filtered.length || filtered.some((record, index) => record !== previous.rows[index])) {
            list.innerHTML = renderList();
        }
        viewSwitch.dataset.view = ledgerParams.view;
        viewSwitch.querySelectorAll('[data-ledger-view]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.ledgerView === ledgerParams.view));
        });
        syncLedgerFilterState(ledgerParams);
        const search = refs.leftPage.querySelector('#ledgerSearch');
        if (search !== document.activeElement && search.value.trim() !== ledgerParams.q) search.value = ledgerParams.q;
        refs.leftPage.querySelector('.search-clear').hidden = !search.value;
        refs.rightPage.querySelector('.index-dashboard').outerHTML = renderLedgerSnapshot(snapshot, resultLabel).trim();
        refs.rightPage.querySelector('.index-reset').disabled = !hasActiveLedgerFilter(ledgerParams) && ledgerParams.sort === DEFAULT_LEDGER_SORT;
    } else {
        setPages(`
            <div class="ledger-page">
                <header class="page-head ledger-page-head">
                    <h1>日记目录</h1>
                    <p>出发，到新的爱与喧闹中去！</p>
                </header>
                <section class="ledger-catalog-tools" aria-label="查找与浏览日记">
                    ${renderLedgerControls(ledgerParams, 'ledgerSearch')}
                    <div class="ledger-view-switch" data-view="${ledgerParams.view}" role="group" aria-label="目录查看方式">
                        <span class="ledger-view-thumb" aria-hidden="true"></span>
                        ${[['notes', '按笔记'], ['trips', '按行程']].map(([view, label]) => `<button class="ledger-view-option" id="ledger-view-${view}" type="button" data-ledger-view="${view}" aria-pressed="${ledgerParams.view === view}">${label}</button>`).join('')}
                    </div>
                    <div class="ledger-browse-row">
                        <nav class="ledger-year-nav" aria-label="按年份浏览日记">
                            <span class="ledger-year-label">按年份</span>
                            <div class="year-bookmarks">
                                <div class="year-bookmark-buttons">
                                    ${yearToggleButton('全部', 'all', ledgerParams.year)}
                                    ${[...travelModel.years].sort((a, b) => a.localeCompare(b)).map(year => yearToggleButton(year, year, ledgerParams.year)).join('')}
                                </div>
                            </div>
                        </nav>
                    </div>
                </section>
                <div class="timeline-list" id="ledgerList">
                    ${renderList()}
                </div>
            </div>
        `, `
                ${renderLedgerContextPanel(snapshot, resultLabel, ledgerParams)}
        `, 'map-pocket context-panel', {
            preserveRightScroll: options.preserveRightScroll,
            keepContextPanelOpen: options.keepContextPanelOpen
        });
    }
    if (refs.status) refs.status.textContent = resultLabel;
    const renderedList = refs.leftPage?.querySelector('#ledgerList');
    if (renderedList) ledgerRowsByList.set(renderedList, { rows: filtered, sort: ledgerParams.sort });

    if (previousView && previousView !== ledgerParams.view && !prefersReducedMotion()) {
        refs.leftPage.querySelector('.ledger-view-thumb')?.animate?.([
            { transform: `translateX(${previousView === 'trips' ? '100%' : '0'})` },
            { transform: 'translateX(50%) scaleX(.97)', offset: .5 },
            { transform: `translateX(${ledgerParams.view === 'trips' ? '100%' : '0'})` }
        ], { duration: 230, easing: 'cubic-bezier(.3,.68,.22,1)' });
    }

    restoreYearBookmarks(refs.leftPage, yearBookmarksScrollLeft);
}

function renderLedgerContextPanel(snapshot, resultLabel, ledgerParams) {
    return `
        <div class="ledger-feature-filters" id="ledgerFilters" tabindex="-1">
            ${renderContextPanelHeading('索引夹层', '高级筛选')}
            ${renderLedgerSnapshot(snapshot, resultLabel)}
            ${renderLedgerResetAction(ledgerParams)}
            ${renderLedgerFilterWorkbench(ledgerParams)}
        </div>
    `;
}

function createLedgerResultLabel(count, params) {
    const hasFilter = hasActiveLedgerFilter(params);

    if (!hasFilter) {
        return '全部旅行记录';
    }

    return `筛选结果 · 全部 ${count} 条`;
}

function renderLedgerSnapshot(snapshot, resultLabel) {
    const dateRange = snapshot.count
        ? formatDateRange(snapshot.firstDate, snapshot.latestDate, 'day')
        : '暂无匹配记录';

    return `
        <div class="index-dashboard" aria-label="筛选结果快照" aria-live="polite">
            <div class="index-dashboard-main">
                <span>${escapeHtml(resultLabel)}</span>
                <strong class="index-dashboard-value">
                    <span>${snapshot.count}</span>
                    <small class="index-dashboard-unit">条</small>
                </strong>
            </div>
            <div class="index-dashboard-grid">
                <span><strong>${snapshot.localityCount}</strong> 个地点</span>
                <span><strong>${snapshot.photoCount}</strong> 张图片</span>
                <span><strong>${snapshot.videoCount}</strong> 个视频</span>
                <span>${escapeHtml(dateRange)}</span>
            </div>
        </div>
    `;
}

function renderLedgerFilterWorkbench(params) {
    const adminAreaLabel = getAdminAreaFilterLabel(travelModel.records, params.country.length === 1 ? params.country[0] : 'all');
    const adminAreaOptions = getAdminAreaFilterOptions(params.country);
    const localityOptions = getLocalityFilterOptions(params.country, params.area);
    const monthOptions = [
        { value: 'all', label: '全部月份' },
        ...travelModel.filterOptions.months
    ];
    const countryOptions = [
        { value: 'all', label: '全部国家 / 地区' },
        ...travelModel.filterOptions.countries.map(item => ({
            value: item.value,
            label: `${item.countryCode || item.value} · ${item.label} · ${item.count}`
        }))
    ];
    const scopedAdminAreaOptions = [
        { value: 'all', label: `全部${adminAreaLabel}` },
        ...adminAreaOptions.map(item => ({
            value: item.value,
            label: params.country.length === 0 ? `${item.label} · ${item.country}` : `${item.label} · ${item.count}`
        }))
    ];
    const scopedLocalityOptions = [
        { value: 'all', label: '全部城市 / 目的地' },
        ...localityOptions.map(item => ({
            value: item.value,
            label: params.area.length === 0
                ? `${item.label} · ${item.adminArea || item.country}`
                : item.label
        }))
    ];
    const sortOptions = [
        { value: 'desc', label: '最新优先' },
        { value: 'asc', label: '最早优先' },
        { value: 'location', label: '按地点名称' },
        { value: 'area', label: '按一级行政区归类' },
        { value: 'title', label: '按标题名称' }
    ];

    return `
        <section class="index-filter-section" aria-labelledby="indexLocationFilters">
            <h3 id="indexLocationFilters">时间与地点</h3>
            <div class="index-filter-grid">
                ${renderLedgerSelect('月份', 'month', monthOptions, params.month, { multiple: true })}
                ${renderLedgerSelect('国家 / 地区', 'country', countryOptions, params.country, { multiple: true })}
                ${renderLedgerSelect(adminAreaLabel, 'area', scopedAdminAreaOptions, params.area, { multiple: true })}
                ${renderLedgerSelect('城市 / 目的地', 'locality', scopedLocalityOptions, params.locality, { multiple: true })}
            </div>
        </section>
        <section class="index-filter-section" aria-labelledby="indexRecordFilters">
            <h3 id="indexRecordFilters">记录特征</h3>
            <span class="field-label">到访类型</span>
            <div class="index-segment-group" aria-label="到访类型">
                ${filterToggleButton('全部', 'visit', 'all', params.visit)}
                ${filterToggleButton('首次到访', 'visit', 'first', params.visit)}
                ${filterToggleButton('再次到访', 'visit', 'repeat', params.visit)}
            </div>
            <span class="field-label">媒体状态</span>
            <div class="index-media-filter" aria-label="媒体状态">
                <div class="index-segment-group index-media-filter-primary">
                    ${filterToggleButton('全部', 'media', 'all', params.media)}
                    ${filterToggleButton('有媒体', 'media', 'any', params.media)}
                    ${filterToggleButton('无媒体', 'media', 'none', params.media)}
                </div>
                <div class="index-segment-group index-media-filter-details" aria-label="有媒体的类型">
                    ${filterToggleButton('有图片', 'media', 'photos', params.media)}
                    ${filterToggleButton('有视频', 'media', 'videos', params.media)}
                </div>
            </div>
            <span class="field-label">笔记内容</span>
            <div class="index-segment-group" aria-label="笔记内容">
                ${filterToggleButton('全部', 'note', 'all', params.note)}
                ${filterToggleButton('有笔记', 'note', 'filled', params.note)}
                ${filterToggleButton('无笔记', 'note', 'empty', params.note)}
            </div>
        </section>
        <section class="index-filter-section" aria-labelledby="indexSortFilter">
            <h3 id="indexSortFilter">排序方式</h3>
            ${renderLedgerSelect('排序方式', 'sort', sortOptions, params.sort, { visuallyHiddenLabel: true })}
        </section>
    `;
}

function renderLedgerResetAction(params) {
    const canReset = hasActiveLedgerFilter(params) || params.sort !== DEFAULT_LEDGER_SORT;

    return `
        <div class="index-reset-anchor">
            <button class="paper-button index-reset" type="button" data-action="reset-ledger-filters"${canReset ? '' : ' disabled'}>清除筛选与排序</button>
        </div>
    `;
}

function renderLedgerSelect(label, key, options, activeValue, settings = {}) {
    const { multiple = false, visuallyHiddenLabel = false } = settings;
    const id = `ledgerFilter${key[0].toUpperCase()}${key.slice(1)}`;
    const selected = new Set(normalizeFilterValues(activeValue));
    if (!selected.size) selected.add('all');
    return `
        <label class="index-filter-field${visuallyHiddenLabel ? ' index-sort-field' : ''}" for="${id}Button">
            <span class="field-label${visuallyHiddenLabel ? ' sr-only' : ''}">${escapeHtml(label)}</span>
            <select id="${id}" aria-label="${escapeHtml(label)}" data-custom-select data-ledger-filter="${escapeHtml(key)}"${multiple ? ' multiple' : ''}>
                ${options.map(option => `<option value="${escapeHtml(option.value)}"${selected.has(option.value) ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}
            </select>
        </label>
    `;
}

function renderArchive(params = {}, options = {}) {
    const query = (params.q || '').trim().toLowerCase();
    const latest = travelModel.latestRecord;
    const tripCount = travelModel.recordsByTrip.size;
    const topYear = getTopYearStat(travelModel.yearStats);
    const topMonth = getTopMonthStat(travelModel.monthStats);
    const leadingAdminArea = travelModel.topAdminAreas[0] || null;
    const broadestAdminArea = getBroadestAdminArea(travelModel.topAdminAreas);
    const countries = travelModel.countries
        .map(country => {
            if (!query) return country;
            const countryMatch = country.country.toLowerCase().includes(query);
            const areas = countryMatch
                ? country.areas
                : country.areas.filter(area => area.searchText.includes(query));
            return { ...country, areas };
        })
        .filter(country => country.areas.length > 0);

    const results = countries.length
        ? countries.map(country => renderCountryFolder(country, Boolean(query))).join('')
        : (travelModel.records.length ? renderNoResultsState('archive') : renderEmptyArchiveState());
    const count = countries.reduce((total, country) => total + country.areas.length, 0);
    const note = query && count ? `匹配 ${count} 组地点，概览与媒体仍包含全部日记。` : '';
    if (refs.status) refs.status.textContent = `日记归档，${count} 组地点。`;
    const list = options.updateArchiveList && refs.leftPage?.querySelector('.archive-country-list');
    if (list) {
        list.innerHTML = results;
        refs.leftPage.querySelector('.archive-search-note').textContent = note;
        refs.leftPage.querySelector('.search-clear').hidden = !query;
        return;
    }
    setPages(`
        <div class="archive-page">
            <header class="page-head archive-heading">
                <h1>日记归档</h1>
                ${renderMobileContextToggle('打开旅行概览')}
            </header>
            <label class="field-label" for="archiveSearch">搜索国家、一级行政区或目的地</label>
            <div class="ink-field search-field">
                <input id="archiveSearch" type="search" value="${escapeHtml(params.q || '')}" autocomplete="off" aria-label="搜索国家、一级行政区或目的地" placeholder="例如：云南、苏州、北京">
                <button class="search-clear" type="button" data-action="clear-search" data-target="archive" aria-label="清空地点搜索"${params.q ? '' : ' hidden'}>×</button>
            </div>
            <section class="archive-media-section" aria-labelledby="archiveMediaTitle">
                <a class="archive-media-link" href="#photos?all=1">
                    <svg class="archive-album-mark" viewBox="0 0 40 36" aria-hidden="true">
                        <path d="M8 27 3 6l25-4 1 4"/>
                        <path d="M10 9h27v24H10zM10 28h27M10 24l9-9 6 6 4-4 8 8"/>
                        <circle cx="30" cy="13" r="1.6"/>
                    </svg>
                    <div>
                        <h2 id="archiveMediaTitle">全部媒体</h2>
                        <p>${travelModel.stats.photos} 张图片 · ${travelModel.stats.videos} 个视频</p>
                    </div>
                    <span>查看 <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span>
                </a>
            </section>
            <p class="archive-search-note">${note}</p>
            <div class="archive-country-list">${results}</div>
            <blockquote class="page-copy" lang="en">“I was surprised, as always, by how easy the act of leaving was, and how good it felt. The world was suddenly rich with possibility.”</blockquote>
        </div>
    `, `
        <div class="archive-overview-page">
            ${renderContextPanelHeading('旅行概览', '足迹摘要')}
            <dl class="archive-journey-stats" aria-label="旅行档案概览">
                <div><dt>${travelModel.records.length}</dt><dd>段旅程</dd></div>
                <div><dt>${tripCount}</dt><dd>次出发</dd></div>
                <div><dt>${travelModel.years.length}</dt><dd>个年份</dd></div>
            </dl>
            <section class="archive-overview-span" aria-labelledby="archiveTimelineTitle">
                <h3 id="archiveTimelineTitle">记录时间轴</h3>
                <strong>${escapeHtml(travelModel.dateRangeLabel)}</strong>
                <small>共 ${travelModel.stats.total} 篇日记</small>
                ${latest ? `
                    <a class="archive-latest-entry" href="#entry?id=${encodeURIComponent(latest.id)}">
                        <span>最新一页</span>
                        <strong>${escapeHtml(latest.locality || latest.adminArea || latest.country)}</strong>
                        <small>${escapeHtml(latest.date || '')}</small>
                    </a>
                ` : ''}
            </section>
            <section class="archive-overview-block archive-overview-scope">
                <h3>足迹分布</h3>
                <div class="overview-metric-grid">
                    ${renderOverviewMetric('国家', travelModel.stats.countries)}
                    ${renderOverviewMetric('目的地', travelModel.stats.localities)}
                    ${renderOverviewMetric('图片', travelModel.stats.photos)}
                    ${renderOverviewMetric('视频', travelModel.stats.videos)}
                </div>
            </section>
            <section class="archive-overview-block archive-overview-rhythm">
                <h3>记录节奏</h3>
                <div class="archive-rhythm-metrics">
                    ${renderOverviewMetric('活跃年份', travelModel.overviewAnalytics.activeYearCount)}
                    ${renderOverviewMetric('活跃月份', `${travelModel.overviewAnalytics.activeMonthCount} / ${travelModel.overviewAnalytics.activeMonthCapacity}`)}
                    ${renderOverviewMetric('复访地点', `${travelModel.overviewAnalytics.repeatLocationCount} 处`)}
                </div>
                <div class="overview-insight-list">
                    ${renderTopYearInsight(topYear)}
                    ${renderTopMonthInsight(topMonth)}
                    ${renderLongestGapInsight(travelModel.overviewAnalytics.longestGap)}
                </div>
            </section>
            <section class="archive-overview-block">
                <h3>地点倾向</h3>
                <div class="overview-insight-list overview-location-list">
                    ${renderTopAdminAreaInsight(leadingAdminArea)}
                    ${renderBroadAdminAreaInsight(broadestAdminArea)}
                    ${renderRepeatLocationInsights(travelModel.repeatLocations)}
                </div>
            </section>
        </div>
    `, 'dossier-page context-panel');
}

function renderNoResultsState(target) {
    const isLedger = target === 'ledger';
    return `
        <div class="empty-note search-empty-state" role="status">
            <strong>${isLedger ? '没有找到匹配的旅行记录' : '没有找到匹配的地点'}</strong>
            <p>${isLedger ? '试试其他关键词，或清除筛选后浏览全部日记。' : '试试国家、行政区或目的地名称，或清空搜索查看全部地点。'}</p>
            <button class="paper-button" type="button" data-action="${isLedger ? 'reset-ledger-filters' : 'clear-search'}"${isLedger ? '' : ' data-target="archive"'}>${isLedger ? '查看全部日记' : '查看全部地点'}</button>
        </div>
    `;
}

function renderEmptyArchiveState() {
    return `
        <div class="empty-note archive-empty-state">
            <strong>档案盒已经准备好了</strong>
            <p>这里还没有旅行记录。可以新增第一条记录，或导入以前保存的完整数据备份。</p>
            <div class="archive-empty-actions">
                <button class="paper-button" type="button" data-action="add-record"><span aria-hidden="true">＋</span> 新增第一条记录</button>
                <button class="paper-button" type="button" data-action="import-all-data">导入数据备份</button>
            </div>
        </div>
    `;
}

function renderMobileContextToggle(label, description) {
    return `
        <button class="paper-button mobile-context-toggle" type="button" data-action="open-context-panel" aria-controls="rightPage" aria-expanded="false">
            <span>${escapeHtml(label)}</span>
            ${description ? `<small>${escapeHtml(description)}</small>` : ''}
        </button>
    `;
}

function renderContextPanelHeading(label, title) {
    return `
        <div class="context-panel-heading">
            <div class="context-panel-title">
                <p class="journal-label">${escapeHtml(label)}</p>
                <h2>${escapeHtml(title)}</h2>
            </div>
            <button class="paper-button context-panel-close" type="button" data-action="close-context-panel" aria-label="关闭${escapeHtml(label)}">×</button>
        </div>
    `;
}

function renderOverviewMetric(label, value) {
    return `
        <div class="overview-metric">
            <span>${escapeHtml(label)}</span>
            <strong>${escapeHtml(value)}</strong>
        </div>
    `;
}

function renderTopYearInsight(stat) {
    if (!stat) {
        return renderEmptyOverviewInsight('年度高峰', '暂无记录');
    }

    return `
        <a class="overview-insight" href="${serializeRoute({ name: 'ledger', params: { year: stat.year, q: '', sort: DEFAULT_LEDGER_SORT } })}">
            <span>年度高峰</span>
            <strong>${escapeHtml(stat.year)}</strong>
            <small>${stat.count} 篇日记 · ${stat.localityCount} 个地点</small>
        </a>
    `;
}

function renderTopMonthInsight(stat) {
    if (!stat) {
        return renderEmptyOverviewInsight('常出发月份', '暂无记录');
    }

    return `
        <a class="overview-insight" href="${serializeRoute({ name: 'ledger', params: { month: stat.month, q: '', sort: DEFAULT_LEDGER_SORT } })}">
            <span>常出发月份</span>
            <strong>${escapeHtml(stat.label)}</strong>
            <small>${stat.count} 篇日记 · ${stat.localityCount} 个地点</small>
        </a>
    `;
}

function renderLongestGapInsight(longestGap) {
    if (!longestGap) {
        return renderEmptyOverviewInsight('最长记录间隔', '暂无足够记录', true);
    }

    return `
        <div class="overview-insight overview-insight-wide">
            <span>最长记录间隔</span>
            <strong>${longestGap.days} 天</strong>
            <small>${escapeHtml(formatDateRange(longestGap.from, longestGap.to, 'day'))}</small>
        </div>
    `;
}

function renderTopAdminAreaInsight(adminArea) {
    if (!adminArea) {
        return renderEmptyOverviewInsight('高频行政区', '暂无地点');
    }

    return `
        <a class="overview-insight overview-location-feature" href="${areaHash(adminArea)}">
            <span>高频行政区</span>
            <strong>${escapeHtml(adminArea.label)}</strong>
            <small>${adminArea.count} 次到访 · ${adminArea.localityCount} 个地点</small>
        </a>
    `;
}

function renderBroadAdminAreaInsight(adminArea) {
    if (!adminArea) {
        return renderEmptyOverviewInsight('覆盖最广', '暂无地点');
    }

    return `
        <a class="overview-insight overview-location-secondary" href="${areaHash(adminArea)}">
            <span>覆盖最广</span>
            <strong>${escapeHtml(adminArea.label)}</strong>
            <small>${adminArea.localityCount} 个地点 · 最近 ${escapeHtml(adminArea.latestDate)}</small>
        </a>
    `;
}

function renderRepeatLocationInsights(items = []) {
    if (!items.length) {
        return renderEmptyOverviewInsight('复访地点', '暂无复访');
    }

    return items.map(renderRepeatLocationInsight).join('');
}

function renderRepeatLocationInsight(item) {
    const record = item.record;

    return `
        <a class="overview-insight overview-repeat-location" href="${recordPlaceHash(record)}">
            <span>复访地点</span>
            <strong>${escapeHtml(travelModel.locationText(record))}</strong>
            <small>${item.count} 次 · ${escapeHtml(item.firstDate)} 至 ${escapeHtml(item.latestDate)}</small>
        </a>
    `;
}

function renderEmptyOverviewInsight(label, value, wide = false) {
    return `
        <div class="overview-insight${wide ? ' overview-insight-wide' : ''}">
            <span>${escapeHtml(label)}</span>
            <strong>${escapeHtml(value)}</strong>
        </div>
    `;
}

function getTopYearStat(yearStats) {
    return [...yearStats].sort((a, b) => b.count - a.count || b.year.localeCompare(a.year))[0] || null;
}

function getTopMonthStat(monthStats) {
    return [...monthStats].sort((a, b) => b.count - a.count || b.localityCount - a.localityCount || a.month.localeCompare(b.month))[0] || null;
}

function getBroadestAdminArea(adminAreas = []) {
    return [...adminAreas].sort((a, b) => b.localityCount - a.localityCount || b.count - a.count || b.latestDate.localeCompare(a.latestDate))[0] || null;
}

function renderPlace(params = {}) {
    const matching = getPlaceRecords(params);
    const media = matching.flatMap(getRecordMedia);
    const label = getPlaceLabel(params, matching);
    const visitCount = countDistinctVisits(matching);
    const snapshot = buildRecordSetSnapshot(matching);
    const places = [...new Map(matching.map(record => [record.locationKey, record])).values()]
        .sort((a, b) => a.locality.localeCompare(b.locality, 'zh-CN'));
    const adminAreaNavigation = getPlaceAdminAreaNavigation(params);

    setPages(`
        <div class="place-page">
            <div class="place-summary">
                ${indexPosition ? `<a class="ribbon-back" href="${escapeHtml(indexPosition.hash)}">${indexPosition.hash.startsWith('#ledger') ? '返回日记目录' : '返回档案夹'}</a>`
                    : '<a class="ribbon-back" href="#archive">返回档案夹</a>'}
                <p class="journal-label">地点档案</p>
                <h1>${escapeHtml(label)}</h1>
                ${matching.length ? `<p class="trip-date-range">${escapeHtml(formatDateRange(snapshot.firstDate, snapshot.latestDate, 'day'))}</p>` : ''}
                <p class="place-count"><span>${visitCount} 次到访</span> · <span>${matching.length} 篇日记</span> · <span>${snapshot.photoCount} 张图片</span> · <span>${snapshot.videoCount} 个视频</span></p>
                <div class="city-tags">
                    ${places.map(record => `
                        <a class="location-chip" href="${recordPlaceHash(record)}" aria-label="${escapeHtml(travelModel.locationText(record))}">${escapeHtml(record.locality || record.adminArea || record.country)}</a>
                    `).join('')}
                </div>
            </div>
            ${media.length ? `<div class="place-media">${renderPhotoSleeve(matching[0], {
                    media,
                    previewRows: ENTRY_PHOTO_PREVIEW_ROWS,
                    showViewAll: true,
                    viewAllHref: serializeRoute({ name: 'photos', params })
                })}</div>` : ''}
            ${adminAreaNavigation ? `
                <nav class="place-neighbors entry-neighbors" aria-label="相邻${escapeHtml(adminAreaNavigation.typeLabel)}">
                    <h2>相邻${escapeHtml(adminAreaNavigation.typeLabel)}</h2>
                    ${renderPlaceAdminAreaNeighbor(adminAreaNavigation.previous, 'prev', adminAreaNavigation.typeLabel)}
                    ${renderPlaceAdminAreaNeighbor(adminAreaNavigation.next, 'next', adminAreaNavigation.typeLabel)}
                </nav>
            ` : ''}
        </div>
    `, `
        <div class="place-records">
            <p class="journal-label">相关纸条</p>
            ${matching.length ? matching.map(renderLedgerEntry).join('') : '<div class="empty-note">这个地点还没有旅行记录。</div>'}
        </div>
    `, 'dossier-page place-detail-page', {
        pageTurns: renderDetailPageTurns(getPlaceShortcutNavigation(params), 'place')
    });

    requestAnimationFrame(() => queuePhotoSleevePreviewSync());
}

function getPlaceAdminAreaNavigation(params = {}) {
    if (!params.area || params.locality) return null;

    const country = travelModel.countries.find(item => (
        item.countryKey === params.country || item.country === params.country
    ));
    if (!country) return null;

    const index = country.adminAreas.findIndex(area => (
        area.key === params.area || area.adminArea === params.area
    ));
    if (index < 0) return null;

    return {
        index,
        previous: country.adminAreas[index - 1] || null,
        next: country.adminAreas[index + 1] || null,
        typeLabel: country.labels.domestic ? '省份' : country.labels.adminArea
    };
}

function renderPlaceAdminAreaNeighbor(area, direction, typeLabel) {
    const prefix = direction === 'prev' ? '上一' : '下一';
    const label = `${prefix}${typeLabel}`;
    const endLabel = direction === 'prev' ? '已到首个' : '已到末个';

    if (!area) {
        return `
            <div class="place-neighbor place-neighbor-${direction} entry-neighbor entry-neighbor-empty">
                <span>${escapeHtml(label)}</span>
                <span>${escapeHtml(endLabel)}${escapeHtml(typeLabel)}</span>
            </div>
        `;
    }

    return `
        <button class="place-neighbor place-neighbor-${direction} entry-neighbor" type="button"
            data-action="place-${direction}"
            data-country-key="${escapeHtml(area.countryKey)}"
            data-admin-area="${escapeHtml(area.adminArea)}"
            aria-label="${escapeHtml(label)}：${escapeHtml(area.label)}">
            <span>${escapeHtml(label)}</span>
            <strong>${escapeHtml(area.label)}</strong>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
        </button>
    `;
}

function getPlaceShortcutNavigation(params) {
    const adminAreas = getPlaceAdminAreaNavigation(params);
    if (adminAreas) return adminAreas;

    let places = travelModel.countries.map(country => ({ ...country, label: country.country }));
    let index = places.findIndex(country => country.countryKey === params.country || country.country === params.country);
    let typeLabel = '国家或地区';
    if (params.locality) {
        const records = getPlaceRecords({ ...params, locality: '' });
        places = Array.from(new Map(records.filter(record => record.locality).map(record => [record.locationKey, {
            countryKey: record.countryKey, adminArea: record.adminArea, locality: record.locality,
            key: record.locationKey, label: record.locality
        }])).values()).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
        index = places.findIndex(place => place.key === params.locality || place.locality === params.locality);
        typeLabel = '地点';
    } else if (params.area) {
        return null;
    }
    if (index < 0) return null;
    return { index, previous: places[index - 1] || null, next: places[index + 1] || null, typeLabel };
}

function renderDetailPageTurns(navigation, kind) {
    if (!navigation) return '';
    return ['prev', 'next'].map(direction => {
        const target = direction === 'prev' ? navigation.previous : navigation.next;
        const label = kind === 'entry'
            ? (direction === 'prev' ? '上一篇' : '下一篇')
            : `${direction === 'prev' ? '上一' : '下一'}${navigation.typeLabel}`;
        const description = target
            ? `${label}：${target.title || target.label}`
            : `已到${direction === 'prev' ? '首' : '末'}${kind === 'entry' ? '篇' : `个${navigation.typeLabel}`}`;
        const attributes = !target ? 'disabled' : kind === 'entry'
            ? `data-action="entry-${direction}" data-entry-id="${escapeHtml(target.id)}"`
            : kind === 'trip' ? `data-action="open-trip" data-trip-key="${escapeHtml(target.key)}"`
            : `data-action="place-${direction}" data-country-key="${escapeHtml(target.countryKey)}" data-admin-area="${escapeHtml(target.adminArea || '')}" data-locality="${escapeHtml(target.locality || '')}"`;
        const shortcut = target ? ` aria-keyshortcuts="${direction === 'prev' ? 'ArrowLeft' : 'ArrowRight'}"` : '';
        return `<button class="detail-page-turn detail-page-turn-${direction}" type="button" ${attributes}${shortcut}
            aria-label="${escapeHtml(description)}" title="${escapeHtml(description)}">
            <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M2 12 12 2v6c14 2 20 12 18 22C27 21 20 16 12 16v6Z"/></svg>
        </button>`;
    }).join('');
}

function getTripRoutePlaces(records) {
    const places = records.map(record => record.locality || record.adminArea || record.country)
        .filter((place, index, all) => place && place !== all[index - 1]);
    return places.length > 3 ? [places[0], '...', places.at(-1)] : places;
}

function getTripRecords(key) {
    return travelModel.recordsByTrip.get(key) || [];
}

function renderTripNeighbor(trip, direction) {
    const label = direction === 'prev' ? '上次行程' : '下次行程';
    if (!trip) return `<div class="entry-neighbor entry-neighbor-empty"><span>${label}</span><span>已到${direction === 'prev' ? '首次' : '末次'}行程</span></div>`;
    return `<a class="entry-neighbor" href="${serializeRoute({ name: 'trip', params: { id: trip.key } })}">
        <span>${label}</span><strong>${escapeHtml(trip.label)}</strong>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
    </a>`;
}

function renderTrip(params = {}) {
    if (!params.id) {
        renderLedger({ view: 'trips' });
        return;
    }
    const groups = travelModel.recordsByTrip;
    const records = groups.get(params.id);
    const returnHash = indexPosition?.hash.startsWith('#ledger') ? escapeHtml(indexPosition.hash)
        : serializeRoute({ name: 'ledger', params: { view: 'trips' } });
    if (!records) {
        setPages(`<div class="place-page"><div class="place-summary"><a class="ribbon-back" href="${returnHash}">返回日记目录</a><h1>没有找到这次行程</h1><p>行程可能已修改或删除，请从日记目录重新选择。</p></div></div>`,
            '<div class="empty-note">选择其他行程，继续阅读旅行记录。</div>', 'dossier-page place-detail-page');
        return;
    }
    const snapshot = buildRecordSetSnapshot(records);
    const first = records[0];
    const last = records.at(-1);
    const places = [...new Map(records.map(record => [record.locationKey, record])).values()];
    const tripId = first.tripId || first.trip_id || params.id;
    const media = records.flatMap(getRecordMedia);
    const trips = [...groups].map(([key, entries]) => ({ key, label: `行程 ${entries[0].tripGroupLabel}` }));
    const index = trips.findIndex(trip => trip.key === params.id);
    const navigation = { previous: trips[index - 1], next: trips[index + 1], typeLabel: '行程' };
    setPages(`
        <div class="place-page" aria-labelledby="tripTitle">
            <div class="place-summary">
                <header class="entry-book-toolbar">
                    <a class="ribbon-back" href="${returnHash}">返回日记目录</a>
                    <button class="paper-button trip-export-button" type="button" data-action="export-trip" data-trip-key="${escapeHtml(params.id)}">导出本次行程</button>
                </header>
                <h1 id="tripTitle">行程 ${escapeHtml(first.tripGroupLabel)}</h1>
                <div class="trip-identity">
                    <p class="trip-date-range"><time datetime="${escapeHtml(first.date)}">${escapeHtml(first.date)}</time>${first.date !== last.date ? `<span>至</span><time datetime="${escapeHtml(last.date)}">${escapeHtml(last.date)}</time>` : ''}</p>
                    <p class="trip-id"><span>行程 ID：</span><span class="trip-id-value">${escapeHtml(tripId)}</span></p>
                </div>
                <p class="place-count"><span>${records.length} 篇日记</span> · <span>${snapshot.localityCount} 个目的地</span> · <span>${snapshot.photoCount} 张图片</span> · <span>${snapshot.videoCount} 个视频</span></p>
                <div class="city-tags" aria-label="沿途目的地">${places.map(record => `<a class="location-chip" href="${recordPlaceHash(record)}">${escapeHtml(record.locality || record.adminArea || record.country)}</a>`).join('')}</div>
            </div>
            ${media.length ? `<div class="place-media">${renderPhotoSleeve(first, {
                media, previewRows: ENTRY_PHOTO_PREVIEW_ROWS, showViewAll: true,
                viewAllHref: serializeRoute({ name: 'photos', params: { trip: params.id } })
            })}</div>` : ''}
            <nav class="place-neighbors entry-neighbors" aria-label="相邻行程">
                <h2>相邻行程</h2>
                ${renderTripNeighbor(navigation.previous, 'prev')}
                ${renderTripNeighbor(navigation.next, 'next')}
            </nav>
        </div>`, `
        <div class="place-records">
            <p class="journal-label">沿途日记</p>
            ${records.map(renderLedgerEntry).join('')}
        </div>`, 'dossier-page place-detail-page', { pageTurns: renderDetailPageTurns(navigation, 'trip') });
    requestAnimationFrame(() => queuePhotoSleevePreviewSync());
}

function getEntryTitleSize(title) {
    // 估算字宽只用于选择排字档位，实际字号随纸面宽度变化，无需渲染后重新量字。
    let width = 0;
    for (const char of String(title)) width += char.codePointAt(0) < 128 ? .56 : 1;
    return width > 36 ? 'compact' : width > 15 ? 'medium' : 'regular';
}

function renderEntryRoute(params = {}) {
    if (['recycle', 'media', 'delete', 'export'].includes(params.from)) lastReadingHash = `#preface?panel=${params.from}`;
    const record = travelModel.recordsById.get(params.id);
    const returnHash = lastReadingHash || '#ledger';
    const returnRoute = parseRoute(returnHash);
    const returnLabel = returnRoute.name === 'preface' && returnRoute.params.panel
        ? { recycle: '返回回收站', media: '返回媒体整理', delete: '返回删除日记', export: '返回导出日记' }[returnRoute.params.panel]
        : ({ cover: '返回封面', preface: '返回扉页', ledger: '返回日记目录', archive: '返回日记归档',
            place: '返回地点档案', trip: '返回行程详情', photos: '返回日记附件' }[returnRoute.name] || '返回日记目录');

    if (!record) {
        setPages(`
            <div class="entry-book-index">
                <div class="entry-book-summary">
                    <a class="ribbon-back entry-book-back" href="${escapeHtml(returnHash)}">${returnLabel}</a>
                    <p class="journal-label">旅行日记</p>
                    <h1>没有找到这篇日记</h1>
                </div>
            </div>
        `, '<div class="empty-note">这张书页可能已被移动或删除。</div>', 'entry-book-page');
        return;
    }

    const navigation = getEntryNavigation(record);
    const position = navigation.index >= 0 ? navigation.index + 1 : 1;
    const media = getRecordMedia(record);
    setPages(`
        <article class="entry-book-index" aria-labelledby="entryBookTitle">
            <div class="entry-book-summary">
                <header class="entry-book-toolbar">
                    <a class="ribbon-back entry-book-back" href="${escapeHtml(returnHash)}">${returnLabel}</a>
                    <div class="entry-toolbar-management">
                        <button class="paper-button entry-toolbar-toggle" type="button" data-action="toggle-record-actions" aria-controls="entryRecordActions" aria-expanded="false">记录管理<span aria-hidden="true"><svg viewBox="0 0 12 12" focusable="false"><path d="M4 2 10 6 4 10Z"/></svg></span></button>
                        <div id="entryRecordActions" class="sheet-record-actions" role="group" aria-label="记录管理">
                            <button class="paper-button" type="button" data-action="edit-record" data-record-id="${escapeHtml(record.id)}">修改记录</button>
                            <button class="paper-button" type="button" data-action="export-record" data-record-id="${escapeHtml(record.id)}">导出日记</button>
                            <button class="paper-button sheet-delete-button" type="button" data-action="delete-record" data-record-id="${escapeHtml(record.id)}">删除记录</button>
                        </div>
                    </div>
                </header>
                <div class="entry-book-heading">
                    <time class="entry-book-date" datetime="${escapeHtml(record.date || '')}">${escapeHtml(record.date || '日期未记')}</time>
                    <h1 id="entryBookTitle" data-title-size="${getEntryTitleSize(record.title)}">${escapeHtml(record.title)}</h1>
                    <div class="entry-book-location">
                        <a class="location-chip" href="${recordPlaceHash(record)}">${escapeHtml(travelModel.locationText(record))}</a>
                        ${renderTripGroupHint(record)}
                    </div>
                </div>
            </div>
            ${media.length ? `<div class="entry-book-media">${renderPhotoSleeve(record, {
                previewRows: ENTRY_PHOTO_PREVIEW_ROWS,
                showViewAll: true
            })}</div>` : ''}
            <nav class="entry-neighbors" aria-label="相邻篇目">
                <h2>相邻篇目</h2>
                ${renderEntryNeighbor(navigation.previous, 'prev', '上一篇')}
                ${renderEntryNeighbor(navigation.next, 'next', '下一篇')}
            </nav>
        </article>
    `, `
        <article class="entry-book-article" aria-label="${escapeHtml(record.title)}正文">
            <header class="entry-running-head"><span>旅行日记</span><span>${String(position).padStart(2, '0')} / ${navigation.total || 1}</span></header>
            <div class="markdown-content"${record.descLoadFailed ? ' tabindex="-1"' : ''}>${record.descBodyHtml || '<p>这篇日记还没有正文。</p>'}</div>
            ${record.descLoadFailed ? '<button class="paper-button retry-markdown" type="button" data-action="retry-markdown">重新加载正文</button>' : ''}
        </article>
    `, 'entry-book-page', { pageTurns: renderDetailPageTurns(navigation, 'entry') });

    requestAnimationFrame(() => queuePhotoSleevePreviewSync());
}

async function retryEntryMarkdown(button) {
    const record = travelModel?.recordsById.get(activeRoute?.params.id);
    if (!record?.descLoadFailed || pendingEntryRetry) return;

    const controller = new AbortController();
    pendingEntryRetry = controller;
    const body = refs.rightPage.querySelector('.markdown-content');
    const message = body.querySelector('.markdown-load-error');
    button.setAttribute('aria-disabled', 'true');
    body.setAttribute('aria-busy', 'true');
    button.textContent = '正在读取正文…';
    try {
        const [updated] = await loadTravelRecords([record], getRefreshKey(), controller.signal);
        if (controller.signal.aborted || !button.isConnected || travelModel.recordsById.get(record.id) !== record) return;
        if (updated.descLoadFailed) {
            message.textContent = `仍然无法读取正文。请检查网络或文件后重试。${record.desc_md || ''}`;
            return;
        }
        // 目录、地点、行程和查找表共享这条记录。只替换正文，不重建相册或改变当前阅读位置。
        Object.assign(record, updated, { title: updated.descTitle || buildFallbackTitle(record) });
        const heading = refs.leftPage.querySelector('#entryBookTitle');
        heading.textContent = record.title;
        heading.dataset.titleSize = getEntryTitleSize(record.title);
        body.closest('article').setAttribute('aria-label', `${record.title}正文`);
        body.innerHTML = record.descBodyHtml || '<p>这篇日记还没有正文。</p>';
        if (document.activeElement === button) body.focus({ preventScroll: true });
        button.remove();
        refs.status.textContent = '正文已重新加载。';
    } catch (error) {
        if (!controller.signal.aborted) message.textContent = `读取正文失败。${error.message}`;
    } finally {
        if (pendingEntryRetry === controller) pendingEntryRetry = null;
        body.removeAttribute('aria-busy');
        button.removeAttribute('aria-disabled');
        button.textContent = '重新加载正文';
    }
}

function renderEntryNeighbor(record, direction, label) {
    if (!record) return `<div class="entry-neighbor entry-neighbor-empty"><span>${label}</span><span>已到${direction === 'prev' ? '首' : '末'}篇</span></div>`;
    return `<button class="entry-neighbor" type="button" data-action="entry-${direction}" data-entry-id="${escapeHtml(record.id)}">
        <span>${label}</span><strong>${escapeHtml(record.title)}</strong>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
    </button>`;
}

function renderEntryPhotosRoute(params = {}) {
    if (!params.id && (params.all || params.trip || params.country || params.area || params.locality)) {
        renderGroupedPhotosRoute(params);
        return;
    }

    const record = travelModel.recordsById.get(params.id);

    if (!record) {
        setPages(`
            <div class="place-page">
                <div class="entry-photos-summary">
                    <a class="ribbon-back" href="#ledger">返回路线档案</a>
                    <p class="journal-label">媒体附件</p>
                    <h1>没有找到这篇日记</h1>
                </div>
            </div>
        `, `
            <div class="photo-note">无法加载对应的图片或视频附件。</div>
        `, 'dossier-page place-detail-page');
        return;
    }

    const gallery = buildMediaGallery([record]);
    const { media, photoCount, videoCount } = gallery;
    setPages(`
        <div class="place-page">
            <div class="entry-photos-summary">
                <a class="ribbon-back" href="${serializeRoute({ name: 'entry', params: { id: record.id } })}">返回笔记</a>
                <p class="journal-label">媒体附件</p>
                <h1 data-title-size="${getEntryTitleSize(record.title)}">${escapeHtml(record.title)}</h1>
                <p class="place-count">${escapeHtml(travelModel.locationText(record))} · ${photoCount} 张图片 · ${videoCount} 个视频</p>
                ${renderMediaFilters(media.length)}
                ${renderMediaOverview([record], gallery)}
            </div>
        </div>
    `, `
        <div class="place-records entry-photos-page" id="mediaResults">
            ${renderMediaResults(media)}
        </div>
    `, 'dossier-page place-detail-page', { mediaGallery: { media } });
}

function renderGroupedPhotosRoute(params = {}) {
    const matching = params.all ? travelModel.recordsDesc : (params.trip ? getTripRecords(params.trip) : getPlaceRecords(params));
    const gallery = buildMediaGallery(matching, true);
    const { media, photoCount, videoCount } = gallery;
    const label = params.all ? '全部媒体' : (params.trip ? (matching.length ? `行程 ${matching[0].tripGroupLabel}` : '没有找到这次行程') : getPlaceLabel(params, matching));
    const emptyMessage = `${params.all ? '日记中' : (params.trip ? '这次行程' : '这个地点')}还没有图片或视频附件。`;
    const returnRoute = params.all ? parseRoute(albumPosition?.hash.startsWith('#archive') ? albumPosition.hash : '#archive')
        : (params.trip ? { name: 'trip', params: { id: params.trip } } : { name: 'place', params });
    const returnLabel = params.all ? '返回日记归档' : (params.trip ? '返回行程详情' : '返回地点档案');

    setPages(`
        <div class="place-page">
            <div class="entry-photos-summary">
                <a class="ribbon-back" href="${escapeHtml(serializeRoute(returnRoute))}">${returnLabel}</a>
                <p class="journal-label">媒体附件</p>
                <h1>${escapeHtml(label)}</h1>
                <p class="place-count">${photoCount} 张图片 · ${videoCount} 个视频</p>
                ${renderMediaFilters(media.length)}
                ${renderMediaOverview(matching, gallery)}
            </div>
        </div>
    `, `
        <div class="place-records entry-photos-page" id="mediaResults">
            ${renderMediaResults(media, { groupByRecord: true, emptyMessage })}
        </div>
    `, 'dossier-page place-detail-page', { mediaGallery: { media, groupByRecord: true } });
}

function renderMediaFilters(total) {
    if (!total) return '';
    return `<form class="media-filters" role="search" aria-label="搜索与筛选附件" data-media-filters>
        <div class="media-filter-field">
            <label class="field-label" for="mediaSearch">搜索附件</label>
            <div class="ink-field search-field">
                <input type="search" id="mediaSearch" name="query" placeholder="文件名或标题" autocomplete="off" aria-controls="mediaResults">
                <button class="search-clear" type="button" data-action="clear-search" data-target="media" aria-label="清空附件搜索" hidden>×</button>
            </div>
        </div>
        <div class="media-filter-field">
            <label class="field-label" for="mediaTypeButton">媒体类型</label>
            <select id="mediaType" name="kind" data-custom-select aria-label="媒体类型" aria-controls="mediaResults">
                <option value="">全部</option><option value="image">图片</option><option value="video">视频</option>
            </select>
        </div>
        <p class="place-count" role="status" data-media-result-count>显示全部 ${total} 项附件</p>
    </form>`;
}

function renderMediaResults(media, { groupByRecord = false, emptyMessage = '这篇记录没有图片或视频附件。', filtered = false } = {}) {
    return `<p class="journal-label">${filtered ? '筛选结果' : '全部图片与视频'}</p>
        ${media.length ? renderPhotoSleeve(null, { media, groupByRecord }) : `<p class="photo-note">${escapeHtml(emptyMessage)}</p>`}`;
}

function bindMediaFilters({ media, groupByRecord }) {
    const form = refs.leftPage.querySelector('[data-media-filters]');
    if (!form) return;
    const results = refs.rightPage.querySelector('#mediaResults');
    const count = form.querySelector('[data-media-result-count]');
    const input = form.elements.query;
    const select = form.elements.kind;
    const clearSearch = form.querySelector('.search-clear');
    let previousQuery = '';
    let previousKind = '';
    let displayed = media;
    function update() {
        const query = input.value.trim().toLowerCase();
        const kind = select.value;
        if (query === previousQuery && kind === previousKind) return;
        previousQuery = query;
        previousKind = kind;
        const filtered = Boolean(query || kind);
        const matches = filtered ? media.filter(item => (!kind || item.kind === kind)
            && (!query || item.alt.toLowerCase().includes(query))) : media;
        // 相同结果继续使用已测量的日期行和已解码的相纸，避免每次输入都重建虚拟窗口。
        if (matches.length === displayed.length && matches.every((item, index) => item === displayed[index])) {
            results.querySelector('.journal-label').textContent = filtered ? '筛选结果' : '全部图片与视频';
        } else {
            displayed = matches;
            disposeMountedPhotoSleeves(results);
            results.innerHTML = renderMediaResults(matches, { groupByRecord, filtered, emptyMessage: '没有符合条件的附件。' });
            refs.rightPage.scrollTop = 0;
            mountPhotoSleeves();
        }
        count.textContent = filtered ? `找到 ${matches.length} 项附件，共 ${media.length} 项` : `显示全部 ${media.length} 项附件`;
    }
    form.addEventListener('submit', event => event.preventDefault());
    input.addEventListener('input', event => {
        clearSearch.hidden = !input.value;
        if (!event.isComposing) update();
    });
    input.addEventListener('compositionend', update);
    select.addEventListener('change', update);
}

function renderMediaOverview(records, gallery = buildMediaGallery(records)) {
    const { media, photoCount, videoCount, dates, locationCount, leading, recordCount } = gallery;
    const photoShare = media.length ? Math.round(photoCount / media.length * 100) : 0;
    const dateLabel = dates.length > 1 ? `${dates[0]} — ${dates[dates.length - 1]}` : dates[0] || '暂无日期';

    return `
        <details class="media-overview" data-media-overview>
            <summary><span>媒体概览</span><small class="media-overview-toggle-hint">统计与分析</small></summary>
            <div class="media-overview-content">
                ${media.length ? `
                    <dl class="media-overview-counts" aria-label="本批媒体统计">
                        <div><dt>附件总数</dt><dd>${media.length} 项</dd></div>
                        <div><dt>图片</dt><dd>${photoCount} 张</dd></div>
                        <div><dt>视频</dt><dd>${videoCount} 个</dd></div>
                        <div><dt>所属日记</dt><dd>${recordCount} 篇</dd></div>
                    </dl>
                    <section class="media-overview-section" aria-labelledby="mediaOverviewDates">
                        <h2 id="mediaOverviewDates">记录范围</h2>
                        <p class="media-overview-date">${escapeHtml(dateLabel)}</p>
                        <p>分布在 ${dates.length} 个记录日${locationCount ? `、${locationCount} 个地点` : ''}，日期以所属日记为准。</p>
                    </section>
                    <section class="media-overview-section" aria-labelledby="mediaOverviewComposition">
                        <h2 id="mediaOverviewComposition">媒体构成</h2>
                        <p>${photoCount && videoCount ? `图片占 ${photoShare}%，视频占 ${100 - photoShare}%。` : photoCount ? '本批附件全部为图片。' : '本批附件全部为视频。'}${recordCount > 1 ? `每篇有媒体的日记平均 ${(media.length / recordCount).toFixed(1)} 项附件。` : ''}</p>
                        ${recordCount > 1 ? `
                            <a class="media-overview-leading" href="${escapeHtml(serializeRoute({ name: 'entry', params: { id: leading.record.id } }))}">
                                <span>媒体最多的一篇 · ${leading.count} 项</span>
                                <strong>${escapeHtml(leading.record.title)}</strong>
                                <small>${escapeHtml(leading.record.date || '')}</small>
                            </a>
                        ` : ''}
                    </section>
                ` : '<p class="photo-note">暂无可统计的图片或视频，添加媒体后即可查看概览。</p>'}
            </div>
        </details>
    `;
}

function syncMediaOverviewDisclosure() {
    const overview = refs.leftPage?.querySelector('[data-media-overview]');
    if (!overview) return;
    const layout = isMobileLayout() ? 'mobile' : 'desktop';
    // 仅在初次渲染和跨越断点时设定默认状态，保留同一布局下的手动开关。
    if (overview.dataset.layout === layout) return;
    overview.dataset.layout = layout;
    overview.open = layout === 'desktop';
    const summary = overview.querySelector('summary');
    summary.tabIndex = layout === 'mobile' ? 0 : -1;
    summary.onclick = event => {
        if (!isMobileLayout()) event.preventDefault();
    };
    if (layout === 'desktop') {
        summary.setAttribute('role', 'heading');
        summary.setAttribute('aria-level', '2');
    } else {
        summary.removeAttribute('role');
        summary.removeAttribute('aria-level');
    }
}

function renderLoading(onCover) {
    refs.shell.dataset.route = 'loading';
    if (onCover) {
        document.body.dataset.route = 'cover';
        refs.closedBookCover.setAttribute('aria-busy', 'true');
        refs.status.textContent = '正在整理旅行档案…';
        return;
    }
    document.body.dataset.route = 'loading';
    setPages(`
        <div class="loading-page" role="status">
            <p class="journal-label">正在打开档案盒</p>
            <h1>正在整理旅行档案…</h1>
        </div>
    `, '<div class="loading-page muted-page"></div>');
}

function renderFatalError(error) {
    refs.closedBookCover.removeAttribute('aria-busy');
    const explanation = error.name === 'TimeoutError' ? '读取时间过长，请检查网络后重新加载。'
        : error instanceof TypeError && /fetch|network/i.test(error.message) ? '无法连接到档案服务，请检查网络后重新加载。'
        : error instanceof SyntaxError ? '档案内容无法解析，请检查旅行索引和国家目录。'
        : error.message;
    refs.status.textContent = '';
    refs.shell.dataset.route = document.body.dataset.route = 'error';
    setPages(`
        <div class="loading-page">
            <p class="journal-label">加载失败</p>
            <h1>暂时无法打开旅行档案</h1>
            <p class="page-copy" role="alert">${escapeHtml(explanation)}</p>
            <button class="paper-button" type="button" data-action="retry-load">重新加载</button>
        </div>
    `, '<div class="loading-page muted-page"></div>');
    refs.leftPage.querySelector('[data-action="retry-load"]').focus({ preventScroll: true });
}

function handleClearSearch(button) {
    const target = button.getAttribute('data-target');
    clearSearchRouteTimer();

    if (target === 'media') {
        const input = document.getElementById('mediaSearch');
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
        return;
    }

    if (target === 'ledger') {
        document.getElementById('ledgerSearch').value = '';
        updateLedgerRoute({ q: '' }, { replace: true, focusId: 'ledgerSearch', animate: false });
        return;
    }

    if (target === 'archive') {
        document.getElementById('archiveSearch').value = '';
        navigateTo({ name: 'archive', params: { q: '' } }, { replace: true, focusId: 'archiveSearch', animate: false, updateArchiveList: true });
    }
}

function getReadingRecords() {
    const contextRoute = parseRoute(lastReadingHash || '#ledger');
    if (contextRoute.name === 'ledger') return getLedgerRecords(contextRoute.params);
    if (contextRoute.name === 'place') return getPlaceRecords(contextRoute.params);
    if (contextRoute.name === 'trip') return getTripRecords(contextRoute.params.id);
    return travelModel.recordsDesc;
}

function getEntryNavigation(record) {
    const records = getReadingRecords();
    const index = records.findIndex(item => item.id === record.id);
    const chronological = [...records].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const chronologicalIndex = chronological.findIndex(item => item.id === record.id);

    return {
        index,
        total: records.length,
        previous: chronologicalIndex > 0 ? chronological[chronologicalIndex - 1] : null,
        next: chronologicalIndex >= 0 && chronologicalIndex < chronological.length - 1 ? chronological[chronologicalIndex + 1] : null
    };
}

async function deleteTravelRecord(record, authenticatedCapability = null) {
    const capability = authenticatedCapability || await detectWriterCapability();
    if (!capability.methods.has('DELETE')) {
        throw new Error('服务器写入服务版本过旧，请更新或重新启动服务后再删除记录。');
    }
    const response = await fetch(capability.endpoint, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'X-Travel-Token': capability.token },
        credentials: 'same-origin',
        body: JSON.stringify({ desc_md: record.desc_md }),
        signal: AbortSignal.timeout(60000)
    });
    const result = await response.json();
    if (!response.ok || !result.deleted) throw new Error(result.error || '未收到服务器的删除确认。');
    try {
        if (!await refreshTravelModel(getRefreshKey())) return { refreshFailed: false };
    }
    catch { return { refreshFailed: true }; }
    window.location.hash = lastReadingHash || '#ledger';
    syncRouteFromHash({ initial: true });
    return { refreshFailed: false };
}

function openPhotoViewer(photos, index = 0, trigger = document.activeElement) {
    if (!Array.isArray(photos) || photos.length === 0 || !getPhotoViewerRoot()) {
        return;
    }

    if (!photoViewerState) {
        photoViewerTrigger = trigger;
        photoViewerShellWasInert = Boolean(refs.shell?.inert);
        // 用独立的原生对话框进入顶层，保留背后的编辑器和删除确认状态。
        if (document.querySelector('dialog[open]')) {
            photoViewerDialog = document.createElement('dialog');
            photoViewerDialog.className = 'media-viewer-host';
            photoViewerDialog.setAttribute('aria-label', '媒体查看器');
            photoViewerDialog.addEventListener('cancel', event => {
                event.preventDefault();
                closePhotoViewerDialog();
            });
            document.body.append(photoViewerDialog);
            photoViewerDialog.showModal();
        }
    } else {
        releasePhotoViewerMedia();
    }
    if (refs.shell) refs.shell.inert = true;
    document.body.classList.add('media-viewer-open');
    photoViewerState = {
        photos,
        index: normalizePhotoIndex(index, photos.length),
        scale: 1,
        initialScale: 1,
        rotation: 0,
        translateX: 0,
        translateY: 0,
        videoVolume: DEFAULT_VIDEO_VOLUME,
        videoMuted: false,
        videoRate: 1
    };
    photoGestureState = createPhotoGestureState();
    renderPhotoViewer(trigger?.querySelector('img'));
}

// 视频切走后立即停播并释放源。用一张有上限的静态画面衔接下一项，不保留第二个播放器。
function snapshotViewerVideo(view) {
    const video = view?.media;
    if (!video?.matches('video') || video.readyState < 2 || !video.videoWidth || view.frame.hidden) return null;
    const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    const still = document.createElement('canvas');
    still.width = Math.max(1, Math.round(video.videoWidth * scale));
    still.height = Math.max(1, Math.round(video.videoHeight * scale));
    try {
        still.getContext('2d').drawImage(video, 0, 0, still.width, still.height);
    } catch {
        // 浏览器拒绝读取视频帧时保留舞台底色，继续切换。
        return null;
    }
    still.className = 'photo-viewer-media';
    still.style.width = video.style.width;
    still.style.height = video.style.height;
    const frame = view.frame.cloneNode(false);
    frame.append(still);
    return frame;
}

function renderPhotoViewer(previewImage) {
    const still = snapshotViewerVideo(photoViewerState?.view);
    releasePhotoViewerMedia();
    const previousPreview = document.querySelector('.photo-viewer-preview');
    const previousImage = document.querySelector('[data-photo-viewer-image]');
    const frame = previousImage?.closest('[data-photo-viewer-frame]');
    // 连续切换时复用最后实际显示的节点，保留已解码的图片和适配结果。
    const previousFrame = document.querySelector('[data-photo-viewer-previous]')
        || (previousImage?.complete && previousImage.naturalWidth
            && frame && !frame.hidden && frame.style.visibility !== 'hidden' ? frame : still);
    const root = getPhotoViewerRoot();
    if (!photoViewerState || !root) {
        return;
    }

    const photo = photoViewerState.photos[photoViewerState.index];
    const isVideo = photo.kind === 'video';
    const position = `${photoViewerState.index + 1} / ${photoViewerState.photos.length}`;
    const navigationDisabled = photoViewerState.photos.length <= 1 ? ' disabled' : '';

    const viewerHtml = `
        <div class="photo-viewer" data-photo-viewer>
            <div class="photo-viewer-backdrop" data-action="close-photo-viewer"></div>
            <section class="photo-viewer-panel${isVideo ? ' has-video' : ''}" ${photoViewerDialog ? '' : 'role="dialog" aria-modal="true" aria-label="媒体查看器"'} tabindex="-1">
                <div class="photo-viewer-toolbar">
                    <details class="photo-viewer-info">
                        <summary class="photo-viewer-control" aria-label="文件说明" title="文件说明">${renderPhotoViewerControlIcon('info')}</summary>
                        <div class="photo-viewer-description">
                            <strong>${escapeHtml(photo.alt || photo.name || '旅行媒体')}</strong>
                            <span data-viewer-dimensions></span>
                        </div>
                    </details>
                    <div class="photo-viewer-nav-group photo-viewer-control-group" aria-label="媒体切换">
                        <button class="photo-viewer-control" type="button" data-action="photo-prev" data-photo-action="prev" aria-label="上一项媒体" aria-keyshortcuts="ArrowLeft"${navigationDisabled}>${renderPhotoViewerControlIcon('previous')}</button>
                        <span class="photo-viewer-count" aria-live="polite">${escapeHtml(position)}</span>
                        <button class="photo-viewer-control" type="button" data-action="photo-next" data-photo-action="next" aria-label="下一项媒体" aria-keyshortcuts="ArrowRight"${navigationDisabled}>${renderPhotoViewerControlIcon('next')}</button>
                    </div>
                </div>
                <button class="photo-viewer-control photo-viewer-close" type="button" data-action="close-photo-viewer" aria-label="关闭媒体查看器">${renderPhotoViewerControlIcon('close')}</button>
                <div class="photo-viewer-stage" data-photo-viewer-stage>
                    ${isVideo
                        ? `<div class="photo-viewer-media-frame" data-photo-viewer-frame>
                            <video class="photo-viewer-media video-viewer-video" data-photo-viewer-media data-video-viewer-video data-media-name="${escapeHtml(photo.name || '')}" src="${escapeHtml(photo.src)}" preload="metadata" playsinline aria-label="${escapeHtml(photo.alt)}"></video>
                           </div>
                           <button class="video-viewer-big-play" type="button" data-video-action="toggle-play" aria-label="播放视频">${renderVideoPlaybackIcon()}</button>`
                        : `<div class="photo-viewer-media-frame photo-viewer-image-frame" data-photo-viewer-frame style="visibility: hidden">
                            <img class="photo-viewer-media photo-viewer-image" data-photo-viewer-media data-photo-viewer-image data-media-name="${escapeHtml(photo.name || '')}" alt="${escapeHtml(photo.alt)}" decoding="async" draggable="false">
                        </div>`}
                    <div class="photo-viewer-loading" data-photo-viewer-loading role="status" hidden>加载中…</div>
                    <div class="photo-viewer-notice" role="status"></div>
                    <div class="photo-viewer-media-error" data-photo-viewer-media-error role="status" hidden>
                        <span data-media-error-message></span>
                        <button class="paper-button" type="button" data-photo-action="retry">重新加载${isVideo ? '视频' : '图片'}</button>
                    </div>
                </div>
                ${isVideo ? renderVideoControls() : renderPhotoControls()}
                <p class="photo-viewer-caption">${renderPhotoViewerCaption(photo)}</p>
            </section>
        </div>
    `;

    const viewer = root.querySelector('[data-photo-viewer]');
    if (viewer) {
        // 保留全屏宿主和舞台，切换时沿用当前背景，不回退到默认色。
        const template = document.createElement('template');
        template.innerHTML = viewerHtml;
        const nextViewer = template.content;
        const stage = viewer.querySelector('[data-photo-viewer-stage]');
        stage.replaceChildren(...nextViewer.querySelector('[data-photo-viewer-stage]').childNodes);
        stage.classList.remove('is-media-error');
        viewer.querySelector('.photo-viewer-panel').classList.toggle('has-video', isVideo);
        viewer.querySelector('.photo-viewer-count').textContent = position;
        for (const selector of ['.photo-viewer-controls', '.photo-viewer-caption', '.photo-viewer-info']) {
            viewer.querySelector(selector).replaceWith(nextViewer.querySelector(selector));
        }
    } else {
        // 关闭时只移除查看器本身，模板两端的缩进不能作为兄弟文本节点留在宿主上。
        root.insertAdjacentHTML('beforeend', viewerHtml.trim());
    }

    enhanceCustomSelects(root.querySelector('[data-photo-viewer]'));
    // 只有查看器舞台需要阻止原生滚动，附件页的滚轮交给浏览器合成线程。
    if (!viewer) root.querySelector('[data-photo-viewer-stage]').addEventListener('wheel', handlePhotoWheel, { passive: false });
    const panel = root.querySelector('.photo-viewer-panel');
    const view = {
        controller: new AbortController(),
        stage: panel.querySelector('[data-photo-viewer-stage]'),
        frame: panel.querySelector('[data-photo-viewer-frame]'),
        media: panel.querySelector('[data-photo-viewer-media]'),
        info: panel.querySelector('.photo-viewer-info'),
        zoom: panel.querySelector('[data-photo-viewer-zoom]')
    };
    photoViewerState.view = view;
    const { signal } = view.controller;
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    syncViewerFullscreenButton();
    view.info.addEventListener('toggle', syncPhotoViewerInfo, { signal });
    void updatePhotoViewerFileSize(photo, root.querySelector('[data-photo-viewer-size]'), signal).then(syncPhotoViewerInfo);
    observePhotoViewerStage();

    if (previousFrame) {
        previousFrame.removeAttribute('data-photo-viewer-frame');
        previousFrame.setAttribute('data-photo-viewer-previous', '');
        const oldImage = previousFrame.querySelector('img');
        oldImage?.removeAttribute('data-photo-viewer-image');
        oldImage?.removeAttribute('data-photo-viewer-media');
        previousFrame.setAttribute('aria-hidden', 'true');
        previousFrame.inert = true;
        previousFrame.style.pointerEvents = 'none';
        view.stage.append(previousFrame);
    } else if (previousPreview) {
        // 第一张原图还未解码就切换时，沿用已经显示的缩略图。
        view.stage.append(previousPreview);
    }
    photoViewerLoadingTimer = window.setTimeout(() => {
        if (!signal.aborted) view.stage.querySelector('[data-photo-viewer-loading]').hidden = false;
    }, PHOTO_VIEWER_LOADING_DELAY_MS);

    if (isVideo) {
        syncVideoMoreControlsLayout();
        const video = getViewerVideo();
        if (video) {
            if (previewImage?.complete && previewImage.naturalWidth) video.poster = previewImage.currentSrc;
            video.volume = photoViewerState.videoVolume;
            video.muted = photoViewerState.videoMuted;
            video.playbackRate = photoViewerState.videoRate;
            for (const eventName of ['durationchange', 'timeupdate', 'play', 'pause', 'ended', 'volumechange', 'ratechange']) {
                video.addEventListener(eventName, syncVideoViewerControls, { signal });
            }
            video.addEventListener('click', handleViewerVideoClick, { signal });
            video.addEventListener('seeked', handleViewerVideoSeeked, { signal });
            // 等首帧实际呈现后再取色，避免 loadeddata 时读到透明像素；播放期间不再改变背景。
            let backgroundAttempts = 0;
            const updateBackground = () => {
                if (signal.aborted) return;
                if (updatePhotoViewerBackground(video) === false && ++backgroundAttempts < 6) {
                    view.colorTimer = window.setTimeout(updateBackground, 80);
                }
            };
            if (typeof video.requestVideoFrameCallback === 'function') {
                view.videoFrame = video.requestVideoFrameCallback(updateBackground);
            } else {
                if (video.readyState >= 2) updateBackground();
                else video.addEventListener('loadeddata', updateBackground, { once: true, signal });
            }
            video.addEventListener('loadedmetadata', () => {
                if (video !== getViewerVideo()) return;
                fitPhotoToStage();
                syncVideoViewerControls();
                clearPhotoViewerLoading();
                // 仅预载元数据的浏览器可能要点播放才有首帧，不让上一张照片滞留在视频上。
                if (video.readyState < 2) view.posterTimer = window.setTimeout(finishPhotoHandoff, 200);
            }, { signal });
            video.addEventListener('loadeddata', () => {
                window.clearTimeout(view.posterTimer);
                finishPhotoHandoff();
            }, { once: true, signal });
            if (video.readyState >= 1) {
                fitPhotoToStage();
                clearPhotoViewerLoading();
                finishPhotoHandoff();
            }
            else updatePhotoViewerTransform();
            syncVideoViewerControls();
        }
        return;
    }

    syncPhotoMoreControlsLayout();
    const image = getPhotoViewerRoot()?.querySelector('[data-photo-viewer-image]');
    if (!previousFrame && !previousPreview && previewImage?.complete && previewImage.naturalWidth && image) {
        // 点击后先复用已经解码的缩略图，原图仍独立读取，避免大文件让舞台长时间空白。
        const preview = previewImage.cloneNode(false);
        preview.className = 'photo-viewer-preview';
        preview.dataset.photoPreviewSource = photo.src;
        preview.removeAttribute('data-src');
        preview.loading = 'eager';
        preview.alt = '';
        preview.setAttribute('aria-hidden', 'true');
        view.stage.append(preview);
    }
    if (image) {
        image.addEventListener('load', () => { void revealPhotoViewerImage(image); }, { once: true, signal });
        void loadOriginalImage(image, photo.src);
    }
}

async function revealPhotoViewerImage(image) {
    try {
        if (typeof image.decode === 'function') await image.decode();
    } catch {
        if (image === getViewerMedia()) showViewerMediaError(image);
        return;
    }
    if (image !== getViewerMedia()) return;
    photoViewerRevealFrame = requestAnimationFrame(() => {
        photoViewerRevealFrame = null;
        // 解码及下一帧等待期间可能已经切图或关闭，旧任务不能更新当前舞台。
        if (image !== getViewerMedia()) return;
        fitPhotoToStage();
        updatePhotoViewerBackground(image);
        image.closest('[data-photo-viewer-frame]').style.visibility = '';
        clearPhotoViewerLoading();
        finishPhotoHandoff();
    });
}

function finishPhotoHandoff() {
    // 新图已完全不透明，只淡出上方旧图，不让底色透过两层相纸。
    const view = photoViewerState?.view;
    if (view?.handoff) return;
    for (const selector of ['.photo-viewer-preview', '[data-photo-viewer-previous]']) {
        const layer = getPhotoViewerRoot()?.querySelector(selector);
        if (!layer) continue;
        if (!view || !layer.animate || prefersReducedMotion()) {
            layer.remove();
            continue;
        }
        // 缩略图按舞台等比铺放，小原图最多按本身尺寸显示。先对齐边界再淡出，不拉伸原图。
        let ratio = 1;
        if (view.box && layer.naturalWidth && layer.dataset.photoPreviewSource === photoViewerState.photos[photoViewerState.index].src) {
            const previewScale = Math.min(view.box.clientWidth / layer.naturalWidth, view.box.clientHeight / layer.naturalHeight);
            ratio = parseFloat(view.media.style.width) / (layer.naturalWidth * previewScale);
        }
        const animation = ratio > 0 && ratio < .99
            ? layer.animate([{ opacity: 1, transform: 'scale(1)' },
                { opacity: 1, transform: `scale(${ratio})`, offset: .65 },
                { opacity: 0, transform: `scale(${ratio})` }], { duration: 190, easing: 'ease-out' })
            : layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 135, easing: 'ease-out' });
        view.handoff = { layer, animation };
        animation.onfinish = () => {
            layer.remove();
            view.handoff = null;
        };
    }
}

function clearPhotoViewerLoading() {
    if (photoViewerRevealFrame !== null) {
        cancelAnimationFrame(photoViewerRevealFrame);
        photoViewerRevealFrame = null;
    }
    window.clearTimeout(photoViewerLoadingTimer);
    photoViewerLoadingTimer = null;
    const notice = getPhotoViewerRoot()?.querySelector('[data-photo-viewer-loading]');
    if (notice) notice.hidden = true;
}

function updatePhotoViewerBackground(media) {
    if (media !== getViewerMedia()) return;
    const stage = media.closest('[data-photo-viewer-stage]');
    if (!stage) return;
    try {
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 32;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return;
        context.drawImage(media, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        // 部分浏览器的首帧暂不可读，仅对此情况短暂重试，不采样后续播放画面。
        if (media.matches?.('[data-video-viewer-video]') && !pixels.some((value, index) => index % 4 === 3 && value)) return false;
        const next = getPhotoViewerBackgroundColor(pixels, canvas.width, canvas.height);
        const old = stage.style.getPropertyValue?.('--viewer-screen');
        stage.style.setProperty('--viewer-screen', next);
        // 底色跨越明暗时仅让旧衬纸淡出。新媒体始终不透明，避免逐帧重绘整块舞台。
        if (old && old !== next && stage.animate && !prefersReducedMotion()) {
            const backing = document.createElement('div');
            backing.className = 'photo-viewer-backing';
            backing.style.background = old;
            stage.prepend(backing);
            const transition = backing.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' });
            transition.onfinish = transition.oncancel = () => backing.remove();
        }
        return true;
    } catch {
        // 媒体不可读取像素时沿用当前底色，不影响查看和播放。
    }
}

function getPhotoViewerBackgroundColor(pixels, width, height) {
    // 从低饱和的纸灰色阶中选色，避免鲜艳背景干扰照片本身。
    const palette = [
        ['#e3dfd5', 227, 223, 213],
        ['#a9aaa4', 169, 170, 164],
        ['#636966', 99, 105, 102],
        ['#3a3e3b', 58, 62, 59]
    ];
    const scores = palette.map(() => 0);
    let weight = 0;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (x >= 2 && x < width - 2 && y >= 2 && y < height - 2) continue;
            const offset = (y * width + x) * 4;
            const alpha = pixels[offset + 3] / 255;
            if (!alpha) continue;
            weight += alpha;
            palette.forEach(([, red, green, blue], index) => {
                const distance = 0.2126 * (pixels[offset] - red) ** 2
                    + 0.7152 * (pixels[offset + 1] - green) ** 2
                    + 0.0722 * (pixels[offset + 2] - blue) ** 2;
                // 对接近背景的边缘像素加大惩罚，避免黑白混合边缘被平均成灰色。
                scores[index] += alpha / (400 + distance);
            });
        }
    }
    if (!weight) return '#b8b5ad';
    return palette[scores.indexOf(Math.min(...scores))][0];
}

function cancelPhotoHandoff(view) {
    if (!view?.handoff) return;
    view.handoff.animation.cancel();
    view.handoff.layer.remove();
    view.handoff = null;
}

function releasePhotoViewerMedia() {
    clearPhotoViewerLoading();
    stopObservingPhotoViewerStage();
    stopPhotoRotation();
    const view = photoViewerState?.view;
    if (!view) return;
    view.controller.abort();
    window.clearTimeout(view.noticeTimer);
    cancelPhotoHandoff(view);
    const media = view.media;
    if (media.matches('video')) {
        if (view.videoFrame !== undefined) media.cancelVideoFrameCallback?.(view.videoFrame);
        window.clearTimeout(view.colorTimer);
        window.clearTimeout(view.posterTimer);
        media.pause();
        media.removeAttribute('src');
        media.load();
    } else {
        releaseOriginalImage(media);
        if (view.frame.style.visibility === 'hidden') media.removeAttribute('src');
    }
}

function closePhotoViewerDialog() {
    releasePhotoViewerMedia();
    document.querySelector('[data-photo-viewer]')?.remove();
    photoViewerState = null;
    photoViewerDialog?.close();
    photoViewerDialog?.remove();
    photoViewerDialog = null;
    photoGestureState = createPhotoGestureState();
    if (refs.shell) refs.shell.inert = photoViewerShellWasInert;
    document.body.classList.remove('media-viewer-open');
    const target = photoViewerTrigger?.isConnected ? photoViewerTrigger : document.querySelector('dialog[open]') || refs.stage;
    target?.focus({ preventScroll: true });
    photoViewerTrigger = null;
}

function getPhotoViewerRoot() {
    if (photoViewerDialog) return photoViewerDialog;
    return document.body;
}

function getPhotoViewerItems(button) {
    const media = photoSleeveMedia.get(button.closest('.photo-sleeve'));
    if (media) return media;
    const buttons = Array.from(button.closest('.photo-sleeve, [data-media-viewer-group]')?.querySelectorAll('[data-action="open-media-viewer"]:not([hidden])') || [button]);
    return buttons.map(item => ({
        kind: item.dataset.mediaKind === 'video' ? 'video' : 'image',
        name: item.dataset.mediaName || '',
        blob: item.mediaBlob,
        src: item.dataset.mediaSrc || '',
        alt: item.dataset.mediaAlt || '旅行媒体'
    })).filter(item => item.src);
}

function renderVideoControls() {
    return `
        <div class="photo-viewer-controls video-viewer-controls" aria-label="视频播放与画面控制">
            <div class="video-viewer-primary-controls">
                <button class="photo-viewer-control video-viewer-skip" type="button" data-video-action="rewind" aria-label="后退 10 秒">−10s</button>
                <button class="photo-viewer-control video-viewer-play" type="button" data-video-action="toggle-play" data-video-play aria-label="播放视频">${renderVideoPlaybackIcon()}</button>
                <button class="photo-viewer-control video-viewer-skip" type="button" data-video-action="forward" aria-label="前进 10 秒">+10s</button>
            </div>
            <span class="video-viewer-seek-label"><input class="video-viewer-range video-viewer-seek" type="range" min="0" max="0" step="0.05" value="0" data-video-seek aria-label="播放进度"></span>
            <button class="photo-viewer-control video-viewer-more-toggle" type="button" data-video-action="toggle-controls" data-video-more-toggle aria-expanded="false" aria-label="展开更多视频控制">
                <span>更多</span>
                <svg class="video-viewer-more-icon" viewBox="0 0 12 8" aria-hidden="true" focusable="false"><path d="M1 6.5 6 1.5l5 5"></path></svg>
            </button>
            <output class="video-viewer-time" data-video-time>00:00 / --:--</output>
            ${renderTransformControls('视频', 'video-viewer-transform-controls')}
            <div class="video-viewer-secondary-controls">
                <button class="photo-viewer-control video-viewer-mute" type="button" data-video-action="toggle-mute" data-video-mute aria-label="静音">静音</button>
                <label class="video-viewer-volume-label"><span class="video-viewer-volume-text" aria-hidden="true">音量</span><input class="video-viewer-range video-viewer-volume" type="range" min="0" max="1" step="0.05" value="${DEFAULT_VIDEO_VOLUME}" data-video-volume aria-label="音量"></label>
                <label class="video-viewer-rate-label"><span>倍速</span><select id="videoPlaybackRate" data-custom-select data-video-rate aria-label="播放速度"><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
                <button class="photo-viewer-control video-viewer-fullscreen" type="button" data-video-action="fullscreen" aria-label="全屏播放">全屏</button>
                <button class="photo-viewer-control" type="button" data-action="download-media" aria-label="下载原视频">下载</button>
            </div>
        </div>`;
}

function syncVideoMoreControlsLayout() {
    const controls = getPhotoViewerRoot()?.querySelector('.video-viewer-controls');
    if (!controls) return;
    const layout = isMobileLayout() ? 'mobile' : 'desktop';
    if (controls.dataset.videoControlsLayout === layout) return;
    if (layout === 'mobile') setVideoMoreControlsOpen(false);
    controls.dataset.videoControlsLayout = layout;
}

function setVideoMoreControlsOpen(isOpen) {
    const controls = getPhotoViewerRoot()?.querySelector('.video-viewer-controls');
    const toggle = controls?.querySelector('[data-video-more-toggle]');
    if (!controls || !toggle) return;
    controls.classList.toggle('is-more-open', isOpen);
    toggle.setAttribute('aria-expanded', String(isOpen));
    toggle.setAttribute('aria-label', isOpen ? '收起更多视频控制' : '展开更多视频控制');
    schedulePhotoViewerFit();
}

function renderPhotoControls() {
    return `
        <div class="photo-viewer-controls photo-viewer-image-controls" aria-label="图片显示控制">
            <div class="photo-viewer-image-primary-controls">
                ${renderRotateControls('图片旋转')}
            </div>
            <button class="photo-viewer-control photo-viewer-more-toggle" type="button" data-photo-action="toggle-controls" data-photo-more-toggle aria-expanded="false" aria-label="展开更多图片控制">
                <span>更多</span>
                <svg class="video-viewer-more-icon" viewBox="0 0 12 8" aria-hidden="true" focusable="false"><path d="M1 6.5 6 1.5l5 5"></path></svg>
            </button>
            <div class="photo-viewer-image-secondary-controls">
                ${renderZoomControls('图片缩放')}
                <button class="photo-viewer-control photo-viewer-reset" type="button" data-action="photo-reset" data-photo-action="reset" aria-label="恢复到初始适配比例">适应</button>
                <div class="photo-viewer-image-tail-controls">
                    <button class="photo-viewer-control" type="button" data-action="download-media" aria-label="下载原图片">下载</button>
                    <button class="photo-viewer-control photo-viewer-fullscreen" type="button" data-action="photo-fullscreen" data-photo-action="fullscreen" aria-label="全屏查看图片">全屏</button>
                </div>
            </div>
        </div>`;
}

function syncPhotoMoreControlsLayout() {
    const controls = getPhotoViewerRoot()?.querySelector('.photo-viewer-image-controls');
    if (!controls) return;
    const layout = isMobileLayout() ? 'mobile' : 'desktop';
    if (controls.dataset.photoControlsLayout === layout) return;
    if (layout === 'mobile') setPhotoMoreControlsOpen(false);
    controls.dataset.photoControlsLayout = layout;
}

function setPhotoMoreControlsOpen(isOpen) {
    const controls = getPhotoViewerRoot()?.querySelector('.photo-viewer-image-controls');
    const toggle = controls?.querySelector('[data-photo-more-toggle]');
    if (!controls || !toggle) return;
    controls.classList.toggle('is-more-open', isOpen);
    toggle.setAttribute('aria-expanded', String(isOpen));
    toggle.setAttribute('aria-label', isOpen ? '收起更多图片控制' : '展开更多图片控制');
    schedulePhotoViewerFit();
}

function renderTransformControls(mediaLabel, className = '') {
    return `<div class="photo-viewer-transform-controls${className ? ` ${className}` : ''}" aria-label="${mediaLabel}画面控制">
        ${renderZoomControls(`${mediaLabel}缩放`)}
        <span class="photo-viewer-control-divider" aria-hidden="true"></span>
        ${renderRotateControls(`${mediaLabel}旋转`)}
        <button class="photo-viewer-control photo-viewer-reset" type="button" data-action="photo-reset" data-photo-action="reset" aria-label="恢复到初始适配比例">适应</button>
    </div>`;
}

function renderRotateControls(label) {
    return `<div class="photo-viewer-rotate-group photo-viewer-control-group" aria-label="${label}">
        <button class="photo-viewer-control" type="button" data-action="photo-rotate-left" data-photo-action="rotate-left" aria-label="向左旋转">${renderPhotoViewerControlIcon('rotate-left')}</button>
        <button class="photo-viewer-control" type="button" data-action="photo-rotate-right" data-photo-action="rotate-right" aria-label="向右旋转">${renderPhotoViewerControlIcon('rotate-right')}</button>
    </div>`;
}

function renderPhotoViewerControlIcon(name) {
    const paths = {
        previous: '<path d="m15 18-6-6 6-6"></path>',
        next: '<path d="m9 18 6-6-6-6"></path>',
        close: '<path d="M6 6l12 12M18 6 6 18"></path>',
        info: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v.4M10.5 11h1.5v5m-1.5 0h3"></path>',
        minus: '<path d="M5 12h14"></path>',
        plus: '<path d="M12 5v14M5 12h14"></path>',
        'rotate-left': '<path d="M8 7H3V2M3.6 6.6A9 9 0 1 1 3 15"></path>',
        'rotate-right': '<path d="M16 7h5V2M20.4 6.6A9 9 0 1 0 21 15"></path>'
    };
    return `<svg class="photo-viewer-control-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths[name] || ''}</svg>`;
}

function renderVideoPlaybackIcon(isPlaying = false) {
    return `<svg class="video-viewer-play-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path data-video-play-icon d="${isPlaying ? VIDEO_PAUSE_ICON_PATH : VIDEO_PLAY_ICON_PATH}"></path></svg>`;
}

function renderZoomControls(label) {
    return `<div class="photo-viewer-zoom-group photo-viewer-control-group" aria-label="${label}">
        <button class="photo-viewer-control" type="button" data-action="photo-zoom-out" data-photo-action="zoom-out" aria-label="缩小">${renderPhotoViewerControlIcon('minus')}</button>
        <span class="photo-viewer-zoom" data-photo-viewer-zoom>100%</span>
        <button class="photo-viewer-control" type="button" data-action="photo-zoom-in" data-photo-action="zoom-in" aria-label="放大">${renderPhotoViewerControlIcon('plus')}</button>
    </div>`;
}

function handlePhotoViewerAction(action) {
    if (!photoViewerState) {
        return;
    }

    switch (action) {
        case 'retry':
            if (!photoViewerState.view?.stage.classList.contains('is-media-error')) return;
            resetPhotoTransform({ render: false });
            renderPhotoViewer();
            break;
        case 'prev':
            showPhotoAt(photoViewerState.index - 1);
            break;
        case 'next':
            showPhotoAt(photoViewerState.index + 1);
            break;
        case 'zoom-in':
            zoomPhoto(1.16);
            break;
        case 'zoom-out':
            zoomPhoto(0.86);
            break;
        case 'reset':
            resetPhotoTransform({ render: false });
            fitPhotoToStage();
            break;
        case 'rotate-left':
            rotatePhoto(-90);
            break;
        case 'rotate-right':
            rotatePhoto(90);
            break;
        case 'toggle-controls':
            setPhotoMoreControlsOpen(!getPhotoViewerRoot()?.querySelector('.photo-viewer-image-controls')?.classList.contains('is-more-open'));
            break;
        case 'fullscreen':
            void toggleViewerFullscreen().catch(showViewerFullscreenError);
            break;
        default:
            break;
    }
}

function getViewerVideo() {
    return getPhotoViewerRoot()?.querySelector('[data-video-viewer-video]') || null;
}

function handleVideoViewerAction(action) {
    const video = getViewerVideo();
    if (!video) return;
    switch (action) {
        case 'toggle-play':
            if (video.paused || video.ended) {
                void video.play().catch(error => {
                    // 首帧前立即暂停会让 play() 被浏览器取消，不能误报解码失败。
                    if (video !== getViewerVideo() || (error?.name === 'AbortError' && !video.error)) return;
                    showVideoPlaybackError();
                });
            } else video.pause();
            break;
        case 'rewind':
            video.currentTime = clamp(video.currentTime - 10, 0, Number.isFinite(video.duration) ? video.duration : video.currentTime);
            break;
        case 'forward':
            video.currentTime = clamp(video.currentTime + 10, 0, Number.isFinite(video.duration) ? video.duration : video.currentTime + 10);
            break;
        case 'toggle-mute':
            video.muted = !video.muted;
            photoViewerState.videoMuted = video.muted;
            break;
        case 'toggle-controls':
            setVideoMoreControlsOpen(!getPhotoViewerRoot()?.querySelector('.video-viewer-controls')?.classList.contains('is-more-open'));
            break;
        case 'fullscreen':
            void toggleViewerFullscreen().catch(showViewerFullscreenError);
            break;
        default:
            break;
    }
    syncVideoViewerControls();
}

async function toggleViewerFullscreen() {
    if (document.fullscreenElement) {
        await document.exitFullscreen?.();
        return;
    }
    const viewer = getPhotoViewerRoot()?.querySelector('[data-photo-viewer]');
    if (viewer) await viewer.requestFullscreen();
}

function syncViewerFullscreenButton() {
    const viewer = getPhotoViewerRoot()?.querySelector('[data-photo-viewer]');
    if (!viewer) return;
    const isFullscreen = document.fullscreenElement === viewer;
    for (const button of viewer.querySelectorAll('[data-photo-action="fullscreen"], [data-video-action="fullscreen"]')) {
        button.textContent = isFullscreen ? '退出全屏' : '全屏';
        button.setAttribute('aria-label', isFullscreen ? '退出全屏'
            : button.matches('[data-video-action]') ? '全屏播放' : '全屏查看图片');
        button.setAttribute('aria-pressed', String(isFullscreen));
    }
}

function syncPhotoViewerInfo() {
    const view = photoViewerState?.view;
    if (!view?.info?.open) return;
    const { width, height } = getViewerMediaSourceSize(view.media);
    const size = getPhotoViewerRoot().querySelector('[data-photo-viewer-size]')?.textContent;
    view.info.querySelector('[data-viewer-dimensions]').textContent = [
        view.media.matches('video') ? '视频' : '图片',
        width && height ? `${width} × ${height} 像素` : '',
        size?.replace(' ', '\u00a0')
    ].filter(Boolean).join(' · ');
}

function renderPhotoViewerCaption(photo) {
    const name = String(photo.name || getMediaFileName(photo.src) || photo.alt || '旅行媒体');
    const label = String(photo.alt || name);
    const title = label.endsWith(` · ${name}`) ? label.slice(0, -(name.length + 3)) : '';
    const characters = Array.from(name);
    const tailLength = Math.min(12, characters.length);
    const head = characters.slice(0, characters.length - tailLength).join('');
    const tail = characters.slice(characters.length - tailLength).join('');
    const separator = '<span class="photo-viewer-caption-separator" aria-hidden="true">·</span>';
    return `${title ? `<span class="photo-viewer-caption-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>${separator}` : ''}
        <span class="photo-viewer-filename" title="${escapeHtml(name)}" aria-label="${escapeHtml(name)}"><span class="photo-viewer-filename-head" aria-hidden="true">${escapeHtml(head)}</span><span class="photo-viewer-filename-tail" aria-hidden="true">${escapeHtml(tail)}</span></span>
        ${separator}
        <span class="photo-viewer-file-size" data-photo-viewer-size aria-live="polite">读取大小中…</span>`;
}

function formatMediaFileSize(bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = bytes > 0 ? Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1) : 0;
    return `${Number((bytes / (1024 ** index)).toFixed(index ? 2 : 0))} ${units[index]}`;
}

async function fetchMediaFileSize(src, signal) {
    const timeout = AbortSignal.timeout(10000);
    const response = await fetch(src, {
        method: 'HEAD',
        credentials: 'same-origin',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    const length = response.headers.get('Content-Length');
    if (!response.ok || !/^\d+$/.test(length || '') || !Number.isSafeInteger(Number(length))) {
        throw new Error('无法读取文件大小');
    }
    return Number(length);
}

async function updatePhotoViewerFileSize(photo, sizeLabel, signal) {
    if (!sizeLabel || signal?.aborted) return;
    let request;
    const discard = () => {
        if (mediaFileSizeCache.get(photo.src) === request) mediaFileSizeCache.delete(photo.src);
    };
    try {
        let bytes = photo.blob?.size;
        if (bytes === undefined) {
            request = mediaFileSizeCache.get(photo.src);
            if (!request) {
                request = fetchMediaFileSize(photo.src, signal);
                mediaFileSizeCache.set(photo.src, request);
                signal?.addEventListener('abort', discard, { once: true });
                if (mediaFileSizeCache.size > 256) mediaFileSizeCache.delete(mediaFileSizeCache.keys().next().value);
            }
            bytes = await request;
        }
        if (!signal?.aborted && sizeLabel.isConnected) sizeLabel.textContent = formatMediaFileSize(bytes);
    } catch {
        discard();
        if (!signal?.aborted && sizeLabel.isConnected) sizeLabel.textContent = '大小未知';
    } finally {
        signal?.removeEventListener('abort', discard);
    }
}

function showViewerNotice(message) {
    const view = photoViewerState?.view;
    const notice = view?.stage.querySelector('.photo-viewer-notice');
    if (!notice) {
        const caption = getPhotoViewerRoot()?.querySelector('.photo-viewer-caption');
        if (caption) caption.textContent = message;
        return;
    }
    // 短横屏会收起底部说明。暂时的操作反馈独立显示，保留文件名与尺寸。
    window.clearTimeout(view.noticeTimer);
    notice.textContent = message;
    view.noticeTimer = window.setTimeout(() => { notice.textContent = ''; }, 5000);
}

function showViewerFullscreenError() {
    showViewerNotice('无法切换全屏，请检查浏览器是否支持或允许全屏。');
}

function handleViewerVideoClick(event) {
    event.preventDefault();
    event.stopPropagation();
    if (photoGestureState.suppressClick) {
        photoGestureState.suppressClick = false;
        return;
    }
    handleVideoViewerAction('toggle-play');
}

function syncVideoViewerControls(event) {
    const video = getViewerVideo();
    const root = getPhotoViewerRoot();
    if (!video || !root) return;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const seek = root.querySelector('[data-video-seek]');
    if (seek) {
        // 原生滑块拖动和媒体定位期间不回写范围或数值，避免真机触摸位置被重置。
        if (duration > 0 && !video.seeking && photoGestureState.videoSeekPointerId === null && photoGestureState.videoSeekTarget === null) {
            if (seek.max !== String(duration)) seek.max = String(duration);
            const position = String(clamp(video.currentTime || 0, 0, duration));
            if (seek.value !== position) seek.value = position;
        }
    }
    syncVideoRangeProgress(seek);
    const time = root.querySelector('[data-video-time]');
    if (time) {
        const displayedTime = photoGestureState.videoSeekPointerId !== null || photoGestureState.videoSeekTarget !== null
            ? Number(seek?.value) : video.currentTime;
        const clock = `${formatVideoTime(displayedTime)} / ${duration ? formatVideoTime(duration) : '--:--'}`;
        if (time.textContent !== clock) time.textContent = clock;
    }
    // 高频进度事件不重建播放图标、音量及倍速。对应状态事件会立即更新它们。
    if (event?.type === 'timeupdate' || event?.target === seek) return;
    const volume = root.querySelector('[data-video-volume]');
    if (volume) volume.value = String(video.volume);
    syncVideoRangeProgress(volume);
    const rate = root.querySelector('[data-video-rate]');
    if (rate && document.activeElement !== rate) rate.value = String(video.playbackRate);
    const play = root.querySelector('[data-video-play]');
    const bigPlay = root.querySelector('.video-viewer-big-play');
    const isPlaying = !video.paused && !video.ended;
    if (play && play.getAttribute('aria-pressed') !== String(isPlaying)) {
        play.querySelector('[data-video-play-icon]')?.setAttribute('d', isPlaying ? VIDEO_PAUSE_ICON_PATH : VIDEO_PLAY_ICON_PATH);
        play.setAttribute('aria-label', isPlaying ? '暂停视频' : '播放视频');
        play.setAttribute('aria-pressed', String(isPlaying));
    }
    if (bigPlay) {
        bigPlay.hidden = isPlaying;
        bigPlay.setAttribute('aria-label', video.ended ? '重新播放视频' : '播放视频');
    }
    const mute = root.querySelector('[data-video-mute]');
    const isMuted = video.muted || video.volume === 0;
    if (mute && mute.getAttribute('aria-pressed') !== String(isMuted)) {
        mute.textContent = isMuted ? '静音' : '声音';
        mute.setAttribute('aria-label', isMuted ? '恢复声音' : '静音');
        mute.setAttribute('aria-pressed', String(isMuted));
    }

    if (photoViewerState) {
        photoViewerState.videoVolume = video.volume;
        photoViewerState.videoMuted = video.muted;
        photoViewerState.videoRate = video.playbackRate;
    }
}

function handleViewerVideoSeeked(event) {
    if (event.target !== getViewerVideo() || event.target.seeking) return;
    photoGestureState.videoSeekTarget = null;
    syncVideoViewerControls();
}

function commitVideoSeek(seek) {
    const video = getViewerVideo();
    const target = Number(seek.value);
    // 元数据尚不可用时不能以 0 作为时长执行跳转。
    if (!video || video.readyState < 1 || !Number.isFinite(video.duration) || video.duration <= 0 || !Number.isFinite(target)) return;
    const nextTime = clamp(target, 0, video.duration);
    if (photoGestureState.videoSeekTarget === nextTime) return;
    if (!video.seeking && Math.abs(video.currentTime - nextTime) < 0.05) return;
    photoGestureState.videoSeekTarget = nextTime;
    video.currentTime = nextTime;
}

function syncVideoRangeProgress(range) {
    if (!range) return;
    const min = Number(range.min) || 0;
    const max = Number(range.max) || 0;
    const value = Number(range.value) || 0;
    const progress = max > min ? clamp((value - min) / (max - min), 0, 1) * 100 : 0;
    const percent = `${progress}%`;
    if (range.style.getPropertyValue('--video-range-progress') !== percent) {
        range.style.setProperty('--video-range-progress', percent);
    }
}

function formatVideoTime(value) {
    const seconds = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    return hours
        ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
        : `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function showVideoPlaybackError() {
    const video = getViewerVideo();
    if (video?.error) {
        showViewerMediaError(video);
        return;
    }
    showViewerNotice('视频暂时无法播放，请重试或检查视频编码格式。');
}

function handleMediaLoadError(event) {
    const media = event.target;
    if (!media?.matches?.('.photo-sleeve-button img, .photo-sleeve-button video, [data-photo-viewer-media]')) return;

    const sleeveButton = media.closest?.('.photo-sleeve-button');
    if (sleeveButton) {
        const message = `预览不可用：${sleeveButton.dataset.mediaName}，点击查看原文件。`;
        sleeveButton.classList.remove('is-media-ready');
        sleeveButton.classList.add('is-media-error');
        sleeveButton.setAttribute('aria-label', message);
        sleeveButton.title = message;
        sleeveButton.querySelector('.photo-sleeve-media-error')?.removeAttribute('hidden');
        return;
    }

    showViewerMediaError(media);
}

function showViewerMediaError(media) {
    if (media !== getViewerMedia()) return;
    clearPhotoViewerLoading();
    const current = photoViewerState?.photos?.[photoViewerState.index] || {};
    const kind = media?.matches?.('video') ? 'video' : 'image';
    if (kind === 'image') releaseOriginalImage(media, { discard: true });
    const message = formatMediaReferenceError({
        kind,
        name: media?.dataset?.mediaName || current.name,
        // 缓存命中时 currentSrc 是临时 Blob 地址，诊断应指向日记中的原路径。
        src: current.src || media?.currentSrc || media?.src
    });
    const root = getPhotoViewerRoot();
    root?.querySelector('.photo-viewer-preview')?.remove();
    root?.querySelector('[data-photo-viewer-previous]')?.remove();
    const notice = root?.querySelector('[data-photo-viewer-media-error]');
    const frame = root?.querySelector('[data-photo-viewer-frame]');
    const stage = root?.querySelector('[data-photo-viewer-stage]');
    const controls = root?.querySelector('.photo-viewer-controls');
    const caption = root?.querySelector('.photo-viewer-caption');
    if (frame) frame.hidden = true;
    if (stage) stage.classList.add('is-media-error');
    if (controls) controls.hidden = true;
    const bigPlay = root?.querySelector('.video-viewer-big-play');
    if (bigPlay) bigPlay.hidden = true;
    if (notice) {
        notice.querySelector('[data-media-error-message]').textContent = message;
        notice.hidden = false;
        if (controls?.contains(document.activeElement) || document.activeElement === bigPlay
            || document.activeElement === document.body || document.activeElement === root.querySelector('.photo-viewer-panel')) {
            notice.querySelector('button').focus({ preventScroll: true });
        }
    }
    if (caption) {
        caption.textContent = message;
        caption.hidden = true;
    }
}

function formatMediaReferenceError({ kind = 'image', name = '', src = '' } = {}) {
    const isVideo = kind === 'video';
    const label = isVideo ? '视频' : '图片';
    const [folderField, listField] = isVideo ? ['video_folder', 'videos'] : ['photo_folder', 'photos'];
    const fileName = String(name || '').trim() || getMediaFileName(src) || '未命名文件';
    const path = getDisplayMediaPath(src);
    if (/^(blob:|data:)/i.test(src)) return `${label}文件“${fileName}”无法读取，请检查文件是否完整或重新选择。`;
    const reason = isVideo ? '不存在、无法读取或编码不受支持' : '不存在或无法读取';
    return `${label}文件“${fileName}”${reason}。请检查 travel_data.json 中 ${folderField} 与 ${listField} 的引用${path ? `（当前路径：${path}）` : ''}。`;
}

function getMediaFileName(src) {
    const path = getDisplayMediaPath(src);
    const fileName = path.split('/').filter(Boolean).at(-1) || '';
    try { return decodeURIComponent(fileName); }
    catch { return fileName; }
}

function getDisplayMediaPath(src) {
    const value = String(src || '').trim();
    if (!value || /^(blob:|data:)/i.test(value)) return '';
    try {
        const url = new URL(value, window.location.href);
        return decodeURIComponent(url.pathname.replace(/^\//, ''));
    } catch {
        return value.split('#')[0].split('?')[0];
    }
}

function showPhotoAt(index) {
    if (!photoViewerState) {
        return;
    }

    const nextIndex = normalizePhotoIndex(index, photoViewerState.photos.length);
    // 索引未变化时保留媒体节点，避免重新解码图片或中断视频播放。
    if (nextIndex === photoViewerState.index) return;
    photoViewerState.index = nextIndex;
    resetPhotoTransform({ render: false });
    renderPhotoViewer();
}

function fitPhotoToStage(onlyIfResized = false) {
    const view = photoViewerState?.view;
    if (!view) return;
    const { stage, media } = view;
    // 舞台固定在视口内。只在适配时一次读完边框内尺寸和手势参考中心。
    const rect = stage.getBoundingClientRect();
    const previous = view.box;
    const box = {
        clientWidth: stage.clientWidth,
        clientHeight: stage.clientHeight,
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
        fullscreen: Boolean(document.fullscreenElement?.contains(stage))
    };
    view.box = box;
    syncPhotoViewerInfo();
    if (onlyIfResized && previous?.clientWidth === box.clientWidth
        && previous.clientHeight === box.clientHeight && previous.fullscreen === box.fullscreen) return;
    photoGestureState.wheelStart = null;
    photoViewerState.scale = getInitialPhotoScale(stage, media);
    photoViewerState.initialScale = photoViewerState.scale;
    photoViewerState.translateX = 0;
    photoViewerState.translateY = 0;
    updatePhotoViewerTransform();
}

function schedulePhotoViewerFit() {
    if (!photoViewerState || !isPhotoViewerOpen()) return;
    if (photoViewerFitFrame !== null) window.cancelAnimationFrame(photoViewerFitFrame);
    photoViewerFitFrame = window.requestAnimationFrame(() => {
        photoViewerFitFrame = null;
        fitPhotoToStage(true);
    });
}

function observePhotoViewerStage() {
    const stage = getPhotoViewerRoot()?.querySelector('[data-photo-viewer-stage]');
    if (!stage || !('ResizeObserver' in window)) return;
    photoViewerStageResizeObserver = new ResizeObserver(() => schedulePhotoViewerFit());
    photoViewerStageResizeObserver.observe(stage);
}

function stopObservingPhotoViewerStage() {
    photoViewerStageResizeObserver?.disconnect();
    photoViewerStageResizeObserver = null;
    if (photoViewerFitFrame !== null) {
        window.cancelAnimationFrame(photoViewerFitFrame);
        photoViewerFitFrame = null;
    }
}

function handlePhotoViewerFullscreenChange() {
    syncViewerFullscreenButton();
    schedulePhotoViewerFit();
}

function getInitialPhotoScale(stage, media) {
    const { width, height } = getViewerMediaSourceSize(media);
    const box = photoViewerState?.view?.box ?? stage;
    return calculateInitialPhotoScale({
        stageWidth: box.clientWidth,
        stageHeight: box.clientHeight,
        naturalWidth: width,
        naturalHeight: height,
        rotation: photoViewerState?.rotation,
        allowUpscale: media.matches('[data-video-viewer-video]')
            || Boolean(document.fullscreenElement?.contains(stage))
    });
}

function getViewerMedia() {
    return photoViewerState?.view?.media ?? getPhotoViewerRoot()?.querySelector('[data-photo-viewer-media]') ?? null;
}

function getViewerMediaSourceSize(media = getViewerMedia()) {
    if (!media) return { width: 0, height: 0 };
    if (media.matches('[data-video-viewer-video]')) {
        return { width: media.videoWidth || 0, height: media.videoHeight || 0 };
    }
    return { width: media.naturalWidth || 0, height: media.naturalHeight || 0 };
}

function zoomPhoto(factor, focalPoint, time) {
    if (!photoViewerState) {
        return;
    }

    const previousScale = photoViewerState.scale;
    const nextScale = clamp(previousScale * factor, getMinimumPhotoScale(), getMaximumPhotoScale());
    if (!focalPoint) photoGestureState.wheelStart = null;
    if (focalPoint && previousScale > 0) {
        // 同一轮滚动共用最初的焦点，避免画面暂时受留白上限约束后累积偏移。
        const start = photoGestureState.wheelStart;
        if (!start || time === undefined || start.x !== focalPoint.x || start.y !== focalPoint.y || time - start.time > 220) {
            photoGestureState.wheelStart = {
                ...focalPoint, scale: previousScale,
                translateX: photoViewerState.translateX, translateY: photoViewerState.translateY
            };
        }
        const anchor = photoGestureState.wheelStart;
        anchor.time = time;
        if (time === undefined) photoGestureState.wheelStart = null;
        const nextTranslate = getPhotoViewerZoomTranslate({
            translateX: anchor.translateX,
            translateY: anchor.translateY,
            previousScale: anchor.scale,
            nextScale,
            startFocalPoint: focalPoint
        });
        photoViewerState.translateX = nextTranslate.translateX;
        photoViewerState.translateY = nextTranslate.translateY;
    }
    photoViewerState.scale = nextScale;
    updatePhotoViewerTransform();
}

function getMinimumPhotoScale() {
    if (!photoViewerState) {
        return calculateMinimumPhotoScale();
    }

    return calculateMinimumPhotoScale(photoViewerState.initialScale);
}

function getMaximumPhotoScale() {
    if (!photoViewerState) {
        return calculateMaximumPhotoScale();
    }

    return calculateMaximumPhotoScale(photoViewerState.initialScale);
}

function rotatePhoto(delta) {
    if (!photoViewerState) {
        return;
    }

    photoGestureState.wheelStart = null;
    const { view, scale, initialScale, translateX, translateY } = photoViewerState;
    photoViewerState.rotation += delta;
    if (view?.box) {
        photoViewerState.initialScale = getInitialPhotoScale(view.stage, view.media);
        // 仅跟随自动适配的画面，保留读者手动选择的倍率和位置。
        if (scale === initialScale && !translateX && !translateY) photoViewerState.scale = photoViewerState.initialScale;
    }
    updatePhotoViewerTransform({ animateRotation: true });
}

function resetPhotoTransform(options = {}) {
    if (!photoViewerState) {
        return;
    }

    photoViewerState.scale = photoViewerState.initialScale || 1;
    photoViewerState.rotation = 0;
    photoViewerState.translateX = 0;
    photoViewerState.translateY = 0;
    photoGestureState = createPhotoGestureState();
    if (options.render !== false) fitPhotoToStage();
}

function updatePhotoViewerTransform(options = {}) {
    const view = photoViewerState?.view;
    if (!view) return;
    const { media: image, frame, zoom } = view;
    const { rotation, scale } = photoViewerState;
    constrainPhotoViewerTransform();

    const previousScale = view.scale;
    if (previousScale !== scale) {
        if (!options.animateRotation) stopPhotoRotation();
        const sourceSize = getViewerMediaSourceSize(image);
        const renderMetrics = getPhotoViewerRenderMetrics({
            naturalWidth: sourceSize.width,
            naturalHeight: sourceSize.height,
            scale: photoViewerState.scale
        });
        if (renderMetrics) {
            // 仅比例变化才重设实际尺寸，边框和阴影随同一个容器排版。
            image.style.width = `${renderMetrics.width}px`;
            image.style.height = `${renderMetrics.height}px`;
            view.scale = scale;
        }
        const label = `${Math.round(scale * 100)}%`;
        if (zoom && zoom.textContent !== label) zoom.textContent = label;
    }
    if (view.rotation !== rotation) {
        const current = stopPhotoRotation();
        frame.style.transform = `rotate(${rotation}deg)`;
        if (options.animateRotation && previousScale && frame.animate && !prefersReducedMotion()) {
            animatePhotoRotation(frame, current || { rotation: view.rotation, scale: previousScale }, { rotation, scale });
        }
        view.rotation = rotation;
    }
    // 平移独立于旋转过渡，拖动时只写这一项，保持二维定位。
    const { translateX, translateY } = photoViewerState;
    if (view.x !== translateX || view.y !== translateY) {
        frame.style.translate = `calc(-50% + ${translateX}px) calc(-50% + ${translateY}px)`;
        view.x = translateX;
        view.y = translateY;
    }
}

function constrainPhotoViewerTransform() {
    if (!photoViewerState) {
        return;
    }

    const bounds = getPhotoViewerBounds();
    if (!bounds) {
        return;
    }

    const nextTranslate = constrainPhotoViewerTranslate({
        translateX: photoViewerState.translateX,
        translateY: photoViewerState.translateY,
        bounds
    });

    photoViewerState.translateX = nextTranslate.translateX;
    photoViewerState.translateY = nextTranslate.translateY;
}

function getPhotoViewerBounds() {
    if (!photoViewerState) {
        return null;
    }

    const stage = photoViewerState.view?.box ?? getPhotoViewerRoot()?.querySelector('[data-photo-viewer-stage]');
    const image = getViewerMedia();
    if (!stage || !image) return null;
    const { width: sourceWidth, height: sourceHeight } = getViewerMediaSourceSize(image);
    return calculatePhotoViewerBounds({
        stageWidth: stage.clientWidth,
        stageHeight: stage.clientHeight,
        sourceWidth,
        sourceHeight,
        scale: photoViewerState.scale,
        rotation: photoViewerState.rotation
    });
}

function animatePhotoRotation(frame, from, to) {
    // 最终宽高已经实绘。仅在这次转动中短暂抵消适配比例变化，结束后无需合成缩放。
    const animation = frame.animate([
        { transform: `rotate(${from.rotation}deg) scale(${from.scale / to.scale})` },
        { transform: `rotate(${to.rotation}deg) scale(1)` }
    ], { duration: PHOTO_ROTATION_ANIMATION_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    photoRotationMotion = { animation, from, to };
    animation.onfinish = () => {
        if (photoRotationMotion?.animation === animation) photoRotationMotion = null;
    };
}

function stopPhotoRotation() {
    if (!photoRotationMotion) return null;
    const { animation, from, to } = photoRotationMotion;
    // 连点从上一帧实际的角度和倍率接续，不强制同步排版。
    const progress = animation.effect.getComputedTiming().progress ?? 1;
    photoRotationMotion = null;
    animation.cancel();
    return {
        rotation: from.rotation + (to.rotation - from.rotation) * progress,
        scale: from.scale + (to.scale - from.scale) * progress
    };
}

function handlePhotoPointerDown(event) {
    if (event.target.matches?.('[data-video-seek]') && getViewerVideo()
        && (event.pointerType !== 'mouse' || event.button === 0)) {
        if (photoGestureState.videoSeekPointerId !== null) return;
        photoGestureState.videoSeekPointerId = event.pointerId;
        return;
    }
    const stage = event.target.closest?.('[data-photo-viewer-stage]');
    if (!stage || !photoViewerState || (event.pointerType === 'mouse' && event.button !== 0)) {
        return;
    }
    if (event.target.closest?.('button, input, select, label, .photo-viewer-media-error')) {
        photoGestureState.suppressClick = false;
        return;
    }

    event.preventDefault();
    if (photoGestureState.pointers.size === 0) {
        photoGestureState.suppressClick = false;
        photoGestureState.videoTapPointerId = event.target.closest?.('[data-video-viewer-video]')
            ? event.pointerId
            : null;
    } else {
        photoGestureState.videoTapPointerId = null;
    }
    photoGestureState.wheelStart = null;
    stage.setPointerCapture?.(event.pointerId);
    photoGestureState.pointers.set(event.pointerId, getPointerPoint(event));
    syncPhotoGestureStart();
}

function handlePhotoPointerMove(event) {
    if (!photoViewerState || !photoGestureState.pointers.has(event.pointerId)) {
        return;
    }

    event.preventDefault();
    photoGestureState.pointers.set(event.pointerId, getPointerPoint(event));
    const points = Array.from(photoGestureState.pointers.values());

    if (points.length >= 2 && photoGestureState.pinchStart) {
        photoGestureState.suppressClick = true;
        const current = getGestureMetrics(points[0], points[1]);
        const start = photoGestureState.pinchStart;
        const nextScale = clamp(start.scale * (current.distance / Math.max(start.distance, 1)), getMinimumPhotoScale(), getMaximumPhotoScale());
        const currentFocalPoint = getPhotoViewerStageFocalPoint({ x: current.centerX, y: current.centerY });
        const nextTranslate = getPhotoViewerZoomTranslate({
            translateX: start.translateX,
            translateY: start.translateY,
            previousScale: start.scale,
            nextScale,
            startFocalPoint: start.focalPoint,
            currentFocalPoint
        });
        photoViewerState.scale = nextScale;
        photoViewerState.translateX = nextTranslate.translateX;
        photoViewerState.translateY = nextTranslate.translateY;
        updatePhotoViewerTransform();
        return;
    }

    if (points.length === 1 && photoGestureState.dragStart) {
        const point = points[0];
        if (Math.hypot(point.x - photoGestureState.dragStart.x, point.y - photoGestureState.dragStart.y) > 4) {
            photoGestureState.suppressClick = true;
        }
        photoViewerState.translateX = photoGestureState.dragStart.translateX + point.x - photoGestureState.dragStart.x;
        photoViewerState.translateY = photoGestureState.dragStart.translateY + point.y - photoGestureState.dragStart.y;
        updatePhotoViewerTransform();
    }
}

function handlePhotoPointerEnd(event) {
    if (photoGestureState.videoSeekPointerId === event.pointerId) {
        const seek = getPhotoViewerRoot()?.querySelector('[data-video-seek]');
        if (seek && event.type === 'pointerup') commitVideoSeek(seek);
        photoGestureState.videoSeekPointerId = null;
        syncVideoViewerControls();
        return;
    }
    if (!photoGestureState.pointers.has(event.pointerId)) {
        return;
    }

    const shouldToggleVideo = event.type === 'pointerup'
        && photoGestureState.videoTapPointerId === event.pointerId
        && photoGestureState.pointers.size === 1
        && !photoGestureState.suppressClick;
    photoGestureState.pointers.delete(event.pointerId);
    photoGestureState.videoTapPointerId = null;
    syncPhotoGestureStart();
    if (shouldToggleVideo) {
        photoGestureState.suppressClick = true;
        handleVideoViewerAction('toggle-play');
    }
}

function handlePhotoWheel(event) {
    if (!photoViewerState || !event.target.closest?.('[data-photo-viewer-stage]')) {
        return;
    }

    event.preventDefault();
    if (!event.deltaY) return;
    const focalPoint = getPhotoViewerStageFocalPoint(getPointerPoint(event));
    zoomPhoto(event.deltaY < 0 ? 1.12 : 0.88, focalPoint, event.timeStamp);
}

function handlePhotoDoubleClick(event) {
    if (!photoViewerState || photoViewerState.photos[photoViewerState.index]?.kind === 'video' || !event.target.closest?.('[data-photo-viewer-stage]')) {
        return;
    }

    event.preventDefault();
    if (photoViewerState.scale > 1.2) {
        resetPhotoTransform();
        return;
    }

    zoomPhoto(2.2 / photoViewerState.scale, getPhotoViewerStageFocalPoint(getPointerPoint(event)));
}

function syncPhotoGestureStart() {
    const points = Array.from(photoGestureState.pointers.values());
    photoGestureState.dragStart = null;
    photoGestureState.pinchStart = null;

    if (!photoViewerState || points.length === 0) {
        return;
    }

    if (points.length === 1) {
        photoGestureState.dragStart = {
            x: points[0].x,
            y: points[0].y,
            translateX: photoViewerState.translateX,
            translateY: photoViewerState.translateY
        };
        return;
    }

    const metrics = getGestureMetrics(points[0], points[1]);
    photoGestureState.pinchStart = {
        ...metrics,
        focalPoint: getPhotoViewerStageFocalPoint({ x: metrics.centerX, y: metrics.centerY }),
        scale: photoViewerState.scale,
        translateX: photoViewerState.translateX,
        translateY: photoViewerState.translateY
    };
}

function resetPhotoGestures() {
    if (!photoGestureState.pointers.size && photoGestureState.videoSeekPointerId === null) return;
    const pointerIds = [...photoGestureState.pointers.keys()];
    const seekPointerId = photoGestureState.videoSeekPointerId;
    photoGestureState.pointers.clear();
    photoGestureState.dragStart = null;
    photoGestureState.pinchStart = null;
    photoGestureState.videoTapPointerId = null;
    photoGestureState.videoSeekPointerId = null;
    photoGestureState.suppressClick = true;
    const stage = getPhotoViewerRoot()?.querySelector('[data-photo-viewer-stage]');
    pointerIds.forEach(pointerId => {
        if (stage?.hasPointerCapture?.(pointerId)) stage.releasePointerCapture(pointerId);
    });
    const seek = getPhotoViewerRoot()?.querySelector('[data-video-seek]');
    if (seekPointerId !== null && seek?.hasPointerCapture?.(seekPointerId)) seek.releasePointerCapture(seekPointerId);
    syncVideoViewerControls();
}

function createPhotoGestureState() {
    return {
        pointers: new Map(),
        dragStart: null,
        pinchStart: null,
        wheelStart: null,
        suppressClick: false,
        videoTapPointerId: null,
        videoSeekPointerId: null,
        videoSeekTarget: null
    };
}

function getPointerPoint(event) {
    return {
        x: event.clientX,
        y: event.clientY
    };
}

function getPhotoViewerStageFocalPoint(point) {
    const box = photoViewerState?.view?.box;
    return box ? { x: point.x - box.centerX, y: point.y - box.centerY } : null;
}

function getGestureMetrics(first, second) {
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    return {
        distance: Math.hypot(dx, dy),
        angle: Math.atan2(dy, dx) * 180 / Math.PI,
        centerX: (first.x + second.x) / 2,
        centerY: (first.y + second.y) / 2
    };
}

function isPhotoViewerOpen() {
    return Boolean(photoViewerState && document.querySelector('[data-photo-viewer]'));
}

function normalizePhotoIndex(index, length) {
    if (!Number.isInteger(length) || length <= 0) {
        return 0;
    }
    const value = Number(index);
    if (!Number.isFinite(value)) return 0;
    return ((Math.trunc(value) % length) + length) % length;
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function clearPageTurn({ renderPending = true, landed = false } = {}) {
    const pending = pendingPageTurn;
    pendingPageTurn = null;
    pageTurnInterrupt = null;
    const cleanup = pageTurnCleanup;
    pageTurnCleanup = null;
    cleanup?.(landed);
    refs.closedBookCover?.removeAttribute('aria-hidden');
    refs.spread?.classList.remove('turn-forward', 'turn-back', 'book-turn-preparing');
    if (renderPending) pending?.renderFn();
    focusReadingPage();
}

// 新旧纸面交叠时真实页面不可聚焦。等副本拆除再恢复入口，不抢走翻页过程中用户移走的焦点。
function focusReadingPage() {
    const request = pendingPageFocus;
    pendingPageFocus = null;
    if (!request || request.route !== activeRoute) return;
    if (refs.status && !['ledger', 'archive'].includes(activeRoute.name)) {
        refs.status.textContent = refs.leftPage.querySelector('h1')?.textContent || '旅行笔记';
    }
    if (document.activeElement !== document.body && document.activeElement !== refs.stage) return;
    const { href, row } = request.anchor || {};
    const scope = (row && document.getElementById(row)) || refs.spread;
    const link = href && scope?.querySelector(`a[href="${CSS.escape(href)}"]`);
    (link || refs.stage)?.focus({ preventScroll: true });
}

// 保留当前曲面和阴影，只加快剩余落页。连续请求合并为最新目标。
function startPageTurn(playback, duration) {
    const interrupt = () => playback.hurry(PAGE_TURN_INTERRUPT_MS);
    pageTurnInterrupt = interrupt;
    playback.play(duration, () => {
        if (pageTurnInterrupt !== interrupt) return;
        const pending = pendingPageTurn;
        clearPageTurn({ renderPending: false, landed: true });
        if (pending) renderWithPageTurn(pending.renderFn, pending.options);
    });
}

// 标题、正文和年份按钮都按显示顺序排列，按可见边界二分查找。
function findStackBoundary(items, matches) {
    let start = 0;
    let end = items.length;
    while (start < end) {
        const middle = (start + end) >>> 1;
        if (matches(items[middle].getBoundingClientRect())) end = middle;
        else start = middle + 1;
    }
    return start;
}

function cloneTransitionStack(stack, top, bottom, attachments) {
    const items = stack.children;
    const first = findStackBoundary(items, rect => rect.bottom >= top);
    const after = findStackBoundary(items, rect => rect.top > bottom);
    const copy = stack.cloneNode(false);
    const reserve = (start, end) => {
        if (start >= end) return;
        const head = items[start];
        const tail = items[end - 1];
        // 两端的真实坐标包含行间距和折叠后的段落间距。保留分组相邻选择器及首尾外边距。
        const height = tail.getBoundingClientRect().bottom - head.getBoundingClientRect().top;
        const spacer = head.cloneNode(false);
        if (!head.classList.contains('ledger-year-group')) spacer.className = '';
        Object.assign(spacer.style, {
            display: 'block', height: `${height}px`, minHeight: `${height}px`, boxSizing: 'border-box',
            marginTop: getComputedStyle(head).marginTop, marginBottom: getComputedStyle(tail).marginBottom,
            visibility: 'hidden'
        });
        copy.appendChild(spacer);
    };
    reserve(0, first);
    for (let index = first; index < after; index += 1) {
        const item = items[index];
        const card = item.firstElementChild;
        if (attachments && card?.classList?.contains('clipped-date')) {
            const bounds = card.getBoundingClientRect();
            const { clips, left, top, height } = attachments;
            clips.push({ x: bounds.left - left, y: bounds.top - top, height, wire: card.firstElementChild.offsetWidth });
        }
        copy.appendChild(item.matches('.ledger-year-group, .ledger-year-entries, ul')
            ? cloneTransitionStack(item, top, bottom, attachments) : item.cloneNode(true));
    }
    reserve(after, items.length);
    return copy;
}

// 屏外年份只保留宽度。左右各多留一枚按钮，保留边缘阴影和「全部」旁的分隔线。
function cloneTransitionYears(group) {
    const bar = group.parentElement;
    const buttons = group.children;
    if (!buttons.length || bar.scrollWidth <= bar.clientWidth) return;
    const { left, right } = bar.getBoundingClientRect();
    const first = Math.max(0, findStackBoundary(buttons, rect => rect.right >= left) - 1);
    const end = Math.min(buttons.length, findStackBoundary(buttons, rect => rect.left > right) + 1);
    if (first >= end || (!first && end === buttons.length)) return;

    const copy = group.cloneNode(false);
    // 原组横向溢出时本就在单行，裁剪后仍保持横向滚动的宽度。
    Object.assign(copy.style, { flexWrap: 'nowrap', maxWidth: 'none' });
    for (let i = first; i < end; i += 1) copy.appendChild(buttons[i].cloneNode(true));
    const bounds = index => buttons[index].getBoundingClientRect();
    if (first) copy.firstElementChild.style.marginInlineStart = `${bounds(first).left - bounds(0).left}px`;
    if (end < buttons.length) copy.lastElementChild.style.marginInlineEnd = `${bounds(buttons.length - 1).right - bounds(end - 1).right}px`;
    return copy;
}

// 先裁掉屏外内容并冻结可见媒体，再复制条带，避免为每条纸带创建视频解码器。
function cloneTransitionContent(node, viewport, attachments) {
    const replacements = new Map();
    const branches = new Set();
    const replace = (source, copy) => {
        replacements.set(source, copy);
        for (let parent = source.parentNode; parent && parent !== node; parent = parent.parentNode) {
            if (branches.has(parent)) break;
            branches.add(parent);
        }
        branches.add(node);
    };
    node.querySelectorAll('.year-bookmark-buttons').forEach(group => {
        const copy = cloneTransitionYears(group);
        if (copy) replace(group, copy);
    });
    const top = viewport.top - 24;
    const bottom = viewport.bottom + 24;
    node.querySelectorAll('.timeline-list, .place-records:not(.entry-photos-page), .entry-book-article .markdown-content, .archive-country-list').forEach(stack => {
        replace(stack, cloneTransitionStack(stack, top, bottom, attachments));
    });
    // 选择框的可见值由按钮绘制，屏外原生选项与收起的菜单不参与纸面排版。
    node.querySelectorAll('.custom-select-native, .custom-select-menu[hidden]').forEach(menu => replace(menu, null));
    node.querySelectorAll('.photo-sleeve-button').forEach(row => {
        const rect = row.getBoundingClientRect();
        if (!rect.height || rect.bottom < top || rect.top > bottom) replace(row, null);
    });
    node.querySelectorAll('.photo-sleeve-button img, .photo-sleeve-button video, [data-profile-picture-image]').forEach(media => {
        if (replacements.has(media.closest('.photo-sleeve-button'))) return;
        replace(media, createTransitionMediaImage(media));
    });
    const clone = source => {
        if (replacements.has(source)) return replacements.get(source);
        if (!branches.has(source)) return source.cloneNode(true);
        const copy = source.cloneNode(false);
        source.childNodes.forEach(child => {
            const childCopy = clone(child);
            if (childCopy) copy.appendChild(childCopy);
        });
        return copy;
    };
    // 附件网格固定为原尺寸，只复制可见子项；屏外几百项不再进入每条纸带。
    node.querySelectorAll('.photo-sleeve').forEach(sleeve => {
        const bounds = sleeve.getBoundingClientRect();
        const children = Array.from(sleeve.children).map(child => ({ child, rect: child.getBoundingClientRect() }));
        const copy = sleeve.cloneNode(false);
        Object.assign(copy.style, { display: 'block', position: 'relative',
            width: `${bounds.width}px`, height: `${bounds.height}px`, boxSizing: 'border-box',
            margin: getComputedStyle(sleeve).margin });
        children.forEach(({ child, rect }) => {
            if (!rect.height || rect.bottom < top || rect.top > bottom) return;
            const style = getComputedStyle(child);
            const width = parseFloat(style.width) || child.offsetWidth;
            const height = parseFloat(style.height) || child.offsetHeight;
            const item = clone(child);
            Object.assign(item.style, { position: 'absolute', margin: '0', width: `${width}px`, height: `${height}px`,
                left: `${rect.left + rect.width / 2 - width / 2 - bounds.left - sleeve.clientLeft}px`,
                top: `${rect.top + rect.height / 2 - height / 2 - bounds.top - sleeve.clientTop}px`,
                transform: style.transform, padding: style.padding, borderTop: style.borderTop });
            copy.appendChild(item);
        });
        replace(sleeve, copy);
    });
    return clone(node);
}

function createTransitionMediaImage(media) {
    const image = document.createElement('img');
    image.alt = '';
    image.hidden = Boolean(media.hidden);
    image.decoding = 'async';
    image.style.visibility = 'hidden';
    const sourceWidth = media.videoWidth || media.naturalWidth;
    const sourceHeight = media.videoHeight || media.naturalHeight;
    const rect = media.getBoundingClientRect();
    if (!sourceWidth || !sourceHeight || !rect.width || !rect.height) return image;
    const canvas = document.createElement('canvas');
    // 缩略图只需覆盖当前显示尺寸，限制纹理大小，避免各条带重复绘制原始大图。
    const scale = Math.min(window.devicePixelRatio || 1, 2, 512 / Math.max(rect.width, rect.height));
    canvas.width = Math.max(1, Math.round(rect.width * scale));
    canvas.height = Math.max(1, Math.round(rect.height * scale));
    try {
        // 翻页只绘制一次就同步读回。相册预览已是 JPEG，沿用该格式以缩短编码等待。
        const context = canvas.getContext('2d', { willReadFrequently: true });
        const ratio = Math.max(canvas.width / sourceWidth, canvas.height / sourceHeight);
        const width = sourceWidth * ratio;
        const height = sourceHeight * ratio;
        context.drawImage(media, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
        image.src = media.matches?.('.photo-sleeve-button img')
            ? canvas.toDataURL('image/jpeg', .88)
            : canvas.toDataURL('image/webp', .8);
        image.style.visibility = '';
    } catch {
        // 媒体未解码或画布被跨源资源污染时保留纸面占位，不阻断导航。
    }
    return image;
}

let transitionPathSequence = 0;

// 扉页环形印字使用 SVG 局部路径。每次复制都重新配对，原页卸载后纸带仍能独立绘制。
function isolateTransitionIds(clone) {
    clone.removeAttribute('id');
    const paths = new Map();
    clone.querySelectorAll('textPath[href^="#"]').forEach(text => {
        const reference = text.getAttribute('href').slice(1);
        if (!paths.has(reference)) paths.set(reference, `turn-path-${++transitionPathSequence}`);
        text.setAttribute('href', `#${paths.get(reference)}`);
    });
    clone.querySelectorAll('[id]').forEach(element => {
        if (paths.has(element.id)) element.id = paths.get(element.id);
        else element.removeAttribute('id');
    });
    return clone;
}

function prepareTransitionClone(node, className, viewport = { top: 0, bottom: window.innerHeight }, attachments) {
    const clone = isolateTransitionIds(cloneTransitionContent(node, viewport, attachments));
    clone.querySelectorAll('[data-action]').forEach(element => element.removeAttribute('data-action'));
    clone.querySelectorAll('[tabindex]').forEach(element => element.removeAttribute('tabindex'));
    clone.classList.add(className);
    clone.setAttribute('aria-hidden', 'true');
    clone.inert = true;
    return clone;
}

function createTransitionBook(mobile) {
    const source = refs.spread.parentElement;
    const clone = prepareTransitionClone(source, 'book-transition-book');
    freezeMobilePaperBackground(clone.querySelector('.page-spread'));
    clone.querySelector('.closed-book-cover')?.remove();
    clone.querySelector('.closed-book-depth')?.remove();
    clone.querySelector('.book-open-fastener')?.remove();
    if (mobile) return { source, clone };

    // 封板内衬只显示左页，平放的纸芯只显示右页。复制空书壳保留两列尺寸，
    // 两页各自只用一份内容，印章路径、媒体快照和滚动槽不再重复。
    const left = clone.querySelector('.paper-page-left');
    const right = clone.querySelector('.paper-page-right');
    const blankRight = right.cloneNode(false);
    left.replaceWith(left.cloneNode(false));
    right.replaceWith(blankRight);
    const lining = clone.cloneNode(true);
    lining.querySelector('.paper-page-left').replaceWith(left);
    blankRight.replaceWith(right);
    return { source, clone, lining };
}

function freezeMobilePaperBackground(snapshot, top) {
    if (!snapshot || !getComputedStyle(document.body).getPropertyValue?.('--mobile-paper-backdrop')) return;
    // 变换后的纸带会把固定背景放大到整篇正文。按原视口尺寸和滚动位置把衬底贴进副本。
    const paper = getComputedStyle(document.body, '::after');
    const layer = document.createElement('div');
    layer.className = 'mobile-page-paper';
    Object.assign(layer.style, {
        top: `${-(top ?? refs.spread.getBoundingClientRect().top)}px`, height: paper.height,
        background: paper.background, backgroundBlendMode: paper.backgroundBlendMode
    });
    snapshot.append(layer);
}

function measureBookCover(mobile, closing) {
    const cover = refs.closedBookCover;
    const book = refs.spread.parentElement.getBoundingClientRect();
    // 深链接可能从未打开过封面。只在合书时让浏览器测量同一个按钮，避免缓存上一次视口的尺寸。
    const display = cover.style.display;
    if (closing) cover.style.display = 'block';
    const style = getComputedStyle(cover);
    const bounds = cover.getBoundingClientRect();
    const ratio = BOOK.width / BOOK.height;
    const width = parseFloat(style.width) || bounds.width || Math.max(1,
        Math.min(342, window.innerWidth - 44, (window.innerHeight - 64) * ratio));
    const height = parseFloat(style.height) || bounds.height || width / ratio;
    const strapLine = style.getPropertyValue?.('--strap-line');
    const transform = closing ? 'none' : style.transform || 'none';
    const clasp = cover.querySelector('.closed-book-clasp');
    const claspTransform = !closing && clasp ? getComputedStyle(clasp).transform : null;
    if (closing) cover.style.display = display;
    return {
        width, height, transform, claspTransform, strapLine,
        left: mobile ? (window.innerWidth - width) / 2 : book.left + (book.width - width) / 2,
        top: mobile ? (window.innerHeight - height) / 2 : book.top + (book.height - height) / 2
    };
}

function renderWithBookCover(renderFn, mode, position = bookPosition('preface'), readingHash, preview) {
    let closing = mode === 'closing';
    if (coverTurn && readingHash === coverTurn.readingHash && !prefersReducedMotion()) {
        coverTurn.redirect(closing, renderFn);
        return;
    }
    clearPageTurn({ renderPending: false });
    const focusTarget = () => {
        const target = closing ? refs.closedBookCover : refs.spread?.closest?.('main');
        target?.focus?.({ preventScroll: true });
    };
    if (!refs.shell || !refs.closedBookCover?.animate || prefersReducedMotion()) {
        renderFn();
        focusTarget();
        return;
    }

    const mobile = isMobileLayout();
    const coverBounds = measureBookCover(mobile, closing);

    const overlay = document.createElement('div');
    overlay.className = 'book-transition-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    const backdrop = document.createElement('div');
    backdrop.className = 'book-transition-backdrop';
    const backdropBackground = mobile
        ? (closing ? null : getComputedStyle(refs.spread.parentElement)) : getComputedStyle(document.body);
    if (backdropBackground?.background) {
        backdrop.style.background = backdropBackground.background;
        backdrop.style.backgroundBlendMode = backdropBackground.backgroundBlendMode;
    }
    if (closing) overlay.style.visibility = 'hidden';
    const cover = prepareTransitionClone(refs.closedBookCover, 'book-transition-cover');
    cover.removeAttribute('data-action');
    const parts = createCoverScene(cover, coverBounds);
    const { scene } = parts;
    ribbonBinding?.begin(scene, coverBounds);
    backdrop.append(scene);
    overlay.append(backdrop);
    document.body.append(overlay);

    let playback = createTurnPlayback(clearPageTurn);
    let target, track, chapters;
    const shellWasInert = refs.shell.inert;
    // 动画期间会隐藏封面并锁定书本，先释放内部焦点，落页后再聚焦目标页面。
    if (refs.shell.contains?.(document.activeElement)) document.activeElement?.blur();
    refs.shell.inert = true;
    coverTurn = {
        readingHash, redirect,
        get held() { return Boolean(preview); },
        toggle() {
            if (preview) bookDrag.cancel();
            else navigateTo(closing ? readingHash : '#cover');
        }
    };
    pageTurnCleanup = landed => {
        coverTurn = null;
        if (preview) {
            decide(false);
            bookDrag.cancel();
        }
        playback.stop();
        if (closing) renderFn();
        ribbonBinding?.end(landed);
        overlay.remove();
        refs.shell.inert = shellWasInert;
        refs.closedBookCover?.removeAttribute('aria-hidden');
        focusTarget();
    };

    if (!closing) renderFn();
    refs.closedBookCover?.setAttribute('aria-hidden', 'true');

    function decide(accepted) {
        preview.settle(accepted);
        preview = null;
        if (accepted) return;
        closing = !closing;
        if (closing) renderFn = () => {
            showSurface(activeRoute, 0);
            renderCover();
            renderedPageHash = '#cover';
        };
    }

    if (preview) {
        const { hand } = preview;
        hand.wake = () => {
            if (!hand.released) return;
            const accepted = completesSwipe(hand);
            decide(accepted);
            if (!accepted) clearPageTurn();
        };
    }

    function solve(initial) {
        const duration = mobile
            ? (closing ? MOBILE_BOOK_COVER_CLOSE_MS : MOBILE_BOOK_COVER_OPEN_MS)
            : BOOK_COVER_TURN_MS;
        return createCoverMotion(coverBounds, target, { position, closing, duration, initial, mobile });
    }

    function startTurn(initial) {
        const { source: sourceBook, clone: transitionBook, lining } = createTransitionBook(mobile);
        const bookBounds = sourceBook.getBoundingClientRect();
        const pageScrolls = Array.from(sourceBook.querySelectorAll('.paper-page'), page => page.scrollTop);
        const yearScroll = getYearBookmarksScrollLeft();
        // 手机深滚动时书本顶部可能远在视口之外，只让导航下方的可见纸芯参与三维变换。
        const top = mobile ? Math.max(0, bookBounds.top, refs.spine?.getBoundingClientRect().bottom || 0) : bookBounds.top;
        target = {
            viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
            left: bookBounds.left + (mobile ? 0 : bookBounds.width / 2),
            top,
            width: bookBounds.width / (mobile ? 1 : 2),
            height: mobile ? Math.max(1, window.innerHeight - top) : bookBounds.height
        };
        const motion = preview ? createCoverView(coverBounds, target, position, mobile) : solve(initial);
        if (!motion) {
            clearPageTurn();
            return;
        }
        Object.assign(transitionBook.style, {
            top: `${bookBounds.top - target.top}px`, left: `${bookBounds.left - target.left}px`,
            width: `${bookBounds.width}px`, height: `${bookBounds.height}px`
        });
        const navigation = refs.spine && prepareTransitionClone(refs.spine, 'book-transition-navigation');
        mountCoverPages(parts, motion, coverBounds, target, transitionBook, lining, navigation);
        [transitionBook, lining].forEach(book => book?.querySelectorAll('.paper-page').forEach((page, index) => {
            if (pageScrolls[index]) page.scrollTop = pageScrolls[index];
        }));
        restoreYearBookmarks(backdrop, yearScroll);
        if (!mobile) chapters = prepareChapterTabs(parts.navigation, 0, position, true);
        if (preview) {
            holdCover(motion, parts, playback, preview.hand, {
                closing, initial, chapters, ribbon: ribbonBinding, abort: clearPageTurn,
                release(accepted, state) {
                    decide(accepted);
                    play(solve(state), 0);
                }
            });
            overlay.style.visibility = '';
        } else play(motion);
    }

    function play(motion, phase) {
        if (!motion) return clearPageTurn();
        track = motion.track;
        const { animations } = playback;
        const timing = { duration: track.duration, fill: 'both', easing: 'linear' };
        for (const [part, frames] of Object.entries(motion.frames)) {
            if (parts[part]) animations.push(parts[part].animate(frames, timing));
        }
        chapters?.join(track, timing, animations, phase);
        ribbonBinding?.join({ track, cover: true, from: 0, to: position }, timing, animations, phase);
        playback.prepare(() => playback.play(track.duration, () => clearPageTurn({ landed: true })), phase !== undefined);
        overlay.style.visibility = '';
    }

    // 开书先铺好真实正文，合书最后才收起。折返时保留这一份正文和全部已绘制的表面。
    function redirect(nextClosing, render) {
        if (closing === nextClosing) return;
        closing = nextClosing;
        renderFn = render;
        if (!track) {
            clearPageTurn();
            return;
        }
        const time = playback.animations[0].currentTime || 0;
        const initial = sampleCover(track, time);
        const phase = time / track.duration;
        playback.stop();
        playback = createTurnPlayback(clearPageTurn);
        playback.run(() => play(solve(initial), phase));
    }

    // 新书页先在封面后完成首帧绘制，深链接合书也需等到封皮和桌面完成解码。
    let lastFrame = 0;
    let stableFrames = 0;
    const started = performance.now();
    const awaitPaint = time => {
        stableFrames = lastFrame && time - lastFrame < 34 ? stableFrames + 1 : 0;
        lastFrame = time;
        const maximumPaintWait = mobile ? MOBILE_BOOK_COVER_PAINT_WAIT_MS : 900;
        const requiredStableFrames = mobile ? 2 : 3;
        // 资源就绪且连续几帧稳定即可抬起，避免高刷新率设备重复打开时仍要空等。
        if (stableFrames >= requiredStableFrames || time - started >= maximumPaintWait) {
            startTurn();
        } else {
            playback.next(awaitPaint);
        }
    };
    const unclasp = preview && !closing && liftClasp(parts, coverBounds, position, mobile, playback, startTurn);
    playback.wait(ready => waitForPageTurnAssets([refs.leftPage, refs.rightPage, cover, backdrop], ready),
        unclasp || (() => playback.next(closing ? () => startTurn() : awaitPaint)));
}

// 曲面由多条纸带组成。只在已裁剪的内容中分离金属件，卡纸继续作为纸面纹理。
// 等待首帧时旧页仍可见，活动副本不能从这张旧页上提前拿走回形针。
function mountTurningClips(source, clips, { leaf, frames, timing, animations, width, mobile, backwards, back }) {
    if (!clips.length) return source;
    const template = source.isConnected ? source.cloneNode(true) : source;
    const anchors = template.querySelectorAll('.clipped-date');
    if (anchors.length !== clips.length) return source;
    anchors.forEach((slot, i) => {
        const { x, y, wire, height } = clips[i];
        const keys = createClipFrames(frames, { x, y, wire, width, mobile, backwards, back });
        if (!keys.length) return;
        const date = slot.querySelector('.entry-date-chip');
        slot.replaceWith(date);
        if (y + wire * 1.6 <= 0 || y - wire * .5 >= height) return;
        // 背面的长脚只露出卡纸之外的一段。保留同一 SVG 的正反片，不再把金属丝切成纸条。
        const shank = document.createElement('span');
        shank.className = 'paperclip-shank';
        shank.append(slot.firstElementChild);
        slot.prepend(shank);
        slot.classList.add('paperclip-seat');
        const top = Math.max(-16, -y), bottom = Math.min(36, height - y);
        if (top > -16 || bottom < 36) {
            slot.style.clipPath = `polygon(-16px ${top}px, 26px ${top}px, 26px ${bottom}px, -16px ${bottom}px)`;
        }
        leaf.append(slot);
        animations.push(slot.animate(keys, timing));
    });
    return template;
}

function cloneTurningPage(page, clips) {
    const rect = page.getBoundingClientRect();
    const attachments = clips && { clips, left: rect.left, top: rect.top, height: rect.height };
    const clone = prepareTransitionClone(page, 'book-page-copy', rect, attachments);
    // 固定纸面与内边距，避免切换路由后旧页套用新章节的样式。
    const style = getComputedStyle(page);
    clone.style.background = style.background;
    clone.style.backgroundBlendMode = style.backgroundBlendMode;
    clone.style.padding = style.padding;
    return clone;
}

// 普通链接、页角快捷键和历史导航共用页面里的排列顺序。行程键本身没有时间含义。
function getTurnDirection(previous, next) {
    if (previous?.name === next?.name && previous?.params && next?.params && travelModel) {
        const from = previous.params;
        const to = next.params;
        if (next.name === 'trip' && travelModel.recordsByTrip?.has(from.id) && travelModel.recordsByTrip.has(to.id)) {
            const keys = [...travelModel.recordsByTrip.keys()];
            return keys.indexOf(to.id) < keys.indexOf(from.id) ? 'back' : 'forward';
        }
        if (next.name === 'entry') {
            const source = travelModel.recordsById.get(from.id);
            const target = travelModel.recordsById.get(to.id);
            if (source && target && source.date !== target.date) return target.date < source.date ? 'back' : 'forward';
            if (source && target && travelModel.records) {
                // 同日记录遵循进入日记时的筛选和排序，日期相同也能原路返回。
                const records = getReadingRecords();
                const before = records.findIndex(record => record.id === source.id);
                const after = records.findIndex(record => record.id === target.id);
                return after >= 0 && after < before ? 'back' : 'forward';
            }
        }
        if (next.name === 'place' && travelModel.countries) {
            const depth = place => place.locality ? 2 : place.area ? 1 : 0;
            if (depth(from) !== depth(to)) return depth(to) < depth(from) ? 'back' : 'forward';
            return getPlaceShortcutNavigation(to)?.index < getPlaceShortcutNavigation(from)?.index ? 'back' : 'forward';
        }
    }
    return bookPosition(next?.name) < bookPosition(previous?.name) ? 'back' : 'forward';
}

function waitForPageTurnAssets(pages, onReady) {
    const pending = [];
    const backgrounds = new Set();
    const collectBackground = style => {
        for (const match of (style.backgroundImage || '').matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
            backgrounds.add(match[1]);
        }
    };
    if (getComputedStyle(document.body).getPropertyValue?.('--mobile-paper-backdrop')) {
        collectBackground(getComputedStyle(document.body, '::after'));
    }
    pages.forEach(page => {
        const bounds = page.getBoundingClientRect();
        // 手机详情页使用 display: contents，纸页自身没有矩形，改用视口判断子元素。
        const top = bounds.bottom > bounds.top ? Math.max(0, bounds.top) : 0;
        const bottom = bounds.bottom > bounds.top ? Math.min(window.innerHeight, bounds.bottom) : window.innerHeight;
        collectBackground(getComputedStyle(page));
        page.querySelectorAll('img[src], .photo-sleeve img, [data-profile-picture-image]').forEach(image => {
            // 头像加载前保持 hidden，用相框判断可见性，避免漏掉尚无 src 的头像。
            const rect = image.hasAttribute?.('data-profile-picture-image')
                ? image.parentElement.getBoundingClientRect() : image.getBoundingClientRect();
            if (!rect.width || !rect.height || rect.bottom <= top || rect.top >= bottom) return;
            // 懒加载尚未设置 src 时也要等待，避免把空白预览冻结进翻页纸带。
            const preview = pageMediaLoads.get(image) || (image.hasAttribute?.('data-profile-picture-image')
                ? loadProfilePicture(image) : loadPhotoSleeveMedia(image));
            if (preview) pending.push(preview);
            else if (image.decode) pending.push(image.decode());
        });
    });
    backgrounds.forEach(src => {
        const image = new Image();
        image.src = src;
        pending.push(image.decode());
    });
    // 样式表到达前的 fonts.ready 只代表系统字体。与图片共用这一次等待和超时。
    if (pendingFontStyles) pending.push(pendingFontStyles.then(() => document.fonts?.ready));
    else if (document.fonts) pending.push(document.fonts.ready);
    if (!pending.length) {
        onReady(true);
        return () => {};
    }
    let finished = false;
    let timer;
    const finish = ready => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        onReady(ready);
    };
    // 资源失败或过慢时直接交还真实页面，避免在翻动途中补画资源或阻塞导航。
    timer = setTimeout(() => finish(false), PAGE_TURN_ASSET_WAIT_MS);
    Promise.all(pending).then(() => finish(true), () => finish(false));
    return () => { finished = true; clearTimeout(timer); };
}

function renderWithPageTurn(renderFn, options = {}) {
    const shouldAnimate = refs.spread?.animate && options.animate !== false && !prefersReducedMotion();
    if (shouldAnimate && pageTurnInterrupt) {
        pendingPageTurn = { renderFn, options };
        pageTurnInterrupt();
        return;
    }
    clearPageTurn({ renderPending: false });

    if (!shouldAnimate) {
        renderFn();
        focusReadingPage();
        return;
    }

    // 合成层的裁绘宽度会取整，至少保留一个布局像素。手机的纵向纸带侧转时还要补偿透视收窄。
    const mobile = isMobileLayout();
    const pixelRatio = window.devicePixelRatio || 1;
    const playback = createTurnPlayback(clearPageTurn);
    const { animations } = playback;
    const overlap = Math.max(1, (mobile ? 2 : 1) / pixelRatio);
    const previousYearScroll = getYearBookmarksScrollLeft();
    const backwards = options.direction === 'back';
    const paper = createPaper({ from: renderedPageHash ? physicalPosition(parseRoute(renderedPageHash)) : 0,
        to: options.position, backwards });
    const track = solvePaper(paper, { mobile });
    if (!track) {
        renderFn();
        focusReadingPage();
        return;
    }
    if (mobile) {
        const bounds = refs.spread.getBoundingClientRect();
        const top = Math.max(0, bounds.top, refs.spine?.getBoundingClientRect().bottom || 0);
        const clips = [];
        const capture = moving => {
            const attachments = moving && { clips, left: bounds.left, top, height: window.innerHeight - top };
            const snapshot = prepareTransitionClone(refs.spread, 'mobile-page-snapshot', undefined, attachments);
            // 固定当前路由的纸面和阅读顺序，尤其是详情页的 display: contents 布局。
            const selector = '.paper-page, .entry-book-index, .entry-book-summary, .entry-book-media, .entry-neighbors, '
                + '.place-page, .place-summary, .place-records, .place-media, .place-neighbors, '
                + '.entry-photos-summary, .entry-photos-page > .journal-label';
            const originals = [refs.spread, ...refs.spread.querySelectorAll(selector)];
            [snapshot, ...snapshot.querySelectorAll(selector)].forEach((node, index) => {
                const style = getComputedStyle(originals[index]);
                // 纸边只占左右两侧，四边不同时 border 简写会读到空字符串。
                for (const property of ['display', 'flexDirection', 'alignItems', 'gap', 'order',
                    'padding', 'margin', 'borderWidth', 'borderStyle', 'borderColor', 'borderRadius',
                    'background', 'backgroundBlendMode',
                    'backgroundAttachment', 'boxShadow', 'minHeight', 'overflow']) {
                    node.style[property] = style[property];
                }
            });
            const rect = refs.spread.getBoundingClientRect();
            freezeMobilePaperBackground(snapshot, rect.top);
            snapshot.querySelectorAll('.context-panel').forEach(panel => panel.remove());
            Object.assign(snapshot.style, { width: `${bounds.width}px`, height: `${rect.height}px`, top: `${rect.top - top}px` });
            return snapshot;
        };
        // 固定页角独立于滚动纸面，各保留一份装饰副本，避免起落时突然露出下面的正文。
        const captureControls = () => refs.pageTurns && !refs.pageTurns.hidden
            ? prepareTransitionClone(refs.pageTurns, 'mobile-page-controls') : null;
        const oldControls = captureControls();
        const oldPage = capture(!backwards);
        const wasInert = refs.spread.inert;
        renderFn();
        refs.spread.inert = true;
        // 前进卷起旧页，返回从左侧展开新页；旧页在新页落稳前保留在下面。
        const viewport = document.createElement('div');
        viewport.className = 'mobile-page-transition';
        viewport.setAttribute('aria-hidden', 'true');
        viewport.inert = true;
        viewport.classList.add(backwards ? 'mobile-page-backwards' : 'mobile-page-forwards');
        Object.assign(viewport.style, { left: `${bounds.left}px`, width: `${bounds.width}px`, top: `${top}px`,
            perspective: `${MOBILE_PAGE_PERSPECTIVE}px` });
        const leaf = document.createElement('div');
        leaf.className = 'mobile-page-leaf';
        leaf.style.transformOrigin = 'left center';
        const shadow = document.createElement('div');
        shadow.className = 'mobile-page-shadow';
        if (backwards) viewport.append(oldPage);
        viewport.append(shadow, leaf);
        const startingPage = isolateTransitionIds(oldPage.cloneNode(true));
        startingPage.classList.add('mobile-page-starting');
        viewport.append(startingPage);
        if (oldControls) viewport.append(oldControls);
        // 过渡层在导航下方，只对可见纸面分段变形，不变换长正文或固定夹层。
        refs.shell.append(viewport);
        restoreYearBookmarks(viewport, previousYearScroll);
        const timing = { duration: MOBILE_PAGE_TURN_MS, easing: 'linear', fill: 'both',
            direction: backwards ? 'reverse' : 'normal' };
        pageTurnCleanup = () => {
            playback.stop();
            viewport.remove();
            refs.spread.inert = wasInert;
        };
        playback.wait(ready => waitForPageTurnAssets([refs.leftPage, refs.rightPage], ready), () => {
            const page = backwards ? capture(true) : oldPage;
            const yearScroll = backwards ? getYearBookmarksScrollLeft() : previousYearScroll;
            const frames = createMobilePageCurlFrames(bounds.width, getPageCurlStripCount(bounds.width), pixelRatio, track);
            if (!frames.length) { clearPageTurn(); return; }
            const snapshot = mountTurningClips(page, clips, { leaf, frames, timing, animations, width: bounds.width, mobile });
            frames.forEach(keyframes => {
                const { first, last } = keyframes[0];
                const stripWidth = last.x - first.x;
                const strip = document.createElement('div');
                strip.className = 'mobile-page-strip';
                strip.style.width = `${stripWidth + overlap}px`;
                const front = document.createElement('div');
                front.className = 'mobile-page-front';
                const copy = isolateTransitionIds(snapshot.cloneNode(true));
                copy.style.transform = `translateX(${-first.x}px)`;
                const shade = document.createElement('div');
                shade.className = 'mobile-page-shade';
                const back = document.createElement('div');
                back.className = 'mobile-page-back';
                front.append(copy, shade);
                strip.append(front, back);
                leaf.append(strip);
                animations.push(strip.animate(keyframes.map(({ offset, transform }) => ({ offset, transform })), timing));
                animations.push(shade.animate(keyframes.map(frame => frame.light), timing));
            });
            restoreYearBookmarks(leaf, yearScroll);
            animations.push(shadow.animate(frames[0].map(frame => frame.shadow), timing));
            const newControls = captureControls();
            const fade = [{ opacity: 1 }, { opacity: 0, offset: .16 }, { opacity: 0 }];
            if (oldControls) animations.push(oldControls.animate(fade, { ...timing, direction: 'normal' }));
            if (newControls) {
                viewport.append(newControls);
                animations.push(newControls.animate(fade, { ...timing, direction: 'reverse' }));
            }
            if (backwards) animations.push(oldPage.animate([
                { opacity: 1, offset: 0 }, { opacity: 1, offset: .88 }, { opacity: 0, offset: 1 }
            ], { ...timing, direction: 'normal' }));
            playback.prepare(() => {
                startPageTurn(playback, MOBILE_PAGE_TURN_MS);
                startingPage.remove();
            });
        });
        return;
    }

    const turningPage = backwards ? refs.leftPage : refs.rightPage;
    const restingPage = backwards ? refs.rightPage : refs.leftPage;
    const { width, height } = turningPage.getBoundingClientRect();
    const pageInert = [refs.leftPage.inert, refs.rightPage.inert];
    const frontClips = [], backClips = [];
    const front = cloneTurningPage(turningPage, frontClips);
    const resting = cloneTurningPage(restingPage);
    const frontScroll = turningPage.scrollTop;
    const restingScroll = restingPage.scrollTop;
    const book = refs.spread.parentElement;
    const chapters = prepareChapterTabs(refs.spine, paper.from, paper.to);
    ribbonBinding?.begin();
    renderFn();
    setBookSection(book, paper.from);
    const reversePage = backwards ? refs.rightPage : refs.leftPage;
    const leaf = document.createElement('div');
    leaf.className = 'book-turn-leaf';
    leaf.setAttribute('aria-hidden', 'true');
    leaf.inert = true;
    // 透明度会让子层在参与深度排序之前扁平化。等纸带与五金一起投影后才交接真实纸面。
    const projection = document.createElement('div');
    projection.className = 'book-turn-projection';
    projection.inert = true;
    projection.setAttribute('aria-hidden', 'true');
    projection.append(leaf);
    resting.classList.add('book-turn-resting');
    const shadow = document.createElement('div');
    shadow.className = 'book-turn-shadow';
    refs.spread.classList.add('book-turn-preparing');
    front.classList.add('book-turn-starting');
    refs.spread.append(resting, shadow, projection, front);
    refs.leftPage.inert = true;
    refs.rightPage.inert = true;
    if (restingScroll) resting.scrollTop = restingScroll;
    if (frontScroll) front.scrollTop = frontScroll;
    restoreYearBookmarks(front, previousYearScroll);
    restoreYearBookmarks(resting, previousYearScroll);
    refs.spread.classList.add(backwards ? 'turn-back' : 'turn-forward');
    pageTurnCleanup = landed => {
        playback.stop();
        ribbonBinding?.end(landed);
        chapters?.clear();
        leaf.remove();
        projection.remove();
        front.remove();
        resting.remove();
        shadow.remove();
        setBookSection(book, paper.to);
        [refs.leftPage.inert, refs.rightPage.inert] = pageInert;
    };
    playback.wait(ready => waitForPageTurnAssets([refs.leftPage, refs.rightPage], ready), () => {
        const back = cloneTurningPage(reversePage, backClips);
        const reverseScroll = reversePage.scrollTop;
        const yearScroll = backwards ? previousYearScroll : getYearBookmarksScrollLeft();
        const frames = createPageCurlFrames(width, height, backwards, getPageCurlStripCount(width), track);
        if (!frames.length) { clearPageTurn(); return; }
        const { extent, stripHeight, lightWidth, lightHeight, sampleBounds } = getCurlDimensions(width, height);
        const stripWidth = extent / frames.length;
        const surfaces = [];
        const timing = { duration: PAGE_TURN_MS, fill: 'both', easing: 'linear' };
        // 纸张落下的最后阶段逐渐交接底页，消除副本移除瞬间的闪变。
        animations.push(resting.animate([
            { opacity: 1, offset: 0 }, { opacity: 1, offset: .72 }, { opacity: 1, offset: .9 },
            { opacity: 0, offset: .96 }, { opacity: 0, offset: 1 }
        ], timing));
        const binding = { leaf, frames, timing, animations, width, backwards };
        const faces = [mountTurningClips(front, frontClips, binding),
            mountTurningClips(back, backClips, { ...binding, back: true })];
        leaf.style.setProperty('--curl-page-width', `${width}px`);
        frames.forEach((keyframes, index) => {
            const strip = document.createElement('div');
            strip.className = 'book-curl-strip';
            strip.style.width = `${stripWidth + overlap}px`;
            strip.style.height = `${stripHeight}px`;
            strip.style.transform = keyframes[0].transform;
            faces.forEach((source, side) => {
                const face = document.createElement('div');
                face.className = `book-curl-face${side ? ' book-curl-back' : ' book-curl-front'}`;
                const surface = document.createElement('div');
                surface.className = 'book-curl-surface';
                // 移动取样窗口，正文、纸边和光带仍按整页宽度排版，共用原来的旋转中心。
                const sample = sampleBounds(index * stripWidth, (index + 1) * stripWidth + overlap, side ? !backwards : backwards);
                surface.style.setProperty('--curl-inset', `${-sample.left}px`);
                surface.style.left = `${sample.left}px`;
                surface.style.width = `${sample.width}px`;
                surface.style.height = `${height}px`;
                const copy = isolateTransitionIds(source.cloneNode(true));
                copy.classList.remove('book-turn-starting');
                copy.style.width = `${width}px`;
                copy.style.height = `${height}px`;
                const shade = document.createElement('div');
                shade.className = 'book-curl-shade';
                shade.style.width = `${lightWidth}px`;
                shade.style.height = `${lightHeight}px`;
                surface.append(copy, shade);
                face.append(surface);
                strip.append(face);
                const scroll = side ? reverseScroll : frontScroll;
                if (scroll) surfaces.push({ copy, scroll });
                animations.push(surface.animate(keyframes.map(frame => ({ offset: frame.offset,
                    transform: side ? frame.back : frame.front })), timing));
                animations.push(shade.animate(keyframes.map(frame => ({ offset: frame.offset,
                    transform: side ? frame.backLight : frame.frontLight, opacity: frame.intensity })), timing));
            });
            leaf.append(strip);
            animations.push(strip.animate(keyframes.map(({ offset, transform }) => ({ offset, transform })), timing));
        });
        const contact = document.createElement('div');
        contact.className = 'book-curl-contact';
        contact.style.height = `${stripHeight}px`;
        const ambient = document.createElement('div');
        ambient.className = 'book-curl-ambient';
        ambient.style.height = contact.style.height;
        shadow.append(ambient, contact);
        animations.push(ambient.animate(frames[0].map(frame => frame.ambient), timing));
        animations.push(contact.animate(frames[0].map(frame => frame.contact), timing));
        // 纸面在落稳前交还真实正文，避免分条副本与最终页面之间出现细缝闪动。
        animations.push(projection.animate([
            { opacity: 1, offset: 0 }, { opacity: 1, offset: .92 }, { opacity: 0, offset: 1 }
        ], timing));
        surfaces.forEach(({ copy, scroll }) => { copy.scrollTop = scroll; });
        restoreYearBookmarks(leaf, yearScroll);
        if (paper.from !== paper.to) {
            const bands = book?.querySelector?.('.book-endbands');
            if (bands) animations.push(bands.animate(createStackFrames(track, paper, 'endbands'), timing));
            book?.querySelectorAll?.('.book-page-stack').forEach(stack => {
                const side = stack.classList.contains('book-page-stack-left') ? 'left' : 'right';
                animations.push(stack.animate(createStackFrames(track, paper, side), timing));
            });
        }
        chapters?.join(track, timing, animations);
        ribbonBinding?.join({ track, from: paper.from, to: paper.to, backwards }, timing, animations);
        playback.prepare(() => {
            refs.spread.classList.remove('book-turn-preparing');
            startPageTurn(playback, PAGE_TURN_MS);
            front.remove();
        });
    });
}

function isConstrainedDevice() {
    return globalThis.navigator?.hardwareConcurrency
        && globalThis.navigator.hardwareConcurrency <= 4;
}

function getPageCurlStripCount(width) {
    if (isConstrainedDevice()) return 12;
    return width < 520 ? 18 : 24;
}

let downloadingMedia = false;

async function downloadViewerMedia() {
    if (downloadingMedia || !photoViewerState) return;
    const media = photoViewerState.photos[photoViewerState.index];
    const name = media.name || new URL(media.src, window.location.href).pathname.split('/').pop() || 'travel-media';
    downloadingMedia = true;
    const progress = createOperationProgress(media.kind === 'video' ? '下载原视频' : '下载原图片');
    try {
        if (media.blob) {
            saveBlobDownload(media.blob, name, progress);
            return;
        }
        await downloadWithProgress(media.src, name, progress);
    } catch { /* 下载组件保留具体错误与重试提示。 */ }
    finally { downloadingMedia = false; }
}

function handleDocumentClick(event) {
    if (bookDrag.consume(event)) {
        event.preventDefault();
        return;
    }
    if (coverTurn && event.target.closest('.book-transition-scene')) {
        event.preventDefault();
        if (!(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button > 0)) coverTurn.toggle();
        return;
    }
    const info = photoViewerState?.view?.info;
    if (info?.open && !info.contains(event.target)) info.open = false;
    if (event.target.closest('[data-action="download-media"]')) {
        event.preventDefault();
        void downloadViewerMedia();
        return;
    }
    const skipLink = event.target.closest('.skip-link');
    if (skipLink) {
        event.preventDefault();
        refs.stage?.focus({ preventScroll: true });
        refs.stage?.scrollIntoView({ block: 'start' });
        return;
    }
    if (event.target.closest('[data-action="open-book"]')) {
        event.preventDefault();
        if (!travelModel) {
            if (activeRoute && window.location.hash === '#preface') return;
            activeRoute = parseRoute('#cover');
            refs.status.textContent = '正在整理档案，准备翻开扉页…';
        }
        navigateTo(closedBookReadingContext?.hash || '#preface');
        return;
    }

    const retryMarkdown = event.target.closest('[data-action="retry-markdown"]');
    if (retryMarkdown) {
        event.preventDefault();
        void retryEntryMarkdown(retryMarkdown);
        return;
    }
    if (event.target.closest('[data-action="retry-load"]')) {
        event.preventDefault();
        window.location.reload();
        return;
    }
    if (event.target.closest('[data-action="export-records"]')) {
        event.preventDefault();
        navigateTo('#preface?panel=export', { animate: false });
        return;
    }
    if (event.target.closest('[data-action="delete-records"]')) {
        event.preventDefault();
        navigateTo('#preface?panel=delete', { animate: false });
        return;
    }
    if (event.target.closest('[data-action="media-health"]')) {
        event.preventDefault();
        navigateTo('#preface?panel=media', { animate: false });
        return;
    }
    if (event.target.closest('[data-action="recycle-bin"]')) {
        event.preventDefault();
        navigateTo('#preface?panel=recycle', { animate: false });
        return;
    }
    const exportRecord = event.target.closest('[data-action="export-record"]');
    if (exportRecord) {
        event.preventDefault();
        const record = travelModel?.recordsById.get(exportRecord.dataset.recordId);
        if (record) void dataTransfer.chooseRecordExport([record.desc_md]);
        return;
    }
    const exportTrip = event.target.closest('[data-action="export-trip"]');
    if (exportTrip) {
        event.preventDefault();
        dataTransfer.chooseRecordExport(travelModel.records.filter(record => getVisitKey(record) === exportTrip.dataset.tripKey).map(record => record.desc_md));
        return;
    }
    const openTrip = event.target.closest('[data-action="open-trip"]');
    if (openTrip) {
        event.preventDefault();
        navigateTo({ name: 'trip', params: { id: openTrip.dataset.tripKey } });
        return;
    }
    if (event.target.closest('[data-action="import-records"]')) {
        event.preventDefault();
        dataTransfer.chooseRecordImport();
        return;
    }
    if (event.target.closest('[data-action="export-all-data"]')) {
        event.preventDefault();
        void openDataExport().catch(error => showFeedback(error.message));
        return;
    }
    if (event.target.closest('[data-action="import-all-data"]')) {
        event.preventDefault();
        void dataTransfer.chooseImport();
        return;
    }
    if (event.target.closest('[data-action="clear-all-data"]')) {
        event.preventDefault();
        void openDataClear().catch(error => showFeedback(error.message));
        return;
    }
    if (event.target.closest('[data-action="change-password"]')) {
        event.preventDefault();
        void openPasswordChange().catch(error => showFeedback(error.message));
        return;
    }
    if (event.target.closest('[data-action="password-reset-help"]')) {
        event.preventDefault();
        void showFeedback('请在运行日记服务的电脑或服务器上操作。', {
            label: '访问安全',
            title: '如何重置密码',
            steps: [
                {
                    title: '运行重置命令',
                    description: '在项目目录打开终端并运行以下命令。',
                    command: 'npm run auth:set'
                },
                {
                    title: '设置新密码',
                    description: '按提示输入并确认新的 6 位数字密码。'
                },
                {
                    title: '返回网页验证',
                    description: '重置成功后，回到网页使用新密码验证。'
                }
            ],
            note: '没有服务器操作权限时，请联系站点维护者。'
        });
        return;
    }
    if (event.target.closest('[data-action="upload-profile-picture"]')) {
        event.preventDefault();
        profilePictureCapability = null;
        void openProfilePictureUpload().catch(error => showFeedback(error.message));
        return;
    }
    if (event.target.closest('[data-action="edit-owner-name"]')) {
        event.preventDefault();
        void openOwnerNameChange().catch(error => showFeedback(error.message));
        return;
    }
    if (event.target.closest('[data-action="add-record"]')) {
        event.preventDefault();
        void openRecordEditor().catch(error => showFeedback(error.message));
        return;
    }
    const toggleRecordActions = event.target.closest('[data-action="toggle-record-actions"]');
    if (toggleRecordActions) {
        event.preventDefault();
        toggleRecordActions.setAttribute('aria-expanded', String(toggleRecordActions.getAttribute('aria-expanded') !== 'true'));
        return;
    }
    const editRecord = event.target.closest('[data-action="edit-record"]');
    if (editRecord) {
        event.preventDefault();
        const record = travelModel?.recordsById.get(editRecord.dataset.recordId);
        if (record) void refs.openEditRecord(record).catch(error => showFeedback(error.message));
        return;
    }
    const deleteRecord = event.target.closest('[data-action="delete-record"]');
    if (deleteRecord) {
        event.preventDefault();
        const record = travelModel?.recordsById.get(deleteRecord.dataset.recordId);
        if (record) void refs.openDeleteRecord(record).catch(error => showFeedback(error.message));
        return;
    }
    const closeContextPanel = event.target.closest('[data-action="close-context-panel"]');
    if (closeContextPanel) {
        event.preventDefault();
        closeMobileContextPanel();
        return;
    }

    const openContextPanel = event.target.closest('[data-action="open-context-panel"]');
    if (openContextPanel) {
        event.preventDefault();
        openMobileContextPanel();
        return;
    }

    const showLedgerFilters = event.target.closest('[data-action="show-ledger-filters"]');
    if (showLedgerFilters) {
        event.preventDefault();
        if (isMobileLayout()) openMobileContextPanel();
        else scrollToLedgerFilters();
        return;
    }

    if (isMobileContextPanelOpen && refs.rightPage?.classList.contains('context-panel') && isMobileContextPanelDismissTarget(event.target)) {
        closeMobileContextPanel();
        return;
    }

    const clearSearch = event.target.closest('[data-action="clear-search"]');
    if (clearSearch) {
        event.preventDefault();
        handleClearSearch(clearSearch);
        return;
    }

    const closePhotoViewer = event.target.closest('[data-action="close-photo-viewer"]');
    if (closePhotoViewer) {
        event.preventDefault();
        closePhotoViewerDialog();
        return;
    }

    const openPhoto = event.target.closest('[data-action="open-media-viewer"]');
    if (openPhoto) {
        event.preventDefault();
        const photos = getPhotoViewerItems(openPhoto);
        openPhotoViewer(photos, Number(openPhoto.dataset.mediaIndex || 0), openPhoto);
        return;
    }

    const videoAction = event.target.closest('[data-video-action]');
    if (videoAction) {
        event.preventDefault();
        handleVideoViewerAction(videoAction.dataset.videoAction);
        return;
    }

    const photoAction = event.target.closest('[data-photo-action]');
    if (photoAction) {
        event.preventDefault();
        handlePhotoViewerAction(photoAction.dataset.photoAction);
        return;
    }

    const entryNav = event.target.closest('[data-action="entry-prev"], [data-action="entry-next"]');
    if (entryNav) {
        event.preventDefault();
        const nextId = entryNav.getAttribute('data-entry-id');
        if (nextId) {
            navigateTo(
                { name: 'entry', params: { id: nextId } },
                { replace: true, direction: entryNav.dataset.action === 'entry-prev' ? 'back' : 'forward' }
            );
        }
        return;
    }

    const placeNav = event.target.closest('[data-action="place-prev"], [data-action="place-next"]');
    if (placeNav) {
        event.preventDefault();
        const countryKey = placeNav.getAttribute('data-country-key');
        const adminArea = placeNav.getAttribute('data-admin-area');
        const locality = placeNav.getAttribute('data-locality') || '';
        if (countryKey) {
            navigateTo(
                { name: 'place', params: { country: countryKey, area: adminArea, locality } },
                { replace: true, direction: placeNav.dataset.action === 'place-prev' ? 'back' : 'forward' }
            );
        }
        return;
    }

    const resetLedgerFilters = event.target.closest('[data-action="reset-ledger-filters"]');
    if (resetLedgerFilters) {
        event.preventDefault();
        updateLedgerRoute(
            { ...LEDGER_FILTER_DEFAULTS },
            {
                replace: true,
                focusId: isMobileContextPanelOpen ? 'ledgerFilters' : 'ledgerSearch',
                animate: false,
                keepContextPanelOpen: isMobileContextPanelOpen
            }
        );
        return;
    }

    const ledgerView = event.target.closest('[data-ledger-view]');
    if (ledgerView) {
        event.preventDefault();
        updateLedgerRoute({ view: ledgerView.dataset.ledgerView }, { replace: true, focusId: ledgerView.id, animate: false, preserveRightScroll: true });
        return;
    }

    const ledgerToggle = event.target.closest('[data-ledger-toggle]');
    if (ledgerToggle) {
        event.preventDefault();
        const key = ledgerToggle.getAttribute('data-ledger-toggle');
        const value = ledgerToggle.getAttribute('data-value') || 'all';
        if (key) {
            const currentValues = normalizeLedgerParams(activeRoute?.params)[key];
            const nextValues = key === 'year'
                ? toggleLedgerFilterValue(currentValues, value)
                : selectLedgerFilterValue(currentValues, value);
            updateLedgerRoute({ [key]: nextValues }, {
                replace: true,
                focusId: ledgerToggle.id,
                animate: false,
                preserveRightScroll: true,
                keepContextPanelOpen: isMobileContextPanelOpen
            });
        }
        return;
    }

    const entryCard = event.target.closest('[data-open-entry]');
    if (entryCard && !event.target.closest('a, button, input')) {
        // 拖选标题或摘录时浏览器也会派发 click，不要打断复制。单击正文则以日期牌作为返回入口。
        const selection = document.getSelection?.();
        if (selection?.type === 'Range' && selection.containsNode(entryCard, true)
            && (!mousePressPoint || Math.hypot(event.clientX - mousePressPoint.x, event.clientY - mousePressPoint.y) > 2)) return;
        event.preventDefault();
        entryCard.querySelector('.entry-date-chip')?.focus({ preventScroll: true });
        rememberReadingContext();
        navigateTo({ name: 'entry', params: { id: entryCard.dataset.openEntry } });
        return;
    }

    const routeAnchor = event.target.closest('a[href^="#"]');
    if (routeAnchor) {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
        event.preventDefault();
        const href = routeAnchor.getAttribute('href');
        if (href.startsWith('#entry')) {
            rememberReadingContext();
        }
        navigateTo(href);
    }
}

function getEntryBackgroundHash() {
    if (activeRoute?.name === 'entry' || activeRoute?.name === 'photos') {
        return lastReadingHash || '#ledger';
    }

    return serializeRoute(activeRoute || { name: 'ledger', params: {} });
}

function handleDocumentKeydown(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    bookmarkPress.press(event);
    const horizontalArrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    const previous = event.key === 'ArrowLeft';
    if (horizontalArrow && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="listbox"], [role="slider"]'))) return;
    // 仅当前查看器接收快捷键，其他原生对话框仍独占键盘操作。
    if (document.querySelector('dialog[open]') && !event.target?.closest?.('[data-photo-viewer]')) return;
    if (coverTurn && ['Escape', 'Enter', ' '].includes(event.key)
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        if (!event.repeat) coverTurn.toggle();
        return;
    }
    if (isPhotoViewerOpen()) {
        if (trapPanelFocus(event, document.querySelector('.photo-viewer-panel'))) return;
        if (event.key === 'Escape' && document.fullscreenElement) {
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            const info = photoViewerState?.view?.info;
            if (info?.open) {
                info.open = false;
                info.querySelector('summary').focus({ preventScroll: true });
                return;
            }
            const toggle = document.querySelector('.photo-viewer-controls.is-more-open [aria-expanded="true"]');
            if (toggle) {
                toggle.click();
                toggle.focus({ preventScroll: true });
                return;
            }
            closePhotoViewerDialog();
            return;
        }

        const video = getViewerVideo();
        if (horizontalArrow) {
            event.preventDefault();
            if (video && !video.paused && !video.ended) {
                const duration = video.duration;
                const hasDuration = Number.isFinite(duration) && duration > 0;
                const step = hasDuration ? clamp(duration * 0.05, 1, 30) : 5;
                const delta = previous ? -step : step;
                video.currentTime = clamp(video.currentTime + delta, 0, hasDuration ? duration : Infinity);
                syncVideoViewerControls();
            } else if (photoViewerState.photos.length > 1) {
                showPhotoAt(photoViewerState.index + (previous ? -1 : 1));
            }
            return;
        }
        if (video) {
            if (event.target.matches('input, select, button, summary') && !['k', 'K', 'm', 'M', 'f', 'F'].includes(event.key)) return;
            if (event.key === ' ' || event.key === 'k' || event.key === 'K') {
                event.preventDefault();
                handleVideoViewerAction('toggle-play');
                return;
            }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                video.volume = clamp(video.volume + (event.key === 'ArrowUp' ? 0.05 : -0.05), 0, 1);
                video.muted = false;
                syncVideoViewerControls();
                return;
            }
            if (event.key === 'm' || event.key === 'M') {
                event.preventDefault();
                handleVideoViewerAction('toggle-mute');
                return;
            }
            if (event.key === 'f' || event.key === 'F') {
                event.preventDefault();
                handleVideoViewerAction('fullscreen');
            }
            return;
        }

        if (event.key === 'f' || event.key === 'F') {
            event.preventDefault();
            handlePhotoViewerAction('fullscreen');
            return;
        }

        if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            zoomPhoto(1.16);
            return;
        }

        if (event.key === '-' || event.key === '_') {
            event.preventDefault();
            zoomPhoto(0.86);
            return;
        }

        if (event.key === '0') {
            event.preventDefault();
            handlePhotoViewerAction('reset');
            return;
        }
        return;
    }

    if (isMobileContextPanelOpen && !document.querySelector('dialog[open]')
        && trapPanelFocus(event, refs.rightPage)) return;

    if (event.key === 'Escape' && isMobileContextPanelOpen) {
        event.preventDefault();
        closeMobileContextPanel();
        return;
    }

    if (horizontalArrow && !isMobileContextPanelOpen && ['entry', 'trip', 'place'].includes(activeRoute?.name)) {
        const direction = previous ? 'prev' : 'next';
        const selector = activeRoute.name === 'entry' ? `[data-action="entry-${direction}"]` : `.detail-page-turn-${direction}`;
        const button = refs.pageTurns?.querySelector(`${selector}:not(:disabled)`);
        if (button) {
            event.preventDefault();
            button.click();
        }
        return;
    }

    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
        && (horizontalArrow || event.key === 'Home' || event.key === 'End')
        && (event.target?.dataset?.ledgerToggle === 'year' || event.target?.dataset?.ledgerView)) {
        const button = event.target;
        const group = [...button.parentElement.querySelectorAll('button')];
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? group.length - 1
            : group.indexOf(button) + (previous ? -1 : 1);
        event.preventDefault();
        group[index]?.focus();
        return;
    }
    if (event.key === ' ' && event.target.matches('.entry-date-chip[href], .ledger-trip-entry')) {
        event.preventDefault();
        event.target.click();
    }
}

function trapPanelFocus(event, panel) {
    if (event.key !== 'Tab' || !panel) return false;
    const controls = [...panel.querySelectorAll('a[href], button, summary, input, select, textarea, [tabindex]')]
        .filter(node => !node.disabled && node.tabIndex >= 0
            && !node.closest('[hidden], [inert], details:not([open]) > :not(summary)') && node.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (!first) {
        event.preventDefault();
        panel.focus({ preventScroll: true });
        return true;
    }
    const focused = document.activeElement;
    if (!controls.includes(focused) || (event.shiftKey ? focused === first : focused === last)) {
        event.preventDefault();
        // 跨过首尾时目标可能在屏幕外，交由浏览器滚动面板并避开吸顶标题。
        (event.shiftKey ? last : first).focus();
        return true;
    }
    return false;
}

function rememberReadingContext() {
    if (activeRoute?.name === 'entry' || activeRoute?.name === 'photos') {
        return;
    }

    lastReadingHash = getEntryBackgroundHash();
    lastReadingScrollPosition = captureReadingPosition();
}

// 双页与连续纸面使用不同的滚动容器。只记录可见段落的下标与页内偏移，不持有已卸载的 DOM。
function readingStack() {
    if (!refs.spread?.isConnected) return null;
    switch (refs.shell.dataset.route) {
        case 'ledger': return refs.leftPage.querySelector('#ledgerList');
        case 'archive': return refs.leftPage.querySelector('.archive-country-list');
        case 'entry': return refs.rightPage.querySelector('.entry-book-article .markdown-content');
        case 'place':
        case 'trip': return refs.rightPage.querySelector('.place-records');
        default: return null; // 虚拟相册有自己的行定位与换列逻辑。
    }
}

function captureReadingAnchor(stack = readingStack()) {
    if (!stack) return null;
    const top = isMobileLayout() ? refs.spine.getBoundingClientRect().bottom
        : stack.closest('.paper-page').getBoundingClientRect().top;
    if (stack.getBoundingClientRect().top > top + 12) return null;
    const path = [];
    let item = stack;
    do {
        const index = findStackBoundary(item.children, rect => rect.bottom > top);
        path.push(index);
        item = item.children[index];
        if (!item) return null;
    } while (item.matches('.ledger-year-group, .ledger-year-entries, ul, ol') && item.children.length);
    const rect = item.getBoundingClientRect();
    return { hash: renderedPageHash, width: window.innerWidth, path,
        gap: Math.max(0, rect.top - top), fraction: Math.max(0, top - rect.top) / (rect.height || 1) };
}

function rememberReadingAnchor(event) {
    if (readingResizeFrame || isMobileContextPanelOpen || photoViewerState) return;
    if (event.target !== document && event.target !== refs.leftPage && event.target !== refs.rightPage) return;
    const stack = readingStack();
    if (!stack || event.target !== (isMobileLayout() ? document : stack.closest('.paper-page'))) return;
    readingAnchor = captureReadingAnchor(stack);
}

function restoreReadingAnchor(anchor) {
    if (!anchor || anchor.hash !== renderedPageHash) return;
    const stack = readingStack();
    let item = stack;
    for (const index of anchor.path) item = item?.children[index];
    if (!item) return;
    const mobile = isMobileLayout();
    const page = stack.closest('.paper-page');
    const top = (mobile ? refs.spine : page).getBoundingClientRect()[mobile ? 'bottom' : 'top'];
    const rect = item.getBoundingClientRect();
    const delta = rect.top - top - anchor.gap + rect.height * anchor.fraction;
    if (mobile) window.scrollBy({ top: delta, behavior: 'instant' });
    else page.scrollTop += delta;
    readingAnchor = { ...anchor, width: window.innerWidth };
}

function captureReadingPosition() {
    const link = document.activeElement?.closest?.('a[href]');
    const anchor = link && refs.spread?.contains?.(link)
        ? { href: link.getAttribute('href'), row: link.closest('[data-open-entry]')?.id } : null;
    const position = {
        hash: renderedPageHash,
        anchor,
        left: refs.leftPage?.scrollTop || 0,
        right: refs.rightPage?.scrollTop || 0,
        ledger: captureLedgerLayout(),
        reading: captureReadingAnchor(),
        windowY: window.scrollY || document.documentElement?.scrollTop || document.body?.scrollTop || 0
    };
    if (isMobileContextPageScrollLocked) position.windowY = mobileContextScrollY;
    return position;
}

// 浏览器会记住已读区段的实际高度。重建目录时沿用这些尺寸，避免上方区段退回估值挤走当前行。
function captureLedgerLayout() {
    const groups = refs.leftPage?.querySelectorAll?.('#ledgerList .ledger-deferred');
    const yearScroll = getYearBookmarksScrollLeft();
    if (!groups?.length && !yearScroll) return null;
    return {
        width: window.innerWidth,
        yearScroll,
        heights: Array.from(groups, group => group.getBoundingClientRect().height)
    };
}

function isReturningToReadingBackground(previousRoute, nextRoute) {
    if (previousRoute?.name !== 'entry' && previousRoute?.name !== 'photos') {
        return false;
    }

    return serializeRoute(nextRoute) === lastReadingHash;
}

function restoreReadingScrollPosition(position = lastReadingScrollPosition) {
    if (!position) {
        return;
    }

    if (position.ledger && position.ledger.width === window.innerWidth) {
        const groups = refs.leftPage.querySelectorAll('#ledgerList .ledger-deferred');
        const { heights } = position.ledger;
        if (groups.length === heights.length) groups.forEach((group, index) => {
            group.style.containIntrinsicBlockSize = `auto ${heights[index]}px`;
        });
        restoreYearBookmarks(refs.leftPage, position.ledger.yearScroll);
    }
    refs.leftPage.scrollTop = position.left;
    refs.rightPage.scrollTop = position.right;
    window.scrollTo({ top: position.windowY, behavior: 'instant' });
    readingAnchor = position.reading || null;
    if (readingAnchor && readingAnchor.width !== window.innerWidth) restoreReadingAnchor(readingAnchor);
}

function handleDocumentInput(event) {
    const video = getViewerVideo();
    if (video && event.target.matches('[data-video-seek]')) {
        // 拖动只预览进度，松手后统一定位；键盘和辅助技术输入仍立即生效。
        if (photoGestureState.videoSeekPointerId === null) commitVideoSeek(event.target);
        syncVideoViewerControls(event);
        return;
    }
    if (video && event.target.matches('[data-video-volume]')) {
        video.volume = clamp(Number(event.target.value), 0, 1);
        video.muted = false;
        syncVideoViewerControls();
        return;
    }
    if (!isSearchInput(event.target)) {
        return;
    }

    if (event.isComposing || isSearchComposing) {
        return;
    }

    scheduleSearchRouteUpdate(event.target);
}

function handleDocumentChange(event) {
    if (event.target === refs.profilePictureInput) {
        void handleProfilePictureSelection(event.target);
        return;
    }
    const video = getViewerVideo();
    if (video && event.target.matches('[data-video-seek]')) {
        commitVideoSeek(event.target);
        syncVideoViewerControls();
        return;
    }
    if (video && event.target.matches('[data-video-rate]')) {
        video.playbackRate = clamp(Number(event.target.value), 0.5, 2);
        syncVideoViewerControls();
        return;
    }
    const filter = event.target.closest('[data-ledger-filter]');
    if (!filter) {
        return;
    }

    const key = filter.getAttribute('data-ledger-filter');
    const value = filter.multiple
        ? [...filter.selectedOptions].map(option => option.value)
        : (filter.value || 'all');
    const nextParams = { [key]: value };
    const selectScrollTop = filter.multiple
        ? Number(filter.closest('.custom-select')?.dataset.customSelectScrollTop || 0)
        : 0;

    if (key === 'country') {
        nextParams.area = [];
        nextParams.locality = [];
    } else if (key === 'area') {
        nextParams.locality = [];
    }

    updateLedgerRoute(nextParams, {
        replace: true,
        focusId: filter.id || '',
        reopenSelectId: filter.multiple ? filter.id : '',
        selectScrollTop,
        selectActiveValue: filter.multiple ? filter.closest('.custom-select')?.dataset.customSelectActiveValue : undefined,
        animate: false,
        preserveRightScroll: true,
        keepContextPanelOpen: isMobileContextPanelOpen
    });
}

function handleSearchCompositionStart(event) {
    if (!isSearchInput(event.target)) {
        return;
    }

    isSearchComposing = true;
    clearSearchRouteTimer();
}

function handleSearchCompositionEnd(event) {
    if (!isSearchInput(event.target)) {
        return;
    }

    isSearchComposing = false;
    scheduleSearchRouteUpdate(event.target, { immediate: true });
}

function isSearchInput(target) {
    return Boolean(target?.matches?.('#ledgerSearch, #archiveSearch'));
}

function scheduleSearchRouteUpdate(input, options = {}) {
    const clear = input.parentElement?.querySelector('.search-clear');
    if (clear) clear.hidden = !input.value;
    const pending = {
        id: input.id,
        value: input.value
    };

    clearSearchRouteTimer();

    if (options.immediate) {
        applySearchRouteUpdate(pending);
        return;
    }

    searchRouteTimer = window.setTimeout(() => {
        searchRouteTimer = null;
        applySearchRouteUpdate(pending);
    }, SEARCH_UPDATE_DELAY_MS);
}

function clearSearchRouteTimer() {
    if (!searchRouteTimer) {
        return;
    }

    window.clearTimeout(searchRouteTimer);
    searchRouteTimer = null;
}

let sheetViewportFrame = 0;

function scheduleSheetViewport() {
    if (sheetViewportFrame) return;
    const root = document.documentElement;
    if (!root.hasAttribute('data-keyboard') && !document.querySelector('dialog.entry-sheet[open]')) return;
    sheetViewportFrame = requestAnimationFrame(() => {
        sheetViewportFrame = 0;
        const viewport = window.visualViewport;
        // 布局视口缩小时沿用 dvh。只有键盘覆盖纸页时才跟随可见区域，缩放由用户掌控。
        const covered = viewport?.scale === 1 && window.innerHeight - viewport.height > 64;
        if (covered) {
            const layout = viewport.height < 300 ? 'short' : '';
            if (root.getAttribute('data-keyboard') !== layout) root.setAttribute('data-keyboard', layout);
            root.style.setProperty('--sheet-visible-height', `${viewport.height}px`);
            root.style.setProperty('--sheet-visible-top', `${viewport.offsetTop}px`);
        } else if (root.hasAttribute('data-keyboard')) {
            root.removeAttribute('data-keyboard');
            root.style.removeProperty('--sheet-visible-height');
            root.style.removeProperty('--sheet-visible-top');
        }
        const field = document.activeElement;
        if (viewport?.scale !== 1 || !field?.matches('input, textarea, [contenteditable="true"]')) return;
        if (field.closest('dialog.entry-sheet[open]')) field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
}

function handleViewportResize() {
    bookDrag.cancel();
    cancelTouchPress?.();
    clearPageTurn();
    syncMobileContextPanelState();
    syncMediaOverviewDisclosure();
    syncVideoMoreControlsLayout();
    syncPhotoMoreControlsLayout();
    if (readingAnchor && !readingResizeFrame && readingAnchor.width !== window.innerWidth) {
        readingResizeFrame = requestAnimationFrame(() => {
            readingResizeFrame = 0;
            restoreReadingAnchor(readingAnchor);
        });
    }
    queuePhotoSleevePreviewSync();
    schedulePhotoViewerFit();
}

function applySearchRouteUpdate({ id, value }) {
    if ((id === 'ledgerSearch' && activeRoute?.name !== 'ledger')
        || (id === 'archiveSearch' && activeRoute?.name !== 'archive')) return;
    const input = document.getElementById?.(id);
    const searchInputState = input && document.activeElement === input ? {
        value: input.value,
        start: input.selectionStart,
        end: input.selectionEnd,
        direction: input.selectionDirection
    } : null;
    const options = { replace: true, focusId: document.activeElement?.id || '', searchInputState, animate: false };
    if (id === 'ledgerSearch') {
        if (normalizeLedgerParams(activeRoute.params).q === value.trim()) return;
        updateLedgerRoute({ q: value }, options);
        return;
    }

    if (id === 'archiveSearch') {
        if ((activeRoute.params.q || '') === value.trim()) return;
        navigateTo({ name: 'archive', params: { q: value.trim() } }, { ...options, updateArchiveList: true });
    }
}

function updateLedgerRoute(nextParams, options = {}) {
    const current = activeRoute?.name === 'ledger' ? activeRoute.params : {};
    // 点击筛选时也纳入尚未到防抖期限的搜索，避免输入被下一次导航丢弃。
    const query = document.getElementById?.('ledgerSearch')?.value ?? current.q;
    navigateTo({
        name: 'ledger',
        params: normalizeLedgerParams({ ...current, q: query, ...nextParams })
    }, {
        ...options,
        // 只有国家与行政区的变动（含清空全部）需要重新生成下级地点选项。
        updateLedgerList: !('country' in nextParams || 'area' in nextParams)
    });
}

function isMobileContextPanelDismissTarget(target) {
    return !target.closest('.paper-page-right.context-panel, dialog');
}

function openMobileContextPanel() {
    if (!refs.rightPage?.classList.contains('context-panel')) {
        return;
    }

    isMobileContextPanelOpen = true;
    syncMobileContextPanelState();
    // 夹层在隐藏时没有滚动框，等它真正显示再复位，避免继承上一章节的滚动位置。
    refs.rightPage.scrollTop = 0;
    requestAnimationFrame(focusMobileContextPanel);
}

function focusMobileContextPanel() {
    if (!isMobileContextPanelOpen || refs.rightPage?.contains(document.activeElement)) return;
    refs.rightPage?.focus({ preventScroll: true });
}

function scrollToLedgerFilters() {
    const filters = refs.rightPage?.querySelector('#ledgerFilters');
    if (!filters) return;

    filters.focus({ preventScroll: true });
    refs.rightPage.scrollTo({
        top: refs.rightPage.scrollTop + filters.getBoundingClientRect().top - refs.rightPage.getBoundingClientRect().top - 12,
        behavior: prefersReducedMotion() ? 'instant' : 'smooth'
    });
}

function closeMobileContextPanel() {
    restoreFocusBeforeHidingContextPanel();
    isMobileContextPanelOpen = false;
    syncMobileContextPanelState();
}

function restoreFocusBeforeHidingContextPanel() {
    if (!refs.rightPage || !refs.rightPage.contains(document.activeElement)) {
        return;
    }

    // 入口所在左页先解除 inert，才能在隐藏工具箱前接收焦点。
    if (refs.leftPage) refs.leftPage.inert = false;
    const toggle = document.querySelector('[data-action="open-context-panel"], [data-action="show-ledger-filters"]');
    if (toggle instanceof HTMLElement && !toggle.disabled) {
        toggle.focus({ preventScroll: true });
        return;
    }

    if (refs.stage instanceof HTMLElement) {
        refs.stage.focus({ preventScroll: true });
        return;
    }

    document.activeElement?.blur?.();
}

function lockMobileContextPageScroll() {
    if (isMobileContextPageScrollLocked) {
        return;
    }

    mobileContextScrollY = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    isMobileContextPageScrollLocked = true;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${mobileContextScrollY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
}

function unlockMobileContextPageScroll() {
    if (!isMobileContextPageScrollLocked) {
        return;
    }

    isMobileContextPageScrollLocked = false;
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.left = '';
    document.body.style.right = '';
    document.body.style.width = '';
    window.scrollTo(0, mobileContextScrollY);
    mobileContextScrollY = 0;
}

function syncMobileContextPanelState() {
    const hasContextPanel = Boolean(refs.rightPage?.classList.contains('context-panel'));
    const supportsMobilePanel = hasContextPanel && isMobileLayout();

    if (!supportsMobilePanel) {
        isMobileContextPanelOpen = false;
    }

    const isOpen = supportsMobilePanel && isMobileContextPanelOpen;
    refs.shell?.classList.toggle('mobile-context-panel-open', isOpen);
    document.documentElement.classList.toggle('mobile-context-panel-open', isOpen);
    document.body.classList.toggle('mobile-context-panel-open', isOpen);
    if (isOpen) {
        lockMobileContextPageScroll();
    } else {
        unlockMobileContextPageScroll();
    }

    if (refs.rightPage) {
        if (supportsMobilePanel) {
            refs.rightPage.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
            refs.rightPage.setAttribute('role', 'dialog');
            refs.rightPage.setAttribute('aria-label', activeRoute?.name === 'ledger' ? '高级筛选'
                : activeRoute?.name === 'preface' ? '日记工具箱' : '档案概览');
            refs.rightPage.setAttribute('aria-modal', 'true');
            refs.rightPage.setAttribute('tabindex', '-1');
            refs.rightPage.toggleAttribute('inert', !isOpen);
        } else {
            refs.rightPage.removeAttribute('aria-hidden');
            refs.rightPage.removeAttribute('role');
            refs.rightPage.removeAttribute('aria-modal');
            refs.rightPage.removeAttribute('tabindex');
            refs.rightPage.removeAttribute('inert');
            refs.rightPage.setAttribute('aria-label', '右页');
        }
    }
    if (refs.leftPage) refs.leftPage.inert = isOpen;
    if (refs.spine) refs.spine.inert = isOpen || document.body.dataset.route === 'error';

    const toggle = refs.leftPage?.querySelector('[data-action="open-context-panel"], [data-action="show-ledger-filters"]');
    if (toggle) {
        if (supportsMobilePanel) toggle.setAttribute('aria-expanded', String(isOpen));
        else toggle.removeAttribute('aria-expanded');
        // 同一个筛选入口在桌面只负责定位，手机上会打开整张夹层。
        if (toggle.id === 'ledgerFilterButton') {
            toggle.setAttribute('aria-controls', supportsMobilePanel ? 'rightPage' : 'ledgerFilters');
        }
    }
}

function isMobileLayout() {
    return window.matchMedia?.(MOBILE_CONTEXT_PANEL_QUERY).matches
        ?? ((window.innerWidth || document.documentElement.clientWidth || 1024) <= 760);
}

function setPages(leftHtml, rightHtml, rightPageMode = '', options = {}) {
    // 替换内容前一起读旧位置，零位无需写回，避免在新页面准备期间强制排版。
    const leftScrollTop = refs.leftPage.scrollTop;
    const rightScrollTop = options.preserveRightScroll ? refs.rightPage.scrollTop : 0;
    const resetRightScroll = !options.preserveRightScroll && refs.rightPage.scrollTop;
    const keepContextPanelOpen = Boolean(options.keepContextPanelOpen && isMobileContextPanelOpen);

    disposeMountedPhotoSleeves(refs.leftPage, refs.rightPage);
    refs.leftPage.innerHTML = leftHtml;
    refs.rightPage.className = ['paper-page', 'paper-page-right', rightPageMode].filter(Boolean).join(' ');
    refs.rightPage.innerHTML = rightHtml;
    if (refs.pageTurns) {
        refs.pageTurns.innerHTML = options.pageTurns || '';
        refs.pageTurns.hidden = !options.pageTurns;
    }
    syncProfilePictureImages(refs.leftPage);
    syncProfilePictureImages(refs.rightPage);
    enhanceCustomSelects(refs.leftPage);
    enhanceCustomSelects(refs.rightPage);
    isMobileContextPanelOpen = keepContextPanelOpen;
    syncMediaOverviewDisclosure();
    if (leftScrollTop) refs.leftPage.scrollTop = 0;
    if (resetRightScroll) refs.rightPage.scrollTop = 0;
    if (rightScrollTop) refs.rightPage.scrollTop = rightScrollTop;
    syncMobileContextPanelState();
    mountPhotoSleeves();
    if (options.mediaGallery) bindMediaFilters(options.mediaGallery);

    if (isMobileContextPanelOpen) requestAnimationFrame(focusMobileContextPanel);
}

function disposeMountedPhotoSleeves(...containers) {
    disposePhotoSleeves.forEach(dispose => dispose());
    disposePhotoSleeves = [];
    containers.forEach(container => container.querySelectorAll('.photo-sleeve img').forEach(releasePhotoSleeveMedia));
}

function mountPhotoSleeves() {
    document.querySelectorAll('#leftPage [data-virtual-photos], #rightPage [data-virtual-photos]').forEach(sleeve => {
        const { media, grouped } = pendingPhotoSleeves.get(sleeve.dataset.virtualPhotos);
        photoSleeveMedia.set(sleeve, media);
        disposePhotoSleeves.push(mountVirtualPhotoSleeve(sleeve, {
            media, grouped, renderItem: renderPhotoSleeveItem, renderHeading: renderPhotoSleeveHeading,
            mountMedia: async (image, waitForDisplayFrame) => {
                await waitForDisplayFrame(image);
                if (!image.isConnected) return;
                const button = image.closest('.photo-sleeve-button');
                void prefetchMediaPreview(button.dataset.mediaSrc, button.dataset.mediaKind, () => image.isConnected);
                observePageMedia(image, image, () => loadPhotoSleeveMedia(image, true, waitForDisplayFrame));
            },
            releaseMedia: releasePhotoSleeveMedia
        }));
    });
    document.querySelectorAll('#leftPage [data-preview-photos], #rightPage [data-preview-photos]').forEach(sleeve => {
        photoSleeveMedia.set(sleeve, pendingPhotoSleeves.get(sleeve.dataset.previewPhotos).media);
    });
    pendingPhotoSleeves.clear();
    syncPhotoSleevePreviewRows();
    observePhotoSleeveMedia();
}

function getLedgerRecords(params) {
    const normalized = normalizeLedgerParams(params);
    const query = normalized.q.toLowerCase();
    const records = travelModel.records.filter((record) => {
        const yearMatch = matchesLedgerFilterValue(normalized.year, record.year);
        return yearMatch
            && matchesLedgerFilterValue(normalized.month, record.month)
            && matchesLedgerFilterValue(normalized.country, record.countryKey)
            && matchesLedgerFilterValue(normalized.area, record.adminAreaKey)
            && matchesLedgerFilterValue(normalized.locality, record.locationKey)
            && (!normalized.visit.length || (normalized.visit[0] === 'repeat') === record.isRepeated)
            && matchesMediaFilter(record, normalized.media[0])
            && (!normalized.note.length || (normalized.note[0] === 'filled') === hasRecordNoteContent(record))
            && (!query || record.searchText.includes(query));
    });

    return records.sort((a, b) => compareLedgerRecords(a, b, normalized.sort, travelModel.locationText));
}

function matchesMediaFilter(record, filter) {
    if (!filter) return true;
    const hasPhotos = Array.isArray(record.photos) && record.photos.length > 0;
    const hasVideos = Array.isArray(record.videos) && record.videos.length > 0;
    switch (filter) {
        case 'any': return hasPhotos || hasVideos;
        case 'photos': return hasPhotos;
        case 'videos': return hasVideos;
        case 'none': return !hasPhotos && !hasVideos;
        default: return true;
    }
}

function getPlaceRecords(params) {
    return travelModel.recordsDesc.filter(record => (
        (!params.country || record.countryKey === params.country || record.country === params.country) &&
        (!params.area || record.adminAreaKey === params.area || record.adminArea === params.area) &&
        (!params.locality || record.locationKey === params.locality || record.locality === params.locality)
    ));
}

function ledgerFilterLabel(count) {
    return count ? `筛选与排序，已启用 ${count} 项` : '筛选与排序';
}

function syncLedgerFilterState(params) {
    const button = refs.leftPage.querySelector('#ledgerFilterButton');
    const count = countLedgerWorkbenchFilters(params);
    const badge = button.querySelector('.ledger-filter-count');
    button.setAttribute('aria-label', ledgerFilterLabel(count));
    badge.hidden = !count;
    badge.textContent = String(count);
    const update = toggle => {
        const { ledgerToggle, value } = toggle.dataset;
        const active = isLedgerFilterValueSelected(params[ledgerToggle], value);
        toggle.classList.toggle(ledgerToggle === 'year' ? 'year-bookmark-active' : 'index-segment-active', active);
        toggle.setAttribute('aria-pressed', String(active));
    };
    refs.leftPage.querySelectorAll('[data-ledger-toggle="year"]').forEach(update);
    refs.rightPage.querySelectorAll('[data-ledger-toggle]').forEach(update);
}

function renderLedgerControls(params, inputId) {
    const activeFilterCount = countLedgerWorkbenchFilters(params);
    const filterLabel = ledgerFilterLabel(activeFilterCount);

    return `
        <div class="ledger-controls">
            <label class="field-label" for="${inputId}">搜索路线</label>
            <div class="ink-field search-field">
                <input id="${inputId}" type="search" value="${escapeHtml(params.q)}" autocomplete="off" aria-label="搜索国家、行政区、目的地或日记内容" placeholder="地点或日记内容">
                <button class="search-clear" type="button" data-action="clear-search" data-target="ledger" aria-label="清空路线搜索"${params.q ? '' : ' hidden'}>×</button>
            </div>
            <button class="paper-button ledger-filter-trigger" id="ledgerFilterButton" type="button" data-action="show-ledger-filters" aria-controls="ledgerFilters" aria-label="${filterLabel}">
                <svg class="ledger-filter-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 6h16M7 12h10M10 18h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
                </svg>
                <span>筛选<span class="ledger-filter-label-wide">与排序</span></span>
                <span class="ledger-filter-count" aria-hidden="true"${activeFilterCount ? '' : ' hidden'}>${activeFilterCount}</span>
            </button>
        </div>
    `;
}

function countLedgerWorkbenchFilters(params) {
    const normalized = normalizeLedgerParams(params);
    const filterKeys = ['month', 'country', 'area', 'locality', 'visit', 'media', 'note'];
    const filterCount = filterKeys.reduce((count, key) => count + (normalized[key].length > 0 ? 1 : 0), 0);
    return filterCount + (normalized.sort !== DEFAULT_LEDGER_SORT ? 1 : 0);
}

function renderLedgerGroups(records, params = {}, renderEntry = renderLedgerEntry, unit = '篇') {
    const sort = normalizeLedgerParams(params).sort;
    const groups = [];
    let currentKey = '';
    let currentRecords = [];

    records.forEach((record) => {
        const label = getLedgerGroupLabel(record, sort);
        const key = `${sort}:${label}`;

        if (currentKey && key !== currentKey) {
            groups.push({ label: currentKey.split(':').slice(1).join(':'), records: currentRecords });
            currentRecords = [];
        }

        currentKey = key;
        currentRecords.push(record);
    });

    if (currentRecords.length) {
        groups.push({ label: currentKey.split(':').slice(1).join(':'), records: currentRecords });
    }

    return groups.map((group, index) => `
        <section class="ledger-year-group" aria-label="${escapeHtml(getLedgerGroupAriaLabel(group.label, sort))}">
            <header class="ledger-year-divider">
                <h2>${escapeHtml(group.label)}</h2>
                <p>${group.records.length} ${unit}</p>
            </header>
            ${renderLedgerBlocks(group.records.map(renderEntry), index === 0)}
        </section>
    `).join('');
}

// 标题排序可能只有一个分组。按整组生成条目再分段，保留链接顺序和每组第一张日期牌的回形针。
function renderLedgerBlocks(entries, firstGroup) {
    const blocks = [];
    for (let start = 0; start < entries.length; start += LEDGER_BLOCK_SIZE) {
        const rows = entries.slice(start, start + LEDGER_BLOCK_SIZE);
        const deferred = firstGroup && start === 0 ? '' : ' ledger-deferred';
        blocks.push(`
            <div class="ledger-year-entries${deferred}" style="--ledger-rows: ${rows.length}">
                ${rows.join('')}
            </div>`);
    }
    return blocks.join('');
}

function getLedgerGroupLabel(record, sort) {
    if (sort === 'area' || sort === 'location') {
        return record.adminArea || record.country || '未知地点';
    }

    if (sort === 'title') {
        return '按标题排序';
    }

    return record.year || (record.date || '').slice(0, 4) || '未知';
}

function getLedgerGroupAriaLabel(label, sort) {
    if (sort === 'area' || sort === 'location') {
        return `${label} 路线`;
    }

    if (sort === 'title') {
        return '按标题排序的路线';
    }

    return `${label} 年路线`;
}

function renderLedgerEntry(record) {
    const id = escapeHtml(record.id);
    const date = record.date || '';
    const media = [
        record.photos?.length && `${record.photos.length} 张图片`,
        record.videos?.length && `${record.videos.length} 段视频`
    ].filter(Boolean).join(' · ');
    // 日期、地点、行程分别使用原生链接。逐行拼接，避免长目录为每条记录再创建十余个缩进文本节点。
    const href = serializeRoute({ name: 'entry', params: { id: record.id } });
    const repeat = record.isRepeated ? '<span class="repeat-stamp">再次到访</span>' : '';
    return `<article class="ledger-entry" id="entry-card-${id}" data-open-entry="${id}">`
        + `<a class="entry-date-chip" href="${href}" aria-label="打开 ${escapeHtml(record.title)} 日记，${escapeHtml(date)}">`
        + `<time datetime="${escapeHtml(date)}">${escapeHtml(date.slice(8, 10) || '--')}</time><span>${escapeHtml(date.slice(0, 7))}</span></a>`
        + `<div class="entry-note"><h3>${escapeHtml(record.title)}</h3><span class="entry-location">`
        + `<a class="location-chip" href="${recordPlaceHash(record)}">${escapeHtml(travelModel.locationText(record))}</a></span>`
        + `<div class="entry-tags">${media}${repeat}${renderTripGroupHint(record)}</div></div></article>`;
}

function getLedgerTrips(filtered) {
    const seen = new Set();
    return filtered.flatMap(record => {
        const key = getVisitKey(record);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ ...record, tripKey: key, tripRecords: getTripRecords(key) }];
    });
}

function renderLedgerTripEntry(record, index) {
    const records = record.tripRecords;
    const first = records[0];
    const last = records.at(-1);
    const places = getTripRoutePlaces(records).join(' → ');
    const snapshot = buildRecordSetSnapshot(records);
    const dates = [...new Set([first.date, last.date])].map(date => `<time>${escapeHtml(date)}</time>`).join(' 至 ');
    const dateChip = `<time datetime="${escapeHtml(record.date)}" class="entry-date-chip"><strong>${escapeHtml(record.date.slice(8, 10))}</strong><span>${escapeHtml(record.date.slice(0, 7))}</span></time>`;
    return `<a class="ledger-entry ledger-trip-entry" href="${serializeRoute({ name: 'trip', params: { id: record.tripKey } })}" aria-label="打开行程 ${escapeHtml(record.tripGroupLabel)}：${escapeHtml(places)}">
        ${index === 0 ? renderRecordPaperclip(dateChip) : dateChip}
        <div class="entry-note"><h3>${escapeHtml(places)}</h3><span class="entry-location">${dates}</span>
            <div class="entry-tags"><span class="ledger-trip-summary"><span>${records.length} 篇笔记</span><span>${snapshot.photoCount} 张图片</span><span>${snapshot.videoCount} 段视频</span></span>${renderTripGroupHint(record, { linked: false })}</div>
        </div></a>`;
}

function renderTripGroupHint(record, { linked = true } = {}) {
    const count = Number(record.tripRecordCount) || 0;
    const label = String(record.tripGroupLabel || '');
    if (!label) {
        return '';
    }

    const variant = Math.max(0, (Number.parseInt(label, 10) || 1) - 1) % 8;

    if (!linked) {
        return `<span class="trip-stamp trip-variant-${variant}">行程 ${escapeHtml(label)}</span>`;
    }

    return `<a class="trip-stamp trip-variant-${variant}" href="${serializeRoute({ name: 'trip', params: { id: getVisitKey(record) } })}" aria-label="行程 ${escapeHtml(label)}，本次行程共有 ${count} 篇日记，打开行程" title="查看本次行程">行程 ${escapeHtml(label)}</a>`;
}

function renderCountryFolder(country, filtered = false) {
    const scopeSummary = country.adminAreas.length
        ? `${country.adminAreas.length} 个${country.labels.adminArea}`
        : `${country.localityCount} 个${country.labels.locality}`;

    return `
        <section class="country-folder" aria-label="${escapeHtml(country.country)}">
            <div class="country-head">
                <h2>${escapeHtml(country.country)}</h2>
                <span>${filtered ? `匹配 ${country.areas.length} 组 · 全部 ${country.count} 次到访` : `${escapeHtml(scopeSummary)} · ${country.count} 次到访`}</span>
            </div>
            <div class="luggage-grid">
                ${country.areas.map(renderLuggageTag).join('')}
            </div>
        </section>
    `;
}

function renderLuggageTag(area) {
    return `
        <a class="luggage-tag" href="${areaHash(area)}">
            <strong>${escapeHtml(area.label)}</strong>
            <span>${area.count} 次到访 · ${area.localityCount} 个地点</span>
            <small>最近 ${escapeHtml(area.latestDate)}</small>
        </a>
    `;
}

function renderPhotoSleeve(record, options = {}) {
    const media = options.media || getRecordMedia(record);
    if (!media.length) return '<p class="photo-note">这篇记录没有图片或视频附件。</p>';

    const { previewRows = 0, showViewAll = false, groupByRecord = false } = options;
    const isPreview = Number.isFinite(previewRows) && previewRows > 0;
    const shouldRenderViewAll = showViewAll && isPreview && media.length > previewRows;
    const viewAllHref = shouldRenderViewAll
        ? (options.viewAllHref || serializeRoute({ name: 'photos', params: { id: record.id } })) : '';

    if (!isPreview && media.length > 60) {
        const key = String(++photoSleeveSequence);
        pendingPhotoSleeves.set(key, { media, grouped: groupByRecord });
        return `<div class="photo-sleeve photo-sleeve-virtual" data-virtual-photos="${key}" aria-label="图片与视频附件"></div>`;
    }

    let previewKey = '';
    if (isPreview) {
        previewKey = String(++photoSleeveSequence);
        pendingPhotoSleeves.set(previewKey, { media });
    }

    return `
        <div class="photo-sleeve${isPreview ? ' photo-sleeve-preview' : ''}"${isPreview ? ` data-preview-rows="${previewRows}" data-preview-photos="${previewKey}"` : ''} aria-label="图片与视频附件">
            ${(isPreview ? [] : media).map((item, index) => `
                ${groupByRecord && (index === 0 || item.recordId !== media[index - 1].recordId) ? renderPhotoSleeveHeading(item, index) : ''}
                ${renderPhotoSleeveItem(item, index)}
            `).join('')}
            ${shouldRenderViewAll ? `
                <a class="paper-button photo-sleeve-action" href="${escapeHtml(viewAllHref)}" data-action="view-all-photos">
                    查看全部媒体（${media.length} 项）
                </a>
            ` : ''}
        </div>
    `;
}

function renderPhotoSleeveHeading(item, index) {
    return `<div class="photo-sleeve-group-heading"${index === 0 ? ' data-first-group' : ''}>
        <time datetime="${escapeHtml(item.recordDate)}">${escapeHtml(item.recordDate)}</time>
        <h2>${escapeHtml(item.recordTitle)}</h2>
    </div>`;
}

function renderPhotoSleeveItem(item, index) {
    // 查看器和键盘按筛选结果导航，相纸的朝向仍沿用这本相册的原始顺序。
    const original = Number.isInteger(item.albumIndex) && item.albumIndex !== index
        ? ` data-album-index="${item.albumIndex}"` : '';
    return `<button class="photo-sleeve-button${item.kind === 'video' ? ' photo-sleeve-video' : ''}" type="button" data-action="open-media-viewer" data-media-index="${index}"${original} data-media-kind="${item.kind}" data-media-name="${escapeHtml(item.name)}" data-media-src="${escapeHtml(item.src)}" data-media-alt="${escapeHtml(item.alt)}" aria-label="打开${item.kind === 'video' ? '视频' : '图片'} ${escapeHtml(item.name)}">
        <img data-src="${escapeHtml(getMediaPreviewUrl(item.src))}" alt="${escapeHtml(item.alt)}" loading="lazy" decoding="async">
        <span class="photo-sleeve-loading" aria-hidden="true">加载中…</span>
        ${item.kind === 'video' ? '<span class="photo-sleeve-play" aria-hidden="true">▶</span><span class="photo-sleeve-kind">视频</span>' : ''}
        <span class="photo-sleeve-media-error" role="status" hidden>
            <span aria-hidden="true">查看原文件</span>
            <span class="sr-only">预览不可用：${escapeHtml(item.name)}，点击查看原文件。</span>
        </span>
        <span class="photo-sleeve-index">${escapeHtml(String(index + 1).padStart(2, '0'))}</span>
    </button>
    `;
}

function loadPhotoSleeveMedia(image, retry = true, beforeDisplay) {
    if (!pageMediaLoads.has(image) && image.dataset?.src) {
        const button = image.closest('.photo-sleeve-button');
        if (!button) return;
        if (button.classList?.contains('is-media-error')) {
            button.classList.remove('is-media-error');
            button.removeAttribute('title');
            button.setAttribute('aria-label', `打开${button.dataset.mediaKind === 'video' ? '视频' : '图片'} ${button.dataset.mediaName}`);
            button.querySelector('.photo-sleeve-media-error')?.setAttribute('hidden', '');
        }
        // 视口检测已由调用方完成，主动解码不再等待浏览器的第二轮懒加载。
        image.loading = 'eager';
        const ready = loadMediaPreview(image, button.dataset.mediaSrc, button.dataset.mediaKind, () => isMediaPreviewVisible(image), beforeDisplay)
            .then(() => {
                if (image.isConnected && image.naturalWidth > 0) button.classList.add('is-media-ready');
            })
            .catch(async error => {
                if (error.name === 'AbortError' || !retry || !image.isConnected) throw error;
                await new Promise(resolve => setTimeout(resolve, 250));
                if (pageMediaLoads.get(image) !== ready || !image.isConnected || !isMediaPreviewVisible(button)) {
                    throw new DOMException('预览已离开可见区域', 'AbortError');
                }
                releaseMediaPreview(image);
                pageMediaLoads.delete(image);
                return loadPhotoSleeveMedia(image, false, beforeDisplay);
            });
        pageMediaLoads.set(image, ready);
    }
    return pageMediaLoads.get(image);
}

function observePhotoSleeveMedia() {
    // 虚拟窗口自行调度，避免覆盖其加载器并绕过滚动和解码限流。
    const images = document.querySelectorAll('#leftPage .photo-sleeve:not([data-virtual-photos]) img[data-src], #rightPage .photo-sleeve:not([data-virtual-photos]) img[data-src]');
    images.forEach(image => observePageMedia(image, image, () => loadPhotoSleeveMedia(image)));
}

function releasePhotoSleeveMedia(image) {
    pageMediaObservers.get(image)?.();
    pageMediaObservers.delete(image);
    pageMediaLoads.delete(image);
    releaseMediaPreview(image);
}

function syncPhotoSleevePreviewRows() {
    observedPhotoSleeves.forEach((sleeve) => {
        if (!sleeve.isConnected) {
            photoSleeveResizeObserver?.unobserve(sleeve);
            observedPhotoSleeves.delete(sleeve);
        }
    });
    document.querySelectorAll('#leftPage .photo-sleeve-preview, #rightPage .photo-sleeve-preview').forEach((sleeve) => {
        observePhotoSleevePreview(sleeve);
        const previewRows = Number(sleeve.dataset.previewRows || ENTRY_PHOTO_PREVIEW_ROWS);
        const columnCount = getPhotoSleeveColumnCount(sleeve);
        const visibleLimit = columnCount * previewRows;
        const buttons = Array.from(sleeve.querySelectorAll('.photo-sleeve-button'));
        const action = sleeve.querySelector('[data-action="view-all-photos"]');
        const media = photoSleeveMedia.get(sleeve);
        if (!media) return;
        const count = Math.min(media.length, visibleLimit);
        buttons.slice(count).forEach(button => {
            button.querySelectorAll('img').forEach(releasePhotoSleeveMedia);
            button.remove();
        });
        if (buttons.length < count) {
            const template = document.createElement('template');
            template.innerHTML = media.slice(buttons.length, count).map((item, offset) => renderPhotoSleeveItem(item, buttons.length + offset)).join('');
            const images = [...template.content.querySelectorAll('img')];
            sleeve.insertBefore(template.content, action);
            images.forEach(image => observePageMedia(image, image, () => loadPhotoSleeveMedia(image)));
        }

        if (action) {
            action.hidden = media.length <= visibleLimit;
        }
    });
}

function queuePhotoSleevePreviewSync() {
    syncPhotoSleevePreviewRows();

    if (photoPreviewResizeTimer) {
        window.clearTimeout(photoPreviewResizeTimer);
    }
    if (photoPreviewLateResizeTimer) {
        window.clearTimeout(photoPreviewLateResizeTimer);
    }

    photoPreviewResizeTimer = window.setTimeout(() => {
        photoPreviewResizeTimer = null;
        syncPhotoSleevePreviewRows();
    }, 160);
    photoPreviewLateResizeTimer = window.setTimeout(() => {
        photoPreviewLateResizeTimer = null;
        syncPhotoSleevePreviewRows();
    }, 900);
}

function observePhotoSleevePreview(sleeve) {
    if (!('ResizeObserver' in window) || observedPhotoSleeves.has(sleeve)) {
        return;
    }

    if (!photoSleeveResizeObserver) {
        photoSleeveResizeObserver = new ResizeObserver(() => {
            queuePhotoSleevePreviewSync();
        });
    }

    photoSleeveResizeObserver.observe(sleeve);
    observedPhotoSleeves.add(sleeve);
}

function getPhotoSleeveColumnCount(sleeve) {
    const columns = window.getComputedStyle(sleeve).gridTemplateColumns;
    const columnCount = columns.split(' ').filter(Boolean).length;

    return Math.max(1, columnCount || 1);
}

function filterToggleButton(label, key, value, activeValue) {
    const active = isLedgerFilterValueSelected(activeValue, value);

    return `
        <button class="index-segment${active ? ' index-segment-active' : ''}" id="ledger-${escapeHtml(key)}-${escapeHtml(value)}" type="button" data-ledger-toggle="${escapeHtml(key)}" data-value="${escapeHtml(value)}" aria-pressed="${active ? 'true' : 'false'}">
            ${escapeHtml(label)}
        </button>
    `;
}

function isLedgerFilterValueSelected(activeValues, value) {
    const values = normalizeFilterValues(activeValues);
    return value === 'all' ? values.length === 0 : values.includes(value);
}

function toggleLedgerFilterValue(activeValues, value) {
    if (value === 'all') return [];

    const values = normalizeFilterValues(activeValues);
    return values.includes(value)
        ? values.filter(item => item !== value)
        : [...values, value];
}

function selectLedgerFilterValue(activeValues, value) {
    if (value === 'all') return [];

    const values = normalizeFilterValues(activeValues);
    return values.includes(value) ? [] : [value];
}

function matchesLedgerFilterValue(activeValues, value) {
    return activeValues.length === 0 || activeValues.includes(value);
}

function getAdminAreaFilterOptions(country) {
    const normalizedCountries = normalizeFilterValues(country);

    return travelModel.filterOptions.adminAreas.filter(area => (
        normalizedCountries.length === 0 || normalizedCountries.includes(area.countryKey)
    ));
}

function getLocalityFilterOptions(country, area) {
    const normalizedCountries = normalizeFilterValues(country);
    const normalizedAreas = normalizeFilterValues(area);

    return travelModel.filterOptions.localities.filter(locality => (
        (normalizedCountries.length === 0 || normalizedCountries.includes(locality.countryKey))
        && (normalizedAreas.length === 0 || normalizedAreas.includes(locality.adminAreaKey))
    ));
}

function hasActiveLedgerFilter(params) {
    const normalized = normalizeLedgerParams(params);

    return normalized.year.length > 0
        || normalized.month.length > 0
        || normalized.country.length > 0
        || normalized.area.length > 0
        || normalized.locality.length > 0
        || normalized.visit.length > 0
        || normalized.media.length > 0
        || normalized.note.length > 0
        || Boolean(normalized.q);
}

function yearToggleButton(label, value, activeYears) {
    const active = isLedgerFilterValueSelected(activeYears, value);
    return `<button class="year-bookmark${active ? ' year-bookmark-active' : ''}" id="ledger-year-${escapeHtml(value)}" type="button" data-ledger-toggle="year" data-value="${escapeHtml(value)}" aria-pressed="${active ? 'true' : 'false'}">${escapeHtml(label)}</button>`;
}

function getRememberedLedgerView() {
    try {
        const saved = window.localStorage?.getItem(LEDGER_VIEW_STORAGE_KEY);
        if (saved === 'notes' || saved === 'trips') return saved;
    } catch {
        // 存储不可用时仍在本次浏览中保留分类。
    }
    return lastLedgerView;
}

function rememberLedgerView(view) {
    lastLedgerView = view === 'trips' ? 'trips' : 'notes';
    try {
        window.localStorage?.setItem(LEDGER_VIEW_STORAGE_KEY, lastLedgerView);
    } catch {
        // 浏览器限制存储不影响目录切换。
    }
}

function normalizeLedgerParams(params = {}) {
    return {
        year: normalizeFilterValues(params.year),
        month: normalizeMonth(params.month),
        country: normalizeFilterValues(params.country),
        area: normalizeFilterValues(params.area || params.province),
        locality: normalizeFilterValues(params.locality || params.city),
        visit: normalizeVisit(params.visit),
        media: normalizeMedia(params.media),
        note: normalizeNote(params.note),
        q: (params.q || '').trim(),
        view: params.view === 'trips' ? 'trips' : 'notes',
        sort: normalizeLedgerSort(params.sort)
    };
}

function normalizeMonth(month) {
    const months = normalizeFilterValues(month).map(value => value.padStart(2, '0'));
    return [...new Set(months.filter(value => /^(0[1-9]|1[0-2])$/.test(value)))];
}

function normalizeFilterValues(value, validate = () => true) {
    const source = Array.isArray(value) ? value : [value];
    const normalized = source
        .map(item => String(item || '').trim())
        .filter(item => item && item !== 'all' && item !== 'All' && validate(item));
    return [...new Set(normalized)];
}

function normalizeVisit(visit) {
    return normalizeFilterValues(visit, value => value === 'first' || value === 'repeat').slice(0, 1);
}

function normalizeMedia(media) {
    return normalizeFilterValues(media, value => ['any', 'photos', 'videos', 'none'].includes(value)).slice(0, 1);
}

function normalizeNote(note) {
    return normalizeFilterValues(note, value => value === 'filled' || value === 'empty').slice(0, 1);
}

function normalizeLedgerSort(sort) {
    if (sort === 'province') return 'area';
    return LEDGER_SORT_OPTIONS.has(sort) ? sort : DEFAULT_LEDGER_SORT;
}

function canonicalizeLocationRoute(route) {
    if (!travelModel || !route) return route;

    if (route.name === 'trip' && !route.params.id) {
        return { ...route, name: 'ledger', params: normalizeLedgerParams({ view: 'trips' }) };
    }

    if (route.name === 'ledger') {
        const params = normalizeLedgerParams(route.params);
        const matching = resolveLedgerLocations(travelModel.filterOptions, params);
        return { ...route, params: { ...params, ...matching } };
    }

    if (route.name === 'place') {
        return { ...route, params: resolvePlace(travelModel.filterOptions, route.params) };
    }

    return route;
}

function hasLegacyLocationQuery(hash = '') {
    return /[?&](?:province|city)=/.test(hash) || /[?&]sort=province(?:&|$)/.test(hash);
}

function getPlaceLabel(params, matching = []) {
    const record = matching[0];
    if (!record) return '地点';
    if (!params.area && !params.locality) return record.country;

    return formatLocationText({
        country: record.country,
        countryCode: record.countryCode,
        adminArea: params.area ? record.adminArea : '',
        locality: params.locality ? record.locality : ''
    }, {
        includeCountry: !isDomesticLocation(record)
    });
}

function recordPlaceHash(record) {
    // 记录已经包含规范标识，无需按每张卡片的可见名称再次查找选项。
    return serializeRoute({ name: 'place', params: {
        country: record.countryKey, area: record.adminAreaKey, locality: record.locationKey
    } });
}

function areaHash(area) {
    return serializeRoute({ name: 'place', params: {
        country: area.countryKey, area: area.isCountryLevel ? '' : area.key
    } });
}

function hasRecordNoteContent(record) {
    if (record.descLoadFailed) return false;
    if (typeof record.descMarkdown === 'string' && record.descMarkdown.trim()) {
        return Boolean(record.descMarkdown.replace(/^#\s+.*(?:\n|$)/, '').trim());
    }

    return Boolean(String(record.descBodyHtml || '').replace(/<[^>]*>/g, '').trim());
}

function getTodayDate() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}

function formatDateRange(startDate, endDate, precision = 'month') {
    const start = formatDateForRange(startDate, precision);
    const end = formatDateForRange(endDate, precision);

    if (!start && !end) {
        return '未知';
    }

    if (!start || start === end) {
        return end || start;
    }

    if (!end) {
        return start;
    }

    return `${start} - ${end}`;
}

function formatDateForRange(dateStr, precision) {
    const match = String(dateStr || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (!match) {
        return dateStr || '';
    }

    const [, year, month, day] = match;
    if (precision === 'day' && day) {
        return `${year}.${month}.${day}`;
    }

    return `${year}.${month}`;
}

function restoreFocus({ focusId, reopenSelectId, selectScrollTop = 0, selectActiveValue, searchInputState }) {
    if (!focusId) return;

    if (reopenSelectId === focusId) {
        const trigger = document.getElementById(`${focusId}Button`);
        const wrapper = trigger?.closest('[data-custom-select]');
        if (!trigger || !wrapper || wrapper.classList.contains('is-open')) return;
        wrapper.classList.add('is-reopening');
        if (selectActiveValue !== undefined) wrapper.dataset.customSelectActiveValue = selectActiveValue;
        trigger.focus({ preventScroll: true });
        trigger.click();
        const menu = wrapper.querySelector('[data-custom-select-menu]');
        if (menu) menu.scrollTop = selectScrollTop;
        requestAnimationFrame(() => wrapper.classList.remove('is-reopening'));
        return;
    }

    const target = document.getElementById(`${focusId}Button`) || document.getElementById(focusId);
    if (!target) return;
    const initialFocus = document.activeElement;
    const initialValue = target.value;
    requestAnimationFrame(() => {
        // 输入框可能已被下一轮渲染替换，或用户已移到其他控件。
        if (target.isConnected === false || target.value !== initialValue) return;
        if (document.activeElement !== initialFocus && document.activeElement !== refs.rightPage) return;
        target.focus({ preventScroll: true });
        if (typeof target.setSelectionRange === 'function') {
            if (searchInputState) target.value = searchInputState.value;
            const end = searchInputState?.end ?? target.value.length;
            target.setSelectionRange(searchInputState?.start ?? end, end, searchInputState?.direction || 'none');
        }
    });
}

function prefersReducedMotion() {
    // 后台不启动新的动效，防止暂停的渲染帧一直持有交互锁。
    return globalThis.document?.hidden || window.matchMedia(REDUCED_MOTION_QUERY).matches;
}
