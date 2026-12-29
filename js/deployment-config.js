// 公开路径仅影响响应 URL 和 Cookie，入口网关须先剥离此前缀。
function normalizeBasePath(value) {
    if (value === '/') return '/';
    if (typeof value !== 'string' || value.length > 256
        || !/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/?$/.test(value)) {
        throw new Error('basePath 必须是 / 或由字母、数字、下划线、短横线组成的绝对路径。');
    }
    return value.replace(/\/$/, '');
}

function normalizePublicOrigin(value) {
    if (value === '') return '';
    try {
        if (typeof value !== 'string' || !/^https:\/\/[^\s/?#\\@]+$/.test(value) || value.endsWith(':')) throw new Error();
        const origin = new URL(value);
        if (!origin.hostname || origin.port === '0' || origin.username || origin.password || origin.pathname !== '/') throw new Error();
        return origin.origin;
    } catch {
        throw new Error('publicOrigin 必须是完整 HTTPS Origin，可含端口，不能包含路径、查询、片段或用户信息。');
    }
}

function normalizeAllowedOrigins(origins) {
    if (!Array.isArray(origins)) throw new Error('allowedOrigins 必须是数组。');
    return [...new Set(origins.map(origin => {
        if (typeof origin !== 'string' || !origin || origin !== origin.trim()) {
            throw new Error('remote write mode 的允许来源无效。');
        }
        let parsed;
        try { parsed = new URL(origin); }
        catch { throw new Error(`remote write mode 的允许来源无效：${origin}`); }
        if (parsed.protocol !== 'https:' || parsed.port === '0' || parsed.origin !== origin || parsed.pathname !== '/'
            || parsed.username || parsed.password) {
            throw new Error(`remote write mode 只允许完整的 HTTPS Origin：${origin}`);
        }
        return parsed.origin;
    }))];
}

function resolveDeploymentOrigin(environment, writeMode) {
    if (!environment.TRAVEL_PUBLIC_ORIGIN && !environment.SITE_DOMAIN) return '';
    let origin = normalizePublicOrigin(environment.TRAVEL_PUBLIC_ORIGIN || '');
    if (!origin) {
        const domain = environment.SITE_DOMAIN;
        try {
            const parsed = new URL(`https://${domain}`);
            if (parsed.host !== domain || parsed.origin !== `https://${domain}` || parsed.port || parsed.username || parsed.password) throw new Error();
            origin = parsed.origin;
        } catch {
            throw new Error('SITE_DOMAIN 必须是域名，不包含协议、端口或路径。');
        }
    }
    const scheme = environment.SITE_SCHEME || 'https';
    if (!['http', 'https'].includes(scheme)) throw new Error('SITE_SCHEME 必须是 http 或 https。');
    if (scheme === 'http' && writeMode === 'remote') {
        throw new Error('HTTP 仅支持只读浏览；远程编辑请配置已有证书或内部 CA 的 HTTPS。');
    }
    return origin;
}

module.exports = { normalizeBasePath, normalizePublicOrigin, normalizeAllowedOrigins, resolveDeploymentOrigin };
