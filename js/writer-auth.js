const { randomBytes, timingSafeEqual } = require('node:crypto');
const { normalizeBasePath, normalizeAllowedOrigins } = require('./deployment-config.js');
const { initializeAuthConfig, readAuthConfig, replaceAuthConfig, verifyPassword } = require('./auth.js');
const { hasMediaType, readJsonBody } = require('./http-body.js');
const { acquireDataLock } = require('./data-lock.js');
const { failure } = require('./data-error.js');
const { WRITER_SERVICE, WRITER_FEATURES } = require('./writer-protocol.mjs');

const LOGIN_FAILURE_WINDOW = 15 * 60 * 1000;
const MAXIMUM_LOGIN_FAILURES = 5;
const SESSION_LIFETIME = 8 * 60 * 60 * 1000;
const MAXIMUM_SESSIONS = 64;
const MAXIMUM_LOGIN_BYTES = 4096;
const FEATURES = Object.freeze(Object.fromEntries(WRITER_FEATURES.map(name => [name, true])));
const METHODS = Object.freeze(['POST', 'PUT', 'DELETE']);

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isValidHostHeader(host) {
    if (typeof host !== 'string' || !host || host !== host.trim() || host.length > 512) return false;
    try {
        const parsed = new URL(`http://${host}`);
        return Boolean(parsed.hostname)
            && !parsed.username
            && !parsed.password
            && parsed.pathname === '/'
            && !parsed.search
            && !parsed.hash;
    } catch {
        return false;
    }
}

function isWriterRequestAllowed(request, writeMode = 'local', allowedOrigins = []) {
    const host = request.host || '';
    if (writeMode === 'local') {
        const local = LOOPBACK_ADDRESSES.has(request.remoteAddress);
        const validHost = ['localhost', '127.0.0.1', '[::1]'].some(name =>
            host === `${name}:${request.localPort}` || (request.localPort === 80 && host === name));
        return local && validHost && (!request.origin || request.origin === new URL(`http://${host}`).origin);
    }
    if (writeMode !== 'remote' || !isValidHostHeader(host) || !allowedOrigins.length) return false;
    const matchingOrigins = allowedOrigins.filter(origin => new URL(origin).host === host);
    if (!matchingOrigins.length) return false;
    return !request.origin || matchingOrigins.includes(request.origin);
}

function equalCredential(actual, expected) {
    if (typeof actual !== 'string' || typeof expected !== 'string') return false;
    const actualBuffer = Buffer.from(actual);
    const expectedBuffer = Buffer.from(expected);
    return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

function readCookie(request, name) {
    const header = request.headers.cookie;
    if (typeof header !== 'string') return '';
    for (const part of header.split(';')) {
        const separator = part.indexOf('=');
        if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
        const value = part.slice(separator + 1).trim();
        return /^[a-f0-9]{64}$/.test(value) ? value : '';
    }
    return '';
}

// 登录和备份验证独立计数。长上传可能跨越失败窗口，进行中的请求始终占用一个名额。
function createAttemptLimit(message) {
    let active = 0;
    let failures = 0;
    let expiresAt = 0;
    function check() {
        const now = Date.now();
        if (now >= expiresAt) failures = 0;
        if (active + failures >= MAXIMUM_LOGIN_FAILURES) {
            const retryAfter = Math.max(1, Math.ceil((expiresAt - now) / 1000));
            throw Object.assign(failure(429, message, 'AUTH_RATE_LIMITED'), { retryAfter });
        }
    }
    function reserve() {
        check();
        active++;
        return outcome => {
            active--;
            if (outcome === 'success') failures = 0;
            if (outcome !== 'failure') return;
            const now = Date.now();
            if (now >= expiresAt || !failures) {
                failures = 0;
                expiresAt = now + LOGIN_FAILURE_WINDOW;
            }
            failures++;
        };
    }
    return { check, reserve, reset() { failures = 0; } };
}

function sendAuthError(send, error) {
    let status = error.status || 500;
    if (['PASSWORD_POLICY_INVALID', 'PASSWORD_TOO_WEAK'].includes(error.code)) status = 400;
    if (error.code === 'AUTH_SETUP_ALREADY_COMPLETE') status = 409;
    if (error.code === 'AUTH_NOT_PRODUCTION_READY' || error.code?.startsWith('AUTH_CONFIG_')) status = 503;
    send(status, {
        service: WRITER_SERVICE,
        error: status === 500 ? '认证服务暂时不可用，请检查目录权限和磁盘空间。' : error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.retryAfter ? { retryAfter: error.retryAfter } : {})
    }, error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {});
}

function createWriterAuth(root, options = {}) {
    const basePath = normalizeBasePath(options.basePath ?? '/');
    const cookiePath = `${basePath === '/' ? '' : basePath}/api`;
    const writeMode = options.writeMode || 'local';
    if (!['local', 'remote'].includes(writeMode)) throw new Error(`不支持的写入模式：${writeMode}`);
    const allowedOrigins = normalizeAllowedOrigins(options.allowedOrigins || []);
    if (writeMode === 'remote' && !allowedOrigins.length) {
        throw new Error('remote write mode 必须配置至少一个 --allowed-origin HTTPS 来源。');
    }
    const sessions = new Map();
    const secure = writeMode === 'remote';
    const loadConfig = () => readAuthConfig(root, { requireProduction: secure });
    const loginLimit = createAttemptLimit('登录失败次数过多，请稍后重试。');
    const importLimit = createAttemptLimit('导入密码验证失败次数过多，请稍后重试。');

    function currentSession(req, host, config) {
        const id = readCookie(req, 'travel_session');
        const session = id && sessions.get(id);
        if (!session || session.host !== host || session.expiresAt <= Date.now()) {
            if (id) sessions.delete(id);
            return null;
        }
        if (!equalCredential(config.hash, session.authRevision) || config.salt !== session.salt) {
            sessions.delete(id);
            return null;
        }
        return session;
    }

    function sessionCookie(id, secure, maxAge) {
        return `travel_session=${id}; Path=${cookiePath}; HttpOnly; SameSite=Strict${maxAge === undefined ? '' : `; Max-Age=${maxAge}`}; Priority=High${secure ? '; Secure' : ''}`;
    }


    function capability(session) {
        return {
            service: WRITER_SERVICE, ...FEATURES, writeMode, authenticated: Boolean(session),
            ...(session ? { methods: METHODS, token: session.token } : { methods: [], code: 'AUTH_REQUIRED' })
        };
    }

    function signIn(req, send, config, { created = false, changed = false } = {}) {
        if (created || changed) {
            sessions.clear();
            loginLimit.reset();
        }
        sessions.delete(readCookie(req, 'travel_session'));
        while (sessions.size >= MAXIMUM_SESSIONS) sessions.delete(sessions.keys().next().value);
        const id = randomBytes(32).toString('hex');
        const session = {
            host: req.headers.host, token: randomBytes(32).toString('hex'), salt: config.salt,
            authRevision: config.hash, expiresAt: Date.now() + SESSION_LIFETIME
        };
        sessions.set(id, session);
        send(created ? 201 : 200, {
            ...capability(session), expiresIn: SESSION_LIFETIME / 1000, ...(changed ? { changed: true } : {})
        }, { 'Set-Cookie': sessionCookie(id, secure) });
    }

    async function authenticate(req, send, config, session, authorize) {
        if (req.method === 'DELETE') {
            sessions.delete(readCookie(req, 'travel_session'));
            return send(200, { authenticated: false }, { 'Set-Cookie': sessionCookie('', secure, 0) });
        }
        if (req.method === 'PUT') {
            if (!session) return send(401, { error: '登录会话已失效，请重新输入当前密码。', code: 'AUTH_REQUIRED' });
            if (!equalCredential(req.headers['x-travel-token'], session.token)) {
                return send(403, { error: '换密凭据无效，请重新验证当前密码。' });
            }
        } else if (req.method !== 'POST') {
            return send(405, { error: '认证接口仅支持登录、修改密码或退出请求。' }, { Allow: 'POST, PUT, DELETE' });
        }
        if (!hasMediaType(req, 'application/json')) throw failure(415, '认证请求必须使用 application/json。');
        if (!req.headers.origin) throw failure(403, '认证请求必须来自当前站点页面。');
        if (req.method === 'POST' && config) loginLimit.check();
        const payload = await readJsonBody(req, MAXIMUM_LOGIN_BYTES);
        const password = typeof payload?.password === 'string' ? payload.password : '';
        if (!config || req.method === 'PUT') {
            const release = await acquireDataLock(root);
            let next;
            try {
                if (!config) {
                    next = await initializeAuthConfig(root, password);
                } else {
                    await authorize();
                    if (await verifyPassword(config, password)) {
                        throw failure(400, '新密码不能与当前密码相同。', 'PASSWORD_UNCHANGED');
                    }
                    next = await replaceAuthConfig(root, password, authorize);
                }
            } finally { await release(); }
            return signIn(req, send, next, { created: !config, changed: Boolean(config) });
        }
        // 读完请求体再占用校验名额，避免慢请求长期占用并发额度。
        const finish = loginLimit.reserve();
        let outcome;
        try {
            if (!await verifyPassword(config, password)) {
                outcome = 'failure';
                throw failure(401, '访问密码不正确。', 'AUTH_INVALID');
            }
            const current = await loadConfig();
            if (current.hash !== config.hash || current.salt !== config.salt) {
                throw failure(401, '认证配置已变化，请重新登录。', 'AUTH_REQUIRED');
            }
            outcome = 'success';
            signIn(req, send, current);
        } finally { finish(outcome); }
    }

    return async (req, requestPath, send) => {
        const host = req.headers.host || '';
        const allowed = isWriterRequestAllowed({
            remoteAddress: req.socket.remoteAddress,
            localPort: req.socket.localPort,
            host,
            origin: req.headers.origin
        }, writeMode, allowedOrigins);
        if (!allowed) {
            send(403, { error: writeMode === 'local'
                ? '当前服务器仅允许通过本机 localhost 或回环地址写入；远程页面为只读。'
                : '写入请求的 Host 或 Origin 与当前站点不匹配。' });
            return;
        }

        try {
            let authConfig;
            try { authConfig = await loadConfig(); }
            catch (error) {
                if (error.code !== 'AUTH_CONFIG_MISSING' || secure) throw error;
                if (requestPath !== '/api/travel-auth/setup') {
                    return send(409, {
                        service: WRITER_SERVICE, authenticated: false, methods: [], writeMode,
                        error: '尚未设置访问密码，请在当前页面创建新的 6 位数字密码。', code: 'AUTH_SETUP_REQUIRED'
                    });
                }
            }
            if (requestPath === '/api/travel-auth/setup') {
                if (authConfig) throw failure(409, '访问密码已经创建，请直接输入现有密码。', 'AUTH_SETUP_ALREADY_COMPLETE');
                if (req.method !== 'POST') return send(405, { error: '首次密码设置接口仅支持 JSON 请求。' }, { Allow: 'POST' });
            }
            const now = Date.now();
            for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
            const session = authConfig && currentSession(req, host, authConfig);
            const authorize = async () => {
                const current = currentSession(req, host, await loadConfig());
                if (!current || !equalCredential(req.headers['x-travel-token'], current.token)) {
                    throw failure(401, '操作期间登录会话已失效，请重新验证后重试。', 'AUTH_REQUIRED');
                }
            };
            if (requestPath === '/api/travel-auth' || requestPath === '/api/travel-auth/setup') {
                await authenticate(req, send, authConfig, session, authorize);
                return;
            }
            if (requestPath === '/api/travel-records' && req.method === 'GET') return send(200, capability(session));
            if (!session && !(requestPath === '/api/travel-data' && req.method === 'GET')) {
                return send(401, { error: '登录会话已失效，请重新输入访问密码。', code: 'AUTH_REQUIRED' });
            }
            if (!['GET', 'HEAD'].includes(req.method) && !equalCredential(req.headers['x-travel-token'], session.token)) {
                return send(403, { error: '写入凭据无效，请保留草稿并重新验证。' });
            }
            // 只等待同一会话已传输完毕的写入，不排队等待其他用户或正在传输的大文件。
            if (session?.pendingWrite) {
                await session.pendingWrite;
                if (currentSession(req, host, await loadConfig()) !== session) {
                    throw failure(401, '等待期间登录会话已失效，请重新验证。', 'AUTH_REQUIRED');
                }
            }
            return { session, authConfig, authorize, writeMode, importLimit, clearSessions: () => sessions.clear() };
        } catch (error) { sendAuthError(send, error); }
    };
}

module.exports = { createWriterAuth, isValidHostHeader, isWriterRequestAllowed, MAXIMUM_LOGIN_BYTES };
