import { escapeHtml } from './utils.js?v=3.0.0';
import { parseMarkdown } from './data.js?v=3.0.0';
import { createMediaFileLink, showMediaFilePreviewError } from './media-file-link.js?v=3.0.0';
import { createMediaPreview, getMediaPreviewBlob, observeMediaVisibility, isMediaPreviewVisible } from './media-preview.mjs?v=3.0.0';
import { sourceOf, readSourceText } from './zip-stream.mjs';

const MAXIMUM_TEXT_PREVIEW_BYTES = 16 * 1024 * 1024;

async function readPreviewText(fileSource, size, url, signal) {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    if (fileSource) return decoder.decode(await readSourceText(fileSource));
    if (size === 0) return '';

    const response = await fetch(url, {
        cache: 'no-store', credentials: 'same-origin',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
    });
    const reader = response.body?.getReader();
    try {
        if (!response.ok) throw new Error('内容已变化或不可用，请刷新后重试。');
        if (Number(response.headers.get('Content-Length')) > MAXIMUM_TEXT_PREVIEW_BYTES) throw new Error('文件过大，请恢复后查看。');
        if (!reader) return '';
        let bytes = 0;
        let text = '';
        while (true) {
            const { done, value } = await reader.read();
            if (done) return text + decoder.decode();
            bytes += value.byteLength;
            if (bytes > MAXIMUM_TEXT_PREVIEW_BYTES) throw new Error('文件过大，请恢复后查看。');
            text += decoder.decode(value, { stream: true });
        }
    } catch (error) {
        void reader?.cancel(error).catch(() => {});
        throw error;
    } finally {
        reader?.releaseLock();
    }
}

export function markdownPreview(source) {
    const parsed = parseMarkdown(source);
    const title = source.match(/^#\s+(.+)$/m)?.[1];
    return `<div class="content-preview-markdown markdown-content">${title ? `<h3>${escapeHtml(title)}</h3>` : ''}${parsed.bodyHtml || (title ? '' : `<p class="content-preview-empty">${source.length ? '文件仅含空白字符' : '空文件'}</p>`)}</div>`;
}

export function mediaKind(name) {
    if (/\.(png|jpe?g|webp|gif|avif|heic|heif|bmp)$/i.test(name)) return 'image';
    if (/\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(name)) return 'video';
    return '';
}

// 一个对话框共用预览生命周期；筛选、关闭或刷新时释放临时 URL 和未完成的读取。
export function createContentPreviewScope() {
    const urls = new Set();
    const controller = new AbortController();
    const observations = new Set();
    const queue = [];
    let active = 0;
    let disposed = false;
    const objectUrl = blob => {
        if (disposed) throw new DOMException('预览已关闭', 'AbortError');
        const url = URL.createObjectURL(blob);
        urls.add(url);
        return url;
    };
    const drain = () => {
        while (!disposed && active < 2 && queue.length) {
            const task = queue.shift();
            active++;
            void task().finally(() => { active--; drain(); });
        }
    };
    return {
        dispose() {
            disposed = true;
            controller.abort();
            observations.forEach(stop => stop());
            observations.clear();
            queue.length = 0;
            urls.forEach(url => URL.revokeObjectURL(url));
            urls.clear();
        },
        async file({ name, url, source, size, detail = '', index = 0, collapsible = true, label = '' }) {
            const fileSource = source == null ? null : sourceOf(source);
            const sourceSize = fileSource?.size ?? size;
            if (sourceSize === 0 && !label && collapsible) {
                if (fileSource) await readSourceText(fileSource);
                const entry = document.createElement('div');
                entry.className = 'content-file-preview content-file-empty';
                const label = document.createElement('span');
                label.textContent = name.split('/').pop();
                const status = document.createElement('small');
                status.textContent = '空文件 · 0 B';
                entry.append(label, status);
                return entry;
            }
            const kind = mediaKind(name);
            if (kind) {
                const blob = source ? sourceOf(source).blob || new Blob([await readSourceText(sourceOf(source))]) : null;
                const src = blob ? objectUrl(blob) : url;
                const link = createMediaFileLink({ name: name.split('/').pop(), src, thumbnailSrc: '', blob, kind, index, detail: detail || name });
                const observe = () => {
                    const stop = observeMediaVisibility(link, () => {
                        observations.delete(stop);
                        queue.push(load);
                        drain();
                    });
                    observations.add(stop);
                };
                const load = async () => {
                    if (disposed || !link.isConnected) return;
                    if (!isMediaPreviewVisible(link)) { observe(); return; }
                    try {
                        // 本地文件直接压缩，远端预览复用统一缓存，缺失时只生成一次。
                        const preview = blob
                            ? await createMediaPreview(blob, kind, { signal: controller.signal })
                            : await getMediaPreviewBlob(src, kind, () => isMediaPreviewVisible(link), controller.signal);
                        if (disposed || !link.isConnected) return;
                        const image = document.createElement('img');
                        image.alt = '';
                        image.addEventListener('error', () => showMediaFilePreviewError(link), { once: true });
                        image.src = objectUrl(preview);
                        link.querySelector('.media-file-thumbnail').append(image);
                    } catch (error) {
                        if (error.name === 'AbortError') { if (!disposed && link.isConnected) observe(); return; }
                        if (!disposed) showMediaFilePreviewError(link);
                    }
                };
                observe();
                return link;
            }
            const entry = document.createElement(collapsible ? 'details' : 'div');
            entry.className = 'content-file-preview';
            const summary = document.createElement(collapsible ? 'summary' : 'p');
            if (!collapsible) summary.className = 'content-file-heading';
            const heading = document.createElement('span');
            heading.textContent = `${label || name.split('/').pop()}${detail ? ` · ${detail}` : ''}`;
            summary.append(heading);
            entry.append(summary);
            if (!/\.(md|json|txt)$/i.test(name)) { heading.textContent += ' · 暂不支持预览'; return entry; }
            let loaded = false;
            const load = async () => {
                if (disposed || (collapsible && !entry.open) || loaded) return;
                loaded = true;
                entry.querySelector('.content-file-body')?.remove();
                const content = document.createElement('div');
                content.className = 'content-file-body';
                content.textContent = '正在读取内容…';
                entry.append(content);
                try {
                    const text = await readPreviewText(fileSource, sourceSize, url, controller.signal);
                    if (disposed) return;
                    if (!text.trim()) content.innerHTML = `<p class="content-preview-empty">${text.length ? '文件仅含空白字符' : '空文件'}</p>`;
                    else if (/\.md$/i.test(name)) content.innerHTML = markdownPreview(text);
                    else if (name === 'data/travel_data.json' || name === '@diary.json') {
                        const records = JSON.parse(text);
                        if (!Array.isArray(records)) throw new Error('日记目录格式无效。');
                        content.innerHTML = records.length ? `<ul class="content-record-list">${records.map(record => `<li><strong>${escapeHtml([record.date, record.locality].filter(Boolean).join(' · ') || '未命名日记')}</strong><small>${escapeHtml([record.country, record.admin_area, record.trip_id].filter(Boolean).join(' · '))}</small><small>${(record.photos || []).length} 张图片 · ${(record.videos || []).length} 个视频</small></li>`).join('')}</ul>` : '<p class="content-preview-empty">日记目录为空</p>';
                    } else {
                        const pre = document.createElement('pre');
                        pre.textContent = /\.json$/i.test(name) ? JSON.stringify(JSON.parse(text), null, 2) : text;
                        content.replaceChildren(pre);
                    }
                } catch (failure) {
                    if (disposed) return;
                    content.textContent = failure.message;
                    loaded = false;
                    if (!collapsible) {
                        const retry = document.createElement('button');
                        retry.type = 'button';
                        retry.className = 'media-text-button';
                        retry.textContent = '重新读取';
                        retry.addEventListener('click', load);
                        content.append(retry);
                    }
                }
                if (label && !disposed) {
                    const filename = document.createElement('p');
                    filename.className = 'content-file-heading';
                    filename.textContent = name.split('/').pop();
                    content.prepend(filename);
                }
            };
            if (collapsible) entry.addEventListener('toggle', load);
            else void load();
            return entry;
        }
    };
}
