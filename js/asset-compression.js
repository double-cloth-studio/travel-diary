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

function sameSource(current, stats) {
  return current.isFile() && current.dev === stats.dev && current.ino === stats.ino
    && current.size === stats.size && current.mtimeMs === stats.mtimeMs && current.ctimeMs === stats.ctimeMs;
}

// undefined 表示文件已改变，调用方应重新校验。null 表示这个版本用原始内容更小。
async function compress(file, stats) {
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!sameSource(await handle.stat(), stats)) return;
    const buffer = Buffer.alloc(stats.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) return;
      offset += bytesRead;
    }
    if (!sameSource(await handle.stat(), stats)) return;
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
    if (cache.has(etag)) {
      const hit = cache.get(etag);
      cache.delete(etag);
      cache.set(etag, hit);
      return hit;
    }
    if (pending.has(etag)) return pending.get(etag);
    if (pending.size >= MAX_PENDING) return null;
    const task = compress(file, stats).then(data => {
      if (data === undefined) return;
      // 无压缩收益也记一次，受相同的条目上限和最近使用顺序约束。
      const size = data?.length ?? 0;
      while (bytes + size > MAX_CACHE_BYTES || cache.size >= 128) {
        const oldest = cache.keys().next().value;
        bytes -= cache.get(oldest)?.length ?? 0;
        cache.delete(oldest);
      }
      cache.set(etag, data);
      bytes += size;
      return data;
    }).finally(() => pending.delete(etag));
    pending.set(etag, task);
    return task;
  };
}

module.exports = { compressible, acceptsGzip, createCompressionCache };
