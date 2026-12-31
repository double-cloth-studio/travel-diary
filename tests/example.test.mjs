import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { loadBrowserModule } from './helpers/browser-modules.mjs';
import { createExample } from '../js/example.mjs';
import { createExampleDiary } from '../js/example-diary.mjs';
import { buildExample, serveExample } from '../scripts/example.mjs';
import { DRAFT_FORMAT, prepareRecord, RECORD_FIELDS } from '../js/record-input.mjs';

const catalog = JSON.parse(await readFile(new URL('../assets/catalogs/countries.json', import.meta.url)));
const browserFile = name => new URL('../js/' + name, import.meta.url);

test('示例只请求公共目录，复用页面解析器、路由与装订模型生成可阅读的 600 页', async t => {
    const previous = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
    t.after(() => Object.assign(globalThis, previous));
    globalThis.document = { documentElement: { dataset: { edition: 'example' } }, addEventListener() {} };
    globalThis.window = { location: { href: 'https://diary.example/travel-diary/#preface' } };
    const requests = [];
    globalThis.fetch = async url => {
        requests.push(String(url));
        return Response.json(catalog);
    };
    const app = await loadBrowserModule(browserFile('app.js'), `
        export { loadJournal, recordBodyHtml, deriveTravelModel, loadOwnerName, saveOwnerName, parseRoute, example, getRecordMedia };
    `);
    const records = await app.loadJournal();
    const model = app.deriveTravelModel(records);
    assert.equal(model.book.pages, 600);
    assert.equal(model.book.material.sheets, 301);
    assert.equal(model.book.material.chapters.archive, 190);
    assert.equal(model.recordsByTrip.size, 25);
    assert.equal(model.stats.total, 150);
    assert.equal(model.stats.countries, 9);
    assert.equal(model.stats.adminAreas, 25);
    assert.equal(model.stats.localities, 75);
    const position = hash => model.book.position(app.parseRoute(hash));
    assert.equal(position('#trip?id=trip:swallow'), 175);
    assert.equal(position('#photos?trip=trip:swallow'), position('#trip?id=trip:swallow'), '纯文字行程不另占相册跨页');
    assert.equal(position('#trip?id=trip:harbor'), 182);
    assert.equal(position('#entry?id=' + encodeURIComponent(app.example.writingId)), 188);
    assert.equal(position('#photos?trip=trip:harbor'), 189);
    assert.equal(position('#photos?all=1'), 300);
    assert.ok(records.some(record => model.recordsById.get(record.record_id).isRepeated));
    assert.match(model.recordsById.get(app.example.writingId).title, /Markdown/);
    assert.equal(model.stats.photos, 90);
    assert.equal(model.stats.videos, 1);
    assert.equal(new Set(records.map(record => record.descTitle)).size, records.length);
    for (const record of records) {
        assert.equal(record.descLoadFailed, false);
        assert.equal(record.country, catalog.countries.find(country => country.code === record.country_code).name_zh);
        assert.ok(app.getRecordMedia(record).every(item => item.src.startsWith('example/')));
    }
    const mixed = records.find(record => record.videos.length);
    assert.deepEqual(app.getRecordMedia(mixed).map(item => item.kind), ['image', 'video', 'image']);
    assert.ok(records.every(record => record.descBodyHtml === undefined), '构建装订索引不生成正文 HTML');
    const html = model.records.map(app.recordBodyHtml).join('');
    for (const tag of ['h2', 'h3', 'strong', 'em', 'del', 'mark', 'sub', 'sup', 'ol', 'ul', 'pre', 'code', 'blockquote', 'hr', 'a']) {
        assert.match(html, new RegExp('<' + tag + '[ >]'));
    }
    assert.ok(model.records.some(record => !app.recordBodyHtml(record)));
    for (const panel of ['media', 'recycle', 'delete', 'export']) {
        assert.deepEqual(app.parseRoute('#preface?panel=' + panel).params, {});
        assert.deepEqual(app.parseRoute('#entry?id=1&from=' + panel).params, { id: '1' });
    }
    await app.saveOwnerName('  游人  ');
    assert.equal(await app.loadOwnerName(), '游人');
    app.example.remove(mixed.desc_md);
    const remaining = await app.loadJournal('refresh');
    assert.equal(remaining.length, 149);
    assert.equal(app.deriveTravelModel(remaining).book.pages, 598);
    assert.deepEqual(requests, Array(2).fill('https://diary.example/travel-diary/assets/catalogs/countries.json'));
});

test('修改、新增和删除留在当前页，移动附件保留原顺序和共享文件，新页面恢复初始数据', async () => {
    const example = createExample();
    const notes = await example.records();
    const old = notes.find(record => record.videos?.length);
    const initial = example.markdown(old.desc_md);
    const original = old.photo_folder + '/' + old.photos[0];
    const shared = example.mediaUrl(original);
    const id = 'a'.repeat(32);
    const input = Object.fromEntries(RECORD_FIELDS.map(key => [key, old[key] || '']));
    const image = await readFile(new URL('../example/harbor-1.webp', import.meta.url));
    const draft = {
        format: DRAFT_FORMAT, requestId: id, input: { ...input, title: '临时标题', body: '**新正文**' },
        uploads: [{ id, name: 'added.webp', data: image }],
        mediaOrder: { photos: [2, 1, 0], videos: [0], sequence: ['video', 'photo', 'photo', 'photo'] }
    };
    const prepared = prepareRecord(draft, catalog.countries);
    const previous = { ...old, record_id: 'legacy:' + old.desc_md };
    const updated = example.save(prepared, previous, id, item => new Blob([item.data], { type: item.mimeType }));
    assert.equal(updated.record_id, previous.record_id);
    assert.match(example.markdown(updated.desc_md), /^# 临时标题\n\n\*\*新正文\*\*/);
    assert.equal(updated.media_order[0], 'video:sunrise.webm');
    assert.equal(updated.photos[0], 'added.webp');
    const url = example.mediaUrl(updated.photo_folder + '/' + updated.photos[0]);
    assert.equal(example.blob(url).size, image.length);
    assert.equal(example.mediaUrl(updated.photo_folder + '/' + updated.photos[2]), shared);
    assert.equal(example.mediaUrl('data/photos/other/private.webp'), '');
    assert.throws(() => example.save(prepared, null, id), /占用/);
    example.remove(updated.desc_md);
    assert.ok(!(await example.records()).some(record => record.desc_md === updated.desc_md));
    assert.equal(example.blob(url), undefined);
    assert.equal(example.mediaUrl(original), shared);
    const fresh = prepareRecord({ format: DRAFT_FORMAT, requestId: id,
        input: { ...draft.input, desc_md: '', photos: [], videos: [], locality: '新城' } }, catalog.countries);
    const created = example.save(fresh, null, id);
    assert.equal(created.record_id, 'r-' + id);
    assert.equal((await example.records()).length, 150);
    example.owner = '临时名字';
    example.picture = 'blob:temporary';
    const next = createExample();
    assert.deepEqual(await next.records(), notes);
    assert.equal(next.markdown(old.desc_md), initial);
    assert.throws(() => next.markdown(created.desc_md), /找不到/);
    assert.equal(next.owner, '纸上旅行者');
    assert.equal(next.picture, 'example/traveler.webp');
    for (const note of await next.records()) next.remove(note.desc_md);
    assert.deepEqual(await next.records(), []);
});

test('静态入口只含公共前端与示例，拒绝真实内容、缓存、管理 API 和写入', async t => {
    const site = await buildExample();
    t.after(() => rm(site, { recursive: true, force: true }));
    assert.deepEqual((await readdir(site)).sort(), ['assets', 'css', 'example', 'index.html', 'js']);
    const scripts = await readdir(join(site, 'js'));
    assert.ok(scripts.includes('record-editor.js') && scripts.includes('example-diary.mjs'));
    for (const file of ['server.js', 'record-store.js', 'writer-auth.js', 'runtime-config.js']) {
        assert.ok(!scripts.includes(file), file);
    }
    const media = new Set(['traveler.webp']);
    for (const { record } of createExampleDiary()) {
        for (const name of [...record.photos, ...(record.videos || [])]) media.add(name);
    }
    assert.deepEqual(new Set(await readdir(join(site, 'example'))), media);
    const server = await serveExample(site, 0);
    t.after(() => server.close());
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const html = await (await fetch(url)).text();
    assert.match(html, /data-edition="example"/);
    assert.match(html, /示例手账/);
    const personal = await readFile(new URL('../index.html', import.meta.url), 'utf8');
    assert.doesNotMatch(personal, /data-edition/);
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    const icon = 'assets/images/icons/travel-diary.svg?v=' + version;
    for (const entry of [personal, html]) {
        assert.ok(entry.includes('rel="icon" type="image/svg+xml" sizes="any" href="' + icon + '"'));
    }
    const favicon = await fetch(url + icon);
    assert.equal(favicon.status, 200);
    assert.match(favicon.headers.get('Content-Type'), /^image\/svg\+xml/);
    assert.equal(await favicon.text(), await readFile(new URL('../assets/images/icons/travel-diary.svg', import.meta.url), 'utf8'));
    for (const path of ['data/travel_data.json', 'data/profile/owner-name.txt', 'api/travel-records', 'api/travel-data',
        '.cache/fonts/diary-kai-core.css', '.secrets/auth.json', 'js/server.js', 'travel-diary.config.local.json']) {
        assert.equal((await fetch(url + path)).status, 404, path);
    }
    for (const method of ['PUT', 'POST', 'DELETE']) {
        assert.equal((await fetch(url + 'api/travel-records', { method })).status, 405);
    }
    for (const path of ['js/app.js', 'js/example.mjs', 'assets/fonts/diary-kai-core.css', 'example/traveler.webp']) {
        assert.equal((await fetch(url + path, { method: 'HEAD' })).status, 200, path);
    }
    const avatar = await fetch(url + createExample().picture);
    assert.equal(avatar.status, 200);
    assert.equal(avatar.headers.get('Content-Type'), 'image/webp');
    const avatarBytes = Buffer.from(await avatar.arrayBuffer());
    assert.equal(avatarBytes.toString('latin1', 0, 4), 'RIFF');
    assert.equal(avatarBytes.readUInt32LE(4) + 8, avatarBytes.length, '头像文件长度应与 RIFF 头声明一致');
    assert.equal(avatarBytes.toString('latin1', 8, 12), 'WEBP');
    assert.deepEqual(avatarBytes, await readFile(new URL('../example/traveler.webp', import.meta.url)));
    const video = await fetch(url + 'example/sunrise.webm', { headers: { Range: 'bytes=0-3' } });
    assert.equal(video.status, 206);
    assert.equal(Buffer.from(await video.arrayBuffer()).toString('hex'), '1a45dfa3');
});
