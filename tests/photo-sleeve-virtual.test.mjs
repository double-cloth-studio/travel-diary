import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPhotoSleeveRows, mountVirtualPhotoSleeve } from '../js/photo-sleeve-virtual.mjs';

test('虚拟媒体行保留全量索引，尾行不足列数时不丢失附件', () => {
    const media = Array.from({ length: 10001 }, () => ({}));
    const rows = buildPhotoSleeveRows(media, 3, false);
    assert.equal(rows.length, 3334);
    assert.deepEqual(rows[0], { start: 0, end: 3, heading: false });
    assert.deepEqual(rows.at(-1), { start: 9999, end: 10001, heading: false });
    assert.equal(rows.reduce((sum, row) => sum + row.end - row.start, 0), media.length);
    assert.deepEqual(buildPhotoSleeveRows([], 2, true), []);
});

test('跨日记分组独立起行，重新计算列数后标题和媒体顺序保持一致', () => {
    const media = ['a', 'a', 'a', 'b', 'c', 'c'].map(recordId => ({ recordId }));
    const rows = buildPhotoSleeveRows(media, 2, true);
    assert.deepEqual(rows, [
        { start: 0, end: 0, heading: true },
        { start: 0, end: 2, heading: false },
        { start: 2, end: 3, heading: false },
        { start: 3, end: 3, heading: true },
        { start: 3, end: 4, heading: false },
        { start: 4, end: 4, heading: true },
        { start: 4, end: 6, heading: false }
    ]);
    const resized = buildPhotoSleeveRows(media, 4, true);
    assert.deepEqual(resized.filter(row => row.heading), rows.filter(row => row.heading));
    assert.deepEqual(resized.filter(row => !row.heading).map(row => [row.start, row.end]), [[0, 3], [3, 4], [4, 6]]);
});

function virtualSleeveFixture(t) {
    const frames = new Map();
    const listeners = new Map();
    let frameId = 0;
    let now = 0;
    class Element {
        children = [];
        dataset = {};
        style = { setProperty() {} };
        images = [];
        isConnected = true;
        append(...nodes) { for (const node of nodes) this.insertBefore(node, null); }
        insertBefore(node, next) {
            node.parent = this;
            this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, node);
        }
        remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); }
        set innerHTML(html) {
            this.images = [...html.matchAll(/data-index="(\d+)"/g)].map(match => ({
                index: Number(match[1]),
                dataset: { mediaIndex: match[1] },
                closest() { return this; },
                focus(options) {
                    assert.equal(options.preventScroll, true);
                    document.activeElement = this;
                }
            }));
        }
        querySelector(query) { return this.images.find(image => query === `[data-media-index="${image.index}"]`); }
        querySelectorAll() { return this.images; }
        contains(node) { return node && (node === this || this.images.includes(node) || this.children.some(child => child.contains(node))); }
        getBoundingClientRect() { return { top: page.mobile ? 620 - window.scrollY : -page.scrollTop }; }
        addEventListener() {}
        removeEventListener() {}
    }
    const page = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 600, height: 600 }) };
    const sleeve = new Element();
    sleeve.clientWidth = 400;
    sleeve.closest = () => page;
    page.contains = node => node === sleeve;
    const overrides = {
        document: { createElement: () => new Element(), activeElement: null, documentElement: {} },
        window: {
            scrollY: 0,
            scrollBy({ top, behavior }) {
                assert.equal(behavior, 'instant');
                this.scrollY += top;
            }
        },
        innerHeight: 600,
        getComputedStyle: node => {
            if (node === sleeve) return { gridTemplateColumns: page.mobile ? '190px' : '190px 190px', rowGap: '10px' };
            if (node === page) return { overflowY: page.mobile ? 'visible' : 'auto' };
            return node === document.documentElement ? { scrollPaddingTop: '112px' } : { height: '100px' };
        },
        requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
        cancelAnimationFrame: id => frames.delete(id),
        addEventListener: (name, callback) => listeners.set(name, callback),
        removeEventListener: (name, callback) => { if (listeners.get(name) === callback) listeners.delete(name); },
        ResizeObserver: undefined,
        performance: { now: () => now }
    };
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, overrides);
    t.after(() => {
        for (const name of Object.keys(overrides)) {
            if (previous[name]) Object.defineProperty(globalThis, name, previous[name]);
            else delete globalThis[name];
        }
    });
    const tick = () => {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach(callback => callback());
    };
    return { sleeve, page, frames, listeners, tick, advance: ms => { now += ms; } };
}

test('相册仅在同宽、字体就绪且首行身份一致时复用标题高度', t => {
    const { sleeve } = virtualSleeveFixture(t);
    const media = Array.from({ length: 80 }, (_, recordId) => ({ recordId }));
    const style = globalThis.getComputedStyle;
    let measured = 0;
    globalThis.getComputedStyle = node => {
        if (node === sleeve) return { ...style(node), width: `${sleeve.clientWidth}px` };
        if (node.parent?.className === 'photo-sleeve-virtual-probe' && !node.images.length) measured++;
        return style(node);
    };
    document.fonts = { status: 'loaded', ready: Promise.resolve(), addEventListener() {}, removeEventListener() {} };
    const mount = items => {
        measured = 0;
        const { dispose } = mountVirtualPhotoSleeve(sleeve, {
            media: items, grouped: true,
            renderItem: (_item, index) => `<img data-index="${index}">`,
            renderHeading: item => `<h2>日记 ${item.recordId}</h2>`,
            mountMedia() {}, releaseMedia() {}
        });
        const height = sleeve.children.at(-1).style.height;
        dispose();
        return { measured, height };
    };
    const first = mount(media);
    assert.equal(first.measured, 80);
    assert.deepEqual(mount(media), { measured: 0, height: first.height });
    assert.equal(mount(media.slice(1)).measured, 1, '筛选后的首个标题要重新测量');
    sleeve.clientWidth = 310;
    assert.equal(mount(media).measured, 80);
    document.fonts.status = 'loading';
    assert.equal(mount(media).measured, 80);
});

test('仅改变相册高度复用行布局，字体、列宽或行距变化时重新测量', t => {
    const { sleeve, page, listeners, tick } = virtualSleeveFixture(t);
    const style = globalThis.getComputedStyle;
    let measured = 0;
    let gap = '10px';
    let width = '400px';
    globalThis.getComputedStyle = node => {
        if (node === sleeve) return { ...style(node), width, rowGap: gap };
        if (node.parent?.className === 'photo-sleeve-virtual-probe' && !node.images.length) measured++;
        return style(node);
    };
    let fontReady;
    document.fonts = { status: 'loaded', addEventListener(name, listener) { fontReady = listener; }, removeEventListener() {} };
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 1000 }, (_, recordId) => ({ recordId })), grouped: true,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        renderHeading: item => `<h2>日记 ${item.recordId}</h2>`,
        mountMedia() {}, releaseMedia() {}
    });
    assert.equal(measured, 1000);
    page.scrollTop = 88000;
    listeners.get('scroll')({ target: page });
    tick();
    const resize = () => { listeners.get('resize')(); tick(); };
    for (let i = 0; i < 10; i++) {
        globalThis.innerHeight = i % 2 ? 600 : 400;
        resize();
    }
    assert.equal(measured, 1000);
    assert.equal(page.scrollTop, 88000);
    width = '400.25px';
    resize();
    assert.equal(measured, 2000);
    gap = '12px';
    resize();
    assert.equal(measured, 3000);
    assert.equal(page.scrollTop, 89600, '行距变化后保持原分组标题位置');
    fontReady();
    tick();
    assert.equal(measured, 4000);
    dispose();
});

test('万项附件连续快速滚动仍在下一帧覆盖视口，挂载数量有界且释放旧行', t => {
    const { sleeve, page, listeners, tick } = virtualSleeveFixture(t);
    let mounted = 0, released = 0;
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 10000 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia: () => mounted++, releaseMedia: () => released++
    });
    const content = sleeve.children[0];
    for (let step = 1; step <= 40; step++) {
        page.scrollTop = step * 350;
        listeners.get('scroll')({ target: page });
        listeners.get('scroll')({ target: page });
        tick();
        const positions = content.children.map(row => parseFloat(row.style.top));
        assert.ok(Math.min(...positions) <= page.scrollTop, '持续滚动不等待 scrollend 才更新');
        assert.ok(Math.max(...positions) + 100 >= page.scrollTop + 600);
        assert.ok(content.children.length <= 30, 'DOM 数量取决于视口而非附件总数');
    }
    assert.ok(released > 0);
    dispose();
    assert.equal(mounted, released);
    assert.equal(content.children.length, 0);
    assert.equal(listeners.size, 0);
});

test('翻页折返恢复深滚动位置时，同一帧挂回可见行，不等待滚动事件', t => {
    const { sleeve, page } = virtualSleeveFixture(t);
    const { refresh, dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 1000 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia() {}, releaseMedia() {}
    });
    const rows = sleeve.children[0].children;
    page.scrollTop = 11000;
    assert.ok(rows.every(row => parseFloat(row.style.top) < page.scrollTop));
    refresh();
    assert.ok(rows.some(row => parseFloat(row.style.top) === page.scrollTop));
    assert.ok(rows.length <= 30);
    dispose();
    refresh();
    assert.equal(rows.length, 0);
});

test('手机快速滑动时把缓冲留给前方，反向也能换边，挂载总数不扩大', t => {
    const { sleeve, page, listeners, tick, advance } = virtualSleeveFixture(t);
    page.mobile = true;
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 1000 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia() {}, releaseMedia() {}
    });
    const viewport = innerHeight - 112;
    const move = position => {
        window.scrollY = position;
        advance(16);
        listeners.get('scroll')({ target: document });
        tick();
        const rows = sleeve.children[0].children;
        const top = window.scrollY - 620 + 112;
        const before = top - parseFloat(rows[0].style.top);
        const after = parseFloat(rows.at(-1).style.top) + 100 - top - viewport;
        assert.ok(rows.length <= Math.ceil(5 * viewport / 110) + 1);
        return { before, after };
    };
    move(0);
    const down = move(5500);
    assert.ok(down.after >= 3 * viewport && down.before >= viewport / 2);
    const up = move(5100);
    assert.ok(up.before >= 3 * viewport && up.after >= viewport / 2);
    dispose();
});

test('长时间掠过相册，首次显示的等待随旧行释放，不累积已经离开的图片', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { sleeve, page, listeners, tick, advance } = virtualSleeveFixture(t);
    const pending = new Set();
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 10000 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia: async (image, wait) => {
            pending.add(image);
            await wait(image);
            pending.delete(image);
        },
        releaseMedia() {}
    });
    listeners.get('scroll')({ target: page });
    for (let i = 0; i < 40; i++) {
        page.scrollTop += 3000;
        advance(16);
        listeners.get('scroll')({ target: page });
        tick();
        await Promise.resolve();
        const current = sleeve.children[0].children.flatMap(row => row.images);
        assert.equal(pending.size, current.length);
        assert.ok(current.every(image => pending.has(image)));
    }
    dispose();
    await Promise.resolve();
    assert.equal(pending.size, 0);
});

test('查看器占用焦点期间换列，按原序号重新挂载入口，销毁后不再创建行', t => {
    const { sleeve, page, listeners, tick } = virtualSleeveFixture(t);
    const media = Array.from({ length: 90 }, (_, index) => ({ recordId: Math.floor(index / 3) }));
    const album = mountVirtualPhotoSleeve(sleeve, {
        media, grouped: true, renderHeading: () => '<h2>分组</h2>',
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia() {}, releaseMedia() {}
    });
    assert.equal(album.media, media);
    const original = album.mediaButton(45);
    assert.equal(original.index, 45);
    assert.equal(album.mediaButton(45), original);
    page.mobile = true;
    sleeve.clientWidth = 210;
    listeners.get('resize')();
    tick();
    assert.equal(sleeve.contains(original), false);
    const restored = album.mediaButton(45);
    assert.equal(restored.index, 45);
    assert.ok(sleeve.contains(restored));
    assert.equal(document.activeElement, null, '获取按钮不应主动抢走查看器焦点');
    for (const index of [-1, NaN, 1.5, media.length]) assert.equal(album.mediaButton(index), null);
    album.dispose();
    assert.equal(album.mediaButton(45), null);
    assert.equal(sleeve.contains(restored), false);
});

test('虚拟相册跨滚动容器换列时跟随可见焦点，滚离后保留阅读行及行内偏移', t => {
    const { sleeve, page, listeners, tick } = virtualSleeveFixture(t);
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 290 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia() {}, releaseMedia() {}
    });
    const content = sleeve.children[0];
    const resize = mobile => {
        page.mobile = mobile;
        sleeve.clientWidth = mobile ? 210 : 400;
        listeners.get('resize')();
        tick();
    };
    page.scrollTop = 2250;
    listeners.get('scroll')({ target: page });
    tick();
    const original = content.children.flatMap(row => row.images).find(image => image.index === 45);
    assert.ok(original);
    document.activeElement = original;

    resize(true);
    assert.notEqual(document.activeElement, original);
    assert.equal(document.activeElement.index, 45);
    assert.equal(620 + 45 * 110 + 50 - window.scrollY, (112 + 600) / 2, '居中范围扣除粘性页眉');
    globalThis.innerHeight = 280;
    resize(true);
    assert.equal(620 + 45 * 110 + 50 - window.scrollY, (112 + 280) / 2, '仅缩短视口也要保持焦点可见');
    const scrolled = window.scrollY;
    globalThis.innerHeight = 600;
    resize(true);
    assert.equal(window.scrollY, scrolled, '增高视口不必重新居中');

    window.scrollY = 620 + 189 * 110 + 20 - 112;
    listeners.get('scroll')({ target: document });
    tick();
    resize(false);
    assert.equal(page.scrollTop, Math.floor(189 / 2) * 110 + 20, '焦点已经滚离，保留首行和行内偏移');
    assert.equal(document.activeElement.index, 45);
    assert.ok(content.contains(document.activeElement));

    document.activeElement = null;
    window.scrollY = 0;
    resize(true);
    assert.equal(window.scrollY, 620 + 188 * 110 + 20 - 112, '无焦点时也按原来浏览的媒体定位');
    page.clientTop = 24;
    resize(false);
    assert.equal(page.scrollTop, 94 * 110 + 20 - 24, '桌面换列后首行从天头的内沿量起');
    resize(true);
    assert.equal(window.scrollY, 620 + 188 * 110 + 20 - 112, '手机不沿用桌面的纸边');
    window.scrollY = 0;
    listeners.get('scroll')({ target: document });
    tick();
    resize(false);
    assert.equal(page.scrollTop, 0, '手机回到顶部再旋转，不能还原桌面原来的深滚动行');
    dispose();
    assert.equal(listeners.size, 0);
});

test('快速滚动只推迟媒体显示，停止 100 毫秒后当前窗口自动恢复', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { sleeve, page, frames, listeners, tick, advance } = virtualSleeveFixture(t);
    let beforeDisplay;
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 100 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia: (_image, wait) => { beforeDisplay = wait; }, releaseMedia() {}
    });
    listeners.get('scroll')({ target: page });
    let displayed = false;
    const ready = beforeDisplay().then(() => { displayed = true; });
    for (let index = 1; index <= 10; index++) {
        page.scrollTop += 350;
        advance(16);
        listeners.get('scroll')({ target: page });
        tick();
        t.mock.timers.tick(16);
        assert.equal(displayed, false);
        assert.ok(sleeve.children[0].children.some(row => parseFloat(row.style.top) >= page.scrollTop));
    }
    advance(100);
    t.mock.timers.tick(100);
    tick();
    await ready;
    assert.equal(displayed, true);
    dispose();
    assert.equal(frames.size, 0);
});

test('只在当前相册滚动结束时提前放行，同批缩略图复用短暂的绘制时间', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { sleeve, page, listeners, tick, advance, frames } = virtualSleeveFixture(t);
    let wait;
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 100 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia: (_image, beforeDisplay) => { wait = beforeDisplay; }, releaseMedia() {}
    });
    listeners.get('scroll')({ target: page });
    page.scrollTop = 700;
    listeners.get('scroll')({ target: page });
    let displayed = false;
    const first = wait().then(() => { displayed = true; });
    listeners.get('scrollend')({ target: { contains: () => false } });
    tick();
    await Promise.resolve();
    assert.equal(displayed, false);
    listeners.get('scrollend')({ target: page });
    tick();
    await first;
    advance(2);
    const sameBatch = wait();
    assert.equal(frames.size, 0);
    await sameBatch;
    advance(3);
    const nextBatch = wait();
    assert.equal(frames.size, 1);
    tick();
    await nextBatch;
    page.scrollTop = 1900;
    listeners.get('scroll')({ target: page });
    const duringScroll = wait().then(() => { displayed = false; });
    tick();
    await Promise.resolve();
    assert.equal(displayed, true, '再次快速滚动时上一批的显示时段立即结束');
    dispose();
    await duringScroll;
    assert.equal(listeners.has('scrollend'), false);
    assert.equal(frames.size, 0);
});

test('缩略图显示按帧合批，连续滚动不阻塞解码，卸载解除待显示任务', async t => {
    const { sleeve, page, frames, listeners, tick } = virtualSleeveFixture(t);
    let beforeDisplay;
    const { dispose } = mountVirtualPhotoSleeve(sleeve, {
        media: Array.from({ length: 100 }, () => ({})), grouped: false,
        renderItem: (_item, index) => `<img data-index="${index}">`,
        mountMedia: (_image, wait) => { beforeDisplay = wait; }, releaseMedia() {}
    });
    let displayed = 0;
    const first = beforeDisplay().then(() => displayed++);
    const second = beforeDisplay().then(() => displayed++);
    assert.equal(frames.size, 1, '同一批共用一个动画帧');
    page.scrollTop = 500;
    listeners.get('scroll')({ target: page });
    assert.equal(displayed, 0);
    tick();
    await Promise.all([first, second]);
    assert.equal(displayed, 2, '无需等待滚动停止');
    const pending = beforeDisplay();
    dispose();
    await pending;
    assert.equal(frames.size, 0);
    await beforeDisplay();
    assert.equal(frames.size, 0, '卸载后不再请求动画帧');
});
