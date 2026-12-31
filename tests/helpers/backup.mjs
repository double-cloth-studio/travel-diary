import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSchema, recordWriter, transaction } from '../../js/database.js';
import { inspectDatabase } from '../../js/archive-database.js';
import { identifyRecords } from '../../js/record-identity.mjs';
import { backupDatabase, FULL_DATABASE, SELECTION_DATABASE, recordFilePaths, sortBackupRecords } from '../../js/record-backup.mjs';
import { readSourceText } from '../../js/zip-stream.mjs';
import { AUTH_CONFIG } from './auth.mjs';

export const authEntry = { name: '.secrets/auth.json', data: JSON.stringify(AUTH_CONFIG) };
export function indexEntry(records = [], type = 'full', mutate) {
    const dir = mkdtempSync(join(tmpdir(), 'travel-db-'));
    const file = join(dir, 'test.sqlite');
    try {
        const db = new DatabaseSync(file);
        try {
            createSchema(db, type);
            transaction(db, () => identifyRecords(records).forEach(recordWriter(db, { portable: true })));
            mutate?.(db);
        } finally { db.close(); }
        return { name: type === 'full' ? FULL_DATABASE : SELECTION_DATABASE, data: readFileSync(file) };
    } finally { rmSync(dir, { recursive: true }); }
}

export function selectionEntries(entries, records) {
    const paths = recordFilePaths(records);
    return [indexEntry(records, 'selection'), authEntry, ...entries.filter(entry => paths.has(entry.name))];
}

export async function readBackupRecords(entries) {
    const dir = mkdtempSync(join(tmpdir(), 'travel-test-'));
    const file = join(dir, 'test.sqlite');
    try {
        const index = backupDatabase(entries);
        writeFileSync(file, await readSourceText(index.data));
        return sortBackupRecords(inspectDatabase(file, index.name === FULL_DATABASE ? 'full' : 'selection').records);
    } finally { rmSync(dir, { recursive: true }); }
}
