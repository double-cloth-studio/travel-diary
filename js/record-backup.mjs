import { MAXIMUM_RECORDS } from './file-limits.mjs?v=4.1.11';

export const FULL_DATABASE = 'diary.sqlite';
export const SELECTION_DATABASE = 'selection.sqlite';

export function backupDatabase(entries) {
    const databases = entries.filter(entry => [FULL_DATABASE, SELECTION_DATABASE].includes(entry.name));
    if (databases.length !== 1) throw new Error('请选择含独立 SQLite 数据库的日记备份。');
    return databases[0];
}

export function sortBackupRecords(records) {
    return [...records].sort((left, right) => String(right.date || '').localeCompare(String(left.date || '')));
}

export function recordFilePaths(records) {
    return new Set(records.flatMap(record => [record.desc_md,
        ...(record.photos || []).map(name => `${record.photo_folder}/${name}`),
        ...(record.videos || []).map(name => `${record.video_folder}/${name}`)]));
}

export function selectBackupRecords(records, paths) {
    if (!Array.isArray(records) || !Array.isArray(paths) || !paths.length || paths.length > MAXIMUM_RECORDS
        || paths.some(path => typeof path !== 'string' || !path || path.length > 200) || new Set(paths).size !== paths.length) {
        throw new Error('请选择有效且不重复的旅行记录。');
    }
    const selected = new Set(paths);
    const result = records.filter(record => selected.has(record.desc_md));
    if (result.length !== paths.length) throw new Error('所选记录已变化或不存在，请重新选择。');
    return sortBackupRecords(result);
}

// 浏览器仅重组被选中的文件，数据库交给服务端校验和筛选。
export function selectedEntries(entries, records) {
    const paths = recordFilePaths(records);
    const database = backupDatabase(entries);
    const files = entries.filter(entry => entry === database || paths.has(entry.name) || entry.name === '.secrets/auth.json');
    const available = new Set(files.map(entry => entry.name));
    if (records.some(record => !available.has(record.desc_md))) throw new Error('所选记录缺少正文文件。');
    return files;
}
