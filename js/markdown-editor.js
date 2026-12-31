import { markdownToHtml, getSafeInlineUrl, MARKDOWN_FENCE_PATTERN } from './data.js?v=4.0.10';
import { escapeHtml } from './utils.js?v=4.0.10';

export function splitMarkdown(source, fallbackTitle = '') {
    const normalized = source.replace(/\r\n?/g, '\n');
    const match = normalized.match(/^# ([^\n]*)(?:\n|$)/);
    return match
        ? { title: match[1], body: normalized.slice(match[0].length).replace(/^\n/, '') }
        : { title: fallbackTitle, body: normalized };
}

export function previewHtml(markdown, title) {
    // 标题由编辑器单独维护。即使标题为空，也不能把下一行正文当作标题吞掉。
    const bodyHtml = markdownToHtml(splitMarkdown(markdown).body)
        .replaceAll('<pre ', '<pre contenteditable="false" title="请在源码中编辑代码块" ');
    return `<h1>${escapeHtml(title)}</h1>${bodyHtml || '<p><br></p>'}`;
}

function highlightedInline(source) {
    const token = /(`(?:\\.|[^`\\\n])+`|\[[^\]\n]*\]\([^\n)]*\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|==[^=\n]+==|\*[^*\n]+\*|_[^_\n]+_)/g;
    let output = '';
    let offset = 0;
    for (const match of source.matchAll(token)) {
        output += escapeHtml(source.slice(offset, match.index));
        const value = match[0];
        const kind = value.startsWith('`') ? 'code' : value.startsWith('[') ? 'link' : 'emphasis';
        output += `<span class="md-${kind}">${escapeHtml(value)}</span>`;
        offset = match.index + value.length;
    }
    return output + escapeHtml(source.slice(offset));
}

export function highlightMarkdown(source) {
    let marker = '';
    return source.replace(/\r\n?/g, '\n').split('\n').map(line => {
        if (!line) return '';
        const trimmed = line.trim();
        const fence = marker ? (trimmed === marker ? marker : '') : trimmed.match(MARKDOWN_FENCE_PATTERN)?.[1];
        if (fence) {
            marker = marker ? '' : fence;
            const start = line.indexOf(fence);
            return `${line.slice(0, start)}<span class="md-fence">${fence}</span><span class="md-meta">${escapeHtml(line.slice(start + fence.length))}</span>`;
        }
        if (marker) return `<span class="md-code">${escapeHtml(line)}</span>`;
        const heading = line.match(/^(\s{0,3})(#{1,6})(\s+)(.*)$/);
        if (heading) return `${escapeHtml(heading[1])}<span class="md-marker">${heading[2]}</span>${escapeHtml(heading[3])}<span class="md-heading">${highlightedInline(heading[4])}</span>`;
        const quote = line.match(/^(\s*)(>+)(\s?)(.*)$/);
        if (quote) return `${escapeHtml(quote[1])}<span class="md-marker">${quote[2]}</span>${escapeHtml(quote[3])}${highlightedInline(quote[4])}`;
        const list = line.match(/^(\s*)([-+*]|\d+\.)(\s+)(.*)$/);
        if (list) return `${escapeHtml(list[1])}<span class="md-marker">${escapeHtml(list[2])}</span>${escapeHtml(list[3])}${highlightedInline(list[4])}`;
        return highlightedInline(line);
    }).join('\n');
}

// 围栏会改变后续行的着色。先按完整语法生成安全标记，再找出真正改变的连续范围。
// 合并相邻空行，保留末尾的换行，使最后一个空行与输入框的光标位于同一高度。
export function markdownHighlightChange(source, previous) {
    const lines = (highlightMarkdown(source) + '\n').match(/[^\n]*\n+/g);
    let start = 0;
    while (start < lines.length && lines[start] === previous[start]) start++;
    let end = previous.length;
    let nextEnd = lines.length;
    while (end > start && nextEnd > start && previous[end - 1] === lines[nextEnd - 1]) {
        end--;
        nextEnd--;
    }
    const html = lines.slice(start, nextEnd).map(line => `<span>${line}</span>`).join('');
    return { lines, start, end, html };
}

function escapeMarkdown(text) {
    return text.replace(/\\/g, '\\\\').replace(/([*~^=`\[\]])/g, '\\$1').replace(/(^|\n)([#-])/g, '$1\\$2');
}

// 只序列化日记解析器支持的结构；复制进来的 HTML 不进入源码或文件。
export function previewToMarkdown(root) {
    const walk = node => {
        if (node.nodeType === 3) return escapeMarkdown(node.nodeValue.replace(/\u00a0/g, ' '));
        if (node.nodeType !== 1) return '';
        const tag = node.tagName.toLowerCase();
        if (['script', 'style', 'iframe', 'img', 'object'].includes(tag)) return '';
        const content = [...node.childNodes].map(walk).join('');
        const wrappers = { strong: '**', b: '**', em: '*', i: '*', del: '~~', s: '~~', strike: '~~', mark: '==', sup: '^', sub: '~' };
        if (wrappers[tag]) return `${wrappers[tag]}${content}${wrappers[tag]}`;
        if (tag === 'code') return '`' + node.textContent.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`';
        if (tag === 'a') {
            const href = node.getAttribute('href') || '';
            return getSafeInlineUrl(href) && !/[\s()]/.test(href)
                ? `[${content}](${href})` : content;
        }
        if (tag === 'br') return '\n';
        if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${tag === 'h1' ? node.textContent : content.trim()}\n\n`;
        if (tag === 'hr') return '\n\n---\n\n';
        if (tag === 'li') {
            const number = node.getAttribute('value');
            const prefix = /^\d{1,9}$/.test(number) ? `${number}.` : '-';
            return `${prefix} ${content.trim()}\n`;
        }
        if (tag === 'ul' || tag === 'ol') return content + '\n';
        if (tag === 'blockquote') return '\n\n' + content.trim().replace(/^/gm, '> ') + '\n\n';
        if (tag === 'p' || tag === 'div') return '\n\n' + content.trim() + '\n\n';
        return content;
    };
    // 预览中的围栏只读。仅归并普通段落间的空行，代码缩进和连续空行逐字保留。
    const parts = [];
    let paragraphs = '';
    const flushParagraphs = () => {
        if (paragraphs) parts.push(paragraphs.replace(/\n{3,}/g, '\n\n').trim());
        paragraphs = '';
    };
    for (const node of root.childNodes) {
        const start = node.tagName === 'PRE' && node.getAttribute('data-fence');
        const fence = start && start.match(MARKDOWN_FENCE_PATTERN);
        if (start === '' || fence) {
            flushParagraphs();
            parts.push(fence ? `${start}\n${node.textContent}\n${fence[1]}` : node.textContent);
        } else {
            paragraphs += walk(node);
        }
    }
    flushParagraphs();
    const source = parts.filter(Boolean).join('\n\n');
    return source === '#' && root.childNodes[0]?.tagName === 'H1' ? '# ' : source;
}
