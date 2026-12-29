// 封板、纸带和附件共用一次就绪等待和一个播放时钟。每次创建只拥有本轮的资源。
// 路由、交互锁和真实页面由调用者收尾，取消上一轮绝不能清理下一轮。
export function createTurnPlayback(onAbort) {
    const animations = [];
    let stopped = false, interrupted = false;
    const cleanups = [];
    let frame, timer, duration, complete;

    function stop() {
        if (stopped) return;
        stopped = true;
        for (const cancel of cleanups.splice(0)) cancel();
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

    function wait(register, build, unavailable = abort) {
        run(() => {
            // 命中缓存时回调可以同步进入下一轮等待。每个取消句柄都归本次播放所有。
            let settled = false;
            const cancel = register(ready => {
                if (settled || stopped) return;
                settled = true;
                run(ready ? build : unavailable);
            });
            if (cancel) {
                if (stopped) cancel();
                else cleanups.push(cancel);
            }
        });
    }

    function next(work) {
        frame = requestAnimationFrame(time => run(() => work(time)));
    }

    // 图层在挂好首帧之后才开始栅格化。高刷新率下前几次回调可能都排在同一次提交之前。
    // 同时检查实际间隔和回调迟到量，避免图形线程刚恢复时用积压的时间戳误判为已稳定。
    function waitForPaint(start, surface) {
        const mobile = surface === 'mobile-cover';
        const strips = surface === 'strips';
        const limit = mobile ? 240 : strips ? 360 : 900;
        // 双面纸带第一次排版可能已经占满整个期限。以首次绘制回调为起点，至少再给一次绘制机会。
        let begin = strips ? null : performance.now();
        let last, stable = 0, span = 0;
        function check(time) {
            const now = Math.max(time, performance.now());
            begin ??= now;
            const gap = now - last;
            if (gap > 0 && gap < 34 && now - time < 34) {
                stable++;
                span += gap;
            } else {
                stable = span = 0;
            }
            last = now;
            const settled = stable >= 2 && (mobile || span >= 30 || (!strips && stable >= 5));
            if (settled || now - begin >= limit) start();
            else next(check);
        }
        next(check);
    }

    // 留出一次完整的绘制机会。暂停、首次栅格化、播放中断都走同一条异常路径。
    function prepare(start, resume = false, surface = 'paper') {
        for (const animation of animations) {
            animation.oncancel = abort;
            animation.pause();
            animation.currentTime = 0;
        }
        if (resume) start();
        else if (surface === 'strips' || surface === 'cover' || surface === 'mobile-cover') waitForPaint(start, surface);
        // Windows 上绘制缓冲会晚于普通图层提交一帧。在首幅曲面送入合成器后再启动时钟。
        else next(() => next(surface === 'mesh' ? () => next(start) : start));
    }

    function play(milliseconds, finish, elapsed = 0) {
        duration = milliseconds;
        complete = () => { if (!stopped) finish(); };
        for (const animation of animations) {
            if (elapsed) animation.currentTime = elapsed;
            animation.play();
        }
        const main = animations[0];
        if (!main?.finished) {
            timer = setTimeout(complete, duration - elapsed);
            return;
        }
        main.finished.then(complete, error => { if (!stopped) fail(error); });
        // 少数内嵌浏览器丢失完成通知。调试或用户主动暂停时，不能用墙钟强行结束。
        timer = setTimeout(() => {
            if (!stopped && main.playState !== 'paused') abort();
        }, duration - elapsed + 1200);
    }

    // 网格跟随主动画的显示时间。取消、加速与折返不另开计时器，手持时由拖动调度器接管。
    function follow(draw, reversed) {
        const main = animations[0];
        let last = 0;
        function paint() {
            const time = Number(main.currentTime);
            if (Number.isFinite(time) && last !== time) {
                last = time;
                const phase = Math.max(0, Math.min(1, time / duration));
                draw(reversed ? 1 - phase : phase);
            }
            if (!stopped && main.playState !== 'finished') next(paint);
        }
        if (main.currentTime > 0) paint();
        else next(paint);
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

    return { animations, run, wait, next, prepare, play, follow, hurry, stop };
}

// 单位为毫秒。以资源就绪到首次可播放的耗时为准，包含求解、投影和等待首幅绘制。
// 降档后需明显快于门槛才恢复。每次只变一级，手机连续纸面和桌面双页各自计数。
export function createPageBudget() {
    let limit = 24;
    let slow = 0, fast = 0;
    return {
        get limit() { return limit; },
        record(count, elapsed) {
            if (![12, 18, 24].includes(count) || !Number.isFinite(elapsed) || elapsed <= 0) return;
            slow = elapsed >= 85 && count > 12 ? slow + 1 : 0;
            // 12 升到 18 条时条带数增加一半。按条数估算，55ms 升档后仍略低于 85ms。
            fast = elapsed <= 55 && count === limit && count < 24 ? fast + 1 : 0;
            if (slow >= 2 || fast >= 5) {
                limit = slow ? count - 6 : count + 6;
                slow = fast = 0;
            }
        }
    };
}
