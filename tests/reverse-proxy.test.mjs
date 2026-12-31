import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, unlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { listenWithRetries, stopServer } from '../js/server.js';
import { resolveServerOptions } from '../js/server-options.js';
import { installAuth } from './helpers/auth.mjs';
import { openProxy, origin, verifyDiary } from './helpers/deployment.mjs';

test('剥离多级前缀后完整读写，命令行白名单生效，旧卷里的程序与别名不可用', async t => {
    const root = await mkdtemp(join(tmpdir(), 'travel-proxy-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await installAuth(root);
    await mkdir(join(root, 'assets/catalogs'), { recursive: true });
    await writeFile(join(root, 'assets/catalogs/countries.json'), '旧版无效文件');
    await writeFile(join(root, 'index.html'), '过时主页');
    const prefix = '/apps/travel';
    const { config } = resolveServerOptions(['--dir', root, '--allowed-origin', origin], {
        TRAVEL_PUBLIC_ORIGIN: 'https://old.example', TRAVEL_WRITE_MODE: 'remote', BASE_PATH: prefix + '/',
        TRAVEL_MEDIA_PREVIEWS_ENABLED: 'false'
    });
    const { server } = await listenWithRetries(root, 0, false, { runtimeConfig: config });
    t.after(() => stopServer(server));
    const proxy = await openProxy('http://127.0.0.1:' + server.address().port, prefix);
    t.after(proxy.close);
    await writeFile(join(root, 'assets/old.txt'), '旧程序');
    await symlink(join(root, 'assets'), join(root, 'data/old'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal((await proxy.at('/data/old/old.txt')).status, 403);
    await unlink(join(root, 'data/old'));
    assert.equal((await proxy.login({ Host: 'old.example', Origin: 'https://old.example' })).status, 403);
    assert.match((await proxy.at('/')).body.toString(), /js\/app\.js/);
    await verifyDiary(proxy, { automaticPreviews: false });
});
