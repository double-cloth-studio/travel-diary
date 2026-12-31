const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const MAXIMUM_PREVIEW_BYTES = 2 * 1024 * 1024;
const MAXIMUM_METADATA_BYTES = 4096;

function sha256(value) {
    return createHash('sha256').update(value).digest('hex');
}

function failure(status, message) {
    return Object.assign(new Error(message), { status });
}

function sourceForPreview(urlPath) {
    if (urlPath === '/.cache/media-previews/profile/profile-picture.png.jpg') return 'data/profile/profile-picture.png';
    const match = /^\/\.cache\/media-previews\/(photos|videos)\/(.+)\.jpg$/.exec(urlPath);
    if (!match || !/\.(jpe?g|png|gif|webp|mp4|m4v|mov|webm|ogv|ogg)$/i.test(match[2])) return null;
    const source = `data/${match[1]}/${match[2]}`;
    if (/[\u0000-\u001f\u007f\\:]/.test(source)
        || !source.split('/').every(part => part && !part.startsWith('.') && !/[. ]$/.test(part))) return null;
    return source;
}

// 逐级检查目录，不允许通过符号链接或 junction 读取、写入项目外文件。
async function safePath(root, relative, createParents = false) {
    const parts = relative.split('/');
    let current = root;
    let stat;
    for (let index = 0; index < parts.length; index += 1) {
        current = path.join(current, parts[index]);
        const isParent = index < parts.length - 1;
        if (createParents && isParent) await fs.mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error; });
        try { stat = await fs.lstat(current); }
        catch (error) {
            if (createParents && !isParent && error.code === 'ENOENT') return { file: current };
            throw error;
        }
        if (stat.isSymbolicLink() || (isParent ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) {
            throw failure(403, '媒体路径必须是站点内的独立普通文件。');
        }
    }
    return { file: current, stat };
}

function fingerprint(stat) {
    return `canvas-640-v1:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

function isPreviewJpeg(image) {
    if (!Buffer.isBuffer(image) || image.length > MAXIMUM_PREVIEW_BYTES
        || image[0] !== 0xff || image[1] !== 0xd8
        || image.at(-2) !== 0xff || image.at(-1) !== 0xd9) return false;
    let offset = 2;
    while (offset + 4 < image.length) {
        if (image[offset++] !== 0xff) return false;
        const marker = image[offset++];
        const length = image.readUInt16BE(offset);
        if (length < 2 || offset + length > image.length) return false;
        if (marker === 0xc0 || marker === 0xc2) {
            if (length < 8) return false;
            const height = image.readUInt16BE(offset + 3);
            const width = image.readUInt16BE(offset + 5);
            return width > 0 && height > 0 && width <= 640 && height <= 640;
        }
        if (marker === 0xda) return false;
        offset += length;
    }
    return false;
}

async function readPreview(root, urlPath, signature) {
    try {
        const metadata = await safePath(root, `${urlPath.slice(1)}.json`);
        if (metadata.stat.size > MAXIMUM_METADATA_BYTES) return null;
        const [text, destination] = await Promise.all([
            fs.readFile(metadata.file, 'utf8'),
            safePath(root, urlPath.slice(1))
        ]);
        const saved = JSON.parse(text);
        if (saved?.signature !== signature) return null;
        if (destination.stat.size > MAXIMUM_PREVIEW_BYTES) return null;
        const image = await fs.readFile(destination.file);
        // 兼容旧缓存。新缓存用摘要辨别跨进程写入交错或只损坏了压缩数据的 JPEG。
        if (isPreviewJpeg(image) && (saved.sha256 === undefined || saved.sha256 === sha256(image))) return image;
    } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    return null;
}

function createMediaPreviewStore(root) {
    const reads = new Map();
    const writes = new Map();
    async function locate(urlPath) {
        const relativeSource = sourceForPreview(urlPath);
        if (!relativeSource) throw failure(400, '无效的媒体预览路径。');
        const { stat } = await safePath(root, relativeSource);
        const signature = fingerprint(stat);
        return { signature, etag: `"${sha256(relativeSource + signature)}"` };
    }

    async function writePreview(urlPath, image, expectedEtag) {
        const { signature, etag } = await locate(urlPath);
        const destination = await safePath(root, urlPath.slice(1), true);
        if (expectedEtag !== etag) throw failure(409, '媒体已更新，请重新生成预览。');
        const metadata = await safePath(root, `${urlPath.slice(1)}.json`, true);
        const suffix = `.${randomBytes(8).toString('hex')}.tmp`;
        const temporary = destination.file + suffix;
        const temporaryMetadata = metadata.file + suffix;
        try {
            await fs.writeFile(temporary, image, { flag: 'wx' });
            await fs.writeFile(temporaryMetadata, JSON.stringify({ signature, sha256: sha256(image) }), { flag: 'wx' });
            if ((await locate(urlPath)).etag !== etag) throw failure(409, '媒体已更新，请重试。');
            await fs.rename(temporary, destination.file);
            await fs.rename(temporaryMetadata, metadata.file);
            reads.delete(urlPath);
        } finally {
            await fs.unlink(temporary).catch(() => {});
            await fs.unlink(temporaryMetadata).catch(() => {});
        }
    }

    return {
      async get(urlPath) {
        const { signature, etag } = await locate(urlPath);
        // 每个请求独立校验源文件，只合并同一版本正在进行的缓存读取。
        let entry = reads.get(urlPath);
        if (entry?.etag !== etag) {
            const task = readPreview(root, urlPath, signature).finally(() => {
                if (reads.get(urlPath)?.task === task) reads.delete(urlPath);
            });
            entry = { etag, task };
            reads.set(urlPath, entry);
        }
        return { image: await entry.task, etag };
      },
      async put(urlPath, image, expectedEtag) {
        if (!isPreviewJpeg(image)) throw failure(422, '预览必须为最长边不超过 640px 的 JPEG。');
        let previous;
        while ((previous = writes.get(urlPath))) {
            // 同一版本共享写入结果，新版本等待旧任务释放目标文件后独立写入。
            if (previous.etag === expectedEtag) await previous.task;
            else await previous.task.catch(() => {});
            if ((await locate(urlPath)).etag !== expectedEtag) throw failure(409, '媒体已更新，请重新生成预览。');
            if (previous.etag === expectedEtag) return;
        }
        if (writes.size >= 16) throw failure(503, '媒体预览繁忙，请稍后重试。');
        const task = writePreview(urlPath, image, expectedEtag);
        writes.set(urlPath, { task, etag: expectedEtag });
        try { await task; } finally { writes.delete(urlPath); }
      }
    };
}

module.exports = { createMediaPreviewStore, sourceForPreview, isPreviewJpeg, MAXIMUM_PREVIEW_BYTES };
