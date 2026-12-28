const fs = require('node:fs');
const path = require('node:path');

// 从入口遍历图标、模块和样式，让公共模块在浏览器中只加载一个版本。
const root = fs.realpathSync.native(path.resolve(__dirname, '..'));
const version = require('../package.json').version;
// ByteSource 同时由 Node 文件流和浏览器共享，固定 URL 保证 instanceof 的类身份一致。
const canonicalModules = new Set([path.join(root, 'js/zip-stream.mjs')]);

function browserAssets() {
    const files = new Map();
    function visit(file) {
        const relative = path.relative(root, file);
        if (files.has(relative)) return;
        const icon = /^assets[\\/]images[\\/]icons[\\/][\w-]+\.svg$/.test(relative);
        if (relative !== 'index.html' && !icon && !/^(js|css)[\\/]([\w-]+[\\/])*[\w.-]+\.(m?js|css)$/.test(relative)) {
            throw new Error(`不是浏览器资源：${relative}`);
        }
        if (fs.realpathSync.native(file) !== file) throw new Error(`浏览器资源不能指向别处：${relative}`);
        files.set(relative, null);
        const source = fs.readFileSync(file, 'utf8');
        if (icon) {
            files.set(relative, { source, updated: source });
            return;
        }
        const references = path.extname(file) === '.html'
            ? /(['"])((?:js|css)\/[^'"?]+\.(?:js|css)|assets\/images\/icons\/[\w-]+\.svg)(?:\?[^'"]*)?\1/g
            : /(['"])(\.{1,2}\/[^'"?]+\.(?:m?js|css))(?:\?[^'"]*)?\1/g;
        const updated = source.replace(references, (_match, quote, relative) => {
            const dependency = path.resolve(path.dirname(file), relative);
            if (!dependency.startsWith(root + path.sep)) throw new Error(`资源路径超出项目目录：${relative}`);
            if (!dependency.startsWith(path.join(root, '.cache') + path.sep)) visit(dependency);
            return `${quote}${relative}${canonicalModules.has(dependency) ? '' : `?v=${version}`}${quote}`;
        });
        files.set(relative, { source, updated });
    }
    visit(path.join(root, 'index.html'));
    return files;
}

module.exports = { browserAssets, root, version };
