import { seed, loadRecords } from './helpers/database.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, mkdir, readFile, writeFile, stat, rm } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import http from 'node:http';
import { parseDirectoryArgs } from '../js/command-options.js';
import { resolveServerOptions } from '../js/server-options.js';
import { ensureDataStructure, listenWithRetries, stopServer } from '../js/server.js';
import { installAuth } from './helpers/auth.mjs';

const execute = promisify(execFile);
const project = path.resolve(import.meta.dirname, '..');
const script = name => path.join(project, 'scripts', name);

async function fixture(t) {
    const base = await mkdtemp(path.join(tmpdir(), 'travel-runtime-commands-'));
    t.after(() => rm(base, { recursive: true, force: true }));
    const root = path.join(base, '运行目录');
    const cwd = path.join(base, '调用目录');
    await mkdir(root);
    await mkdir(cwd);
    return { root, cwd };
}

test('目录优先级为 --dir、环境变量、程序根目录，拒绝空值和缺失参数', () => {
    const defaultRoot = parseDirectoryArgs([], {}).root;
    assert.equal(defaultRoot, project);
    assert.deepEqual(parseDirectoryArgs(['--check'], { TRAVEL_RUNTIME_DIR: 'runtime' }), {
        root: path.resolve('runtime'), args: ['--check']
    });
    for (const args of [['--dir', 'selected'], ['--dir=selected']]) {
        assert.equal(parseDirectoryArgs(args, { TRAVEL_RUNTIME_DIR: 'other' }).root, path.resolve('selected'));
    }
    for (const args of [['--dir'], ['--dir='], ['--dir', '--check'], ['--dir', '  ']]) {
        assert.throws(() => parseDirectoryArgs(args, {}), /--dir/);
    }
    assert.throws(() => parseDirectoryArgs([], { TRAVEL_RUNTIME_DIR: '' }), /TRAVEL_RUNTIME_DIR/);
});

test('从无关工作目录检查配置、排序和备份，均操作环境变量指定的同一运行目录', async t => {
    const { root, cwd } = await fixture(t);
    await ensureDataStructure(root);
    await installAuth(root);
    await writeFile(path.join(root, 'travel-diary.config.json'), '{"server":{"port":9123}}');
    const options = { cwd, env: { ...process.env, TRAVEL_RUNTIME_DIR: root, TRAVEL_BROWSER_PATH: process.execPath } };
    const checked = await execute(process.execPath, [script('check-runtime-config.js')], options);
    const config = JSON.parse(checked.stdout.slice(checked.stdout.indexOf('{')));
    assert.equal(config.root, root);
    assert.equal(config.server.port, 9123);
    const index = path.join(root, '.diary/diary.sqlite');
    const original = await readFile(index);
    await writeFile(index, 'broken');
    await assert.rejects(execute(process.execPath, [script('sort-travel-data.js'), '--check'], options), error => error.code === 1);
    await writeFile(index, original);
    seed(root, [{ date: '2026-02-01', desc_md: 'data/travel-diary/2026/b.md' },
        { date: '2026-01-01', desc_md: 'data/travel-diary/2026/a.md' }]);
    await execute(process.execPath, [script('sort-travel-data.js')], options);
    assert.equal(loadRecords(root)[0].date, '2026-01-01');
    seed(root);
    await execute(process.execPath, [script('build-data-backup.js'), 'dist/check.zip'], options);
    assert.ok((await stat(path.join(root, 'dist/check.zip'))).size > 0);
    await assert.rejects(stat(path.join(cwd, 'dist')), { code: 'ENOENT' });
    await assert.rejects(execute(process.execPath, [script('build-data-backup.js'), '--unknown'], options), error => error.code === 1);
});

test('显式 --dir 覆盖环境目录，清理仍保留回收站', async t => {
    const { root, cwd } = await fixture(t);
    for (const directory of [root, cwd]) {
        await mkdir(path.join(directory, '.cache/recycle-bin'), { recursive: true });
        await writeFile(path.join(directory, '.cache/temporary'), '缓存');
    }
    await execute(process.execPath, [script('clear-cache.js'), `--dir=${root}`], {
        cwd, env: { ...process.env, TRAVEL_RUNTIME_DIR: cwd }
    });
    await assert.rejects(stat(path.join(root, '.cache/temporary')), { code: 'ENOENT' });
    assert.ok((await stat(path.join(root, '.cache/recycle-bin'))).isDirectory());
    assert.ok((await stat(path.join(cwd, '.cache/temporary'))).isFile());
});

test('直接 Node.js 入口从无关目录启动，使用选定站点并提供页面和健康接口', async t => {
    const { root, cwd } = await fixture(t);
    await ensureDataStructure(root);
    await writeFile(path.join(root, 'data/profile/owner-name.txt'), '<h1>启动验证</h1>');
    await writeFile(path.join(root, 'index.html'), '旧卷中的页面');
    await mkdir(path.join(root, 'js'));
    await writeFile(path.join(root, 'js/app.js'), '旧卷中的脚本');
    // 子进程使用系统临时目录，避免 Windows 锁住待清理的测试工作目录。
    const child = spawn(process.execPath, [path.join(project, 'js/server.js'), '--request-log'], {
        cwd: tmpdir(), windowsHide: true, env: { ...process.env, TRAVEL_RUNTIME_DIR: root,
            TRAVEL_PORT: '30000', TRAVEL_WRITE_MODE: 'local', TRAVEL_ALLOWED_ORIGINS: '[]', TRAVEL_LOCAL: 'true' }
    });
    t.after(async () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        await new Promise(resolve => { child.once('close', resolve); child.kill(); });
    });
    let output = '';
    const address = await new Promise((resolve, reject) => {
        let errors = '';
        const timer = setTimeout(() => reject(new Error(`服务启动超时：${output}\n${errors}`)), 10000);
        const finish = (error, value) => {
            clearTimeout(timer);
            if (error) reject(error); else resolve(value);
        };
        child.stderr.on('data', bytes => { errors += bytes; });
        child.once('error', error => finish(error));
        child.once('close', code => finish(new Error(`服务提前退出 ${code}：${errors}`)));
        child.stdout.on('data', bytes => {
            output += bytes;
            const match = output.match(/Local: (http:\/\/localhost:\d+)/);
            if (match) finish(null, match[1]);
        });
    });
    for (const name of ['index.html', 'js/app.js', 'css/journal.css', 'assets/catalogs/countries.json']) {
        assert.equal(await (await fetch(address + '/' + name)).text(), await readFile(path.join(project, name), 'utf8'));
    }
    assert.equal(await (await fetch(address)).text(), await readFile(path.join(project, 'index.html'), 'utf8'));
    assert.equal(await (await fetch(address + '/data/profile/owner-name.txt')).text(), '<h1>启动验证</h1>');
    assert.equal((await fetch(address + '/data/private-filename.md?private-query')).status, 404);
    await t.waitFor(() => assert.match(output, /\[HTTP\] GET \/data 404/));
    assert.doesNotMatch(output, /private-filename|private-query|owner-name|\.secrets\/auth\.json/);
    assert.equal(await readFile(path.join(root, 'index.html'), 'utf8'), '旧卷中的页面');
    for (const name of ['assets', 'css', 'scripts', 'package.json']) await assert.rejects(stat(path.join(root, name)), { code: 'ENOENT' });
    assert.equal((await fetch(`${address}/readyz`)).status, 200);
    await assert.rejects(stat(path.join(cwd, 'data')), { code: 'ENOENT' });
});

test('启动和端口重试复用已解析配置，不再读取随后变化的配置文件', async t => {
    const { root } = await fixture(t);
    await writeFile(path.join(root, 'travel-diary.config.json'), '{"server":{"maxPortRetries":2},"mediaPreviews":{"enabled":false}}');
    const resolved = resolveServerOptions(['--dir', root, '--port=9124'], {});
    await writeFile(path.join(root, 'travel-diary.config.json'), '{损坏');
    const listen = http.Server.prototype.listen;
    let attempts = 0;
    t.mock.method(http.Server.prototype, 'listen', function (port, ...args) {
        attempts += 1;
        if (attempts === 1) {
            process.nextTick(() => this.emit('error', Object.assign(new Error('模拟端口占用'), { code: 'EADDRINUSE' })));
            return this;
        }
        // 实际连接交由系统分配端口，避免并行测试抢占相邻端口。
        return listen.call(this, 0, ...args);
    });
    const running = await listenWithRetries(root, resolved.config.server.port, false, { runtimeConfig: resolved.config });
    t.after(() => stopServer(running.server));
    assert.equal(attempts, 2);
    assert.equal(running.port, 9125);
    assert.ok(running.server.address().port > 0);
});
