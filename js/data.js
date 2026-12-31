import { buildFallbackTitle, escapeHtml, getMarkdownFileUrl } from './utils.js?v=4.1.10';
import { isValidDateString } from './analytics.mjs?v=4.1.10';
import { recordIdentity, validRecordIdentity } from './record-identity.mjs?v=4.1.10';
import { example } from './example.mjs?v=4.1.10';
import {
    configureCountryCatalog,
    getLocationSearchValues,
    normalizeTravelLocation
} from './location.mjs?v=4.1.10';

const LOAD_TIMEOUT_MS = 20000;
const MARKDOWN_CONCURRENCY = 8;
export const MARKDOWN_FENCE_PATTERN = /^(`{3,}|~{3,})[ \t]*[\w.+#-]*$/;

function fetchContent(url, signal) {
    const timeout = AbortSignal.timeout(LOAD_TIMEOUT_MS);
    return fetch(url, { mode: 'same-origin', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
}

async function loadIndex(cacheKey, signal) {
    let data;
    if (example) data = await example.records();
    else {
        const dataUrl = new URL('api/diary', window.location.href);
        if (cacheKey) dataUrl.searchParams.set('refresh', cacheKey);
        const response = await fetchContent(dataUrl.href, signal);
        if (!response.ok) throw new Error(`无法读取旅行索引（HTTP ${response.status}）。`);
        data = await response.json();
    }
    if (!Array.isArray(data)) throw new Error('旅行索引必须是数组。');
    return data;
}

async function loadCountryCatalog(signal) {
    const path = new URL('assets/catalogs/countries.json', window.location.href);
    const response = await fetchContent(path.href, signal);
    if (!response.ok) throw new Error(`无法读取国家和地区目录（HTTP ${response.status}）。`);
    return response.json();
}

export async function loadTravelData(cacheKey = '', signal) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const batch = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const [data, countryCatalog] = await Promise.all([
        loadIndex(cacheKey, batch),
        loadCountryCatalog(batch)
    ]).catch(error => {
        controller.abort();
        throw error;
    });
    signal?.throwIfAborted();
    configureCountryCatalog(countryCatalog);

    const recordIds = new Set();
    return data.map((record, index) => {
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
            throw new Error(`旅行记录第 ${index + 1} 项必须是对象。`);
        }
        if (!isValidDateString(record.date)) {
            throw new Error(`旅行记录第 ${index + 1} 项的 date 必须是有效的 YYYY-MM-DD 日期。`);
        }
        if (record.desc_md != null && typeof record.desc_md !== 'string') {
            throw new Error(`旅行记录第 ${index + 1} 项的 desc_md 必须是字符串。`);
        }
        if (record.record_id != null && !validRecordIdentity(record.record_id)) throw new Error(`旅行记录第 ${index + 1} 项的固定标识无效。`);
        const identity = recordIdentity(record);
        if (recordIds.has(identity)) {
            throw new Error(`旅行记录第 ${index + 1} 项的固定标识重复，请检查 record_id 和 desc_md。`);
        }
        recordIds.add(identity);
        return normalizeTravelLocation({
            ...record,
            record_id: identity,
            sourceRecord: { ...record },
            photo_folder: typeof record.photo_folder === 'string' ? record.photo_folder.trim() : '',
            photos: Array.isArray(record.photos)
                ? record.photos.filter(photo => typeof photo === 'string' && photo.trim()).map(photo => photo.trim())
                : [],
            video_folder: typeof record.video_folder === 'string' ? record.video_folder.trim() : '',
            videos: Array.isArray(record.videos)
                ? record.videos.filter(video => typeof video === 'string' && video.trim()).map(video => video.trim())
                : []
        });
    });
}

export async function loadTravelRecords(records, cacheKey = '', signal, { renderBody = true } = {}) {
    signal?.throwIfAborted();
    const results = new Array(records.length);
    const markdownRequests = new Map();
    let nextIndex = 0;
    const hydrate = async (record) => {
        try {
            if (!markdownRequests.has(record.desc_md)) {
                markdownRequests.set(record.desc_md, fetchMarkdown(record.desc_md, cacheKey, signal));
            }
            const markdown = await markdownRequests.get(record.desc_md);
            signal?.throwIfAborted();
            const parsedMarkdown = parseMarkdown(markdown, record, renderBody);

            return {
                ...record,
                descMarkdown: markdown,
                descLoadFailed: false,
                descTitle: parsedMarkdown.title,
                descBodyHtml: parsedMarkdown.bodyHtml,
                searchText: parsedMarkdown.searchText
            };
        } catch (error) {
            signal?.throwIfAborted();
            const fallbackTitle = buildFallbackTitle(record);
            const fallbackSearchText = [...getLocationSearchValues(record), fallbackTitle].join(' ').toLowerCase();

            return {
                ...record,
                descMarkdown: '',
                descLoadFailed: true,
                descTitle: fallbackTitle,
                descBodyHtml: `<p class="markdown-load-error" role="status">正文暂时无法加载。请检查网络或正文文件，重试或重新加载页面。${escapeHtml(record.desc_md || '')}</p>`,
                searchText: fallbackSearchText
            };
        }
    };
    await Promise.all(Array.from({ length: Math.min(MARKDOWN_CONCURRENCY, records.length) }, async () => {
        while (nextIndex < records.length) {
            signal?.throwIfAborted();
            const index = nextIndex++;
            results[index] = await hydrate(records[index]);
        }
    }));
    return results;
}

async function fetchMarkdown(markdownPath, cacheKey, signal) {
    if (example) return example.markdown(markdownPath);
    const path = getMarkdownFileUrl(markdownPath);
    if (!path) throw new Error('正文路径必须指向 data/ 下的 Markdown 文件。');
    const resolvedUrl = new URL(path, window.location.href);
    if (cacheKey) resolvedUrl.searchParams.set('refresh', cacheKey);
    async function readMarkdown() {
        const response = await fetchContent(resolvedUrl.href, signal);
        if (!response.ok) {
            const error = new Error(`无法读取正文（HTTP ${response.status}）。`);
            error.status = response.status;
            throw error;
        }
        return response.text();
    }
    try {
        return await readMarkdown();
    } catch (error) {
        signal?.throwIfAborted();
        // 永久性响应与超时不会因立即重试而恢复，避免每篇缺失正文重复请求或等待 40 秒。
        if ((error.status && error.status < 500) || ['AbortError', 'TimeoutError'].includes(error.name)) throw error;
        return readMarkdown();
    }
}

function markdownBody(normalized) {
    return normalized.replace(/^#\s+.*(?:\n|$)/, '').trim();
}

// 目录和归档只读取检索文字。阅读时再生成正文，编辑预览和单篇重试仍直接返回 HTML。
export function recordBodyHtml(record) {
    if (record.descBodyHtml != null) return record.descBodyHtml;
    return markdownToHtml(markdownBody((record.descMarkdown || '').replace(/\r\n/g, '\n').trim()));
}

export function parseMarkdown(markdown, record = {}, renderBody = true) {
    const normalized = (markdown || '').replace(/\r\n/g, '\n').trim();
    const titleMatch = normalized.match(/^#\s+(.+)$/m);
    const title = titleMatch ? titleMatch[1].trim() : buildFallbackTitle(record);
    const bodyMarkdown = markdownBody(normalized);
    const bodyHtml = renderBody ? markdownToHtml(bodyMarkdown) : undefined;
    const searchText = [...getLocationSearchValues(record), title, plainTextFromMarkdown(bodyMarkdown)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

    return {
        title,
        bodyHtml,
        searchText
    };
}

export function markdownToHtml(markdown) {
    if (!markdown) {
        return '';
    }

    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const htmlParts = [];
    let paragraphLines = [];
    let listItems = [];
    let listTag = 'ul';
    let fence = null;

    const flushParagraph = () => {
        if (!paragraphLines.length) {
            return;
        }

        // 仅在每行都显式标记时排成引用，保留行内比较符和普通段落的原意。
        const quoted = paragraphLines.every(line => line.startsWith('> '));
        const paragraph = paragraphLines
            .map(line => formatInlineMarkdown(quoted ? line.slice(2).trim() : line.trim()))
            .filter(Boolean)
            .join('<br>');

        if (paragraph) {
            htmlParts.push(quoted ? `<blockquote>${paragraph}</blockquote>` : `<p>${paragraph}</p>`);
        }

        paragraphLines = [];
    };

    const flushList = () => {
        if (!listItems.length) {
            return;
        }

        htmlParts.push(`<${listTag}>${listItems.join('')}</${listTag}>`);
        listItems = [];
    };

    lines.forEach((line) => {
        const trimmed = line.trim();

        // 围栏中的标题、链接和 HTML 都是原文。按行扫描，避免长篇日记反复匹配全文。
        if (fence) {
            if (trimmed === fence.marker) {
                htmlParts.push(`<pre data-fence="${escapeHtml(fence.start)}"><code>${escapeHtml(fence.lines.join('\n'))}</code></pre>`);
                fence = null;
            } else {
                fence.lines.push(line);
            }
            return;
        }
        const opening = trimmed.match(MARKDOWN_FENCE_PATTERN);
        if (opening) {
            flushParagraph();
            flushList();
            fence = { marker: opening[1], start: trimmed, lines: [] };
            return;
        }

        if (trimmed === '---') {
            flushParagraph();
            flushList();
            htmlParts.push('<hr>');
            return;
        }

        if (!trimmed) {
            flushParagraph();
            flushList();
            return;
        }

        const headingMatch = trimmed.match(/^(#{2,6})\s+(.+)$/);
        if (headingMatch) {
            flushParagraph();
            flushList();
            const level = headingMatch[1].length;
            htmlParts.push(`<h${level}>${formatInlineMarkdown(headingMatch[2])}</h${level}>`);
            return;
        }

        const number = trimmed.match(/^(\d{1,9})\.\s+(.+)/);
        if (number || trimmed.startsWith('- ')) {
            flushParagraph();
            const tag = number ? 'ol' : 'ul';
            if (tag !== listTag) flushList();
            listTag = tag;
            const value = number ? ` value="${number[1]}"` : '';
            const text = number ? number[2] : trimmed.slice(2).trim();
            listItems.push(`<li${value}>${formatInlineMarkdown(text)}</li>`);
            return;
        }

        flushList();
        paragraphLines.push(trimmed);
    });

    // 写到一半的围栏仍显示起始标记和原文，切换预览不会补写结束标记。
    if (fence) {
        const original = [fence.start, ...fence.lines].join('\n');
        htmlParts.push(`<pre data-fence=""><code>${escapeHtml(original)}</code></pre>`);
    }
    flushParagraph();
    flushList();

    return htmlParts.join('');
}

function formatInlineMarkdown(text) {
    const inlineTokens = [];
    let tokenPrefix = '\uE000';
    while (text.includes(tokenPrefix)) tokenPrefix += '\uE000';
    const tokenPattern = new RegExp(`${tokenPrefix}(\\d+)\uE001`, 'g');
    const restoreTokens = html => html.replace(tokenPattern, (_, index) => inlineTokens[Number(index)]);
    const stashToken = (html) => {
        const token = `${tokenPrefix}${inlineTokens.length}\uE001`;
        inlineTokens.push(html);
        return token;
    };

    const html = escapeHtml(text)
        .replace(/`((?:\\.|[^`\\\n])+?)`/g, (_, code) => stashToken(`<code>${code.replace(/\\([\\`])/g, '$1')}</code>`))
        .replace(/\\([\\*~^=`\[\]#-])/g, (_, character) => stashToken(character))
        .replace(/\[([^\]\n]+?)\]\(([^)\s]+?)\)/g, (_, label, url) => (
            stashToken(formatInlineLink(restoreTokens(formatInlineStyles(label)), url))
        ));

    return restoreTokens(formatInlineStyles(html));
}

function formatInlineStyles(html) {
    return formatEmphasis(html)
        .replace(/~~([^~\n]+?)~~/g, '<del>$1</del>')
        .replace(/==([^=\n]+?)==/g, '<mark>$1</mark>')
        .replace(/\^([^^\n]+?)\^/g, '<sup>$1</sup>')
        .replace(/~([^~\n]+?)~/g, '<sub>$1</sub>');
}

function formatEmphasis(text) {
    const root = { children: [] };
    const stack = [root];
    let offset = 0;
    for (const match of text.matchAll(/\*+/g)) {
        stack.at(-1).children.push(text.slice(offset, match.index));
        let remaining = match[0].length;
        const canClose = match.index > 0 && !/\s/.test(text[match.index - 1]);
        const next = text[match.index + remaining];
        const canOpen = next !== undefined && !/\s/.test(next);
        while (remaining) {
            const current = stack.at(-1);
            if (canClose && stack.length > 1 && current.marker.length <= remaining) {
                current.closed = true;
                remaining -= current.marker.length;
                stack.pop();
            } else if (canOpen) {
                const length = Math.min(2, remaining);
                const node = { marker: '*'.repeat(length), children: [], closed: false };
                current.children.push(node);
                stack.push(node);
                remaining -= length;
            } else {
                current.children.push('*'.repeat(remaining));
                remaining = 0;
            }
        }
        offset = match.index + match[0].length;
    }
    stack.at(-1).children.push(text.slice(offset));
    const result = [];
    const pending = root.children.slice().reverse();
    while (pending.length) {
        const node = pending.pop();
        if (typeof node === 'string') { result.push(node); continue; }
        const tag = node.marker.length === 2 ? 'strong' : 'em';
        result.push(node.closed ? `<${tag}>` : node.marker);
        if (node.closed) pending.push(`</${tag}>`);
        for (let index = node.children.length - 1; index >= 0; index -= 1) pending.push(node.children[index]);
    }
    return result.join('');
}

function formatInlineLink(label, url) {
    const safeUrl = getSafeInlineUrl(url);
    if (!safeUrl) {
        return label;
    }

    return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

export function getSafeInlineUrl(url) {
    const trimmed = String(url || '').trim();
    const normalized = trimmed.replace(/&amp;/g, '&').replace(/[\u0000-\u0020\u007F]/g, '').toLowerCase();

    if (/^(javascript|data|vbscript):/.test(normalized)) {
        return '';
    }

    if (/^[a-z][a-z0-9+.-]*:/.test(normalized) && !/^(https?:|mailto:)/.test(normalized)) {
        return '';
    }

    return trimmed;
}

function plainTextFromMarkdown(markdown) {
    return (markdown || '')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^[-*+]\s+/gm, '')
        .replace(/\[([^\]\n]+?)\]\(([^)\s]+?)\)/g, '$1')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/~~(.+?)~~/g, '$1')
        .replace(/==(.+?)==/g, '$1')
        .replace(/\^(.+?)\^/g, '$1')
        .replace(/~(.+?)~/g, '$1')
        .replace(/\*(.+?)\*/g, '$1')
        .replace(/`(.+?)`/g, '$1')
        .replace(/[>_=^~]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
