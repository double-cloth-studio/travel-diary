const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');

// 所有运行命令共用目录规则，不随调用 Shell 的工作目录改变默认站点。
function parseDirectoryArgs(argv, environment = process.env) {
    let directory;
    const args = [];
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];
        if (argument === '--dir' || argument.startsWith('--dir=')) {
            directory = argument === '--dir' ? argv[++index] : argument.slice(6);
            if (typeof directory !== 'string' || !directory.trim() || directory.startsWith('--') || directory.includes('\0')) {
                throw new Error('--dir 必须指定有效的目录路径。');
            }
        } else args.push(argument);
    }
    const selected = directory ?? environment.TRAVEL_RUNTIME_DIR ?? APP_ROOT;
    if (typeof selected !== 'string' || !selected.trim() || selected.includes('\0')) {
        throw new Error('TRAVEL_RUNTIME_DIR 必须是有效的目录路径。');
    }
    return { root: path.resolve(selected), args };
}

module.exports = { APP_ROOT, parseDirectoryArgs };
