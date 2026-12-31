import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveServerOptions } from '../js/server-options.js';

const execute = promisify(execFile);

test('运行命令从环境读取卷目录，保留含空格的参数并拒绝缺失值', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-command-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const selected = path.join(root, 'path with spaces');
    await mkdir(selected);
    const env = { ...process.env, TRAVEL_RUNTIME_DIR: root, TRAVEL_BROWSER_PATH: process.execPath,
        TRAVEL_LOCAL: 'false', TRAVEL_MAX_PORT_RETRIES: '1', TRAVEL_PORT: '9123', TRAVEL_ALLOWED_ORIGINS: '[]' };
    const run = (...args) => execute(process.execPath, ['scripts/check-runtime-config.js', ...args], { env });
    for (const mode of ['local', 'remote']) {
        env.TRAVEL_WRITE_MODE = mode;
        env.TRAVEL_PUBLIC_ORIGIN = 'https://example.com:8443';
        for (const args of [[], ['--dir', selected], ['--dir=' + selected]]) {
            const { stdout } = await run(...args);
            const result = JSON.parse(stdout.slice(stdout.indexOf('{')));
            assert.equal(result.root, args.length ? selected : root);
            assert.equal(result.server.local, false);
            assert.equal(result.server.port, 9123);
            assert.equal(result.server.maxPortRetries, 1);
            assert.deepEqual(result.server.allowedOrigins, mode === 'remote' ? [env.TRAVEL_PUBLIC_ORIGIN] : []);
        }
        await assert.rejects(run('--dir'), error => error.code === 1 && error.stderr.includes('--dir'));
    }
    await assert.rejects(execute(process.execPath, ['scripts/set-auth-password.js'], { env }),
        error => error.code === 1 && error.stderr.includes('交互式终端'));
});

test('通用端口与路径可单独设置，显式配置优先且 HOST 不改变监听范围', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'travel-env-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const resolve = env => resolveServerOptions(['--dir', root], env).config.server;
    const generic = { PORT: '8030', BASE_PATH: '/apps/travel/', HOST: '0.0.0.0' };
    assert.equal(resolve(generic).port, 8030);
    assert.equal(resolve(generic).basePath, '/apps/travel');
    assert.equal(resolve(generic).local, true);
    const explicit = resolve({ ...generic, TRAVEL_PORT: '9123', TRAVEL_BASE_PATH: '/', TRAVEL_LOCAL: 'false' });
    assert.equal(explicit.port, 9123);
    assert.equal(explicit.basePath, '/');
    assert.equal(explicit.local, false);
    for (const value of ['private-value', '["https://user:private-value@example.com"]']) {
        assert.throws(() => resolve({ TRAVEL_ALLOWED_ORIGINS: value }),
            error => error.message.includes('TRAVEL_ALLOWED_ORIGINS') && !error.message.includes('private-value'));
    }
    assert.throws(() => resolve({ PORT: '0' }), /PORT/);
    assert.throws(() => resolve({ BASE_PATH: '/a//b' }), /BASE_PATH/);
});
