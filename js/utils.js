import { example } from './example.mjs?v=4.1.13';

export function escapeHtml(text) {
    const value = String(text);
    if (!/[&<>"']/.test(value)) return value;
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function encodeDataPath(path) {
    // 常规文件名无需编码。每段以字母、数字、下划线或连字符开头，排除空段、点段和转义字符。
    if (/^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(path)) return path;
    const parts = path.split('/');
    if (/[\\\u0000-\u001f\u007f]/.test(path) || !parts.every(part => part && part !== '.' && part !== '..')) return '';
    try {
        return parts.map(encodeURIComponent).join('/');
    } catch {
        return '';
    }
}

export function getMediaFileUrl(path) {
    if (typeof path !== 'string' || !/^data\/(photos|videos)\//.test(path)) return '';
    return example ? example.mediaUrl(path) : encodeDataPath(path);
}

export function getMarkdownFileUrl(path) {
    return typeof path === 'string' && path.startsWith('data/') && /\.md$/i.test(path) ? encodeDataPath(path) : '';
}

export function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
    if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
    return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

export function buildFallbackTitle(record) {
    return record.locality || record.city || record.adminArea || record.province || record.country || record.date;
}
