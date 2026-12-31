// 使用临时站点，排除网络、文件内容传输与创建测试数据的开销。
import { seed } from '../helpers/database.mjs';
import { changeRecords, loadRecords, checkDatabase } from '../../js/database.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportDataArchive } from '../../js/data-archive.js';
import { installAuth } from '../helpers/auth.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'travel-export-bench-'));
const record = {
    date: '2026-09-11', country: '中国', country_code: 'CN', locality: '苏州',
    desc_md: 'data/travel-diary/2026/2026-09-11-suzhou.md',
    photo_folder: 'data/photos/suzhou', photos: ['lake.png']
};
const { lstat, stat } = fs;
let calls = 0;

async function measure(paths) {
    const times = [];
    let size;
    for (let run = 0; run < 6; run++) {
        calls = 0;
        const start = performance.now();
        const archive = await exportDataArchive(root, paths);
        await archive.release();
        if (run) times.push(performance.now() - start);
        assert.equal(archive.entries.length, paths ? 4 : 1005);
        size = archive.size;
    }
    return {
        范围: paths ? '部分' : '全部',
        'stat/lstat 次数': calls,
        'ZIP 字节': size,
        '五次中位数（毫秒）': times.sort((a, b) => a - b)[2].toFixed(2)
    };
}

function measureDatabase() {
    const records = Array.from({ length: 3000 }, (_, i) => ({
        ...record, desc_md: `data/travel-diary/2026/day-${i}.md`,
        photos: Array.from({ length: 5 }, (_, j) => `${i}-${j}.png`)
    }));
    seed(root, records);
    const target = records[1500];
    const read = () => loadRecords(root, 'WHERE desc_md=?', [target.desc_md]);
    const measure = (operation, run) => {
        const times = [];
        for (let i = 0; i < 12; i++) {
            const start = performance.now();
            run(i);
            if (i) times.push(performance.now() - start);
        }
        return { 操作: operation, '十一次中位数（毫秒）': times.sort((a, b) => a - b)[5].toFixed(2) };
    };
    console.log('SQLite 临时库，3,000 篇同日日记，15,000 个附件关系，含连接开销');
    console.table([
        measure('按路径读取一篇', read),
        measure('单篇事务修改', i => changeRecords(root, [target.desc_md], { ...target, locality: '地点' + i })),
        measure('读取整本目录', () => loadRecords(root))
    ]);
    assert.equal(checkDatabase(root), records.length);
    assert.deepEqual(read(), [{ ...target, locality: '地点11' }]);
    assert.deepEqual(loadRecords(root).map(item => item.desc_md), records.map(item => item.desc_md));
}

try {
    await installAuth(root);
    for (const folder of [record.photo_folder, 'data/photos/other', 'data/travel-diary/2026']) {
        await fs.mkdir(path.join(root, folder), { recursive: true });
    }
    const other = { ...record, desc_md: 'data/travel-diary/2026/2026-09-11-other.md', photo_folder: 'data/photos/other',
        photos: Array.from({ length: 1000 }, (_, i) => `${i}.png`) };
    seed(root, [record, other]);
    await fs.writeFile(path.join(root, other.desc_md), '# 其他照片\n');
    await fs.writeFile(path.join(root, other.photo_folder, 'unused.png'), '未引用');
    await fs.writeFile(path.join(root, record.desc_md), '# 苏州\n');
    await fs.writeFile(path.join(root, record.photo_folder, record.photos[0]), 'lake');
    for (let i = 0; i < 1000; i += 20) {
        await Promise.all(Array.from({ length: 20 }, (_, j) =>
            fs.writeFile(path.join(root, 'data/photos/other', `${i + j}.png`), 'other')));
    }
    for (const [name, method] of Object.entries({ lstat, stat })) {
        fs[name] = (...args) => {
            calls++;
            return method(...args);
        };
    }
    console.table([await measure([record.desc_md]), await measure(null)]);
    measureDatabase();
} finally {
    Object.assign(fs, { lstat, stat });
    await fs.rm(root, { recursive: true, force: true });
}
