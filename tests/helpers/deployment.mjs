import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { createDraftBlob } from '../../js/draft-archive.mjs';
import { DRAFT_FORMAT } from '../../js/record-input.mjs';
import { AUTH_PASSWORD } from './auth.mjs';
import { listenOnFetchSafePort } from './http.mjs';

export const origin = 'https://diary.test:63445';
const host = new URL(origin).host;
const json = response => JSON.parse(response.body);

// 用独立的回环代理验证前缀、原始 Host、查询和流式请求。证书仅在容器演练时临时生成。
export async function openProxy(upstream, prefix, tls) {
    const transport = tls ? https : http;
    const proxy = transport.createServer(tls ?? {}, (req, res) => {
        const url = new URL(req.url, origin);
        if (url.pathname === prefix) return res.writeHead(308, { Location: prefix + '/' + url.search }).end();
        if (!url.pathname.startsWith(prefix + '/')) return res.writeHead(404).end();
        const forward = http.request(upstream, {
            path: req.url.slice(prefix.length), method: req.method, headers: req.headers, agent: false
        }, response => {
            res.writeHead(response.statusCode, response.headers);
            response.pipe(res);
        });
        forward.on('error', error => res.destroy(error));
        req.pipe(forward);
    });
    await listenOnFetchSafePort(proxy);
    const request = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
        const req = transport.request({
            hostname: '127.0.0.1', port: proxy.address().port, path, method, agent: false,
            headers: { Host: host, Origin: origin, ...(body && { 'Content-Length': Buffer.byteLength(body) }), ...headers },
            ...(tls && { ca: tls.cert, servername: 'diary.test' })
        }, response => {
            const chunks = [];
            response.on('data', bytes => chunks.push(bytes));
            response.on('error', reject);
            response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end(body);
    });
    const at = (route, options) => request(prefix + route, options);
    const login = headers => at('/api/travel-auth', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ password: AUTH_PASSWORD })
    });
    return { prefix, request, at, login, close: () => new Promise(resolve => proxy.close(resolve)) };
}

export async function verifyDiary({ prefix, at, request, login }, { automaticPreviews }) {
    const canonical = await request(prefix + '?x=a%26b');
    assert.equal(canonical.status, 308);
    assert.equal(canonical.headers.location, prefix + '/?x=a%26b');
    for (const route of [prefix + 'evil/', '/api/travel-auth', prefix + '/../missing']) {
        assert.equal((await request(route)).status, 404);
    }
    for (const route of ['/', '/js/app.js', '/css/journal.css', '/js/location.mjs', '/assets/catalogs/countries.json',
        '/api/diary', '/healthz', '/readyz', '/assets/fonts/SourceCodePro-Regular.ttf']) {
        assert.equal((await at(route)).status, 200, route);
    }
    for (const route of ['/.secrets/auth.json', '/travel-diary.config.json', '/.env', '/.cache/recycle-bin/item',
        '/.diary/diary.sqlite', '/.diary/diary.sqlite-wal', '/data/a.sqlite-shm', '/package.json', '/scripts/set-auth-password.js']) {
        assert.equal((await at(route)).status, 403, route);
    }
    const redirect = await at('/data/photos?value=1');
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.location, prefix + '/data/photos/?value=1');
    for (const headers of [{ Origin: 'https://evil.test' }, { Host: 'diary.test' },
        { Host: 'evil.test', 'X-Forwarded-Host': host, 'X-Forwarded-Proto': 'https' }]) {
        assert.equal((await login(headers)).status, 403);
    }
    const session = await login();
    assert.equal(session.status, 200);
    assert.ok(session.headers['set-cookie'][0].includes('Path=' + prefix + '/api; HttpOnly; SameSite=Strict'));
    assert.match(session.headers['set-cookie'][0], /; Secure$/);
    const headers = { Cookie: session.headers['set-cookie'][0].split(';')[0],
        'X-Travel-Token': json(session).token, 'Content-Type': 'application/json' };
    const recordApi = '/api/travel-records';
    assert.equal((await at(recordApi, { method: 'POST' })).status, 401);
    assert.equal((await at(recordApi, { method: 'POST', headers: { ...headers, 'X-Travel-Token': '' } })).status, 403);

    // 跨过多个 ZIP 分块，逐字节复核原件及两类媒体的 Range。
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5uoAAAAASUVORK5CYII=', 'base64');
    const video = Buffer.alloc(16 * 1024 * 1024, 42);
    video.write('\0\0\0\x18ftypisom\0\0\0\0isommp42', 'binary');
    const draft = { format: DRAFT_FORMAT, requestId: 'a'.repeat(32),
        uploads: [{ id: 'c'.repeat(32), name: 'river.png', data: png }, { id: 'd'.repeat(32), name: 'walk.mp4', data: video }],
        input: { date: '2026-01-01', country_code: 'CN', country: '', admin_area: '江苏省', admin_area_type: '',
            locality: '虚拟地点', locality_type: '', trip_id: '', title: '部署测试', body: '合成正文', desc_md: '',
            photo_folder: '', photos: [], video_folder: '', videos: [] } };
    const zipHeaders = { ...headers, 'Content-Type': 'application/zip' };
    const bytes = async (value, context) => Buffer.from(await (await createDraftBlob(value, context)).arrayBuffer());
    const created = await at(recordApi, { method: 'POST', headers: zipHeaders, body: await bytes(draft) });
    assert.equal(created.status, 201, created.body.toString());
    const { record } = json(created);
    assert.match((await at('/' + record.desc_md)).body.toString(), /合成正文/);
    const photo = record.photo_folder + '/' + record.photos[0];
    const clip = record.video_folder + '/' + record.videos[0];
    for (const [file, original] of [[photo, png], [clip, video]]) {
        const range = await at('/' + file, { headers: { Range: 'bytes=2-5' } });
        assert.equal(range.status, 206);
        assert.equal(range.headers['content-range'], 'bytes 2-5/' + original.length);
        assert.deepEqual(range.body, original.subarray(2, 6));
        assert.deepEqual((await at('/' + file)).body, original);
    }
    const thumbnail = '/.cache/media-previews/' + photo.slice('data/'.length) + '.jpg';
    if (!automaticPreviews) {
        const empty = await at(thumbnail);
        assert.equal(empty.status, 204);
        const result = await at(thumbnail, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'If-Match': empty.headers.etag },
            body: Buffer.from('ffd8ffc0000b080001000101011100ffd9', 'hex') });
        assert.equal(result.status, 204);
    }
    const preview = await at(thumbnail);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers['content-type'], 'image/jpeg');
    assert.ok(preview.body.length > 0);

    const edit = { ...draft, uploads: [], requestId: 'b'.repeat(32), input: { ...draft.input,
        photo_folder: record.photo_folder, photos: record.photos, video_folder: record.video_folder,
        videos: record.videos, title: '修改后的日记' } };
    const edited = await at(recordApi, { method: 'PUT', headers: zipHeaders,
        body: await bytes(edit, { originalDescMd: record.desc_md }) });
    assert.equal(edited.status, 200, edited.body.toString());
    for (const profile of [{ name: '虚拟用户' }, { data: png.toString('base64') }]) {
        assert.equal((await at('/api/travel-profile', { method: 'PUT', headers, body: JSON.stringify(profile) })).status, 200);
    }
    const deleted = await at(recordApi, { method: 'DELETE', headers, body: JSON.stringify({ desc_md: json(edited).record.desc_md }) });
    assert.equal(deleted.status, 200, deleted.body.toString());
    const recycleApi = '/api/travel-data?mode=recycle-bin';
    const recycle = json(await at(recycleApi, { headers }));
    const item = recycle.items.find(entry => entry.kind === 'record');
    assert.ok(item);
    const restored = await at(recycleApi, { method: 'POST', headers,
        body: JSON.stringify({ action: 'restore', id: item.id, revision: recycle.revision }) });
    assert.equal(restored.status, 200, restored.body.toString());
    assert.equal(json(await at(recordApi, { headers })).authenticated, true);
    const exported = await at('/api/travel-data', { headers });
    assert.equal(exported.status, 200);
    assert.match(exported.headers['content-type'], /zip/);
    assert.ok(exported.body.length > video.length);
    assert.equal((await at('/api/travel-data', { method: 'POST', body: exported.body,
        headers: { ...zipHeaders, 'X-Travel-Current-Password': AUTH_PASSWORD, 'X-Travel-Backup-Password': AUTH_PASSWORD } })).status, 200);
    assert.deepEqual((await at('/' + clip)).body, video);
    assert.equal(json(await at(recordApi, { headers })).authenticated, false);
    const renewed = await login();
    assert.equal(renewed.status, 200);
    const logout = await at('/api/travel-auth', { method: 'DELETE',
        headers: { Cookie: renewed.headers['set-cookie'][0].split(';')[0] } });
    assert.equal(logout.status, 200);
    assert.ok(logout.headers['set-cookie'][0].includes('Path=' + prefix + '/api;'));
    assert.match(logout.headers['set-cookie'][0], /Max-Age=0/);
    assert.equal((await login()).status, 200);
}
