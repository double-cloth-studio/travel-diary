const { normalizeAllowedOrigins } = require('./deployment-config.js');
const { createWriterAuth, isValidHostHeader, isWriterRequestAllowed } = require('./writer-auth.js');
const { handleDataRequest } = require('./data-api.js');
const { receiveArchive } = require('./file-stream.js');
const { hasMediaType, declaredBodyLength, readBody, readJsonBody } = require('./http-body.js');
const { archiveFailure } = require('./data-error.js');
const { saveProfile, saveRecord, updateRecord, deleteRecord } = require('./record-write.js');

// 保留旧版 JSON 写入兼容；新版媒体通过二进制 ZIP 提交。
const MAXIMUM_RECORD_BYTES = 768 * 1024 * 1024;
const MAXIMUM_PROFILE_BYTES = 8 * 1024 * 1024;

function createRecordApi(root, options = {}) {
    const checkAccess = createWriterAuth(root, options);
    return async (req, res) => {
        const send = (status, value, headers = {}) => {
            res.writeHead(status, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'Referrer-Policy': 'no-referrer',
                'X-Frame-Options': 'DENY',
                ...(status === 413 ? { Connection: 'close' } : {}),
                ...headers
            });
            res.end(JSON.stringify(value));
        };
        const requestUrl = new URL(req.url, 'http://localhost');
        const requestPath = requestUrl.pathname;
        const access = await checkAccess(req, requestPath, send);
        if (!access) return;
        if (requestPath === '/api/travel-data') return handleDataRequest(root, req, res, requestUrl, send, access);
        const { authorize } = access;
        if (requestPath === '/api/travel-profile') {
            if (req.method !== 'PUT') {
                send(405, { error: '个人资料接口仅支持更新操作。' }, { Allow: 'PUT' });
                return;
            }
            if (!hasMediaType(req, 'application/json')) {
                send(415, { error: '个人资料更新请求必须使用 application/json。' });
                return;
            }
            try {
                const payload = await readJsonBody(req, MAXIMUM_PROFILE_BYTES);
                const result = await saveProfile(root, payload, authorize);
                send(200, { saved: true, ...result });
            } catch (error) {
                send(error.status || 500, {
                    error: error.status < 500 ? error.message : '个人资料保存失败，请检查数据目录权限和磁盘空间。',
                    ...(error.code ? { code: error.code } : {})
                });
            }
            return;
        }
        if (requestPath !== '/api/travel-records') {
            send(404, { error: '未找到此管理接口。' });
            return;
        }
        if (!['POST', 'PUT', 'DELETE'].includes(req.method)) {
            send(405, { error: '不支持该请求方法。' }, { Allow: 'GET, POST, PUT, DELETE' });
            return;
        }
        const isArchive = req.method !== 'DELETE' && hasMediaType(req, 'application/zip');
        if (!isArchive && !hasMediaType(req, 'application/json')) {
            send(415, { error: '写入请求必须使用 application/json 或 application/zip；删除请求使用 application/json。' });
            return;
        }
        let receivedArchive;
        try {
            let payload;
            if (isArchive) {
                const { MAXIMUM_RECORD_ARCHIVE_BYTES } = await import('./file-limits.mjs');
                declaredBodyLength(req, MAXIMUM_RECORD_ARCHIVE_BYTES);
                receivedArchive = await receiveArchive(root, req, MAXIMUM_RECORD_ARCHIVE_BYTES);
                const { readRecordSource } = await import('./draft-archive.mjs');
                try {
                    const request = await readRecordSource(receivedArchive.source);
                    payload = req.method === 'PUT' ? request : request.draft;
                } catch (error) {
                    throw archiveFailure(error);
                }
            } else {
                payload = await readJsonBody(req, MAXIMUM_RECORD_BYTES);
            }
            if (req.method === 'PUT') {
                const result = await updateRecord(root, payload, authorize, req.headers['x-travel-media-confirmation']);
                send(200, { saved: true, updated: true, ...result });
                return;
            }
            if (req.method === 'DELETE') {
                const result = await deleteRecord(root, payload, authorize);
                send(200, { deleted: true, ...result });
                return;
            }
            const result = await saveRecord(root, payload, authorize, req.headers['x-travel-media-confirmation']);
            send(result.alreadySaved ? 200 : 201, { saved: true, ...result });
        } catch (error) {
            send(error.status || 500, {
                error: error.status < 500 ? error.message : '文件保存失败，请检查数据文件格式及目录写入权限。草稿仍保留，可下载后重试。',
                ...(error.code ? { code: error.code } : {}),
                ...(error.code === 'MEDIA_DUPLICATE_WARNING' ? { duplicates: error.duplicates, confirmation: error.confirmation } : {})
            });
        } finally {
            if (receivedArchive) await receivedArchive.cleanup();
        }
    };
}

module.exports = {
    createRecordApi, readBody, isValidHostHeader, isWriterRequestAllowed,
    normalizeAllowedOrigins
};
