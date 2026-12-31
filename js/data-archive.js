const database = require('./database.js');
const journal = require('./file-journal.js');
const { defaultProfilePicture } = require('./data-init.js');
const { exportDatabase, inspectDatabase, installDatabase, MAX_DATABASE_BYTES, MAX_DATABASE_ROWS } = require('./archive-database.js');
const { failure, archiveFailure } = require('./data-error.js');
const { acquireDataLock } = require('./data-lock.js');
const { captureRecycle, discardRecycle } = require('./recycle-bin.js');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { setTimeout } = require('node:timers/promises');
const { ordinaryPath, safeArchivePath, checkedDirectory } = require('./data-path.js');
const { fileSource, fileVersion, writeSource } = require('./file-stream.js');
const { digestSource } = require('./media-index.js');
const { AUTH_RELATIVE_PATH, validateAuthConfig, verifyBackupAccess } = require('./auth.js');

const { FULL_DATABASE, SELECTION_DATABASE, backupDatabase, selectBackupRecords, recordFilePaths } = require('./record-backup.mjs');

const MAXIMUM_RECORD_FIELD_LENGTH = 200;
const STAT_BATCH_SIZE = 16;

function validatePortablePaths(entries, status, message) {
    const paths = new Map();
    for (const entry of entries) {
        const parts = entry.name.split('/');
        for (let length = 1; length <= parts.length; length += 1) {
            const name = parts.slice(0, length).join('/');
            const key = name.toLowerCase();
            const isFile = length === parts.length;
            const previous = paths.get(key);
            if (previous && (previous.name !== name || previous.isFile || isFile)) throw failure(status, message);
            paths.set(key, { name, isFile });
        }
    }
}

function decodeUtf8(data, fileName) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
        throw failure(400, `备份中的 ${fileName} 不是有效的 UTF-8 文本。`);
    }
}

function parseJsonFile(data, fileName) {
    try {
        return JSON.parse(decodeUtf8(data, fileName));
    } catch (error) {
        if (error.status) throw error;
        throw failure(400, `备份中的 ${fileName} 不是有效 JSON。`);
    }
}

function validateTextField(record, recordNumber, field, { required = false } = {}) {
    const value = !required && record[field] == null ? '' : record[field];
    if (typeof value !== 'string' || value.length > MAXIMUM_RECORD_FIELD_LENGTH || /[\u0000-\u001f\u007f]/.test(value)
        || (required && !value.trim())) {
        throw failure(400, `备份中的旅行记录第 ${recordNumber} 项 ${field} 字段无效。`);
    }
    return value;
}

async function visitFiles(directory, visit, signal, selected, prefix = 'data') {
    signal?.throwIfAborted();
    const files = [];
    // 只并发读取同层文件属性。下钻目录前收齐这一批，按枚举顺序处理结果和错误。
    async function flush() {
        const stats = await Promise.allSettled(files.map(item => fs.lstat(item.file, { bigint: true })));
        for (const [index, result] of stats.entries()) {
            signal?.throwIfAborted();
            if (result.status === 'rejected') throw result.reason;
            const { file, name } = files[index];
            const stat = result.value;
            if (stat.isSymbolicLink()) throw failure(403, `数据目录包含链接，无法继续：${name}`);
            if (!stat.isFile() || stat.nlink !== 1n) throw failure(400, `数据目录包含不支持的文件类型：${name}`);
            await visit(name, file, stat);
        }
        files.length = 0;
    }
    for (const item of await fs.readdir(directory, { withFileTypes: true })) {
        signal?.throwIfAborted();
        const archivePath = `${prefix}/${item.name}`;
        if (selected && !selected.has(archivePath)) continue;
        const filePath = path.join(directory, item.name);
        if (item.isDirectory()) {
            if (files.length) await flush();
            const stat = await fs.lstat(filePath);
            if (stat.isSymbolicLink() || !stat.isDirectory()) throw failure(403, `数据目录无效或包含链接：${archivePath}`);
            await visitFiles(filePath, visit, signal, selected, archivePath);
        } else {
            files.push({ file: filePath, name: archivePath });
            if (files.length === STAT_BATCH_SIZE) await flush();
        }
    }
    if (files.length) await flush();
}

async function collectFiles(directory, signal, selected, prefix) {
    const entries = [];
    await visitFiles(directory, async (name, file, stat) => {
        entries.push({ name, data: await fileSource(file, stat, { verifyVersion: true }) });
    }, signal, selected, prefix);
    return entries;
}

async function visitVersions(root, visit, directory = 'data') {
    await visitFiles(await ordinaryPath(root, directory, true), (name, file, stat) => visit(name, fileVersion(stat)));
}

async function dataVersions(root) {
    const versions = new Map();
    await visitVersions(root, (name, version) => versions.set(name, version));
    return versions;
}

// 目录替换也会移除未选中的新文件。核对所有路径与文件身份，不再次解码或读取大媒体。
async function checkDataVersions(root, expected, directory) {
    const conflict = () => failure(409, '准备期间数据目录已变化，未替换当前数据。请刷新后重新核对。');
    let count = 0;
    try {
        await visitVersions(root, (name, version) => {
            if (expected.get(name) !== version) throw conflict();
            count++;
        }, directory);
    } catch (error) {
        if (error.code === 'ENOENT') throw conflict();
        throw error;
    }
    if (count !== expected.size) throw conflict();
}

const profiles = ['data/profile/owner-name.txt', 'data/profile/profile-picture.png'];

async function collectSelectedFiles(root, records, full, signal) {
    const included = recordFilePaths(records);
    if (full) for (const file of profiles) included.add(file);
    for (const name of [...included]) {
        if (typeof name !== 'string' || name.lastIndexOf('/') > MAXIMUM_RECORD_FIELD_LENGTH
            || !name.startsWith('data/') || !safeArchivePath(name)) {
            throw failure(400, '所选记录包含无效的附件或正文路径。');
        }
        for (let end = name.lastIndexOf('/'); end > 0; end = name.lastIndexOf('/', end - 1)) {
            included.add(name.slice(0, end));
        }
    }
    return collectFiles(path.join(root, 'data'), signal, included);
}

function archiveAuth(data, options) {
    const config = parseJsonFile(data, AUTH_RELATIVE_PATH);
    const verified = validateAuthConfig(config, options);
    // 只认可生成器写入的认证参数，额外配置或令牌绝不随着网页包分发。
    for (const [value, keys] of [[config, ['version','algorithm','salt','hash','keyLength','cost','policy']],
        [config.cost, ['N','r','p']], [config.policy || {}, ['format','length','productionReady','commonPatternsRejected']]]) {
        if (Object.keys(value).some(key => !keys.includes(key))) throw failure(400, '备份认证配置含未知字段。');
    }
    return verified;
}

async function exportDataArchive(root, selectedPaths = null, { signal } = {}) {
    const unlock = await acquireDataLock(root);
    let temporary;
    const release = async () => {
        try { if (temporary) await fs.rm(temporary, { recursive: true, force: true }); }
        finally { await unlock(); }
    };
    let handedOff = false;
    try {
        signal?.throwIfAborted();
        const dataDir = path.join(root, 'data');
        const stat = await fs.lstat(dataDir);
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw failure(403, 'data 必须是项目内的普通目录。');
        const full = selectedPaths === null;
        const records = await require('./record-inventory.js').readRecords(root, { partialExport: !full, paths: selectedPaths });
        if (!full) {
            try { selectBackupRecords(records, selectedPaths); }
            catch (error) { throw archiveFailure(error); }
        }
        // 共用媒体只打包一次，但每条引用都占数据库一行。避免生成无法通过导入校验的备份。
        const links = records.reduce((total, record) => total + (record.photos?.length || 0) + (record.videos?.length || 0), 0);
        if (links > MAX_DATABASE_ROWS) throw failure(413, '附件引用过多，请分批导出日记。');
        const entries = await collectSelectedFiles(root, records, full, signal);
        validatePortablePaths(entries, 409, '备份文件存在大小写或文件目录路径冲突，请先调整名称。');
        await validateImportedRecords(records, entries, signal);
        signal?.throwIfAborted();
        temporary = await fs.mkdtemp(path.join(root, '.travel-archive-'));
        const name = full ? FULL_DATABASE : SELECTION_DATABASE;
        const file = path.join(temporary, name);
        exportDatabase(root, file, selectedPaths);
        entries.unshift({ name, data: await fileSource(file) });
        const secretsDir = path.join(root, '.secrets');
        await fs.mkdir(secretsDir, { recursive: true });
        const secretsDirStat = await fs.lstat(secretsDir);
        if (secretsDirStat.isSymbolicLink() || !secretsDirStat.isDirectory()) {
            throw failure(403, '.secrets 必须是项目内的普通目录。');
        }
        await fs.chmod(secretsDir, 0o700).catch(() => {});
        const authFile = path.join(root, ...AUTH_RELATIVE_PATH.split('/'));
        let authStat;
        try { authStat = await fs.lstat(authFile); }
        catch (error) {
            if (error.code === 'ENOENT') throw failure(503, '缺少 .secrets/auth.json，请先启动本机页面并执行任一写入操作创建访问密码。', 'AUTH_NOT_CONFIGURED');
            throw error;
        }
        if (!authStat.isFile() || authStat.nlink !== 1 || authStat.size > 4096) {
            throw failure(403, '.secrets/auth.json 必须是项目内的普通文件。');
        }
        const authData = await fs.readFile(authFile);
        try { archiveAuth(authData); }
        catch (error) {
            throw failure(503, '认证配置无效，请先运行 npm run auth:set 创建新的访问密码。', error.code);
        }
        entries.push({ name: AUTH_RELATIVE_PATH, data: authData });
        const { createZipStream, zipStreamSize } = await import('./zip-stream.mjs');
        const size = zipStreamSize(entries);
        const { MAXIMUM_ARCHIVE_BYTES } = await import('./file-limits.mjs');
        if (size > MAXIMUM_ARCHIVE_BYTES) throw failure(413, '备份不能超过 100 GiB。');
        const { recordFingerprint } = await import('./record-diff.mjs');
        const signatures = {};
        const snapshot = {};
        let completed = 0;
        // 复用打包时的 CRC，不在下载前再次扫描全部媒体；快照在流结束前补齐。
        const stream = createZipStream(entries, { signal, onEntry: async ({ name, size, checksum }) => {
            signatures[name] = `${size}:${checksum}`;
            completed += 1;
            if (completed === entries.length) {
                for (const record of records) {
                    signal?.throwIfAborted();
                    snapshot[record.record_id] = await recordFingerprint(record, signatures);
                }
            }
        } });
        signal?.throwIfAborted();
        handedOff = true;
        return { stream, size, release, snapshot, entries, signatures };
    } finally {
        if (!handedOff) await release();
    }
}

async function validateImportedRecords(records, entries, signal) {
    const [{ isValidDateString }, { isSafeAsciiFileName }, { MAXIMUM_RECORDS, MAXIMUM_RECORD_MEDIA_ITEMS },
        { validRecordIdentity, recordIdentity }, { readSourceText }] = await Promise.all([
        import('./analytics.mjs'), import('./slug.mjs'), import('./file-limits.mjs'),
        import('./record-identity.mjs'), import('./zip-stream.mjs')
    ]);
    const files = entries && new Map(entries.map(entry => [entry.name, entry.data]));
    if (records.length > MAXIMUM_RECORDS) throw failure(400, `备份中的旅行记录不能超过 ${MAXIMUM_RECORDS} 条。`);
    const markdownPaths = new Set();
    const recordIds = new Set();
    let missingMediaReferences = 0;
    for (const [indexValue, record] of records.entries()) {
        signal?.throwIfAborted();
        const recordNumber = indexValue + 1;
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项必须是对象。`);
        }
        const id = recordIdentity(record);
        if (!validRecordIdentity(id) || recordIds.has(id)) {
            throw failure(400, '备份中的记录固定标识无效或重复。');
        }
        recordIds.add(id);
        const date = validateTextField(record, recordNumber, 'date', { required: true });
        if (!isValidDateString(date)) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项 date 必须是有效的 YYYY-MM-DD 日期。`);
        }
        validateTextField(record, recordNumber, 'country', { required: true });
        const countryCode = validateTextField(record, recordNumber, 'country_code', { required: true });
        if (!/^[A-Z]{2}$/.test(countryCode)) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项 country_code 必须是两个大写字母。`);
        }
        validateTextField(record, recordNumber, 'admin_area');
        validateTextField(record, recordNumber, 'locality', { required: true });
        for (const field of ['admin_area_type', 'locality_type', 'trip_id']) {
            if (record[field] != null) validateTextField(record, recordNumber, field);
        }
        const markdownPath = validateTextField(record, recordNumber, 'desc_md', { required: true });
        const diaryPrefix = `data/travel-diary/${date.slice(0, 4)}/${date}-`;
        const markdownName = markdownPath.slice(`data/travel-diary/${date.slice(0, 4)}/`.length);
        if (!markdownPath.startsWith(diaryPrefix) || !markdownPath.endsWith('.md') || !isSafeAsciiFileName(markdownName)) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项正文路径无效。`);
        }
        if (markdownPaths.has(markdownPath)) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项重复引用正文文件。`);
        }
        markdownPaths.add(markdownPath);
        if (files && !files.has(markdownPath)) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项缺少正文文件。`);
        }
        if (files) decodeUtf8(await readSourceText(files.get(markdownPath)), markdownPath);

        const photoFolder = validateTextField(record, recordNumber, 'photo_folder');
        if (photoFolder && (!photoFolder.startsWith('data/photos/')
            || !photoFolder.slice('data/photos/'.length).split('/').every(isSafeAsciiFileName))) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项照片目录无效。`);
        }
        const photos = record.photos == null ? [] : record.photos;
        if (!Array.isArray(photos) || photos.length > MAXIMUM_RECORD_MEDIA_ITEMS) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项照片列表无效。`);
        }
        if (photos.length && !photoFolder) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项包含照片但未设置照片目录。`);
        }
        for (const photo of photos) {
            if (!isSafeAsciiFileName(photo) || !safeArchivePath(photoFolder + '/' + photo)) {
                throw failure(400, `备份中的旅行记录第 ${recordNumber} 项照片文件名无效。`);
            }
            if (files && !files.has(`${photoFolder}/${photo}`)) missingMediaReferences += 1;
        }

        const videoFolder = record.video_folder == null ? '' : validateTextField(record, recordNumber, 'video_folder');
        if (videoFolder && (!videoFolder.startsWith('data/videos/')
            || !videoFolder.slice('data/videos/'.length).split('/').every(isSafeAsciiFileName))) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项视频目录无效。`);
        }
        const videos = record.videos == null ? [] : record.videos;
        if (!Array.isArray(videos) || videos.length > MAXIMUM_RECORD_MEDIA_ITEMS) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项视频列表无效。`);
        }
        if (videos.length && !videoFolder) {
            throw failure(400, `备份中的旅行记录第 ${recordNumber} 项包含视频但未设置视频目录。`);
        }
        for (const video of videos) {
            if (!isSafeAsciiFileName(video) || !safeArchivePath(videoFolder + '/' + video)) {
                throw failure(400, `备份中的旅行记录第 ${recordNumber} 项视频文件名无效。`);
            }
            if (files && !files.has(`${videoFolder}/${video}`)) missingMediaReferences += 1;
        }
    }
    return { missingMediaReferences };
}

async function mergeRecordEntries(root, incoming, current, selected, plan) {
    const { sourceOf } = await import('./zip-stream.mjs');
    const records = database.loadRecords(root);
    const { createRecordMatcher, recordIdentity } = await import('./record-identity.mjs');
    const matchRecord = createRecordMatcher(records);
    if (!selected.length) throw failure(400, '备份中没有可导入的记录。');
    const matches = new Map();
    const matched = new Set();
    for (const record of selected) {
        let previous;
        try { previous = matchRecord(record); }
        catch (error) { throw failure(409, error.message); }
        if (previous && matched.has(previous)) throw failure(409, '多条备份记录指向同一篇日记，无法合并。');
        if (previous) matched.add(previous);
        matches.set(record, previous);
    }
    let checked;
    if (plan !== undefined) {
        if (!plan || typeof plan !== 'object' || Array.isArray(plan) || Object.keys(plan).length !== selected.length
            || Object.values(plan).some(value => value !== null && (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)))) {
            throw failure(400, '记录差异预览清单无效，请重新选择备份。');
        }
        checked = await require('./record-inventory.js').inventory(root, { paths: [...matched].map(row => row.desc_md) });
        for (const record of selected) {
            const previous = matches.get(record);
            const actual = previous ? checked.fingerprints[recordIdentity(previous)] : null;
            if (!Object.hasOwn(plan, record.desc_md) || plan[record.desc_md] !== actual) {
                throw failure(409, '预览后当前记录已变化，请重新选择备份并核对差异。');
            }
        }
    }
    const untouched = records.filter(record => !matched.has(record));
    const protectedFiles = recordFilePaths(untouched);
    const replacedFiles = recordFilePaths([...matched]);
    const allowed = recordFilePaths(selected);
    const entries = new Map(current.map(entry => [entry.name, entry]));
    const changed = new Set();
    for (const entry of incoming) {
        if (!allowed.has(entry.name)) continue;
        const previous = entries.get(entry.name);
        if (previous && (protectedFiles.has(entry.name) || !replacedFiles.has(entry.name))) {
            const previousSource = sourceOf(previous.data);
            const incomingSource = sourceOf(entry.data);
            if (previousSource.size !== incomingSource.size || await digestSource(previousSource) !== await digestSource(incomingSource)) {
                const reason = protectedFiles.has(entry.name) ? '被未选中的记录共用' : '与已有独立文件重名';
                throw failure(409, `文件 ${entry.name} ${reason}且内容不同，请先调整文件名再导入。`);
            }
            continue;
        }
        changed.add(entry.name);
        entries.set(entry.name, entry);
    }
    const replacements = new Map(selected.map(record => [matches.get(record)?.desc_md || record.desc_md,
        { ...record, record_id: recordIdentity(matches.get(record) || record) }]));
    const merged = records.map(record => replacements.get(record.desc_md) || record);
    merged.push(...selected.filter(record => !matches.get(record)).map(record => replacements.get(record.desc_md)));
    // 路径变动后移除旧正文；旧媒体仍保留，交由媒体体检显式清理。
    for (const record of selected) {
        const previous = matches.get(record);
        if (previous && previous.desc_md !== record.desc_md && !protectedFiles.has(previous.desc_md)) {
            changed.add(previous.desc_md);
            entries.delete(previous.desc_md);
        }
    }
    const { compareBackup, describeRecords } = await import('./record-diff.mjs');
    const comparisons = await compareBackup(selected, incoming, checked || await describeRecords([...matched], current), { readUnchangedMarkdown: false });
    const replacedRecords = selected.filter(record => matches.get(record) && comparisons.get(record.desc_md).status !== 'same').map(record => matches.get(record));
    return { records: require('./record-identity.mjs').identifyRecords(merged), dates: new Set([...selected, ...matched].map(record => record.date)), changed, entries: [...entries.values()], addedRecords: selected.length - matched.size, updatedRecords: matched.size, replacedRecords };
}

async function importDataArchive(root, archive, options = {}) {
    const release = await acquireDataLock(root);
    let preserve = false;
    const id = randomBytes(16).toString('hex');
    const stageRoot = path.join(root, `.travel-data-import-${id}`);
    const stageData = path.join(stageRoot, 'data');
    const currentData = path.join(root, 'data');
    const backupData = path.join(root, `.travel-data-backup-${id}`);
    let recycleId;
    try {
        await options.authorize?.();
        const { readZipSource, readSourceText } = await import('./zip-stream.mjs');
        let entries, index, records, validation;
        const file = path.join(stageRoot, 'incoming.sqlite');
        await fs.mkdir(stageRoot, { mode: 0o700 });
        try {
            entries = await readZipSource(archive);
            index = backupDatabase(entries);
            if (index.name === SELECTION_DATABASE && !options.mergeRecords) {
                throw failure(400, '这是部分记录备份，请使用「导入部分记录」，避免覆盖全部数据。');
            }
            if (index.data.size > MAX_DATABASE_BYTES) throw failure(413, '备份数据库过大。');
            entries = entries.filter(entry => entry !== index);
            if (entries.some(entry => entry.name !== AUTH_RELATIVE_PATH && !safeArchivePath(entry.name))) throw failure(400, '备份包含不安全的路径。');
            validatePortablePaths(entries, 400, '备份包含大小写冲突或文件与目录重名的路径，无法安全导入。');
            await writeSource(file, index.data);
            records = inspectDatabase(file, index.name === SELECTION_DATABASE ? 'selection' : 'full').records;
            await validateImportedRecords(records);
            if (options.plan !== undefined) {
                if (!options.mergeRecords) throw failure(400, '仅部分导入可指定选择。');
                records = selectBackupRecords(records, Object.keys(options.plan));
            }
            const paths = recordFilePaths(records);
            if (index.name === FULL_DATABASE && !options.plan) for (const name of profiles) paths.add(name);
            paths.add(AUTH_RELATIVE_PATH);
            if (entries.some(entry => !paths.has(entry.name))) throw failure(400, '备份含未声明或不在允许范围的文件。');
            validation = await validateImportedRecords(records, entries);
        } catch (error) { throw archiveFailure(error); }
        let authEntry = entries.find(entry => entry.name === AUTH_RELATIVE_PATH);
        if (!authEntry || authEntry.data.size > 4096) throw failure(400, '备份缺少有效的认证配置。');
        let backupConfig;
        try {
            authEntry.data = await readSourceText(authEntry.data);
            backupConfig = archiveAuth(authEntry.data, { requireProduction: options.requireProductionAuth === true });
        } catch (error) { throw failure(400, '备份中的认证配置无效。', error.code); }
        if (!await verifyBackupAccess(backupConfig, options.backupPassword, options.authenticatedAuthConfig)) {
            throw failure(403, '密码不正确，请输入导出这份备份时使用的访问密码。', 'BACKUP_PASSWORD_INVALID');
        }
        const revision = database.revision(root);
        let mergeResult;
        let versions;
        if (options.mergeRecords) {
            const current = await collectFiles(await ordinaryPath(root, 'data', true));
            versions = new Map();
            for (const { name, data } of current) versions.set(name, data.fileVersion);
            mergeResult = await mergeRecordEntries(root, entries, current, records, options.plan);
            entries = mergeResult.entries;
            authEntry = null;
            // 合并后的完整目录同样要检查跨平台路径冲突，避免覆盖未选中的文件。
            validatePortablePaths(entries, 409, '导入文件与当前数据存在大小写或文件目录路径冲突。');
            records = mergeResult.records;
            if (records.length > require('./file-limits.mjs').MAXIMUM_RECORDS) throw failure(400, '合并后的旅行记录超过数量上限。');
        } else versions = await dataVersions(root);
        const stageSecrets = path.join(stageRoot, '.secrets');
        const currentSecrets = path.join(root, '.secrets');
        const backupSecrets = path.join(root, `.travel-secrets-backup-${id}`);
        await fs.mkdir(stageData, { recursive: true });
        for (const entry of entries) {
            if (entry.name === AUTH_RELATIVE_PATH || (mergeResult && !mergeResult.changed.has(entry.name))) continue;
            const target = path.join(stageData, ...entry.name.slice('data/'.length).split('/'));
            await fs.mkdir(path.dirname(target), { recursive: true });
            try { await writeSource(target, entry.data); }
            catch (error) { throw archiveFailure(error); }
        }
        if (authEntry) {
            await fs.mkdir(stageSecrets, { recursive: true });
            await fs.writeFile(path.join(stageSecrets, 'auth.json'), authEntry.data, { flag: 'wx', mode: 0o600 });
        }
        await options.authorize?.();
        const currentStat = await fs.lstat(currentData);
        if (currentStat.isSymbolicLink() || !currentStat.isDirectory()) {
            throw failure(403, '当前 data 必须是项目内的普通目录。');
        }
        if (authEntry) {
            let secretsStat;
            try { secretsStat = await fs.lstat(currentSecrets); }
            catch (error) {
                if (error.code !== 'ENOENT') throw error;
                await fs.mkdir(currentSecrets, { recursive: true });
                secretsStat = await fs.lstat(currentSecrets);
            }
            if (secretsStat.isSymbolicLink() || !secretsStat.isDirectory()) {
                throw failure(403, '.secrets 必须是项目内的普通目录。');
            }
        }
        if (mergeResult?.replacedRecords.length) {
            const { recordFilePaths } = await import('./record-backup.mjs');
            recycleId = await captureRecycle(root, { kind: 'record', title: '导入部分记录前的日记', records: require('./record-identity.mjs').identifyRecords(mergeResult.replacedRecords),
                files: [...recordFilePaths(mergeResult.replacedRecords)].map(name => ({ path: name, optional: true })) });
        } else if (!mergeResult) recycleId = await captureRecycle(root, { kind: 'snapshot', title: '导入全部数据前的数据' });
        // 完整留存可能需要长时间复制媒体，在目录发生变化前再次核对数据和会话。
        await checkDataVersions(root, versions);
        await options.authorize?.();
        if (mergeResult) {
            await installSelection(root, stageRoot, mergeResult, versions, revision, options.authorize);
        } else {
            await installDirectories([{ current: currentData, backup: backupData, stage: stageData, versions, authorize: options.authorize },
                { current: currentSecrets, backup: backupSecrets, stage: stageSecrets }],
            () => installDatabase(root, file, { revision }));
        }
        await fs.rm(backupData, { recursive: true, force: true }).catch(() => {});
        await fs.rm(backupSecrets, { recursive: true, force: true }).catch(() => {});
        return { files: entries.length + 1, authPreserved: !authEntry, ...validation,
            ...(mergeResult ? { merged: true, addedRecords: mergeResult.addedRecords, updatedRecords: mergeResult.updatedRecords } : {}) };
    } catch (error) {
        preserve = error.code === 'DATA_ROLLBACK_INCOMPLETE';
        if (recycleId && !preserve) await discardRecycle(root, recycleId);
        throw error;
    } finally {
        try {
            if (!preserve) await fs.rm(stageRoot, { recursive: true, force: true }).catch(() => {});
        } finally { await release({ preserve }); }
    }
}

// 合并只移动本次选择涉及的文件。未选中的媒体即使很大，也不复制、不重算内容。
async function installSelection(root, stage, result, versions, revision, authorize) {
    const moved = [];
    try {
        for (const name of result.changed) {
            const file = path.join(root, name);
            await checkedDirectory(root, path.posix.dirname(name), true);
            const previous = path.join(stage, 'previous', name);
            if (versions.has(name)) {
                await fs.mkdir(path.dirname(previous), { recursive: true });
                await journal.move(root, file, previous, versions.get(name));
                moved.push([previous, file]);
            } else if (await exists(file)) {
                throw failure(409, '准备期间出现同名文件，请刷新后重新核对。');
            }
            const incoming = path.join(stage, name);
            if (await exists(incoming)) {
                await journal.move(root, incoming, file);
                moved.push([file, incoming]);
            }
        }
        // 逐个安装附件期间，同一会话可能在另一页重新选择了导入范围。
        await authorize?.();
        database.mergeRecords(root, result.records, result.dates, revision);
    } catch (error) {
        const failures = [];
        for (const [from, to] of moved.reverse()) {
            try { await restoreMove(from, to); } catch (failure) { failures.push(failure); }
        }
        if (failures.length) throw rollbackFailure(error, failures);
        throw error;
    }
}

async function exists(file) {
    try { await fs.lstat(file); return true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
}

async function collectMovableEntries(directory, relativePath = '') {
    const directories = [];
    const leaves = [];
    for (const item of await fs.readdir(directory, { withFileTypes: true })) {
        const itemRelativePath = relativePath ? path.join(relativePath, item.name) : item.name;
        const itemPath = path.join(directory, item.name);
        const stat = await fs.lstat(itemPath);
        if (stat.isDirectory() && !stat.isSymbolicLink()) {
            directories.push(itemRelativePath);
            const nested = await collectMovableEntries(itemPath, itemRelativePath);
            directories.push(...nested.directories);
            leaves.push(...nested.leaves);
        } else {
            leaves.push(itemRelativePath);
        }
    }
    return { directories, leaves };
}

async function moveDirectoryContents(sourceRoot, targetRoot, rollback = false, versions) {
    const { directories, leaves } = await collectMovableEntries(sourceRoot);
    if (versions && leaves.length !== versions.size) throw failure(409, '准备期间数据目录已变化，请刷新后重新核对。');
    const movedLeaves = [];
    await fs.mkdir(targetRoot, { recursive: true });
    try {
        for (const directory of directories) {
            await fs.mkdir(path.join(targetRoot, directory), { recursive: true });
        }
        for (const leaf of leaves) {
            const source = path.join(sourceRoot, leaf);
            const target = path.join(targetRoot, leaf);
            if (rollback) await restoreMove(source, target);
            else {
                const name = 'data/' + leaf.split(path.sep).join('/');
                if (versions && !versions.has(name)) throw failure(409, '准备期间文件已变化，请刷新后重新核对。');
                await journal.move(path.dirname(targetRoot), source, target, versions?.get(name));
            }
            movedLeaves.push(leaf);
        }
        for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
            await fs.rmdir(path.join(sourceRoot, directory));
        }
    } catch (error) {
        const failures = [];
        for (const leaf of movedLeaves.reverse()) {
            try {
                await fs.mkdir(path.dirname(path.join(sourceRoot, leaf)), { recursive: true });
                await restoreMove(path.join(targetRoot, leaf), path.join(sourceRoot, leaf));
            } catch (rollbackError) { failures.push(rollbackError); }
        }
        if (failures.length) throw rollbackFailure(error, failures);
        for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
            await fs.rmdir(path.join(targetRoot, directory)).catch(() => {});
        }
        throw error;
    }
}

function isWindowsRenameContention(error) {
    return process.platform === 'win32' && ['EACCES', 'EBUSY', 'EPERM'].includes(error?.code);
}

function rollbackFailure(cause, errors) {
    const error = new AggregateError(errors, '未能完全还原原目录。', { cause });
    return Object.assign(error, { code: 'DATA_ROLLBACK_INCOMPLETE', status: 500 });
}

async function restoreMove(source, target) {
    try { await fs.rename(source, target); }
    catch (error) {
        if (error.code !== 'EBUSY' && !isWindowsRenameContention(error)) throw error;
        // 只为还原原件留一次短暂的文件句柄释放时间，不重复安装新数据。
        await setTimeout(25);
        await fs.rename(source, target);
    }
}

async function installDirectories(directories, finalize) {
    const moved = [];
    try {
        for (const { current, backup, stage, allowFiles, versions, authorize } of directories) {
            let byFile = false;
            try { await journal.move(path.dirname(current), current, backup); }
            catch (error) {
                if (!allowFiles || !isWindowsRenameContention(error)) throw error;
                // Windows 读取媒体时可能拒绝移动父目录，清空操作可回退到逐文件搬移。
                await moveDirectoryContents(current, backup, false, versions);
                byFile = true;
            }
            const entry = { current, backup, stage, byFile, installed: false };
            moved.push(entry);
            if (byFile) await moveDirectoryContents(stage, current);
            else await journal.move(path.dirname(current), stage, current);
            entry.installed = true;
            // 目录改名不改变内部文件版本。核对实际移走的原件，再切换认证或提交索引。
            if (versions && !byFile) await checkDataVersions(path.dirname(current), versions, path.basename(backup));
            await authorize?.();
        }
        await finalize?.();
    } catch (error) {
        // 认证和数据分别撤回。一侧失败也继续还原另一侧，绝不先删除当前目录。
        const failures = [];
        for (const { current, backup, stage, byFile, installed } of moved.reverse()) {
            try {
                if (byFile) {
                    if (installed) await moveDirectoryContents(current, stage, true);
                    await moveDirectoryContents(backup, current, true);
                    await fs.rmdir(backup);
                } else {
                    if (installed) await restoreMove(current, stage);
                    await restoreMove(backup, current);
                }
            } catch (rollbackError) { failures.push(rollbackError); }
        }
        if (failures.length) throw rollbackFailure(error, failures);
        throw error;
    }
}

async function clearTravelData(root, authorize) {
    const release = await acquireDataLock(root);
    let preserve = false;
    const id = randomBytes(16).toString('hex');
    const stageRoot = path.join(root, `.travel-data-clear-${id}`);
    const stageData = path.join(stageRoot, 'data');
    const currentData = path.join(root, 'data');
    const backupData = path.join(root, `.travel-data-backup-${id}`);
    let recycleId;
    try {
        await authorize?.();
        const currentStat = await fs.lstat(currentData);
        if (currentStat.isSymbolicLink() || !currentStat.isDirectory()) {
            throw failure(403, '当前 data 必须是项目内的普通目录。');
        }

        await Promise.all([
            fs.mkdir(path.join(stageData, 'travel-diary'), { recursive: true }),
            fs.mkdir(path.join(stageData, 'photos'), { recursive: true }),
            fs.mkdir(path.join(stageData, 'videos'), { recursive: true }),
            fs.mkdir(path.join(stageData, 'profile'), { recursive: true })
        ]);
        await Promise.all([
            fs.writeFile(path.join(stageData, 'profile', 'profile-picture.png'), defaultProfilePicture(), { flag: 'wx' })
        ]);

        const revision = database.revision(root);
        const versions = await dataVersions(root);
        recycleId = await captureRecycle(root, { kind: 'snapshot', title: '清空前的全部数据' });
        await checkDataVersions(root, versions);
        await authorize?.();
        await installDirectories([{ current: currentData, backup: backupData, stage: stageData, allowFiles: true, versions, authorize }],
            () => database.replaceRecords(root, [], revision));
        await fs.rm(backupData, { recursive: true, force: true }).catch(() => {});
        return { authPreserved: true };
    } catch (error) {
        preserve = error.code === 'DATA_ROLLBACK_INCOMPLETE';
        if (recycleId && !preserve) await discardRecycle(root, recycleId);
        throw error;
    } finally {
        try {
            if (!preserve) await fs.rm(stageRoot, { recursive: true, force: true }).catch(() => {});
        } finally { await release({ preserve }); }
    }
}

module.exports = { validateImportedRecords, validatePortablePaths, collectFiles, archiveAuth, clearTravelData, exportDataArchive, importDataArchive };
