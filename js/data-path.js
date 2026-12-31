const fs = require('node:fs/promises');
const path = require('node:path');
const { failure } = require('./data-error.js');
const { fileVersion } = require('./file-stream.js');

function isWithinRoot(rootDir, targetPath) {
    const relativePath = path.relative(rootDir, targetPath);
    return relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);
}

function safeArchivePath(name) {
    if (/\.(?:json|html?|svg|m?js|css|(?:sqlite3?|db)(?:-.*)?)$/i.test(name)) return false;
    if (!name.startsWith('data/') || /[\u0000-\u001f\u007f:<>"|?*]/.test(name) || name.includes('\\')) return false;
    const parts = name.split('/');
    return parts.length > 1 && parts.every(part => part && part !== '.' && part !== '..'
        && !/[. ]$/.test(part)
        && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
}

function fileKey(file) {
    return process.platform === 'win32' ? file.toLowerCase() : file;
}

async function checkedFile(file, sourceVersions) {
    const stat = await fs.lstat(file, { bigint: true });
    if (stat.isSymbolicLink() || !stat.isFile()) throw failure(403, '数据文件必须是普通文件，不能是链接。');
    if (sourceVersions && sourceVersions.get(fileKey(file)) !== fileVersion(stat)) {
        throw failure(409, '文件在移入回收站期间已变化，请刷新后重新核对。');
    }
    return stat;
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

module.exports = { safeArchivePath, isWithinRoot, ordinaryPath, checkedDirectory, checkedFile, fileKey };
