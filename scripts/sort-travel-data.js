const { parseDirectoryArgs } = require('../js/command-options.js');
const { sortTravelData } = require('../js/sort-travel-data.js');

async function main() {
    if (process.argv.length === 3 && ['--help', '-h'].includes(process.argv[2])) {
        console.log('用法：npm run data:sort -- [--dir 运行目录] [--check]');
        return;
    }
    const { root, args } = parseDirectoryArgs(process.argv.slice(2));
    if (args.length > 1 || args.some(arg => arg !== '--check')) {
        throw new Error('用法：npm run data:sort -- [--dir 运行目录] [--check]');
    }
    const check = args.includes('--check');
    const { count } = await sortTravelData(root, { check });
    console.log(`已检查 ${count} 篇日记，数据库完整，按日期和同日顺序读取。`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
