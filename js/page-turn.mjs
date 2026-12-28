import { createTurnPlayback } from './book-motion.mjs?v=2.2.18';
import { completesSwipe } from './book-drag.mjs?v=2.2.18';
import { holdPaper, readPaperProjection } from './book-pages.mjs?v=2.2.18';
import { samplePaper, solvePaper } from './paper-model.mjs?v=2.2.18';

const PAGE_TURN_MS = 920;
const MOBILE_PAGE_TURN_MS = 760;
const INTERRUPT_MS = 160;
const MESH_WAIT_MS = 210;
const FLAT_TURN_MS = 420;

// 点击后纸角已经开始卷曲，曲面从同一次动作接手。慢设备最多抵扣起手，不能跳过书脊。
// 手机上回翻的前一段完全在左边界之外，此时新纸只需走到接近可见的位置。
export function pageTurnLead(duration, elapsed, mobile, backwards, depth) {
    if (mobile && backwards) return duration * .18;
    if (!(elapsed > 0)) return 0;
    return Math.min(elapsed, duration * (depth ? .05 : .085));
}

// 一次翻页只拥有一组纸面。折返替换播放时钟，排队和清理仍归同一轮处理。
// 路由、阅读位置、焦点和下一次导航由调用方管理。
export function createPageTurn({ surface, paper, mobile, backwards, chapters, ribbon, preview, budget,
    abort, finish, cancelDrag }) {
    let playback = createTurnPlayback(abort);
    const started = document.timeline?.currentTime;
    const automatic = !preview;
    let track, duration, reversed;
    let uploading = false, flat = false, showFrame, meshDeadline;
    let preparationMs = 0, preparationStart, preparationDeadline;
    let returning = false, playing = false, queued = false, stopped = false;

    function stop(landed) {
        if (stopped) return;
        stopped = true;
        clearTimeout(preparationDeadline);
        clearTimeout(meshDeadline);
        if (landed && !returning && preparationMs) budget.record(surface.geometry.count, preparationMs);
        if (preview) {
            decide(false);
            cancelDrag();
        }
        playback.stop();
        chapters?.clear();
        surface.clear();
    }

    function decide(accepted) {
        preview.settle(accepted);
        preview = null;
        returning = !accepted;
    }

    // 等待资源期间也允许立即回落。已经举起纸面后再按角动量和材料约束接续。
    if (preview) {
        const { hand } = preview;
        hand.wake = () => {
            if (!hand.released) return;
            decide(completesSwipe(hand));
            if (returning) abort();
        };
    }

    function play(initial, phase, displayed) {
        // 手机沿同一左侧装订边展开新页。首次返回反放原曲面，接手后按实际角度与速度正向积分。
        reversed = mobile && backwards && !initial;
        const returnToStart = Boolean(initial) && (mobile && backwards ? !returning : returning);
        track = solvePaper(paper, { mobile, initial, returnToStart });
        if (!track) return abort();
        const base = mobile ? MOBILE_PAGE_TURN_MS : PAGE_TURN_MS;
        duration = initial ? track.duration * 1000 : Math.round(base * (1 + .23 * paper.resistance));
        const timing = { duration, fill: 'both', easing: 'linear', direction: reversed ? 'reverse' : 'normal' };
        const { animations } = playback;
        const apply = (node, keys, direction) => {
            const start = displayed?.get(node);
            if (start) keys[0] = { ...keys[0], transform: start };
            animations.push(node.animate(keys, direction ? { ...timing, direction } : timing));
        };
        if (!surface.project(track, apply, returning, phase)) return abort();
        if (!mobile) {
            chapters?.join(track, timing, animations, phase);
            ribbon?.join({ track, from: paper.from, to: paper.to, backwards }, timing, animations, phase);
        }
        function reveal() {
            if (!initial) preparationMs = performance.now() - preparationStart;
            clearTimeout(preparationDeadline);
            clearTimeout(meshDeadline);
            playing = true;
            const lead = initial || !automatic ? 0
                : pageTurnLead(duration, document.timeline?.currentTime - started, mobile, backwards, surface.geometry.depth);
            playback.play(duration, finish, lead);
            if (queued) playback.hurry(INTERRUPT_MS);
            surface.reveal();
            if (surface.draw) playback.follow(surface.draw, reversed);
        }
        playback.prepare(() => {
            if (uploading) showFrame = reveal;
            else reveal();
        }, Boolean(initial), surface.draw ? 'mesh' : 'paper');
    }

    function redirect(back) {
        if (returning === back) return;
        returning = back;
        if (!playing) return abort();
        const main = playback.animations[0];
        const phase = Math.max(0, Math.min(1, (main.currentTime || 0) / duration));
        const initial = samplePaper(track, reversed ? 1 - phase : phase);
        // 播放时长和物理时钟的单位不同。排队时的快进只用于赶到下一个目标，不能凭空给纸张加能量。
        const rate = (reversed ? -1 : 1) * track.duration * 1000 / duration;
        initial.velocity *= rate;
        initial.bendRate *= rate;
        const displayed = readPaperProjection(playback.animations);
        playback.stop();
        playback = createTurnPlayback(abort);
        playback.run(() => play(initial, phase, displayed));
    }

    // 首次驱动编译可能远慢于普通纹理上传。超过卷角时间后，用已挂载的纸面完成翻动，
    // 不再等待显卡或临时复制多组纸带。手持、排队及常规曲面播放不走此路径。
    function finishFlat() {
        if (queued) return abort();
        flat = true;
        showFrame = null;
        playback.stop();
        playback = createTurnPlayback(abort);
        playback.run(() => {
            surface.finishFlat(playback.animations, FLAT_TURN_MS);
            playback.prepare(() => playback.play(FLAT_TURN_MS, finish), true);
        });
    }

    // 绘制机会和显卡回执并行等待。两者都到齐后才移除平页，失败时由播放时钟统一解锁。
    function submitted() {
        if (flat || stopped || uploading || playing) return;
        uploading = true;
        playback.run(() => play());
    }

    function start() {
        if (uploading) {
            uploading = false;
            showFrame?.();
            showFrame = null;
            return;
        }
        if (!preview) return play();
        holdPaper(surface, paper, preview.hand, playback, {
            chapters, ribbon, abort,
            release(accepted, state) {
                decide(accepted);
                play(state, 0);
            }
        });
    }

    // 首帧之前的连点共用同一个期限。选回原目标时撤销快进请求。
    function interrupt(pending = true) {
        queued = pending;
        if (playing) {
            if (pending) playback.hurry(INTERRUPT_MS);
            return;
        }
        if (!pending) {
            clearTimeout(preparationDeadline);
            preparationDeadline = null;
        } else preparationDeadline ??= setTimeout(abort, INTERRUPT_MS);
    }

    function prepare(waitForAssets) {
        let assetsReady = false, bufferReady = false;
        function draw() {
            if (!assetsReady || !bufferReady) return;
            preparationStart = performance.now();
            playback.wait(ready => {
                surface.prepare(ready, abort, automatic ? submitted : undefined);
                if (!stopped && !playing && automatic && surface.draw && surface.finishFlat) {
                    meshDeadline = setTimeout(finishFlat, MESH_WAIT_MS);
                }
            }, start);
        }
        function reserve() {
            surface.reserve?.();
            bufferReady = true;
            draw();
        }
        playback.run(() => {
            if (automatic) surface.lift();
            // 冷缓冲先交付一帧纸角。取图与这帧并行，连续翻动或抓页时无需额外等待。
            if (automatic && surface.needsPaperBuffer?.()) playback.next(() => playback.next(reserve));
            else reserve();
        });
        playback.wait(waitForAssets, () => {
            assetsReady = true;
            draw();
        });
    }

    return {
        prepare, redirect, interrupt, stop,
        get held() { return Boolean(preview); },
        get returning() { return returning; }
    };
}
