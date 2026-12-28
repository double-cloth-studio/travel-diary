function cleanVisitPart(value) {
    return String(value || '').trim();
}

export function getVisitKey(record = {}) {
    const existingVisitKey = cleanVisitPart(record.visitKey);
    if (existingVisitKey) {
        return existingVisitKey;
    }

    const tripId = cleanVisitPart(record.tripId || record.trip_id);
    if (tripId) {
        return `trip:${tripId}`;
    }

    const recordId = cleanVisitPart(record.id || record.desc_md) || [
        record.date,
        record.countryCode || record.country_code || record.country,
        record.adminAreaKey || record.admin_area || record.adminArea || record.province,
        record.locationKey || record.locality || record.city
    ].map(cleanVisitPart).filter(Boolean).join('|');

    return `record:${recordId || 'unknown'}`;
}

export function countDistinctVisits(records = []) {
    return new Set(records.map(getVisitKey)).size;
}

// 调用方已按日期稳定排序，行程次序取第一次出发的顺序。
export function groupVisitRecords(ordered) {
    const groups = new Map();
    for (const record of ordered) {
        const key = getVisitKey(record);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(record);
    }
    return groups;
}

export function buildItineraryGroups(records = []) {
    const ordered = [...records].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const groups = new Map();
    for (const [key, entries] of groupVisitRecords(ordered)) {
        groups.set(key, { count: entries.length, label: String(groups.size + 1) });
    }
    return groups;
}

export function getScopedVisitKey(record = {}, scopeKey = '') {
    return `${cleanVisitPart(scopeKey)}\u0000${getVisitKey(record)}`;
}
