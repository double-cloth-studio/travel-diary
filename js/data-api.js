const { randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const fs = require('node:fs/promises');
const path = require('node:path');
const { receiveArchive } = require('./file-stream.js');
const { hasMediaType, declaredBodyLength, readJsonBody } = require('./http-body.js');
const { parseByteRange, guessContentType } = require('./http-response.js');
const { MAXIMUM_LOGIN_BYTES } = require('./writer-auth.js');
const { failure } = require('./data-error.js');
const { acquireDataLock } = require('./data-lock.js');
const { clearTravelData, exportDataArchive, importDataArchive } = require('./data-archive.js');
const { validateAuthConfig, verifyBackupAccess, verifyPassword } = require('./auth.js');

const SESSION_HISTORY_LIMIT = 8;
const MAXIMUM_ACTION_BYTES = 4 * 1024 * 1024;
const DATA_METHODS = new Map([
    [null, ['GET', 'HEAD', 'POST', 'DELETE']],
    ['inventory', ['GET']], ['recycle-file', ['GET']],
    ['recycle-bin', ['GET', 'POST']], ['media-health', ['GET', 'POST']],
    ['select', ['POST']], ['preview', ['POST']], ['plan', ['POST']],
    ['verify-backup', ['POST']], ['merge', ['POST']]
]);

async function handleDataRequest(root, req, res, requestUrl, send, access) {
    const { session, authorize, authConfig, writeMode, importLimit, clearSessions } = access;
    const params = requestUrl.searchParams;
    const mode = params.get('mode');
    if (!session && !(req.method === 'GET' && mode === 'inventory')) {
        return send(401, { error: '登录会话已失效，请重新输入访问密码。', code: 'AUTH_REQUIRED' });
    }
    // 全量导入和清空只接受无歧义的目标，不能把拼写错误的部分操作降级为整站操作。
    const methods = DATA_METHODS.get(mode);
    const download = mode === null && ['GET', 'HEAD'].includes(req.method);
    if (!methods || params.getAll('mode').length > 1
        || (mode === null && !download && params.size)
        || (download && [...params.keys()].some(key => key !== 'selection' || params.getAll(key).length > 1))
        || (!download && params.has('selection'))) {
        return send(400, { error: '数据操作类型或参数无效，请核对后重试。', code: 'DATA_MODE_INVALID' });
    }
    if (!methods.includes(req.method)) {
        return send(405, { error: '当前数据操作不支持该请求方法。', code: 'DATA_METHOD_INVALID' }, { Allow: methods.join(', ') });
    }
    let finishImport;
    try {
        if (req.method === 'GET' && mode === 'recycle-file') {
            return await sendRecycleFile(root, req, res, params);
        }
        if (req.method === 'GET' && ['inventory', 'media-health', 'recycle-bin'].includes(mode)) {
            const release = await acquireDataLock(root);
            const controller = new AbortController();
            const onClose = () => controller.abort(new Error('记录检查连接已关闭。'));
            res.once('close', onClose);
            if (res.destroyed) onClose();
            let result;
            try {
                if (mode === 'recycle-bin') result = await require('./recycle-bin.js').readRecycleBin(root);
                else if (mode === 'media-health') result = await require('./media-health.js').scanMedia(root);
                else {
                    const { inventory, readBackupState } = require('./record-inventory.js');
                    const backup = await readBackupState(root);
                    const backedUp = params.get('scope') === 'changes' ? backup.records : undefined;
                    result = { ...await inventory(root, { backedUp, signal: controller.signal }), backup };
                }
            } finally { res.removeListener('close', onClose); await release(); }
            send(200, result);
            return;
        }
        if (req.method === 'POST' && ['media-health', 'recycle-bin'].includes(mode)) {
            if (!hasMediaType(req, 'application/json')) throw failure(415, '此操作必须使用 application/json。');
            const payload = await readJsonBody(req, MAXIMUM_ACTION_BYTES);
            await authorize();
            if (mode === 'recycle-bin') send(200, await require('./recycle-bin.js').manageRecycleBin(root, payload, authorize));
            else send(200, await require('./media-health.js').manageMedia(root, payload, authorize));
            return;
        }
        if (mode === 'preview') {
            if (!hasMediaType(req, 'application/vnd.sqlite3')) throw failure(415, '预览需要 SQLite 数据库。');
            const { inspectDatabase, MAX_DATABASE_BYTES } = require('./archive-database.js');
            const type = params.get('type');
            if (!['full','selection'].includes(type)) throw failure(400, '请选择正确的备份类型。');
            declaredBodyLength(req, MAX_DATABASE_BYTES);
            const upload = await receiveArchive(root, req, MAX_DATABASE_BYTES);
            try {
                await authorize();
                const { records } = inspectDatabase(upload.file, type);
                await require('./data-archive.js').validateImportedRecords(records);
                send(200, { records });
            } finally { await upload.cleanup(); }
            return;
        }
        if (mode === 'plan') {
            if (!hasMediaType(req, 'application/json')) throw failure(415, '导入选择必须使用 application/json。');
            const plan = await readJsonBody(req, MAXIMUM_ACTION_BYTES);
            await authorize();
            const paths = Object.keys(plan || {});
            if (typeof plan !== 'object' || Array.isArray(plan) || !paths.length || paths.length > require('./file-limits.mjs').MAXIMUM_RECORDS
                || paths.some(name => !name.startsWith('data/travel-diary/') || name.length > 200
                    || (plan[name] !== null && (typeof plan[name] !== 'string' || !/^[a-f0-9]{64}$/.test(plan[name]))))) {
                throw failure(400, '记录差异预览清单无效。');
            }
            const id = randomBytes(16).toString('hex');
            session.mergePlan = { id, plan };
            send(200, { id });
            return;
        }
        if (req.method === 'POST' && mode === 'select') {
            if (!hasMediaType(req, 'application/json')) throw failure(415, '记录选择必须使用 application/json。');
            const payload = await readJsonBody(req, MAXIMUM_ACTION_BYTES);
            await authorize();
            const paths = payload?.paths;
            const { selectBackupRecords } = await import('./record-backup.mjs');
            try { selectBackupRecords(Array.isArray(paths) ? paths.map(desc_md => ({ desc_md })) : null, paths); }
            catch (error) { throw failure(400, error.message); }
            session.recordExports ||= new Map();
            if (session.recordExports.size >= SESSION_HISTORY_LIMIT) session.recordExports.delete(session.recordExports.keys().next().value);
            const selection = randomBytes(16).toString('hex');
            session.recordExports.set(selection, paths);
            send(200, { selection });
            return;
        }
        if (req.method === 'GET' || req.method === 'HEAD') {
            return await sendBackup(root, req, res, params, session);
        }
        const passwordCheck = mode === 'verify-backup';
        if (req.method === 'POST' && passwordCheck && !hasMediaType(req, 'application/json')) {
            throw failure(415, '备份密码预校验必须使用 application/json。');
        }
        if (req.method === 'POST' && (passwordCheck || hasMediaType(req, 'application/zip'))) {
            const { MAXIMUM_ARCHIVE_BYTES } = await import('./file-limits.mjs');
            declaredBodyLength(req, passwordCheck ? MAXIMUM_LOGIN_BYTES : MAXIMUM_ARCHIVE_BYTES);
            // 导入失败独立限速，避免重新登录清除备份密码的失败计数。
            finishImport = importLimit.reserve();
            const currentPassword = req.headers['x-travel-current-password'];
            if (currentPassword !== undefined && !await verifyPassword(authConfig, currentPassword)) {
                throw failure(403, '此网站的访问密码不正确，请重新开始导入。', 'CURRENT_PASSWORD_INVALID');
            }
            if (passwordCheck) {
                const payload = await readJsonBody(req, MAXIMUM_LOGIN_BYTES);
                let backupConfig;
                try { backupConfig = validateAuthConfig(payload?.auth, { requireProduction: writeMode === 'remote' }); }
                catch (error) { throw failure(400, '备份中的认证配置无效。', error.code); }
                if (!await verifyBackupAccess(backupConfig, req.headers['x-travel-backup-password'], authConfig)) {
                    throw failure(403, '密码不正确，请输入导出这份备份时使用的访问密码。', 'BACKUP_PASSWORD_INVALID');
                }
                await authorize();
                // 预校验的配置由客户端提供，成功不能清除真正导入的失败计数。
                finishImport('error');
                finishImport = null;
                send(200, { verified: true });
                return;
            }
            const id = req.headers['x-travel-merge-plan'];
            const checkPlan = () => {
                if (id !== undefined && (mode !== 'merge' || session.mergePlan?.id !== id)) {
                    throw failure(409, '导入选择已过期，请重新预览。');
                }
            };
            checkPlan();
            const plan = id === undefined ? undefined : session.mergePlan.plan;
            const archive = await receiveArchive(root, req, MAXIMUM_ARCHIVE_BYTES);
            let result;
            try {
                result = await importDataArchive(root, archive.source, {
                    requireProductionAuth: writeMode === 'remote',
                    backupPassword: req.headers['x-travel-backup-password'],
                    authenticatedAuthConfig: authConfig,
                    mergeRecords: mode === 'merge', plan,
                    async authorize() {
                        await authorize();
                        checkPlan();
                    }
                });
            } finally { await archive.cleanup(); }
            if (id && session.mergePlan?.id === id) delete session.mergePlan;
            if (!result.merged) clearSessions();
            finishImport('success');
            finishImport = null;
            send(200, { imported: true, ...result });
            return;
        }
        if (req.method === 'DELETE') {
            const result = await clearTravelData(root, authorize);
            send(200, { cleared: true, ...result });
            return;
        }
        if (req.method === 'POST') {
            send(415, { error: '全部数据导入必须使用 ZIP 文件。' });
            return;
        }
    } catch (error) {
        if (finishImport) {
            finishImport(['CURRENT_PASSWORD_INVALID', 'BACKUP_PASSWORD_INVALID'].includes(error.code) ? 'failure' : 'error');
        }
        if (res.headersSent) { res.destroy(error); return; }
        send(error.status || 500, {
            error: error.status < 500 ? error.message : '全部数据操作失败，请检查目录权限、磁盘空间和备份文件。',
            ...(error.code ? { code: error.code } : {}),
            ...(error.retryAfter ? { retryAfter: error.retryAfter } : {})
        }, error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {});
    }
}

async function sendRecycleFile(root, req, res, params) {
    const name = params.get('path');
    const file = await require('./recycle-bin.js').recycleFile(root, params.get('id'), name);
    const extension = path.extname(name).toLowerCase();
    const type = ['.md', '.txt'].includes(extension) ? 'text/plain; charset=utf-8'
        : /^\.(?:png|jpe?g|webp|gif|avif|heic|heif|bmp|mp4|webm|mov|m4v|ogv|ogg)$/.test(extension) && guessContentType(name);
    if (!type) throw failure(415, '此文件不支持预览。');
    const handle = await fs.open(file, 'r');
    try {
        const stat = await handle.stat();
        const range = req.headers.range ? parseByteRange(req.headers.range, stat.size) : null;
        if (req.headers.range && !range) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return; }
        res.writeHead(range ? 206 : 200, { 'Content-Type': type, 'Content-Length': range ? range.end - range.start + 1 : stat.size,
            'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox", ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}` } : {}) });
        await pipeline(handle.createReadStream({ autoClose: false, ...(range || {}) }), res);
    } finally { await handle.close(); }
}

async function sendBackup(root, req, res, params, session) {
    const selection = params.get('selection');
    const paths = selection === null ? null : session.recordExports?.get(selection);
    if (paths === undefined) throw failure(400, '记录选择已失效，请重新选择后导出。');
    const controller = new AbortController();
    const onClose = () => controller.abort(new Error('备份下载连接已关闭。'));
    res.once('close', onClose);
    if (res.destroyed) onClose();
    let archive;
    let releaseArchive;
    try {
        archive = await exportDataArchive(root, paths, { signal: controller.signal });
        releaseArchive = archive.release;
        if (req.method === 'HEAD') {
            // 预检返回后浏览器会立即发起 GET，先完成解锁再返回响应。
            await releaseArchive();
            releaseArchive = undefined;
        }
        const today = new Date().toISOString().slice(0, 10);
        res.writeHead(200, {
            'Content-Type': 'application/zip',
            'Content-Length': archive.size,
            'Content-Disposition': `attachment; filename="travel-diary-${paths ? 'records' : 'data'}-${today}.zip"`,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
        });
        if (req.method === 'HEAD') res.end();
        else {
            const onTimeout = () => res.destroy(new Error('备份下载长时间没有传输进展。'));
            res.setTimeout(2 * 60 * 1000, onTimeout);
            try { await pipeline(Readable.from(archive.stream), res); }
            finally { res.removeListener('timeout', onTimeout); res.setTimeout(0); }
            // 客户端收完 ZIP 后可以立即发起下一次操作，基准落盘和释放锁共同构成提交边界。
            session.pendingWrite = require('./record-inventory.js').rememberBackup(root, archive.snapshot, archive)
                .finally(releaseArchive);
            releaseArchive = undefined;
            try { await session.pendingWrite; }
            finally { delete session.pendingWrite; }
        }
    } finally { res.removeListener('close', onClose); await releaseArchive?.(); }
}

module.exports = { handleDataRequest };
