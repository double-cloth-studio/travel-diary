import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUTH_PASSWORD } from '../tests/helpers/auth.mjs';
import { openProxy, origin, verifyDiary } from '../tests/helpers/deployment.mjs';
import { listenOnFetchSafePort } from '../tests/helpers/http.mjs';

// 只向构建器提供临时源码副本，不加载工作区的 .env 或已有 Compose 工程。
const project = 'diary-test-' + randomUUID();
const cwd = await mkdtemp(join(tmpdir(), 'travel compose-'));
const image = project + ':standalone';
const runtime = '/var/lib/travel-diary';
const volume = project + '_runtime';
const backup = project + '-backup';
const restored = project + '-restored';
const env = { ...process.env };
for (const key of Object.keys(env)) {
    if (/^(COMPOSE_|TRAVEL_|BASE_PATH$|PORT$)/.test(key)) delete env[key];
}
const docker = (args, options) => execFileSync('docker', args, {
    cwd, env, encoding: 'utf8', stdio: 'pipe', timeout: 300_000, maxBuffer: 128 * 1024 * 1024, ...options
});
let file = 'compose.yaml';
const compose = (...args) => docker(['compose', '-p', project, '-f', file, ...args]);
const up = (...args) => compose('up', '-d', '--wait', '--wait-timeout', '120', ...args);
const execute = (...args) => compose('exec', '-T', 'app', ...args);
const run = (name, ...args) => docker(['run', '--rm', '--network', 'none', '-v', name + ':' + runtime, image, ...args]);
const operations = (name, ...args) => docker(['run', '--rm', '--network', 'none',
    '-v', name + ':/site', '-v', backup + ':' + runtime, image, 'node', 'scripts/deployment-backup.js', ...args]);
const checkData = `
    const fs = require('node:fs'), assert = require('node:assert/strict');
    const root = process.env.TRAVEL_RUNTIME_DIR;
    const records = require('./js/database.js').loadRecords(root);
    assert.equal(records.length, 1);
    const [record] = records;
    assert.match(fs.readFileSync(root + '/' + record.desc_md, 'utf8'), /合成正文/);
    assert.equal(fs.statSync(root + '/' + record.video_folder + '/' + record.videos[0]).size, 16 * 1024 * 1024);
    assert.equal(fs.readFileSync(root + '/data/profile/owner-name.txt', 'utf8'), '虚拟用户');
    assert.equal(fs.statSync(root + '/.secrets/auth.json').mode & 0o777, 0o600);
    assert.equal(fs.statSync(root).uid, 1000);
    for (const name of ['index.html', 'js', 'css', 'assets', 'scripts', 'package.json']) assert.ok(!fs.existsSync(root + '/' + name));
    const digest = require('node:crypto').createHash('sha256').update(fs.readFileSync(root + '/.secrets/auth.json')).digest('hex');
    assert.ok(digest === process.argv[1], '恢复后认证信息不一致');
    require('./js/recycle-bin.js').readRecycleBin(root).then(report => assert.ok(report.items.some(item => item.kind === 'version')));
`;
let built = false;
let proxy;
try {
    for (const name of ['Dockerfile', '.dockerignore', 'compose.yaml', 'LICENSE', 'package.json', 'index.html', 'assets', 'js', 'css', 'scripts']) {
        await cp(name, join(cwd, name), { recursive: true });
    }
    for (const dir of ['data', '.secrets', '.diary', '.cache', 'backups']) await mkdir(join(cwd, dir));
    for (const name of ['.secrets/auth.json', '.diary/diary.sqlite', 'data/private.md', 'assets/test.key', 'js/auth.json', 'travel-diary.config.local.json']) {
        await writeFile(join(cwd, name), '隔离测试');
    }
    const source = await readFile(join(cwd, file), 'utf8');
    await writeFile(join(cwd, 'hosted.yaml'), source.replace(/^    ports:.*\r?\n/m, ''));
    const config = () => JSON.parse(compose('config', '--format', 'json'));
    const local = config();
    assert.deepEqual(Object.keys(local.services), ['app']);
    assert.deepEqual(Object.keys(local.volumes), ['runtime']);
    assert.equal(local.volumes.runtime.name, volume);
    assert.equal(local.services.app.ports[0].host_ip, '127.0.0.1');
    assert.equal(local.services.app.ports[0].target, 9000);
    assert.equal(local.services.app.environment.TRAVEL_MEDIA_PREVIEWS_ENABLED, 'true');
    docker(['build', '-t', image, '.'], { stdio: 'inherit', timeout: 600_000 });
    built = true;
    const revision = ref => docker(['image', 'inspect', '--format', '{{index .Config.Labels "org.opencontainers.image.revision"}}', ref]).trim();
    assert.equal(revision(image), 'unknown');
    docker(['run', '--rm', '--network', 'none', image, 'node', '-e', `
        const fs=require('node:fs'),assert=require('node:assert/strict');
        assert.equal(process.getuid(), 1000);
        const root = process.env.TRAVEL_RUNTIME_DIR;
        assert.deepEqual(fs.readdirSync(root), []);
        // 旧站点的本机端口不得改变容器探针与服务的约定。
        fs.writeFileSync(root + '/travel-diary.config.local.json', JSON.stringify({ server: { port: 8123 } }));
        const { resolveServerOptions } = require('./js/server-options.js');
        assert.equal(resolveServerOptions([]).config.server.port, 9000);
        assert.equal(resolveServerOptions([], { ...process.env, PORT: '9100' }).config.server.port, 9100);
        for (const name of ['data','.secrets','.diary','.cache','.env','travel-diary.config.local.json','backups',
            '.git','tmp','tests','doc','.github','README.md','assets/test.key','js/auth.json','scripts/test-deployment.mjs',
            'scripts/sync-asset-versions.js','scripts/update-countries.mjs']) assert.equal(fs.existsSync(name), false, name);
        fs.accessSync('scripts/media-preview-batch.mjs');
        fs.accessSync(process.env.TRAVEL_BROWSER_PATH,fs.constants.X_OK);
    `]);
    assert.throws(() => docker(['run', '--rm', '--network', 'none', '-e', 'TRAVEL_WRITE_MODE=remote',
        '-e', 'TRAVEL_PUBLIC_ORIGIN=' + origin, image], { timeout: 15000 }),
        error => error.status === 1 && /auth|密码/i.test(error.stderr));

    // 从空卷启动，不把容器网桥当成本机。通过容器内回环接口完成首次设密。
    const reservation = createServer();
    const address = await listenOnFetchSafePort(reservation);
    await new Promise(resolve => reservation.close(resolve));
    env.TRAVEL_PORT = new URL(address).port;
    env.VCS_REF = process.env.GITHUB_SHA || 'a'.repeat(40);
    up('--build');
    const id = () => compose('ps', '-q', 'app').trim();
    const initial = id();
    assert.equal(revision(docker(['inspect', '-f', '{{.Image}}', initial]).trim()), env.VCS_REF);
    // 构建和批处理会同步阻塞测试进程，跨步骤不复用可能已超时的连接。
    const get = url => fetch(url, { headers: { Connection: 'close' } });
    for (const route of ['/', '/healthz', '/readyz']) assert.equal((await get(address + route)).status, 200);
    assert.equal((await get(address + '/api/travel-records')).status, 403);
    docker(['compose', '-p', project, '-f', file, 'exec', '-T', 'app', 'node', '--input-type=module', '-'], {
        input: `
            import assert from 'node:assert/strict';
            import fs from 'node:fs';
            const root = process.env.TRAVEL_RUNTIME_DIR;
            assert.deepEqual(fs.readdirSync(root).sort(), ['.cache','.diary','.secrets','data']);
            const url = 'http://127.0.0.1:' + process.env.TRAVEL_PORT;
            const response = await fetch(url + '/api/travel-auth/setup', {
                method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: ${JSON.stringify(AUTH_PASSWORD)} })
            });
            assert.equal(response.status, 201);
        `
    });
    assert.match(execute('npm', 'run', 'media:previews'), /新生成 1 项，缓存有效 0 项，失败 0 项/);
    assert.match(execute('npm', 'run', 'media:previews'), /新生成 0 项，缓存有效 1 项，失败 0 项/);
    assert.match(execute('npm', 'run', 'fonts'), /字体缓存已生成/);
    const css = await (await get(address + '/.cache/fonts/diary-kai-core.css')).text();
    const font = /url\("([^"]+\.woff2)"/.exec(css)[1];
    assert.equal((await get(new URL(font, address + '/.cache/fonts/'))).status, 200);
    console.log('独立构建、非 root、首次设密、可配置端口、字体和批量预览通过');

    env.TRAVEL_WRITE_MODE = 'remote';
    env.TRAVEL_PUBLIC_ORIGIN = origin;
    env.TRAVEL_BASE_PATH = '/diary';
    up('--no-build');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=diary.test',
        '-addext', 'subjectAltName=DNS:diary.test', '-keyout', 'temp.key', '-out', 'temp.crt'], { cwd, stdio: 'pipe' });
    proxy = await openProxy(address, env.TRAVEL_BASE_PATH, {
        cert: await readFile(join(cwd, 'temp.crt')), key: await readFile(join(cwd, 'temp.key'))
    });
    await verifyDiary(proxy, { automaticPreviews: true });
    const avatar = await proxy.at('/.cache/media-previews/profile/profile-picture.png.jpg');
    assert.equal(avatar.status, 200);
    assert.equal(avatar.headers['content-type'], 'image/jpeg');
    assert.ok(avatar.body.length > 0);
    const authDigest = execute('node', '-e', `console.log(require('node:crypto').createHash('sha256')
        .update(require('node:fs').readFileSync(process.env.TRAVEL_RUNTIME_DIR + '/.secrets/auth.json')).digest('hex'))`).trim();
    compose('restart', 'app');
    up('--no-build');
    assert.equal((await proxy.login()).status, 200);
    assert.deepEqual((await proxy.at('/.cache/media-previews/profile/profile-picture.png.jpg?cached=1')).body, avatar.body);
    assert.equal(JSON.parse((await proxy.at('/api/diary')).body).length, 1);
    execute('node', '-e', checkData, authDigest);
    console.log('HTTPS 子路径代理、编辑、媒体、回收站、导入导出和重启通过');

    // 更新镜像并改用不发布端口的托管副本，保持同一卷。
    file = 'hosted.yaml';
    assert.equal(config().services.app.ports, undefined);
    await writeFile(join(cwd, 'index.html'), '<h1>更新后的应用</h1>');
    up('--build', '--force-recreate');
    const updated = id();
    assert.notEqual(updated, initial);
    assert.equal(docker(['port', updated]).trim(), '');
    assert.equal(docker(['inspect', '-f', '{{(index .Mounts 0).Name}}', updated]).trim(), volume);
    assert.deepEqual(JSON.parse(docker(['inspect', '-f', '{{json .HostConfig.CapDrop}}', updated])), ['ALL']);
    // 从同一网络的独立客户端按服务名探测，不能依赖宿主端口或容器回环。
    docker(['run', '--rm', '--network', project + '_default', image, 'node', '--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        const upstream = 'http://app:${env.TRAVEL_PORT}';
        assert.equal(await (await fetch(upstream)).text(), '<h1>更新后的应用</h1>');
        assert.equal((await fetch(upstream + '/readyz')).status, 200);
        assert.equal((await (await fetch(upstream + '/api/diary')).json()).length, 1);
    `]);
    execute('node', '-e', checkData, authDigest);
    execute('node', '-e', `
        for (const name of ['diary-kai-core.css', 'LXGWWenKaiMono-Regular.woff2']) {
            const font = process.env.TRAVEL_RUNTIME_DIR + '/.cache/fonts/' + name;
            require('node:assert/strict').ok(require('node:fs').statSync(font).size > 0);
        }
    `);
    compose('stop', 'app');
    assert.equal(docker(['inspect', '-f', '{{.State.ExitCode}}', updated]).trim(), '0');

    // 停机冷备整卷，恢复到新卷。再用业务快照独立恢复并检查权限、历史文件与认证。
    const tar = docker(['run', '--rm', '--network', 'none', '-v', volume + ':' + runtime + ':ro',
        image, 'tar', '-C', runtime, '-czf', '-', '.'], { encoding: 'buffer' });
    docker(['run', '--rm', '-i', '--network', 'none', '-v', restored + ':' + runtime,
        image, 'tar', '-C', runtime, '-xzf', '-'], { input: tar });
    run(restored, 'node', '-e', checkData, authDigest);
    run(restored, 'npm', 'run', 'data:sort', '--', '--check');
    const bundle = runtime + '/backup';
    operations(volume, 'backup', '/site', bundle);
    operations(volume, 'verify', bundle);
    run(restored, 'node', '-e', "require('fs').writeFileSync(process.env.TRAVEL_RUNTIME_DIR+'/data/profile/owner-name.txt','恢复前')");
    operations(restored, 'restore', '/site', bundle, runtime + '/before', '--confirm');
    operations(restored, 'verify', runtime + '/before');
    run(restored, 'node', '-e', checkData, authDigest);
    run(restored, 'npm', 'run', 'data:sort', '--', '--check');
    console.log('无宿主端口、更新重建、优雅停止、整卷冷备和原生备份恢复通过');
} finally {
    await proxy?.close();
    if (built) {
        compose('down', '--volumes', '--rmi', 'local');
        for (const name of [backup, restored]) {
            if (docker(['volume', 'ls', '-q', '--filter', 'name=^' + name + '$']).trim() === name) docker(['volume', 'rm', name]);
        }
        docker(['image', 'rm', image]);
    }
    await rm(cwd, { recursive: true, force: true });
}
