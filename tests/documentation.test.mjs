import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { glob, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATABASE, VERSION } from '../js/database.js';
import { AUTH_RELATIVE_PATH } from '../js/auth.js';
import { FULL_DATABASE, SELECTION_DATABASE } from '../js/record-backup.mjs';
import { DRAFT_FORMAT } from '../js/record-input.mjs';
import { WRITER_SERVICE } from '../js/writer-protocol.mjs';
import { validateImportedRecords } from '../js/data-archive.js';
import { LOCAL_CONFIG_FILENAME, loadRuntimeConfig } from '../js/runtime-config.js';

const root = fileURLToPath(new URL('../', import.meta.url));

// 只解析仓库文档使用的标题和行内链接，保留行号供 CI 定位。
function parseDocument(markdown) {
    const anchors = new Set();
    const links = [];
    let fence;
    for (const [index, line] of markdown.split(/\r?\n/).entries()) {
        if (fence) {
            if (fence.test(line)) fence = undefined;
            continue;
        }
        const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker) {
            fence = new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}\\s*$');
            continue;
        }
        if (/^(?: {4}|\t)/.test(line)) continue;
        const heading = /^ {0,3}#{1,6}\s+(.+)/.exec(line)?.[1];
        if (heading) {
            const slug = heading.trim().replace(/\s+#+$/, '').toLowerCase()
                .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replaceAll(' ', '-');
            let anchor = slug;
            for (let n = 1; anchors.has(anchor); n++) anchor = slug + '-' + n;
            anchors.add(anchor);
        }
        const text = line.replace(/(`+).*?\1/g, '');
        for (const match of text.matchAll(/\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\s*\)/g)) {
            const href = match[1] || match[2];
            if (!/^(?:[a-z][\w+.-]*:|[\\/])/i.test(href)) links.push({ href, line: index + 1 });
        }
    }
    return { anchors, links };
}

test('文档链接检查排除代码示例和外部网址，保留重复标题与行内代码标签', () => {
    const page = parseDocument([
        '## Node.js 本机运行', '## Node.js 本机运行',
        '~~~sh', '[示例](missing.md)', '~~~',
        '`[示例](missing.md)` [网站](https://example.com) [绝对地址](/files)',
        '[`命令`](#nodejs-本机运行-1)'
    ].join('\n'));
    assert.deepEqual([...page.anchors], ['nodejs-本机运行', 'nodejs-本机运行-1']);
    assert.deepEqual(page.links, [{ href: '#nodejs-本机运行-1', line: 7 }]);
});

async function documentFiles() {
    const files = ['README.md', 'DESIGN.md', 'assets/wasm/README.md'];
    if (existsSync(path.join(root, 'AGENTS.md'))) files.push('AGENTS.md');
    for (const entry of await readdir(path.join(root, 'doc'), { recursive: true, withFileTypes: true })) {
        if (entry.isFile() && /\.md$/i.test(entry.name)) {
            files.push(path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
        }
    }
    return files;
}

test('项目文档中的相对链接及本地标题锚点有效', async () => {
    const pages = new Map();
    for (const file of await documentFiles()) pages.set(file, parseDocument(await readFile(path.join(root, file), 'utf8')));
    const errors = [];
    for (const [file, { links }] of pages) {
        for (const { href, line } of links) {
            const [url, hash] = href.split('#', 2);
            const local = decodeURIComponent(url.split('?')[0]).replaceAll('\\', '/');
            const target = local ? path.posix.join(path.posix.dirname(file), local) : file;
            if (/^(?:data|\.cache|\.secrets|backups|deploy\/certs)(?:\/|$)/i.test(target)) continue;
            const page = pages.get(target);
            if (target === '..' || target.startsWith('../') || (!page && !existsSync(path.join(root, target)))) {
                errors.push(file + ':' + line + ' 目标不存在 ' + href);
            } else if (hash && page && !page.anchors.has(decodeURIComponent(hash))) {
                errors.push(file + ':' + line + ' 标题不存在 ' + href);
            }
        }
    }
    assert.deepEqual(errors, []);
});

test('文档中的 npm 命令、程序入口和测试文件均可定位', async () => {
    const { scripts } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    for (const file of await documentFiles()) {
        const text = await readFile(path.join(root, file), 'utf8');
        for (const [, command, builtin] of text.matchAll(/\bnpm (?:run ([\w:-]+)|(start|test)\b)/g)) {
            const name = command || builtin;
            assert.ok(Object.hasOwn(scripts, name), file + ' 缺少 npm 命令 ' + name);
        }
        for (const [entry] of text.matchAll(/\b(?:js|scripts|tests)\/[\w/*.-]+\.m?js\b/g)) {
            if (entry.includes('*')) {
                const matches = await Array.fromAsync(glob(entry, { cwd: root }));
                assert.ok(matches.length, file + ' 没有匹配的文件 ' + entry);
            } else assert.ok(existsSync(path.join(root, entry)), file + ' 文件不存在 ' + entry);
        }
    }
});

test('专题文档中的 JSON 示例通过实际的配置读取与记录校验', async t => {
    async function example(name) {
        const text = await readFile(path.join(root, 'doc', name + '.md'), 'utf8');
        const block = text.match(/^```json\r?\n([\s\S]*?)^```/m);
        assert.ok(block, name + ' 缺少 JSON 示例');
        return JSON.parse(block[1]);
    }
    const site = await mkdtemp(path.join(tmpdir(), 'travel-docs-'));
    t.after(() => rm(site, { recursive: true, force: true }));
    const config = await example('MAINTENANCE');
    await writeFile(path.join(site, LOCAL_CONFIG_FILENAME), JSON.stringify(config));
    const loaded = loadRuntimeConfig(site, {});
    assert.equal(loaded.server.port, 8080);
    assert.equal(loaded.mediaPreviews.browserPath, path.resolve(site, config.mediaPreviews.browserPath));
    const record = await example('CONTENT_GUIDE');
    await validateImportedRecords([record]);
});

test('文档区分运行卷、运维快照、两种网页备份和草稿格式', async () => {
    const [deployment, storage, content, api] = await Promise.all(
        ['DEPLOYMENT', 'SQLITE', 'CONTENT_GUIDE', 'API'].map(name => readFile(path.join(root, 'doc', name + '.md'), 'utf8')));
    const volume = deployment.split(/\r?\n/).find(line => line.startsWith('| `runtime`'));
    assert.ok(volume?.includes('/var/lib/travel-diary'));
    for (const directory of [path.posix.dirname(DATABASE), path.posix.dirname(AUTH_RELATIVE_PATH), 'data', '.cache']) {
        assert.ok(volume.includes('`' + directory + '/`'), '运行卷缺少 ' + directory);
    }
    assert.ok(storage.includes('PRAGMA user_version=' + VERSION));
    const rows = storage.split(/\r?\n/).filter(line => line.startsWith('| '));
    for (const [label, file] of [['网页完整', FULL_DATABASE], ['网页部分', SELECTION_DATABASE], ['Docker', DATABASE]]) {
        const row = rows.find(line => line.startsWith('| ' + label));
        assert.ok(row?.includes('`' + file + '`') && row.includes(AUTH_RELATIVE_PATH), label + '的数据库或认证路径有误');
        assert.equal(row.includes('.cache/recycle-bin/'), file === DATABASE, label + '的回收站范围有误');
    }
    assert.ok(content.includes('`' + DRAFT_FORMAT + '`'));
    assert.ok(api.includes('`' + WRITER_SERVICE + '`'));
});

test('设计规范列出的基础色与页面实际使用的 CSS 变量一致', async () => {
    const [design, foundation] = await Promise.all(['DESIGN.md', 'css/01-foundation.css']
        .map(file => readFile(path.join(root, file), 'utf8')));
    const colors = design.match(/^colors:\s*\r?\n((?:  .+\r?\n)+)/m)?.[1];
    assert.ok(colors, '设计规范缺少基础色表');
    const variables = new Map([...foundation.matchAll(/--([\w-]+):\s*(#[\da-f]+);/gi)]
        .map(([, name, value]) => [name, value]));
    for (const line of colors.trimEnd().split(/\r?\n/)) {
        const [, name, color] = line.match(/^  ([\w-]+): "(#[\da-f]+)"$/i) || [];
        assert.ok(name, '无法识别颜色条目 ' + line);
        assert.equal(color, variables.get(name), '--' + name);
    }
});

test('首页列出全部 npm 与部署命令，并包含实际可用的示例截图', async () => {
    const [readme, manifest, deployment] = await Promise.all(['README.md', 'package.json', 'doc/DEPLOYMENT.md']
        .map(file => readFile(path.join(root, file), 'utf8')));
    const commands = new Set(Array.from(readme.matchAll(/\bnpm (?:run )?([a-z:-]+)/g), match => match[1]));
    for (const name of Object.keys(JSON.parse(manifest).scripts)) {
        assert.ok(commands.has(name), '首页缺少 npm 命令 ' + name);
    }
    for (const command of ['up -d --build', 'ps', 'logs', 'stop app', 'down', 'exec app npm run auth:set']) {
        assert.ok(readme.includes('docker compose ' + command), '首页缺少 Compose 命令 ' + command);
    }
    for (const operation of ['backup', 'verify', 'restore']) {
        const command = 'node scripts/deployment-backup.js ' + operation + ' ';
        assert.ok(readme.includes(command) && deployment.includes(command), '缺少运维命令 ' + operation);
    }
    assert.match(readme, /restore .+ --confirm/);
    assert.match(deployment, /## 恢复与回退/);
    assert.match(deployment, /## 迁移已有日记/);
    assert.match(deployment, /kind: compose[\s\S]+route_mode: strip_prefix[\s\S]+container_port: 9000[\s\S]+path: \/readyz[\s\S]+mode: volume/);
    assert.match(deployment, /docker build -t .+/);
    assert.match(deployment, /docker run -d --init/);
    const preview = readme.match(/!\[[^\]]+\]\((doc\/[\w-]+\.jpg)\)/)?.[1];
    assert.ok(preview);
    const image = await readFile(path.join(root, preview));
    assert.equal(image.readUInt16BE(0), 0xffd8);
    assert.equal(image.readUInt16BE(image.length - 2), 0xffd9);
});
