const fs = require('node:fs/promises');
const { loadRecords, withDatabase, transaction } = require('./database.js');
const { fileSource, fileVersion } = require('./file-stream.js');
const { failure } = require('./data-error.js');
const { ordinaryPath } = require('./data-path.js');

async function readRecords(root, { partialExport = false, paths } = {}) {
    const { identifyRecords } = await import('./record-identity.mjs');
    const { MAXIMUM_RECORDS } = await import('./file-limits.mjs');
    const records = Array.isArray(paths)
        ? loadRecords(root, 'WHERE desc_md IN (SELECT value FROM json_each(?))', [JSON.stringify(paths)])
        : loadRecords(root);
    // 超出整站容量时，仍允许选择部分日记分批导出，打包时单独检查每批数量。
    if (!partialExport && records.length > MAXIMUM_RECORDS) {
        throw failure(409, `当前日记超过 ${MAXIMUM_RECORDS} 篇，请先分批导出部分记录并整理索引。`, 'RECORD_LIMIT_REACHED');
    }
    return identifyRecords(records);
}

function readFileSignatures(root, names) {
    return withDatabase(root, db => new Map(db.prepare('SELECT * FROM signature WHERE path IN (SELECT value FROM json_each(?))').all(JSON.stringify(names))
        .filter(row => /^\d+:\d+$/.test(row.signature)).map(row => [row.path, row])));
}

function saveSignatures(db, entries, signatures) {
    const save = db.prepare(`INSERT INTO signature VALUES(?,?,?) ON CONFLICT(path) DO UPDATE
        SET version=excluded.version, signature=excluded.signature
        WHERE version<>excluded.version OR signature<>excluded.signature`);
    for (const { name, data } of entries) {
        if (data.fileVersion && signatures[name] && /^data\/(travel-diary|photos|videos)\//.test(name)) {
            save.run(name, data.fileVersion, signatures[name]);
        }
    }
}

async function inventory(root, { backedUp, signal, paths } = {}) {
    const { recordFilePaths } = await import('./record-backup.mjs');
    const { describeRecords, fileSignature } = await import('./record-diff.mjs');
    const records = await readRecords(root, { paths });
    signal?.throwIfAborted();
    // 新增记录必定需要导出，首次备份及未备份的记录无需读取附件。
    const checked = backedUp ? records.filter(record => backedUp[record.record_id]) : records;
    if (!checked.length) return { records, signatures: {}, fingerprints: {} };
    const entries = [];
    const signatures = {};
    const names = [...recordFilePaths(checked)];
    const previous = readFileSignatures(root, names);
    let next = 0;
    const workers = await Promise.allSettled(Array.from({ length: Math.min(8, names.length) }, async () => {
        while (next < names.length) {
            signal?.throwIfAborted();
            const name = names[next++];
            if (!/^data\/(travel-diary|photos|videos)\//.test(name)) throw new Error('记录引用路径无效。');
            try {
                const file = await ordinaryPath(root, name);
                const data = await fileSource(file);
                const cached = previous.get(name);
                if (cached?.version === data.fileVersion) signatures[name] = cached.signature;
                else {
                    signatures[name] = await fileSignature(data, { signal });
                    if (fileVersion(await fs.stat(file, { bigint: true })) !== data.fileVersion) {
                        throw Object.assign(new Error('文件在检查期间发生变化，请重试。'), { status: 409 });
                    }
                }
                entries.push({ name, data });
            } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
    }));
    const failed = workers.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    const result = await describeRecords(checked, entries, { signal, signatures });
    signal?.throwIfAborted();
    withDatabase(root, db => transaction(db, () => {
        saveSignatures(db, entries, result.signatures);
        if (!paths && !backedUp) db.exec('DELETE FROM signature WHERE path NOT IN (SELECT path FROM attachment UNION SELECT desc_md FROM diary)');
    }));
    return { ...result, records };
}

async function readBackupState(root) {
    return withDatabase(root, db => {
        const confirmedAt = db.prepare('SELECT confirmed_at FROM state').get().confirmed_at;
        const records = Object.fromEntries(db.prepare('SELECT * FROM backed_up').all().map(row => [row.record_id, row.fingerprint]));
        return confirmedAt ? { records, confirmedAt } : { records };
    });
}

async function rememberBackup(root, snapshot, { entries = [], signatures = {}, confirmedAt = new Date().toISOString() } = {}) {
    withDatabase(root, db => transaction(db, () => {
        const save = db.prepare('INSERT OR REPLACE INTO backed_up SELECT record_id, ? FROM diary WHERE record_id=?');
        for (const [id, fingerprint] of Object.entries(snapshot)) save.run(fingerprint, id);
        db.exec('DELETE FROM backed_up WHERE record_id NOT IN (SELECT record_id FROM diary)');
        saveSignatures(db, entries, signatures);
        db.prepare('UPDATE state SET confirmed_at=?').run(confirmedAt);
    }));
    return readBackupState(root);
}

module.exports = { readRecords, inventory, readBackupState, rememberBackup };
