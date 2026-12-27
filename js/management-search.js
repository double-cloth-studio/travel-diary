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
