const database = require('./database.js');
const journal = require('./file-journal.js');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const fileSystem = require('node:fs');
const { readRecords } = require('./record-inventory.js');
const { ordinaryPath, checkedDirectory, fileKey } = require('./data-path.js');
const { acquireDataLock } = require('./data-lock.js');
const { fileVersion: statVersion } = require('./file-stream.js');

const BASE = '.cache/recycle-bin';
const failure = message => Object.assign(new Error(message), { status: 409 });
const digestCache = new Map();

function safeDataPath(name) {
    if (typeof name !== 'string' || !name.startsWith('data/') || name.split('/').some(part => !part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part))) throw failure('回收站中的文件路径无效。');
    return name;
}

function ensureParent(root, name) {
    return checkedDirectory(root, path.posix.dirname(name), true);
}

async function dataFiles(root, directory = 'data') {
    let source;
    try { source = await ordinaryPath(root, directory, true); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const files = [];
    for (const item of await fs.readdir(source, { withFileTypes: true })) {
        const name = `${directory}/${item.name}`;
        if (item.isDirectory() && !item.isSymbolicLink()) files.push(...await dataFiles(root, name));
        else { await ordinaryPath(root, name); files.push({ path: name }); }
    }
    return files;
}

function insertBatch(db, item) {
    db.prepare('INSERT INTO recycle_batch VALUES(?,?,?,?)').run(item.id, item.kind, item.title, item.createdAt);
    const insert = db.prepare('INSERT INTO recycle_file VALUES(?,?,?,?)');
    item.files.forEach((file, i) => insert.run(item.id, i, safeDataPath(file.path), file.size));
    const save = database.recordWriter(db, { history: true });
    for (const role of ['records', 'mediaReferences', 'displayRecords']) {
        item[role]?.forEach((record, i) => save(record, i, item.id, role));
    }
}

function readBatches(db, id) {
    const args = id ? [id] : [];
    const batches = new Map();
    for (const row of db.prepare('SELECT * FROM recycle_batch ' + (id ? 'WHERE id=? ' : '') + 'ORDER BY created_at DESC,id').iterate(...args)) {
        batches.set(row.id, { id: row.id, kind: row.kind, title: row.title, createdAt: row.created_at,
            records: [], mediaReferences: [], files: [], ...(row.kind === 'snapshot' ? { displayRecords: [] } : {}) });
    }
    const where = id ? 'WHERE batch=?' : '';
    for (const file of db.prepare(`SELECT * FROM recycle_file ${where} ORDER BY batch,ordinal`).iterate(...args)) {
        batches.get(file.batch).files.push({ path: safeDataPath(file.path), size: file.size });
    }
    for (const { batch, role, record } of database.queryRecords(db, where, args, { history: true })) {
        (batches.get(batch)[role] ??= []).push(record);
    }
    return [...batches.values()];
}

// 文件移动先写日志，批次变更只确认本组移动，不能提前提交外层正在编辑的正文。
async function publishBatches(root, moves, change) {
    const moved = [];
    try {
        for (const [from, to] of moves) {
            const seq = await journal.move(root, from, to);
            moved.push({ from, to, seq });
        }
        database.withDatabase(root, db => database.transaction(db, () => {
            change(db);
            const done = db.prepare('DELETE FROM file_operation WHERE seq=?');
            for (const { seq } of moved) done.run(seq);
        }));
    } catch (error) {
        for (const { from, to } of moved.reverse()) await fs.rename(to, from);
        throw error;
    }
}

async function discardRecycle(root, ids) {
    if (!Array.isArray(ids)) ids = [ids];
    const moves = [];
    for (const id of ids) {
        if (!/^[a-f0-9]{32}$/.test(id)) throw failure('回收项目无效。');
        const from = await ordinaryPath(root, `${BASE}/${id}`, true);
        moves.push([from, path.join(root, '.cache/.purge-' + id)]);
    }
    await publishBatches(root, moves, db => {
        const drop = db.prepare('DELETE FROM recycle_batch WHERE id=?');
        for (const id of ids) if (!drop.run(id).changes) throw failure('回收项目不存在。');
    });
    for (const [, directory] of moves) await fs.rm(directory, { recursive: true });
}

// 调用方持有数据锁，先完整留存，再提交删除；失败时可以丢弃本次留存。
async function captureRecycle(root, { title, kind = 'files', records = [], mediaReferences = [], displayRecords = [], files, sourceVersions }) {
    if (kind === 'snapshot') {
        files = await dataFiles(root);
        displayRecords = database.loadRecords(root);
    }
    const id = randomBytes(16).toString('hex');
    // 先暂存文件，再移动并提交批次。未发布的目录不会作为回收项目读取。
    await checkedDirectory(root, BASE, true);
    const prefix = `.cache/.recycle-${id}`;
    const manifest = { id, kind, title, records, mediaReferences, createdAt: new Date().toISOString(), files: [] };
    if (displayRecords.length || kind === 'snapshot') manifest.displayRecords = displayRecords;
    try {
        await fs.mkdir(path.join(root, prefix), { mode: 0o700 });
        for (const file of files || []) {
            safeDataPath(file.path);
            let source;
            try { source = await ordinaryPath(root, file.source || file.path); }
            catch (error) { if (error.code === 'ENOENT' && file.optional) continue; throw error; }
            const target = `${prefix}/${file.path}`;
            await ensureParent(root, target);
            // 批量删除时，多篇日记可能共用原件。移动前按第一次复制的版本复核。
            const stat = await fs.stat(source, { bigint: true });
            if (sourceVersions && !sourceVersions.has(fileKey(source))) sourceVersions.set(fileKey(source), statVersion(stat));
            await fs.copyFile(source, path.join(root, target), fs.constants.COPYFILE_EXCL);
            manifest.files.push({ path: file.path, size: Number(stat.size) });
        }
        await publishBatches(root, [[path.join(root, prefix), path.join(root, BASE, id)]], db => insertBatch(db, manifest));
        return id;
    } catch (error) {
        await fs.rm(path.join(root, prefix), { recursive: true, force: true });
        throw error;
    }
}

async function readRecycleBin(root) {
    const items = database.withDatabase(root, db => database.transaction(db, () => readBatches(db), false), { readOnly: true });
    let names = [];
    try { names = await fs.readdir(await ordinaryPath(root, BASE, true)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const ids = new Set(items.map(item => item.id));
    for (const name of names) await ordinaryPath(root, `${BASE}/${name}`, true);
    if (ids.size !== names.length || names.some(name => !ids.has(name))) throw failure('回收站目录与数据库清单不一致，请保留文件并检查。');
    for (const value of items) {
        const { id } = value;
        for (const file of value.files) {
            safeDataPath(file.path);
            let source;
            try { source = await ordinaryPath(root, `${BASE}/${id}/${file.path}`); }
            catch (error) { if (error.code === 'ENOENT') throw failure('回收站文件缺失，请保留现有内容并检查。'); throw error; }
            const stat = await fs.stat(source);
            file.size = stat.size;
            file.modified = stat.mtimeMs;
        }
    }
    // 目录是可单独选择的逻辑项目，没有对应的磁盘文件。
    for (const item of items) {
        if (item.kind === 'snapshot') {
            item.files.push({ path: '@diary', size: 0 });
        }
    }
    return { items, currentRecords: await readRecords(root), totalBytes: items.flatMap(item => item.files).reduce((sum, file) => sum + file.size, 0),
        revision: createHash('sha256').update(JSON.stringify(items)).digest('hex') };
}

async function fileVersion(file) {
    const stat = await fs.stat(file, { bigint: true });
    return statVersion(stat);
}

async function fileDigest(file) {
    const version = await fileVersion(file);
    const cached = digestCache.get(file);
    if (cached?.version === version) return cached.digest;
    const hash = createHash('sha256');
    for await (const bytes of fileSystem.createReadStream(file)) hash.update(bytes);
    if (await fileVersion(file) !== version) throw failure('比较期间文件已变化，请重新预览。');
    const digest = hash.digest('hex');
    // 大小、纳秒时间戳和文件身份共同校验缓存，限制条目数避免长期占用内存。
    digestCache.delete(file);
    digestCache.set(file, { version, digest });
    if (digestCache.size > 10000) digestCache.delete(digestCache.keys().next().value);
    return digest;
}

async function recycleFile(root, id, name) {
    if (!/^[a-f0-9]{32}$/.test(id || '')) throw failure('回收项目无效。');
    safeDataPath(name);
    const found = database.withDatabase(root, db => db.prepare('SELECT 1 FROM recycle_file WHERE batch=? AND path=?').get(id, name), { readOnly: true });
    if (!found) throw failure('该文件不属于这个回收项目。');
    return ordinaryPath(root, `${BASE}/${id}/${name}`);
}

async function checkRestoreCapacity(records) {
    const { MAXIMUM_RECORDS } = await import('./file-limits.mjs');
    if (!Array.isArray(records)) throw failure('回收批次中的日记目录无效。');
    if (records.length > MAXIMUM_RECORDS) throw failure(`恢复后日记将超过 ${MAXIMUM_RECORDS} 篇，请减少选择或先整理现有记录。`);
}

async function restoredRecords(root, item, targetDescMd, replace = false, records) {
    const current = records || await readRecords(root);
    const { matchRecord } = await import('./record-identity.mjs');
    for (const record of item.records) if (!replace && matchRecord(record, current)) throw failure('这篇日记已存在，请先处理当前记录再恢复，未覆盖任何内容。');
    const next = current.map(record => ({ ...record }));
    const files = item.files.map(file => ({ ...file, sourcePath: file.sourcePath || file.path }));
    let references = item.mediaReferences || [];
    // 独立文件没有关联信息，由用户明确指定日记，避免猜测或替换整份索引。
    if (targetDescMd) {
        if (item.kind !== 'files' || references.length) throw failure('这个项目无需指定恢复日记。');
        const target = next.find(record => record.desc_md === targetDescMd);
        if (!target) throw failure('目标日记已不存在，请刷新后重试。');
        const saved = { ...target };
        for (const [folder, list, prefix] of [['photo_folder', 'photos', 'data/photos/'], ['video_folder', 'videos', 'data/videos/']]) {
            const media = files.filter(file => file.path.startsWith(prefix));
            const destination = target[folder] || (media.length ? path.posix.dirname(media[0].path) : '');
            if (media.length && destination !== prefix.slice(0, -1) && !destination.startsWith(prefix)) throw failure('目标日记的媒体目录无效。');
            if (new Set(media.map(file => path.posix.basename(file.path).toLowerCase())).size !== media.length) throw failure('所选附件存在同名文件，请分别恢复后在日记中添加。');
            for (const file of media) file.path = safeDataPath(`${destination}/${path.posix.basename(file.path)}`);
            saved[folder] = destination;
            saved[list] = media.map(file => path.posix.basename(file.path));
        }
        references = [saved];
    } else if (item.kind === 'files' && !references.length && item.title === '编辑日记时移除的媒体') {
        throw failure('这份媒体没有关联日记，请先选择恢复到哪篇日记。');
    }
    const { mergeAttachmentOrder, restoreMediaOrder } = await import('./recycle-tree.mjs');
    const paths = new Set(files.map(file => file.path));
    for (const saved of references) {
        const target = matchRecord(saved, next);
        if (!target) throw failure('关联日记已删除，请先恢复日记，再恢复附件。');
        const before = { ...target };
        for (const [folder, list] of [['photo_folder', 'photos'], ['video_folder', 'videos']]) {
            const restored = (saved[list] || []).filter(name => paths.has(`${saved[folder]}/${name}`));
            if (!restored.length) continue;
            // 一个列表只对应一个目录，不能用旧目录覆盖已有附件的目录。
            const prefix = list === 'photos' ? 'data/photos' : 'data/videos';
            const destination = target[folder] || saved[folder];
            if (!destination?.startsWith(prefix + '/') && destination !== prefix) throw failure('关联日记的媒体目录无效。');
            if (destination !== saved[folder]) throw failure('媒体目录已改变，请先将日记的媒体目录改回原位置再恢复。');
            restored.forEach(name => safeDataPath(`${saved[folder]}/${name}`));
            const existing = target[list] || [];
            target[folder] = destination;
            target[list] = mergeAttachmentOrder(existing, saved[list] || [],
                [...existing, ...restored.filter(name => !existing.includes(name))]);
        }
        restoreMediaOrder(target, before, saved);
    }
    for (const record of item.records) {
        const previous = matchRecord(record, next);
        if (previous) next[next.indexOf(previous)] = { ...record, record_id: previous.record_id };
        else next.push(record);
    }
    await checkRestoreCapacity(next);
    return { current, next, files };
}

// 先独占并登记目标，再流式写入。即使复制视频时中断，重启也能识别残缺文件。
async function restoreFile(root, file, source) {
    const target = path.join(root, file.path);
    const handle = await fs.open(target, 'wx');
    try {
        try {
            await journal.created(root, target);
            await handle.writeFile(file.content ?? fileSystem.createReadStream(await ordinaryPath(root, source)));
            await handle.sync();
        } finally { await handle.close(); }
    } catch (error) {
        await fs.unlink(target);
        throw error;
    }
}

async function restoreFiles(root, item, targetDescMd, authorize) {
    const { current, next, files } = await restoredRecords(root, item, targetDescMd);
    const copies = [];
    for (const file of files) {
        await ensureParent(root, file.path);
        try {
            await ordinaryPath(root, file.path);
            // 共用媒体可能仍在原位置，字节相同时直接复用。
            const [before, saved] = await Promise.all([fileDigest(path.join(root, file.path)), fileDigest(await ordinaryPath(root, `${BASE}/${item.id}/${file.sourcePath}`))]);
            if (before !== saved) throw failure(`恢复目标已存在且内容不同：${file.path}`);
        } catch (error) { if (error.code === 'ENOENT') copies.push(file); else throw error; }
    }
    const created = [];
    try {
        for (const file of copies) {
            await restoreFile(root, file, `${BASE}/${item.id}/${file.sourcePath}`);
            created.push(file.path);
        }
        await authorize?.();
        if (item.records.length || JSON.stringify(next) !== JSON.stringify(current)) {
            database.replaceRecords(root, next);
        } else journal.commitFiles(root);
    } catch (error) { for (const name of created) await fs.unlink(path.join(root, name)); throw error; }
}

async function restoreVersion(root, item, { records, sources = new Map(), removedPaths = [], authorize } = {}) {
    // 将附件与索引放在同一回滚范围，任何一步失败都还原当前文件。
    const incoming = item.files.filter(file => file.path !== '@diary');
    if (incoming.length !== item.files.length) {
        if (records) throw failure('附件恢复不能替换整份日记目录。');
        records = item.displayRecords;
        await checkRestoreCapacity(records);
    }
    const files = [];
    for (const file of [...incoming, ...removedPaths.map(path => ({ path }))]) {
        await ensureParent(root, file.path);
        try { await ordinaryPath(root, file.path); files.push({ path: file.path }); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const moved = [];
    const created = [];
    try {
        for (const file of files) {
            const original = await ordinaryPath(root, file.path);
            const temporary = `${original}.recycle-${randomBytes(16).toString('hex')}.bak`;
            await journal.move(root, original, temporary);
            moved.push({ original, temporary });
        }
        for (const file of incoming) {
            await restoreFile(root, file, sources.get(file.path) || `${BASE}/${item.id}/${file.sourcePath || file.path}`);
            created.push(path.join(root, file.path));
        }
        await authorize?.();
        if (records) database.replaceRecords(root, records);
        else journal.commitFiles(root);
    } catch (error) {
        for (const file of created) await fs.unlink(file);
        for (const file of moved.reverse()) await fs.rename(file.temporary, file.original);
        throw error;
    }
    for (const file of moved) await fs.unlink(file.temporary);
}

async function restoreSnapshot(root, item, authorize, selection, revision) {
    if (!item.files.some(file => file.path === '@diary')) throw failure('这份整站数据缺少日记目录，无法恢复。');
    const id = randomBytes(16).toString('hex');
    const stage = `.travel-recycle-${id}`;
    const batchVersion = () => database.withDatabase(root, db => readBatches(db, item.id), { readOnly: true });
    const manifestVersion = batchVersion();
    const expected = selection.previewToken ? selection : {
        ...selection, previewToken: await currentRestoreToken(root, item, selection, revision)
    };
    let moved = false;
    let installed = false;
    try {
        await fs.mkdir(path.join(root, stage, 'data'), { recursive: true });
        for (const file of item.files) {
            if (file.path === '@diary') continue;
            const target = `${stage}/${file.path}`;
            await ensureParent(root, target);
            await fs.copyFile(await ordinaryPath(root, `${BASE}/${item.id}/${file.path}`), path.join(root, target), fs.constants.COPYFILE_EXCL);
        }
        const restored = item.displayRecords;
        await checkRestoreCapacity(restored);
        try {
            await ordinaryPath(root, 'data', true);
            // 整站替换也会移除新出现的文件。复制完成后复查两侧清单，只读文件版本。
            await checkedRestoreToken(root, item, expected, revision);
            if (!require('node:util').isDeepStrictEqual(batchVersion(), manifestVersion)) {
                throw failure('回收站清单已变化，请刷新后重新预览。');
            }
            await authorize?.();
            await journal.move(root, path.join(root, 'data'), path.join(root, stage, 'previous'));
            moved = true;
            await journal.move(root, path.join(root, stage, 'data'), path.join(root, 'data'));
            try { database.replaceRecords(root, restored); }
            catch (error) {
                await fs.rename(path.join(root, 'data'), path.join(root, stage, 'data'));
                throw error;
            }
            installed = true;
        } catch (error) {
            if (moved && !installed) { await fs.rename(path.join(root, stage, 'previous'), path.join(root, 'data')); moved = false; }
            throw error;
        }
    } finally {
        if (!moved || installed) await fs.rm(path.join(root, stage), { recursive: true, force: true });
    }
}

// 整站批次中的个人资料按历史时点恢复，缺失的文件也属于恢复范围。
async function profileRemovalPaths(root, item, parts, files) {
    if (item.kind !== 'snapshot' || !parts?.includes('profile')) return [];
    const saved = new Set(files.map(file => file.path.toLowerCase()));
    return (await dataFiles(root, 'data/profile')).map(file => file.path).filter(name => !saved.has(name.toLowerCase()));
}

async function collectVersions(root, files, prefix = '') {
    const versions = new Map();
    for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
        if (file.path === '@diary') continue;
        const source = await ordinaryPath(root, prefix + file.path);
        versions.set(file.path, await fileVersion(source));
    }
    if (!prefix) versions.set('@revision', database.revision(root));
    return versions;
}

// 纳秒时间戳、文件身份及大小绑定整站状态，首次预览无需读取无关的大媒体。
function restoreToken(item, targetDescMd, revision, current, saved, parts) {
    const hash = createHash('sha256').update(JSON.stringify([revision, item.id, targetDescMd || '', parts === undefined ? null : [...parts].sort()]));
    for (const [prefix, versions] of [['', current], [`${BASE}/${item.id}/`, saved]]) {
        for (const [name, version] of versions) hash.update(JSON.stringify([prefix, name, version]));
    }
    return hash.digest('hex');
}

async function currentRestoreToken(root, item, selection, revision, currentVersions) {
    const current = currentVersions ?? await collectVersions(root, await dataFiles(root));
    const saved = await collectVersions(root, item.files, `${BASE}/${item.id}/`);
    return restoreToken(item, selection.targetDescMd, revision, current, saved, selection.parts);
}

async function checkedRestoreToken(root, item, selection, revision, currentVersions) {
    try {
        if (await currentRestoreToken(root, item, selection, revision, currentVersions) === selection.previewToken) return;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    throw failure('预览后内容已变化，请重新预览再恢复，未覆盖任何内容。');
}

async function previewRestore(root, item, targetDescMd, revision, parts) {
    const { fileSource } = require('./file-stream.js');
    const { compareBackup, describeRecords } = await import('./record-diff.mjs');
    const { recordFilePaths } = await import('./record-backup.mjs');
    const { createRecordMatcher, identifyRecords } = await import('./record-identity.mjs');
    const { readSourceText, sourceOf } = await import('./zip-stream.mjs');
    const { selectRecycleParts } = await import('./recycle-tree.mjs');
    const current = await readRecords(root);
    const original = item;
    try { item = selectRecycleParts(item, parts, current); }
    catch (error) { throw failure(error.message); }
    const versions = await collectVersions(root, await dataFiles(root));
    const savedVersions = await collectVersions(root, original.files, `${BASE}/${original.id}/`);
    const previewToken = restoreToken(original, targetDescMd, revision, versions, savedVersions, parts);
    const before = new Map();
    for (const name of versions.keys()) if (name !== '@revision') before.set(name, await fileSource(await ordinaryPath(root, name)));
    const after = item.kind === 'snapshot' ? new Map() : new Map(before);
    for (const name of await profileRemovalPaths(root, original, parts, item.files)) after.delete(name);
    let files = item.files.map(file => ({ ...file, sourcePath: file.sourcePath || file.path }));
    const text = async source => source ? new TextDecoder('utf-8', { fatal: true }).decode(await readSourceText(sourceOf(source))) : '';
    let next;
    if (item.kind !== 'snapshot' && item.kind !== 'version') ({ next, files } = await restoredRecords(root, item, targetDescMd, true));
    for (const file of files) if (file.path !== '@diary') after.set(file.path, await fileSource(await ordinaryPath(root, `${BASE}/${item.id}/${file.sourcePath}`)));
    if (item.kind === 'snapshot' || item.kind === 'version') {
        const snapshot = files.some(file => file.path === '@diary');
        if (item.kind === 'snapshot' && !snapshot) throw failure('这份数据缺少日记目录，无法恢复。');
        next = snapshot ? identifyRecords(item.displayRecords) : current;
        await checkRestoreCapacity(next);
    }
    const entries = files => [...files].map(([name, data]) => ({ name, data }));
    // 未覆盖的文件共用状态签名，仅同名覆盖需要比较实际字节。
    const beforeSignatures = Object.fromEntries(versions);
    const afterSignatures = { ...beforeSignatures };
    for (const file of files) {
        const saved = `${BASE}/${item.id}/${file.sourcePath}`;
        afterSignatures[file.path] = savedVersions.get(file.sourcePath);
        if (!before.has(file.path)) continue;
        [beforeSignatures[file.path], afterSignatures[file.path]] = await Promise.all([
            fileDigest(await ordinaryPath(root, file.path)), fileDigest(await ordinaryPath(root, saved))
        ]);
    }
    const matchCurrent = createRecordMatcher(current);
    const retained = new Set();
    // 正文改名时，旧路径和新路径仍需按内容比较。
    for (const record of next) {
        const previous = matchCurrent(record);
        if (previous) retained.add(previous);
        if (!previous || previous.desc_md === record.desc_md) continue;
        if (before.has(previous.desc_md)) {
            beforeSignatures[previous.desc_md] = await fileDigest(await ordinaryPath(root, previous.desc_md));
            if (after.get(previous.desc_md) === before.get(previous.desc_md)) afterSignatures[previous.desc_md] = beforeSignatures[previous.desc_md];
        }
        if (after.has(record.desc_md)) {
            const file = files.find(file => file.path === record.desc_md);
            afterSignatures[record.desc_md] = await fileDigest(await ordinaryPath(root, file ? `${BASE}/${item.id}/${file.sourcePath}` : record.desc_md));
            if (!file && before.has(record.desc_md)) beforeSignatures[record.desc_md] = afterSignatures[record.desc_md];
        }
    }
    const comparisons = await compareBackup(next, entries(after), await describeRecords(current, entries(before), { signatures: beforeSignatures }), { signatures: afterSignatures, readUnchangedMarkdown: false });
    const changes = [];
    const indexSelection = parts?.includes('index');
    const restoredPaths = new Set(files.map(file => file.path));
    for (const record of next) {
        const comparison = comparisons.get(record.desc_md);
        if (comparison.status === 'same') continue;
        if (comparison.status === 'conflict') throw failure(comparison.message);
        if (indexSelection) {
            comparison.media = comparison.media.filter(name => restoredPaths.has(name));
            comparison.markdownChanged &&= restoredPaths.has(record.desc_md) || restoredPaths.has(comparison.previous?.desc_md);
            if (comparison.status === 'changed' && !comparison.fields.length && !comparison.markdownChanged && !comparison.media.length) continue;
        }
        comparison.currentMarkdown = comparison.markdownChanged ? await text(before.get(comparison.previous?.desc_md)) : '';
        changes.push({ record, comparison });
    }
    for (const record of current) {
        if (retained.has(record)) continue;
        changes.push({ record: { desc_md: record.desc_md }, comparison: {
            status: 'removed', previous: record, fields: Object.keys(record).filter(key => key !== 'record_id'),
            currentMarkdown: indexSelection ? '' : await text(before.get(record.desc_md)), markdown: '', markdownChanged: !indexSelection,
            media: indexSelection ? [] : [...recordFilePaths([record])].filter(name => name !== record.desc_md),
            previousMediaPaths: recordFilePaths([record]), incomingMediaPaths: new Set()
        } });
    }
    // 只有顺序变化时，逐行展示日期、地点和正文路径。
    if (indexSelection && !changes.some(change => change.comparison.fields.length)) {
        const list = records => records.map(record => [record.date, record.locality, record.desc_md].join(' · ')).join('\n');
        const currentMarkdown = list(current);
        const markdown = list(next);
        if (currentMarkdown !== markdown) changes.push({ record: { desc_md: '@diary' }, comparison: {
            status: 'changed', fields: [], currentMarkdown, markdown, markdownChanged: true,
            media: [], previousMediaPaths: new Set(), incomingMediaPaths: new Set()
        } });
    }
    // 个人资料、无引用文件及旧版本文件，同样使用共享的文本和附件差异视图。
    const covered = new Set(changes.flatMap(({ record, comparison }) => [record.desc_md, comparison.previous?.desc_md, ...comparison.media]));
    for (const name of new Set([...before.keys(), ...after.keys()])) {
        if (name === '@diary' || covered.has(name)) continue;
        const left = before.get(name);
        const right = after.get(name);
        if (left === right || (left && right && beforeSignatures[name] === afterSignatures[name])) continue;
        const isText = /\.(md|json|txt)$/i.test(name);
        changes.push({ record: { desc_md: name }, comparison: {
            status: !left ? 'added' : !right ? 'removed' : 'changed', fields: [],
            currentMarkdown: isText ? await text(left) : '', markdown: isText ? await text(right) : '', markdownChanged: isText,
            media: isText ? [] : [name], previousMediaPaths: new Set(left ? [name] : []), incomingMediaPaths: new Set(right ? [name] : [])
        } });
    }
    // Sets 必须显式序列化；after 中未被回收文件覆盖的附件仍从当前位置读取。
    return { previewToken, changes: changes.map(({ record, comparison }) => ({ record, comparison: {
        ...comparison, previousMediaPaths: [...comparison.previousMediaPaths], incomingMediaPaths: [...comparison.incomingMediaPaths],
        markdownExists: { before: before.has(comparison.previous?.desc_md || record.desc_md), after: after.has(record.desc_md) },
        mediaSizes: {
            before: Object.fromEntries(comparison.media.filter(name => before.has(name)).map(name => [name, before.get(name).size])),
            after: Object.fromEntries(comparison.media.filter(name => after.has(name)).map(name => [name, after.get(name).size]))
        }
    } })), savedPaths: files.map(file => file.path), savedFiles: files.map(({ path, sourcePath }) => ({ path, sourcePath })) };
}

// 全部预览先通过校验，再将文件与合并后的目录放进同一个回滚范围。
async function restoreSelected(root, report, selections, authorize) {
    if (!Array.isArray(selections) || !selections.length || selections.length > report.items.length
        || new Set(selections.map(selection => selection?.id)).size !== selections.length) throw failure('请选择有效且不重复的回收项目。');
    const plans = [];
    const { selectRecycleParts, recycleRestoreConflicts } = await import('./recycle-tree.mjs');
    // 同一批次还未开始写入，在数据锁内只枚举一次当前站点。
    let currentVersions;
    const items = new Map(report.items.map(item => [item.id, item]));
    for (const selection of selections) {
        const item = items.get(selection?.id);
        if (!item || !selection.previewToken) throw failure('所选项目缺少恢复预览，请刷新后重新选择。');
        let projected;
        try { projected = selectRecycleParts(item, selection.parts, report.currentRecords); }
        catch (error) { throw failure(error.message); }
        currentVersions ??= await collectVersions(root, await dataFiles(root));
        await checkedRestoreToken(root, item, selection, report.revision, currentVersions);
        plans.push({ item: projected, targetDescMd: selection.targetDescMd, partial: selection.parts !== undefined,
            removedPaths: await profileRemovalPaths(root, item, selection.parts, projected.files),
            profilePaths: item.kind === 'snapshot' && selection.parts?.includes('profile') ? new Set(projected.files.map(file => file.path.toLowerCase())) : null });
    }
    if (recycleRestoreConflicts(report.items, report.currentRecords, selections).length) throw failure('同一篇日记每次只能恢复一个版本，请保留一个勾选项后重试。');
    if (plans.length === 1 && (plans[0].item.kind === 'snapshot' || plans[0].item.kind === 'version')) {
        const { item } = plans[0];
        if (item.kind === 'snapshot') await restoreSnapshot(root, item, authorize, selections[0], report.revision);
        else await restoreVersion(root, item, { removedPaths: plans[0].removedPaths, authorize });
    } else {
        if (plans.some(({ item }) => item.kind === 'snapshot' || item.files.some(file => file.path === '@diary'))) throw failure('整站数据或包含日记目录的旧版本需要单独恢复，请调整选择。');
        const { matchRecord } = await import('./record-identity.mjs');
        const current = await readRecords(root);
        let next = current;
        const files = new Map();
        const removedPaths = new Set();
        const owners = [];
        for (const plan of plans) {
            const { item, targetDescMd } = plan;
            for (const name of plan.removedPaths) removedPaths.add(name);
            const references = targetDescMd ? current.filter(record => record.desc_md === targetDescMd) : item.mediaReferences || [];
            const related = [...item.records, ...references.filter(record => !matchRecord(record, item.records))];
            for (const record of related) {
                const full = item.records.includes(record);
                if (owners.some(owner => matchRecord(record, [owner.record]) && (full || owner.full))) throw failure('所选项目包含同一篇日记的不同恢复内容，请分别恢复。');
                owners.push({ record, full });
            }
            let restored = item.files.map(file => ({ ...file, sourcePath: file.sourcePath || file.path }));
            if (item.kind !== 'version') ({ next, files: restored } = await restoredRecords(root, item, targetDescMd, true, next));
            for (const file of restored) {
                const source = `${BASE}/${item.id}/${file.sourcePath}`;
                const key = file.path.toLowerCase();
                const previous = files.get(key);
                if (previous && (previous.path !== file.path || await fileDigest(await ordinaryPath(root, previous.source)) !== await fileDigest(await ordinaryPath(root, source)))) throw failure(`所选项目包含同一文件的不同版本，请分别恢复：${file.path}`);
                files.set(key, { ...file, source });
            }
        }
        if (plans.some(plan => plan.profilePaths && [...files.values()].some(file => file.path.startsWith('data/profile/') && !plan.profilePaths.has(file.path.toLowerCase())))) {
            throw failure('所选项目同时恢复和移除同一份个人资料，请分别恢复。');
        }
        await restoreVersion(root, { files: [...files.values()] }, {
            records: JSON.stringify(current) === JSON.stringify(next) ? undefined : next,
            sources: new Map([...files.values()].map(file => [file.path, file.source])),
            removedPaths: [...removedPaths], authorize
        });
    }
    // 部分恢复保留完整原批次，继续恢复其余内容时仍有原始信息和共用附件。
    await discardRecycle(root, plans.filter(plan => !plan.partial).map(plan => plan.item.id));
    return readRecycleBin(root);
}

// 调用方必须持有数据锁，媒体体检与回收站使用同一份锁内报告校验及提交。
async function applyRecycleAction(root, report, payload, authorize) {
    if (payload.action === 'restore-selected') return restoreSelected(root, report, payload.selections, authorize);
    if (['clear', 'purge', 'purge-selected'].includes(payload.action)) {
        const ids = payload.action === 'purge' ? [payload.id] : payload.ids;
        let items = report.items;
        if (payload.action !== 'clear') {
            if (!Array.isArray(ids) || !ids.length || ids.length > items.length) throw failure('请选择有效且不重复的回收项目，刷新后重试。');
            const selected = new Set(ids);
            items = items.filter(item => selected.has(item.id));
            if (payload.action === 'purge' && !items.length) throw failure('这个回收项目已不存在，请刷新。');
            if (items.length !== ids.length) throw failure('请选择有效且不重复的回收项目，刷新后重试。');
        }
        const { recordFilePaths } = await import('./record-backup.mjs');
        const referenced = new Set([...recordFilePaths(report.currentRecords || [])].map(fileKey));
        // 先检查全部所选项目，避免删除到一半才发现仍被日记依赖的文件。
        for (const item of items) for (const file of item.files) {
            if (!referenced.has(fileKey(file.path))) continue;
            try { await ordinaryPath(root, file.path); }
            catch (error) { if (error.code === 'ENOENT') throw failure('回收站文件现在被记录引用，请先恢复，未永久删除。'); throw error; }
        }
        await authorize?.();
        await discardRecycle(root, items.map(item => item.id));
        return readRecycleBin(root);
    }
    const item = report.items.find(item => item.id === payload.id);
    if (!item) throw failure('这个回收项目已不存在，请刷新。');
    if (payload.action === 'preview') return previewRestore(root, item, payload.targetDescMd, report.revision, payload.parts);
    if (payload.action !== 'restore') throw failure('不支持这项回收站操作。');
    if (payload.parts !== undefined) return restoreSelected(root, report, [payload], authorize);
    if (payload.previewToken) await checkedRestoreToken(root, item, payload, report.revision);
    if (item.kind === 'snapshot') await restoreSnapshot(root, item, authorize, payload, report.revision);
    else if (item.kind === 'version') await restoreVersion(root, item, { authorize });
    else if (payload.previewToken) {
        const { current, next, files } = await restoredRecords(root, item, payload.targetDescMd, true);
        await restoreVersion(root, { files }, {
            records: JSON.stringify(current) === JSON.stringify(next) ? undefined : next,
            sources: new Map(files.map(file => [file.path, `${BASE}/${item.id}/${file.sourcePath}`])), authorize
        });
    } else await restoreFiles(root, item, payload.targetDescMd, authorize);
    await discardRecycle(root, item.id);
    return readRecycleBin(root);
}

async function manageRecycleBin(root, payload, authorize) {
    const release = await acquireDataLock(root);
    try {
        await authorize?.();
        const report = await readRecycleBin(root);
        if (payload?.revision !== report.revision) throw failure('回收站已变化，请刷新后重试。');
        return await applyRecycleAction(root, report, payload, authorize);
    } finally { await release(); }
}

module.exports = { insertBatch, readBatches, captureRecycle, discardRecycle, readRecycleBin, manageRecycleBin, applyRecycleAction, recycleFile };
