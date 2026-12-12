const fs = require('node:fs/promises');
const path = require('node:path');
const { failure } = require('./data-error.js');

async function acquireDataLock(root) {
    const lockFile = path.join(root, '.travel-data.lock');
    let handle;
    try {
        handle = await fs.open(lockFile, 'wx');
    } catch (error) {
        if (error.code === 'EEXIST') throw failure(409, '另一项数据操作正在进行，请稍后重试；若服务器曾异常退出，请按维护文档检查数据锁。');
        throw error;
    }
    return async () => {
        // 文件名由同一站点共用，旧任务的二次清理不能移除新任务持有的锁。
        if (!handle) return;
        const owned = handle;
        handle = null;
        try {
            await owned.close();
        } finally {
            await fs.unlink(lockFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
        }
    };
}

module.exports = { acquireDataLock };
