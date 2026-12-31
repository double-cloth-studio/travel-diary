import test, { after } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { seed, loadRecords } from './helpers/database.mjs';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { buildMarkdown } from '../js/record-input.mjs';

const root = await mkdtemp(path.join(tmpdir(), 'travel-content-'));
after(() => rm(root, { recursive: true, force: true }));
await mkdir(path.join(root, 'data/travel-diary/2026'), { recursive: true });
const records = ['2026-03-01', '2026-01-03'].map(date => ({
    date, country: '中国', country_code: 'CN', locality: '苏州', locality_type: '城市',
    trip_id: 'suzhou', desc_md: `data/travel-diary/2026/${date}-suzhou.md`
}));
for (const record of records) await writeFile(path.join(root, record.desc_md), '# 河畔\n\n水面很静。\n');
seed(root, records);
const travelData = loadRecords(root);
const countryCatalog = JSON.parse(await readFile(new URL('../assets/catalogs/countries.json', import.meta.url), 'utf8'));
const countryCodes = new Set(countryCatalog.countries.map(country => country.code));

test('日记索引按日期从早到晚排列', () => {
    for (let index = 1; index < travelData.length; index += 1) {
        assert.ok(travelData[index - 1].date <= travelData[index].date,
            '日记索引未按日期升序排列，请检查数据库。');
    }
});

test('Markdown 日记按年份目录存放并由元数据引用', async () => {
    assert.ok(Array.isArray(travelData));

    for (const record of travelData) {
        const year = record.date.slice(0, 4);
        const expectedPrefix = `data/travel-diary/${year}/${record.date}-`;

        assert.match(record.date, /^\d{4}-\d{2}-\d{2}$/);
        assert.match(record.country_code, /^[A-Z]{2}$/);
        assert.equal(countryCodes.has(record.country_code), true, `${record.country_code} should exist in countries.json`);
        assert.ok(record.country);
        assert.ok(record.locality);
        assert.equal(typeof record.locality_type, 'string');
        assert.ok(record.locality_type.trim());
        if ('trip_id' in record) {
            assert.equal(typeof record.trip_id, 'string');
            assert.ok(record.trip_id.trim());
        }
        assert.equal('province' in record, false);
        assert.equal('city' in record, false);
        assert.ok(record.desc_md.startsWith(expectedPrefix), `${record.desc_md} should start with ${expectedPrefix}`);
        assert.match(record.desc_md, /\.md$/);
        await access(path.join(root, record.desc_md));
    }
});

test('现有 Markdown 日记与新增记录生成格式一致', async () => {
    for (const record of travelData) {
        const markdown = await readFile(path.join(root, record.desc_md), 'utf8');
        const normalized = markdown.replace(/\r\n?/g, '\n');
        const match = normalized.match(/^# ([^\n]*)(?:\n|$)/);
        assert.ok(match, record.desc_md);
        const title = match[1];
        const body = normalized.slice(match[0].length).replace(/^\n/, '');

        assert.equal(normalized, buildMarkdown({ title, body }), record.desc_md);
    }
});
