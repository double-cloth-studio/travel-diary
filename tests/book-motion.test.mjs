import test from 'node:test';
import assert from 'node:assert/strict';
import { createTurnPlayback } from '../js/book-motion.mjs';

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
