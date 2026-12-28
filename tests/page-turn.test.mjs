import assert from 'node:assert/strict';
import test from 'node:test';
import { createPageTurn, pageTurnLead } from '../js/page-turn.mjs';
import { createPaper } from '../js/paper-model.mjs';
import { waitForVisibleAssets } from '../js/book-snapshot.mjs';

function prepare(t, fallback = false, cold = false, mobile = false) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame,
        cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const frames = new Map(), log = [];
    const timeline = { currentTime: 0 };
    globalThis.document = { timeline };
    globalThis.requestAnimationFrame = fn => { frames.set(fn, fn); return fn; };
    globalThis.cancelAnimationFrame = id => frames.delete(id);
    t.after(() => Object.assign(globalThis, previous));
    let assets, upload, submit;
    const surface = {
        geometry: { count: 18 },
        needsPaperBuffer: () => cold,
        reserve() { if (cold) log.push('分配'); },
        lift() { log.push('卷角'); },
        prepare(ready, abort, submitted) { upload = ready; submit = submitted; },
        project(track, apply) {
            log.push('投影');
            apply({ animate: () => ({ pause() {}, play() { log.push(this.currentTime); }, cancel() {} }) }, []);
            return true;
        },
        draw(phase) { log.push(phase); },
        reveal() { log.push('交接'); },
        clear() { log.push('清理'); }
    };
    if (fallback) surface.finishFlat = (animations, duration) => {
        log.push(['平页', duration]);
        animations.push({ pause() {}, play() {}, cancel() {} });
    };
    const turn = createPageTurn({
        surface, paper: createPaper(), mobile, backwards: false,
        abort: () => turn.stop(false), finish: () => turn.stop(true),
        budget: { record() {} }
    });
    turn.prepare(ready => { assets = ready; });
    return {
        log, turn,
        start() { assets(true); submit(); },
        load() { assets(true); },
        submit() { submit(); },
        upload(ready = true) { upload(ready); },
        paint(count = 3) {
            for (let i = 0; i < count; i++) {
                timeline.currentTime += 16;
                for (const run of [...frames.values()]) {
                    frames.delete(run);
                    run();
                }
            }
        }
    };
}

for (const early of [true, false]) {
    test(`点按先卷角，上传${early ? '早于' : '晚于'}绘制时只交接一次，纸带和网格共用起始时刻`, t => {
        const d = prepare(t);
        assert.deepEqual(d.log, ['卷角']);
        d.start();
        if (early) d.upload();
        else d.paint();
        assert.deepEqual(d.log, ['卷角', '投影']);
        if (early) d.paint();
        else d.upload();
        d.upload(false);
        assert.deepEqual(d.log, ['卷角', '投影', 48, '交接', 48 / 920]);
        t.mock.timers.tick(920 - 48);
        assert.equal(d.log.at(-1), '清理');
    });
}

test('桌面图集冷启动过慢时平页完成翻动，迟到回执不能再启动曲面', t => {
    const d = prepare(t, true);
    d.start();
    t.mock.timers.tick(210);
    d.upload();
    d.paint();
    t.mock.timers.tick(420);
    assert.deepEqual(d.log, ['卷角', '投影', ['平页', 420], '清理']);
});

test('手机显卡迟迟未提交首幅时，先用可见纸面完成翻动并忽略过期回调', t => {
    const d = prepare(t, true, false, true);
    d.load();
    t.mock.timers.tick(209);
    assert.deepEqual(d.log, ['卷角']);
    t.mock.timers.tick(1);
    d.submit();
    d.upload();
    d.paint();
    t.mock.timers.tick(420);
    assert.deepEqual(d.log, ['卷角', ['平页', 420], '清理']);
});

test('显卡拒绝后不显示迟到的网格', t => {
    const d = prepare(t);
    d.start();
    d.paint();
    d.upload(false);
    d.upload();
    assert.deepEqual(d.log, ['卷角', '投影', '清理']);
});

test('撤销排队后取消准备期限，重新连点只设置一次上限', t => {
    const d = prepare(t);
    d.start();
    d.turn.interrupt();
    d.turn.interrupt(false);
    t.mock.timers.tick(160);
    assert.deepEqual(d.log, ['卷角', '投影']);
    d.turn.interrupt();
    t.mock.timers.tick(100);
    d.turn.interrupt();
    t.mock.timers.tick(60);
    d.upload();
    d.paint();
    assert.deepEqual(d.log, ['卷角', '投影', '清理']);
});

test('初始时间只抵扣卷角阶段，厚叠更短，手机回翻从左边界外接入', () => {
    assert.equal(pageTurnLead(1000, 800, false, false, 0), 85);
    assert.equal(pageTurnLead(1000, 800, false, true, 12), 50);
    assert.equal(pageTurnLead(1000, 0, true, true, 0), 180);
    assert.equal(pageTurnLead(1000, NaN, true, false, 0), 0);
});

test('内页字体超时直接落页，开合书仍等待原始资源期限', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
    t.after(() => Object.assign(globalThis, previous));
    let resolve;
    globalThis.document = { fonts: { ready: new Promise(done => { resolve = done; }) } };
    globalThis.getComputedStyle = () => ({});
    const log = [];
    waitForVisibleAssets([], ok => log.push(['内页', ok]), null, null, 24);
    waitForVisibleAssets([], ok => log.push(['封面', ok]));
    t.mock.timers.tick(239);
    assert.deepEqual(log, []);
    t.mock.timers.tick(1);
    assert.deepEqual(log, [['内页', false]]);
    resolve();
    await new Promise(done => setImmediate(done));
    assert.deepEqual(log, [['内页', false], ['封面', true]]);
});

for (const early of [true, false]) {
    test('冷缓冲先绘制一次可见卷角，资源' + (early ? '提前' : '稍后') + '到齐均只投影一次', t => {
        const d = prepare(t, false, true);
        if (early) d.load();
        d.paint(1);
        assert.deepEqual(d.log, ['卷角']);
        d.paint(1);
        assert.deepEqual(d.log, ['卷角', '分配']);
        if (!early) d.load();
        d.submit();
        d.upload();
        d.paint();
        assert.deepEqual(d.log.slice(0, 3), ['卷角', '分配', '投影']);
        assert.equal(d.log.filter(item => item === '交接').length, 1);
        d.turn.stop(true);
    });
}

test('首帧时撤销翻页，不留下后台画布分配', t => {
    const d = prepare(t, false, true);
    d.paint(1);
    d.turn.stop(false);
    d.load();
    d.paint();
    assert.deepEqual(d.log, ['卷角', '清理']);
});
