const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isWithinRoot, ordinaryPath } = require('../js/data-path.js');

const legacy = ['data/travel_data.json', '.cache/media-index.json', '.cache/record-signatures.json', '.cache/backup-state.json'];
const paths = ['data', '.secrets', '.cache/recycle-bin', ...legacy.slice(1), 'travel-diary.config.local.json', '.env'];

async function digest(file) {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(bytes);
    return hash.digest('hex');
}

// 保留空目录，逐文件核对副本，拒绝通过链接进入其他站点。
async function snapshot(root, target, { exclude = [] } = {}) {
    root = await fs.realpath(root);
    if (target) {
        const parent = await fs.realpath(path.dirname(target));
        if (isWithinRoot(root, path.join(parent, path.basename(target)))) throw new Error('副本必须位于站点外。');
        await fs.mkdir(target, { mode: 0o700 });
    }
    const files = [];
    const directories = [];
    async function visit(name, optional = false) {
        if (exclude.includes(name)) return;
        const file = path.join(root, name);
        let stat;
        try { stat = await fs.lstat(file); }
        catch (error) { if (optional && error.code === 'ENOENT') return; throw error; }
        const to = target && path.join(target, name);
        if (stat.isDirectory()) {
            await ordinaryPath(root, name, true);
            directories.push(name);
            if (to) await fs.mkdir(to, { recursive: true, mode: 0o700 });
            for (const entry of (await fs.readdir(file)).sort()) await visit(name + '/' + entry);
            return;
        }
        await ordinaryPath(root, name);
        const sha256 = await digest(file);
        if (to) {
            await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
            await fs.copyFile(file, to, fs.constants.COPYFILE_EXCL);
            const handle = await fs.open(to, 'r+');
            try { await handle.sync(); } finally { await handle.close(); }
            if (await digest(to) !== sha256 || (await fs.stat(to)).size !== stat.size) throw new Error('文件副本校验失败。');
        }
        files.push({ name, size: stat.size, sha256 });
    }
    for (const name of paths) await visit(name, true);
    return { directories, files };
}

function compare(expected, actual, message = '文件路径、大小、SHA-256 或目录清单不一致。') {
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error(message);
}

module.exports = { snapshot, compare, legacy, digest };
