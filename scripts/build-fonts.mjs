import { createHash, randomBytes } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { compressFont, subsetFont, readCmap, unicodeRanges } from './font-tools.mjs';
import { APP_ROOT, parseDirectoryArgs } from '../js/command-options.js';

const textExtensions = new Set(['.html', '.css', '.js', '.mjs', '.json', '.md']);
const excludedDirs = new Set(['.git', '.github', '.diary', '.secrets', '.cache', '.codex', '.playwright-cli', 'node_modules', '_site', 'dist', 'build', 'coverage', 'tmp', 'temp', 'output', 'test-results', 'playwright-report', 'logs', 'screenshots']);
const commonUnicodeRanges = 'U+0000-00FF,U+2000-206F,U+3000-303F';
const fontJobs = [
    { name: 'CormorantSC-Bold', family: 'Archive Seal', weight: 700 },
    { name: 'LXGWWenKaiMono-Regular', family: 'Diary Kai', weight: 400 },
    { name: 'LXGWWenKaiMono-Medium', family: 'Diary Kai', weight: 700 },
    { name: 'SourceCodePro-Regular', family: 'Archive Code', weight: 400 },
    { name: 'SourceCodePro-Bold', family: 'Archive Code', weight: 700 }
];
const implementationHash = hash(Buffer.concat([
    readFileSync(fileURLToPath(import.meta.url)),
    readFileSync(new URL('./font-tools.mjs', import.meta.url)),
    readFileSync(new URL('../assets/wasm/sources.json', import.meta.url))
]));

function hash(value) {
    return createHash('sha256').update(value).digest('hex');
}

function fileVersion(stat) {
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.birthtimeNs].join(':');
}

async function readVersionedFile(file, version, read) {
    // 不支持 O_NOFOLLOW 的平台仍通过已打开句柄的文件身份核对枚举结果。
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
        const stat = await handle.stat({ bigint: true });
        if (!stat.isFile()) throw Object.assign(new Error('字体输入必须是项目内的普通文件。'), { status: 403 });
        if (fileVersion(stat) !== version) throw new Error('字体输入已发生变化，请重试。');
        const result = await read(handle);
        if (fileVersion(await handle.stat({ bigint: true })) !== version) throw new Error('读取期间字体输入发生变化，请重试。');
        return result;
    } finally { await handle.close(); }
}

async function collectProjectText(root, appRoot, coreOnly, cache) {
    const ignored = coreOnly ? new Set([...excludedDirs, 'assets', 'vendor', 'tests', 'doc', 'scripts']) : excludedDirs;
    const files = [];
    const versions = createHash('sha256');
    async function collect(base, directory = base) {
        const entries = await readdir(directory, { withFileTypes: true });
        for (const entry of entries.sort((first, second) => first.name < second.name ? -1 : first.name > second.name ? 1 : 0)) {
            // 分目录时只读当前站点的正文，忽略程序旁的其他日记及旧卷中的源码。
            if (root !== appRoot && directory === base) {
                if (base === root ? entry.name !== 'data' : !['index.html', 'js', 'css', 'assets'].includes(entry.name)) continue;
            }
            const fullPath = join(directory, entry.name);
            if (entry.isDirectory()) {
                if (!ignored.has(entry.name) && !entry.name.startsWith('.travel-')) await collect(base, fullPath);
            } else if (entry.isFile() && textExtensions.has(extname(entry.name)) && !entry.name.includes('.test.')) {
                const stat = await lstat(fullPath, { bigint: true });
                if (!stat.isFile()) continue;
                const version = fileVersion(stat);
                files.push({ base, fullPath, version });
                versions.update(fullPath).update(`\0${version}\0`);
            }
        }
    }
    await collect(appRoot);
    if (root !== appRoot) await collect(root);
    const version = versions.digest('hex');
    const previous = cache.get(coreOnly);
    if (previous?.version === version) return previous.text;
    const characters = new Set(['\n']);
    for (const { base, fullPath, version } of files) {
        for (const character of relative(base, fullPath).replaceAll('\\', '/')) characters.add(character);
        await readVersionedFile(fullPath, version, async handle => {
            for await (const chunk of handle.createReadStream({ encoding: 'utf8', autoClose: false })) {
                for (const character of chunk) characters.add(character);
            }
        });
    }
    // 字形仅取决于字符集合，调整段落顺序或重复用字无需重新压缩。
    const text = [...characters].sort().join('');
    cache.set(coreOnly, { version, text });
    return text;
}

// 和媒体缓存一样逐级检查目录，禁止链接将读写引向项目外。
async function safePath(root, path, createParents = false) {
    const parts = path.split('/');
    let current = root;
    let stat;
    for (const [index, part] of parts.entries()) {
        current = join(current, part);
        const parent = index < parts.length - 1;
        if (parent && createParents) await mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error; });
        try { stat = await lstat(current, { bigint: true }); }
        catch (error) {
            if (createParents && !parent && error.code === 'ENOENT') return { file: current };
            throw error;
        }
        if (stat.isSymbolicLink() || (parent ? !stat.isDirectory() : !stat.isFile())) {
            throw Object.assign(new Error('字体路径必须是项目内的普通文件。'), { status: 403 });
        }
    }
    return { file: current, stat };
}

async function atomicWrite(path, content) {
    const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`;
    try {
        await writeFile(temporary, content, { flag: 'wx' });
        await rename(temporary, path);
    } finally {
        await unlink(temporary).catch(() => {});
    }
}

export function fontStyles(cores = [], { sourceOnly = false } = {}) {
    const styles = fontJobs.map(job => `@font-face {
    font-family: "${job.family}";
    src: ${sourceOnly ? '' : `url("./${job.name}.woff2") format("woff2"), `}url("../../assets/fonts/${job.name}.ttf") format("truetype");
    font-weight: ${job.weight};
    font-style: normal;
    font-display: swap;
}`);
    for (const { job, data, ranges } of cores) {
        styles.push(`@font-face {
    font-family: "${job.family}";
    src: url("./${job.name}-core.woff2?v=${hash(data).slice(0, 12)}") format("woff2"), url("./${job.name}.woff2") format("woff2"), url("../../assets/fonts/${job.name}.ttf") format("truetype");
    font-weight: ${job.weight};
    font-style: normal;
    font-display: swap;
    unicode-range: ${ranges};
}`);
    }
    return Buffer.from(`/* 自动生成的字体缓存。 */\n${styles.join('\n\n')}\n`);
}

async function buildFont({ source, text, subset, ranges, core }) {
    const input = Buffer.from(source);
    const font = subset ? await subsetFont(input, text, ranges) : input;
    return { data: await compressFont(font), ranges: core ? unicodeRanges(readCmap(font)) : undefined };
}

function buildInBackground(options) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: { fontBuild: options } });
        let received = false;
        worker.once('message', result => {
            received = true;
            resolve({ ...result, data: Buffer.from(result.data) });
        });
        worker.once('error', reject);
        worker.once('exit', code => {
            if (!received) reject(new Error(`字体生成任务退出，退出码为 ${code}。`));
        });
    });
}

export function createFontCache(root, { appRoot = root, background = false } = {}) {
    const pending = new Map();
    const textCache = new Map();
    const pendingText = new Map();
    const sourceHashes = new Map();

    function scanText(coreOnly) {
        if (!pendingText.has(coreOnly)) {
            const task = collectProjectText(root, appRoot, coreOnly, textCache).finally(() => pendingText.delete(coreOnly));
            pendingText.set(coreOnly, task);
        }
        return pendingText.get(coreOnly);
    }

    async function readSource({ file, stat }) {
        const version = fileVersion(stat);
        const data = await readVersionedFile(file, version, handle => handle.readFile());
        const digest = hash(data);
        sourceHashes.set(file, { version, digest });
        return { data, digest };
    }

    async function generate(name, subsetMode, projectText) {
        const core = name.endsWith('-core.woff2');
        const job = fontJobs.find(job => `${job.name}${core ? '-core' : ''}.woff2` === name);
        if (!job || (core && job.family !== 'Diary Kai')) {
            throw Object.assign(new Error('无效的字体缓存路径。'), { status: 404 });
        }
        const sourceName = `assets/fonts/${job.name}.ttf`;
        const input = await safePath(appRoot, sourceName);
        const known = sourceHashes.get(input.file);
        let source;
        if (known?.version !== fileVersion(input.stat)) source = await readSource(input);
        const text = core || subsetMode ? await projectText() : '';
        const signatureFor = digest => hash(`${digest}:${implementationHash}:${core}:${subsetMode}:${text}`);
        let signature = signatureFor(source?.digest ?? known.digest);
        const output = `.cache/fonts/${name}`;
        try {
            const metadata = JSON.parse(await readFile((await safePath(root, `${output}.json`)).file, 'utf8'));
            if (metadata?.signature === signature) {
                const data = await readFile((await safePath(root, output)).file);
                if (metadata.hash === hash(data)) return { job, data, digest: metadata.hash, ranges: metadata.ranges, cached: true };
            }
        } catch (error) {
            if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        }
        if (!source) {
            // 重建时按实际读入的字节生成签名，覆盖校验磁盘缓存期间可能发生的字体替换。
            source = await readSource(await safePath(appRoot, sourceName));
            signature = signatureFor(source.digest);
        }
        const options = { source: source.data, text, subset: core || subsetMode, core,
            ranges: job.family === 'Diary Kai' ? commonUnicodeRanges : 'U+0000-00FF,U+2000-206F' };
        // 服务端压缩放入内置 Worker，避免大字库阻塞页面、媒体和认证请求。
        const { data, ranges } = await (background ? buildInBackground(options) : buildFont(options));
        const destination = await safePath(root, output, true);
        const metadataPath = await safePath(root, `${output}.json`, true);
        await atomicWrite(destination.file, data);
        const digest = hash(data);
        await atomicWrite(metadataPath.file, JSON.stringify({ signature, hash: digest, ranges }));
        return { job, data, digest, ranges, cached: false };
    }

    async function ensure(name, subsetMode = false, projectText = () => scanText(true)) {
        // 相同文件的请求共享任务，不同构建模式等待后重新校验缓存。
        let previous;
        while ((previous = pending.get(name))) {
            if (previous.subsetMode === subsetMode) return previous.task;
            await previous.task.catch(() => {});
        }
        const task = generate(name, subsetMode, projectText);
        const entry = { task, subsetMode };
        pending.set(name, entry);
        try { return await task; }
        finally { if (pending.get(name) === entry) pending.delete(name); }
    }

    async function styles(strict = false, report) {
        const cores = [];
        let text;
        const projectText = () => text ??= scanText(true);
        for (const job of fontJobs.filter(job => job.family === 'Diary Kai')) {
            const name = `${job.name}-core.woff2`;
            try {
                const result = await ensure(name, false, projectText);
                cores.push(result);
                report?.(name, result.cached);
            }
            catch (error) { if (strict) throw error; }
        }
        const data = fontStyles(cores);
        try {
            const { file: destination } = await safePath(root, '.cache/fonts/diary-kai-core.css', true);
            // 内容相同则复用文件，避免无意义地改变缓存时间。
            const existing = await readFile(destination).catch(error => { if (error.code !== 'ENOENT') throw error; });
            const cached = existing?.equals(data) === true;
            if (!cached) await atomicWrite(destination, data);
            report?.('diary-kai-core.css', cached);
        } catch (error) { if (strict) throw error; }
        return data;
    }

    // 字体命中或重建时都已核过同一份字节。响应头和磁盘清单复用摘要，CSS 单独计算。
    async function getAsset(name) {
        const { data, digest } = name === 'diary-kai-core.css' ? { data: await styles() } : await ensure(name);
        return { data, etag: '"' + (digest ?? hash(data)) + '"' };
    }

    return {
        getAsset,
        async get(name) { return (await getAsset(name)).data; },
        async build({ coreOnly = false, subsetMode = false, log } = {}) {
            const total = (coreOnly ? 0 : fontJobs.length) + fontJobs.filter(job => job.family === 'Diary Kai').length + 1;
            let completed = 0;
            const report = (name, cached) => {
                completed += 1;
                log?.(`[${completed}/${total}] ${cached ? '缓存有效' : '已生成'}：.cache/fonts/${name}`);
            };
            log?.(`开始处理字体缓存，共 ${total} 项。`);
            if (!coreOnly) {
                let text;
                const projectText = () => text ??= scanText(false);
                for (const job of fontJobs) {
                    const name = `${job.name}.woff2`;
                    const result = await ensure(name, subsetMode, projectText);
                    report(name, result.cached);
                }
            }
            await styles(true, report);
        }
    };
}

async function main() {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) {
        console.log('用法 npm run fonts -- [--dir 运行目录] [--core | --subset]');
        return;
    }
    const { root, args } = parseDirectoryArgs(argv);
    const unknown = args.filter(argument => !['--subset', '--core'].includes(argument));
    if (unknown.length) throw new Error(`未知参数：${unknown.join(', ')}。可用参数为 --subset 或 --core。`);
    if (args.includes('--subset') && args.includes('--core')) throw new Error('--subset 与 --core 不能同时使用。');
    const cache = createFontCache(await realpath(root), { appRoot: APP_ROOT });
    await cache.build({ coreOnly: args.includes('--core'), subsetMode: args.includes('--subset'), log: console.log });
    console.log('字体缓存已生成：.cache/fonts/');
}

if (!isMainThread && workerData?.fontBuild) {
    buildFont(workerData.fontBuild).then(result => parentPort.postMessage(result)).catch(error => { throw error; });
} else if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
