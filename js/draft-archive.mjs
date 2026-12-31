import { DRAFT_FORMAT, readDraft } from './record-input.mjs?v=4.0.10';
import { mediaBytes, readUploads } from './photo-uploads.mjs?v=4.0.10';
import { pinyinSlug } from './slug.mjs?v=4.0.10';
import { MAXIMUM_RECORD_ARCHIVE_BYTES } from './file-limits.mjs?v=4.0.10';

import { ByteSource, createZipBlob, readZipSource, readSourceText } from './zip-stream.mjs';

const decoder = new TextDecoder('utf-8', { fatal: true });

// 未提交的编辑器表单可离线打包。正文用独立的 Markdown，附件保留原始字节。
function formFields(metadata) {
    const form = new URLSearchParams();
    const append = (key, value) => {
        if (value === undefined) return;
        if (Array.isArray(value)) {
            form.set(key, 'a');
            value.forEach((item, index) => append(key + '.' + index, item));
        } else if (value !== null && typeof value === 'object') {
            form.set(key, 'o');
            for (const [name, item] of Object.entries(value)) append(key + '.' + name, item);
        } else if (typeof value === 'string') form.set(key, 's' + value);
        else if (typeof value === 'number') form.set(key, 'n' + value);
        else if (typeof value === 'boolean') form.set(key, value ? 't' : 'f');
        else throw new Error('草稿字段格式无效。');
    };
    append('draft', metadata);
    return form;
}

export function readDraftFields(text) {
    const values = new Map();
    for (const [path, data] of new URLSearchParams(text)) {
        const keys = path.split('.');
        const name = keys.pop();
        const parent = values.get(keys.join('.'));
        if (keys.length > 5 || values.has(path) || !/^[a-z_0-9]+$/i.test(name)
            || (path !== 'draft' && (!parent || typeof parent !== 'object'))
            || (Array.isArray(parent) && name !== String(parent.length))) throw new Error('草稿字段层级无效。');
        let value;
        if (data === 'a') value = [];
        else if (data === 'o') value = Object.create(null);
        else if (data === 't' || data === 'f') value = data === 't';
        else if (data[0] === 's') value = data.slice(1);
        else if (/^n\d{1,6}$/.test(data)) value = Number(data.slice(1));
        else throw new Error('草稿字段值无效。');
        if (parent) parent[name] = value;
        values.set(path, value);
    }
    return values.get('draft');
}

function draftEntries(value, editContext = {}) {
    const draft = readDraft(value);
    const uploads = readUploads(draft.uploads);
    const entries = [];
    const packageUploads = uploads.map((media, index) => {
        const stem = pinyinSlug(media.name.replace(/\.[^.]*$/, ''), `${media.kind}-${String(index + 1).padStart(3, '0')}`, { keepPlaceSuffix: true });
        const file = `media/${String(index + 1).padStart(3, '0')}-${stem}.${media.extension}`;
        entries.push({ name: file, data: media.data instanceof ByteSource ? media.data : mediaBytes(media.data) });
        return { id: media.id, name: media.name, kind: media.kind, file };
    });
    const metadata = {
        format: DRAFT_FORMAT,
        requestId: draft.requestId,
        input: { ...draft.input, body: undefined },
        ...(draft.mediaOrder ? { mediaOrder: draft.mediaOrder } : {}),
        uploads: packageUploads,
        ...(editContext.originalDescMd ? {
            originalDescMd: editContext.originalDescMd,
            expected: editContext.expected && { record: editContext.expected.record },
            syncMediaFiles: editContext.syncMediaFiles
        } : {})
    };
    if (editContext.expected?.markdown !== undefined) entries.push({ name: 'expected.md', data: editContext.expected.markdown });
    return [{ name: 'draft.form', data: formFields(metadata).toString() }, { name: 'draft.md', data: draft.input.body }, ...entries];
}

export function createDraftBlob(value, editContext = {}, onProgress) {
    return createZipBlob(draftEntries(value, editContext), onProgress);
}

export async function readRecordSource(value, { verifyMedia = false, onProgress = () => {} } = {}) {
    if ((value.size ?? value.byteLength) > MAXIMUM_RECORD_ARCHIVE_BYTES) throw new Error('草稿 ZIP 超过大小上限。');
    const entries = await readZipSource(value);
    for (const entry of entries) {
        if (['draft.form', 'draft.md', 'expected.md'].includes(entry.name)) entry.data = await readSourceText(entry.data);
        else entry.data.head = await entry.data.read(0, Math.min(16386, entry.data.size));
    }
    const result = recordFromEntries(entries);
    if (verifyMedia) {
        let processed = 0;
        const total = result.draft.uploads.reduce((sum, media) => sum + media.data.size, 0);
        for (const media of result.draft.uploads) {
            for await (const chunk of media.data.chunks()) {
                processed += chunk.length;
                onProgress(processed, total);
            }
            media.data.cachedCrc = media.data.checksum;
        }
    }
    return result;
}

function recordFromEntries(entries) {
    const files = new Map(entries.map(entry => [entry.name, entry.data]));
    if (!files.has('draft.form') || !files.has('draft.md')) throw new Error('缺少草稿表单或正文。');
    const metadata = readDraftFields(decoder.decode(files.get('draft.form')));
    if (metadata?.format !== DRAFT_FORMAT || !metadata.input || !Array.isArray(metadata.uploads)) {
        throw new Error('请选择由本应用导出的 ZIP 草稿。');
    }
    const usedFiles = new Set(['draft.form','draft.md']);
    const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    metadata.input.body = body.decode(files.get('draft.md'));
    if (metadata.expected && files.has('expected.md')) {
        metadata.expected.markdown = body.decode(files.get('expected.md'));
        usedFiles.add('expected.md');
    }
    const uploads = metadata.uploads.map(media => {
        if (!media || typeof media.id !== 'string' || typeof media.name !== 'string' || typeof media.file !== 'string'
            || !/^media\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(media.file) || usedFiles.has(media.file)) {
            throw new Error('草稿中的媒体清单无效。');
        }
        const data = files.get(media.file);
        if (!data) throw new Error(`草稿缺少媒体文件：${media.file}`);
        usedFiles.add(media.file);
        return { id: media.id, name: media.name, data };
    });
    if (files.size !== usedFiles.size) throw new Error('草稿压缩包包含未在清单中声明的文件。');
    return {
        draft: readDraft({ format: DRAFT_FORMAT, requestId: metadata.requestId, input: metadata.input, uploads, mediaOrder: metadata.mediaOrder }),
        originalDescMd: metadata.originalDescMd,
        expected: metadata.expected && { ...metadata.expected },
        syncMediaFiles: metadata.syncMediaFiles
    };
}
