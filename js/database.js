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
const VERSION = 2;
const APPLICATION = { site: 0x54445332, full: 0x54444632, selection: 0x54445032 };
const keys = ['record_id', ...fields, ...lists];
const columns = `
        date TEXT NOT NULL CHECK(date(date,'+0 days') IS date), desc_md TEXT NOT NULL, trip_id TEXT,
        country_code TEXT, country TEXT, admin_area TEXT, admin_area_type TEXT,
        locality TEXT, locality_type TEXT, photo_folder TEXT, video_folder TEXT,
        field_names TEXT NOT NULL`;
const attachmentColumns = `
        kind TEXT NOT NULL CHECK(kind IN ('photo','video')),
        position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 999),
        mixed INTEGER CHECK(mixed BETWEEN 0 AND 1999)`;
const business = `
    CREATE TABLE diary (
        record_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL,${columns},
        UNIQUE(desc_md), UNIQUE(date, ordinal)
    ) STRICT;
    CREATE INDEX diary_trip ON diary(trip_id,date,ordinal);
    CREATE INDEX diary_place ON diary(country_code,admin_area,locality,date);
    CREATE INDEX diary_body ON diary(desc_md COLLATE NOCASE);
    CREATE INDEX diary_photos ON diary(photo_folder COLLATE NOCASE);
    CREATE INDEX diary_videos ON diary(video_folder COLLATE NOCASE);
    CREATE TABLE media (path TEXT PRIMARY KEY) STRICT;
    CREATE TABLE attachment (
        record_id TEXT REFERENCES diary ON DELETE CASCADE,
        path TEXT NOT NULL REFERENCES media,${attachmentColumns},
        PRIMARY KEY(record_id,kind,position), UNIQUE(record_id,mixed)
    ) STRICT;
    CREATE INDEX attachment_path ON attachment(path);
    CREATE INDEX attachment_owner ON attachment(path COLLATE NOCASE);
`;
const site = `
    ALTER TABLE media ADD COLUMN size INTEGER CHECK(size >= 0);
    ALTER TABLE media ADD COLUMN version TEXT;
    ALTER TABLE media ADD COLUMN sha256 TEXT CHECK(length(sha256) = 64);
    CREATE INDEX media_size ON media(size,sha256);
    CREATE TABLE diary_attribute (
        record_id TEXT REFERENCES diary ON DELETE CASCADE, name TEXT, value ANY, boolean INTEGER NOT NULL,
        PRIMARY KEY(record_id,name)
    ) STRICT;
    CREATE TABLE recycle_batch (
        id TEXT PRIMARY KEY CHECK(length(id)=32 AND id NOT GLOB '*[^a-f0-9]*'),
        kind TEXT NOT NULL CHECK(kind IN ('files','record','snapshot','version')),
        title TEXT NOT NULL, created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX recycle_time ON recycle_batch(created_at DESC);
    CREATE TABLE recycle_file (
        batch TEXT REFERENCES recycle_batch ON DELETE CASCADE, ordinal INTEGER NOT NULL,
        path TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>=0),
        PRIMARY KEY(batch,ordinal), UNIQUE(batch,path COLLATE NOCASE)
    ) STRICT;
    CREATE TABLE recycle_record (
        id INTEGER PRIMARY KEY, batch TEXT NOT NULL REFERENCES recycle_batch ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('records','mediaReferences','displayRecords')),
        ordinal INTEGER NOT NULL, record_id TEXT NOT NULL,${columns},
        UNIQUE(batch,role,ordinal)
    ) STRICT;
    CREATE TABLE recycle_attachment (
        owner INTEGER REFERENCES recycle_record ON DELETE CASCADE, path TEXT NOT NULL,${attachmentColumns},
        PRIMARY KEY(owner,kind,position), UNIQUE(owner,mixed)
    ) STRICT;
    CREATE TABLE signature (path TEXT PRIMARY KEY, version TEXT NOT NULL, signature TEXT NOT NULL) STRICT;
    CREATE TABLE backed_up (record_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL) STRICT;
    CREATE TABLE state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, confirmed_at TEXT) STRICT;
    INSERT INTO state VALUES(1,0,NULL);
    CREATE TABLE file_operation (seq INTEGER PRIMARY KEY, source TEXT, target TEXT NOT NULL,
        identity TEXT, committed INTEGER NOT NULL DEFAULT 0) STRICT;
`;

function createSchema(db, type = 'site') {
    if (!Object.hasOwn(APPLICATION, type)) throw new Error('数据库类型无效。');
    const define = () => {
        db.exec(business);
        if (type === 'site') db.exec(site);
        db.exec(`PRAGMA application_id=${APPLICATION[type]}; PRAGMA user_version=${VERSION}`);
    };
    if (db.isTransaction) define();
    else transaction(db, define);
}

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
            if (!fresh) throw new Error('数据库缺失，请检查运行目录或恢复备份。');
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
        if (initialize && !version && !fs.statSync(file).size) createSchema(db);
        else if (version !== VERSION || db.prepare('PRAGMA application_id').get().application_id !== APPLICATION.site) {
            throw new Error('数据库版本不兼容，请核对程序与备份版本。');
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

// 日记和回收版本共用字段和附件编码，回收版本有独立主键，允许同一篇多次留存。
function recordWriter(db, { history = false, portable = false } = {}) {
    const prefix = history ? 'batch,role,' : '';
    const table = history ? 'recycle_record' : 'diary';
    const insert = db.prepare(`INSERT INTO ${table}(${prefix}record_id,ordinal,${fields},field_names)
        VALUES(${history ? '?,?,' : ''}?,?,${fields.map(() => '?')},?)`);
    const media = !history && db.prepare('INSERT INTO media(path) VALUES(?) ON CONFLICT DO NOTHING');
    const attach = db.prepare(`INSERT INTO ${history ? 'recycle_attachment' : 'attachment'} VALUES(?,?,?,?,?)`);
    const attribute = !history && !portable && db.prepare('INSERT INTO diary_attribute VALUES(?,?,?,?)');
    return (record, ordinal, batch, role) => {
        if (!isValidDateString(record?.date)) throw new Error('每篇日记须包含有效的 YYYY-MM-DD 日期。');
        const id = recordIdentity(record);
        if (!validRecordIdentity(id)) throw new Error('日记固定标识无效。');
        const names = Object.keys(record).filter(key => keys.includes(key));
        const row = insert.run(...(history ? [batch, role] : []), id, ordinal,
            ...fields.map(key => record[key] ?? null), names.join(','));
        if (attribute) for (const [name, value] of Object.entries(record)) {
            if (keys.includes(name)) continue;
            const boolean = typeof value === 'boolean';
            attribute.run(id, name, boolean ? Number(value) : value, Number(boolean));
        }
        const order = new Map();
        for (const [i, key] of (record.media_order || []).entries()) {
            if (!order.has(key)) order.set(key, []);
            order.get(key).push(i);
        }
        for (const kind of ['photo', 'video']) {
            for (const [position, name] of (record[kind + 's'] || []).entries()) {
                const file = record[kind + '_folder'] + '/' + name;
                const mixed = order.get(kind + ':' + name)?.shift() ?? null;
                if (media) media.run(file);
                attach.run(history ? row.lastInsertRowid : id, file, kind, position, mixed);
            }
        }
        if ([...order.values()].some(values => values.length)) throw new Error('日记附件混排顺序无效。');
    };
}

function queryRecords(db, where = '', parameters = [], { history = false, portable = false } = {}) {
    const table = history ? 'recycle_record' : 'diary';
    const key = history ? 'id' : 'record_id';
    const rows = db.prepare(`SELECT * FROM ${table} ${where} ORDER BY ${history ? 'batch,role,ordinal' : 'date,ordinal'}`).all(...parameters);
    const records = new Map();
    const extras = new Map();
    for (const row of rows) {
        row.photos = [];
        row.videos = [];
        row.media_order = [];
        records.set(row[key], row);
    }
    const owner = history ? 'owner' : 'record_id';
    const selected = where ? ` WHERE ${owner} IN (SELECT ${key} FROM ${table} ${where})` : '';
    const links = db.prepare(`SELECT ${owner}, path, kind, position, mixed
        FROM ${history ? 'recycle_attachment' : 'attachment'}${selected}`);
    links.setReturnArrays(true);
    for (const [id, file, kind, position, mixed] of links.iterate(...parameters)) {
        const record = records.get(id);
        if (!record || (kind !== 'photo' && kind !== 'video')) throw new Error('附件关联无效。');
        const folder = (kind === 'photo' ? record.photo_folder : record.video_folder) + '/';
        if (!file.startsWith(folder)) throw new Error('附件目录与日记不一致。');
        const name = file.slice(folder.length);
        const items = kind === 'photo' ? record.photos : record.videos;
        items[position] = name;
        if (mixed !== null) record.media_order[mixed] = kind + ':' + name;
    }
    if (!history && !portable) {
        for (const row of db.prepare('SELECT * FROM diary_attribute' + selected).iterate(...parameters)) {
            if (!extras.has(row.record_id)) extras.set(row.record_id, []);
            extras.get(row.record_id).push([row.name, row.boolean ? !!row.value : row.value]);
        }
    }
    // 相邻日记常用相同的字段顺序。只复用清单解析结果，缺失字段和附件空位仍逐篇核对。
    let previous, names, omitted;
    return rows.map(row => {
        if (previous !== row.field_names) {
            previous = row.field_names;
            names = previous.split(',');
            const present = new Set(names);
            if (present.size !== names.length || names.some(name => !keys.includes(name))) {
                throw new Error('日记字段或附件顺序无效。');
            }
            omitted = fields.filter(name => !present.has(name));
        }
        if (omitted.some(name => row[name] !== null)
            || lists.some(name => (!names.includes(name) && row[name].length) || row[name].includes(undefined))) {
            throw new Error('日记字段或附件顺序无效。');
        }
        const record = {};
        for (const name of names) record[name] = row[name];
        if (history) return { batch: row.batch, role: row.role, record };
        const attributes = extras.get(row.record_id);
        return attributes ? { ...record, ...Object.fromEntries(attributes) } : record;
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

function replaceRecords(root, records, expected) {
    commitChanges(root, db => {
        db.exec('DELETE FROM diary');
        sortRecords(records).forEach(recordWriter(db));
        db.exec('DELETE FROM media WHERE size IS NULL AND NOT EXISTS (SELECT 1 FROM attachment a WHERE a.path=media.path)');
    }, expected);
}

// 只有导入涉及的日期可能需要重排同日序号。整天一起处理，避免改期时临时撞上唯一键。
function mergeRecords(root, records, dates, expected) {
    commitChanges(root, db => {
        const drop = db.prepare('DELETE FROM diary WHERE date=?');
        for (const date of dates) drop.run(date);
        records.filter(record => dates.has(record.date)).forEach(recordWriter(db));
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

module.exports = { keys, DATABASE, APPLICATION, VERSION, createSchema, queryRecords, recordWriter, withDatabase, transaction, checkDatabase, loadRecords, replaceRecords, mergeRecords, changeRecords, revision, commitChanges };
