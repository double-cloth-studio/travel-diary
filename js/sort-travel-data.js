const { acquireDataLock } = require('./data-lock.js');
const { DATABASE, withDatabase, checkDatabase } = require('./database.js');
const { existsSync } = require('node:fs');
const path = require('node:path');

async function sortTravelData(root, { check = false } = {}) {
    const release = await acquireDataLock(root);
    try {
        if (!existsSync(path.join(root, DATABASE)) && !existsSync(path.join(root, 'data'))) {
            return { changed: false, count: 0 };
        }
        const count = checkDatabase(root);
        if (!check) withDatabase(root, db => db.exec('REINDEX diary; PRAGMA optimize'));
        return { changed: false, count };
    } finally { await release(); }
}

module.exports = { sortTravelData };
