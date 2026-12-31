const { parseDirectoryArgs } = require('../js/command-options.js');
const fs = require('fs/promises');
const { randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const path = require('path');
const { exportDataArchive } = require('../js/data-archive.js');

// 解析最近的现有目录。Windows 上不存在的盘符或网络共享可能连根目录也无法解析。
async function resolveBackupDirectory(directory) {
    let ancestor = path.resolve(directory);
    const missing = [];
    while (true) {
        try { return path.join(await fs.realpath(ancestor), ...missing.reverse()); }
        catch (error) {
            const parent = path.dirname(ancestor);
            if (error.code !== 'ENOENT' || parent === ancestor) throw error;
            missing.push(path.basename(ancestor));
            ancestor = parent;
        }
    }
}

async function writeDataBackup(root, outputFile) {
    root = await fs.realpath(root);
    outputFile = path.resolve(outputFile);
    if (path.extname(outputFile).toLowerCase() !== '.zip') throw new Error('备份文件必须使用 .zip 扩展名。');
    // 检查真实父目录，避免通过目录别名把备份写回个人数据或认证目录。
    outputFile = path.join(await resolveBackupDirectory(path.dirname(outputFile)), path.basename(outputFile));
    const relative = path.relative(root, outputFile);
    if (['data', '.secrets', '.cache', '.diary'].includes(relative.split(path.sep)[0].toLowerCase())) {
        throw new Error('备份必须保存到 data、.secrets、.cache 和 .diary 之外，例如 dist 目录。');
    }
    const archive = await exportDataArchive(root);
    const temporary = `${outputFile}.${randomBytes(16).toString('hex')}.tmp`;
    let handle;
    try {
        await fs.mkdir(path.dirname(outputFile), { recursive: true });
        handle = await fs.open(temporary, 'wx', 0o600);
        await pipeline(Readable.from(archive.stream), handle.createWriteStream());
        await handle.close();
        await fs.rename(temporary, outputFile);
        return { bytes: archive.size, outputFile };
    } finally {
        if (handle) {
            await handle.close().catch(() => {});
            await fs.unlink(temporary).catch(() => {});
        }
        await archive.release();
    }
}

async function main() {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) {
        console.log('用法 npm run data:archive -- [--dir 运行目录] [输出文件.zip]');
        return;
    }
    const { root, args } = parseDirectoryArgs(argv);
    if (args.length > 1 || args.some(arg => arg.startsWith('--'))) throw new Error('用法 npm run data:archive -- [--dir 运行目录] [输出文件.zip]');
    const outputFile = path.resolve(root, args[0] || 'dist/travel-diary-data.zip');
    const result = await writeDataBackup(root, outputFile);
    process.stdout.write(`数据备份： ${result.outputFile} (${result.bytes} bytes)\n`);
}

if (require.main === module) {
    main().catch(error => {
        process.stderr.write(`${error.stack || error.message}\n`);
        process.exitCode = 1;
    });
}

module.exports = { resolveBackupDirectory, writeDataBackup };
