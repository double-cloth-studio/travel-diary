const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { ByteSource, ZIP_CHUNK_BYTES, updateCrc, sourceOf } = require('./zip-stream.mjs');
const { failure } = require('./data-error.js');

function fileVersion(stat) {
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.birthtimeNs].join(':');
}

async function fileSource(file, knownStat, { verifyVersion = false } = {}) {
    const stat = knownStat ?? await fsp.stat(file, { bigint: true });
    const size = Number(stat.size);
    const source = new ByteSource(size, async (offset, length) => {
        const handle = await fsp.open(file, 'r');
        try {
            const bytes = Buffer.alloc(length);
            let read = 0;
            while (read < length) {
                const result = await handle.read(bytes, read, length - read, offset + read);
                if (!result.bytesRead) throw new Error('文件读取不完整。');
                read += result.bytesRead;
            }
            return bytes;
        } finally { await handle.close(); }
    });
    source.fileVersion = fileVersion(stat);
    source.slice = (offset, length) => {
        const part = ByteSource.prototype.slice.call(source, offset, length);
        part.chunks = () => chunks(part, offset);
        return part;
    };
    async function* chunks(part, offset, fd) {
        let crc = 0xffffffff;
        if (part.size) {
            const stream = fs.createReadStream(file, { fd, autoClose: !fd,
                start: offset, end: offset + part.size - 1, highWaterMark: ZIP_CHUNK_BYTES });
            let bytesRead = 0;
            for await (const bytes of stream) {
                bytesRead += bytes.length;
                if (part.checksum !== undefined) crc = updateCrc(crc, bytes);
                yield bytes;
            }
            if (bytesRead !== part.size) throw new Error('文件读取不完整。');
        }
        if (part.checksum !== undefined && ((crc ^ 0xffffffff) >>> 0) !== part.checksum) throw Object.assign(new Error('ZIP 文件校验失败。'), { status: 400 });
    }
    // 归档可能在预检很久之后才传到此项。读前、读后都从实际传输的句柄核对版本。
    async function* verifiedChunks() {
        const check = current => {
            if (!current.isFile() || current.nlink !== 1n || fileVersion(current) !== source.fileVersion) {
                throw failure(409, '归档期间文件已变化，请重新备份。');
            }
        };
        const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
        try {
            check(await handle.stat({ bigint: true }));
            yield* chunks(source, 0, handle);
            check(await handle.stat({ bigint: true }));
        } finally { await handle.close(); }
    }
    source.chunks = verifyVersion ? verifiedChunks : () => chunks(source, 0);
    return source;
}

async function writeSource(file, source) {
    source = sourceOf(source);
    await pipeline(Readable.from(source.chunks()), fs.createWriteStream(file, { flags: 'wx' }));
}

// 请求先落到项目内独占临时文件；成功、校验失败与断线都由调用方清理。
async function receiveArchive(root, request, maximumBytes, { idleTimeout = 2 * 60 * 1000 } = {}) {
    const file = path.join(root, `.travel-upload-${randomBytes(16).toString('hex')}.tmp`);
    const handle = await fsp.open(file, 'wx', 0o600);
    let bytes = 0;
    const limiter = new Transform({
        transform(chunk, encoding, callback) {
            bytes += chunk.length;
            callback(bytes > maximumBytes ? Object.assign(new Error('请求内容过大。'), { status: 413 }) : null, chunk);
        }
    });
    const onTimeout = () => request.destroy(Object.assign(new Error('上传长时间没有数据，已中止并清理临时文件。'), { status: 408 }));
    try {
        request.setTimeout?.(idleTimeout, onTimeout);
        // 不把 IncomingMessage 放入 pipeline，超限时仍可返回明确的 413。
        const input = Readable.from(request.iterator({ destroyOnReturn: false }));
        await pipeline(input, limiter, handle.createWriteStream());
        await handle.close();
        return { file, source: await fileSource(file), cleanup: () => fsp.unlink(file).catch(() => {}) };
    } catch (error) {
        await handle.close().catch(() => {});
        await fsp.unlink(file).catch(() => {});
        throw error;
    } finally {
        request.removeListener('timeout', onTimeout);
        // 只限制接收阶段，避免大备份校验或后续 keep-alive 请求继承该限制。
        request.setTimeout?.(0);
    }
}

module.exports = { fileVersion, fileSource, writeSource, receiveArchive };
