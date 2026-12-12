import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

test('项目文档中的相对链接及本地标题锚点有效', async () => {
    const files = ['README.md', 'assets/wasm/README.md'];
    if (existsSync(path.join(root, 'AGENTS.md'))) files.push('AGENTS.md');
    for (const entry of await readdir(path.join(root, 'doc'), { recursive: true, withFileTypes: true })) {
        if (entry.isFile() && /\.md$/i.test(entry.name)) {
            files.push(path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
        }
    }
    const pages = new Map();
    for (const file of files) pages.set(file, parseDocument(await readFile(path.join(root, file), 'utf8')));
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
