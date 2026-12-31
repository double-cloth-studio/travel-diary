import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

const { loadTravelData, loadTravelRecords, parseMarkdown, recordBodyHtml } = await loadBrowserModule(new URL('../js/data.js', import.meta.url));
const { buildMarkdown } = await import('../js/record-input.mjs');
const record = { date: '2024-02-29', country: '中国', locality: '苏州市', desc_md: 'data/note.md' };

test('编辑器预览与保存后的日记使用相同 Markdown 解析，导出源码保留格式且过滤危险内容', async t => {
    const markdown = buildMarkdown({ title: ' 苏州日记 ', body: '## 雨后\r\n\r\n**茶馆**与`<script>`。\r\n\r\n[危险](javascript:alert) <img src=x onerror=evil>' });
    assert.ok(markdown.startsWith('# 苏州日记\n\n## 雨后\n'));
    const preview = parseMarkdown(markdown);
    const loaded = await renderMarkdown(t, markdown);
    assert.equal(preview.title, loaded.descTitle);
    assert.equal(preview.bodyHtml, loaded.descBodyHtml);
    assert.match(preview.bodyHtml, /<strong>茶馆<\/strong>/);
    assert.doesNotMatch(preview.bodyHtml, /<img|<script|href="javascript:/);
});

function mockRequests(t, fetch) {
    t.mock.method(globalThis, 'fetch', fetch);
    const previousWindow = globalThis.window;
    globalThis.window = { location: { href: 'http://localhost/travel-diary/index.html#cover' } };
    t.after(() => {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
    });
}

async function renderMarkdown(t, markdown) {
    mockRequests(t, async () => new Response(markdown));
    return (await loadTravelRecords([record]))[0];
}

test('行内代码保留替换字符串和用户输入的私用区字符', async (t) => {
    const result = await renderMarkdown(t, '# 标题\n\n`$& **原文** <tag>` \uE0000\uE001');
    assert.equal(result.descBodyHtml, '<p><code>$&amp; **原文** &lt;tag&gt;</code> \uE0000\uE001</p>');
});

test('Markdown 格式不会修改链接地址，链接文字仍支持格式和代码', async (t) => {
    const result = await renderMarkdown(t, '# 标题\n\n**[**粗体** `代码`](https://example.test/~a~?q=**b**&x=1)**');
    assert.equal(result.descBodyHtml, '<p><strong><a href="https://example.test/~a~?q=**b**&amp;x=1" target="_blank" rel="noopener noreferrer"><strong>粗体</strong> <code>代码</code></a></strong></p>');
});

test('危险链接协议、控制字符和 HTML 均不能注入可执行内容', async (t) => {
    const result = await renderMarkdown(t, '# 标题\n\n[一](javascript:evil) [二](java\u0000script:evil) [三](data:text/html,evil) <img src=x onerror=evil>');
    assert.doesNotMatch(result.descBodyHtml, /<a |<img/);
    assert.match(result.descBodyHtml, /&lt;img/);
});

test('正文响应流失败后重试，最终失败仅降级该篇日记', async (t) => {
    let calls = 0;
    mockRequests(t, async () => {
        calls += 1;
        if (calls === 1) return { ok: true, text: async () => { throw new Error('响应中断'); } };
        return new Response('# 恢复\n\n正文');
    });
    const [loaded] = await loadTravelRecords([record]);
    assert.equal(calls, 2);
    assert.equal(loaded.descTitle, '恢复');
    assert.equal(loaded.descLoadFailed, false);

    t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }));
    const [failed] = await loadTravelRecords([record]);
    assert.equal(failed.descLoadFailed, true);
    assert.equal(failed.descTitle, '苏州市');
});

test('数据入口拒绝损坏的记录与无效日期，并过滤异常照片附件', async (t) => {
    let data;
    mockRequests(t, async url => Response.json(url.endsWith('countries.json') ? { countries: [] } : data));
    for (const invalid of [null, [], 1, { ...record, date: '2023-02-29' }, { ...record, date: 20240229 }, { ...record, desc_md: [] }]) {
        data = [invalid];
        await assert.rejects(loadTravelData(), /旅行记录第 1 项/);
    }
    data = [{ ...record, photos: [null, 3, '', ' a.png '], photo_folder: ' data/photos ', videos: [null, '', ' walk.mp4 '], video_folder: ' data/videos ' }];
    const [loaded] = await loadTravelData();
    assert.deepEqual(loaded.photos, ['a.png']);
    assert.equal(loaded.photo_folder, 'data/photos');
    assert.deepEqual(loaded.videos, ['walk.mp4']);
    assert.equal(loaded.video_folder, 'data/videos');
    data = [];
    assert.deepEqual(await loadTravelData(), []);
});

test('索引或国家目录出错时立即终止另一路请求，并保留原始错误供重试', async t => {
    let respond;
    mockRequests(t, (url, { signal }) => respond(url.endsWith('countries.json'), signal));
    for (const [catalog, failure, expected] of [
        [true, () => new Response('', { status: 503 }), /国家和地区目录（HTTP 503）/],
        [true, () => new Response('{'), { name: 'SyntaxError' }],
        [false, () => new Response('', { status: 404 }), /旅行索引（HTTP 404）/],
        [false, () => Response.json({}), /旅行索引必须是数组/]
    ]) {
        const pending = Promise.withResolvers();
        let sibling;
        respond = (isCatalog, signal) => {
            if (isCatalog === catalog) return failure();
            sibling = signal;
            signal.addEventListener('abort', () => pending.reject(signal.reason), { once: true });
            return pending.promise;
        };
        const failed = assert.rejects(loadTravelData(), expected);
        await new Promise(resolve => setImmediate(resolve));
        const cancelled = sibling.aborted;
        pending.resolve(Response.json(catalog ? [] : { countries: [] }));
        await failed;
        assert.equal(cancelled, true, '另一路请求不应等到超时');
    }
    respond = isCatalog => Response.json(isCatalog ? { countries: [] } : []);
    assert.deepEqual(await loadTravelData(), []);
});

test('首次使用读取空档案，接口不存在时报告错误', async (t) => {
    let available = true;
    mockRequests(t, async url => url.includes('countries.json')
        ? Response.json({ countries: [] })
        : available ? Response.json([]) : new Response('', { status: 404 }));
    assert.deepEqual(await loadTravelData(), []);
    available = false;
    await assert.rejects(loadTravelData(), /HTTP 404/);
});

test('重复的固定标识和旧版正文身份在创建页面路由前被拒绝', async t => {
    let data;
    mockRequests(t, async url => Response.json(url.endsWith('countries.json') ? { countries: [] } : data));
    const identity = `r-${'a'.repeat(32)}`;
    const first = { ...record, record_id: identity };
    const second = { ...record, desc_md: 'data/another-note.md' };
    data = [first, { ...second, record_id: identity }];
    await assert.rejects(loadTravelData(), /第 2 项的固定标识重复/);
    data = [record, { ...record, locality: '杭州市' }];
    await assert.rejects(loadTravelData(), /第 2 项的固定标识重复/);
    data = [first, second];
    assert.deepEqual((await loadTravelData()).map(item => item.record_id), [identity, `legacy:${second.desc_md}`]);
});

test('批量正文加载限制并发且保留输入顺序，个别失败不影响其他记录', async t => {
    let active = 0;
    let maximum = 0;
    mockRequests(t, async (url, options) => {
        assert.ok(options.signal instanceof AbortSignal);
        active += 1;
        maximum = Math.max(maximum, active);
        await new Promise(resolve => setTimeout(resolve, url.includes('note-0.md') ? 10 : 1));
        active -= 1;
        return url.includes('note-5.md') ? new Response('', { status: 404 }) : new Response('# 日记\n\n正文');
    });
    const records = Array.from({ length: 25 }, (_, index) => ({ ...record, desc_md: `data/note-${index}.md` }));
    const loaded = await loadTravelRecords(records);
    assert.ok(maximum <= 8);
    assert.ok(maximum > 1);
    assert.deepEqual(loaded.map(item => item.desc_md), records.map(item => item.desc_md));
    assert.equal(loaded.filter(item => item.descLoadFailed).length, 1);
    assert.match(loaded[5].descBodyHtml, /正文暂时无法加载/);
    assert.deepEqual(await loadTravelRecords([]), []);
});

test('正文请求超时后降级为可读错误状态并保留地点搜索', async t => {
    let calls = 0;
    mockRequests(t, async (_, options) => {
        calls += 1;
        assert.ok(options.signal instanceof AbortSignal);
        throw new DOMException('请求超时', 'TimeoutError');
    });
    const [loaded] = await loadTravelRecords([record]);
    assert.equal(loaded.descLoadFailed, true);
    assert.match(loaded.searchText, /苏州市/);
    assert.match(loaded.descBodyHtml, /重新加载页面/);
    assert.equal(calls, 1, '超时不重复等待');
});

test('批量加载共享正文请求，但每条记录仍独立解析地点和标题', async t => {
    let calls = 0;
    mockRequests(t, async () => { calls += 1; return new Response('共同的正文'); });
    const records = [record, { ...record, locality: '杭州市' }];
    const loaded = await loadTravelRecords(records);
    assert.equal(calls, 1);
    assert.equal(loaded[0].descTitle, '苏州市');
    assert.equal(loaded[1].descTitle, '杭州市');
    assert.match(loaded[0].searchText, /苏州市/);
    assert.match(loaded[1].searchText, /杭州市/);
    await loadTravelRecords(records, 'refresh');
    assert.equal(calls, 2, '每轮刷新重新获取正文，不使用旧请求缓存');
});

test('永久性正文错误不重试，服务端临时错误可恢复', async t => {
    let calls = 0;
    mockRequests(t, async () => { calls += 1; return new Response('', { status: 404 }); });
    assert.equal((await loadTravelRecords([record]))[0].descLoadFailed, true);
    assert.equal(calls, 1);
    calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls += 1;
        return calls === 1 ? new Response('', { status: 503 }) : new Response('# 已恢复');
    });
    assert.equal((await loadTravelRecords([record]))[0].descTitle, '已恢复');
    assert.equal(calls, 2);
});

test('正文只读取本站数据目录并编码文件名，异常路径逐篇降级', async t => {
    const requests = [];
    mockRequests(t, async (url, options) => {
        requests.push([url, options.mode]);
        return new Response('# 已加载');
    });
    const invalid = ['https://other.test/diary.md', '//other.test/x.md', 'data/../script.md',
        'data/..\\..\\script.md', 'data/diary.json', 'data/\uD800.md', '', null];
    const loaded = await loadTravelRecords([...invalid, 'data/日记 #1.md'].map(desc_md => ({ ...record, desc_md })), 'a&b');
    assert.equal(loaded.filter(item => item.descLoadFailed).length, invalid.length);
    assert.equal(loaded.at(-1).descTitle, '已加载');
    assert.deepEqual(requests, [[
        'http://localhost/travel-diary/data/%E6%97%A5%E8%AE%B0%20%231.md?refresh=a%26b', 'same-origin'
    ]]);
});

test('被后续刷新取消的正文批次停止派发请求，取消不会写成正文损坏', async t => {
    const controller = new AbortController();
    const signals = [];
    mockRequests(t, (_, { signal }) => {
        signals.push(signal);
        return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    });
    const records = Array.from({ length: 40 }, (_, index) => ({ ...record, desc_md: `data/${index}.md` }));
    const pending = loadTravelRecords(records, '', controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(signals.length, 8);
    assert.ok(signals.every(signal => signal.aborted));
    await assert.rejects(loadTravelData('', controller.signal), { name: 'AbortError' });
    assert.equal(signals.length, 8);
});

test('仅建立检索文字时不生成 HTML，首次阅读与编辑预览共用正文处理且忽略索引中的 HTML', async t => {
    const markdown = '  # 标题\r\n\r\n**归档** 与 <img> [危险](javascript:evil)  ';
    mockRequests(t, async () => new Response(markdown));
    const [summary] = await loadTravelRecords([{ ...record, descBodyHtml: '<i>伪造</i>' }], '', null, { renderBody: false });
    const parsed = parseMarkdown(markdown, record);
    assert.equal(summary.descBodyHtml, undefined);
    assert.equal(summary.descTitle, parsed.title);
    assert.equal(summary.searchText, parsed.searchText);
    assert.equal(recordBodyHtml(summary), parsed.bodyHtml);
    assert.doesNotMatch(recordBodyHtml(summary), /<img|<i>|javascript:/);
    assert.equal(recordBodyHtml({ descMarkdown: '# 标题' }), '');
});
