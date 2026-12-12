import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTravelLocation } from '../js/location.mjs';
import { buildLedgerIndex, compareLedgerRecords, resolveLedgerLocations, resolvePlace } from '../js/ledger-index.mjs';

const records = [
    { date: '2026-01-03', country_code: 'CN', country: '中国', admin_area: '甲省', locality: '河畔', trip_id: 'a' },
    { date: '2026-01-02', country_code: 'CN', country: '中国', admin_area: '甲省', locality: '河畔', trip_id: 'a' },
    { date: '2025-01-02', country_code: 'CN', country: '中国', admin_area: '乙省', locality: '河畔', trip_id: 'b' },
    { date: '2024-02-02', country_code: 'US', country: '美国', admin_area: '甲省', locality: '河畔', trip_id: 'c' }
].map(record => Object.freeze(normalizeTravelLocation({
    ...record, year: record.date.slice(0, 4), month: record.date.slice(5, 7)
})));

test('筛选按日记篇数统计，归档按到访次数去重，月份跨年合计', () => {
    const index = buildLedgerIndex(records);
    assert.equal(index.filterOptions.countries[0].count, 3);
    assert.equal(index.countries[0].count, 2);
    assert.equal(index.countries[0].localityCount, 2);
    assert.deepEqual(index.monthStats[0], { month: '01', label: '1月', count: 3, localityCount: 2 });
    assert.deepEqual(index.yearStats.map(item => item.year), ['2026', '2025', '2024']);
    assert.deepEqual(index.repeatLocations, []);
});

test('同名行政区与城市按上级范围解析，目录和地点页接受旧名及规范标识', () => {
    const { filterOptions } = buildLedgerIndex(records);
    assert.deepEqual(resolvePlace(filterOptions, { country: '美国', area: '甲省', locality: '河畔' }),
        { country: 'US', area: 'US|甲省', locality: 'US|甲省|河畔' });
    const params = resolveLedgerLocations(filterOptions, {
        country: ['中国', 'CN'], area: ['乙省', 'US|甲省', '甲省'],
        locality: ['CN|乙省|河畔', 'CN|甲省|河畔', 'US|甲省|河畔']
    });
    assert.deepEqual(params, {
        country: ['CN'], area: ['CN|乙省', 'CN|甲省'], locality: ['CN|乙省|河畔', 'CN|甲省|河畔']
    });
});

test('按地点排序复用同一档案中的格式化结果，同地点仍按日期倒序', () => {
    const { locationText } = buildLedgerIndex(records);
    let reads = 0;
    const watched = new Proxy(records[0], {
        get(target, property) {
            if (property === 'country') reads++;
            return target[property];
        }
    });
    assert.equal(locationText(watched), '中国 · 甲省 · 河畔');
    const initial = reads;
    assert.ok(initial > 0);
    assert.ok(compareLedgerRecords(watched, records[1], 'location', locationText) < 0);
    assert.equal(reads, initial);
    assert.ok(compareLedgerRecords(watched, records[1], 'asc', locationText) > 0);
});
