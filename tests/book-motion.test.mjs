import test from 'node:test';
import assert from 'node:assert/strict';
import { createPageBudget, createTurnPlayback } from '../js/book-motion.mjs';

test('纸带精度按连续采样调整，慢两次降一级，恢复必须连续五次满足更快的门槛', () => {
    const desktop = createPageBudget();
    const phone = createPageBudget();
    const sample = (...times) => times.forEach(ms => desktop.record(desktop.limit, ms));
    desktop.record(13, 150);
    desktop.record(13, 150);
    sample(85, 84, 98);
    assert.equal(desktop.limit, 24, '偶发慢帧保持精度');
    sample(85);
    assert.equal(desktop.limit, 18);
    sample(142, 100);
    assert.equal(desktop.limit, 12);
    sample(130, 97, 150, Infinity, NaN, 0, -1);
    assert.equal(desktop.limit, 12, '退化时钟与极慢样本不突破下界');
    sample(55, 40, 36, 41, 56, 54, 50, 42, 38);
    assert.equal(desktop.limit, 12, '靠近恢复阈值来回波动时保持原档');
    sample(55);
    assert.equal(desktop.limit, 18);
    sample(30, 24, 20, 40, 42);
    assert.equal(desktop.limit, 24);
    phone.record(18, 140);
    phone.record(18, 172);
    assert.equal(phone.limit, 12, '窄屏从实际采用的十八条开始降档');
    assert.equal(desktop.limit, 24, '两种布局的测量互不干扰');
});

function driver(t) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const old = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const frames = [], calls = [];
    globalThis.requestAnimationFrame = fn => frames.push(fn);
    globalThis.cancelAnimationFrame = () => {};
    t.after(() => Object.assign(globalThis, old));
    const playback = createTurnPlayback(() => calls.push('解锁'));
    let finish;
    const main = {
        currentTime: 0, playState: 'idle', cancelled: 0,
        finished: new Promise(done => { finish = done; }),
        pause() { this.playState = 'paused'; },
        play() { this.playState = 'running'; },
        cancel() { this.cancelled++; this.playState = 'idle'; }
    };
    playback.animations.push(main);
    let ready;
    playback.wait(done => {
        ready = done;
        return () => calls.push('资源');
    }, () => playback.prepare(() => playback.play(920, () => {
        calls.push('落稳');
        playback.stop();
    })));
    const frame = () => frames.shift()(10);
    return { playback, main, calls, finish, ready, frames, frame, start() { ready(true); frame(); frame(); } };
}

test('等待阶段与首帧渲染阶段都可以取消，迟到资源和绘制回调不启动动画', t => {
    const d = driver(t);
    d.ready(true);
    d.frame();
    assert.equal(d.main.playState, 'paused');
    d.playback.stop();
    d.ready(true);
    d.ready(false);
    d.frame();
    assert.equal(d.frames.length, 0);
    assert.deepEqual(d.calls, ['资源']);
    assert.equal(d.main.cancelled, 1);
});

test('完成通知丢失时兜底清理，随后到达的完成、取消与错误通知不得重复提交', async t => {
    const d = driver(t);
    d.start();
    const stale = d.main.oncancel;
    t.mock.timers.tick(919);
    assert.deepEqual(d.calls, []);
    t.mock.timers.tick(3000);
    stale();
    d.finish();
    await Promise.resolve();
    d.playback.stop();
    assert.equal(d.main.cancelled, 1);
    assert.equal(d.main.oncancel, null);
    assert.deepEqual(d.calls, ['资源', '解锁']);
});

test('主动暂停不触发超时落稳，恢复后只提交一次', async t => {
    const d = driver(t);
    d.start();
    d.main.pause();
    t.mock.timers.tick(60000);
    assert.deepEqual(d.calls, []);
    d.main.play();
    d.finish();
    await Promise.resolve();
    assert.deepEqual(d.calls, ['落稳', '资源']);
    assert.equal(d.main.cancelled, 1);
});

test('整本书挂载后重新检查连续绘制机会，慢帧后重算', t => {
    const d = driver(t);
    const start = () => d.playback.play(1180, () => d.playback.stop());
    const t0 = performance.now();
    const frame = dt => d.frames.shift()(t0 + dt);
    d.playback.prepare(start, false, 'cover');
    for (const dt of [0, 4, 8, 12, 516, 520, 524, 528, 532]) {
        frame(dt);
        assert.equal(d.main.playState, 'paused');
        assert.equal(d.main.currentTime, 0);
    }
    frame(536);
    assert.equal(d.main.playState, 'running');
    assert.equal(d.frames.length, 0);
    d.playback.stop();
});

test('桌面纸带在栅格化长帧后重新测量，交接前不消耗动画时间', t => {
    const d = driver(t);
    const begin = performance.now();
    d.playback.prepare(() => d.playback.play(920, () => d.playback.stop()), false, 'strips');
    for (const dt of [0, 4, 8, 150, 166, 290, 306]) {
        d.frames.shift()(begin + dt);
        assert.equal(d.main.playState, 'paused');
        assert.equal(d.main.currentTime, 0);
    }
    d.frames.shift()(begin + 322);
    assert.equal(d.main.playState, 'running');
    assert.equal(d.frames.length, 0);
    d.playback.stop();
});

test('桌面纸带首次排版很慢时，不能在第一次回调或同一批高刷新回调中启动', t => {
    const d = driver(t);
    const begin = performance.now();
    d.playback.prepare(() => d.playback.play(920, () => d.playback.stop()), false, 'strips');
    for (const dt of [500, 504, 508, 512, 516, 520, 524, 528]) {
        d.frames.shift()(begin + dt);
        assert.equal(d.main.playState, 'paused');
        assert.equal(d.main.currentTime, 0);
    }
    d.frames.shift()(begin + 532);
    assert.equal(d.main.playState, 'running');
    assert.equal(d.frames.length, 0);
    d.playback.stop();
});

test('持续低帧率时也能在桌面和手机的绘制等待上限启动播放', t => {
    for (const [kind, maximum] of [['cover', 900], ['mobile-cover', 240], ['strips', 360]]) {
        const d = driver(t);
        const start = () => d.playback.play(1180, () => d.playback.stop());
        const t0 = performance.now();
        d.playback.prepare(start, false, kind);
        for (const dt of [0, 50, 100, maximum - 48]) {
            d.frames.shift()(t0 + dt);
            assert.equal(d.main.playState, 'paused');
        }
        d.frames.shift()(t0 + maximum + 1);
        assert.equal(d.main.playState, 'running');
        d.playback.stop();
        t.mock.timers.reset();
    }
});

test('合书首帧等待被中断后丢弃回调，折返接管同一姿态时无需再等', t => {
    const d = driver(t);
    const start = () => d.playback.play(1180, () => d.playback.stop());
    d.playback.prepare(start, false, 'cover');
    d.frames.shift()(performance.now());
    const late = d.frames.shift();
    d.playback.stop();
    late(performance.now() + 1000);
    assert.equal(d.main.playState, 'idle');
    assert.equal(d.frames.length, 0);

    const reverse = createTurnPlayback(() => assert.fail('正常折返不应触发中止'));
    reverse.animations.push(d.main);
    reverse.prepare(() => reverse.play(760, () => reverse.stop()), true, 'cover');
    assert.equal(d.main.playState, 'running');
    assert.equal(d.frames.length, 0);
    reverse.stop();
});

test('首幅网格提交后再启动动画，顶点只跟随主时钟，取消后忽略遗留帧', t => {
    const d = driver(t);
    const samples = [];
    d.playback.prepare(() => {
        d.playback.play(800, () => d.playback.stop());
        d.playback.follow(phase => samples.push(phase), true);
    }, false, 'mesh');
    d.frame();
    d.frame();
    assert.equal(d.main.playState, 'paused');
    d.frame();
    assert.equal(d.main.playState, 'running');
    d.frame();
    d.main.currentTime = 200;
    d.frame();
    d.frame();
    d.playback.hurry(100);
    assert.equal(d.main.playbackRate, 6);
    d.main.currentTime = 700;
    d.frame();
    assert.deepEqual(samples, [.75, .125]);
    d.playback.stop();
    d.main.currentTime = 800;
    d.frame();
    assert.deepEqual(samples, [.75, .125]);
    assert.equal(d.frames.length, 0);
});

test('拖动松手不额外等待合成，最后一次投影限制在纸面终点', t => {
    const d = driver(t);
    const samples = [];
    d.playback.prepare(() => {
        d.playback.play(800, () => d.playback.stop());
        d.playback.follow(phase => samples.push(phase), false);
    }, true, 'mesh');
    assert.equal(d.main.playState, 'running');
    d.main.currentTime = 400;
    d.frame();
    d.main.currentTime = 801;
    d.main.playState = 'finished';
    d.frame();
    assert.deepEqual(samples, [.5, 1]);
    assert.equal(d.frames.length, 0);
    d.playback.stop();
});
