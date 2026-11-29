const fs = require('node:fs/promises');
const path = require('node:path');
const { CONFIG_FILENAME } = require('./runtime-config.js');

async function findBrowser(explicit) {
    const executableNames = [
        'msedge.exe', 'chrome.exe', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge',
        'Google Chrome', 'Microsoft Edge', 'Contents/MacOS/Google Chrome', 'Contents/MacOS/Microsoft Edge'
    ];
    const candidates = explicit ? [explicit, ...executableNames.map(file => path.join(explicit, file))] : [
        ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
            .filter(Boolean).flatMap(base => ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map(file => path.join(base, file))),
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ...(process.env.PATH || '').split(path.delimiter).flatMap(base => ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].map(file => path.join(base, file)))
    ];
    for (const candidate of candidates) {
        try { if ((await fs.stat(candidate)).isFile()) return candidate; } catch { /* 继续查找本机已有浏览器。 */ }
    }
    throw new Error(`未找到 Edge 或 Chrome${explicit ? `（指定路径：${explicit}）` : ''}。请通过 --browser、TRAVEL_BROWSER_PATH 或 ${CONFIG_FILENAME} 的 mediaPreviews.browserPath 指定已有浏览器可执行文件或所在目录。`);
}

module.exports = { findBrowser };
