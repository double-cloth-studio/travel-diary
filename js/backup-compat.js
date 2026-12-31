const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { ordinaryPath, checkedDirectory } = require('./data-path.js');
const { move } = require('./file-journal.js');

// 仅供旧站离线迁移及导入旧归档，日常读写不再探测旧目录。
async function importTrash(root, relocate = move) {
    const moved = [];
    let directory;
    try { directory = await ordinaryPath(root, 'data/media-trash', true); }
    catch (error) { if (error.code === 'ENOENT') return async () => {}; throw error; }
    const undo = async () => {
        await checkedDirectory(root, 'data/media-trash', true);
        for (const [from, to] of moved.reverse()) await fs.rename(to, from);
    };
    try {
        const recycle = await checkedDirectory(root, '.cache/recycle-bin', true);
        for (const id of await fs.readdir(directory)) {
            if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('旧媒体回收区有未知内容。');
            const from = await ordinaryPath(root, 'data/media-trash/' + id, true);
            let to = path.join(recycle, id);
            while (await fs.lstat(to).catch(error => { if (error.code !== 'ENOENT') throw error; })) {
                to = path.join(recycle, randomBytes(16).toString('hex'));
            }
            await relocate(root, from, to);
            moved.push([from, to]);
        }
        await fs.rmdir(directory);
        return undo;
    } catch (error) { await undo(); throw error; }
}

module.exports = { importTrash };
