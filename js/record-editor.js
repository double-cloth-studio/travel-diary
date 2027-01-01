import { example } from './example.mjs?v=4.1.14';
import { createMediaPreview, saveMediaPreview } from './media-preview.mjs?v=4.1.14';
import { escapeHtml, getMediaFileUrl } from './utils.js?v=4.1.14';
import { createMediaFileLink, mediaOrderIcon } from './media-file-link.js?v=4.1.14';
import { markdownHighlightChange, splitMarkdown, previewHtml, previewToMarkdown } from './markdown-editor.js?v=4.1.14';
import {
    MAXIMUM_IMAGE_FILE_BYTES,
    MAXIMUM_MEDIA_BATCH_BYTES,
    MAXIMUM_MEDIA_FILE_BYTES,
    MAXIMUM_VIDEO_FILE_BYTES,
    mediaBytes,
    readUploads,
    sameMediaContent
} from './photo-uploads.mjs?v=4.1.14';
import { DRAFT_FORMAT, RECORD_FIELDS, buildMarkdown, defaultMarkdownPath, prepareRecord, recordSlug } from './record-input.mjs?v=4.1.14';
import { getRecordAutofill, getRecordOptions, suggestedMarkdownPath, suggestedTripId } from './record-suggestions.mjs?v=4.1.14';
import { createDraftBlob, readRecordSource } from './draft-archive.mjs?v=4.1.14';
import { fetchMediaTime, readMediaTime, sortMediaByTime } from './media-time.mjs?v=4.1.14';
import { orderMedia } from './media-order.mjs?v=4.1.14';
import { detectWriterCapability } from './writer-capability.js?v=4.1.14';
import { createPasswordGate } from './record-password.js?v=4.1.14';
import { enhanceCustomSelects, updateCustomSelectPlacement } from './custom-select.js?v=4.1.14';
import { confirmFeedback, showFeedback } from './feedback-dialog.js?v=4.1.14';
import { ByteSource, sourceOf } from './zip-stream.mjs';
import { MAXIMUM_RECORD_ARCHIVE_BYTES, MAXIMUM_RECORD_MEDIA_ITEMS } from './file-limits.mjs?v=4.1.14';
import { createOperationProgress, saveBlobDownload, uploadWithProgress } from './operation-progress.js?v=4.1.14';

const POINTER_MOVE_TOLERANCE = 8;
const PHOTO_PREVIEW_WIDTH = 320;
const PHOTO_PREVIEW_HEIGHT = 200;
const SUSPENDED_PREVIEW_BYTES = 2 * 1024 * 1024;
let recordEditorCount = 0;

function checkMediaSelection({ photos, videos, uploads }, restoring = []) {
    const usage = { image: photos, video: videos, bytes: 0 };
    for (const upload of uploads) {
        usage[upload.kind] += 1;
        usage.bytes += upload.size;
    }
    for (const item of restoring) {
        usage[item.type === 'photo' ? 'image' : 'video'] += 1;
        usage.bytes += item.upload?.size || 0;
    }
    validateMediaUsage(usage);
    return usage;
}

function validateMediaUsage({ image, video, bytes }, unclassified = 0) {
    if (image > MAXIMUM_RECORD_MEDIA_ITEMS || video > MAXIMUM_RECORD_MEDIA_ITEMS) {
        const label = image > MAXIMUM_RECORD_MEDIA_ITEMS ? '图片' : '视频';
        throw new Error(`${label}已有引用与待上传文件合计不能超过 ${MAXIMUM_RECORD_MEDIA_ITEMS} 项。`);
    }
    if (image + video + unclassified > 2 * MAXIMUM_RECORD_MEDIA_ITEMS) {
        throw new Error(`每篇日记的图片和视频各不能超过 ${MAXIMUM_RECORD_MEDIA_ITEMS} 项。`);
    }
    if (bytes > MAXIMUM_MEDIA_BATCH_BYTES) {
        throw new Error(`待保存的图片和视频合计不能超过 ${MAXIMUM_MEDIA_BATCH_BYTES / 1024 / 1024} MiB。`);
    }
}

async function readSelectedMedia(files, selection, operationProgress, status) {
    const usage = checkMediaSelection(selection);
    validateMediaUsage(usage, files.length);
    if (files.some(file => !file.size)) throw new Error('不能选择空媒体文件。');
    if (files.some(file => file.size > MAXIMUM_MEDIA_FILE_BYTES)) {
        throw new Error(`单个视频不能超过 ${MAXIMUM_VIDEO_FILE_BYTES / 1024 / 1024} MiB。`);
    }
    if (files.some(file => file.type.startsWith('image/') && file.size > MAXIMUM_IMAGE_FILE_BYTES)) {
        throw new Error(`单张图片不能超过 ${MAXIMUM_IMAGE_FILE_BYTES / 1024 / 1024} MiB。`);
    }
    usage.bytes += files.reduce((total, file) => total + file.size, 0);
    validateMediaUsage(usage);
    const pending = [];
    const bySize = new Map();
    function indexUpload(upload) {
        if (!bySize.has(upload.size)) bySize.set(upload.size, []);
        bySize.get(upload.size).push(upload);
    }
    selection.uploads.forEach(indexUpload);
    for (const [fileIndex, file] of files.entries()) {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
        status(`正在读取 ${fileIndex + 1}/${files.length}：${file.name}`);
        operationProgress.update(fileIndex, files.length, `正在处理：${file.name}`, 'files');
        const data = sourceOf(file);
        data.head = await data.read(0, Math.min(16386, data.size));
        operationProgress.throwIfCancelled();
        const photo = readUploads([{ id, name: file.name.slice(0, 200), data }])[0];
        // 拖入文件的 MIME 可能为空，按实际文件头分类后再检查各自上限。
        usage[photo.kind] += 1;
        validateMediaUsage(usage);
        for (const existing of bySize.get(photo.size) || []) {
            if (existing.kind === photo.kind
                && await sameMediaContent(existing.data, photo.data, () => operationProgress.throwIfCancelled())) {
                throw Object.assign(new Error(`“${photo.name}”已选择过同样的文件，不能重复上传。`), { code: 'DUPLICATE_MEDIA' });
            }
        }
        pending.push(photo);
        indexUpload(photo);
        operationProgress.update(fileIndex + 1, files.length, '正在校验媒体文件…', 'files');
    }
    return pending;
}

function pointerMoved(start, event) {
    return Math.abs(event.clientX - start.x) > POINTER_MOVE_TOLERANCE
        || Math.abs(event.clientY - start.y) > POINTER_MOVE_TOLERANCE;
}

function moveMediaGroup(order, keys, beforeKey = null) {
    const moving = order.filter(key => keys.has(key));
    const remaining = order.filter(key => !keys.has(key));
    const index = beforeKey === null ? remaining.length : remaining.indexOf(beforeKey);
    if (!moving.length || index < 0) return order;
    return [...remaining.slice(0, index), ...moving, ...remaining.slice(index)];
}

function restoreMediaItems(order, active, restored) {
    const byKey = new Map([...active, ...restored].map(item => [item.key, item]));
    const items = order.filter(key => byKey.has(key)).map(key => byKey.get(key));
    // 同名上传按选择次序分配文件名，不能因分批恢复而交换内容。
    const uploads = items.filter(item => item.upload).map(item => item.upload).sort((a, b) => a.sequence - b.sequence);
    return { items, uploads };
}

function selectedMediaGroups(order, keys) {
    const groups = [];
    let group;
    for (const key of order) {
        if (!keys.has(key)) { group = null; continue; }
        if (!group) groups.push(group = []);
        group.push(key);
    }
    return groups;
}

function mediaDragKeys(order, selected, key) {
    return new Set(selectedMediaGroups(order, selected).find(group => group.includes(key)) ?? [key]);
}

// 列表按视觉顺序竖排，按各行真实中点二分。可变高度、组合手柄及滚动位置不依赖估算行高。
function mediaDropTarget(rows, y) {
    let start = 0;
    let end = rows.length;
    while (start < end) {
        const middle = Math.floor((start + end) / 2);
        const rect = rows[middle].getBoundingClientRect();
        if (y < rect.top + rect.height / 2) end = middle;
        else start = middle + 1;
    }
    return rows[start] ?? null;
}

function mediaScrollStep(y, bounds, elapsed) {
    const edge = Math.min(56, bounds.height / 3);
    const distance = y < bounds.top + edge ? y - bounds.top - edge : Math.max(0, y - bounds.bottom + edge);
    // 按实际时间换算速度，避免高刷新率下跳过多行，切回标签页时限制单帧步长。
    const step = Math.min(16, Math.abs(distance) / 4) * Math.min(32, elapsed) / (1000 / 60);
    return Math.sign(distance) * Math.max(1, Math.round(step));
}

// 保留原位的控件和缩略图，避免一次重排中断整列的焦点与可见性观察。
function syncMediaRows(list, rows, observer) {
    const retained = new Set(rows);
    for (const row of [...list.children]) {
        if (retained.has(row)) continue;
        observer.unobserve(row);
        row.remove();
    }
    if (!list.children.length) {
        list.replaceChildren(...rows);
        rows.forEach(row => observer.observe(row));
        return;
    }
    rows.forEach((row, index) => {
        if (list.children[index] === row) return;
        if (row.parentNode !== list) observer.observe(row);
        list.insertBefore(row, list.children[index] || null);
    });
}

function mediaDragIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>';
}

function restoreEditorAction(dialog, selector) {
    // 禁用表单或移除进度条会让焦点退回页面。保留仍在输入框或其他弹窗中的焦点。
    if (!dialog.open) return;
    const action = dialog.querySelector(selector);
    const active = document.activeElement;
    if (!action || action.disabled || (active !== document.body && active !== dialog && active !== action
        && !active?.closest?.('dialog:not([open])'))) return;
    if (active !== action) action.focus({ preventScroll: true });
    // 窄屏状态文字换行后会挤压附件区，只滚动到能看清操作和焦点框的位置。
    if (action.closest('.record-editor-scroll')) {
        action.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
}

function sameEditorTarget(current, requested) {
    if (!current || !requested) return current === requested;
    return current.desc_md === requested.desc_md && (current.record_id || current.id) === (requested.record_id || requested.id);
}

function focusEditorTrigger(trigger, editing) {
    // 保存后纸页已重建。窄屏的“修改记录”可能折叠在管理按钮下。
    const candidates = [trigger, document.querySelector(editing ? '[data-action="edit-record"]' : '[data-action="add-record"]')];
    if (editing) candidates.push(document.querySelector('[data-action="toggle-record-actions"]'));
    const target = candidates.find(node => node?.isConnected && node !== document.body
        && !node.closest('[inert]') && node.getClientRects().length);
    (target || document.getElementById('journalStage'))?.focus();
}

function previewBlob(media) {
    return media.data instanceof ByteSource ? media.data.blob : new Blob([mediaBytes(media.data)], { type: media.mimeType });
}

// 草稿持有原文件。对象地址与解码任务只属于当前编辑窗口。
function createUploadPreviews() {
    const sources = new Map();
    const suspended = new WeakMap();

    function release(source) {
        sources.delete(source.photo.id);
        source.controller?.abort();
        URL.revokeObjectURL(source.url);
        if (source.thumbnail) URL.revokeObjectURL(source.thumbnail);
    }

    function getUploadSource(photo) {
        const existing = sources.get(photo.id);
        if (existing?.photo === photo) return existing;
        if (existing) release(existing);
        const blob = previewBlob(photo);
        const source = { photo, blob, url: URL.createObjectURL(blob), preview: suspended.get(photo) };
        suspended.delete(photo);
        sources.set(photo.id, source);
        return source;
    }

    async function createThumbnail(source) {
        const { blob: file, photo: { kind } } = source;
        const { signal } = source.controller;
        try {
            const preview = await createMediaPreview(file, kind, {
                width: PHOTO_PREVIEW_WIDTH, height: PHOTO_PREVIEW_HEIGHT, fit: 'cover', quality: 0.82, signal
            });
            signal.throwIfAborted();
            source.thumbnail = URL.createObjectURL(preview);
            source.preview = preview;
            return source.thumbnail;
        } catch (error) {
            // 不支持的编码仍可保存原视频，列表保留占位，查看器可下载原文件。
            if (signal.aborted) return '';
            if (kind === 'video') {
                source.thumbnail = '';
                return '';
            }
            throw error;
        } finally {
            source.controller = null;
            source.pending = null;
        }
    }

    function ensurePhotoPreviewUrl(photo) {
        const source = sources.get(photo.id);
        if (source?.photo !== photo) return Promise.resolve('');
        if (source.preview && !source.thumbnail) source.thumbnail = URL.createObjectURL(source.preview);
        if (source.thumbnail !== undefined) return Promise.resolve(source.thumbnail);
        if (!source.pending) {
            source.controller = new AbortController();
            source.pending = createThumbnail(source);
        }
        return source.pending;
    }

    function releasePhotoPreviews(keepIds = new Set()) {
        for (const [id, source] of sources) if (!keepIds.has(id)) release(source);
    }

    function suspendPhotoPreviews() {
        // 仅复用同一份草稿的压缩结果，限制关闭窗口后的占用，不按可能复用的附件编号查找。
        let remaining = SUSPENDED_PREVIEW_BYTES;
        for (const source of sources.values()) {
            if (source.preview && source.preview.size <= remaining) {
                suspended.set(source.photo, source.preview);
                remaining -= source.preview.size;
            }
            release(source);
        }
    }

    return { getUploadSource, ensurePhotoPreviewUrl, releasePhotoPreviews, suspendPhotoPreviews };
}

export function createRecordEditor(onSaved, getRecords = () => []) {
    const editorIndex = ++recordEditorCount;
    const editorId = suffix => `recordEditor${editorIndex}${suffix}`;
    const dialog = document.createElement('dialog');
    dialog.className = 'record-editor entry-sheet';
    dialog.setAttribute('aria-labelledby', editorId('Title'));
    document.body.append(dialog);
    const mediaHandleObserver = new ResizeObserver(updateMediaHandleSizes);
    const mediaRowTemplate = document.createElement('template');
    mediaRowTemplate.innerHTML = `<li>
        <label class="media-file-selection"><input type="checkbox"></label>
        <div class="media-file-actions">
            <button type="button" class="media-file-remove" data-media-action="remove">移除</button>
            <button type="button" data-media-action="previous" title="前移">${mediaOrderIcon(-1)}</button>
            <button type="button" data-media-action="next" title="后移">${mediaOrderIcon(1)}</button>
            <button type="button" class="media-file-drag" data-media-drag>${mediaDragIcon()}</button>
        </div>
    </li>`;
    let countries = [];
    let chinaLocations = {};
    let token = '';
    const canSave = () => Boolean(example || token);
    let requestReauthorization;
    let writerMethods = new Set();
    let requestId = '';
    let busy = false;
    let dirty = false;
    let saved = false;
    let initialized = false;
    let opening;
    let editingRecord = null;
    let originalDerivedLocation = null;
    let derivedPathsActivated = false;
    let bodyView = 'source';
    let firstInvalidField;
    let previewOrigin = null;
    let highlightLines = [];
    let wordCountTimer;
    let bodyFullscreen = false;
    let bodyScrollTop = 0;
    let uploads = [];
    let removedMedia = [];
    let mediaOrder = [];
    let existingMediaEntries = { photo: [], video: [] };
    let mediaKeySequence = 0;
    const selectedMedia = new Set();
    const selectedRemovedMedia = new Set();
    const mediaReferenceEdits = new Map();
    let readingPhotos = false;
    let operationProgress;
    let archivePhase = '正在校验并打包媒体…';
    const { getUploadSource, ensurePhotoPreviewUrl, releasePhotoPreviews, suspendPhotoPreviews } = createUploadPreviews();
    let suspendedMediaScroll;
    let trigger;
    let autocompleteValues = {};
    let autocompletePointer = null;
    let suppressAutocompleteClick = false;
    let mediaDrag = null;
    const userEditedAutofillFields = new Set();
    const autoFilledValues = new Map();
    const userEditedPaths = new Set();

    const field = name => dialog.querySelector(`[name="${name}"]`);
    const status = message => { dialog.querySelector('[data-editor-status]').textContent = message; };
    function startProgress(title, phase) {
        operationProgress?.remove();
        operationProgress = createOperationProgress(title);
        operationProgress.phase(phase);
    }
    // 解除表单屏蔽后再播报结果。常驻页脚保留完整说明，浮层只在处理期间占用按钮上方的空间。
    function finishFormOperation(selector, message) {
        operationProgress.remove();
        busy = false;
        dialog.querySelector('form').inert = false;
        status(message);
        restoreEditorAction(dialog, selector);
    }
    function getDraft() {
        const ordered = orderedMedia();
        const order = { sequence: ordered.map(item => item.type) };
        for (const type of ['photo', 'video']) {
            const indexes = new Map(canonicalMedia(type).map((item, index) => [item.key, index]));
            order[type + 's'] = ordered.filter(item => item.type === type).map(item => indexes.get(item.key));
        }
        return {
            format: DRAFT_FORMAT, requestId, mediaOrder: order,
            uploads: uploads.map(({ id, name, data }) => ({ id, name, data })),
            input: Object.fromEntries(RECORD_FIELDS.map(key => [key, key === 'photos' || key === 'videos'
                ? mediaNames(key.slice(0, -1)) : field(key).value]))
        };
    }

    function getRecordInput(record) {
        const markdown = splitMarkdown(record.descMarkdown || '', record.title || record.descTitle || '');
        return {
            date: record.date || '',
            country_code: record.country_code || record.countryCode || '',
            country: record.country || '',
            admin_area: record.admin_area || record.adminArea || '',
            admin_area_type: record.admin_area_type || record.adminAreaType || '',
            locality: record.locality || '',
            locality_type: record.locality_type || record.localityType || '',
            trip_id: record.trip_id || '',
            title: markdown.title || record.title || '',
            body: markdown.body || '',
            desc_md: record.desc_md || '',
            photo_folder: record.photo_folder || '',
            photos: Array.isArray(record.photos) ? [...record.photos] : [],
            video_folder: record.video_folder || '',
            videos: Array.isArray(record.videos) ? [...record.videos] : []
        };
    }

    async function detectWriter(writerAccess = null) {
        token = '';
        writerMethods = new Set();
        dialog.querySelector('[data-editor-save]').disabled = true;
        const hint = dialog.querySelector('[data-editor-mode]');
        if (example) {
            hint.textContent = '示例手账 · 修改仅本页可见，刷新后还原。';
            dialog.querySelector('[data-editor-save]').disabled = saved;
            return;
        }
        if (writerAccess?.readonly === true) {
            hint.textContent = '服务器未提供写入权限 · 请重新验证访问密码。';
            return;
        }
        hint.textContent = '正在连接服务器写入服务…';
        try {
            const capability = writerAccess || await detectWriterCapability();
            writerMethods = capability.methods;
            if (editingRecord && !writerMethods.has('PUT')) {
                hint.textContent = '服务器写入服务版本过旧 · 请更新或重新启动服务后再修改记录。';
                return;
            }
            token = capability.token;
            hint.textContent = '服务器写入可用 · 保存后写入项目文件。';
            const save = dialog.querySelector('[data-editor-save]');
            save.disabled = saved;
            if (save.hidden) {
                dialog.querySelector('[data-editor-reauthorize]').hidden = true;
                save.hidden = false;
                status('已重新验证。草稿仍在本页，请核对后再次保存。');
                save.focus({ preventScroll: true });
            }
        } catch {
            hint.textContent = '当前站点为只读模式 · 可先导出草稿，再到可写站点导入并保存。';
        }
    }

    function render(record = null) {
        mediaHandleObserver.disconnect();
        releasePhotoPreviews();
        editingRecord = record;
        requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
        const today = new Date();
        const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const editing = Boolean(record);
        dialog.innerHTML = `
            <header class="record-editor-heading">
                <div><p class="journal-label">旅行日记</p><h2 id="${editorId('Title')}">${editing ? '修改旅行记录' : '新增旅行记录'}</h2></div>
                <button class="paper-button" type="button" data-editor-close aria-label="关闭编辑器并保留本页草稿">关闭</button>
            </header>
            <form>
                <div class="record-editor-scroll">
                    <p class="record-editor-mode"><span data-editor-mode role="status"></span><span class="record-editor-draft-hint">${example ? '如需留存，请导出草稿。' : '关闭后草稿留在本页，刷新前请保存或导出。'}</span></p>
                    <div class="record-editor-layout">
                        <section class="record-editor-section" aria-labelledby="${editorId('LocationTitle')}">
                            <h3 id="${editorId('LocationTitle')}"><span>01</span> 行程与地点</h3>
                            <div class="record-editor-fields">
                                <div class="record-editor-grid">
                                    <label>旅行日期 <span>必填</span><input name="date" type="date" value="${date}" required></label>
                                    <label>旅行标识 <span>选填</span><span class="record-editor-autocomplete"><input name="trip_id" maxlength="200" data-editor-autocomplete="trip_id" placeholder="自动生成" aria-describedby="${editorId('TripHelp')}" role="combobox" aria-autocomplete="list" aria-controls="${editorId('TripOptions')}" aria-expanded="false" autocomplete="off"><span class="record-editor-autocomplete-chevron" aria-hidden="true"></span><span class="record-editor-autocomplete-menu" id="${editorId('TripOptions')}" role="listbox" data-editor-autocomplete-menu hidden></span></span></label>
                                </div>
                                <p class="record-editor-note" id="${editorId('TripHelp')}">按日期与地点自动生成，空白时按 Tab 填入灰色建议值。同一次旅行可沿用下拉列表中的已有标识。</p>
                                <div class="record-editor-grid">
                                    <label>国家 / 地区 <span>必填</span><span class="custom-select"><select name="country_code" data-custom-select aria-label="国家 / 地区" required>
                                        ${countries.map(country => `<option value="${escapeHtml(country.code)}" ${country.code === 'CN' ? 'selected' : ''}>${escapeHtml(country.code)} · ${escapeHtml(country.name_zh)}</option>`).join('')}
                                    </select></span></label>
                                    <label>国家显示名称 <span>选填</span><span class="record-editor-autocomplete"><input name="country" maxlength="200" data-editor-autocomplete="country" placeholder="留空使用目录名称" role="combobox" aria-autocomplete="list" aria-controls="${editorId('CountryOptions')}" aria-expanded="false" autocomplete="off"><span class="record-editor-autocomplete-chevron" aria-hidden="true"></span><span class="record-editor-autocomplete-menu" id="${editorId('CountryOptions')}" role="listbox" data-editor-autocomplete-menu hidden></span></span></label>
                                    <label><span class="record-editor-field-name" data-editor-area>一级行政区</span> <span>选填</span><span class="record-editor-autocomplete"><input name="admin_area" maxlength="200" data-editor-autocomplete="admin_area" placeholder="如江苏省" role="combobox" aria-autocomplete="list" aria-controls="${editorId('AdminAreaOptions')}" aria-expanded="false" autocomplete="off"><span class="record-editor-autocomplete-chevron" aria-hidden="true"></span><span class="record-editor-autocomplete-menu" id="${editorId('AdminAreaOptions')}" role="listbox" data-editor-autocomplete-menu hidden></span></span></label>
                                    <label>行政区类型 <span>选填</span><span class="record-editor-autocomplete"><input name="admin_area_type" maxlength="200" data-editor-autocomplete="admin_area_type" placeholder="省、州" role="combobox" aria-autocomplete="list" aria-controls="${editorId('AdminAreaTypeOptions')}" aria-expanded="false" autocomplete="off"><span class="record-editor-autocomplete-chevron" aria-hidden="true"></span><span class="record-editor-autocomplete-menu" id="${editorId('AdminAreaTypeOptions')}" role="listbox" data-editor-autocomplete-menu hidden></span></span></label>
                                    <label>城市 / 目的地 <span>必填</span><span class="record-editor-autocomplete"><input name="locality" maxlength="200" data-editor-autocomplete="locality" required placeholder="如苏州市" role="combobox" aria-autocomplete="list" aria-controls="${editorId('LocalityOptions')}" aria-expanded="false" autocomplete="off"><span class="record-editor-autocomplete-chevron" aria-hidden="true"></span><span class="record-editor-autocomplete-menu" id="${editorId('LocalityOptions')}" role="listbox" data-editor-autocomplete-menu hidden></span></span></label>
                                    <label>目的地类型 <span>选填</span><span class="record-editor-autocomplete"><input name="locality_type" maxlength="200" data-editor-autocomplete="locality_type" placeholder="城市、岛屿" role="combobox" aria-autocomplete="list" aria-controls="${editorId('LocalityTypeOptions')}" aria-expanded="false" autocomplete="off"><span class="record-editor-autocomplete-chevron" aria-hidden="true"></span><span class="record-editor-autocomplete-menu" id="${editorId('LocalityTypeOptions')}" role="listbox" data-editor-autocomplete-menu hidden></span></span></label>
                                </div>
                                <p class="record-editor-note record-editor-autofill" data-editor-autofill>中国填写行政区或目的地后会互相补全，内容仍可修改。</p>
                                <div data-editor-option-lists hidden></div>
                            </div>
                        </section>
                        <section class="record-editor-section record-editor-body-section" aria-labelledby="${editorId('BodyTitle')}">
                            <h3 id="${editorId('BodyTitle')}"><span>02</span> 旅行正文</h3>
                            <label>日记标题 <span>必填</span><input name="title" maxlength="200" required placeholder="写下这篇日记的标题"></label>
                            <div class="record-editor-workbench" id="${editorId('Workbench')}">
                                <div class="record-editor-toolbar">
                                    <div class="record-editor-tabs" role="tablist" aria-label="正文视图">
                                        <button type="button" role="tab" id="${editorId('TabSource')}" aria-controls="${editorId('PanelSource')}" aria-selected="true" data-editor-view="source">源码</button>
                                        <button type="button" role="tab" id="${editorId('TabPreview')}" aria-controls="${editorId('PanelPreview')}" aria-selected="false" tabindex="-1" data-editor-view="preview">预览</button>
                                        <span class="record-editor-format">Markdown</span>
                                    </div>
                                    <button class="paper-button" type="button" data-editor-fullscreen aria-controls="${editorId('Workbench')}" aria-pressed="false" title="全屏编辑，按 Esc 退出">全屏</button>
                                </div>
                                <div id="${editorId('PanelSource')}" role="tabpanel" aria-labelledby="${editorId('TabSource')}" data-editor-panel="source">
                                    <div class="record-editor-source-layer">
                                        <pre data-editor-highlight aria-hidden="true"><code></code></pre>
                                        <textarea data-editor-source maxlength="100210" rows="10" aria-label="Markdown 源码" spellcheck="false"></textarea>
                                    </div>
                                </div>
                                <div id="${editorId('PanelPreview')}" role="tabpanel" aria-labelledby="${editorId('TabPreview')}" data-editor-panel="preview" hidden>
                                    <div class="record-editor-formatting" role="toolbar" aria-label="预览格式">
                                        <button type="button" data-format="bold" aria-label="加粗"><b>粗体</b></button>
                                        <button type="button" data-format="italic" aria-label="斜体"><i>斜体</i></button>
                                        <button type="button" data-format="formatBlock" data-format-value="h2">标题</button>
                                        <button type="button" data-format="formatBlock" data-format-value="p">段落</button>
                                        <button type="button" data-format="insertUnorderedList">列表</button>
                                    </div>
                                    <div class="record-editor-preview markdown-content" data-editor-rich contenteditable="true" role="textbox" aria-label="预览正文，可直接编辑" aria-multiline="true"></div>
                                </div>
                                <textarea name="body" hidden></textarea>
                                <output class="record-editor-word-count" data-editor-word-count aria-live="off" title="统计标题与正文中的非空白字符，不含 Markdown 格式标记和链接地址">0 字</output>
                            </div>
                        </section>
                    </div>
                    <section class="record-editor-photos" aria-labelledby="${editorId('PhotosTitle')}">
                        <div class="record-editor-media-heading">
                            <h3 id="${editorId('PhotosTitle')}"><span>03</span> 图片与视频</h3>
                            <span data-editor-media-count></span>
                        </div>
                        <p class="record-editor-media-intro">点击缩略图或文件名预览，抓住六点手柄上下拖动排序。更改保存后生效。</p>
                        <div class="record-editor-media-tools">
                            <div class="record-editor-upload-zone" data-editor-drop>
                                <button class="paper-button" type="button" data-editor-upload>添加图片或视频</button>
                                <p>或将文件拖到这里</p>
                                <button type="button" class="record-editor-upload-help" data-editor-upload-help aria-expanded="false" aria-controls="${editorId('UploadLimits')}">支持格式与大小</button>
                                <small id="${editorId('UploadLimits')}" class="record-editor-upload-limits" data-editor-upload-limits hidden>图片：JPEG / PNG / GIF / WebP，单张最大 ${MAXIMUM_IMAGE_FILE_BYTES / 1024 / 1024} MiB · 视频：MP4 / M4V / MOV / WebM / Ogg，单个最大 ${MAXIMUM_VIDEO_FILE_BYTES / 1024 / 1024} MiB · 本次新媒体合计最大 ${MAXIMUM_MEDIA_BATCH_BYTES / 1024 / 1024} MiB</small>
                                <input type="file" data-editor-photos accept=".mp4,.m4v,.mov,.webm,.ogv,.ogg,image/jpeg,image/png,image/gif,image/webp,video/mp4,video/x-m4v,video/quicktime,video/webm,video/ogg" multiple hidden aria-label="选择旅行图片或视频">
                            </div>
                            <button class="paper-button" type="button" data-media-sort-time title="图片与视频一起按元数据时间从早到晚排序；没有时间的文件放在最后，按文件名排序">按拍摄时间排序</button>
                        </div>
                        <div data-editor-media-empty class="record-editor-media-empty">暂无图片或视频，可从上方添加。</div>
                        <div class="record-editor-media-batch" data-editor-media-batch role="group" aria-label="批量文件操作" hidden>
                            <div class="record-editor-media-selection">
                                <span data-media-selected-count role="status" hidden>未选择文件</span>
                                <button class="paper-button" type="button" data-media-select-all>全选文件</button>
                                <button class="paper-button" type="button" data-media-select-clear disabled>取消选择</button>
                            </div>
                            <div class="record-editor-media-operations" data-editor-media-operations hidden>
                                <button class="paper-button" type="button" data-media-batch="previous" disabled>前移所选</button>
                                <button class="paper-button" type="button" data-media-batch="next" disabled>后移所选</button>
                                <button class="paper-button media-file-remove" type="button" data-media-batch="remove" disabled>移除所选</button>
                            </div>
                        </div>
                        <div class="record-editor-media-group" data-editor-existing-group hidden>
                            <h4>文件顺序</h4>
                            <div data-media-viewer-group>
                                <ul class="record-editor-existing-media media-file-list" data-editor-existing-media aria-label="图片与视频文件操作"></ul>
                            </div>
                        </div>
                        <div class="record-editor-media-group record-editor-removed-group" data-editor-removed-group hidden>
                            <h4>待移除 <span>保存前可恢复</span></h4>
                            <div class="record-editor-media-batch" data-editor-restore-batch role="group" aria-label="批量恢复操作" hidden>
                                <div class="record-editor-media-selection">
                                    <span data-media-restore-count role="status" hidden></span>
                                    <button class="paper-button" type="button" data-media-restore-all>全选待移除</button>
                                    <button class="paper-button" type="button" data-media-restore-clear hidden>取消选择</button>
                                </div>
                                <div class="record-editor-media-operations" data-editor-restore-operations hidden>
                                    <button class="paper-button" type="button" data-media-restore-selected hidden>恢复所选</button>
                                </div>
                            </div>
                            <ul class="media-file-list" data-editor-removed-list data-media-viewer-group aria-label="待移除文件"></ul>
                        </div>
                        <p class="record-editor-media-announcement" data-editor-media-announcement role="status" aria-live="polite"></p>
                        ${editing && !example ? `<div class="record-editor-sync-setting">
                            <label class="record-editor-media-sync"><input type="checkbox" name="syncMediaFiles" checked aria-describedby="${editorId('MediaSyncHelp')}">保存时同步删除、移动真实文件</label>
                            <p class="record-editor-note" id="${editorId('MediaSyncHelp')}">关闭后仅更新文件引用，原文件不删除或移动；其他日记使用的文件始终保留。</p>
                        </div>` : ''}
                    </section>
                    <details class="record-editor-files">
                        <summary><span>高级文件设置</span><span>路径与文件名</span></summary>
                        <div class="record-editor-fields">
                            <label>正文路径 <span>自动填写 · 可修改</span><input name="desc_md" maxlength="200"></label>
                            <div class="record-editor-grid record-editor-files-grid">
                                <label>照片目录 <span>选填</span><input name="photo_folder" maxlength="200" placeholder="data/photos/suzhou" aria-describedby="${editorId('PhotoHelp')}"></label>
                                <div>
                                    <label>已有照片文件名 <span>选填 · 每行一个</span><textarea name="photos" rows="3" maxlength="201000" placeholder="canal.jpg&#10;garden.jpg" aria-describedby="${editorId('PhotoHelp')}"></textarea></label>
                                </div>
                                <label>视频目录 <span>选填</span><input name="video_folder" maxlength="200" placeholder="data/videos/suzhou" aria-describedby="${editorId('PhotoHelp')}"></label>
                                <div>
                                    <label>已有视频文件名 <span>选填 · 每行一个</span><textarea name="videos" rows="3" maxlength="201000" placeholder="sunset.mp4&#10;street.webm" aria-describedby="${editorId('PhotoHelp')}"></textarea></label>
                                </div>
                            </div>
                            <p class="record-editor-note" id="${editorId('PhotoHelp')}">已有文件名与上方列表同步。新图片保存到 <output data-editor-photo-path-preview></output>；新视频保存到 <output data-editor-video-path-preview></output>。</p>
                        </div>
                    </details>
                </div>
                <footer class="record-editor-footer">
                    <p class="record-editor-status" data-editor-status role="status" aria-live="polite"></p>
                    <div class="record-editor-actions">
                        <div class="record-editor-exports">
                            <button class="paper-button" type="button" data-editor-import aria-label="导入草稿">导入<span>草稿</span></button>
                            <button class="paper-button" type="button" data-editor-download aria-label="导出草稿">导出<span>草稿</span></button>
                            <button class="paper-button" type="button" data-editor-clear>清空编辑器</button>
                        </div>
                        <button class="brass-button" type="button" data-editor-reauthorize hidden>重新验证</button>
                        <button class="brass-button" type="submit" data-editor-save disabled aria-label="${editing ? '保存修改' : '保存旅行记录'}">保存<span>${editing ? '修改' : '旅行记录'}</span></button>
                        <input type="file" accept=".zip,application/zip" data-editor-file hidden aria-label="选择草稿 ZIP 文件">
                    </div>
                    <p class="record-editor-note">${example ? '示例修改仅本页可见，刷新前可导出草稿。' : '草稿仅保留在本页，刷新或离开前请保存或导出。'}</p>
                </footer>
            </form>`;
        saved = false;
        dirty = false;
        uploads = [];
        removedMedia = [];
        mediaOrder = [];
        existingMediaEntries = { photo: [], video: [] };
        selectedMedia.clear();
        selectedRemovedMedia.clear();
        mediaReferenceEdits.clear();
        bodyView = 'source';
        highlightLines = [];
        userEditedAutofillFields.clear();
        autoFilledValues.clear();
        userEditedPaths.clear();
        const initialInput = editing ? getRecordInput(record) : { date, country_code: 'CN' };
        originalDerivedLocation = editing ? { date: initialInput.date, locality: initialInput.locality } : null;
        derivedPathsActivated = !editing;
        for (const key of RECORD_FIELDS) {
            const value = initialInput[key] ?? (['photos', 'videos'].includes(key) ? [] : '');
            field(key).value = ['photos', 'videos'].includes(key) ? value.join('\n') : value;
        }
        if (editing) {
            for (const name of ['country', 'admin_area', 'admin_area_type', 'locality', 'locality_type', 'trip_id']) {
                userEditedAutofillFields.add(name);
            }
            if (initialInput.desc_md === defaultMarkdownPath(initialInput.date, initialInput.locality)) {
                autoFilledValues.set('desc_md', initialInput.desc_md);
            } else {
                userEditedAutofillFields.add('desc_md');
            }
        }
        enhanceCustomSelects(dialog);
        updateCountry(!editing);
        updateAutofill();
        updateBodyView(bodyView);
        const original = record?.sourceRecord || record;
        mediaOrder = orderMedia(['photo', 'video'].flatMap(canonicalMedia), original?.media_order).map(item => item.key);
        renderExistingMedia();
    }

    function mediaPathResolver() {
        const original = !saved && (example || field('syncMediaFiles')?.checked)
            ? editingRecord?.sourceRecord || editingRecord : null;
        const names = {
            photo: new Set(Array.isArray(original?.photos) ? original.photos : []),
            video: new Set(Array.isArray(original?.videos) ? original.videos : [])
        };
        const folders = { photo: field('photo_folder').value.trim(), video: field('video_folder').value.trim() };
        return (type, name) => {
            const folder = names[type].has(name) ? original[`${type}_folder`] : folders[type];
            return `${folder}/${name}`;
        };
    }

    function mediaNames(type) {
        return field(`${type}s`).value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
    }

    function mediaSelection(active = uploads) {
        return { photos: mediaNames('photo').length, videos: mediaNames('video').length, uploads: active };
    }

    function canonicalMedia(type) {
        const byName = new Map();
        for (const item of existingMediaEntries[type]) {
            if (!byName.has(item.name)) byName.set(item.name, []);
            byName.get(item.name).push(item);
        }
        existingMediaEntries[type] = mediaNames(type).map(name => byName.get(name)?.shift()
            || { key: `${type}:${++mediaKeySequence}`, type, name });
        return [
            ...existingMediaEntries[type],
            ...uploads.filter(upload => upload.kind === (type === 'photo' ? 'image' : 'video'))
                .map(upload => ({ key: `upload:${upload.id}`, type, name: upload.name, upload }))
        ];
    }

    function orderedMedia(type) {
        const items = ['photo', 'video'].flatMap(canonicalMedia);
        const byKey = new Map(items.map(item => [item.key, item]));
        const removedKeys = new Set(removedMedia.map(item => item.key));
        mediaOrder = mediaOrder.filter(key => byKey.has(key) || removedKeys.has(key));
        const known = new Set(mediaOrder);
        mediaOrder.push(...items.filter(item => !known.has(item.key)).map(item => item.key));
        return mediaOrder.filter(key => byKey.has(key)).map(key => byKey.get(key))
            .filter(item => !type || item.type === type);
    }

    function syncMediaFields(items) {
        for (const type of ['photo', 'video']) {
            const entries = items.filter(item => item.type === type && !item.upload);
            existingMediaEntries[type] = entries;
            field(type + 's').value = entries.map(item => item.name).join('\n');
        }
    }

    // 拖动、拍摄时间和方向键只重排可见文件，待恢复的附件保留各自的槽位。
    function reorderMedia(items) {
        const active = new Set(items.map(item => item.key));
        let index = 0;
        mediaOrder = mediaOrder.map(key => active.has(key) ? items[index++].key : key);
        syncMediaFields(items);
    }

    function syncAdvancedMediaOrder(type) {
        const previousKeys = new Set(existingMediaEntries[type].map(item => item.key));
        if (!mediaReferenceEdits.has(type)) {
            const existingMediaPath = mediaPathResolver();
            mediaReferenceEdits.set(type, existingMediaEntries[type].map(item => ({ ...item,
                path: existingMediaPath(type, item.name) })));
        }
        const baseline = mediaReferenceEdits.get(type);
        // 一次文本编辑只追踪原有引用，避免逐字输入产生大量待恢复的临时文件名。
        existingMediaEntries[type].push(...baseline.filter(item => !previousKeys.has(item.key)));
        const keys = canonicalMedia(type).filter(item => !item.upload).map(item => item.key);
        const active = new Set(keys);
        removedMedia = removedMedia.filter(item => !active.has(item.key));
        const removedKeys = new Set(removedMedia.map(item => item.key));
        baseline.forEach(item => {
            if (active.has(item.key) || removedKeys.has(item.key)) return;
            removedMedia.push(item);
            removedKeys.add(item.key);
        });
        const order = mediaOrder;
        const slots = new Set([...previousKeys, ...keys]);
        let lastSlot = -1;
        order.forEach((key, index) => { if (slots.has(key) && !removedKeys.has(key)) lastSlot = index; });
        let index = 0;
        // 已有引用按文本框排列，新增文件与待恢复文件继续保留各自的槽位。
        mediaOrder = order.flatMap((key, position) => {
            if (!slots.has(key) || removedKeys.has(key)) return [key];
            const replacement = index < keys.length ? [keys[index++]] : [];
            if (position === lastSlot) replacement.push(...keys.slice(index));
            return replacement;
        });
        if (lastSlot === -1) mediaOrder.unshift(...keys);
    }

    function createMediaRow(item) {
        const row = mediaRowTemplate.content.firstElementChild.cloneNode(true);
        row.dataset.mediaKey = item.key;
        const checkbox = row.querySelector('input');
        checkbox.dataset.mediaSelect = item.key;
        checkbox.setAttribute('aria-label', `选择 ${item.name}`);
        row.querySelector('[data-media-action="remove"]').setAttribute('aria-label', `移除 ${item.name}`);
        row.querySelector('[data-media-action="previous"]').setAttribute('aria-label', `前移 ${item.name}`);
        row.querySelector('[data-media-action="next"]').setAttribute('aria-label', `后移 ${item.name}`);
        return row;
    }

    function renderExistingMedia() {
        if (mediaDrag) finishMediaDrag();
        const list = dialog.querySelector('[data-editor-existing-media]');
        const items = orderedMedia();
        const existing = new Map([...list.children].map(row => [row.dataset.mediaKey, row]));
        const rows = items.map((item, index) => {
            const row = existing.get(item.key) || createMediaRow(item);
            row.querySelector('[data-media-action="remove"]').disabled = saved;
            row.querySelector('[data-media-action="previous"]').disabled = saved || index === 0;
            row.querySelector('[data-media-action="next"]').disabled = saved || index === items.length - 1;
            return row;
        });
        updateMediaLinks(items, rows);
        syncMediaRows(list, rows, mediaHandleObserver);
        updateMediaSelection(items);
        renderRemovedMedia();
    }

    function updateMediaLinks(items = orderedMedia(), rows = [...dialog.querySelector('[data-editor-existing-media]').children]) {
        if (!items.length) return;
        const existingMediaPath = mediaPathResolver();
        const folders = {};
        for (const type of ['photo', 'video']) {
            folders[type] = uploads.some(upload => upload.kind === (type === 'photo' ? 'image' : 'video'))
                ? 'data/' + type + 's/' + recordSlug(field('locality').value || '目的地') : field(type + '_folder').value.trim();
        }
        let mediaIndex = 0;
        items.forEach((item, index) => {
            const row = rows[index];
            const type = item.type;
            const targetFolder = folders[type];
            const path = item.upload ? '' : existingMediaPath(type, item.name);
            let link = row.querySelector('.media-file-link');
            if (row.dataset.mediaPath !== path) {
                row.dataset.mediaPath = path;
                link?.remove();
                link = item.upload ? uploadMediaLink(item.upload, mediaIndex)
                    : createMediaFileLink({ path, name: item.name, kind: type === 'video' ? 'video' : 'image' });
                row.lastElementChild.before(link);
            }
            if (!link.matches('a')) return;
            const position = String(mediaIndex++);
            if (link.dataset.mediaIndex !== position) link.dataset.mediaIndex = position;
            const destination = `${targetFolder}/${item.name}`;
            const note = item.upload ? saved ? '已保存' : `保存到 ${targetFolder}/`
                : !example && destination !== path && !getMediaFileUrl(destination) ? '路径无效，请检查高级设置'
                : destination !== path ? `保存到 ${destination} · 预览原文件` : `引用 ${destination}`;
            const detail = link.querySelector('.media-file-detail');
            const description = `${type === 'photo' ? '图片' : '视频'} · ${index + 1} / ${items.length} · ${note}`;
            const pending = item.upload && !saved;
            if (detail.textContent === (pending ? '待上传 · ' : '') + description) return;
            detail.textContent = description;
            if (pending) {
                const badge = document.createElement('span');
                badge.className = 'record-editor-upload-pending';
                badge.textContent = '待上传';
                detail.prepend(badge, ' · ');
            }
        });
    }

    function updateMediaSelection(items = orderedMedia()) {
        const itemsByKey = new Map(items.map(item => [item.key, item]));
        for (const key of selectedMedia) if (!itemsByKey.has(key)) selectedMedia.delete(key);
        const groups = selectedMediaGroups(items.map(item => item.key), selectedMedia);
        const groupsByKey = new Map(groups.flatMap(group => group.map(key => [key, group])));
        dialog.querySelectorAll('[data-media-select]').forEach(checkbox => {
            const key = checkbox.dataset.mediaSelect;
            const row = checkbox.closest('li');
            const handle = row.querySelector('[data-media-drag]');
            checkbox.checked = selectedMedia.has(key);
            checkbox.disabled = saved;
            row.classList.toggle('is-selected', checkbox.checked);
            const group = groupsByKey.get(key);
            const joined = group?.length > 1;
            row.dataset.mediaDragStart = group?.[0] ?? key;
            handle.hidden = joined && group[0] !== key;
            handle.disabled = saved || items.length < 2 || (checkbox.checked && selectedMedia.size === items.length);
            if (joined && !handle.hidden) handle.dataset.mediaDragEnd = group.at(-1);
            else delete handle.dataset.mediaDragEnd;
            if (!joined || handle.hidden) handle.style.removeProperty('height');
            handle.toggleAttribute('data-media-drag-group', joined);
            const name = itemsByKey.get(key).name;
            handle.setAttribute('aria-label', joined ? `从 ${name} 拖动连续选中的 ${group.length} 项排序` : `拖动 ${name} 排序`);
            handle.title = joined ? '上下拖动此组文件；也可用方向键调整' : '上下拖动排序；也可用方向键调整';
        });
        updateMediaHandleSizes();
        dialog.querySelector('[data-editor-media-batch]').hidden = saved || !items.length;
        dialog.querySelector('[data-media-sort-time]').disabled = saved || items.length < 2;
        const allSelected = items.length > 0 && selectedMedia.size === items.length;
        const selectAll = dialog.querySelector('[data-media-select-all]');
        selectAll.textContent = items.every(item => item.type === 'photo') ? '全选图片'
            : items.every(item => item.type === 'video') ? '全选视频' : '全选文件';
        selectAll.hidden = allSelected;
        selectAll.disabled = saved || !items.length;
        const count = dialog.querySelector('[data-media-selected-count]');
        count.textContent = `已选 ${selectedMedia.size} 项`;
        count.hidden = !selectedMedia.size;
        dialog.querySelector('[data-editor-media-operations]').hidden = !selectedMedia.size;
        const clear = dialog.querySelector('[data-media-select-clear]');
        clear.hidden = !selectedMedia.size;
        clear.disabled = saved || !selectedMedia.size;
        dialog.querySelectorAll('[data-media-batch]').forEach(button => {
            const action = button.dataset.mediaBatch;
            button.hidden = !selectedMedia.size;
            button.disabled = saved || (action === 'remove' ? !selectedMedia.size : !items.some((item, index) => selectedMedia.has(item.key)
                && items[index + (action === 'previous' ? -1 : 1)]
                && !selectedMedia.has(items[index + (action === 'previous' ? -1 : 1)].key)));
        });
    }

    function updateMediaHandleSizes() {
        const handles = [...dialog.querySelectorAll('[data-media-drag-end]')];
        if (handles.length) {
            const rows = new Map([...dialog.querySelectorAll('[data-media-key]')].map(row => [row.dataset.mediaKey, row]));
            const sizes = handles.map(handle => {
                const first = handle.closest('li').getBoundingClientRect();
                const last = rows.get(handle.dataset.mediaDragEnd)?.getBoundingClientRect();
                return last ? `${last.bottom - first.top}px` : '';
            });
            handles.forEach((handle, index) => {
                if (handle.style.height !== sizes[index]) handle.style.height = sizes[index];
            });
        }
        scheduleMediaDrag();
    }

    function mediaHandleFor(key) {
        const row = dialog.querySelector(`[data-media-key="${CSS.escape(key)}"]`);
        return row && dialog.querySelector(`[data-media-key="${CSS.escape(row.dataset.mediaDragStart)}"] [data-media-drag]`);
    }

    function startMediaDrag(drag) {
        drag.active = true;
        drag.scroll = dialog.querySelector('.record-editor-scroll');
        drag.sources = [];
        drag.rows = [];
        for (const row of dialog.querySelector('[data-editor-existing-media]').children) {
            if (drag.keys.has(row.dataset.mediaKey)) {
                drag.sources.push(row);
                row.classList.add('is-media-drag-source');
            } else drag.rows.push(row);
        }
        const badge = document.createElement('div');
        badge.className = 'media-drag-badge';
        badge.setAttribute('aria-hidden', 'true');
        badge.hidden = true;
        const name = drag.sources[0]?.querySelector('.media-file-name')?.textContent || '';
        badge.textContent = `移动 ${drag.keys.size} 项 · ${name}`;
        dialog.append(badge);
        drag.badge = badge;
    }

    function scheduleMediaDrag() {
        if (!mediaDrag?.active || mediaDrag.frame !== undefined) return;
        mediaDrag.frame = requestAnimationFrame(scrollMediaDrag);
    }

    function updateMediaDragTarget(drag, bounds, delta) {
        drag.valid = drag.x >= bounds.left && drag.x <= bounds.right
            && drag.y >= bounds.top - 44 && drag.y <= bounds.bottom + 44
            && drag.sources.length === drag.keys.size && drag.rows.length > 0;
        // 根据即将发生的滚动求落点，避免滚动写入后同步回读布局。
        const before = drag.valid ? mediaDropTarget(drag.rows, drag.y + delta) : null;
        drag.beforeKey = before?.dataset.mediaKey ?? null;
        return before || (drag.valid ? drag.rows.at(-1) : null);
    }

    function scrollMediaDrag(time) {
        const drag = mediaDrag;
        if (!drag?.active) return;
        drag.frame = undefined;
        const { scroll, badge } = drag;
        const bounds = scroll.getBoundingClientRect();
        const top = scroll.scrollTop;
        // 缩放后的 scrollTop 可以是小数，碰到实际边界时停止排帧。
        const step = top === drag.lastTop ? 0 : mediaScrollStep(drag.y, bounds, time - (drag.lastTime ?? time - 1000 / 60));
        const delta = step ? Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight, top + step)) - top : 0;
        const target = updateMediaDragTarget(drag, bounds, delta);
        const marker = drag.beforeKey === null ? 'is-drop-after' : 'is-drop-before';

        if (target !== drag.target || marker !== drag.marker) {
            drag.target?.classList.remove(drag.marker);
            target?.classList.add(marker);
            drag.target = target;
            drag.marker = marker;
        }
        badge.hidden = !drag.valid;
        if (drag.valid) {
            const width = Math.min(212, bounds.width - 24);
            const x = Math.max(bounds.left + 12, drag.x - width - 18);
            const y = Math.max(bounds.top + 6, Math.min(drag.y + 16, bounds.bottom - 48));
            badge.style.width = `${width}px`;
            badge.style.transform = `translate(${x}px, ${y}px)`;
        }
        if (drag.valid && delta) {
            drag.lastTop = top;
            drag.lastTime = time;
            scroll.scrollTop = top + delta;
            scheduleMediaDrag();
        } else {
            drag.lastTop = undefined;
            drag.lastTime = undefined;
        }
    }

    function finishMediaDrag(commit = false) {
        const drag = mediaDrag;
        if (!drag) return;
        mediaDrag = null;
        if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
        // 松手可能早于排队的帧。以 pointerup 的坐标重新命中，不补绘已经结束的拖动。
        if (commit && drag.active) updateMediaDragTarget(drag, drag.scroll.getBoundingClientRect(), 0);
        drag.badge?.remove();
        dialog.classList.remove('is-media-dragging');
        drag.sources?.forEach(row => row.classList.remove('is-media-drag-source'));
        drag.target?.classList.remove(drag.marker);
        if (dialog.hasPointerCapture(drag.id)) dialog.releasePointerCapture(drag.id);
        let changed = false;
        if (commit && drag.valid && !saved && !busy && !readingPhotos) {
            const items = orderedMedia();
            const byKey = new Map(items.map(item => [item.key, item]));
            const next = moveMediaGroup([...byKey.keys()], drag.keys, drag.beforeKey);
            if (next.some((key, index) => key !== items[index].key)) {
                reorderMedia(next.map(key => byKey.get(key)));
                changed = true;
            }
        }
        if (changed) {
            dirty = true;
            renderPhotos(`已调整 ${drag.keys.size} 项的顺序，保存后生效。`);
            updatePhotoStatus();
        } else if (drag.active) {
            dialog.querySelector('[data-editor-media-announcement]').textContent = '顺序未更改。';
        }
        const focus = mediaHandleFor(drag.key);
        focus?.focus({ preventScroll: true });
    }

    async function sortMediaTime() {
        finishMediaDrag();
        const items = orderedMedia();
        const existingMediaPath = mediaPathResolver();
        const times = new Map();
        let unreadable = 0;
        busy = true;
        dialog.querySelector('form').inert = true;
        startProgress('按拍摄时间排序', '正在读取媒体元数据…');
        let message;
        try {
            for (const [index, item] of items.entries()) {
                operationProgress.throwIfCancelled();
                operationProgress.update(index, items.length, `正在读取：${item.name}`, 'files');
                let time = null;
                try {
                    const url = item.upload ? '' : getMediaFileUrl(existingMediaPath(item.type, item.name));
                    const blob = item.upload ? previewBlob(item.upload) : example?.blob(url);
                    time = blob ? await readMediaTime(blob)
                        : await fetchMediaTime(url, AbortSignal.any([operationProgress.signal, AbortSignal.timeout(20000)]));
                } catch {
                    operationProgress.throwIfCancelled();
                    unreadable++;
                }
                times.set(item.key, time);
            }
            operationProgress.throwIfCancelled();
            reorderMedia(sortMediaByTime(items, times));
            dirty = true;
            renderPhotos();
            const timed = [...times.values()].filter(Number.isFinite).length;
            message = `已按拍摄时间从早到晚排序：${timed} 项有时间，${items.length - timed} 项无可用时间，放在最后按文件名排序。${unreadable ? `其中 ${unreadable} 项元数据无法读取。` : ''}保存后生效。`;
        } catch (error) {
            message = operationProgress.signal.aborted ? '排序已取消，文件顺序未更改。' : `排序失败，文件顺序未更改：${error.message}`;
        } finally {
            finishFormOperation('[data-media-sort-time]', message);
        }
    }

    function operateMedia(keys, action) {
        const items = orderedMedia();
        if (action === 'remove') {
            const existingMediaPath = mediaPathResolver();
            for (const item of items) {
                if (!keys.has(item.key)) continue;
                removedMedia.push({ ...item, path: item.upload ? '' : existingMediaPath(item.type, item.name) });
                selectedMedia.delete(item.key);
            }
            uploads = uploads.filter(upload => !keys.has('upload:' + upload.id));
            syncMediaFields(items.filter(item => !keys.has(item.key)));
        } else {
            const direction = action === 'previous' ? -1 : 1;
            const indexes = items.map((_, index) => index);
            if (direction === 1) indexes.reverse();
            for (const index of indexes) {
                const next = index + direction;
                if (keys.has(items[index].key) && items[next] && !keys.has(items[next].key)) {
                    [items[index], items[next]] = [items[next], items[index]];
                }
            }
            reorderMedia(items);
        }
        dirty = true;
        renderPhotos(action === 'remove'
            ? `已将 ${keys.size} 项列入「待移除」，保存前可恢复。` : '所选文件已调整顺序，保存后生效。');
        updatePhotoStatus();
    }

    function renderRemovedMedia() {
        const list = dialog.querySelector('[data-editor-removed-list]');
        const sync = field('syncMediaFiles')?.checked;
        let mediaIndex = 0;
        list.replaceChildren(...removedMedia.map(item => {
            const row = document.createElement('li');
            const selection = document.createElement('label');
            selection.className = 'media-file-selection';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.dataset.mediaRemovedSelect = item.key;
            checkbox.setAttribute('aria-label', `选择待恢复 ${item.name}`);
            selection.append(checkbox);
            const link = item.upload ? uploadMediaLink(item.upload, mediaIndex) : createMediaFileLink({
                path: item.path, name: item.name, kind: item.type === 'video' ? 'video' : 'image', index: mediaIndex,
                detail: sync ? '保存时删除原文件（其他日记仍引用时保留）' : '仅移除引用，原文件保留'
            });
            if (link.matches('a')) mediaIndex++;
            if (item.upload) link.querySelector('.media-file-detail').textContent = '已取消上传';
            const restore = document.createElement('button');
            restore.type = 'button';
            restore.className = 'media-file-restore';
            restore.dataset.mediaRestore = item.key;
            restore.textContent = '恢复';
            restore.setAttribute('aria-label', `恢复 ${item.name}`);
            restore.disabled = saved;
            row.append(selection, link, restore);
            return row;
        }));
        updateRemovedSelection();
        updateMediaSummary();
    }

    function updateRemovedSelection() {
        const keys = new Set(removedMedia.map(item => item.key));
        for (const key of selectedRemovedMedia) if (!keys.has(key)) selectedRemovedMedia.delete(key);
        dialog.querySelectorAll('[data-media-removed-select]').forEach(checkbox => {
            checkbox.checked = selectedRemovedMedia.has(checkbox.dataset.mediaRemovedSelect);
            checkbox.disabled = saved;
            checkbox.closest('li').classList.toggle('is-selected', checkbox.checked);
        });
        dialog.querySelector('[data-editor-restore-batch]').hidden = saved || !keys.size;
        dialog.querySelector('[data-media-restore-all]').hidden = selectedRemovedMedia.size === keys.size;
        dialog.querySelector('[data-media-restore-clear]').hidden = !selectedRemovedMedia.size;
        dialog.querySelector('[data-media-restore-selected]').hidden = !selectedRemovedMedia.size;
        dialog.querySelector('[data-editor-restore-operations]').hidden = !selectedRemovedMedia.size;
        const count = dialog.querySelector('[data-media-restore-count]');
        count.hidden = !selectedRemovedMedia.size;
        count.textContent = `已选 ${selectedRemovedMedia.size} 项`;
    }

    function restoreMedia(keys) {
        const items = removedMedia.filter(item => keys.has(item.key));
        // 恢复前整批校验，失败时保留原来的选择和排序槽位。
        try { checkMediaSelection(mediaSelection(), items); }
        catch (error) { status(error.message); return; }
        const active = orderedMedia();
        const restored = restoreMediaItems(mediaOrder, active, items);
        removedMedia = removedMedia.filter(item => !keys.has(item.key));
        for (const item of items) selectedRemovedMedia.delete(item.key);
        uploads = restored.uploads;
        syncMediaFields(restored.items);
        renderPhotos(`已将 ${items.length} 项恢复到附件列表。`);
        updatePhotoStatus();
        dirty = true;
        const row = [...dialog.querySelectorAll('[data-media-key]')].find(row => row.dataset.mediaKey === items[0]?.key);
        (row?.querySelector('a, [data-media-select]') || dialog.querySelector('[data-editor-upload]')).focus();
    }

    function updateMediaSummary() {
        const existingCount = mediaNames('photo').length + mediaNames('video').length;
        dialog.querySelector('[data-editor-media-count]').textContent = `${existingCount + uploads.length} 项${uploads.length && !saved ? ` · ${uploads.length} 项待上传` : ''}`;
        dialog.querySelector('[data-editor-existing-group]').hidden = !(existingCount || uploads.length);
        dialog.querySelector('[data-editor-removed-group]').hidden = !removedMedia.length;
        dialog.querySelector('[data-editor-media-empty]').hidden = Boolean(existingCount || uploads.length || removedMedia.length);
    }

    function uploadMediaLink(photo, index) {
        const source = getUploadSource(photo);
        return createMediaFileLink({ src: source.url, blob: source.blob, name: photo.name, kind: photo.kind, index,
            loadThumbnail: () => ensurePhotoPreviewUrl(photo), detail: `${photo.kind === 'video' ? '视频' : '图片'} · 待上传` });
    }

    function updateCountry(fillName = false) {
        const country = countries.find(item => item.code === field('country_code').value);
        dialog.querySelector('[data-editor-area]').textContent = country?.admin_area_label || '一级行政区';
        field('country').placeholder = country?.name_zh ? `留空使用${country.name_zh}` : '留空使用目录名称';
        field('country').dataset.editorSuggestion = country?.name_zh || '';
        if (fillName) field('country').value = country?.name_zh || '';
    }

    function locationInput() {
        return {
            date: field('date').value, country_code: field('country_code').value,
            admin_area: field('admin_area').value, locality: field('locality').value
        };
    }

    function updatePathHint(input) {
        const locality = input.locality || '目的地';
        const markdownPath = defaultMarkdownPath(input.date || 'YYYY-MM-DD', locality);
        const photoPath = `data/photos/${recordSlug(locality)}`;
        const videoPath = `data/videos/${recordSlug(locality)}`;
        field('desc_md').placeholder = markdownPath;
        field('photo_folder').placeholder = photoPath;
        field('video_folder').placeholder = videoPath;
        const hasLocality = Boolean(input.locality.trim());
        field('desc_md').dataset.editorSuggestion = hasLocality ? suggestedMarkdownPath(input) : '';
        field('photo_folder').dataset.editorSuggestion = hasLocality ? photoPath : '';
        field('video_folder').dataset.editorSuggestion = hasLocality ? videoPath : '';
        dialog.querySelector('[data-editor-photo-path-preview]').textContent = photoPath;
        dialog.querySelector('[data-editor-video-path-preview]').textContent = videoPath;
        const tripId = suggestedTripId(input);
        field('trip_id').placeholder = tripId || '自动生成';
        field('trip_id').dataset.editorSuggestion = tripId;
    }

    function derivedLocationChanged() {
        if (!editingRecord || !originalDerivedLocation) return true;
        return field('date').value !== originalDerivedLocation.date
            || field('locality').value !== originalDerivedLocation.locality;
    }

    function regenerateDerivedPaths() {
        if (!derivedPathsActivated) return;
        const input = locationInput();
        const slug = recordSlug(input.locality);
        const markdownPath = suggestedMarkdownPath(input);
        if (markdownPath && !userEditedPaths.has('desc_md')) {
            field('desc_md').value = markdownPath;
            autoFilledValues.set('desc_md', markdownPath);
            userEditedAutofillFields.delete('desc_md');
        }
        if (slug && !userEditedPaths.has('photo_folder')) {
            field('photo_folder').value = `data/photos/${slug}`;
        }
        if (slug && field('videos').value.trim() && !userEditedPaths.has('video_folder')) {
            field('video_folder').value = `data/videos/${slug}`;
        }
    }

    function updateAutofill() {
        const input = locationInput();
        const records = getRecords() || [];
        let values = getRecordAutofill(input, countries, records, chinaLocations);
        const filled = [];
        let clearedStaleAutofill;
        do {
            clearedStaleAutofill = false;
            ['country', 'admin_area', 'admin_area_type', 'locality_type', 'trip_id', 'desc_md'].forEach(name => {
                const previousAutoValue = autoFilledValues.get(name);
                if (previousAutoValue && !values[name] && field(name).value === previousAutoValue && !userEditedAutofillFields.has(name)) {
                    field(name).value = '';
                    autoFilledValues.delete(name);
                    clearedStaleAutofill = true;
                }
            });
            if (clearedStaleAutofill) values = getRecordAutofill(getDraft().input, countries, records, chinaLocations);
        } while (clearedStaleAutofill);
        Object.entries(values).forEach(([name, value]) => {
            const control = field(name);
            const previousAutoValue = autoFilledValues.get(name);
            const mayReplace = !control.value.trim() || control.value === previousAutoValue || control.value === value;
            if (!value || userEditedAutofillFields.has(name) || !mayReplace) return;
            if (control.value !== value) {
                control.value = value;
                filled.push(fieldLabel(name));
            }
            autoFilledValues.set(name, value);
        });
        if (derivedLocationChanged()) derivedPathsActivated = true;
        regenerateDerivedPaths();
        const updated = locationInput();
        updatePathHint(updated);
        autocompleteValues = getRecordOptions(updated, countries, records, chinaLocations);
        const hint = dialog.querySelector('[data-editor-autofill]');
        hint.textContent = filled.length
            ? `已补全：${filled.join('、')}。如有需要可直接修改。`
            : '会结合地点和历史记录补全空白项，内容仍可修改。';
    }

    function autocompleteOptions(input) {
        const menu = input.closest('.record-editor-autocomplete')?.querySelector('[data-editor-autocomplete-menu]');
        return menu ? [...menu.querySelectorAll('[role="option"]')].filter(option => !option.hidden) : [];
    }

    function closeAutocomplete(input) {
        const wrapper = input?.closest('.record-editor-autocomplete');
        const menu = wrapper?.querySelector('[data-editor-autocomplete-menu]');
        if (!wrapper || !menu) return;
        wrapper.classList.remove('is-open');
        menu.hidden = true;
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
        menu.querySelectorAll('.is-active').forEach(option => option.classList.remove('is-active'));
    }

    function closeOtherAutocompletes(current) {
        dialog.querySelectorAll('[data-editor-autocomplete]').forEach(input => {
            if (input !== current) closeAutocomplete(input);
        });
    }

    function showAutocomplete(input) {
        const wrapper = input.closest('.record-editor-autocomplete');
        const menu = wrapper?.querySelector('[data-editor-autocomplete-menu]');
        if (!menu) return;
        const query = input.name === 'trip_id' ? '' : input.value.trim().toLocaleLowerCase();
        // 只为当前打开的字段构建匹配项，避免每次输入都重建六个下拉列表。
        const values = autocompleteValues[input.name] || [];
        const visible = query ? values.filter(value => value.toLocaleLowerCase().includes(query)) : values;
        if (!visible.length) {
            menu.replaceChildren();
            closeAutocomplete(input);
            return;
        }
        menu.innerHTML = visible.map((value, index) => `
            <span id="${menu.id}-option-${index}" role="option" aria-selected="${value === input.value}" data-autocomplete-value="${escapeHtml(value)}">${escapeHtml(value)}</span>`).join('');
        closeOtherAutocompletes(input);
        menu.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        input.removeAttribute('aria-activedescendant');
        wrapper.classList.add('is-open');
        updateCustomSelectPlacement(wrapper);
    }

    function selectAutocompleteOption(input, option) {
        if (!option) return;
        input.value = option.dataset.autocompleteValue || option.textContent;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus({ preventScroll: true });
        closeAutocomplete(input);
    }

    function moveAutocompleteSelection(input, direction) {
        if (input.getAttribute('aria-expanded') !== 'true') showAutocomplete(input);
        const options = autocompleteOptions(input);
        if (!options.length) return;
        const current = options.findIndex(option => option.classList.contains('is-active'));
        const next = current < 0 ? (direction > 0 ? 0 : options.length - 1)
            : (current + direction + options.length) % options.length;
        options.forEach(option => option.classList.remove('is-active'));
        const option = options[next];
        option.classList.add('is-active');
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
    }

    function fieldLabel(name) {
        return ({ country: '国家显示名称', admin_area: '一级行政区', admin_area_type: '行政区类型', locality: '城市 / 目的地', locality_type: '目的地类型', trip_id: '旅行标识', desc_md: '正文路径' })[name] || name;
    }

    function setBodyFullscreen(fullscreen, restoreFocus = true) {
        if (bodyFullscreen === fullscreen) return;
        const scroll = dialog.querySelector('.record-editor-scroll');
        if (fullscreen) {
            bodyScrollTop = scroll.scrollTop;
            closeOtherAutocompletes();
        }
        bodyFullscreen = fullscreen;
        dialog.classList.toggle('is-body-fullscreen', fullscreen);
        const button = dialog.querySelector('[data-editor-fullscreen]');
        button.textContent = fullscreen ? '退出全屏' : '全屏';
        button.setAttribute('aria-pressed', String(fullscreen));
        if (!fullscreen) scroll.scrollTop = bodyScrollTop;
        if (restoreFocus) {
            const target = fullscreen ? dialog.querySelector(bodyView === 'source' ? '[data-editor-source]' : '[data-editor-rich]') : button;
            target.focus({ preventScroll: true });
        }
    }

    function updateBodyView(view) {
        const source = dialog.querySelector('[data-editor-source]');
        const rich = dialog.querySelector('[data-editor-rich]');
        const previous = bodyView === 'source' ? source : rich;
        const switching = bodyView !== view;
        const range = switching ? previous.scrollHeight - previous.clientHeight : 0;
        let ratio = range > 0 ? previous.scrollTop / range : null;
        // 预览字形替换时浏览器会修正滚动锚点。一个字以内的偏差仍回到原处，不累积漂移。
        if (switching && view === 'source' && previewOrigin !== null
            && (ratio === null || Math.abs(ratio - previewOrigin) * range < 16)) ratio = previewOrigin;
        if (switching && view === 'preview') previewOrigin = ratio;
        bodyView = view;
        const input = { title: field('title').value, body: field('body').value };
        const markdown = buildMarkdown(input);
        const preview = view === 'preview' ? rich : null;
        if (preview) preview.innerHTML = previewHtml(markdown, input.title);
        else {
            // 只查看预览时不重写源码。保留段首空格、未完成的换行、反向选区和原生撤销栈。
            const current = switching && splitMarkdown(source.value, input.title);
            if (!current || current.title !== input.title || current.body !== input.body) {
                const { selectionStart, selectionEnd, selectionDirection } = source;
                if (source.value !== markdown) source.value = markdown;
                if (switching) source.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
                updateMarkdownHighlight(markdown);
            }
        }
        dialog.querySelectorAll('[data-editor-view]').forEach(button => {
            const active = button.dataset.editorView === view;
            button.setAttribute('aria-selected', String(active));
            button.tabIndex = active ? 0 : -1;
        });
        dialog.querySelectorAll('[data-editor-panel]').forEach(panel => { panel.hidden = panel.dataset.editorPanel !== view; });
        if (ratio !== null) {
            const next = preview || source;
            next.scrollTop = ratio * (next.scrollHeight - next.clientHeight);
        }
        updateWordCount(preview);
    }

    function updateWordCount(preview) {
        clearTimeout(wordCountTimer);
        if (!preview) {
            preview = document.createElement('div');
            // 只剥离这一行标题标记，正文首行也可以以 # 开头。
            preview.innerHTML = previewHtml(`# \n\n${field('body').value}`, field('title').value);
        }
        const count = Array.from(preview.textContent.replace(/\s/g, '')).length;
        dialog.querySelector('[data-editor-word-count]').textContent = `${count} 字`;
    }

    function syncMarkdown(source) {
        const input = splitMarkdown(source, field('title').value);
        field('title').value = input.title;
        if (input.title.trim()) clearFieldError(field('title'));
        field('body').value = input.body;
        if (bodyView === 'source') updateMarkdownHighlight(source);
        // 表单值每次同步。长文连续输入时合并仅用于显示的字数统计，避免反复构建预览。
        if (source.length > 8000) {
            clearTimeout(wordCountTimer);
            wordCountTimer = setTimeout(updateWordCount, 160);
        } else updateWordCount();
        dirty = true;
    }

    function updateMarkdownHighlight(source) {
        const change = markdownHighlightChange(source, highlightLines);
        if (change.start === change.end && !change.html) return;
        const code = dialog.querySelector('[data-editor-highlight] code');
        const range = document.createRange();
        range.setStart(code, change.start);
        range.setEnd(code, change.end);
        range.deleteContents();
        if (change.html) range.insertNode(range.createContextualFragment(change.html));
        highlightLines = change.lines;
    }

    function syncPreview() {
        syncMarkdown(previewToMarkdown(dialog.querySelector('[data-editor-rich]')));
    }

    function renderPhotos(announcement = '') {
        releasePhotoPreviews(new Set([...uploads.map(photo => photo.id), ...removedMedia.filter(item => item.upload).map(item => item.upload.id)]));
        renderExistingMedia();
        dialog.querySelector('[data-editor-media-announcement]').textContent = announcement;
    }

    function updatePhotoStatus() {
        const photoCount = uploads.filter(upload => upload.kind === 'image').length;
        const videoCount = uploads.filter(upload => upload.kind === 'video').length;
        status(uploads.length ? `已选择 ${photoCount} 张图片、${videoCount} 个视频，保存记录或导出草稿时会一并处理。` : '');
    }

    async function clearEditor() {
        if (busy || saved || readingPhotos) return;
        const confirmed = await confirmFeedback('当前编辑器中的表单、正文和待保存图片、视频都会被清除，操作无法撤销。', {
            label: '编辑器',
            title: '清空编辑器？',
            cancelLabel: '保留内容',
            confirmLabel: '清空内容'
        });
        if (!confirmed || busy || saved || readingPhotos) return;

        releasePhotoPreviews();
        uploads = [];
        removedMedia = [];
        mediaOrder = [];
        existingMediaEntries = { photo: [], video: [] };
        selectedMedia.clear();
        selectedRemovedMedia.clear();
        mediaReferenceEdits.clear();
        for (const key of RECORD_FIELDS) field(key).value = '';
        dialog.querySelectorAll('[required]').forEach(clearFieldError);
        field('country_code').selectedIndex = -1;
        field('country_code').dispatchEvent(new Event('change', { bubbles: true }));
        dialog.querySelector('[data-editor-file]').value = '';
        dialog.querySelector('[data-editor-rich]').innerHTML = previewHtml('', '');
        dialog.querySelector('[data-editor-source]').value = '';
        updateMarkdownHighlight('');
        updateWordCount();
        userEditedAutofillFields.clear();
        autoFilledValues.clear();
        userEditedPaths.clear();
        dirty = false;
        dialog.querySelector('.record-editor-files').open = false;
        updateCountry();
        updateAutofill();
        renderPhotos();
        status('编辑器已清空，可以重新填写内容。');
        field('date').focus();
    }

    async function addPhotos(files) {
        if (busy || saved || readingPhotos || !files.length) return;
        readingPhotos = true;
        startProgress('读取图片和视频', '正在校验媒体文件…');
        const saveButton = dialog.querySelector('[data-editor-save]');
        saveButton.disabled = true;
        status('正在读取图片和视频…');
        try {
            const pending = await readSelectedMedia(files, mediaSelection(), operationProgress, status);
            // 读取文件期间，用户可能在高级设置中修改了已有引用。
            checkMediaSelection(mediaSelection([...uploads, ...pending]));
            for (const upload of pending) upload.sequence = ++mediaKeySequence;
            uploads.push(...pending);
            dirty = true;
            renderPhotos();
            updatePhotoStatus();
        } catch (error) {
            status(operationProgress.signal.aborted ? '读取已取消，未添加本次选择的媒体。' : error.message);
            if (error.code === 'DUPLICATE_MEDIA') {
                operationProgress.remove();
                await showFeedback(error.message, { label: '媒体上传', title: '文件重复' });
            }
        } finally {
            operationProgress.remove();
            readingPhotos = false;
            saveButton.disabled = saved || !canSave();
            restoreEditorAction(dialog, '[data-editor-upload]');
        }
    }

    function archiveProgress(processed, total) {
        operationProgress?.throwIfCancelled();
        operationProgress?.update(processed, total, archivePhase);
    }

    function download(content, name, type) {
        operationProgress?.throwIfCancelled();
        saveBlobDownload(new Blob([content], { type }), name, operationProgress);
    }

    function close() {
        if (busy || readingPhotos) return;
        finishMediaDrag();
        setBodyFullscreen(false, false);
        const localMedia = uploads.length || removedMedia.some(item => item.upload);
        if (localMedia) suspendedMediaScroll = dialog.querySelector('.record-editor-scroll').scrollTop;
        dialog.close();
        if (localMedia) {
            // 保留未保存草稿的顺序、勾选和待恢复项，释放链接引用的原件与两组缩略图。
            mediaHandleObserver.disconnect();
            if (saved) {
                releasePhotoPreviews();
                uploads = [];
            } else suspendPhotoPreviews();
            dialog.querySelector('[data-editor-existing-media]').replaceChildren();
            dialog.querySelector('[data-editor-removed-list]').replaceChildren();
        }
        focusEditorTrigger(trigger, editingRecord);
        trigger = null;
    }

    dialog.addEventListener('cancel', event => {
        if (event.target !== dialog) return;
        event.preventDefault();
        if (bodyFullscreen) {
            setBodyFullscreen(false);
            return;
        }
        close();
    });
    // 正文标签使用方向键切换；其他按键由原生 dialog 处理，避免触发背景日记快捷键。
    dialog.addEventListener('keydown', event => {
        if (mediaDrag && event.key === 'Escape') {
            event.preventDefault();
            finishMediaDrag();
        }
        const dragHandle = event.target.closest('[data-media-drag]');
        if (dragHandle && !saved && !busy && !readingPhotos && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault();
            const key = dragHandle.closest('[data-media-key]').dataset.mediaKey;
            const keys = mediaDragKeys(orderedMedia().map(item => item.key), selectedMedia, key);
            operateMedia(keys, event.key === 'ArrowUp' ? 'previous' : 'next');
            const focus = mediaHandleFor(key);
            focus?.closest('li').scrollIntoView({ block: 'nearest', inline: 'nearest' });
            focus?.focus({ preventScroll: true });
        }
        const tab = event.target.closest('[data-editor-view]');
        if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            const tabs = [...dialog.querySelectorAll('[data-editor-view]')];
            const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                : (tabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            tabs[index].focus();
            updateBodyView(tabs[index].dataset.editorView);
        }
        event.stopPropagation();
    });
    const fieldErrors = {
        date: '请填写有效的旅行日期。',
        country_code: '请选择国家或地区。',
        locality: '请填写城市或目的地。',
        title: '请填写日记标题。'
    };

    function clearFieldError(input) {
        if (!input.hasAttribute('aria-invalid')) return;
        const target = input.closest('.custom-select')?.querySelector('[data-custom-select-trigger]') || input;
        for (const control of new Set([input, target])) {
            control.removeAttribute('aria-invalid');
            control.removeAttribute('aria-describedby');
        }
        input.closest('label').querySelector('.record-editor-field-error')?.remove();
    }

    function showFieldError(input) {
        const target = input.closest('.custom-select')?.querySelector('[data-custom-select-trigger]') || input;
        closeOtherAutocompletes();
        const label = input.closest('label');
        let error = label.querySelector('.record-editor-field-error');
        if (!error) {
            error = document.createElement('span');
            error.className = 'record-editor-field-error';
            error.id = editorId(`${input.name}Error`);
            label.append(error);
        }
        error.textContent = fieldErrors[input.name];
        for (const control of new Set([input, target])) {
            control.setAttribute('aria-invalid', 'true');
            control.setAttribute('aria-describedby', error.id);
        }
        // 一次提交可能触发多个 invalid，只在所有提示就位后定位第一个字段。
        if (firstInvalidField) return;
        firstInvalidField = target;
        requestAnimationFrame(() => {
            firstInvalidField = null;
            if (!dialog.open || !target.isConnected) return;
            target.focus({ preventScroll: true });
            label.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
    }

    dialog.addEventListener('invalid', event => {
        if (!event.target.required || !fieldErrors[event.target.name]) return;
        event.preventDefault();
        showFieldError(event.target);
    }, true);
    dialog.addEventListener('focusin', event => {
        if (event.target.matches('[data-editor-autocomplete]:not([aria-invalid])')) showAutocomplete(event.target);
    });
    dialog.addEventListener('focusout', event => {
        if (!event.target.matches('[data-editor-autocomplete]')) return;
        window.setTimeout(() => {
            if (!event.target.closest('.record-editor-autocomplete')?.contains(document.activeElement)) closeAutocomplete(event.target);
        }, 0);
    });
    dialog.addEventListener('keydown', event => {
        const suggestionInput = event.target.closest('input[data-editor-suggestion]');
        if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
            && !event.isComposing && !event.defaultPrevented && !saved && !busy && !readingPhotos
            && suggestionInput && !suggestionInput.disabled && !suggestionInput.readOnly
            && !suggestionInput.value && suggestionInput.dataset.editorSuggestion) {
            event.preventDefault();
            suggestionInput.value = suggestionInput.dataset.editorSuggestion;
            suggestionInput.dispatchEvent(new Event('input', { bubbles: true }));
            closeOtherAutocompletes(null);
            return;
        }
        const input = event.target.closest('[data-editor-autocomplete]');
        if (!input || event.isComposing) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            moveAutocompleteSelection(input, 1);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            moveAutocompleteSelection(input, -1);
        } else if (event.key === 'Enter' && input.getAttribute('aria-expanded') === 'true') {
            const option = autocompleteOptions(input).find(item => item.classList.contains('is-active')) || autocompleteOptions(input)[0];
            if (option) {
                event.preventDefault();
                selectAutocompleteOption(input, option);
            }
        } else if (event.key === 'Escape' && input.getAttribute('aria-expanded') === 'true') {
            event.preventDefault();
            closeAutocomplete(input);
        }
    });
    dialog.addEventListener('compositionstart', event => {
        if (event.target.matches('[data-editor-autocomplete]')) closeAutocomplete(event.target);
    });
    dialog.addEventListener('compositionend', event => {
        if (!event.target.matches('[data-editor-autocomplete]') || document.activeElement !== event.target) return;
        if (['admin_area', 'locality'].includes(event.target.name)) {
            updateAutofill();
            updateMediaLinks();
        }
        showAutocomplete(event.target);
    });
    dialog.addEventListener('input', event => {
        if (event.target.required && event.target.value.trim()) clearFieldError(event.target);
        if (event.target.matches('[data-editor-source]')) syncMarkdown(event.target.value);
        if (event.target.closest('[data-editor-rich]')) syncPreview();
        if (!saved && (RECORD_FIELDS.includes(event.target.name) || event.target.name === 'syncMediaFiles')) dirty = true;
        if (['country', 'admin_area', 'admin_area_type', 'locality', 'locality_type', 'trip_id', 'desc_md'].includes(event.target.name)) {
            userEditedAutofillFields.add(event.target.name);
            autoFilledValues.delete(event.target.name);
        }
        if (['desc_md', 'photo_folder', 'video_folder'].includes(event.target.name)) userEditedPaths.add(event.target.name);
        if (!event.isComposing && ['country_code', 'date', 'admin_area', 'locality'].includes(event.target.name)) updateAutofill();
        if (event.target.name === 'title') updateBodyView(bodyView);
        if (event.target.matches('[data-editor-autocomplete]') && document.activeElement === event.target && !event.isComposing) {
            showAutocomplete(event.target);
        }
        if (['photos', 'videos'].includes(event.target.name)) {
            const type = event.target.name === 'photos' ? 'photo' : 'video';
            syncAdvancedMediaOrder(type);
        }
        if (['photos', 'videos', 'syncMediaFiles'].includes(event.target.name)) renderExistingMedia();
        else if (['photo_folder', 'video_folder'].includes(event.target.name)
            || (!event.isComposing && ['date', 'locality', 'admin_area'].includes(event.target.name))) updateMediaLinks();
    });
    dialog.addEventListener('scroll', event => {
        if (event.target === mediaDrag?.scroll) scheduleMediaDrag();
        if (!event.target.matches('[data-editor-source]')) return;
        const highlight = dialog.querySelector('[data-editor-highlight]');
        highlight.scrollTop = event.target.scrollTop;
        highlight.scrollLeft = event.target.scrollLeft;
    }, true);
    dialog.addEventListener('pointerdown', event => {
        const handle = event.target.closest('[data-media-drag]');
        if (handle && !handle.disabled && !saved && !busy && !readingPhotos && event.button === 0 && event.isPrimary) {
            event.preventDefault();
            window.getSelection()?.removeAllRanges();
            dialog.classList.add('is-media-dragging');
            const key = handle.closest('[data-media-key]').dataset.mediaKey;
            const keys = mediaDragKeys(orderedMedia().map(item => item.key), selectedMedia, key);
            mediaDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, startY: event.clientY,
                key, keys, active: false };
            handle.focus({ preventScroll: true });
            dialog.setPointerCapture(event.pointerId);
            return;
        }
        if (event.target.closest('[data-autocomplete-value]')) {
            suppressAutocompleteClick = false;
            if (event.pointerType === 'mouse') {
                event.preventDefault();
                autocompletePointer = null;
                return;
            }
            autocompletePointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
            return;
        }
        if (event.target.closest('[data-format]')) event.preventDefault();
    });
    dialog.addEventListener('selectstart', event => {
        if (mediaDrag || event.target.closest?.('.media-file-drag')) event.preventDefault();
    });
    dialog.addEventListener('contextmenu', event => {
        if (mediaDrag || event.target.closest?.('.media-file-drag')) event.preventDefault();
    });
    dialog.addEventListener('pointermove', event => {
        if (mediaDrag && event.pointerId === mediaDrag.id) {
            mediaDrag.x = event.clientX;
            mediaDrag.y = event.clientY;
            if (!mediaDrag.active && Math.abs(event.clientY - mediaDrag.startY) > POINTER_MOVE_TOLERANCE) {
                startMediaDrag(mediaDrag);
            }
            scheduleMediaDrag();
            return;
        }
        if (!autocompletePointer || event.pointerId !== autocompletePointer.id) return;
        if (pointerMoved(autocompletePointer, event)) suppressAutocompleteClick = true;
    }, { passive: true });
    dialog.addEventListener('pointerup', event => {
        if (mediaDrag && event.pointerId === mediaDrag.id) {
            mediaDrag.x = event.clientX;
            mediaDrag.y = event.clientY;
            finishMediaDrag(true);
            return;
        }
        if (!autocompletePointer || event.pointerId !== autocompletePointer.id) return;
        if (pointerMoved(autocompletePointer, event)) suppressAutocompleteClick = true;
        autocompletePointer = null;
    }, { passive: true });
    dialog.addEventListener('pointercancel', event => {
        if (mediaDrag && event.pointerId === mediaDrag.id) finishMediaDrag();
        if (!autocompletePointer || event.pointerId !== autocompletePointer.id) return;
        suppressAutocompleteClick = true;
        autocompletePointer = null;
    }, { passive: true });
    dialog.addEventListener('lostpointercapture', event => {
        if (mediaDrag && event.pointerId === mediaDrag.id) finishMediaDrag();
    });
    window.addEventListener('blur', () => finishMediaDrag());
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) finishMediaDrag();
    });
    dialog.addEventListener('close', () => finishMediaDrag());
    dialog.addEventListener('paste', event => {
        if (!event.target.closest('[data-editor-rich]') || saved || busy) return;
        event.preventDefault();
        document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
        syncPreview();
    });
    dialog.addEventListener('dragover', event => {
        if (event.target.closest('[data-editor-drop], [data-editor-rich]')) event.preventDefault();
        if (event.target.closest('[data-editor-drop]')) dialog.querySelector('[data-editor-drop]').classList.add('is-dragging');
    });
    dialog.addEventListener('dragleave', event => {
        const zone = event.target.closest('[data-editor-drop]');
        if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('is-dragging');
    });
    dialog.addEventListener('drop', event => {
        if (event.target.closest('[data-editor-rich]')) { event.preventDefault(); return; }
        if (!event.target.closest('[data-editor-drop]')) return;
        event.preventDefault();
        dialog.querySelector('[data-editor-drop]').classList.remove('is-dragging');
        void addPhotos([...event.dataTransfer.files]);
    });
    dialog.addEventListener('click', async event => {
        if (event.target.closest('[data-editor-close]')) close();
        if (busy || readingPhotos) return;
        const verify = event.target.closest('[data-editor-reauthorize]');
        if (verify) {
            // 沿用原有验证流程，只更新写入能力。保留编辑中的字段和上传队列，不自动重发。
            requestReauthorization ||= createPasswordGate(detectWriter, {
                title: '重新验证访问密码',
                description: '验证后可以继续保存这份草稿。'
            });
            busy = true;
            verify.setAttribute('aria-busy', 'true');
            try { await requestReauthorization(); }
            finally {
                busy = false;
                verify.removeAttribute('aria-busy');
            }
            return;
        }
        if (event.target.closest('[data-media-sort-time]') && !saved) {
            await sortMediaTime();
            return;
        }
        const uploadHelp = event.target.closest('[data-editor-upload-help]');
        if (uploadHelp) {
            const expanded = uploadHelp.getAttribute('aria-expanded') === 'true';
            uploadHelp.setAttribute('aria-expanded', String(!expanded));
            dialog.querySelector('[data-editor-upload-limits]').hidden = expanded;
            return;
        }
        if (event.target.closest('[data-editor-fullscreen]')) setBodyFullscreen(!bodyFullscreen);
        if (event.target.closest('[data-media-restore-all]') && !saved) {
            removedMedia.forEach(item => selectedRemovedMedia.add(item.key));
            updateRemovedSelection();
            dialog.querySelector('[data-media-restore-selected]').focus();
            return;
        }
        if (event.target.closest('[data-media-restore-clear]') && !saved) {
            selectedRemovedMedia.clear();
            updateRemovedSelection();
            dialog.querySelector('[data-media-restore-all]').focus();
            return;
        }
        const restore = event.target.closest('[data-media-restore]');
        if ((restore || event.target.closest('[data-media-restore-selected]')) && !saved) {
            restoreMedia(restore ? new Set([restore.dataset.mediaRestore]) : new Set(selectedRemovedMedia));
            return;
        }
        if (event.target.closest('[data-media-select-all]') && !saved) {
            orderedMedia().forEach(item => selectedMedia.add(item.key));
            updateMediaSelection();
            dialog.querySelector('[data-media-select-clear]').focus();
            return;
        }
        if (event.target.closest('[data-media-select-clear]') && !saved) {
            selectedMedia.clear();
            updateMediaSelection();
            dialog.querySelector('[data-media-select-all]').focus();
            return;
        }
        const batch = event.target.closest('[data-media-batch]');
        const mediaAction = event.target.closest('[data-media-action]');
        if ((batch || mediaAction) && !saved) {
            const key = mediaAction?.closest('[data-media-key]').dataset.mediaKey;
            const action = batch?.dataset.mediaBatch || mediaAction.dataset.mediaAction;
            const keys = batch ? new Set(selectedMedia) : new Set([key]);
            operateMedia(keys, action);
            const row = [...dialog.querySelectorAll('[data-media-key]')].find(row => row.dataset.mediaKey === key);
            const focus = batch && !batch.disabled && !batch.hidden ? batch
                : row?.querySelector(`[data-media-action="${action}"]:not(:disabled)`) || row?.querySelector('a')
                || dialog.querySelector('[data-media-restore]') || dialog.querySelector('[data-media-select-all]');
            focus.focus();
            return;
        }
        const autocompleteOption = event.target.closest('[data-autocomplete-value]');
        if (autocompleteOption) {
            event.preventDefault();
            if (suppressAutocompleteClick) {
                suppressAutocompleteClick = false;
                return;
            }
            selectAutocompleteOption(
                autocompleteOption.closest('.record-editor-autocomplete').querySelector('[data-editor-autocomplete]'),
                autocompleteOption
            );
            return;
        }
        if (event.target.closest('[data-editor-rich] a')) event.preventDefault();
        const format = event.target.closest('[data-format]');
        if (format && !saved) {
            dialog.querySelector('[data-editor-rich]').focus();
            document.execCommand(format.dataset.format, false, format.dataset.formatValue || null);
            syncPreview();
        }
        if (event.target.closest('[data-editor-upload]') && !saved) dialog.querySelector('[data-editor-photos]').click();
        const view = event.target.closest('[data-editor-view]');
        if (view && view.dataset.editorView !== bodyView) updateBodyView(view.dataset.editorView);
        if (event.target.closest('[data-editor-download]')) {
            busy = true;
            archivePhase = '正在校验并打包草稿媒体…';
            startProgress('导出草稿', archivePhase);
            let message;
            dialog.querySelector('form').inert = true;
            try {
                const draft = getDraft();
                const input = draft.input;
                download(await createDraftBlob(draft, {}, archiveProgress), `travel-diary-draft-${input.date || 'undated'}-${recordSlug(input.locality || 'destination')}.zip`, 'application/zip');
                message = '草稿已交给浏览器下载，请在下载列表查看进度、取消下载或确认结果。';
            } catch (error) {
                message = operationProgress.signal.aborted ? '草稿导出已取消。' : `草稿导出失败：${error.message}`;
            } finally {
                finishFormOperation('[data-editor-download]', message);
            }
            return;
        }
        if (event.target.closest('[data-editor-clear]')) {
            void clearEditor();
            return;
        }
        if (event.target.closest('[data-editor-import]')) dialog.querySelector('[data-editor-file]').click();
    });
    dialog.addEventListener('change', async event => {
        if (event.target.required && event.target.value.trim()) clearFieldError(event.target);
        if (['photos', 'videos'].includes(event.target.name)) {
            mediaReferenceEdits.delete(event.target.name === 'photos' ? 'photo' : 'video');
        }
        if (event.target.matches('[data-media-select], [data-media-removed-select]')) {
            const removed = event.target.matches('[data-media-removed-select]');
            const selection = removed ? selectedRemovedMedia : selectedMedia;
            const key = removed ? event.target.dataset.mediaRemovedSelect : event.target.dataset.mediaSelect;
            if (saved || busy || readingPhotos) {
                event.target.checked = selection.has(key);
                return;
            }
            if (event.target.checked) selection.add(key);
            else selection.delete(key);
            if (removed) updateRemovedSelection();
            else updateMediaSelection();
            return;
        }
        if (event.target.name === 'country_code') {
            if (!saved) dirty = true;
            const countryField = field('country');
            const previousAutoValue = autoFilledValues.get('country');
            if (!userEditedAutofillFields.has('country') && (!countryField.value.trim() || countryField.value === previousAutoValue)) {
                countryField.value = '';
            }
            autoFilledValues.delete('country');
            updateCountry();
            updateAutofill();
        }
        if (event.target.matches('[data-editor-photos]')) {
            await addPhotos([...event.target.files]);
            event.target.value = '';
            return;
        }
        if (!event.target.matches('[data-editor-file]')) return;
        const file = event.target.files[0];
        if (!file) return;
        if (busy || saved || readingPhotos) { event.target.value = ''; return; }
        if (dirty) {
            status('当前有未保存内容。请先导出草稿，再清空编辑器后导入。');
            event.target.value = '';
            return;
        }
        busy = true;
        archivePhase = '正在读取并校验草稿媒体…';
        startProgress('导入草稿', archivePhase);
        let message;
        dialog.querySelector('form').inert = true;
        try {
            if (file.size > MAXIMUM_RECORD_ARCHIVE_BYTES) throw new Error('草稿 ZIP 超过大小上限。');
            const draft = (await readRecordSource(file, { verifyMedia: true, onProgress: archiveProgress })).draft;
            operationProgress.throwIfCancelled();
            for (const key of RECORD_FIELDS) field(key).value = ['photos', 'videos'].includes(key) ? draft.input[key].join('\n') : draft.input[key];
            // 程序赋值后同步原生选择框的增强显示。
            field('country_code').dispatchEvent(new Event('change'));
            requestId = draft.requestId;
            // 不同的草稿可复用上传编号，不能沿用上一个文件的链接和预览。
            mediaHandleObserver.disconnect();
            dialog.querySelector('[data-editor-existing-media]').replaceChildren();
            uploads = readUploads(draft.uploads);
            for (const upload of uploads) upload.sequence = ++mediaKeySequence;
            removedMedia = [];
            selectedMedia.clear();
            selectedRemovedMedia.clear();
            mediaReferenceEdits.clear();
            mediaOrder = [];
            existingMediaEntries = { photo: [], video: [] };
            const groups = Object.fromEntries(['photo', 'video'].map(type => {
                const items = canonicalMedia(type);
                return [type, (draft.mediaOrder?.[`${type}s`] || items.map((_, index) => index)).map(index => items[index].key)];
            }));
            const sequence = draft.mediaOrder?.sequence || ['photo', 'video'].flatMap(type => groups[type].map(() => type));
            const positions = { photo: 0, video: 0 };
            mediaOrder = sequence.map(type => groups[type][positions[type]++]);
            dirty = true;
            userEditedAutofillFields.clear();
            autoFilledValues.clear();
            userEditedPaths.clear();
            for (const name of ['country', 'admin_area', 'admin_area_type', 'locality', 'locality_type', 'trip_id', 'desc_md']) {
                userEditedAutofillFields.add(name);
            }
            for (const name of ['desc_md', 'photo_folder', 'video_folder']) userEditedPaths.add(name);
            updateCountry();
            updateAutofill();
            updateBodyView(bodyView);
            dialog.querySelector('.record-editor-files').open = false;
            renderPhotos();
            message = '草稿和媒体已导入，请核对后保存。';
        } catch (error) {
            message = operationProgress.signal.aborted ? '草稿导入已取消。'
                : error.message;
        } finally {
            event.target.value = '';
            finishFormOperation('[data-editor-import]', message);
        }
    });
    async function saveToServer(draft) {
        const customMediaOrder = ['photos', 'videos'].some(type => draft.mediaOrder[type].some((index, position) => index !== position));
        const mixedMediaOrder = draft.mediaOrder.sequence.includes('photo') && draft.mediaOrder.sequence.includes('video');
        if ((editingRecord && field('syncMediaFiles').checked) || customMediaOrder || mixedMediaOrder) {
            const capability = await detectWriterCapability();
            if (editingRecord && field('syncMediaFiles').checked && !capability.syncMediaFiles) throw new Error('当前服务尚未支持真实媒体文件同步，请重新启动服务后再保存。');
            if (mixedMediaOrder && !capability.mixedMediaOrder) throw new Error('当前服务尚未支持图片与视频统一排序，请重新启动服务后再保存。草稿和顺序仍保留。');
            if (customMediaOrder && !capability.mediaOrder) throw new Error('当前服务尚未支持新旧文件混合排序，请重新启动服务后再保存。草稿和顺序仍保留。');
        }
        const archive = await createDraftBlob(draft, editingRecord ? {
            originalDescMd: editingRecord.desc_md,
            syncMediaFiles: field('syncMediaFiles').checked,
            expected: { record: editingRecord.sourceRecord || editingRecord, markdown: editingRecord.descMarkdown }
        } : {}, archiveProgress);
        operationProgress.throwIfCancelled();
        operationProgress.phase('正在上传旅行记录和媒体…');
        const sendRecord = confirmation => uploadWithProgress(new URL('api/travel-records', window.location.href), {
            method: editingRecord ? 'PUT' : 'POST', headers: {
                'Content-Type': 'application/zip', 'X-Travel-Token': token,
                ...(confirmation ? { 'X-Travel-Media-Confirmation': confirmation } : {})
            },
            credentials: 'same-origin', body: archive,
            timeout: 8 * 60 * 60 * 1000, signal: operationProgress.signal
        }, (loaded, total) => operationProgress.update(loaded, total, '正在上传旅行记录和媒体…'), () => {
            operationProgress.setCancelable(false);
            operationProgress.phase('上传完成，服务器正在校验并保存记录…');
        });
        let response = await sendRecord();
        let result = await response.json();
        while (response.status === 409 && result.code === 'MEDIA_DUPLICATE_WARNING') {
            const details = (result.duplicates || []).map(item => {
                const owners = item.records.map(record => `${record.date} ${record.locality}`).join('、') || '未被日记引用';
                return `“${item.name}”与 ${item.path} 相同（${owners}）`;
            }).join('\n');
            if (!await confirmFeedback(`检测到其他日记或媒体目录中的相同文件。\n${details}\n继续后会将这些媒体保存到当前日记。`, {
                label: '媒体上传', title: '发现重复媒体', cancelLabel: '返回编辑', confirmLabel: '仍然保存'
            })) {
                status('已取消保存，草稿仍保留，可移除重复媒体后继续。');
                return;
            }
            operationProgress.setCancelable(true);
            operationProgress.phase('正在提交已确认的媒体…');
            response = await sendRecord(result.confirmation);
            result = await response.json();
        }
        if (!response.ok || !result.saved) throw Object.assign(new Error(result.error || '未收到服务器的成功响应。'), { code: result.code, status: response.status });
        for (const type of ['photo', 'video']) {
            for (const [index, item] of orderedMedia(type).entries()) {
                const preview = item.upload && getUploadSource(item.upload).preview;
                if (!preview) continue;
                try {
                    await saveMediaPreview(getMediaFileUrl(`${result.record[`${type}_folder`]}/${result.record[`${type}s`][index]}`), preview);
                } catch { /* 记录已保存，缓存失败时保留占位，可用批量命令补齐。 */ }
            }
        }
        return result;
    }

    dialog.addEventListener('submit', async event => {
        event.preventDefault();
        if (busy || saved || readingPhotos || !canSave()) return;
        if (!example && editingRecord && !writerMethods.has('PUT')) {
            status('服务器写入服务版本过旧，请更新或重新启动服务后再修改记录。');
            return;
        }
        const missing = ['locality', 'title'].find(name => !field(name).value.trim());
        if (missing) {
            showFieldError(field(missing));
            return;
        }
        const draft = getDraft();
        let prepared;
        try { prepared = prepareRecord(draft, countries); }
        catch (error) { status(error.message); return; }
        if (editingRecord && field('syncMediaFiles')?.checked) {
            const previous = editingRecord.sourceRecord || editingRecord;
            const files = ['photo', 'video'].flatMap(type => {
                const folder = `${type}_folder`;
                const list = `${type}s`;
                const remaining = new Set([prepared.record, ...getRecords()
                    .map(record => record.sourceRecord || record)
                    .filter(record => record.desc_md !== previous.desc_md)]
                    .flatMap(record => (record[list] || []).map(name => `${record[folder]}/${name}`)));
                return [...new Set(previous[list] || [])]
                    .map(name => ({
                        path: `${previous[folder]}/${name}`,
                        destination: (prepared.record[list] || []).includes(name) ? `${prepared.record[folder]}/${name}` : ''
                    }))
                    .filter(file => !remaining.has(file.path));
            });
            if (files.length) {
                busy = true;
                try {
                    if (!await confirmFeedback('请核对下方文件。移除的原文件会存入回收站；移动的文件也会保留在新目录中。', {
                        label: '文件管理', title: '确认文件变更', cancelLabel: '返回编辑', confirmLabel: '确认变更并保存', files
                    })) return;
                } finally { busy = false; }
            }
        }
        busy = true;
        archivePhase = example ? '正在整理示例日记…' : '正在校验并打包待上传媒体…';
        startProgress('保存旅行记录', archivePhase);
        dialog.querySelector('[data-editor-rich]').contentEditable = 'false';
        dialog.querySelector('[data-editor-source]').readOnly = true;
        dialog.querySelectorAll('[name], [data-media-select], [data-media-removed-select], button:not([data-progress-cancel])').forEach(control => { control.disabled = true; });
        status('正在保存旅行记录…');
        try {
            const result = example
                ? { record: example.save(prepared, editingRecord, draft.requestId, previewBlob) }
                : await saveToServer(draft);
            if (!result) return;
            saved = true;
            removedMedia = [];
            selectedMedia.clear();
            selectedRemovedMedia.clear();
            dirty = false;
            status(example ? '示例已更新，刷新后恢复原样。' : `${editingRecord ? '修改' : '记录'}已保存并更新旅行索引：${result.record.desc_md}`);
            operationProgress.phase('记录已保存，正在刷新旅行档案…');
            try { await onSaved(result.record, { mode: editingRecord ? 'edit' : 'create', originalRecord: editingRecord }); }
            catch { status(`记录已保存：${result.record.desc_md}。页面数据刷新失败，请手动刷新后查看。`); }
        } catch (error) {
            if (error.code === 'AUTH_REQUIRED' || error.status === 401 || error.status === 403) {
                token = '';
                dialog.querySelector('[data-editor-save]').hidden = true;
                dialog.querySelector('[data-editor-reauthorize]').hidden = false;
                dialog.querySelector('[data-editor-mode]').textContent = '写入需要重新验证。';
                status(`${error.message} 草稿仍在本页，可重新验证或导出。`);
            } else if (error.code === 'DUPLICATE_MEDIA') {
                const message = `${error.message} 请移除重复文件后保存。`;
                status(message);
                operationProgress.remove();
                await showFeedback(message, { label: '媒体上传', title: '文件重复' });
            } else {
                status(operationProgress.signal.aborted ? '保存已取消，草稿仍在本页。' : `保存结果未确认：${error.message} 草稿仍在本页，可导出或重试。`);
            }
        } finally {
            operationProgress.remove();
            busy = false;
            dialog.querySelectorAll('[name]').forEach(control => { control.disabled = saved; });
            dialog.querySelectorAll('button').forEach(button => { button.disabled = false; });
            dialog.querySelector('[data-editor-save]').disabled = saved || !canSave();
            dialog.querySelector('[data-editor-import]').disabled = saved;
            dialog.querySelector('[data-editor-clear]').disabled = saved;
            dialog.querySelector('[data-editor-upload]').disabled = saved;
            dialog.querySelectorAll('[data-format]').forEach(button => { button.disabled = saved; });
            dialog.querySelector('[data-editor-rich]').contentEditable = String(!saved);
            dialog.querySelector('[data-editor-source]').readOnly = saved;
            renderPhotos();
            restoreEditorAction(dialog, saved ? '[data-editor-close]' : canSave() ? '[data-editor-save]' : '[data-editor-reauthorize]');
        }
    });
    window.addEventListener('beforeunload', event => {
        if (example || (!dirty && !busy && !readingPhotos)) return;
        event.preventDefault();
        event.returnValue = '';
    });

    async function confirmDiscard(record = null) {
        if (record?.descLoadFailed) throw new Error('这篇日记的正文加载失败，暂时不能安全修改。请修复正文文件后重试。');
        if (!initialized || saved || !dirty || sameEditorTarget(editingRecord, record)) return true;
        return confirmFeedback('打开另一条记录会清空当前未保存内容，且无法撤销。需要保留时，请取消并导出草稿。', {
            label: '编辑器',
            title: '编辑器中有未保存内容',
            cancelLabel: '取消',
            confirmLabel: '继续验证'
        });
    }

    const openEditor = async (record = null, writerAccess = null, discardConfirmed = false) => {
        if (dialog.open || opening) return;
        const controller = new AbortController();
        opening = controller;
        try {
            if (!discardConfirmed && !await confirmDiscard(record)) return;
            if (controller.signal.aborted) return;
            if (record?.descLoadFailed) throw new Error('这篇日记的正文加载失败，暂时不能安全修改。请修复正文文件后重试。');
            trigger = document.activeElement;
            const shouldRender = !initialized || saved || !sameEditorTarget(editingRecord, record)
                || (!dirty && editingRecord !== record);
            if (shouldRender) {
                if (!countries.length) {
                    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
                    const [countryResponse, chinaLocationResponse] = await Promise.all([
                        fetch(new URL('assets/catalogs/countries.json', window.location.href), { signal }),
                        fetch(new URL('assets/catalogs/china-locations.json', window.location.href), { signal })
                    ]);
                    if (!countryResponse.ok || !chinaLocationResponse.ok) throw new Error('地点目录加载失败，请检查网络后重试。');
                    const countryCatalog = await countryResponse.json();
                    const locationCatalog = await chinaLocationResponse.json();
                    if (controller.signal.aborted) return;
                    if (!Array.isArray(countryCatalog?.countries) || !countryCatalog.countries.length
                        || !Array.isArray(locationCatalog?.provinces)) {
                        throw new Error('地点目录格式无效，请检查目录文件后重试。');
                    }
                    countries = countryCatalog.countries;
                    chinaLocations = locationCatalog;
                }
                render(record);
                initialized = true;
                suspendedMediaScroll = undefined;
            } else if (suspendedMediaScroll !== undefined) renderExistingMedia();
            dialog.showModal();
            if (suspendedMediaScroll !== undefined) {
                dialog.querySelector('.record-editor-scroll').scrollTop = suspendedMediaScroll;
                suspendedMediaScroll = undefined;
            }
            await detectWriter(writerAccess);
        } catch (error) {
            if (!controller.signal.aborted) throw error;
        } finally {
            if (opening === controller) opening = null;
        }
    };
    // 切页只取消尚未打开的窗口，保留已打开的草稿和正在提交的写入。
    openEditor.suspend = () => {
        if (dialog.open) return;
        opening?.abort();
        opening = null;
    };
    openEditor.beforePrompt = record => {
        if (dialog.open || opening) return Promise.resolve(false);
        return confirmDiscard(record);
    };
    return openEditor;
}
