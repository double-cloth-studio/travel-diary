const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { ordinaryPath } = require('./data-path.js');
const { withDatabase, transaction } = require('./database.js');
const { fileVersion, fileSource } = require('./file-stream.js');

async function digestSource(source) {
    const hash = createHash('sha256');
    for await (const chunk of source.chunks()) hash.update(chunk);
    return hash.digest('hex');
}

// 未引用原件也可由外部工具添加。只重算同尺寸且身份已变化的候选。
async function readMediaIndex(root, sizes) {
    const previous = withDatabase(root, db => new Map(db.prepare('SELECT * FROM media WHERE size IS NOT NULL').all()
        .map(row => [row.path, row])));
    const changed = [];
    const files = [];
    async function walk(folder) {
        let directory;
        try { directory = await ordinaryPath(root, folder, true); }
        catch (error) { if (error.code === 'ENOENT') return; throw error; }
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
            if (entry.name.startsWith('.')) continue;
            const name = `${folder}/${entry.name}`;
            if (entry.isDirectory() && !entry.isSymbolicLink()) {
                await walk(name);
                continue;
            }
            const file = path.join(directory, entry.name);
            const stat = await fs.lstat(file, { bigint: true });
            if (!stat.isFile()) throw Object.assign(new Error('媒体必须为普通文件。'), { status: 403 });
            const version = fileVersion(stat);
            const size = Number(stat.size);
            const cached = previous.get(name);
            previous.delete(name);
            let digest = cached?.version === version ? cached.sha256 : null;
            if (!digest && sizes.has(size)) {
                await ordinaryPath(root, name);
                digest = await digestSource(await fileSource(file, stat));
                if (fileVersion(await fs.stat(file, { bigint: true })) !== version) {
                    throw Object.assign(new Error('媒体在检测期间发生变化，请重试。'), { status: 409 });
                }
            }
            const item = { path: name, size, version, digest };
            if (cached?.version !== version || cached.sha256 !== digest) changed.push(item);
            files.push(item);
        }
    }
    await walk('data/photos');
    await walk('data/videos');
    if (changed.length || previous.size) withDatabase(root, db => transaction(db, () => {
        const save = db.prepare(`INSERT INTO media VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE
            SET size=excluded.size, version=excluded.version, sha256=excluded.sha256`);
        for (const item of changed) save.run(item.path, item.size, item.version, item.digest);
        const reset = db.prepare('UPDATE media SET size=NULL,version=NULL,sha256=NULL WHERE path=?');
        for (const name of previous.keys()) reset.run(name);
        db.exec('DELETE FROM media WHERE size IS NULL AND NOT EXISTS (SELECT 1 FROM attachment a WHERE a.path=media.path)');
    }));
    return files;
}

module.exports = { digestSource, readMediaIndex };
