const fs = require('node:fs/promises');
const path = require('node:path');
const { existsSync } = require('node:fs');
const { parseDirectoryArgs } = require('../js/command-options.js');
const { acquireDataLock } = require('../js/data-lock.js');
const { ordinaryPath, isWithinRoot } = require('../js/data-path.js');
const { fileVersion } = require('../js/file-stream.js');
const database = require('../js/database.js');
const { sortRecords } = require('../js/record-order.js');
const { snapshot, compare, legacy, digest } = require('./migration-files.js');

async function readJson(root, name) {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await fs.readFile(await ordinaryPath(root, name))));
}

// 旧整站回收包只在离线迁移和运维导入边界转换，当前站点不查找旧索引。
async function recyclePlans(root) {
    const plans = [];
    const base = '.cache/recycle-bin';
    if (!existsSync(path.join(root, base))) return plans;
    for (const id of await fs.readdir(await ordinaryPath(root, base, true))) {
        const prefix = `${base}/${id}/`;
        const index = prefix + legacy[0];
        if (!existsSync(path.join(root, index))) continue;
        if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('回收项目无效。');
        const name = prefix + 'manifest.json';
        const manifest = await readJson(root, name);
        const records = await readJson(root, index);
        if (!Array.isArray(records) || !manifest.files.some(file => file.path === legacy[0])) throw new Error('回收快照无效。');
        manifest.files = manifest.files.filter(file => file.path !== legacy[0]);
        manifest.displayRecords = records;
        manifest.hasIndex = true;
        plans.push({ name, index, manifest });
    }
    return plans;
}

function validate(root, records, files) {
    const restored = database.loadRecords(root);
    compare(sortRecords(records), restored);
    const count = database.checkDatabase(root);
    const inventory = new Map(files.map(file => [file.name, file]));
    const links = [];
    for (const record of records) {
        if (!inventory.has(record.desc_md)) throw new Error('缺少正文或文件大小写不一致。');
        for (const kind of ['photo', 'video']) {
            for (const [i, name] of (record[kind + 's'] || []).entries()) {
                const target = record[kind + '_folder'] + '/' + name;
                if (!inventory.has(target)) throw new Error('附件缺失或文件大小写不一致。');
                links.push([record.record_id ?? 'legacy:' + record.desc_md, kind, i, target]);
            }
        }
    }
    return database.withDatabase(root, db => {
        const actual = db.prepare('SELECT record_id,kind,position,path FROM attachment').all().map(row => Object.values(row));
        compare(links.sort(), actual.sort());
        const media = db.prepare('SELECT * FROM media').all();
        for (const row of media) {
            const file = inventory.get(row.path);
            if (!file || file.sha256 !== row.sha256 || file.size !== row.size) throw new Error('媒体指纹校验失败。');
        }
        return { count, photos: links.filter(link => link[1] === 'photo').length,
            videos: links.filter(link => link[1] === 'video').length, media: media.length,
            files: files.length, bytes: files.reduce((n, file) => n + file.size, 0),
            integrity: 'ok', foreignKeyErrors: 0 };
    }, { readOnly: true });
}

async function build(root, stage, backup) {
    const records = await readJson(root, legacy[0]);
    database.withDatabase(stage, () => {}, { initialize: true });
    if (!Array.isArray(records) || records.some((record, i) => i > 0 && record.date < records[i - 1].date)) {
        throw new Error('旧索引无效或日期乱序，已停止迁移。');
    }
    database.replaceRecords(stage, records);
    const media = [];
    for (const file of backup.files.filter(file => /^data\/(photos|videos)\//.test(file.name))) {
        const stat = await fs.stat(await ordinaryPath(root, file.name), { bigint: true });
        media.push([file.name, file.size, fileVersion(stat), file.sha256]);
    }
    const state = existsSync(path.join(root, legacy[3])) ? await readJson(root, legacy[3]) : null;
    database.withDatabase(stage, db => database.transaction(db, () => {
        const save = db.prepare(`INSERT INTO media VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE
            SET size=excluded.size, version=excluded.version, sha256=excluded.sha256`);
        for (const item of media) save.run(...item);
        if (state) {
            const remember = db.prepare('INSERT INTO backed_up VALUES(?,?)');
            for (const [id, fingerprint] of Object.entries(state.records)) remember.run(id, fingerprint);
            db.prepare('UPDATE state SET confirmed_at=?').run(state.confirmedAt ?? null);
        }
    }));
    validate(stage, records, backup.files);
    if (state) {
        const baseline = await require('../js/record-inventory.js').readBackupState(stage);
        compare(Object.entries(state.records).sort(), Object.entries(baseline.records).sort(), '备份基准校验失败。');
        if (state.confirmedAt !== baseline.confirmedAt) throw new Error('备份时间不一致。');
    }
    return records;
}

// 调用者持有站点锁。数据库和旧索引都先校验，失败逐项撤回，不触碰正文与原件。
async function migrate(root, directory, backup) {
    root = await fs.realpath(root);
    directory = await fs.realpath(directory);
    if (isWithinRoot(root, directory)) throw new Error('迁移备份必须在站点外。');
    const current = path.join(root, '.diary');
    if (existsSync(current)) {
        if (existsSync(path.join(root, legacy[0]))) throw new Error('检测到两套索引，禁止覆盖。');
        return { count: database.checkDatabase(root), migrated: false };
    }
    compare(backup, await snapshot(root));
    const plans = await recyclePlans(root);
    const stage = await fs.mkdtemp(path.join(root, '.travel-migration-'));
    const retired = path.join(directory, 'retired');
    const moved = [];
    let undoTrash;
    let installed = false;
    const records = await build(root, stage, backup);
    const names = [...legacy, ...plans.flatMap(plan => [plan.index, plan.name])];
    const excluded = name => !names.includes(name);
    const expected = { ...backup, files: backup.files.filter(file => excluded(file.name)) };
    await fs.mkdir(retired, { mode: 0o700 });
    try {
        await fs.rename(path.join(stage, '.diary'), current);
        installed = true;
        const report = validate(root, records, backup.files);
        compare(backup, await snapshot(root));
        for (const file of backup.files.filter(file => names.includes(file.name))) {
            const from = await ordinaryPath(root, file.name);
            const to = path.join(retired, file.name);
            await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
            // Docker 备份卷可与运行卷不同，跨卷时先校验副本，再在原卷暂存。
            try { await fs.rename(from, to); moved.push({ from, to }); }
            catch (error) {
                if (error.code !== 'EXDEV') throw error;
                await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
                if (await digest(to) !== file.sha256) throw new Error('旧索引副本不一致。');
                const staged = path.join(stage, String(moved.length));
                await fs.rename(from, staged);
                moved.push({ from, to: staged });
            }
            if (await digest(to) !== file.sha256) throw new Error('旧索引发生变化。');
        }
        for (const plan of plans) {
            await fs.writeFile(path.join(root, plan.name), JSON.stringify(plan.manifest), { flag: 'wx', mode: 0o600 });
            compare(plan.manifest, await readJson(root, plan.name));
        }
        compare(expected, await snapshot(root, undefined, { exclude: names }));
        compare(report, validate(root, records, backup.files));
        undoTrash = await require('../js/backup-compat.js').importTrash(root, (_, from, to) => fs.rename(from, to));
        const recycle = await require('../js/recycle-bin.js').readRecycleBin(root);
        report.recycleItems = recycle.items.length;
        report.verifiedFiles = expected.files.length;
        report.retired = moved.length;
        report.sameDayPairs = records.filter((record, i) => i && record.date === records[i - 1].date).length;
        report.backupBaseline = Object.keys((await require('../js/record-inventory.js').readBackupState(root)).records).length;
        report.markdown = backup.files.filter(file => /^data\/travel-diary\/.*\.md$/i.test(file.name)).length;
        report.sha256Mismatch = 0;
        await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
        await fs.rm(stage, { recursive: true });
        return report;
    } catch (error) {
        await undoTrash?.();
        for (const { from, to } of moved.reverse()) {
            if (existsSync(from)) await fs.rename(from, path.join(stage, path.basename(path.dirname(from)) + '.new'));
            await fs.rename(to, from);
        }
        if (installed) await fs.rename(current, path.join(stage, '.diary'));
        throw error;
    }
}

async function main() {
    const { root, args } = parseDirectoryArgs(process.argv.slice(2));
    if (args.length === 2 && args[0] === '--restore-copy') {
        const backup = await readJson(root, 'manifest.json');
        const source = path.join(root, 'original');
        compare(backup, await snapshot(source));
        compare(backup, await snapshot(source, path.resolve(args[1])));
        console.log('已恢复至新目录，全部文件校验通过。');
        return;
    }
    if (args.length !== 1) throw new Error('用法 npm run data:migrate -- [--dir 站点] 站点外新备份目录');
    if (args[0] === '--verify') {
        compare(await readJson(root, 'manifest.json'), await snapshot(path.join(root, 'original')));
        console.log('备份目录、文件长度与 SHA-256 一致。');
        return;
    }
    const release = await acquireDataLock(root);
    try {
        if (existsSync(path.join(root, database.DATABASE))) {
            if (existsSync(path.join(root, legacy[0]))) throw new Error('检测到两套索引，请先核对。');
            console.log('已迁移，数据库检查通过，篇数', database.checkDatabase(root));
            return;
        }
        await ordinaryPath(root, legacy[0]);
        const directory = path.resolve(args[0]);
        if (isWithinRoot(await fs.realpath(root), await fs.realpath(path.dirname(directory)))) throw new Error('迁移备份必须在站点外。');
        await fs.mkdir(directory, { mode: 0o700 });
        const backup = await snapshot(root, path.join(directory, 'original'));
        await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(backup), { flag: 'wx', mode: 0o600 });
        const trial = path.join(directory, 'trial');
        await fs.mkdir(trial, { mode: 0o700 });
        const copy = path.join(trial, 'site');
        compare(backup, await snapshot(path.join(directory, 'original'), copy));
        await migrate(copy, trial, backup);
        console.log(await migrate(root, directory, backup));
    } finally { await release(); }
}

if (require.main === module) main().catch(error => {
    console.error('迁移或校验失败，保留备份与现场。', error.code || error.message);
    process.exitCode = 1;
});
module.exports = { migrate, recyclePlans };
