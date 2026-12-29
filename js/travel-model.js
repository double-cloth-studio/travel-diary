import { buildLedgerIndex, legacyRecordIds } from './ledger-index.mjs?v=2.2.21';
import { buildRecordSetSnapshot, deriveOverviewAnalytics } from './analytics.mjs?v=2.2.21';
import { createBookIndex } from './book-model.mjs?v=2.2.21';
import { getVisitKey, groupVisitRecords } from './visits.mjs?v=2.2.21';
import { buildFallbackTitle } from './utils.js?v=2.2.21';

// 索引、行程和装订共享同一条记录。只排一次时间顺序，原数组保持录入顺序。
export function deriveTravelModel(records, todayDate = getTodayDate()) {
    const legacyIds = legacyRecordIds(records);
    const entries = records.map((record, index) => {
        const entry = {
            ...record,
            id: record.record_id || legacyIds[index],
            year: (record.date || '').slice(0, 4) || '未知',
            month: (record.date || '').slice(5, 7),
            locationKey: record.locationKey || [record.countryKey || record.country, record.adminArea, record.locality].filter(Boolean).join('|'),
            title: record.descTitle || buildFallbackTitle(record)
        };
        entry.visitKey = getVisitKey(entry);
        return entry;
    });
    const ordered = [...entries].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const firstVisits = new Map(), recordsById = new Map();
    const recordsByTrip = groupVisitRecords(ordered);
    for (const entry of ordered) {
        const { locationKey, visitKey } = entry;
        if (!firstVisits.has(locationKey)) firstVisits.set(locationKey, visitKey);
        entry.isRepeated = firstVisits.get(locationKey) !== visitKey;
        recordsById.set(entry.id, entry);
    }
    const tripKeys = Array.from(recordsByTrip.keys());
    const tripPositions = new Map();
    tripKeys.forEach((key, index) => {
        tripPositions.set(key, index);
        const group = recordsByTrip.get(key);
        for (const entry of group) {
            entry.tripRecordCount = group.length;
            entry.tripGroupLabel = String(index + 1);
        }
    });
    legacyIds.forEach((id, index) => {
        if (!recordsById.has(id)) recordsById.set(id, entries[index]);
    });
    // 逐日倒序，保留同日多篇的原有次序，不能直接反转整份数组。
    const recordsDesc = [];
    for (let end = ordered.length; end > 0;) {
        let start = end - 1;
        while (start && ordered[start - 1].date === ordered[end - 1].date) start--;
        for (let i = start; i < end; i++) recordsDesc.push(ordered[i]);
        end = start;
    }
    const firstDate = ordered.find(record => record.date)?.date || '';
    const latestRecord = recordsDesc[0] || null;
    const endDate = latestRecord?.date > todayDate ? latestRecord.date : todayDate;
    const ledger = buildLedgerIndex(entries);
    const snapshot = buildRecordSetSnapshot(entries);

    function tripNavigation(key) {
        const index = tripPositions.get(key);
        if (index == null) return null;
        const trip = i => tripKeys[i] && { key: tripKeys[i], label: '行程 ' + (i + 1) };
        return { index, total: tripKeys.length, previous: trip(index - 1), next: trip(index + 1), typeLabel: '行程' };
    }

    return {
        records: entries, recordsDesc, recordsById, recordsByTrip, tripNavigation, snapshot,
        book: createBookIndex({ ...ledger, recordsByTrip, recordsById, ordered }),
        years: ledger.yearStats.map(item => item.year),
        dateRangeLabel: formatDateRange(firstDate, endDate, 'day'),
        ...ledger,
        overviewAnalytics: deriveOverviewAnalytics(entries, todayDate),
        stats: {
            total: entries.length,
            photos: snapshot.photoCount,
            videos: snapshot.videoCount,
            countries: ledger.countries.length,
            adminAreas: ledger.countries.reduce((sum, country) => sum + country.adminAreas.length, 0),
            localities: snapshot.localityCount
        },
        latestRecord
    };
}

export function getTodayDate() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}

export function formatDateRange(startDate, endDate, precision = 'month') {
    const start = formatDateForRange(startDate, precision);
    const end = formatDateForRange(endDate, precision);

    if (!start && !end) {
        return '未知';
    }

    if (!start || start === end) {
        return end || start;
    }

    if (!end) {
        return start;
    }

    return `${start} - ${end}`;
}

function formatDateForRange(dateStr, precision) {
    const match = String(dateStr || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (!match) {
        return dateStr || '';
    }

    const [, year, month, day] = match;
    if (precision === 'day' && day) {
        return `${year}.${month}.${day}`;
    }

    return `${year}.${month}`;
}
