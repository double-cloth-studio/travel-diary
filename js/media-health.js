const { mergeRecords, revision } = require('./database.js');
const journal = require('./file-journal.js');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { readRecords } = require('./record-inventory.js');
const { ordinaryPath, checkedFile, fileKey } = require('./data-path.js');
const { fileVersion } = require('./file-stream.js');
const { acquireDataLock } = require('./data-lock.js');
const { captureRecycle, discardRecycle, readRecycleBin, applyRecycleAction } = require('./recycle-bin.js');

function failure(message) { return Object.assign(new Error(message), { status: 409 }); }

async function walk(root, name, versions) {
    let directory;
    try { directory = await ordinaryPath(root, name, true); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const files = [];
    for (const item of await fs.readdir(directory, { withFileTypes: true })) {
        const child = `${name}/${item.name}`;
        if (item.isDirectory() && !item.isSymbolicLink()) files.push(...await walk(root, child, versions));
        else {
            const file = await ordinaryPath(root, child);
            const stat = await checkedFile(file);
            versions.set(fileKey(file), fileVersion(stat));
            files.push({ path: child, size: Number(stat.size), modified: Number(stat.mtimeNs) / 1e6 });
        }
    }
    return files;
}

async function scanMedia(root, recycled, versions = new Map()) {
    recycled ??= await readRecycleBin(root);
    const records = recycled.currentRecords || await readRecords(root);
    const { recordFilePaths } = await import('./record-backup.mjs');
    const { isSafeAsciiFileName } = await import('./slug.mjs');
    const references = new Map();
    const byFile = new Map();
    for (const record of records) {
        for (const name of recordFilePaths([record])) {
            if (!/^data\/(photos|videos)\//.test(name)) continue;
            if (!name.split('/').every(isSafeAsciiFileName)) throw failure('媒体路径无效。');
            const owners = byFile.get(fileKey(name)) || [];
            owners.push({ record_id: record.record_id, date: record.date, locality: record.locality, desc_md: record.desc_md });
            byFile.set(fileKey(name), owners);
            references.set(name, owners);
        }
    }
    const files = [...await walk(root, 'data/photos', versions), ...await walk(root, 'data/videos', versions)]
        .sort((a, b) => a.path.localeCompare(b.path)).map(file => ({ ...file, records: byFile.get(fileKey(file.path)) || [] }));
    const present = new Set(files.map(file => fileKey(file.path)));
    const missing = [...references].filter(([name]) => !present.has(fileKey(name))).map(([name, owners]) => ({ path: name, records: owners }));
    const trash = recycled.items.filter(item => item.kind === 'files');
    const hash = createHash('sha256').update(JSON.stringify([records, files, trash]));
    for (const file of files) hash.update(versions.get(fileKey(path.join(root, file.path))) + '\n');
    const revision = hash.digest('hex');
    return { revision, files, missing, trash, totalBytes: files.reduce((sum, file) => sum + file.size, 0),
        unusedBytes: files.filter(file => !file.records.length).reduce((sum, file) => sum + file.size, 0),
        trashBytes: trash.flatMap(batch => batch.files).reduce((sum, file) => sum + file.size, 0) };
}

async function manageMedia(root, payload, authorize) {
    const release = await acquireDataLock(root);
    let recycleId;
    const moved = [];
    try {
        await authorize?.();
        const expected = revision(root);
        const recycled = await readRecycleBin(root);
        const versions = new Map();
        const report = await scanMedia(root, recycled, versions);
        if (payload?.revision !== report.revision) throw failure('媒体或引用已变化，请重新检查后再操作。');
        if (['restore', 'purge'].includes(payload.action)) {
            if (!report.trash.some(batch => batch.id === payload.id)) throw failure('请选择媒体体检中的回收项目。');
            const updated = await applyRecycleAction(root, recycled, payload, authorize);
            return await scanMedia(root, updated);
        }
        if (payload.action === 'remove-missing') {
            if (!Array.isArray(payload.paths) || !payload.paths.length || new Set(payload.paths).size !== payload.paths.length) throw failure('请选择要删除引用的缺失文件。');
            const missing = new Set(report.missing.map(file => file.path));
            if (payload.paths.some(name => !missing.has(name))) throw failure('所选文件已存在或不再被引用，未删除引用。');
            const removed = new Set(payload.paths);
            const records = recycled.currentRecords;
            const dates = new Set();
            for (const record of records) {
                const removedOrderKeys = new Set();
                for (const [folder, list] of [['photo_folder', 'photos'], ['video_folder', 'videos']]) {
                    if (!Array.isArray(record[list])) continue;
                    record[list] = record[list].filter(name => {
                        if (!removed.has(`${record[folder]}/${name}`)) return true;
                        removedOrderKeys.add(`${list === 'photos' ? 'photo' : 'video'}:${name}`);
                        return false;
                    });
                }
                if (!removedOrderKeys.size) continue;
                dates.add(record.date);
                if (Array.isArray(record.media_order)) record.media_order = record.media_order.filter(key => !removedOrderKeys.has(key));
            }
            await authorize?.();
            for (const name of removed) {
                try { await ordinaryPath(root, name); }
                catch (error) { if (error.code === 'ENOENT') continue; throw error; }
                throw failure('所选媒体已重新出现，未删除引用。请重新检查。');
            }
            mergeRecords(root, records, dates, expected);
            return await scanMedia(root);
        }
        if (payload.action !== 'trash' || !Array.isArray(payload.paths) || !payload.paths.length || new Set(payload.paths).size !== payload.paths.length) throw failure('请选择未引用的媒体文件。');
        const unused = new Set(report.files.filter(file => !file.records.length).map(file => file.path));
        const files = payload.paths.map(name => {
            if (!unused.has(name)) throw failure('所选文件仍被引用或已不存在，未执行清理。');
            return { path: name };
        });
        recycleId = await captureRecycle(root, { title: '清理的媒体', files });
        try {
            for (const file of files) {
                const source = await ordinaryPath(root, file.path);
                await checkedFile(source, versions);
                const temporary = `${source}.travel-trash-${randomBytes(16).toString('hex')}.bak`;
                await journal.move(root, source, temporary);
                moved.push({ source, temporary });
            }
            await authorize?.();
            journal.commitFiles(root, expected);
        } catch (error) {
            for (const file of moved.reverse()) await fs.rename(file.temporary, file.source);
            await discardRecycle(root, recycleId);
            if (error.code === 'ENOENT') throw failure('待清理的媒体已不存在，请重新检查。');
            throw error;
        }
        for (const file of moved) await fs.unlink(file.temporary);
        return await scanMedia(root);
    } finally { await release(); }
}

module.exports = { scanMedia, manageMedia };
