import { ByteSource, readZipSource, readSourceText } from '../js/zip-stream.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadBrowserModule } from './helpers/browser-modules.mjs';
import {
    MAXIMUM_IMAGE_FILE_BYTES,
    MAXIMUM_MEDIA_BATCH_BYTES,
    MAXIMUM_MEDIA_FILE_BYTES,
    MAXIMUM_VIDEO_FILE_BYTES,
    readUploads,
    storedMediaNames
} from '../js/photo-uploads.mjs';
import { DRAFT_FORMAT, defaultMarkdownPath, recordSlug } from '../js/record-input.mjs';
import { createDraftBlob, readRecordSource, readDraftFields } from '../js/draft-archive.mjs';
import { createZip } from './helpers/zip-archive.mjs';

const { highlightMarkdown, markdownHighlightChange, splitMarkdown, previewToMarkdown, previewHtml } = await loadBrowserModule(new URL('../js/markdown-editor.js', import.meta.url));
const recordEditorSource = await readFile(new URL('../js/record-editor.js', import.meta.url), 'utf8');
const { prepareProfilePicture } = await loadBrowserModule(new URL('../js/profile-picture.js', import.meta.url));
const text = value => ({ nodeType: 3, nodeValue: value, textContent: value });
const element = (tagName, children, attributes = {}) => ({
    nodeType: 1, tagName, childNodes: children,
    textContent: children.map(child => child.textContent).join(''),
    getAttribute: key => attributes[key]
});

test('可编辑预览序列化标题、段落、行内格式及列表，文字边界不合并', () => {
    const nodes = [element('H1', [text('苏州')]), element('P', [text('雨后 '), element('STRONG', [text('茶馆')]), text(' 和 **字面星号**')]),
        element('UL', [element('LI', [text('河边')]), element('LI', [text('石桥')])]), text('末尾'), element('DIV', [text('新段落')])];
    const markdown = previewToMarkdown({ childNodes: nodes });
    const input = splitMarkdown(markdown);
    assert.equal(input.title, '苏州');
    assert.match(input.body, /\*\*茶馆\*\*/);
    assert.match(input.body, /- 河边\n- 石桥/);
    assert.match(input.body, /末尾\n\n新段落/);
    const html = previewHtml(markdown, input.title);
    assert.match(html, /<strong>茶馆<\/strong>/);
    assert.match(html, /和 \*\*字面星号\*\*/);
});

test('正文与预览区分序号、无序列表和分隔线，代码块保留缩进、空行与字面标记', () => {
    const code = '  <script>示例</script>\n\n\n    [链接](file:demo)\n# 标题\n---';
    const nodes = [
        element('H1', [text('海岸')]),
        element('OL', [element('LI', [text('甲')], { value: '3' }), element('LI', [text('乙')], { value: '7' })]),
        element('UL', [element('LI', [text('丙')])]),
        element('HR', []),
        element('PRE', [element('CODE', [text(code)])], { 'data-fence': '~~~js' }),
        element('P', [text('末段')])
    ];
    const markdown = previewToMarkdown({ childNodes: nodes });
    assert.ok(markdown.includes('3. 甲\n7. 乙'));
    assert.ok(markdown.includes('~~~js\n' + code + '\n~~~'));
    const html = previewHtml(markdown, '海岸');
    assert.match(html, /<ol><li value="3">甲<\/li><li value="7">乙<\/li><\/ol><ul><li>丙<\/li><\/ul><hr>/);
    assert.match(html, /<pre contenteditable="false"[^>]+data-fence="~~~js"><code>  &lt;script&gt;示例&lt;\/script&gt;\n\n\n    \[链接\]/);
    assert.match(html, /# 标题\n---<\/code><\/pre><p>末段<\/p>$/);
    assert.doesNotMatch(html, /<script>|<a /);
});

test('未闭合围栏显示原文，预览反写不会自动结束代码块或引入标签', () => {
    const original = '```\n    <span>**原样**</span>\n\n\n尾行';
    const html = previewHtml(original, '未完稿');
    assert.match(html, /data-fence=""><code>```\n    &lt;span&gt;/);
    assert.doesNotMatch(html, /<strong>|<span>/);
    const source = previewToMarkdown({ childNodes: [element('PRE', [text(original)], { 'data-fence': '' })] });
    assert.equal(source, original);
});

test('整段引用保留行内标记和换行，正文中的比较符不会被误判', () => {
    const quote = element('BLOCKQUOTE', [text('湖边'), element('BR', []), element('EM', [text('一阵风')])]);
    const source = previewToMarkdown({ childNodes: [quote, element('P', [text('2 > 1')])] });
    assert.equal(source, '> 湖边\n> *一阵风*\n\n2 > 1');
    const html = previewHtml(source, '晚潮');
    assert.equal(html, '<h1>晚潮</h1><blockquote>湖边<br><em>一阵风</em></blockquote><p>2 &gt; 1</p>');
    assert.equal(previewHtml('> <b>一行</b>\n下一行', '湖'), '<h1>湖</h1><p>&gt; &lt;b&gt;一行&lt;/b&gt;<br>下一行</p>');
});

test('粘贴结构不会把脚本、图片或危险链接写入正文', () => {
    const markdown = previewToMarkdown({ childNodes: [element('SCRIPT', [text('evil')]), element('IMG', [], { src: 'x' }), element('A', [text('链接')], { href: 'javascript:evil' })] });
    assert.equal(markdown, '链接');
    assert.deepEqual(splitMarkdown('# 新标题\n\n正文'), { title: '新标题', body: '正文' });
    assert.deepEqual(splitMarkdown('正文', '原标题'), { title: '原标题', body: '正文' });
});

test('预览编辑后的粗体与斜体嵌套可再次预览', () => {
    const markdown = previewToMarkdown({ childNodes: [element('H1', [text('标题')]), element('P', [element('STRONG', [text('湖边 '), element('EM', [text('散步')])])])] });
    assert.match(previewHtml(markdown, '标题'), /<strong>湖边 <em>散步<\/em><\/strong>/);
});

test('预览编辑保留相对链接及行内代码中的反引号与反斜线', () => {
    const markdown = previewToMarkdown({ childNodes: [element('H1', [text('标题')]), element('P', [element('A', [text('日记')], { href: 'note.md' }), element('CODE', [text('a`b\\c')])])] });
    const html = previewHtml(markdown, '标题');
    assert.match(html, /href="note.md"/);
    assert.match(html, /<code>a`b\\c<\/code>/);
});

test('媒体验证支持常见图片与视频，并拒绝格式伪装、重复标识和超大文件', () => {
    const photo = { id: 'a'.repeat(32), name: 'image.png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5uoAAAAASUVORK5CYII=' };
    assert.equal(readUploads([photo])[0].extension, 'png');
    assert.throws(() => readUploads([photo, photo]));
    const manyPhotos = Array.from({ length: 25 }, (_, index) => ({ ...photo, id: index.toString(16).padStart(32, '0') }));
    assert.equal(readUploads(manyPhotos).length, manyPhotos.length);
    const largePhoto = { ...photo, id: 'b'.repeat(32), data: Buffer.concat([Buffer.from(photo.data, 'base64'), Buffer.alloc(11 * 1024 * 1024)]).toString('base64') };
    assert.ok(readUploads([largePhoto])[0].size > 10 * 1024 * 1024);
    const mp4 = { id: 'c'.repeat(32), name: '湖边.mp4', data: Buffer.from('\0\0\0\x18ftypisom\0\0\0\0isommp42', 'binary').toString('base64') };
    const { kind, extension, mimeType } = readUploads([mp4])[0];
    assert.deepEqual({ kind, extension, mimeType }, { kind: 'video', extension: 'mp4', mimeType: 'video/mp4' });
    const mov = { id: 'd'.repeat(32), name: '湖边.mov', data: Buffer.from('\0\0\0\x18ftypqt  \0\0\0\0qt  ', 'binary').toString('base64') };
    assert.deepEqual(readUploads([mov])[0], {
        ...mov, kind: 'video', extension: 'mov', mimeType: 'video/quicktime', size: Buffer.from(mov.data, 'base64').length
    });
    assert.equal(MAXIMUM_IMAGE_FILE_BYTES, 1024 * 1024 * 1024);
    assert.equal(MAXIMUM_VIDEO_FILE_BYTES, 32 * 1024 * 1024 * 1024);
    assert.equal(MAXIMUM_MEDIA_FILE_BYTES, MAXIMUM_VIDEO_FILE_BYTES);
    assert.equal(MAXIMUM_MEDIA_BATCH_BYTES, 100 * 1024 * 1024 * 1024);
    assert.throws(() => readUploads([{ ...photo, data: 'invalid!' }]));
    assert.throws(() => readUploads([{ ...photo, data: Buffer.from('<html>not a photo</html>').toString('base64') }]));
});

test('修改目的地时会在编辑器中按新地点重新生成正文与媒体目录', () => {
    assert.match(recordEditorSource, /function regenerateDerivedPaths\(\) \{/);
    assert.match(recordEditorSource, /const markdownPath = suggestedMarkdownPath\(input\);/);
    assert.match(recordEditorSource, /field\('desc_md'\)\.value = markdownPath;/);
    assert.match(recordEditorSource, /field\('photo_folder'\)\.value = `data\/photos\/\$\{slug\}`;/);
    assert.match(recordEditorSource, /field\('video_folder'\)\.value = `data\/videos\/\$\{slug\}`;/);
    assert.match(recordEditorSource, /if \(derivedLocationChanged\(\)\) derivedPathsActivated = true;\s*regenerateDerivedPaths\(\);/);
});

test('自动文件路径使用日期与目的地，照片保留可读名称并为重名添加序号', () => {
    assert.equal(recordSlug(' 苏州市 '), 'suzhou');
    assert.equal(recordSlug('重庆市'), 'chongqing');
    assert.equal(defaultMarkdownPath('2026-09-11', '苏州市'), 'data/travel-diary/2026/2026-09-11-suzhou.md');
    assert.deepEqual(storedMediaNames(['河畔.jpg'], [
        { name: '湖边.png', extension: 'png' },
        { name: '湖边.JPG', extension: 'jpg' },
        { name: '河畔.jpeg', extension: 'jpg' }
    ], 'photo'), ['河畔.jpg', 'hubian.png', 'hubian.jpg', 'hepan.jpg']);
});

test('媒体保存保留合法 ASCII 名称大小写，碰撞忽略大小写，格式不符时修正扩展名', () => {
    assert.deepEqual(storedMediaNames(['IMG_001.JPG'], [
        { name: 'img_001.jpg', extension: 'jpg' },
        { name: 'Camera_002.JPEG', extension: 'jpg' },
        { name: 'VIDEO_003.MOV', extension: 'mov' },
        { name: 'VIDEO_004.MOV', extension: 'mp4' }
    ]), ['IMG_001.JPG', 'img_001-2.jpg', 'Camera_002.JPEG', 'VIDEO_003.MOV', 'VIDEO_004.mp4']);
});

test('Markdown 源码高亮转义 HTML 并标记标题、列表、链接和代码', () => {
    const html = highlightMarkdown('# 标题\n\n- **重点** [链接](note.md) `<script>`');
    assert.match(html, /class="md-marker">#<\/span>/);
    assert.match(html, /class="md-heading">标题<\/span>/);
    assert.match(html, /class="md-emphasis">\*\*重点\*\*<\/span>/);
    assert.match(html, /class="md-link">\[链接\]\(note\.md\)<\/span>/);
    assert.match(html, /class="md-code">`&lt;script&gt;`<\/span>/);
    assert.doesNotMatch(html, /<script>/);
});

test('源码和预览只用相同符号和长度的独立围栏结束代码块', () => {
    const source = '  ~~~~js  \n~~~\n```\n~~~~js\n## 代码里的标题\n  ~~~~  \n## 正文标题';
    const html = highlightMarkdown(source);
    assert.equal(html.match(/class="md-fence"/g).length, 2);
    assert.match(html, /md-code">## 代码里的标题<\/span>/);
    assert.match(html, /md-heading">正文标题<\/span>/);
    assert.equal(html.replace(/<[^>]+>/g, ''), source);
    assert.match(previewHtml('# 例子\n\n' + source, '例子'), /## 代码里的标题<\/code><\/pre>[\s\S]*<h2>正文标题<\/h2>/);
    assert.doesNotMatch(highlightMarkdown('~~~多个 词\n## 标题'), /md-fence|md-code/);
});

test('预览与源码来回编辑时空标题不吃掉首段，也不生成孤立井号', () => {
    assert.equal(previewHtml('# \n\n首段\n第二行', ''), '<h1></h1><p>首段<br>第二行</p>');
    assert.equal(previewHtml('# \n\n# 日程', ''), '<h1></h1><p># 日程</p>');
    const title = element('H1', []);
    assert.deepEqual(splitMarkdown(previewToMarkdown({ childNodes: [title] }), '旧标题'), { title: '', body: '' });
    const nodes = [title, element('P', [text('第一段')])];
    assert.deepEqual(splitMarkdown(previewToMarkdown({ childNodes: nodes })), { title: '', body: '第一段' });
    assert.equal(previewToMarkdown({ childNodes: [text('#')] }), '\\#');
});

test('高亮只替换受影响的行，连续空行、围栏、行尾光标与完整着色一致', () => {
    const check = (text, previous, range) => {
        const change = markdownHighlightChange(text, previous);
        const { start, end, lines, html } = change;
        assert.deepEqual([start, end], range);
        assert.equal(lines.join(''), highlightMarkdown(text) + '\n');
        const tag = line => `<span>${line}</span>`;
        assert.equal(previous.slice(0, start).map(tag).join('') + html + previous.slice(end).map(tag).join(''), lines.map(tag).join(''));
        assert.doesNotMatch(html, /<script>/);
        return change;
    };
    const before = '# 晚潮\r\n\r\n\r\n湖\r\n<script>\r\n末尾\r\n';
    const initial = check(before, [], [0, 0]);
    assert.equal(initial.lines.length, 4);
    assert.equal(check(before, initial.lines, [4, 4]).html, '');
    const after = check(before.replace('湖', '湖水🌊'), initial.lines, [1, 2]);
    const insert = check('# 晚潮\n\n\n湖水🌊\n岸边\n<script>\n末尾\n', after.lines, [2, 2]);
    const remove = check(before.replace('湖', '湖水🌊'), insert.lines, [2, 3]);
    assert.equal(remove.html, '');
    const fence = check('# 晚潮\n\n\n~~~\n<script>\n末尾\n', remove.lines, [1, 4]);
    assert.match(fence.html, /md-code">&lt;script&gt;/);
    assert.equal(check('', fence.lines, [0, 4]).html, '<span>\n</span>');
    assert.equal(markdownHighlightChange('\n'.repeat(3000), []).lines.length, 1);
});

test('反斜线与未闭合的行内代码保留原文，转义的反引号不提前闭合', () => {
    const source = '`' + '\\'.repeat(512) + '未闭合';
    assert.equal(highlightMarkdown(source), source);
    assert.equal(highlightMarkdown('`a\\`b`'), '<span class="md-code">`a\\`b`</span>');
});

test('草稿 ZIP 将图片和视频保存为独立文件且兼容旧 ZIP 无损导入', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5uoAAAAASUVORK5CYII=';
    const mp4 = Buffer.from('\0\0\0\x18ftypisom\0\0\0\0isommp42', 'binary').toString('base64');
    const value = {
        format: DRAFT_FORMAT, requestId: 'a'.repeat(32),
        input: { date: '2026-09-11', country_code: 'CN', country: '中国', admin_area: '江苏省', admin_area_type: '省', locality: '苏州市', locality_type: '城市', trip_id: '2026-09-江苏', title: '标题', body: '正文', desc_md: '', photo_folder: '', photos: [], video_folder: '', videos: [] },
        uploads: [{ id: 'b'.repeat(32), name: '湖边.png', data: png }, { id: 'c'.repeat(32), name: '街景.mp4', data: mp4 }]
    };
    const archive = await createDraftBlob(value);
    const entries = await Promise.all((await readZipSource(archive)).map(async entry => ({
        name: entry.name,
        data: await readSourceText(entry.data)
    })));
    const metadata = readDraftFields(new TextDecoder().decode(entries.find(entry => entry.name === 'draft.form').data));
    assert.equal(entries.some(entry => entry.name === 'media/001-hubian.png'), true);
    assert.equal(entries.some(entry => entry.name === 'media/002-jiejing.mp4'), true);
    assert.equal(metadata.uploads[0].file, 'media/001-hubian.png');
    assert.equal(metadata.uploads[1].kind, 'video');
    assert.equal('data' in metadata.uploads[0], false);
    assert.equal(JSON.stringify(metadata).includes(png), false);
    for (const input of [archive, createZip(entries)]) {
        const { draft } = await readRecordSource(input, { verifyMedia: true });
        draft.uploads = await Promise.all(draft.uploads.map(async media => ({
            ...media,
            data: await readSourceText(media.data)
        })));
        assert.deepEqual(draft, {
            ...value,
            uploads: value.uploads.map(media => ({ ...media, data: new Uint8Array(Buffer.from(media.data, 'base64')) }))
        });
    }
});

test('原始媒体字节支持新上限，超大单文件与媒体合计仍被拒绝', () => {
    // 用随机读取源验证边界，无需分配几十 GiB 的测试内存。
    const media = (size, head) => Object.assign(new ByteSource(size, async () => { throw new Error('不应读取完整媒体'); }), { head: Buffer.from(head, 'binary') });
    const video = { id: 'a'.repeat(32), name: 'large.mp4', data: media(MAXIMUM_VIDEO_FILE_BYTES, '\0\0\0\x18ftypisom') };
    assert.equal(readUploads([video])[0].size, MAXIMUM_VIDEO_FILE_BYTES);
    assert.throws(() => readUploads([{ ...video, data: media(MAXIMUM_VIDEO_FILE_BYTES + 1, '\0\0\0\x18ftypisom') }]), /单个视频不能超过 32768 MiB/);
    assert.throws(() => readUploads(['a', 'b', 'c', 'd'].map(id => ({ ...video, id: id.repeat(32) }))), /合计不能超过 102400 MiB/);
    const image = { ...video, name: 'large.png', data: media(MAXIMUM_IMAGE_FILE_BYTES, '\x89PNG\r\n\x1a\n') };
    assert.equal(readUploads([image])[0].size, MAXIMUM_IMAGE_FILE_BYTES);
    assert.throws(() => readUploads([{ ...image, data: media(MAXIMUM_IMAGE_FILE_BYTES + 1, '\x89PNG\r\n\x1a\n') }]), /单张图片不能超过 1024 MiB/);
});

test('较大头像源文件仍缩放为 PNG，超过新上限时在解码前拒绝', async t => {
    const previous = { createImageBitmap: globalThis.createImageBitmap, document: globalThis.document, FileReader: globalThis.FileReader };
    t.after(() => Object.assign(globalThis, previous));
    let closed = false;
    let decoded = 0;
    globalThis.createImageBitmap = async () => {
        decoded += 1;
        return { width: 2048, height: 1024, close() { closed = true; } };
    };
    const canvas = {
        getContext: () => ({ drawImage() {} }),
        toBlob(callback) { callback(new Blob(['PNG 测试字节'])); }
    };
    globalThis.document = { createElement: () => canvas };
    globalThis.FileReader = class {
        readAsDataURL(blob) {
            blob.arrayBuffer().then(bytes => {
                this.result = `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;
                this.onload();
            });
        }
    };
    const result = await prepareProfilePicture({ type: 'image/png', size: 96 * 1024 * 1024 });
    assert.equal(Buffer.from(result.data, 'base64').toString(), 'PNG 测试字节');
    assert.equal(canvas.width, 1024);
    assert.equal(canvas.height, 512);
    assert.equal(closed, true);
    await assert.rejects(prepareProfilePicture({ type: 'image/png', size: 96 * 1024 * 1024 + 1 }), /不能超过 96 MiB/);
    assert.equal(decoded, 1);
});
