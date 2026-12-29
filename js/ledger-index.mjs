import { formatLocationText, getCountryLocationLabels, isDomesticLocation } from './location.mjs?v=2.2.21';
import { getVisitKey } from './visits.mjs?v=2.2.21';

const compareChinese = new Intl.Collator('zh-CN').compare;

export function compareLedgerRecords(a, b, sort, locationText) {
    switch (sort) {
        case 'asc':
            return (a.date || '').localeCompare(b.date || '') || compareChinese(locationText(a), locationText(b));
        case 'location':
            return compareChinese(locationText(a), locationText(b)) || (b.date || '').localeCompare(a.date || '');
        case 'area':
            return compareChinese(a.adminArea || a.country || '', b.adminArea || b.country || '') || (b.date || '').localeCompare(a.date || '');
        case 'title':
            return compareChinese(a.title || '', b.title || '') || (b.date || '').localeCompare(a.date || '');
        case 'desc':
        default:
            return (b.date || '').localeCompare(a.date || '') || compareChinese(locationText(a), locationText(b));
    }
}

// 规范标识优先于同名标签，旧链接在已选国家和行政区内按显示名称匹配。
function resolveOptions(values, options, countries = [], areas = []) {
    const requested = new Set(values.filter(value => value && value !== 'all'));
    if (!requested.size) return [];
    const allowedCountries = new Set(countries);
    const allowedAreas = new Set(areas);
    const matched = new Map();
    for (const option of options) {
        if (allowedCountries.size && !allowedCountries.has(option.countryKey)) continue;
        if (allowedAreas.size && !allowedAreas.has(option.adminAreaKey)) continue;
        if (requested.has(option.value)) matched.set(option.value, option.value);
        if (requested.has(option.label) && !matched.has(option.label)) matched.set(option.label, option.value);
    }
    return [...new Set(Array.from(requested, value => matched.get(value)).filter(Boolean))];
}

export function resolveLedgerLocations(options, params) {
    const country = resolveOptions(params.country, options.countries);
    const area = resolveOptions(params.area, options.adminAreas, country);
    const locality = resolveOptions(params.locality, options.localities, country, area);
    return { country, area, locality };
}

export function resolvePlace(options, { country, area, locality }) {
    const match = resolveLedgerLocations(options, { country: [country], area: [area], locality: [locality] });
    return {
        country: match.country[0] || '',
        area: match.area[0] || '',
        locality: match.locality[0] || ''
    };
}

// 旧书签以正文文件名为基础，保留已有的数字后缀，新链接优先使用固定标识。
export function legacyRecordIds(records) {
    const names = records.map(record => {
        const file = (record.desc_md || '').split('/').pop() || '';
        return file.replace(/\.md$/i, '') || `${record.date || 'entry'}-${record.locality || record.adminArea || 'unknown'}`;
    });
    const reserved = new Set(names);
    const nextSuffix = new Map();
    return names.map(name => {
        let suffix = nextSuffix.get(name) || 1;
        let id = suffix === 1 ? name : `${name}-${suffix}`;
        while (suffix > 1 && reserved.has(id)) id = `${name}-${++suffix}`;
        nextSuffix.set(name, suffix + 1);
        return id;
    });
}

export function buildLedgerIndex(records) {
    const countries = buildLocationIndex(records);
    const { yearStats, monthStats } = buildCalendarStats(records);
    const topAdminAreas = countries
        .flatMap(country => country.adminAreas)
        .sort((a, b) => b.count - a.count || b.localityCount - a.localityCount || compareChinese(a.label, b.label));
    const repeatLocations = buildRepeatLocations(records);
    const filterOptions = buildLedgerFilterOptions(records, monthStats);

    // 地点排序会反复比较同一条记录。按本轮档案缓存，切换数据后连同旧索引一起释放。
    const labels = new WeakMap();
    function locationText(record) {
        if (!labels.has(record)) {
            const includeCountry = countries.length > 1 || !isDomesticLocation(record);
            labels.set(record, formatLocationText(record, { includeCountry }));
        }
        return labels.get(record);
    }
    // 只在失败正文重试成功时重算所属区域，同组其他日记仍参与连续文本搜索。
    function refreshAreaSearch(record) {
        const countryKey = countryGroupKey(record);
        const areaKey = areaGroupKey(record);
        const country = countries.find(item => item.countryKey === countryKey);
        const area = country?.areas.find(item => item.key === areaKey);
        if (!area) return;
        area.searchText = records.filter(item => countryGroupKey(item) === countryKey && areaGroupKey(item) === areaKey)
            .map(item => item.searchText || '').join(' ').toLowerCase();
    }
    return { countries, yearStats, monthStats, topAdminAreas, repeatLocations, filterOptions, locationText, refreshAreaSearch };
}

function maxDate(current, next) {
    return next > current ? next : current;
}

function buildCalendarStats(records) {
    const years = new Map();
    const months = new Map();
    function count(groups, key, location) {
        if (!groups.has(key)) groups.set(key, { count: 0, localities: new Set() });
        const group = groups.get(key);
        group.count += 1;
        group.localities.add(location);
    }
    for (const record of records) {
        const location = record.locationKey || formatLocationText(record);
        count(years, record.year || '未知', location);
        if (record.month) count(months, record.month, location);
    }
    return {
        yearStats: Array.from(years, ([year, item]) => ({ year, count: item.count, localityCount: item.localities.size }))
            .sort((a, b) => b.year.localeCompare(a.year)),
        monthStats: Array.from(months, ([month, item]) => ({
            month, label: `${Number(month)}月`, count: item.count, localityCount: item.localities.size
        })).sort((a, b) => a.month.localeCompare(b.month))
    };
}

function buildRepeatLocations(records) {
    const locationMap = new Map();

    records.forEach((record) => {
        const key = record.locationKey || formatLocationText(record);
        if (!key) return;

        const item = locationMap.get(key) || {
            key,
            record,
            count: 0,
            visits: new Set(),
            firstDate: '',
            latestDate: ''
        };

        item.visits.add(getVisitKey(record));
        item.count = item.visits.size;
        item.firstDate = !item.firstDate || (record.date || '') < item.firstDate ? (record.date || '') : item.firstDate;
        item.latestDate = maxDate(item.latestDate, record.date);
        if ((record.date || '') >= (item.record.date || '')) {
            item.record = record;
        }
        locationMap.set(key, item);
    });

    return Array.from(locationMap.values())
        .filter(item => item.count > 1)
        .map(({ visits, ...item }) => item)
        .sort((a, b) => b.count - a.count || b.latestDate.localeCompare(a.latestDate));
}

function buildLedgerFilterOptions(records, monthStats) {
    const countryMap = new Map();
    const adminAreaMap = new Map();
    const localityMap = new Map();

    records.forEach((record) => {
        const country = countryMap.get(record.countryKey) || {
            value: record.countryKey,
            label: record.country,
            countryCode: record.countryCode,
            count: 0,
            latestDate: ''
        };
        country.count += 1;
        country.latestDate = maxDate(country.latestDate, record.date);
        countryMap.set(record.countryKey, country);

        if (record.adminArea) {
            const adminArea = adminAreaMap.get(record.adminAreaKey) || {
                value: record.adminAreaKey,
                label: record.adminArea,
                country: record.country,
                countryKey: record.countryKey,
                count: 0,
                latestDate: ''
            };
            adminArea.count += 1;
            adminArea.latestDate = maxDate(adminArea.latestDate, record.date);
            adminAreaMap.set(record.adminAreaKey, adminArea);
        }

        const locality = localityMap.get(record.locationKey) || {
            value: record.locationKey,
            label: record.locality,
            country: record.country,
            countryKey: record.countryKey,
            adminArea: record.adminArea,
            adminAreaKey: record.adminAreaKey,
            count: 0,
            latestDate: ''
        };
        locality.count += 1;
        locality.latestDate = maxDate(locality.latestDate, record.date);
        localityMap.set(record.locationKey, locality);
    });

    return {
        months: monthStats.map(({ month, label }) => ({ value: month, label })),
        countries: Array.from(countryMap.values())
            .sort((a, b) => b.count - a.count || compareChinese(a.label, b.label)),
        adminAreas: Array.from(adminAreaMap.values())
            .sort((a, b) => b.count - a.count || b.latestDate.localeCompare(a.latestDate) || compareChinese(a.label, b.label)),
        localities: Array.from(localityMap.values())
            .sort((a, b) => (
                compareChinese(a.country, b.country)
                || compareChinese(a.adminArea, b.adminArea)
                || compareChinese(a.label, b.label)
            ))
    };
}

function countryGroupKey(record) {
    return record.countryKey || record.country || '未知国家/地区';
}

function areaGroupKey(record) {
    return record.adminAreaKey || 'country:' + countryGroupKey(record);
}

function buildLocationIndex(records) {
    const countryMap = new Map();

    records.forEach((record) => {
        const countryKey = countryGroupKey(record);
        const areaKey = areaGroupKey(record);
        const country = countryMap.get(countryKey) || {
            countryKey,
            country: countryKey,
            countryCode: record.countryCode,
            count: 0,
            visits: new Set(),
            localities: new Set(),
            areas: new Map(),
            latestDate: ''
        };
        country.country = record.country;
        const area = country.areas.get(areaKey) || {
            key: areaKey,
            countryKey,
            country: countryKey,
            adminArea: record.adminArea,
            label: record.adminArea || record.country,
            isCountryLevel: !record.adminArea,
            count: 0,
            visits: new Set(),
            localities: new Set(),
            latestDate: '',
            searchParts: []
        };

        const visit = getVisitKey(record);
        country.visits.add(visit);
        country.localities.add(record.locationKey);
        country.latestDate = maxDate(country.latestDate, record.date);

        area.visits.add(visit);
        area.localities.add(record.locality);
        area.latestDate = maxDate(area.latestDate, record.date);
        area.searchParts.push(record.searchText || '');

        country.areas.set(areaKey, area);
        countryMap.set(countryKey, country);
    });

    return Array.from(countryMap.values())
        .map(({ visits, localities, ...country }) => ({
            ...country,
            count: visits.size,
            labels: getCountryLocationLabels(country),
            localityCount: localities.size,
            areas: Array.from(country.areas.values())
                .map(({ searchParts, localities, visits, ...area }) => ({
                    ...area,
                    count: visits.size,
                    searchText: searchParts.join(' ').toLowerCase(),
                    country: country.country,
                    localityCount: localities.size
                }))
                .sort((a, b) => b.count - a.count || compareChinese(a.label, b.label))
        }))
        .map(country => ({
            ...country,
            adminAreas: country.areas.filter(area => !area.isCountryLevel)
        }))
        .sort((a, b) => b.count - a.count || compareChinese(a.country, b.country));
}
