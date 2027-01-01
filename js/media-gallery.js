import { orderMedia } from './media-order.mjs?v=4.1.13';
import { getMediaFileUrl } from './utils.js?v=4.1.13';
import { example } from './example.mjs?v=4.1.13';

export function getRecordMedia(record) {
    const items = [];
    function append(folder, names, type, kind) {
        if (!folder || !Array.isArray(names)) return;
        for (const name of names) {
            const src = getMediaFileUrl(`${folder}/${name}`);
            if (!src) continue;
            const item = { type, kind, name, src, alt: `${record.title} · ${name}` };
            if (example) item.blob = example.blob(src);
            items.push(item);
        }
    }
    append(record.photo_folder, record.photos, 'photo', 'image');
    append(record.video_folder, record.videos, 'video', 'video');
    return Array.isArray(record.media_order) && record.media_order.length ? orderMedia(items, record.media_order) : items;
}

// 概览和右页使用同一批可展示附件。先保留日记顺序，再按每篇的混排顺序展开。
export function buildMediaGallery(records, groupByRecord = false) {
    const media = [];
    const dates = new Set();
    const locations = new Set();
    let photoCount = 0;
    let recordCount = 0;
    let leading = null;
    for (const record of records) {
        const items = getRecordMedia(record);
        if (!items.length) continue;
        recordCount += 1;
        if (record.date) dates.add(record.date);
        if (record.locationKey) locations.add(record.locationKey);
        if (!leading || items.length > leading.count) leading = { record, count: items.length };
        for (const item of items) {
            if (item.kind === 'image') photoCount += 1;
            if (groupByRecord) {
                item.recordId = record.id;
                item.recordDate = record.date;
                item.recordTitle = record.title;
            }
            item.albumIndex = media.length;
            media.push(item);
        }
    }
    return {
        media, photoCount, videoCount: media.length - photoCount, recordCount,
        dates: [...dates].sort(), locationCount: locations.size, leading
    };
}
