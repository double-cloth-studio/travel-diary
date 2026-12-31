import { createServer } from 'node:http';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { browserAssets, root } from './browser-assets.js';
import { createFontCache, fontStyles } from './build-fonts.mjs';
import { createAssetHandler } from '../js/asset-handler.js';
import { listenOnFetchSafePort } from '../js/http-listen.js';
import { createExampleDiary } from '../js/example-diary.mjs';

const publicFiles = [
    'example/traveler.webp',
    'assets/catalogs/countries.json', 'assets/catalogs/china-locations.json',
    'assets/fonts/CormorantSC-Bold.ttf', 'assets/fonts/CormorantSC-OFL.txt',
    'assets/fonts/LXGWWenKaiMono-Regular.ttf', 'assets/fonts/LXGWWenKaiMono-Medium.ttf',
    'assets/fonts/SourceCodePro-Regular.ttf', 'assets/fonts/SourceCodePro-Bold.ttf',
    'assets/images/backgrounds/body-background-travel-diary.webp',
    'assets/images/pages/leather-mountain-cover.webp', 'assets/images/pages/left-page-ledger-travel-diary.webp',
    'assets/images/pages/left-page-profile-travel-diary.webp',
    'assets/textures/paper-grain.png', 'assets/textures/paper-worn-edge.svg'
];

// 从空目录开始，只装入前端依赖和示例实际使用的资源。任何情况下都不复制运行目录。
export async function buildExample(parent = tmpdir(), { compressFonts = false } = {}) {
    const site = await mkdtemp(join(parent, 'travel-diary-example-'));
    try {
        for (const [file, { updated }] of browserAssets()) {
            const target = join(site, file);
            await mkdir(dirname(target), { recursive: true });
            let content = updated;
            if (file === 'index.html') {
                content = content.replace('<html ', '<html data-edition="example" ')
                    .replace('<title>Travel Diary</title>', '<title>旅行笔记 · 示例手账</title>')
                    .replace('所行之处，皆有所记', '示例手账 · 刷新后还原');
                if (!content.includes('data-edition="example"')) throw new Error('无法设置示例入口。');
            }
            await writeFile(target, content, { flag: 'wx' });
        }
        const files = new Set(publicFiles);
        for (const { record } of createExampleDiary()) {
            for (const name of [...record.photos, ...(record.videos || [])]) {
                if (!/^[a-z0-9-]+\.(webp|webm)$/.test(name)) throw new Error('示例附件名称无效。');
                files.add('example/' + name);
            }
        }
        for (const file of files) {
            const source = join(root, file);
            if (await realpath(source) !== source) throw new Error('示例资源不能指向别处：' + file);
            const target = join(site, file);
            await mkdir(dirname(target), { recursive: true });
            await copyFile(source, target);
        }
        if (compressFonts) {
            // 只收集这份静态站点的文字，不复用个人站点缓存或发布缓存元数据。
            await createFontCache(site).build({ subsetMode: true });
            const fonts = join(site, '.cache', 'fonts');
            for (const file of await readdir(fonts)) {
                if (/\.(css|woff2)$/.test(file)) await copyFile(join(fonts, file), join(site, 'assets/fonts', file));
            }
            await rm(join(site, '.cache'), { recursive: true });
        } else {
            // 本机直接使用随站点分发的字体，免去每次启动的压缩等待。
            await writeFile(join(site, 'assets/fonts/diary-kai-core.css'), fontStyles([], { sourceOnly: true }));
        }
        return site;
    } catch (error) {
        await rm(site, { recursive: true, force: true });
        throw error;
    }
}

export async function serveExample(site, port = 9001) {
    const assets = createAssetHandler(site);
    const server = createServer((req, res) => {
        if (!['GET', 'HEAD'].includes(req.method)) {
            res.writeHead(405, { Allow: 'GET, HEAD' }).end();
            return;
        }
        // 不进入主站的字体生成、预览缓存和管理 API 路由。
        const url = URL.parse(req.url, 'http://localhost');
        if (!url || !/^\/(?:index\.html|(?:assets|example|css|js)\/[\w./-]+)?$/.test(url.pathname)) {
            res.writeHead(404).end();
            return;
        }
        void assets(req, res).catch(() => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
        });
    });
    if (port === 0) await listenOnFetchSafePort(server);
    else {
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
    }
    return server;
}

async function main() {
    const { values } = parseArgs({ options: { build: { type: 'boolean' }, port: { type: 'string' } } });
    const port = Number(values.port ?? 9001);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('请指定有效端口。');
    if (values.build) {
        const parent = join(root, 'dist');
        await mkdir(parent, { recursive: true });
        if (await realpath(parent) !== parent) throw new Error('输出目录不能指向别处。');
        console.log(await buildExample(parent, { compressFonts: true }));
        return;
    }
    const site = await buildExample();
    try {
        const server = await serveExample(site, port);
        console.log('示例手账已启动，刷新后恢复原样。http://127.0.0.1:' + server.address().port + '/');
        const stop = () => server.close();
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
        await once(server, 'close');
    } finally {
        await rm(site, { recursive: true, force: true });
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
