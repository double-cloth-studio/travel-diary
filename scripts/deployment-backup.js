const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { resolveBackupDirectory } = require('./build-data-backup.js');
const { acquireDataLock, exportDataArchive, importDataArchive } = require('../js/data-archive.js');
const { fileSource, writeSource } = require('../js/file-stream.js');
const { ensureDataStructure } = require('../js/data-init.js');
const { DATABASE, withDatabase, loadRecords, replaceRecords } = require('../js/database.js');
const journal = require('../js/file-journal.js');
const { readBackupState, rememberBackup } = require('../js/record-inventory.js');

const ARCHIVES = ['data.zip', 'recycle-bin.zip'];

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

async function recycleEntries(root, relative = '.cache/recycle-bin') {
    const directory = path.join(root, relative);
    try { await ordinaryDirectory(directory); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const entries = [];
    for (const name of await fs.readdir(directory)) {
        const relativeFile = `${relative}/${name}`;
        const file = path.join(root, relativeFile);
        const stat = await fs.lstat(file);
        if (stat.isSymbolicLink()) throw new Error('回收站备份拒绝符号链接。');
        if (stat.isDirectory()) entries.push(...await recycleEntries(root, relativeFile));
        else if (stat.isFile()) entries.push({ name: relativeFile, data: await fileSource(file) });
        else throw new Error('回收站包含不支持的文件类型。');
    }
    return entries;
}

async function outsideRuntime(root, directory) {
    const resolved = await resolveBackupDirectory(directory);
    const relative = path.relative(root, resolved);
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
        throw new Error('运维备份必须位于整个运行目录之外。');
    }
    return resolved;
}

async function backupBundle(root, directory) {
    root = await fs.realpath(root);
    directory = await outsideRuntime(root, directory);
    await fs.mkdir(path.dirname(directory), { recursive: true, mode: 0o700 });
    await fs.mkdir(directory, { mode: 0o700 });
    // 独占创建备份目录，已有目标一律报错。失败时保留不带完整清单的产物供诊断。
    const archive = await exportDataArchive(root);
    const files = {};
    try {
        files['data.zip'] = await writeArchive(path.join(directory, 'data.zip'), archive.stream);
        const { createZipStream } = await import('../js/zip-stream.mjs');
        try { await ordinaryDirectory(path.join(root, '.cache')); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        const entries = await recycleEntries(root);
        const baseline = await readBackupState(root);
        entries.unshift({ name: '.recycle-backup.json', data: Buffer.from(JSON.stringify({ version: 2, baseline })) });
        files['recycle-bin.zip'] = await writeArchive(path.join(directory, 'recycle-bin.zip'), createZipStream(entries));
    } finally { await archive.release(); }
    await verifyArchives(directory, files);
    const temporary = path.join(directory, 'manifest.json.tmp');
    await fs.writeFile(temporary, JSON.stringify({ version: 1, files }, null, 2), { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, path.join(directory, 'manifest.json'));
    return directory;
}

async function verifyBundle(directory) {
    await ordinaryDirectory(directory);
    const manifestFile = path.join(directory, 'manifest.json');
    if (!(await fs.lstat(manifestFile)).isFile()) throw new Error('备份清单必须是普通文件。');
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    if (manifest?.version !== 1) throw new Error('备份版本无效。');
    await verifyArchives(directory, manifest.files);
}

async function verifyArchives(directory, files) {
    const { readZipSource } = await import('../js/zip-stream.mjs');
    for (const name of ARCHIVES) {
        const file = path.join(directory, name);
        const stat = await fs.lstat(file);
        const expected = files?.[name];
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== expected?.bytes || await checksum(file) !== expected.sha256) {
            throw new Error(`备份完整性校验失败：${name}`);
        }
        for (const entry of await readZipSource(await fileSource(file))) {
            // 逐块核对 ZIP CRC，不把媒体整体加载到内存。
            for await (const bytes of entry.data.chunks()) { void bytes; }
        }
    }
}

async function restoreBundle(root, directory, { confirm = false, backupDirectory } = {}) {
    if (!confirm) throw new Error('恢复需要显式确认，并在停止全部服务后执行。');
    if (!backupDirectory) throw new Error('必须指定恢复前备份目录。');
    root = await fs.realpath(root);
    directory = await outsideRuntime(root, directory);
    await verifyBundle(directory);
    await backupBundle(root, backupDirectory);
    const release = await acquireDataLock(root);
    const id = randomBytes(16).toString('hex');
    const stage = path.join(root, `.travel-restore-stage-${id}`);
    const rollback = path.join(root, `.travel-restore-rollback-${id}`);
    const moved = [];
    const installed = [];
    let rollbackFailed = false;
    try {
        await fs.mkdir(stage, { mode: 0o700 });
        await ensureDataStructure(stage);
        const { readZipSource, readSourceText } = await import('../js/zip-stream.mjs');
        const archive = await fileSource(path.join(directory, 'data.zip'));
        const entries = await readZipSource(archive);
        const auth = entries.find(entry => entry.name === '.secrets/auth.json');
        if (!auth) throw new Error('运维备份缺少认证配置。');
        const config = JSON.parse(Buffer.from(await readSourceText(auth.data)).toString('utf8'));
        // 操作系统管理员已通过离线恢复确认，复用现有导入器进行格式及内容校验。
        await importDataArchive(stage, archive, { authenticatedAuthConfig: config, requireProductionAuth: true });
        await fs.rm(path.join(stage, '.cache'), { recursive: true, force: true });
        await fs.mkdir(path.join(stage, '.cache/recycle-bin'), { recursive: true, mode: 0o700 });
        for (const entry of await readZipSource(await fileSource(path.join(directory, 'recycle-bin.zip')))) {
            if (entry.name === '.recycle-backup.json') {
                const meta = JSON.parse(Buffer.from(await readSourceText(entry.data)).toString('utf8'));
                if (meta.version === 2 && meta.baseline?.confirmedAt) {
                    await rememberBackup(stage, meta.baseline.records, { confirmedAt: meta.baseline.confirmedAt });
                } else if (![1, 2].includes(meta.version)) throw new Error('回收站备份版本无效。');
                continue;
            }
            if (!entry.name.startsWith('.cache/recycle-bin/') || /[\\:\x00-\x1f]/.test(entry.name)
                || entry.name.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('回收站备份路径无效。');
            const target = path.join(stage, ...entry.name.split('/'));
            await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
            await writeSource(target, entry.data);
        }
        for (const plan of await require('./migrate-sqlite.js').recyclePlans(stage)) {
            await fs.writeFile(path.join(stage, plan.name), JSON.stringify(plan.manifest));
            await fs.unlink(path.join(stage, plan.index));
        }
        await fs.mkdir(rollback, { mode: 0o700 });
        // 原库持续保存文件事务日志。目录安装完成后一次提交日记、关联与备份基准。
        await fs.mkdir(path.join(rollback, '.diary'), { mode: 0o700 });
        withDatabase(root, db => db.prepare('VACUUM INTO ?').run(path.join(rollback, DATABASE)));
        const records = loadRecords(stage);
        const baseline = await readBackupState(stage);
        for (const name of ['data', '.secrets', '.cache']) {
            try {
                await ordinaryDirectory(path.join(root, name));
                await journal.move(root, path.join(root, name), path.join(rollback, name));
                moved.push(name);
            } catch (error) { if (error.code !== 'ENOENT') throw error; }
            await journal.move(root, path.join(stage, name), path.join(root, name));
            installed.push(name);
        }
        replaceRecords(root, records, undefined, baseline);
        return { rollback, backupDirectory };
    } catch (error) {
        try {
            for (const name of installed.reverse()) await fs.rename(path.join(root, name), path.join(stage, name));
            for (const name of moved.reverse()) await fs.rename(path.join(rollback, name), path.join(root, name));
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
