// 封板、纸带和附件共用一次就绪等待和一个播放时钟。每次创建只拥有本轮的资源。
// 路由、交互锁和真实页面由调用者收尾，取消上一轮绝不能清理下一轮。
export function createTurnPlayback(onAbort) {
    const animations = [];
    let stopped = false, interrupted = false;
    let cancelAssets, frame, timer, duration, complete;

    function stop() {
        if (stopped) return;
        stopped = true;
        cancelAssets?.();
        if (frame != null) cancelAnimationFrame(frame);
        clearTimeout(timer);
        for (const animation of animations) {
            animation.oncancel = null;
            animation.cancel();
        }
    }

    function abort() {
        if (stopped) return;
        stop();
        onAbort();
    }

    function fail(error) {
        abort();
        // 合成器拒绝建层或动画被外部取消时，直接交还语义页面。保留其他错误的调用栈。
        if (!(error instanceof DOMException && ['AbortError', 'NotSupportedError', 'InvalidStateError',
            'OperationError', 'QuotaExceededError'].includes(error.name))) throw error;
    }

    function run(work) {
        if (stopped) return;
        try { work(); }
        catch (error) { fail(error); }
    }

    function wait(register, build) {
        run(() => {
            cancelAssets = register(ready => {
                if (ready) run(build);
                else abort();
            });
        });
    }

    function next(work) {
        frame = requestAnimationFrame(time => run(() => work(time)));
    }

    // 留出一次完整的绘制机会。暂停、首次栅格化、播放中断都走同一条异常路径。
    function prepare(start, resume = false) {
        for (const animation of animations) {
            animation.oncancel = abort;
            animation.pause();
            animation.currentTime = 0;
        }
        if (resume) start();
        else next(() => next(start));
    }

    function play(milliseconds, finish) {
        duration = milliseconds;
        complete = () => { if (!stopped) finish(); };
        for (const animation of animations) animation.play();
        const main = animations[0];
        if (!main?.finished) {
            timer = setTimeout(complete, duration);
            return;
        }
        main.finished.then(complete, error => { if (!stopped) fail(error); });
        // 少数内嵌浏览器丢失完成通知。调试或用户主动暂停时，不能用墙钟强行结束。
        timer = setTimeout(() => {
            if (!stopped && main.playState !== 'paused') abort();
        }, duration + 1200);
    }

    function hurry(budget) {
        if (interrupted || stopped) return;
        interrupted = true;
        run(() => {
            const main = animations[0];
            const remaining = Math.max(0, duration - Number(main.currentTime || 0));
            const rate = Math.max(1, remaining / budget);
            for (const animation of animations) animation.playbackRate = rate;
            if (!main.finished) {
                clearTimeout(timer);
                timer = setTimeout(complete, remaining / rate);
            }
        });
    }

    return { animations, run, wait, next, prepare, play, hurry, stop };
}
