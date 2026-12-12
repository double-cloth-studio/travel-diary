const { failure } = require('./data-error.js');

function hasMediaType(request, expected) {
    const value = request.headers['content-type'];
    return typeof value === 'string' && value.split(';', 1)[0].trim().toLowerCase() === expected;
}

function declaredBodyLength(request, maximumBytes) {
    const value = request.headers['content-length'];
    if (value === undefined) return;
    if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)$/.test(value)) {
        throw failure(400, '请求 Content-Length 无效。');
    }
    if (Number(value) > maximumBytes) throw failure(413, '请求内容过大。');
}

async function readBody(request, maximumBytes, { idleTimeout = 2 * 60 * 1000 } = {}) {
    declaredBodyLength(request, maximumBytes);
    const chunks = [];
    let bytes = 0;
    const onTimeout = () => request.destroy(failure(408, '接收请求正文超时。'));
    try {
        request.setTimeout?.(idleTimeout, onTimeout);
        // 超限时保留连接，交由 API 返回 413 后关闭，避免客户端只收到连接重置。
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
            bytes += chunk.length;
            if (bytes > maximumBytes) throw failure(413, '请求内容过大。');
            chunks.push(chunk);
        }
    } finally {
        request.removeListener('timeout', onTimeout);
        request.setTimeout?.(0);
    }
    return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, bytes);
}

async function readJsonBody(request, maximumBytes) {
    const body = await readBody(request, Math.min(maximumBytes, require('node:buffer').constants.MAX_STRING_LENGTH));
    try {
        // 替换非法字节会悄悄改写正文或路径。损坏的请求必须在写入前整体拒绝。
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    } catch {
        throw failure(400, '请求 JSON 格式无效。');
    }
}

module.exports = { hasMediaType, declaredBodyLength, readBody, readJsonBody };
