const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { resolveBackupDirectory } = require('./build-data-backup.js');
const { acquireDataLock } = require('../js/data-lock.js');
const { validateImportedRecords, validatePortablePaths, collectFiles, archiveAuth } = require('../js/data-archive.js');
const { inspectDatabase, installDatabase, MAX_DATABASE_BYTES } = require('../js/archive-database.js');
const { ordinaryPath, safeArchivePath } = require('../js/data-path.js');
const { AUTH_RELATIVE_PATH } = require('../js/auth.js');
const { fileSource, writeSource } = require('../js/file-stream.js');
const { DATABASE, withDatabase } = require('../js/database.js');
const journal = require('../js/file-journal.js');
const { createZipStream, readZipSource, readSourceText } = require('../js/zip-stream.mjs');
const { tmpdir } = require('node:os');

async function checksum(file) {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(file)) hash.update(bytes);
    return hash.digest('hex');
}

async function writeArchive(file, chunks) {
    const hash = createHash('sha256');
    let bytes = 0;
    const input = Readable.from(chunks);
    input.on('data', chunk => {
        bytes += chunk.length;
        hash.update(chunk);
    });
    await pipeline(input, createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    return { bytes, sha256: hash.digest('hex') };
}

async function ordinaryDirectory(directory) {
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`必须是普通目录：${directory}`);
}

async function outsideRuntime(root, directory) {
    const resolved = await resolveBackupDirectory(directory);
    const relative = path.relative(root, resolved);
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
        throw new Error('运维备份必须位于整个运行目录之外。');
    }
    return resolved;
}

function snapshot(root, destination) {
    withDatabase(root, db => db.prepare('VACUUM INTO ?').run(destination));
}

async function backupBundle(root, directory) {
    root = await fs.realpath(root);
    const release = await acquireDataLock(root);
    try { return await backupLocked(root, directory); }
    finally { await release(); }
}

async function backupLocked(root, directory) {
    directory = await outsideRuntime(root, directory);
    await fs.mkdir(path.dirname(directory), { recursive: true, mode: 0o700 });
    await fs.mkdir(directory, { mode: 0o700 });
    const file = path.join(directory, 'snapshot.sqlite');
    snapshot(root, file);
    try {
        const { batches } = inspectDatabase(file, 'site');
        const auth = await ordinaryPath(root, AUTH_RELATIVE_PATH);
        const stat = await fs.lstat(auth);
        if (stat.nlink !== 1 || stat.size > 4096) throw new Error('认证配置必须是独立普通文件。');
        const entries = [{ name: DATABASE, data: await fileSource(file) },
            { name: AUTH_RELATIVE_PATH, data: await fileSource(auth) },
            ...await collectFiles(await ordinaryPath(root, 'data', true))];
        const prefix = '.cache/recycle-bin';
        let recycle;
        try { recycle = await ordinaryPath(root, prefix, true); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        const ids = new Set(batches.map(item => item.id));
        const names = recycle ? await fs.readdir(recycle) : [];
        if (names.length !== ids.size || names.some(name => !ids.has(name))) throw new Error('回收目录与数据库不一致。');
        // 枚举实物，逐项与快照比对。漏存、孤立文件、链接和长度不一致都不能发布备份。
        if (recycle) entries.push(...await collectFiles(recycle, undefined, undefined, prefix));
        const result = await writeArchive(path.join(directory, 'data.zip'), createZipStream(entries));
        await verifyArchive(directory, result);
        const temporary = path.join(directory, 'SHA256SUMS.tmp');
        await fs.writeFile(temporary, `${result.sha256}  data.zip\n`, { flag: 'wx', mode: 0o600 });
        await fs.rename(temporary, path.join(directory, 'SHA256SUMS'));
        return directory;
    } finally { await fs.unlink(file); }
}

async function verifyBundle(directory, stage) {
    await ordinaryDirectory(directory);
    const sums = path.join(directory, 'SHA256SUMS');
    const stat = await fs.lstat(sums);
    if (!stat.isFile() || stat.size !== 75) throw new Error('备份校验清单无效。');
    const match = /^([a-f0-9]{64})  data\.zip\n$/.exec(await fs.readFile(sums, 'utf8'));
    if (!match) throw new Error('备份校验清单无效。');
    await verifyArchive(directory, { sha256: match[1] }, stage);
}

async function verifyArchive(directory, expected, stage) {
    const file = path.join(directory, 'data.zip');
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || (expected.bytes !== undefined && stat.size !== expected.bytes)
        || await checksum(file) !== expected.sha256) throw new Error('备份完整性校验失败：data.zip');
    const entries = await readZipSource(await fileSource(file));
    validatePortablePaths(entries, 400, '备份路径冲突。');
    const index = entries.find(entry => entry.name === DATABASE);
    const auth = entries.find(entry => entry.name === AUTH_RELATIVE_PATH);
    if (!index || index.data.size > MAX_DATABASE_BYTES || !auth || auth.data.size > 4096) throw new Error('备份缺少有效数据库或认证配置。');
    archiveAuth(await readSourceText(auth.data), { requireProduction: true });
    const work = stage || await fs.mkdtemp(path.join(tmpdir(), 'travel-check-'));
    try {
        const snapshot = path.join(work, DATABASE);
        await fs.mkdir(path.dirname(snapshot), { mode: 0o700 });
        await writeSource(snapshot, index.data);
        const { records, batches } = inspectDatabase(snapshot, 'site');
        await validateImportedRecords(records, entries);
        const files = new Map();
        if (stage) for (const name of ['data','.secrets','.cache/recycle-bin']) {
            await fs.mkdir(path.join(work, name), { recursive: true, mode: 0o700 });
        }
        for (const item of batches) {
            const prefix = '.cache/recycle-bin/' + item.id;
            if (stage) await fs.mkdir(path.join(work, prefix), { mode: 0o700 });
            for (const part of item.files) {
                if (!safeArchivePath(part.path) || !part.path.startsWith('data/')) throw new Error('回收站备份路径无效。');
                files.set(prefix + '/' + part.path, part.size);
            }
            for (const role of ['records','mediaReferences','displayRecords']) await validateImportedRecords(item[role] || []);
        }
        for (const entry of entries) {
            if (entry === index) continue;
            if (files.has(entry.name)) {
                if (files.get(entry.name) !== entry.data.size) throw new Error('回收文件长度无效。');
                files.delete(entry.name);
            } else if (entry !== auth && !safeArchivePath(entry.name)) {
                throw new Error('备份路径无效。');
            }
            if (stage) {
                const target = path.join(stage, entry.name);
                await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
                await writeSource(target, entry.data);
                if (entry === auth) await fs.chmod(target, 0o600);
            } else {
                // 顺序消费每个字节源，触发 ZIP CRC 检查，不缓存整段媒体。
                for await (const bytes of entry.data.chunks()) { void bytes; }
            }
        }
        if (files.size) throw new Error('回收站备份缺少文件。');
    } finally { if (!stage) await fs.rm(work, { recursive: true, force: true }); }
}

async function restoreBundle(root, directory, { confirm = false, backupDirectory } = {}) {
    if (!confirm) throw new Error('恢复需要显式确认，并在停止全部服务后执行。');
    if (!backupDirectory) throw new Error('必须指定恢复前备份目录。');
    root = await fs.realpath(root);
    directory = await outsideRuntime(root, directory);
    const release = await acquireDataLock(root);
    const id = randomBytes(16).toString('hex');
    const stage = path.join(root, `.travel-restore-stage-${id}`);
    const rollback = path.join(root, `.travel-restore-rollback-${id}`);
    const moved = [];
    let rollbackFailed = false;
    try {
        await fs.mkdir(stage, { mode: 0o700 });
        await verifyBundle(directory, stage);
        await backupLocked(root, backupDirectory);
        await fs.mkdir(rollback, { mode: 0o700 });
        await fs.mkdir(path.join(rollback, '.diary'), { mode: 0o700 });
        snapshot(root, path.join(rollback, DATABASE));
        for (const name of ['data', '.secrets', '.cache']) {
            const current = path.join(root, name);
            const previous = path.join(rollback, name);
            const next = path.join(stage, name);
            try {
                await ordinaryDirectory(current);
                await journal.move(root, current, previous);
                moved.push([previous, current]);
            } catch (error) { if (error.code !== 'ENOENT') throw error; }
            await journal.move(root, next, current);
            moved.push([current, next]);
        }
        installDatabase(root, path.join(stage, DATABASE), { site: true });
        return { rollback, backupDirectory };
    } catch (error) {
        try {
            for (const [from, to] of moved.reverse()) await fs.rename(from, to);
        } catch (rollbackError) {
            rollbackFailed = true;
            throw new Error(`恢复及回退失败，保持停机并保留 ${stage} 和 ${rollback}：${rollbackError.message}`, { cause: error });
        }
        throw error;
    } finally {
        try {
            if (!rollbackFailed) await fs.rm(stage, { recursive: true, force: true });
        } finally { await release({ preserve: rollbackFailed }); }
    }
}

async function main() {
    process.umask(0o077);
    const [command, root, directory, backupDirectory, confirmation] = process.argv.slice(2);
    if (command === 'verify' && root && !directory) await verifyBundle(path.resolve(root));
    else if (command === 'backup' && root && directory && !backupDirectory) console.log(await backupBundle(root, directory));
    else if (command === 'restore' && root && directory && backupDirectory && confirmation === '--confirm') {
        console.log(JSON.stringify(await restoreBundle(root, directory, { confirm: true, backupDirectory })));
    } else throw new Error('用法 deployment-backup.js backup 运行目录 输出目录 | verify 备份目录 | restore 运行目录 备份目录 恢复前备份目录 --confirm');
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { backupBundle, verifyBundle, restoreBundle };
