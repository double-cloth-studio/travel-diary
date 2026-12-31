const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { isDeepStrictEqual } = require('node:util');
const { validRecordIdentity } = require('./record-identity.mjs');
const { keys, DATABASE, VERSION, APPLICATION, transaction, createSchema, withDatabase, queryRecords } = require('./database.js');
const { MAXIMUM_RECORDS } = require('./file-limits.mjs');
const { safeArchivePath } = require('./data-path.js');
const { failure } = require('./data-error.js');
const path = require('node:path');

const MAX_DATABASE_BYTES = 512 * 1024 * 1024;
const MAX_DATABASE_ROWS = 500000;
const templates = new Map();

function schema(db) {
    return db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name LIMIT 100').all();
}

function expectedSchema(type) {
    if (!templates.has(type)) {
        const clean = new DatabaseSync(':memory:');
        try {
            createSchema(clean, type);
            templates.set(type, schema(clean));
        } finally { clean.close(); }
    }
    return templates.get(type);
}

// 新库只插入本次允许导出的行。运行库的空闲页、签名、回收内容和文件版本从不进入分发库。
function exportDatabase(root, file, paths) {
    const db = new DatabaseSync(file);
    try {
        db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL');
        db.prepare('ATTACH DATABASE ? AS origin').run(path.resolve(root, DATABASE));
        transaction(db, () => {
            // 只写新库。建表与复制共同提交，失败时不留下已标记为有效备份的空库。
            createSchema(db, paths ? 'selection' : 'full');
            const filter = paths ? 'WHERE desc_md IN (SELECT value FROM json_each(?))' : '';
            db.prepare(`INSERT INTO diary SELECT record_id,ordinal,date,desc_md,trip_id,country_code,country,
                admin_area,admin_area_type,locality,locality_type,photo_folder,video_folder,
                CASE WHEN instr(','||field_names||',',',record_id,')=0 THEN 'record_id,'||field_names ELSE field_names END
                FROM origin.diary ${filter}`).run(...(paths ? [JSON.stringify(paths)] : []));
            db.exec(`INSERT INTO media SELECT DISTINCT a.path FROM diary d CROSS JOIN origin.attachment a USING(record_id);
                INSERT INTO attachment SELECT a.* FROM diary d CROSS JOIN origin.attachment a USING(record_id)`);
        }, false);
    } finally { db.close(); }
    if (fs.statSync(file).size > MAX_DATABASE_BYTES) throw failure(413, '日记数据库过大，请分批导出。');
}

function assertValid(condition) {
    if (!condition) throw failure(400, 'SQLite 备份数据库结构、版本或内容无效。');
}

function checkSite(db) {
    const validVersion = value => /^\d+:\d+:\d+:-?\d+:-?\d+:-?\d+$/.test(value);
    const isoDate = value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
    const state = db.prepare('SELECT * FROM state WHERE id=1').get();
    assertValid(state && state.revision >= 0 && (state.confirmed_at === null || isoDate(state.confirmed_at)));
    assertValid(!db.prepare('SELECT 1 FROM file_operation LIMIT 1').get());
    for (const { record_id, fingerprint } of db.prepare('SELECT * FROM backed_up').iterate()) {
        assertValid(validRecordIdentity(record_id) && /^[a-f0-9]{64}$/.test(fingerprint));
    }
    for (const row of db.prepare('SELECT * FROM signature').iterate()) {
        assertValid(safeArchivePath(row.path) && /^data\/(photos|videos|travel-diary)\//.test(row.path)
            && validVersion(row.version) && /^\d+:\d{1,10}$/.test(row.signature));
    }
    for (const row of db.prepare('SELECT * FROM media').iterate()) {
        assertValid(safeArchivePath(row.path) && /^data\/(photos|videos)\//.test(row.path)
            && (row.size === null ? row.version === null && row.sha256 === null
                : validVersion(row.version) && (row.sha256 === null || /^[a-f0-9]{64}$/.test(row.sha256))));
    }
    for (const { name, value, boolean } of db.prepare('SELECT * FROM diary_attribute').iterate()) {
        assertValid(/^[a-z][a-z0-9_]{0,99}$/i.test(name) && !keys.includes(name)
            && !['constructor','prototype'].includes(name) && (boolean === 0 || boolean === 1)
            && (boolean ? [0,1].includes(value) : value === null || Number.isFinite(value)
                || typeof value === 'string' && value.length <= 4096 && !value.includes('\0')));
    }
    const batches = require('./recycle-bin.js').readBatches(db);
    for (const item of batches) {
        assertValid(isoDate(item.createdAt) && item.files.every(file => safeArchivePath(file.path)));
    }
    return batches;
}

// 上传文件只能在隔离目录中只读打开。先比对内置建表定义，再执行固定查询，不使用外部 SQL。
function inspectDatabase(file, type) {
    const size = fs.statSync(file).size;
    assertValid(size >= 4096 && size <= MAX_DATABASE_BYTES && size % 4096 === 0);
    const handle = fs.openSync(file, 'r');
    const header = Buffer.alloc(100);
    try { fs.readSync(handle, header); } finally { fs.closeSync(handle); }
    assertValid(header.toString('latin1', 0, 16) === 'SQLite format 3\0'
        && header.readUInt16BE(16) === 4096 && header[18] === 1 && header[19] === 1
        && header.readUInt32BE(28) === size / 4096 && header.readUInt32BE(56) === 1
        && header.readUInt32BE(60) === VERSION && header.readUInt32BE(68) === APPLICATION[type]);
    let db;
    try {
        db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
        db.enableDefensive?.(true);
        db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA cell_size_check=ON; PRAGMA mmap_size=0');
        assertValid(isDeepStrictEqual(schema(db), expectedSchema(type)));
        assertValid(db.prepare('PRAGMA integrity_check(1)').get().integrity_check === 'ok'
            && !db.prepare('PRAGMA foreign_key_check').get());
        assertValid(db.prepare('SELECT count(*) AS n FROM diary').get().n <= MAXIMUM_RECORDS);
        if (type !== 'site') {
            assertValid(!db.prepare('SELECT 1 FROM media m WHERE NOT EXISTS (SELECT 1 FROM attachment a WHERE m.path=a.path) LIMIT 1').get());
        }
        for (const table of type === 'site' ? ['diary','recycle_record','attachment','recycle_attachment','media','recycle_file','recycle_batch','state','backed_up','signature','diary_attribute'] : ['diary','attachment','media']) {
            // 先在 SQLite 中限制行数和字段大小，避免把畸形大对象展开到 JS 堆。
            assertValid(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n <= MAX_DATABASE_ROWS);
            const checks = db.prepare(`PRAGMA table_info(${table})`).all().filter(row => row.type === 'TEXT')
                .map(({ name }) => `(length(CAST(${name} AS BLOB))>4096 OR instr(${name},char(0))>0)`);
            assertValid(!db.prepare(`SELECT 1 FROM ${table} WHERE ${checks.join(' OR ')} LIMIT 1`).get());
        }
        if (type === 'site') assertValid(!db.prepare(`SELECT 1 FROM diary_attribute
            WHERE length(CAST(value AS BLOB))>16384 OR typeof(value)='blob' LIMIT 1`).get());
        const records = queryRecords(db, '', [], { portable: type !== 'site' });
        assertValid(records.every(record => validRecordIdentity(record.record_id) && (!record.media_order
            || record.media_order.length === (record.photos?.length || 0) + (record.videos?.length || 0))));
        return { records, batches: type === 'site' ? checkSite(db) : [] };
    } catch (error) {
        if (error.status) throw error;
        throw failure(400, 'SQLite 备份数据库校验失败，请检查文件完整性。');
    } finally { db?.close(); }
}

// 只从已通过白名单校验的私有暂存库复制表。站点原库持有恢复日志直至同一事务提交。
function installDatabase(root, file, { site = false, revision } = {}) {
    withDatabase(root, db => {
        db.prepare('ATTACH DATABASE ? AS incoming').run(file);
        transaction(db, () => {
            if (revision !== undefined && db.prepare('SELECT revision FROM state').get().revision !== revision) {
                throw failure(409, '导入期间日记已变化。');
            }
            db.exec('DELETE FROM diary; DELETE FROM media; DELETE FROM signature; DELETE FROM backed_up;');
            if (site) {
                db.exec('DELETE FROM recycle_batch; DELETE FROM state;');
                for (const table of ['media','state','signature','backed_up','recycle_batch','recycle_file','recycle_record','recycle_attachment']) {
                    db.exec(`INSERT INTO main.${table} SELECT * FROM incoming.${table}`);
                }
            } else {
                db.exec('INSERT INTO main.media(path) SELECT path FROM incoming.media; UPDATE state SET confirmed_at=NULL,revision=revision+1');
            }
            db.exec(`INSERT INTO main.diary SELECT * FROM incoming.diary;
                INSERT INTO main.attachment SELECT * FROM incoming.attachment;
                UPDATE file_operation SET committed=1`);
            if (site) db.exec('INSERT INTO main.diary_attribute SELECT * FROM incoming.diary_attribute');
        });
    });
}

module.exports = { exportDatabase, inspectDatabase, installDatabase, MAX_DATABASE_BYTES, MAX_DATABASE_ROWS };
