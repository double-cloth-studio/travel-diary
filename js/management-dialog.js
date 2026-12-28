import { requestWriterJson } from './writer-capability.js?v=2.1.161';

// 管理弹窗各有一个常驻搜索框。筛选、勾选和预览始终只读已确认的查询，
// 避免输入法漏报 isComposing，或 compositionend 后跟同值 input 导致重复拆装列表。
export function bindManagementSearch(dialog, { clearButton, busy, update }) {
    const input = dialog.querySelector('input[type="search"]');
    const button = dialog.querySelector(clearButton);
    let composing = false;
    let query = '';

    function commit() {
        button.hidden = !input.value;
        const next = input.value.trim().toLowerCase();
        if (next === query) return;
        query = next;
        update(input);
    }

    dialog.addEventListener('compositionstart', event => {
        if (event.target.type === 'search') composing = true;
    });
    dialog.addEventListener('compositionend', event => {
        if (event.target.type !== 'search') return;
        composing = false;
        if (!busy()) commit();
    });
    dialog.addEventListener('input', event => {
        if (event.target.type === 'search' && !composing && !event.isComposing && !busy()) commit();
    });

    return {
        input,
        get query() { return query; },
        reset() {
            composing = false;
            input.value = query = '';
            button.hidden = true;
        },
        clearFrom(target) {
            if (!target.closest(clearButton) || busy()) return false;
            composing = false;
            input.value = '';
            commit();
            input.focus();
            return true;
        }
    };
}

// 媒体整理和回收站各自持有一轮请求。读取可随时关闭，写入从发出起只等原回执。
export function bindManagementList(dialog, name) {
    const media = name === 'media';
    const close = dialog.querySelector(`[data-${name}-close]`);
    const refresh = dialog.querySelector(`[data-${name}-refresh]`);
    let current;
    let interrupted = false;

    function focusLost() {
        // 浏览器可能到下一次绘制前才把已禁用按钮的焦点移回 body。
        return document.activeElement === document.body || document.activeElement === dialog || document.activeElement?.disabled;
    }

    return {
        get busy() { return Boolean(current); },
        get canClose() { return !current?.writing; },
        get interrupted() { return interrupted; },
        begin(writing) {
            if (current) return null;
            interrupted = false;
            current = { controller: new AbortController(), writing, sent: false };
            return current.controller.signal;
        },
        suspend() {
            if (!current || (current.writing && current.sent)) return;
            const { controller, writing } = current;
            if (!writing) {
                interrupted = true;
                current = undefined;
            }
            controller.abort();
        },
        finish(signal) {
            if (!current || current.controller.signal !== signal) return false;
            current = undefined;
            return true;
        },
        syncControls() {
            const busy = Boolean(current);
            dialog.setAttribute('aria-busy', String(busy));
            dialog.querySelectorAll('button, input, select').forEach(control => {
                control.disabled = control === close ? Boolean(current?.writing) : busy;
            });
            if (dialog.open && busy && !current.writing && focusLost()) close.focus({ preventScroll: true });
        },
        focusAfterLoad(recheck) {
            if (dialog.open && (recheck || focusLost())) (recheck ? refresh : close).focus({ preventScroll: true });
        },
        async load(signal, capability, payload, revision) {
            signal.throwIfAborted();
            if (current?.controller.signal !== signal || current.sent || current.writing !== Boolean(payload)) {
                throw new DOMException('请求已失效', 'AbortError');
            }
            const url = new URL('api/travel-data?mode=' + (media ? 'media-health' : 'recycle-bin'), window.location.href);
            const timeout = AbortSignal.timeout(120000);
            const options = {
                credentials: 'same-origin', cache: 'no-store', signal: payload ? timeout : AbortSignal.any([signal, timeout])
            };
            if (payload) {
                options.method = 'POST';
                options.headers = { 'Content-Type': 'application/json', 'X-Travel-Token': capability.token };
                options.body = JSON.stringify({ ...payload, revision });
            }
            current.sent = true;
            const hint = media ? '请重新检查媒体文件。' : '请刷新回收站。';
            const message = payload ? '未能核实操作结果。' + hint : '无法读取列表，请检查网络。' + hint;
            const { response, result } = await requestWriterJson(url, options, message).catch(error => {
                signal.throwIfAborted();
                if (!payload && timeout.aborted) throw timeout.reason;
                throw error;
            });
            signal.throwIfAborted();
            if (!response.ok || !Array.isArray(media ? result.files : result.items)) {
                throw new Error(result.error || message);
            }
            return result;
        }
    };
}
