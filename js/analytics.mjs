import { getScopedVisitKey, getVisitKey } from './visits.mjs?v=2.1.157';

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function buildRecordSetSnapshot(records = []) {
    const localities = new Set();
    const adminAreas = new Set();
    let firstDate = '';
    let latestDate = '';
    let photoCount = 0;
    let videoCount = 0;
    // 筛选结果顺序由目录决定，统计首末日期只需遍历一次。
    for (const record of records) {
        const { date, photos, videos } = record;
        if (isValidDateString(date)) {
            if (!firstDate || date < firstDate) firstDate = date;
            if (date > latestDate) latestDate = date;
        }
        const locality = locationIdentity(record);
        if (locality) localities.add(locality);
        const area = record.adminArea || record.province;
        if (area) adminAreas.add(record.adminAreaKey || [record.countryCode || record.country, area].filter(Boolean).join('|'));
        if (Array.isArray(photos)) photoCount += photos.length;
        if (Array.isArray(videos)) videoCount += videos.length;
    }

    return {
        count: records.length,
        localityCount: localities.size,
        adminAreaCount: adminAreas.size,
        photoCount,
        videoCount,
        firstDate,
        latestDate
    };
}

function locationIdentity(record) {
    return record.locationKey || [
        record.countryCode || record.country,
        record.adminArea || record.province,
        record.locality || record.city
    ].filter(Boolean).join('|');
}

export function deriveOverviewAnalytics(records = [], rangeEndDate = '') {
    const repeatedVisits = new Set();
    const locationVisits = new Map();
    const dates = records
        .map(record => record.date || '')
        .filter(isValidDateString)
        .sort();
    const years = new Set(dates.map(date => date.slice(0, 4)));
    const activeMonths = new Set(dates.map(date => date.slice(0, 7)));
    const firstDate = dates[0] || '';
    const latestDate = dates[dates.length - 1] || '';
    const capacityEndDate = isValidDateString(rangeEndDate) && rangeEndDate > latestDate ? rangeEndDate : latestDate;
    let longestGap = null;

    records.forEach((record) => {
        const locationKey = locationIdentity(record);
        if (!locationKey) return;

        const visits = locationVisits.get(locationKey) || new Set();
        visits.add(getVisitKey(record));
        locationVisits.set(locationKey, visits);

        if (record.isRepeated) {
            repeatedVisits.add(getScopedVisitKey(record, locationKey));
        }
    });

    for (let index = 1; index < dates.length; index += 1) {
        const from = dates[index - 1];
        const to = dates[index];
        const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

        if (!longestGap || days > longestGap.days) {
            longestGap = { days, from, to };
        }
    }

    return {
        repeatCount: repeatedVisits.size,
        repeatLocationCount: Array.from(locationVisits.values()).filter(visits => visits.size > 1).length,
        activeYearCount: years.size,
        activeMonthCount: activeMonths.size,
        activeMonthCapacity: countInclusiveMonths(firstDate, capacityEndDate),
        longestGap
    };
}

function countInclusiveMonths(fromDate, toDate) {
    if (!isValidDateString(fromDate) || !isValidDateString(toDate) || toDate < fromDate) return 0;

    const fromYear = Number(fromDate.slice(0, 4));
    const fromMonth = Number(fromDate.slice(5, 7));
    const toYear = Number(toDate.slice(0, 4));
    const toMonth = Number(toDate.slice(5, 7));

    return ((toYear - fromYear) * 12) + (toMonth - fromMonth) + 1;
}

export function isValidDateString(date) {
    if (typeof date !== 'string' || !DATE_PATTERN.test(date)) return false;

    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const day = Number(date.slice(8));
    if (month < 1 || month > 12 || day < 1) return false;
    if (month !== 2) return day <= (month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return day <= (leapYear ? 29 : 28);
}
