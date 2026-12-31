const fs = require('node:fs/promises');
const path = require('node:path');
const { hostname } = require('node:os');
const { existsSync } = require('node:fs');
const { DATABASE, withDatabase } = require('./database.js');
const { finish } = require('./file-journal.js');
const { failure } = require('./data-error.js');

async function acquireDataLock(root, { startup = false } = {}) {
    const lockFile = path.join(root, '.travel-data.lock');
    let handle;
    try {
        handle = await fs.open(lockFile, 'wx');
    } catch (error) {
        if (error.code === 'EEXIST') throw failure(409, '另一项数据操作正在进行，请稍后重试；若服务器曾异常退出，请按维护文档检查数据锁。');
        throw error;
    }
    try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, host: hostname() }));
        await handle.sync();
        if (!startup && existsSync(path.join(root, DATABASE))
            && withDatabase(root, db => db.prepare('SELECT 1 FROM file_operation LIMIT 1').get(), { readOnly: true })) {
            throw failure(409, '存在未完成的文件操作，请先重启并检查恢复结果。');
        }
    } catch (error) {
        await handle.close();
        await fs.unlink(lockFile);
        throw error;
    }
    return async ({ preserve = false } = {}) => {
        // 文件名由同一站点共用，旧任务的二次清理不能移除新任务持有的锁。
        if (!handle) return;
        const owned = handle;
        handle = null;
        try {
            await owned.close();
            await finish(root, preserve);
        } finally {
            await fs.unlink(lockFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
        }
    };
}

// 仅启动时尝试接管本机已经退出的进程。跨主机卷、旧锁和 PID 复用时保留现场。
async function acquireStartupLock(root) {
    const marker = path.join(root, '.travel-startup.lock');
    const lock = path.join(root, '.travel-data.lock');
    const guard = await fs.open(marker, 'wx');
    try {
        try {
            if ((await fs.lstat(lock)).isFile()) {
                const owner = JSON.parse(await fs.readFile(lock, 'utf8'));
                if (owner.host === hostname() && Number.isSafeInteger(owner.pid) && owner.pid > 0) {
                    try { process.kill(owner.pid, 0); }
                    catch (error) {
                        if (error.code === 'ESRCH') await fs.unlink(lock);
                        else throw error;
                    }
                }
            }
        } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
        return await acquireDataLock(root, { startup: true });
    } finally {
        await guard.close();
        await fs.unlink(marker);
    }
}

module.exports = { acquireDataLock, acquireStartupLock };
