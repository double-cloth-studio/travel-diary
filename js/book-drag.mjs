import { BOOK_STEP } from './book-model.mjs?v=4.1.10';

const clamp = x => Math.min(1, Math.max(0, x));
const tick = 1000 * BOOK_STEP;

// 闭合时指向右书口，展开后反向。保留按点的材料坐标，避免在旋转中的包围盒上重复取样。
export function gripPoint(box, x, y, direction, viewport) {
    const { left, top, width, height } = box;
    if (![left, top, width, height, x, y, viewport].every(Number.isFinite) || width <= 0 || height <= 0) return;
    const u = clamp((x - left) / width);
    const grip = direction > 0 ? 1 - u : u;
    const room = (direction > 0 ? viewport - x : x) - 8;
    if (room < 40 || grip < .15) return;
    // 屏幕放不下完整的两倍力臂时，将全程压到手指离开视口前。相机移动不会改变抓点。
    return { grip, y: clamp((y - top) / height), span: Math.min(room, 2 * width * grip) };
}

// 松手后用同一物体的惯量、重力和阻尼预测剩余动能能否越过支点，只演算有限的无驱动步。
export function fallsOpen(body, pose, advance) {
    const free = { ...pose };
    for (let i = 0; i < 60 && free.angle > 0 && free.angle < Math.PI; i++) {
        advance(body, free, null);
        if (free.angle < 1 && free.velocity <= 0 || free.angle > 2 && free.velocity >= 0) break;
    }
    return free.angle >= Math.PI / 2;
}

// 资源未就绪就松手或用户关闭动效时，没有已经举起的封板。按有效行程和最后一小段速度选择目标。
export function completesSwipe(hand) {
    return !hand.cancelled && hand.progress > .14
        && hand.progress + Math.min(.32, Math.max(-.32, hand.speed * .072)) >= .5;
}

// 活动手势只有一个。越过横向阈值才接管，捕获在稳定的根节点上，翻动时原按钮会进入 inert。
export function createBookDrag() {
    let active, blocked;
    function cancel() {
        active?.end(null, true);
    }

    function press(event, direction, bounds, start) {
        if (!event.isPrimary || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
        const { pointerId, clientX: x, clientY: y } = event;
        const root = document.documentElement;
        const controller = new AbortController();
        const options = { capture: true, passive: true, signal: controller.signal };
        let hand, time = event.timeStamp, last = x;

        function update(input) {
            const dt = input.timeStamp - time;
            const dx = direction * (input.clientX - last);
            if (dt > 0) {
                const weight = Math.min(1, dt / 42);
                hand.speed += (1000 * dx / hand.span / dt - hand.speed) * weight;
                last = input.clientX;
                time = input.timeStamp;
            }
            hand.progress = clamp(direction * (input.clientX - x) / hand.span);
        }

        function move(input) {
            if (input.pointerId !== pointerId) return;
            if (!hand) {
                const dx = direction * (input.clientX - x);
                const dy = Math.abs(input.clientY - y);
                if (Math.max(Math.abs(dx), dy) < 9) return;
                blocked = pointerId;
                if (dx <= dy * 1.25) return end(null, true);
                const point = gripPoint(bounds(), x, y, direction, window.innerWidth);
                if (!point) return end(null, true);
                hand = { ...point, startX: x, speed: 0, progress: 0, released: false, cancelled: false };
                update(input);
                try { root.setPointerCapture?.(pointerId); }
                catch (error) {
                    end(null, true);
                    if (error.name !== 'NotFoundError') throw error;
                    return;
                }
                root.classList.add('book-dragging');
                start(hand);
            } else {
                update(input);
                hand.wake?.();
            }
        }

        function end(input, cancelled) {
            if (input && input.pointerId !== pointerId) return;
            if (input?.type === 'lostpointercapture' && (!hand || input.target !== root)) return;
            controller.abort();
            active = null;
            if (!hand) return;
            root.classList.remove('book-dragging');
            if (root.hasPointerCapture?.(pointerId)) root.releasePointerCapture(pointerId);
            if (input && !cancelled) update(input);
            hand.released = true;
            hand.cancelled = Boolean(cancelled);
            hand.wake?.();
        }

        active = { end };
        // 从留白横拖时，浏览器可能在越过接管阈值前就从附近的文字开始选取。
        if (event.pointerType === 'mouse') {
            document.addEventListener('selectstart', input => input.preventDefault(), { signal: controller.signal });
        }
        document.addEventListener('pointermove', move, options);
        document.addEventListener('pointerup', input => end(input, false), options);
        for (const name of ['pointercancel', 'lostpointercapture']) {
            document.addEventListener(name, input => end(input, true), options);
        }
        document.addEventListener('contextmenu', cancel, options);
    }

    // 键盘合成 click 的 detail 为 0。下一次真实按下会清除旧手势标记，无需延时锁定按钮。
    function reset() {
        blocked = undefined;
        cancel();
    }

    function consume(event) {
        if (blocked === undefined || !event.detail || event.pointerId > 0 && event.pointerId !== blocked) return false;
        blocked = undefined;
        return true;
    }

    return { press, reset, cancel, consume };
}

// 每次显示最多推进六个物理步。停表后丢弃间隔，时间回退和后台长间隔不积欠计算。
export function createHandClock(playback, update) {
    let previous, pending = false, debt = 0;
    function wake() {
        if (pending) return;
        pending = true;
        playback.next(frame);
    }

    function frame(now) {
        pending = false;
        if (!Number.isFinite(now)) now = previous ?? 0;
        const elapsed = previous == null ? tick : Math.max(0, now - previous);
        previous = now;
        debt += Math.min(6 * tick, elapsed);
        const steps = Math.floor((debt + 1e-7) / tick);
        debt -= steps * tick;
        if (update(steps)) {
            previous = undefined;
            debt = 0;
        } else wake();
    }

    return wake;
}

// 按住不动时也要让材料自行落稳。按点和所有附件都稳定后停表，由下一次输入唤醒。
export function followHand(hand, playback, { step, paint, release }) {
    const wake = createHandClock(playback, steps => {
        let still = false;
        for (let i = 0; i < steps; i++) still = step(hand);
        if (hand.released) {
            hand.wake = null;
            release(hand);
            return true;
        }
        if (steps) paint();
        return still;
    });
    hand.wake = wake;
    wake();
}
