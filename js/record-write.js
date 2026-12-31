const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const database = require('./database.js');
const journal = require('./file-journal.js');
const { failure } = require('./data-error.js');
const { acquireDataLock } = require('./data-lock.js');
const { digestSource, readMediaIndex } = require('./media-index.js');
const { fileSource, fileVersion } = require('./file-stream.js');
const { captureRecycle, discardRecycle } = require('./recycle-bin.js');
const { ordinaryPath, checkedDirectory, fileKey } = require('./data-path.js');

const MAXIMUM_PROFILE_IMAGE_BYTES = 6 * 1024 * 1024;
const MAXIMUM_OWNER_NAME_LENGTH = 24;

async function checkedFile(file, sourceVersions) {
    const stat = await fs.lstat(file, { bigint: true });
    if (stat.isSymbolicLink() || !stat.isFile()) throw failure(403, '数据文件必须是普通文件，不能是链接。');
    if (sourceVersions && sourceVersions.get(fileKey(file)) !== fileVersion(stat)) {
        throw failure(409, '日记正文或附件在移入回收站期间已变化，请刷新后重新核对。');
    }
}

async function writeSynced(root, file, content) {
    const handle = await fs.open(file, 'wx');
    try {
        try {
            await journal.created(root, file);
            await handle.writeFile(content);
            await handle.sync();
        } finally {
            await handle.close();
        }
    } catch (error) {
        await fs.unlink(file).catch(() => {});
        throw error;
    }
}

async function resolveMarkdownFile(root, markdownPath, createDirectory = false) {
    const { isSafeAsciiFileName } = await import('./slug.mjs');
    const match = typeof markdownPath === 'string'
        ? markdownPath.match(/^data\/travel-diary\/(\d{4})\/([^/]+\.md)$/)
        : null;
    if (!match || !isSafeAsciiFileName(match[2])) throw failure(400, '旅行正文路径无效。');
    const directory = await checkedDirectory(root, 'data/travel-diary/' + match[1], createDirectory);
    return path.join(directory, match[2]);
}

function readProfilePicture(payload) {
    const encoded = payload && Object.keys(payload).length === 1 && typeof payload.data === 'string'
        ? payload.data
        : '';
    if (!encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
        throw failure(400, '头像图片内容无效。');
    }
    const picture = Buffer.from(encoded, 'base64');
    if (!picture.length || picture.length > MAXIMUM_PROFILE_IMAGE_BYTES) {
        throw failure(413, '头像图片不能超过 6 MB。');
    }
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (picture.length < 33 || !picture.subarray(0, 8).equals(pngSignature)
        || picture.toString('ascii', 12, 16) !== 'IHDR') {
        throw failure(400, '头像必须是有效的 PNG 图片。');
    }
    const width = picture.readUInt32BE(16);
    const height = picture.readUInt32BE(20);
    if (!width || !height || width > 2048 || height > 2048) {
        throw failure(400, '头像图片尺寸无效。');
    }
    return picture;
}

function readOwnerName(payload) {
    const encoded = payload && Object.keys(payload).length === 1 && typeof payload.name === 'string'
        ? payload.name
        : '';
    const name = encoded.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!name) throw failure(400, '扉页署名不能为空。');
    if ([...name].length > MAXIMUM_OWNER_NAME_LENGTH) {
        throw failure(400, `扉页署名不能超过 ${MAXIMUM_OWNER_NAME_LENGTH} 个字符。`);
    }
    return name;
}

async function writeProfileFile(root, fileName, content, authorize) {
    const releaseLock = await acquireDataLock(root);
    const suffix = randomBytes(8).toString('hex');
    let temporaryFile = '';
    let backupFile = '';
    let profileRecycleId;
    let committed = false;
    try {
        await authorize?.();
        const profileDirectory = await checkedDirectory(root, 'data/profile', true);
        const targetFile = path.join(profileDirectory, fileName);
        try { await checkedFile(targetFile); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        try { profileRecycleId = await captureRecycle(root, { kind: 'version', title: fileName === 'profile-picture.png' ? '更换前的头像' : '修改前的署名', files: [{ path: `data/profile/${fileName}` }] }); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        temporaryFile = path.join(profileDirectory, `.${fileName}-${suffix}.tmp`);
        await writeSynced(root, temporaryFile, content);
        const backup = path.join(profileDirectory, `.${fileName}-${suffix}.bak`);
        try {
            await journal.move(root, targetFile, backup);
            backupFile = backup;
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        let installed = false;
        try {
            await authorize?.();
            await journal.move(root, temporaryFile, targetFile);
            installed = true;
            journal.commitFiles(root);
            temporaryFile = '';
            committed = true;
        } catch (error) {
            if (backupFile) {
                await fs.rename(backupFile, targetFile);
                backupFile = '';
            } else if (installed) await fs.unlink(targetFile);
            throw error;
        }
        return { path: `data/profile/${fileName}` };
    } finally {
        try {
            if (temporaryFile) await fs.unlink(temporaryFile).catch(() => {});
            if (committed && backupFile) await fs.unlink(backupFile).catch(() => {});
            if (!committed && profileRecycleId && !backupFile) await discardRecycle(root, profileRecycleId);
        } finally { await releaseLock(); }
    }
}

async function saveProfilePicture(root, payload, authorize) {
    const picture = readProfilePicture(payload);
    return writeProfileFile(root, 'profile-picture.png', picture, authorize);
}

async function saveOwnerName(root, payload, authorize) {
    const name = readOwnerName(payload);
    return writeProfileFile(root, 'owner-name.txt', name, authorize);
}

async function saveProfile(root, payload, authorize) {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)
        && Object.prototype.hasOwnProperty.call(payload, 'name')) {
        return saveOwnerName(root, payload, authorize);
    }
    return saveProfilePicture(root, payload, authorize);
}

function placeCandidates(root, record) {
    return database.withDatabase(root, db => db.prepare(`
        SELECT date, desc_md, country_code, country, admin_area, locality, photo_folder, video_folder,
            (SELECT value FROM diary_attribute WHERE record_id=diary.record_id AND name='province') AS province,
            (SELECT value FROM diary_attribute WHERE record_id=diary.record_id AND name='city') AS city
        FROM diary WHERE desc_md LIKE ? OR photo_folder LIKE ? OR video_folder LIKE ?
        ORDER BY date,ordinal`).all(record.desc_md.slice(0, -3) + '%',
            record.photo_folder ? record.photo_folder + '%' : null, record.video_folder ? record.video_folder + '%' : null));
}

function mediaOwners(root, name) {
    const collation = process.platform === 'win32' ? ' COLLATE NOCASE' : '';
    return database.withDatabase(root, db => db.prepare(`
        SELECT d.desc_md, d.date, d.locality FROM attachment a JOIN diary d USING(record_id)
        WHERE a.path=?${collation} ORDER BY d.date,d.ordinal`).all(name));
}

async function findMediaContent(root, name, folders, type) {
    for (const folder of folders) {
        if (!folder) continue;
        if (!folder.startsWith(`data/${type}/`)) throw failure(403, '原媒体目录无效，请先修复旅行索引。');
        try {
            const file = await ordinaryPath(root, `${folder}/${name}`);
            return { folder, data: await fileSource(file) };
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    return null;
}

async function stageRecordMediaType(root, record, uploads, sourceMedia, options) {
    const createdFiles = [];
    let createdMediaDir;
    const rollback = async () => {
        for (const file of createdFiles) await fs.unlink(file).catch(() => {});
        if (createdMediaDir) await fs.rmdir(createdMediaDir).catch(() => {});
    };
    const names = record[options.listField] || [];
    const folder = record[options.folderField] || '';
    const sourceNames = sourceMedia.names || [];
    if (!names.length && !uploads.length) return { rollback };
    if (options.syncMediaFiles === false && !uploads.length) return { rollback };

    const previousNames = new Set(options.previousNames);
    const previousFolder = options.previousFolder;
    // 仅目录和文件名都未变化时，直接核对目录项，不读取已有媒体的内容。
    if (!uploads.length && (!previousFolder || previousFolder === folder)) {
        try {
            const mediaDir = await checkedDirectory(root, folder);
            for (const name of names) await checkedFile(path.join(mediaDir, name));
            return { rollback };
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }

    let mediaDir;
    const ensureMediaDir = async () => {
        if (mediaDir) return mediaDir;
        const parent = await checkedDirectory(root, path.posix.dirname(folder), true);
        const target = path.join(parent, path.basename(folder));
        try {
            await fs.mkdir(target);
            createdMediaDir = target;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            await checkedDirectory(root, folder);
        }
        mediaDir = target;
        return mediaDir;
    };
    const writeMedia = async (name, content) => {
        const directory = await ensureMediaDir();
        const mediaPath = path.join(directory, name);
        // 跨日记确认后可复用同路径同内容文件，回滚只删除本次创建的文件。
        try {
            await checkedFile(mediaPath);
            const { sourceOf } = await import('./zip-stream.mjs');
            const actual = await fileSource(mediaPath);
            const expected = sourceOf(content);
            if (actual.size === expected.size && await digestSource(actual) === await digestSource(expected)) return;
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        const handle = await fs.open(mediaPath, 'wx');
        createdFiles.push(mediaPath);
        try {
            await journal.created(root, mediaPath);
            if (content.chunks) {
                for await (const chunk of content.chunks()) await handle.writeFile(chunk);
            } else await handle.writeFile(content);
            await handle.sync();
        }
        finally { await handle.close(); }
    };

    try {
        for (let index = 0; index < sourceNames.length; index += 1) {
            if (options.syncMediaFiles === false) continue;
            const name = (sourceMedia.targetNames || names)[index];
            if (!name) continue;
            const sourceName = sourceNames[index];
            // 迁移时先定位原附件，再让写入逻辑比对同名目标，避免误用另一份内容。
            const folders = previousNames.has(sourceName)
                ? [previousFolder, sourceMedia.folder]
                : [sourceMedia.folder, previousFolder];
            const content = await findMediaContent(root, sourceName, new Set(folders), options.listField);
            if (!content) {
                throw failure(400, `${options.label}目录或文件不存在、不可读。请先将${options.label}放入项目对应目录，再保存记录。`);
            }
            if (name === sourceName && content.folder === folder) continue;
            await writeMedia(name, content.data);
        }
        for (let index = 0; index < uploads.length; index += 1) {
            const name = (sourceMedia.targetNames || names)[sourceNames.length + index];
            if (!name) continue;
            const buffer = uploadBuffer(uploads[index], options.label);
            await writeMedia(name, buffer);
        }
        return { rollback };
    } catch (error) {
        await rollback();
        if (error.code === 'EEXIST') throw failure(409, `目标${options.label}文件已存在，未覆盖。请调整文件名后重试。`);
        throw error;
    }
}

async function stageRecordMedia(root, record, uploads, sourcePhotos, sourceVideos, previousMedia = {}, syncMediaFiles = true) {
    const stages = [];
    const rollback = async () => {
        for (const stage of [...stages].reverse()) await stage.rollback();
    };
    try {
        stages.push(await stageRecordMediaType(root, record, uploads.filter(upload => upload.kind === 'image'), sourcePhotos, {
            label: '照片', folderField: 'photo_folder', listField: 'photos',
            previousFolder: previousMedia.photo_folder, previousNames: previousMedia.photos, syncMediaFiles
        }));
        stages.push(await stageRecordMediaType(root, record, uploads.filter(upload => upload.kind === 'video'), sourceVideos, {
            label: '视频', folderField: 'video_folder', listField: 'videos',
            previousFolder: previousMedia.video_folder, previousNames: previousMedia.videos, syncMediaFiles
        }));
        return { rollback };
    } catch (error) {
        await rollback();
        throw error;
    }
}

function referencedMedia(root, records) {
    const referenced = new Set();
    for (const record of records) {
        for (const [folder, list] of [['photo_folder', 'photos'], ['video_folder', 'videos']]) {
            if (!record?.[folder] || !Array.isArray(record[list])) continue;
            for (const name of record[list]) referenced.add(fileKey(path.resolve(root, record[folder], name)));
        }
    }
    return referenced;
}

function sharedMedia(root, deleted, retained = []) {
    const result = referencedMedia(root, retained);
    const names = JSON.stringify(deleted.map(record => record.desc_md));
    const collation = process.platform === 'win32' ? ' COLLATE NOCASE' : '';
    database.withDatabase(root, db => {
        const rows = db.prepare(`WITH removed AS (SELECT record_id FROM diary WHERE desc_md IN (SELECT value FROM json_each(?)))
            SELECT DISTINCT a.path FROM attachment a WHERE a.record_id IN removed AND EXISTS
            (SELECT 1 FROM attachment b WHERE b.path=a.path${collation} AND b.record_id NOT IN removed)`).all(names);
        for (const { path: name } of rows) result.add(fileKey(path.resolve(root, name)));
    });
    return result;
}

async function stageUnusedMedia(root, previous, stillReferenced, { updated, sourceVersions } = {}) {
    const { isSafeAsciiFileName } = await import('./slug.mjs');
    const staged = [];
    const directories = new Map();
    let recycleId;
    const rollback = async () => {
        const results = await Promise.allSettled([...staged].reverse().map(({ file, backup }) => fs.rename(backup, file)));
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
        if (recycleId) await discardRecycle(root, recycleId);
    };
    const commit = async () => {
        for (const { backup } of staged) await fs.unlink(backup).catch(() => {});
        for (const [directory, boundary] of directories) {
            // 只逐级移除空目录，保留媒体根目录和任何仍有内容的父目录。
            for (let current = directory; current !== boundary; current = path.dirname(current)) {
                try { await fs.rmdir(current); }
                catch (error) { if (error.code !== 'ENOENT') break; }
            }
        }
    };
    try {
        for (const { folderField, listField, prefix } of [
            { folderField: 'photo_folder', listField: 'photos', prefix: 'data/photos/' },
            { folderField: 'video_folder', listField: 'videos', prefix: 'data/videos/' }
        ]) {
            const oldFolder = previous[folderField] || '';
            if (!oldFolder.startsWith(prefix) || !oldFolder.slice(prefix.length).split('/').every(isSafeAsciiFileName)) continue;
            const oldNames = previous[listField] || [];
            let directory;
            try { directory = await checkedDirectory(root, oldFolder); }
            catch (error) { if (error.code === 'ENOENT') continue; throw error; }
            directories.set(directory, path.resolve(root, prefix));
            for (const name of new Set(oldNames)) {
                if (!isSafeAsciiFileName(name)) continue;
                const file = path.join(directory, name);
                if (stillReferenced.has(fileKey(file))) continue;
                try { await checkedFile(file, sourceVersions); }
                catch (error) { if (error.code === 'ENOENT') continue; throw error; }
                const backup = path.join(directory, `.travel-media-${randomBytes(16).toString('hex')}.bak`);
                await journal.move(root, file, backup);
                staged.push({ file, backup });
            }
        }
        // 删除整篇时，调用方已归档正文和附件。编辑时另行留存本篇移除的引用。
        if (updated) {
            const { recordFilePaths } = await import('./record-backup.mjs');
            const retained = recordFilePaths([updated]);
            const relative = file => path.relative(root, file).split(path.sep).join('/');
            const files = new Map(staged.map(({ file, backup }) => {
                const name = relative(file);
                return [name, { path: name, source: relative(backup) }];
            }));
            for (const name of recordFilePaths([previous])) {
                if (!/^data\/(photos|videos)\//.test(name) || retained.has(name) || files.has(name)) continue;
                try { await ordinaryPath(root, name); files.set(name, { path: name }); }
                catch (error) { if (error.code !== 'ENOENT') throw error; }
            }
            if (files.size) recycleId = await captureRecycle(root, { title: '编辑日记时移除的媒体', mediaReferences: [previous], files: [...files.values()] });
        }
        return { rollback, commit };
    } catch (error) {
        await rollback();
        throw error;
    }
}

function uploadBuffer(media, label) {
    if (media.data?.chunks) return media.data;
    if (media.data instanceof Uint8Array) {
        return Buffer.from(media.data.buffer, media.data.byteOffset, media.data.byteLength);
    }
    const buffer = Buffer.from(media.data, 'base64');
    if (buffer.toString('base64') !== media.data) throw failure(400, `${label}编码无效。`);
    return buffer;
}

async function readMediaContents(root, uploads, sourceMedia, label) {
    const contents = [];
    if (sourceMedia.names.length) {
        const sourceDir = await checkedDirectory(root, sourceMedia.folder);
        for (const name of sourceMedia.names) {
            await checkedFile(path.join(sourceDir, name));
            contents.push(await fileSource(path.join(sourceDir, name)));
        }
    }
    for (const media of uploads) {
        contents.push(uploadBuffer(media, label));
    }
    return sourceMedia.order ? sourceMedia.order.map(index => contents[index]) : contents;
}

async function rejectDuplicateUploads(root, prepared, existing, confirmation) {
    const { uploads, sourcePhotos, sourceVideos, record } = prepared;
    if (!uploads.length) return;
    const { sourceOf } = await import('./zip-stream.mjs');
    const signatures = new Map();
    const reject = name => { throw failure(409, `“${name}”已上传过一样的文件，同一篇日记不能重复上传。`, 'DUPLICATE_MEDIA'); };
    for (const media of uploads) {
        const signature = `${media.size}:${await digestSource(sourceOf(uploadBuffer(media, '媒体')))}`;
        if (signatures.has(signature)) reject(media.name);
        signatures.set(signature, media.name);
    }
    const { recordFilePaths } = await import('./record-backup.mjs');
    const ownPaths = new Set([...recordFilePaths(existing ? [existing] : [])].map(fileKey));
    for (const source of [sourcePhotos, sourceVideos]) {
        for (const name of source.names) ownPaths.add(fileKey(`${source.folder}/${name}`));
    }
    const files = await readMediaIndex(root, new Set(uploads.map(media => media.size)));
    const duplicates = [];
    for (const file of files) {
        const name = signatures.get(`${file.size}:${file.digest}`);
        if (!name) continue;
        if (ownPaths.has(fileKey(file.path))) reject(name);
        duplicates.push({ name, path: file.path, records: mediaOwners(root, file.path) });
    }
    if (!duplicates.length) return;
    duplicates.sort((a, b) => a.path.localeCompare(b.path));
    const expected = createHash('sha256').update(JSON.stringify([existing?.desc_md, record.desc_md,
        [...signatures].sort(), duplicates])).digest('hex');
    if (confirmation === expected) return;
    throw Object.assign(failure(409, '这些媒体已存在于其他日记或媒体目录，请确认是否继续保存。', 'MEDIA_DUPLICATE_WARNING'), {
        duplicates, confirmation: expected
    });
}

async function verifySavedMedia(root, record, contents, options) {
    if (!contents.length) return;
    const mediaDir = await checkedDirectory(root, record[options.folderField]);
    for (let index = 0; index < record[options.listField].length; index += 1) {
        const mediaPath = path.join(mediaDir, record[options.listField][index]);
        await checkedFile(mediaPath);
        const { sourceOf } = await import('./zip-stream.mjs');
        const expected = sourceOf(contents[index]);
        const actual = await fileSource(mediaPath);
        if (actual.size !== expected.size || await digestSource(actual) !== await digestSource(expected)) {
            throw failure(409, `已保存${options.label}与本次所选内容不同，未覆盖现有文件。`);
        }
    }
}

async function resolvePlacePaths(root, prepared, input, records, existing) {
    const { defaultMarkdownPath } = await import('./record-input.mjs');
    const { normalizeTravelLocation } = await import('./location.mjs');
    const { record, uploads } = prepared;
    const placeKey = item => normalizeTravelLocation(item).locationKey.normalize('NFKC').toLowerCase();
    const location = placeKey(record);
    const samePlace = item => placeKey(item) === location;
    const suffix = createHash('sha256').update(location).digest('hex').slice(0, 12);
    const defaultPath = defaultMarkdownPath(record.date, record.locality);
    const fields = [];
    const requestedPath = (input.desc_md || '').trim();
    if (!requestedPath || requestedPath === defaultPath) fields.push(['desc_md', '.md']);
    if (uploads.some(item => item.kind === 'image')) fields.push(['photo_folder', '']);
    if (uploads.some(item => item.kind === 'video')) fields.push(['video_folder', '']);
    for (const [field, extension] of fields) {
        const original = record[field];
        const stem = extension ? original.slice(0, -extension.length) : original;
        const alternate = `${stem}-${suffix}`;
        const escapedAlternate = alternate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const numberedPath = new RegExp(`^${escapedAlternate}-(?:[2-9]|[1-9][0-9]+)${extension.replace('.', '\\.')}$`);
        const isGeneratedPath = value => typeof value === 'string' && (value === original
            || value === `${alternate}${extension}`
            || numberedPath.test(value));
        // 重试沿用已保存的实际路径，避免后续新增的同音地点改变分配结果。
        if (existing && samePlace(existing) && isGeneratedPath(existing[field])) {
            record[field] = existing[field];
            continue;
        }
        if (!extension) {
            const owner = records.find(item => samePlace(item) && isGeneratedPath(item[field]));
            if (owner) {
                record[field] = owner[field];
                continue;
            }
        }
        const occupied = records.some(item => item[field]?.toLowerCase() === original.toLowerCase() && !samePlace(item));
        if (!occupied) continue;
        let sequence = 1;
        let candidate;
        let unavailable;
        do {
            candidate = `${alternate}${sequence === 1 ? '' : `-${sequence}`}${extension}`;
            unavailable = records.some(item => item[field]?.toLowerCase() === candidate.toLowerCase());
            if (!unavailable) {
                try { await fs.lstat(path.join(root, candidate)); unavailable = true; }
                catch (error) { if (error.code !== 'ENOENT') throw error; }
            }
            sequence += 1;
        } while (unavailable);
        record[field] = candidate;
    }
}

async function prepareDraft(root, draft) {
    const { prepareRecord } = await import('./record-input.mjs');
    const catalog = JSON.parse(await fs.readFile(path.join(root, 'assets/catalogs/countries.json'), 'utf8'));
    try { return prepareRecord(draft, catalog.countries); }
    catch (error) { throw failure(400, error.message); }
}

async function saveRecord(root, payload, authorize, confirmation) {
    const prepared = await prepareDraft(root, payload);
    const { record, markdown, uploads, sourcePhotos, sourceVideos } = prepared;
    const photoUploads = uploads.filter(upload => upload.kind === 'image');
    const videoUploads = uploads.filter(upload => upload.kind === 'video');
    const releaseLock = await acquireDataLock(root);
    let createdMarkdown;
    let mediaStage;
    try {
        await authorize?.();
        const revision = database.revision(root);
        const { recordIdentity } = await import('./record-identity.mjs');
        const requestedId = `r-${createHash('sha256').update(`${payload.requestId}\0${record.desc_md}`).digest('hex').slice(0, 32)}`;
        const [saved] = database.loadRecords(root, 'WHERE record_id=?', [requestedId]);
        const records = placeCandidates(root, record);
        await resolvePlacePaths(root, prepared, payload.input, records, saved);
        const existing = saved || database.loadRecords(root, 'WHERE desc_md=?', [record.desc_md])[0];
        record.record_id = existing ? recordIdentity(existing) : requestedId;
        const { canonical } = await import('./record-diff.mjs');
        if (existing && canonical({ ...existing, record_id: recordIdentity(existing) }) !== canonical(record)) {
            throw failure(409, '这份草稿已保存，但内容不同。请重新打开新增窗口创建另一条记录。');
        }
        const { MAXIMUM_RECORDS } = await import('./file-limits.mjs');
        if (!existing && database.withDatabase(root, db => db.prepare('SELECT count(*) AS n FROM diary').get().n) >= MAXIMUM_RECORDS) {
            throw failure(409, `日记已达 ${MAXIMUM_RECORDS} 篇上限，请先备份并整理现有记录。`, 'RECORD_LIMIT_REACHED');
        }
        const diaryDir = await checkedDirectory(root, 'data/travel-diary/' + record.date.slice(0, 4), true);
        const diaryFile = path.join(diaryDir, path.basename(record.desc_md));
        if (existing) {
            await checkedFile(diaryFile);
            if (await fs.readFile(diaryFile, 'utf8') !== markdown) throw failure(409, '这份草稿已保存，但正文已改变，未覆盖现有文件。');
            const photoContents = await readMediaContents(root, photoUploads, sourcePhotos, '照片');
            const videoContents = await readMediaContents(root, videoUploads, sourceVideos, '视频');
            await verifySavedMedia(root, record, photoContents, { label: '照片', folderField: 'photo_folder', listField: 'photos' });
            await verifySavedMedia(root, record, videoContents, { label: '视频', folderField: 'video_folder', listField: 'videos' });
            return { record, alreadySaved: true };
        }
        await rejectDuplicateUploads(root, prepared, null, confirmation);
        mediaStage = await stageRecordMedia(root, record, uploads, sourcePhotos, sourceVideos);
        try {
            await writeSynced(root, diaryFile, markdown);
            createdMarkdown = diaryFile;
        } catch (error) {
            if (error.code === 'EEXIST') throw failure(409, '目标日记文件已存在，未覆盖。请保留草稿并检查文件。');
            throw error;
        }
        await authorize?.();
        database.changeRecords(root, [], record, revision);
        createdMarkdown = null;
        mediaStage = null;
        return { record, alreadySaved: false };
    } finally {
        if (createdMarkdown) await fs.unlink(createdMarkdown).catch(() => {});
        if (mediaStage) await mediaStage.rollback();
        await releaseLock();
    }
}

// 浏览器读取 UTF-8 正文时会去掉开头的 BOM，快照仍须逐字匹配其余内容。
function matchesMarkdown(markdown, expected) {
    return markdown === expected || (markdown.startsWith('\uFEFF') && markdown.slice(1) === expected);
}

async function updateRecord(root, payload, authorize, confirmation) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
        || typeof payload.originalDescMd !== 'string' || payload.originalDescMd.length > 200) {
        throw failure(400, '缺少要修改的旅行记录标识。');
    }
    if (payload.expected != null && (!payload.expected.record || typeof payload.expected.record !== 'object'
        || Array.isArray(payload.expected.record) || typeof payload.expected.markdown !== 'string')) {
        throw failure(400, '原旅行记录快照无效，请重新打开编辑器。');
    }
    if (payload.syncMediaFiles !== undefined && typeof payload.syncMediaFiles !== 'boolean') {
        throw failure(400, '真实媒体文件同步选项必须是布尔值。');
    }
    const syncMediaFiles = payload.syncMediaFiles !== false;
    const { buildMarkdown, recordMetadataSnapshot } = await import('./record-input.mjs');
    const prepared = await prepareDraft(root, payload.draft);
    const { record, markdown, uploads, sourcePhotos, sourceVideos } = prepared;
    const releaseLock = await acquireDataLock(root);
    let mediaStage;
    let unusedMediaStage;
    let temporaryMarkdown;
    let backupMarkdown;
    let createdMarkdown;
    let editRecycleId;
    let oldDiaryFile;
    let newDiaryFile;
    let committed = false;
    try {
        await authorize?.();
        const revision = database.revision(root);
        const [existing] = database.loadRecords(root, 'WHERE desc_md=?', [payload.originalDescMd]);
        if (!existing) throw failure(409, '原旅行记录已不存在，请刷新页面后重试。');
        const candidates = placeCandidates(root, record).filter(item => item.desc_md !== existing.desc_md);
        await resolvePlacePaths(root, prepared, payload.draft.input, candidates, existing);
        if (record.desc_md !== existing.desc_md && database.loadRecords(root, 'WHERE desc_md=?', [record.desc_md]).length) {
            throw failure(409, '目标正文路径已被另一条旅行记录使用。');
        }
        const recordFields = new Set([
            'date', 'country', 'country_code', 'admin_area', 'admin_area_type', 'locality',
            'locality_type', 'trip_id', 'desc_md', 'photo_folder', 'photos', 'video_folder', 'videos', 'media_order'
        ]);
        const preserved = Object.fromEntries(Object.entries(existing).filter(([key]) => !recordFields.has(key)));
        const { recordIdentity } = await import('./record-identity.mjs');
        const { canonical } = await import('./record-diff.mjs');
        if (payload.expected && recordIdentity(existing) !== recordIdentity(payload.expected.record)) {
            throw failure(409, '原正文路径已属于另一篇日记，请先导出草稿，再刷新页面核对。');
        }
        const updatedRecord = { ...preserved, ...record, record_id: recordIdentity(existing) };
        oldDiaryFile = await resolveMarkdownFile(root, payload.originalDescMd);
        newDiaryFile = await resolveMarkdownFile(root, record.desc_md, true);
        await checkedFile(oldDiaryFile);
        const oldMarkdown = await fs.readFile(oldDiaryFile, 'utf8');
        // 按编辑器的标题、正文规则比较，格式差异不触发回收或改写原文件。
        const normalizedMarkdown = oldMarkdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const heading = normalizedMarkdown.match(/^# ([^\n]*)(?:\n|$)/);
        const comparableMarkdown = heading
            ? buildMarkdown({ title: heading[1], body: normalizedMarkdown.slice(heading[0].length) })
            : normalizedMarkdown;
        const markdownChanged = comparableMarkdown !== markdown;
        if (canonical(existing) === canonical(updatedRecord) && !markdownChanged && !uploads.length) {
            if (syncMediaFiles) {
                unusedMediaStage = await stageUnusedMedia(root, existing, referencedMedia(root, [existing]), { updated: updatedRecord });
                await authorize?.();
                committed = true;
                await unusedMediaStage.commit();
            }
            return { record: updatedRecord, alreadySaved: true };
        }
        if (payload.expected && (recordMetadataSnapshot(existing) !== recordMetadataSnapshot(payload.expected.record)
            || !matchesMarkdown(oldMarkdown, payload.expected.markdown))) {
            throw failure(409, '这条旅行记录已在其他窗口或文件中修改，未覆盖最新内容。请先导出草稿，再刷新页面并重新打开记录。');
        }

        await rejectDuplicateUploads(root, prepared, existing, confirmation);
        if (markdownChanged || oldDiaryFile !== newDiaryFile) editRecycleId = await captureRecycle(root, { kind: 'version', title: '编辑前的日记正文', displayRecords: [existing], files: [{ path: existing.desc_md }] });
        mediaStage = await stageRecordMedia(root, record, uploads, sourcePhotos, sourceVideos, existing, syncMediaFiles);
        if (syncMediaFiles) {
            const retained = sharedMedia(root, [existing], [updatedRecord]);
            unusedMediaStage = await stageUnusedMedia(root, existing, retained, { updated: updatedRecord });
        }
        if (newDiaryFile === oldDiaryFile && markdownChanged) {
            temporaryMarkdown = path.join(path.dirname(newDiaryFile), `.travel-edit-${randomBytes(16).toString('hex')}.tmp`);
            await writeSynced(root, temporaryMarkdown, markdown);
        }

        // 复制附件可能很慢，复核授权后再移走原件并检查实际版本。
        await authorize?.();
        if (newDiaryFile !== oldDiaryFile) {
            // 先独占新路径，避免大小写不敏感的卷把同一文件当成两个回滚目标。
            await resolveMarkdownFile(root, record.desc_md);
            try {
                await writeSynced(root, newDiaryFile, markdownChanged ? markdown : oldMarkdown);
                createdMarkdown = newDiaryFile;
            } catch (error) {
                if (error.code === 'EEXIST') throw failure(409, '目标日记文件已存在，未覆盖。请调整正文路径后重试。');
                throw error;
            }
            await authorize?.();
        }
        const conflict = () => failure(409, '日记正文在保存期间已变化，未覆盖。请保留草稿，刷新后重新打开记录。');
        try {
            await ordinaryPath(root, payload.originalDescMd);
            if (newDiaryFile !== oldDiaryFile || markdownChanged) {
                const backupPath = path.join(path.dirname(oldDiaryFile), `.travel-edit-${randomBytes(16).toString('hex')}.bak`);
                await journal.move(root, oldDiaryFile, backupPath);
                backupMarkdown = backupPath;
                await checkedFile(backupMarkdown);
            }
            if (await fs.readFile(backupMarkdown || oldDiaryFile, 'utf8') !== oldMarkdown) throw conflict();
        } catch (error) {
            if (error.code === 'ENOENT') throw conflict();
            throw error;
        }
        if (temporaryMarkdown) {
            await journal.move(root, temporaryMarkdown, newDiaryFile);
            temporaryMarkdown = null;
        }
        database.changeRecords(root, [existing.desc_md], updatedRecord, revision);
        committed = true;
        if (backupMarkdown) await fs.unlink(backupMarkdown).catch(() => {});
        backupMarkdown = null;
        createdMarkdown = null;
        if (unusedMediaStage) await unusedMediaStage.commit();
        return { record: updatedRecord, alreadySaved: false };
    } finally {
        try {
            if (!committed) {
                if (temporaryMarkdown) await fs.unlink(temporaryMarkdown).catch(() => {});
                try {
                    // 用原文件直接替换失败写入，恢复失败时保留回收副本。
                    if (backupMarkdown) await fs.rename(backupMarkdown, oldDiaryFile);
                    if (createdMarkdown) await fs.unlink(createdMarkdown);
                    if (editRecycleId) await discardRecycle(root, editRecycleId);
                } finally {
                    try { await unusedMediaStage?.rollback(); }
                    finally { await mediaStage?.rollback(); }
                }
            }
        } finally {
            await releaseLock();
        }
    }
}

async function deleteRecord(root, payload, authorize) {
    const { MAXIMUM_RECORDS } = await import('./file-limits.mjs');
    const paths = payload?.paths ?? [payload?.desc_md];
    if (!Array.isArray(paths) || !paths.length || paths.length > MAXIMUM_RECORDS
        || paths.some(name => typeof name !== 'string' || !name || name.length > 200)
        || new Set(paths).size !== paths.length) throw failure(400, '请选择有效且不重复的旅行记录。');
    if (payload.expectedMarkdown !== undefined && (paths.length !== 1 || typeof payload.expectedMarkdown !== 'string')) {
        throw failure(400, '正文快照仅适用于单篇日记，请刷新后重新选择。');
    }
    const releaseLock = await acquireDataLock(root);
    const moved = [];
    const stages = [];
    const recycleIds = [];
    let committed = false;
    try {
        await authorize?.();
        const revision = database.revision(root);
        const records = database.loadRecords(root, 'WHERE desc_md IN (SELECT value FROM json_each(?))', [JSON.stringify(paths)]);
        const matched = new Map(records.map(record => [record.desc_md, record]));
        if (matched.size !== paths.length) throw failure(409, '旅行记录已不存在，请刷新页面后重试。');
        const deleted = paths.map(name => matched.get(name));
        if (payload.expectedRecords !== undefined && JSON.stringify(deleted) !== JSON.stringify(payload.expectedRecords)) {
            throw failure(409, '所选日记在选择后已变化，请刷新后重新选择。');
        }
        const retained = sharedMedia(root, deleted);
        const sourceVersions = new Map();
        const { recordFilePaths } = await import('./record-backup.mjs');
        // 全部留存成功后才移动文件，各篇日记分别留在回收站便于选择恢复。
        for (const record of deleted) recycleIds.push(await captureRecycle(root, {
            kind: 'record', title: `${record.date || ''} ${record.locality || '删除的日记'}`.trim(), records: [record], sourceVersions,
            files: [...recordFilePaths([record])].map(name => ({ path: name, optional: true }))
        }));
        for (const record of deleted) {
            stages.push(await stageUnusedMedia(root, record, retained, { sourceVersions }));
            try {
                const original = await resolveMarkdownFile(root, record.desc_md);
                await checkedFile(original, sourceVersions);
                const backup = path.join(path.dirname(original), `.travel-delete-${randomBytes(16).toString('hex')}.bak`);
                await journal.move(root, original, backup);
                moved.push({ original, backup });
                if (payload.expectedMarkdown !== undefined && !matchesMarkdown(await fs.readFile(backup, 'utf8'), payload.expectedMarkdown)) {
                    throw failure(409, '日记正文在阅读后已变化，请刷新后重新核对。');
                }
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
                if (payload.expectedMarkdown !== undefined) throw failure(409, '日记正文已不存在，请刷新后重新核对。');
            }
        }
        await authorize?.();
        database.changeRecords(root, paths, null, revision);
        committed = true;
        for (const stage of stages) await stage.commit();
        for (const file of moved) await fs.unlink(file.backup).catch(() => {});
        return { record: deleted[0], records: deleted };
    } finally {
        try {
            if (!committed) {
                const results = await Promise.allSettled([
                    ...moved.map(file => fs.rename(file.backup, file.original)),
                    ...stages.map(stage => stage.rollback())
                ]);
                const failed = results.find(result => result.status === 'rejected');
                if (failed) throw failed.reason;
                for (const id of recycleIds) await discardRecycle(root, id);
            }
        } finally { await releaseLock(); }
    }
}

module.exports = { saveProfile, saveRecord, updateRecord, deleteRecord };
