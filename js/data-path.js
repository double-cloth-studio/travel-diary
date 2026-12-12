const fs = require('node:fs/promises');
const path = require('node:path');
const { failure } = require('./data-error.js');

function isWithinRoot(rootDir, targetPath) {
    const relativePath = path.relative(rootDir, targetPath);
    return relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);
}

function fileKey(file) {
    return process.platform === 'win32' ? file.toLowerCase() : file;
}

// 路径使用索引和回收清单里的斜杠格式。逐层检查，避免递归建目录时穿过链接或 junction。
async function checkedPath(root, name, directory, create) {
    const parts = typeof name === 'string' ? name.split('/') : [];
    if (!parts.length || parts.some(part => !part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part))) {
        throw failure(403, '数据路径无效。');
    }
    let target = root;
    for (const [index, part] of parts.entries()) {
        target = path.join(target, part);
        let stat;
        try { stat = await fs.lstat(target); }
        catch (error) {
            if (!create || error.code !== 'ENOENT') throw error;
            await fs.mkdir(target).catch(error => { if (error.code !== 'EEXIST') throw error; });
            stat = await fs.lstat(target);
        }
        const wantFile = !directory && index === parts.length - 1;
        if (stat.isSymbolicLink() || (wantFile ? !stat.isFile() : !stat.isDirectory())) {
            throw failure(403, '数据路径必须是项目内的普通文件或目录。');
        }
    }
    return target;
}

function ordinaryPath(root, name, directory = false) {
    return checkedPath(root, name, directory, false);
}

function checkedDirectory(root, name, create = false) {
    return checkedPath(root, name, true, create);
}

module.exports = { isWithinRoot, ordinaryPath, checkedDirectory, fileKey };
