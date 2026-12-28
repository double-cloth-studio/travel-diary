const fs = require('node:fs');
const path = require('node:path');
const { browserAssets, root, version } = require('./browser-assets.js');

const check = process.argv.includes('--check');
const outdated = [];
const files = browserAssets();
for (const [file, { source, updated }] of files) {
    if (source === updated) continue;
    outdated.push(file);
    if (!check) fs.writeFileSync(path.join(root, file), updated);
}
if (check && outdated.length) {
    console.error(`浏览器资源版本不一致，请运行 npm run assets:version：\n${outdated.join('\n')}`);
    process.exitCode = 1;
} else {
    console.log(`浏览器资源版本 ${version}：已${check ? '检查' : '同步'} ${files.size} 个文件。`);
}
