import assert from 'node:assert/strict';
import test from 'node:test';
import { createPageTurn, pageTurnLead } from '../js/page-turn.mjs';
import { createPaper } from '../js/paper-model.mjs';
import { waitForVisibleAssets } from '../js/book-snapshot.mjs';

function prepare(t, fallback = false, cold = false, mobile = false) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = { document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame,
        cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const frames = new Map(), log = [], projections = [];
    const timeline = { currentTime: 0 };
    globalThis.document = { timeline };
    globalThis.requestAnimationFrame = fn => { frames.set(fn, fn); return fn; };
    globalThis.cancelAnimationFrame = id => frames.delete(id);
    t.after(() => Object.assign(globalThis, previous));
    let assets, upload, submit, main;
    const origin = performance.now();
    const surface = {
        geometry: { count: 18 },
        needsPaperBuffer: () => cold,
        reserve() { if (cold) log.push('分配'); },
        lift() { log.push('卷角'); },
        prepare(ready, abort, submitted) {
            assert.equal(typeof submitted, mobile ? 'function' : 'undefined', '只有手机自动翻动并行投影');
            upload = ready;
            submit = submitted;
        },
        project(track, apply, returning, phase) {
            projections.push({ track, phase });
            log.push('投影');
            main = { pause() {}, play() { log.push(this.currentTime); }, cancel() {} };
            apply({ animate: () => main }, []);
            return true;
        },
        draw(phase) { log.push(phase); },
        reveal() { log.push('交接'); },
        clear() { log.push('清理'); }
    };
    if (fallback && !mobile) surface.useStrips = () => {
        log.push('纸带');
        delete surface.draw;
    };
    if (fallback && mobile) surface.finishFlat = (animations, duration) => {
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
        log, turn, projections,
        start() { assets(true); submit?.(); },
        load(ready = true) { assets(ready); },
        submit() { submit(); },
        seek(time) { main.currentTime = time; },
        upload(ready = true) { upload(ready); },
        paint(count = 3) {
            for (let i = 0; i < count; i++) {
                timeline.currentTime += 16;
                for (const run of [...frames.values()]) {
                    frames.delete(run);
                    run(origin + timeline.currentTime);
                }
            }
        }
    };
}

for (const early of [true, false]) {
    test(`手机点按先卷角，上传${early ? '早于' : '晚于'}绘制时只交接一次，纸带和网格共用起始时刻`, t => {
        const d = prepare(t, false, false, true);
        assert.deepEqual(d.log, ['卷角']);
        d.start();
        if (early) d.upload();
        else d.paint();
        assert.deepEqual(d.log, ['卷角', '投影']);
        if (early) d.paint();
        else d.upload();
        d.upload(false);
        assert.deepEqual(d.log, ['卷角', '投影', 48, '交接', 48 / 760]);
        t.mock.timers.tick(760 - 48);
        assert.equal(d.log.at(-1), '清理');
    });
}

test('手机图集冷启动过慢时平页完成翻动，迟到回执不能再启动曲面', t => {
    const d = prepare(t, true, false, true);
    d.start();
    t.mock.timers.tick(210);
    d.upload();
    d.paint();
    t.mock.timers.tick(420);
    assert.deepEqual(d.log, ['卷角', '投影', ['平页', 420], '清理']);
});

test('桌面图集上传超过手机期限仍使用网格，回执后首帧完整绘制再从零起翻', t => {
    const d = prepare(t, true);
    d.start();
    t.mock.timers.tick(450);
    d.paint(30);
    assert.deepEqual(d.log, ['卷角']);
    d.upload();
    d.paint(2);
    assert.deepEqual(d.log, ['卷角', '投影'], '回执前的绘制机会不能抵扣首幅曲面');
    d.paint(1);
    d.upload(false);
    assert.deepEqual(d.log, ['卷角', '投影', 0, '交接']);
    d.seek(16);
    d.paint(1);
    assert.equal(d.log.at(-1), 16 / 920);
    t.mock.timers.tick(919);
    assert.equal(d.log.includes('清理'), false);
    t.mock.timers.tick(1);
    assert.equal(d.log.at(-1), '清理');
});

for (const timeout of [true, false]) {
    test(`桌面图集${timeout ? '超时' : '拒绝'}时，纸带沿原轨迹完整翻页且只交接一次`, t => {
        const d = prepare(t, true);
        d.start();
        d.paint();
        if (timeout) t.mock.timers.tick(1000);
        d.upload(false);
        d.upload();
        assert.deepEqual(d.log, ['卷角', '纸带', '投影']);
        assert.equal(d.projections.length, 1, '不废弃或重复求解曲面');
        assert.equal(d.projections[0].phase, undefined, '布签和织带不需要重建初态');
        d.paint(2);
        assert.equal(d.log.at(-1), '投影');
        d.paint(1);
        assert.deepEqual(d.log, ['卷角', '纸带', '投影', 0, '交接']);
        t.mock.timers.tick(919);
        assert.equal(d.log.at(-1), '交接', '保留越脊和落页阶段');
        t.mock.timers.tick(1);
        assert.equal(d.log.at(-1), '清理');
        assert.equal(d.log.filter(item => item === '清理').length, 1);
    });
}

test('桌面首幅提交前超时也能翻动，迟到回执和首帧不会干扰折返', t => {
    const d = prepare(t, true);
    d.load();
    t.mock.timers.tick(1000);
    d.upload(false);
    d.paint();
    assert.deepEqual(d.log, ['卷角', '纸带', '投影', 0, '交接']);
    d.upload();
    d.seek(32);
    d.turn.redirect(true);
    assert.equal(d.turn.returning, true);
    assert.equal(d.projections.length, 2);
    assert.equal(d.projections[1].phase, 32 / 920);
    t.mock.timers.tick(2000);
    assert.equal(d.log.at(-1), '清理');
});

test('图集已就绪时不把等待合成帧计入显卡超时', t => {
    const d = prepare(t, true);
    d.start();
    d.upload();
    t.mock.timers.tick(240);
    d.paint();
    assert.deepEqual(d.log, ['卷角', '投影', 0, '交接']);
    d.turn.stop(true);
});

test('桌面字体或纸面不可用时等冷缓冲测完仍可用网格，迟到的资源不补播', t => {
    const d = prepare(t, true, true);
    d.load(false);
    d.paint(2);
    d.load();
    assert.deepEqual(d.log, ['卷角', '分配']);
    d.upload();
    d.paint();
    assert.deepEqual(d.log, ['卷角', '分配', '投影', 0, '交接']);
    d.turn.stop(true);
});

test('准备中已有新目标时跳过失效中间页，不为它额外装配纸带', t => {
    const d = prepare(t, true);
    d.start();
    d.turn.interrupt();
    d.upload(false);
    d.paint();
    t.mock.timers.tick(1500);
    assert.deepEqual(d.log, ['卷角', '清理']);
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
    assert.deepEqual(d.log, ['卷角', '清理']);
});

test('撤销排队后取消准备期限，重新连点只设置一次上限', t => {
    const d = prepare(t);
    d.start();
    d.turn.interrupt();
    d.turn.interrupt(false);
    t.mock.timers.tick(160);
    assert.deepEqual(d.log, ['卷角']);
    d.turn.interrupt();
    t.mock.timers.tick(100);
    d.turn.interrupt();
    t.mock.timers.tick(60);
    d.upload();
    d.paint();
    assert.deepEqual(d.log, ['卷角', '清理']);
});

test('桌面始终从零起翻，手机正翻只抵扣卷角阶段，回翻从左边界外接入', () => {
    assert.equal(pageTurnLead(1000, 800, false, false, 0), 0);
    assert.equal(pageTurnLead(1000, 800, false, true, 12), 0);
    assert.equal(pageTurnLead(1000, 800, true, false, 0), 85);
    assert.equal(pageTurnLead(1000, 800, true, false, 12), 50);
    assert.equal(pageTurnLead(1000, 0, true, true, 0), 180);
    assert.equal(pageTurnLead(1000, NaN, true, false, 0), 0);
});

test('内页字体超时通知调用方使用替代方案，开合书仍等待原始资源期限', async t => {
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
