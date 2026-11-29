const { parseDirectoryArgs } = require('./command-options.js');
const { loadRuntimeConfig } = require('./runtime-config.js');
const { normalizeAllowedOrigins, resolveDeploymentOrigin } = require('./deployment-config.js');

// 解析只返回结果；HTTP 入口和配置检查共用此逻辑，不在这里退出进程。
function resolveServerOptions(argv, environment = process.env) {
    const { root, args } = parseDirectoryArgs(argv, environment);
    const overrides = {};
    let requestLog = false;
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (argument === '--local' || argument === '--network') overrides.local = argument === '--local';
        else if (argument === '--request-log' || argument === '--no-request-log') requestLog = argument === '--request-log';
        else {
            const [option] = argument.split('=', 1);
            if (!['--port', '--write-mode', '--allowed-origin'].includes(option)) {
                throw new Error(`未知参数或缺少参数值：${argument}`);
            }
            const value = argument.includes('=') ? argument.slice(option.length + 1) : args[++index];
            if (!value || value.startsWith('--')) throw new Error(`未知参数或缺少参数值：${argument}`);
            if (option === '--port') {
                if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
                    throw new Error('端口必须是 1 到 65535 之间的整数。');
                }
                overrides.port = Number(value);
            } else if (option === '--write-mode') overrides.writeMode = value;
            else (overrides.allowedOrigins ||= []).push(value);
        }
    }
    const config = loadRuntimeConfig(root, environment);
    Object.assign(config.server, overrides);
    const server = config.server;
    if (!['local', 'remote'].includes(server.writeMode)) throw new Error('写入模式必须是 local 或 remote。');
    const deploymentOrigin = resolveDeploymentOrigin(environment, server.writeMode);
    if (!overrides.allowedOrigins && (server.publicOrigin || deploymentOrigin) && server.writeMode === 'remote') {
        server.allowedOrigins = [server.publicOrigin || deploymentOrigin];
    }
    server.allowedOrigins = normalizeAllowedOrigins(server.allowedOrigins);
    if (server.writeMode === 'remote' && !server.allowedOrigins.length) {
        throw new Error('remote write mode 必须通过 --allowed-origin 或 server.allowedOrigins 指定至少一个 HTTPS 站点来源。');
    }
    if (server.writeMode === 'local' && server.allowedOrigins.length) {
        throw new Error('--allowed-origin 仅能与 --write-mode=remote 同时使用；切换 local 时请清空来源数组。');
    }
    return { root, config, requestLog };
}

// 保留既有调用方使用的参数结构。
function parseArgs(argv) {
    const { root, config: { server }, requestLog } = resolveServerOptions(argv);
    return { dir: root, port: server.port, local: server.local, requestLog,
        writeMode: server.writeMode, allowedOrigins: server.allowedOrigins };
}

module.exports = { parseArgs, resolveServerOptions };
