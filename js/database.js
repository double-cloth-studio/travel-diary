const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { isValidDateString } = require('./analytics.mjs');
const { recordIdentity, validRecordIdentity } = require('./record-identity.mjs');
const { sortRecords } = require('./record-order.js');
const { fileVersion } = require('./file-stream.js');
const { failure } = require('./data-error.js');

const DATABASE = '.diary/diary.sqlite';
const fields = ['date', 'desc_md', 'trip_id', 'country_code', 'country', 'admin_area', 'admin_area_type',
    'locality', 'locality_type', 'photo_folder', 'video_folder'];
const lists = ['photos', 'videos', 'media_order'];
const migrations = [`
    CREATE TABLE diary (
        record_id TEXT PRIMARY KEY, date TEXT NOT NULL CHECK(date(date,'+0 days') IS date),
        ordinal INTEGER NOT NULL, desc_md TEXT UNIQUE NOT NULL, trip_id TEXT,
        country_code TEXT, country TEXT, admin_area TEXT, admin_area_type TEXT,
        locality TEXT, locality_type TEXT, photo_folder TEXT, video_folder TEXT,
        field_names TEXT NOT NULL CHECK(json_valid(field_names)),
        extra TEXT NOT NULL CHECK(json_valid(extra)), UNIQUE(date, ordinal)
    ) STRICT;
    CREATE INDEX diary_trip ON diary(trip_id,date,ordinal);
    CREATE INDEX diary_place ON diary(country_code,admin_area,locality,date);
    CREATE INDEX diary_body ON diary(desc_md COLLATE NOCASE);
    CREATE INDEX diary_photos ON diary(photo_folder COLLATE NOCASE);
    CREATE INDEX diary_videos ON diary(video_folder COLLATE NOCASE);
    CREATE TABLE media (
        path TEXT PRIMARY KEY, size INTEGER CHECK(size >= 0), version TEXT,
        sha256 TEXT CHECK(length(sha256) = 64)
    ) STRICT;
    CREATE INDEX media_size ON media(size,sha256);
    CREATE TABLE attachment (
        record_id TEXT REFERENCES diary ON DELETE CASCADE,
        path TEXT NOT NULL REFERENCES media, kind TEXT NOT NULL CHECK(kind IN ('photo','video')),
        position INTEGER NOT NULL CHECK(position >= 0), mixed INTEGER CHECK(mixed >= 0),
        PRIMARY KEY(record_id,kind,position), UNIQUE(record_id,mixed)
    ) STRICT;
    CREATE INDEX attachment_path ON attachment(path);
    CREATE INDEX attachment_owner ON attachment(path COLLATE NOCASE);
    CREATE TABLE signature (path TEXT PRIMARY KEY, version TEXT NOT NULL, signature TEXT NOT NULL) STRICT;
    CREATE TABLE backed_up (record_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL) STRICT;
    CREATE TABLE state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, confirmed_at TEXT) STRICT;
    INSERT INTO state VALUES(1,0,NULL);
    CREATE TABLE file_operation (seq INTEGER PRIMARY KEY, source TEXT, target TEXT NOT NULL,
        identity TEXT, committed INTEGER NOT NULL DEFAULT 0) STRICT;
`];

function transaction(db, action, write = true) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
        const result = action(db);
        db.exec('COMMIT');
        return result;
    } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
    }
}

function databaseFile(root, create = false) {
    const file = path.resolve(root, DATABASE);
    const dir = path.dirname(file);
    const fresh = create && !fs.existsSync(dir);
    if (fresh) fs.mkdirSync(dir, { mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory()) throw failure(403, '数据库目录不能为链接。');
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
        const stat = fs.lstatSync(file + suffix, { throwIfNoEntry: false });
        if (stat && (!stat.isFile() || stat.nlink !== 1)) throw failure(403, '数据库和辅助文件必须是独立普通文件。');
        if (!suffix && !stat) {
            if (!fresh) throw new Error('数据库缺失，请检查运行目录或先执行迁移。');
            fs.closeSync(fs.openSync(file, 'wx', 0o600));
        } else if (!suffix && !stat.size) {
            throw new Error('数据库为空，请恢复备份。');
        }
    }
    return file;
}

// 短连接不跨越异步文件操作，目录替换后没有悬挂的旧数据库句柄。
function withDatabase(root, action, { initialize = false, readOnly = false } = {}) {
    const file = databaseFile(root, initialize);
    const db = new DatabaseSync(file, { readOnly });
    try {
        db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF');
        if (!readOnly) db.exec('PRAGMA synchronous=FULL');
        const version = db.prepare('PRAGMA user_version').get().user_version;
        if (version > migrations.length || version < 0 || (!initialize && version !== migrations.length)) {
            throw new Error('数据库版本不兼容，请核对程序与备份版本。');
        }
        for (let i = version; i < migrations.length; i++) {
            transaction(db, () => db.exec(migrations[i] + 'PRAGMA user_version=' + (i + 1)));
        }
        return action(db);
    } finally { db.close(); }
}

function checkDatabase(root) {
    return withDatabase(root, db => {
        if (db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check).join() !== 'ok'
            || db.prepare('PRAGMA foreign_key_check').get()) throw new Error('数据库完整性或外键检查失败。');
        return db.prepare('SELECT count(*) AS count FROM diary').get().count;
    }, { readOnly: true });
}

function recordWriter(db) {
    const insert = db.prepare(`INSERT INTO diary(record_id,ordinal,${fields},field_names,extra)
        VALUES(?,?,${fields.map(() => '?')},?,?)`);
    const media = db.prepare('INSERT INTO media(path) VALUES(?) ON CONFLICT DO NOTHING');
    const attach = db.prepare('INSERT INTO attachment VALUES(?,?,?,?,?)');
    return (record, ordinal) => {
        if (!isValidDateString(record?.date)) throw new Error('每篇日记须包含有效的 YYYY-MM-DD 日期。');
        const id = recordIdentity(record);
        if (!validRecordIdentity(id)) throw new Error('日记固定标识无效。');
        const extra = Object.fromEntries(Object.entries(record).filter(([key, value]) =>
            !fields.includes(key) && key !== 'record_id' && (!lists.includes(key) || value === null)));
        const order = new Map();
        for (const [i, key] of (record.media_order || []).entries()) {
            if (!order.has(key)) order.set(key, []);
            order.get(key).push(i);
        }
        const links = [];
        for (const kind of ['photo', 'video']) {
            for (const [position, name] of (record[kind + 's'] || []).entries()) {
                const file = record[kind + '_folder'] + '/' + name;
                const mixed = order.get(kind + ':' + name)?.shift() ?? null;
                links.push([id, file, kind, position, mixed]);
            }
        }
        // 旧草稿可能还带有已移除附件的排序键，原样保留此类扩展信息。
        if ([...order.values()].some(values => values.length)) extra.media_order = record.media_order;
        insert.run(id, ordinal, ...fields.map(key => record[key] ?? null), JSON.stringify(Object.keys(record)), JSON.stringify(extra));
        for (const link of links) {
            media.run(link[1]);
            attach.run(...link);
        }
    };
}

function queryRecords(db, where = '', parameters = []) {
    const rows = db.prepare('SELECT * FROM diary ' + where + ' ORDER BY date,ordinal').all(...parameters);
    const records = new Map();
    for (const row of rows) {
        const values = { ...row, photos: [], videos: [], media_order: [] };
        records.set(row.record_id, values);
    }
    const links = db.prepare('SELECT * FROM attachment ' + (where ? 'WHERE record_id IN (SELECT record_id FROM diary ' + where + ')' : ''));
    for (const link of links.iterate(...parameters)) {
        const record = records.get(link.record_id);
        const name = link.path.slice(record[link.kind + '_folder'].length + 1);
        record[link.kind + 's'][link.position] = name;
        if (link.mixed !== null) record.media_order[link.mixed] = link.kind + ':' + name;
    }
    return rows.map(row => {
        const values = { ...records.get(row.record_id), ...JSON.parse(row.extra) };
        return Object.fromEntries(JSON.parse(row.field_names).map(key => [key, values[key]]));
    });
}

function loadRecords(root, where, parameters) {
    return withDatabase(root, db => transaction(db, () => queryRecords(db, where, parameters), false), { readOnly: true });
}

function revision(root) {
    return withDatabase(root, db => db.prepare('SELECT revision FROM state').get().revision, { readOnly: true });
}

// 提交标记与记录在同一个事务中落盘，供异常退出后的文件恢复判断方向。
function commitChanges(root, action, expected) {
    return withDatabase(root, db => transaction(db, () => {
        if (expected !== undefined && db.prepare('SELECT revision FROM state').get().revision !== expected) {
            throw failure(409, '日记在保存期间被修改，请重试。');
        }
        action(db);
        updateMedia(root, db);
        db.exec('UPDATE state SET revision=revision+1; UPDATE file_operation SET committed=1');
    }));
}

// 文件日志给出本次实际增删的路径，无须在普通保存时重新枚举媒体目录。
function updateMedia(root, db) {
    const touched = new Set();
    for (const { source, target } of db.prepare('SELECT source,target FROM file_operation').iterate()) {
        if (source === 'data' || target === 'data') {
            db.exec(`DELETE FROM media WHERE NOT EXISTS (SELECT 1 FROM attachment a WHERE a.path=media.path);
                UPDATE media SET size=NULL,version=NULL,sha256=NULL; DELETE FROM signature`);
            return;
        }
        for (const name of [source, target]) {
            if (/^data\/(photos|videos)\//.test(name) && !path.basename(name).startsWith('.') && !name.endsWith('.bak')) touched.add(name);
        }
    }
    if (!touched.size) return;
    const reset = db.prepare('INSERT INTO media VALUES(?,?,?,NULL) ON CONFLICT(path) DO UPDATE SET size=excluded.size,version=excluded.version,sha256=NULL');
    const drop = db.prepare('DELETE FROM media WHERE path=? AND NOT EXISTS (SELECT 1 FROM attachment WHERE path=?)');
    for (const name of touched) {
        const stat = fs.lstatSync(path.join(root, name), { bigint: true, throwIfNoEntry: false });
        if (stat && !stat.isFile()) throw failure(403, '媒体不是普通文件。');
        if (stat) reset.run(name, Number(stat.size), fileVersion(stat));
        else if (!drop.run(name, name).changes) reset.run(name, null, null);
    }
}

function replaceRecords(root, records, expected, baseline) {
    commitChanges(root, db => {
        db.exec('DELETE FROM diary');
        sortRecords(records).forEach(recordWriter(db));
        if (baseline) {
            db.exec('DELETE FROM backed_up');
            const insert = db.prepare('INSERT INTO backed_up VALUES(?,?)');
            for (const [id, fingerprint] of Object.entries(baseline.records)) insert.run(id, fingerprint);
            db.prepare('UPDATE state SET confirmed_at=?').run(baseline.confirmedAt ?? null);
        }
        db.exec('DELETE FROM media WHERE size IS NULL AND NOT EXISTS (SELECT 1 FROM attachment a WHERE a.path=media.path)');
    }, expected);
}

function changeRecords(root, removed, record, expected) {
    commitChanges(root, db => {
        const original = record && db.prepare('SELECT date, ordinal FROM diary WHERE record_id=?').get(recordIdentity(record));
        const drop = db.prepare('DELETE FROM diary WHERE desc_md=?');
        for (const name of removed) {
            if (!drop.run(name).changes) throw failure(409, '原日记已不存在。');
        }
        if (!record) return;
        // 稳定排序时，向后改期排到当天开头，向前改期或新增排到当天末尾。
        let ordinal = original?.ordinal;
        if (original?.date !== record.date) {
            const order = original && original.date < record.date ? 'min(ordinal)-1' : 'max(ordinal)+1';
            ordinal = db.prepare('SELECT ' + order + ' AS n FROM diary WHERE date=?').get(record.date).n ?? 0;
        }
        recordWriter(db)(record, ordinal);
    }, expected);
}

module.exports = { DATABASE, withDatabase, transaction, checkDatabase, loadRecords, replaceRecords, changeRecords, revision, commitChanges };
