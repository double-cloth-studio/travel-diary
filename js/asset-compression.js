const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { promisify } = require('node:util');
const gzip = promisify(require('node:zlib').gzip);

const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_PENDING = 8;

function compressible(file, size) {
  return size >= 1024 && size <= MAX_SOURCE_BYTES && /\.(?:m?js|css|json|svg)$/i.test(file);
}

function acceptsGzip(header = '') {
  // 浏览器可能显式禁用 gzip。未声明该编码时保留原有字节流。
  return header.split(',').some(value => {
    const match = /^gzip(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(value.trim());
    return match && (match[1] === undefined || Number(match[1]) > 0);
  });
}

async function compress(file, stats) {
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.dev !== stats.dev || current.ino !== stats.ino
        || current.size !== stats.size || current.mtimeMs !== stats.mtimeMs || current.ctimeMs !== stats.ctimeMs) return null;
    const buffer = Buffer.alloc(stats.size);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== stats.size) return null;
    const result = await gzip(buffer);
    return result.length < buffer.length ? result : null;
  } finally { await handle.close(); }
}

// 仅缓存公共文本，同一文件版本合并并发压缩。高负载直接沿用原始传输。
function createCompressionCache() {
  const pending = new Map();
  const cache = new Map();
  let bytes = 0;
  return async (file, stats, etag) => {
    if (cache.has(etag)) return cache.get(etag);
    if (pending.has(etag)) return pending.get(etag);
    if (pending.size >= MAX_PENDING) return null;
    const task = compress(file, stats).then(data => {
      if (!data) return null;
      while (bytes + data.length > MAX_CACHE_BYTES || cache.size >= 128) {
        const oldest = cache.keys().next().value;
        bytes -= cache.get(oldest).length;
        cache.delete(oldest);
      }
      cache.set(etag, data);
      bytes += data.length;
      return data;
    }).finally(() => pending.delete(etag));
    pending.set(etag, task);
    return task;
  };
}

module.exports = { compressible, acceptsGzip, createCompressionCache };
