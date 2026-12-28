import assert from 'node:assert/strict';
import { loadBrowserModule } from '../helpers/browser-modules.mjs';
import { normalizeTravelLocation } from '../../js/location.mjs';

// 仅测量数据派生和页面字符串生成，避免真实日记、网络及布局引入差异。
globalThis.document = { addEventListener() {} };
const app = await loadBrowserModule(new URL('../../js/app.js', import.meta.url), `
    export { deriveTravelModel, getLedgerRecords, getEntryNavigation, renderLedger, renderGroupedPhotosRoute };
    export function prepare(records) {
        travelModel = deriveTravelModel(records);
        lastReadingHash = '#ledger?sort=location';
        return travelModel.records;
    }
    setPages = (left, right) => { pendingPhotoSleeves.clear(); };
`);
delete globalThis.document;

const records = Array.from({ length: 3000 }, (_, index) => normalizeTravelLocation({
    date: new Date(Date.UTC(2015, 0, index + 1)).toISOString().slice(0, 10),
    desc_md: `data/travel-diary/note-${index}.md`,
    country_code: 'CN', country: '中国',
    admin_area: `省${index % 30}`, locality: `城市${index % 1500}`,
    trip_id: `trip-${Math.floor(index / 3)}`,
    descTitle: `日记${index}`, searchText: `日记 ${index}`,
    photo_folder: `data/photos/${index}`, photos: ['1.jpg', '2.jpg', '3.jpg', '4.jpg'],
    video_folder: `data/videos/${index}`, videos: ['1.mp4']
}));

function measure(name, run) {
    for (let index = 0; index < 3; index++) run();
    const times = Array.from({ length: 11 }, () => {
        const start = performance.now();
        run();
        return performance.now() - start;
    }).sort((a, b) => a - b);
    console.log(`${name} ${times[5].toFixed(2)} ms`);
}

console.log(`Node ${process.version}，3,000 篇日记、1,500 个地点、15,000 个附件，预热 3 次后取 11 次中位数`);
const entries = app.prepare(records);
const params = { q: '日记', media: 'videos', sort: 'location' };
assert.equal(app.getLedgerRecords(params).length, records.length);
measure('构建档案', () => app.deriveTravelModel(records));
measure('按地点排序并筛选', () => app.getLedgerRecords(params));
measure('目录 HTML', () => app.renderLedger());
measure('全部媒体 HTML', () => app.renderGroupedPhotosRoute({ all: true }));
// 只查找邻居，排除页面绘制和动画。先确认按地点排序时，向前阅读仍按日期衔接。
assert.equal(app.getEntryNavigation(entries[0]).next, entries[1]);
measure('同一阅读范围连续查找 100 次相邻篇目', () => {
    let entry = entries[0];
    for (let index = 0; index < 100; index++) entry = app.getEntryNavigation(entry).next;
    assert.equal(entry, entries[100]);
});
