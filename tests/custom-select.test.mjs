import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserModule } from './helpers/browser-modules.mjs';

const customSelect = await loadBrowserModule(new URL('../js/custom-select.js', import.meta.url), 'export { enhanceCustomSelect };');

function createSelectFixture(t) {
    const originals = { document: globalThis.document, window: globalThis.window, MutationObserver: globalThis.MutationObserver };
    t.after(() => Object.assign(globalThis, originals));
    const timers = [];
    const elements = [];
    function element() {
        const attributes = new Map();
        const classes = new Set();
        const node = {
            dataset: {}, style: {}, children: [], handlers: {}, scrollTop: 0, scrollHeight: 400,
            classList: {
                add: name => classes.add(name), remove: name => classes.delete(name),
                contains: name => classes.has(name),
                toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name)
            },
            setAttribute: (name, value) => attributes.set(name, value),
            getAttribute: name => attributes.get(name),
            removeAttribute: name => attributes.delete(name),
            addEventListener: (name, handler) => { node.handlers[name] = handler; },
            append(child) { child.parentElement = node; node.children.push(child); },
            insertBefore(child) { node.append(child); },
            matches: selector => selector === '.custom-select',
            closest: () => null,
            getClientRects: () => [{}],
            cloneNode: () => ({ style: {}, scrollHeight: node.scrollHeight, remove() {} }),
            after() {},
            getBoundingClientRect: () => ({ top: 100, bottom: 140, left: 20, right: 260, width: 240 }),
            focus: () => { globalThis.document.activeElement = node; },
            scrollIntoView() {},
            set innerHTML(value) { node.children = []; },
            emit(name, extra = {}) {
                const event = {
                    target: node, defaultPrevented: false, propagationStopped: false,
                    preventDefault() { this.defaultPrevented = true; },
                    stopPropagation() { this.propagationStopped = true; },
                    ...extra
                };
                let current = node;
                while (current) {
                    current.handlers[name]?.(event);
                    if (event.propagationStopped) break;
                    current = current.parentElement;
                }
                return event;
            }
        };
        elements.push(node);
        return node;
    }
    const wrapper = element();
    const select = element();
    const label = element();
    select.id = 'testSelect';
    select.options = [{ value: 'all', textContent: '全部', selected: true }];
    select.options[0].parentElement = select;
    select.selectedOptions = select.options;
    select.selectedIndex = 0;
    select.labels = [];
    wrapper.append(select);
    wrapper.querySelector = selector => selector === 'select' ? select
        : selector === '[data-custom-select-label]' ? label
            : elements.find(node => selector === '[data-custom-select-trigger]'
                ? node.dataset.customSelectTrigger !== undefined : node.dataset.customSelectMenu !== undefined);
    wrapper.querySelectorAll = () => wrapper.querySelector('[data-custom-select-menu]')?.children || [];
    wrapper.contains = target => {
        while (target) {
            if (target === wrapper) return true;
            target = target.parentElement;
        }
        return false;
    };
    globalThis.document = { documentElement: {}, createElement: element, querySelectorAll: () => [] };
    globalThis.window = { innerWidth: 1000, innerHeight: 800, setTimeout: callback => timers.push(callback) };
    globalThis.MutationObserver = class { observe() {} };
    customSelect.enhanceCustomSelect(select);
    const trigger = wrapper.querySelector('[data-custom-select-trigger]');
    const menu = wrapper.querySelector('[data-custom-select-menu]');
    return { wrapper, trigger, menu, flush: () => { while (timers.length) timers.shift()(); } };
}

test('重复增强已有下拉框会刷新动态选项文字，不创建重复控件', t => {
    const { wrapper, trigger } = createSelectFixture(t);
    const select = wrapper.querySelector('select');
    const childrenCount = wrapper.children.length;
    select.options[0].textContent = '全部（3）';
    customSelect.enhanceCustomSelect(select);
    assert.equal(wrapper.querySelector('[data-custom-select-label]').textContent, '全部（3）');
    assert.equal(wrapper.children.length, childrenCount);
    assert.equal(wrapper.querySelector('[data-custom-select-trigger]'), trigger);
    select.disabled = true;
    customSelect.enhanceCustomSelect(select);
    assert.equal(wrapper.querySelector('[data-custom-select-menu]').children[0].getAttribute('aria-disabled'), 'true');
    select.disabled = false;
    customSelect.enhanceCustomSelect(select);
    assert.equal(wrapper.querySelector('[data-custom-select-menu]').children[0].getAttribute('aria-disabled'), 'false');
});

test('菜单内边距点击不激活外层标签，滚动条按下保留原生默认行为', t => {
    const { trigger, menu, flush } = createSelectFixture(t);
    trigger.focus();
    trigger.emit('click');
    assert.equal(menu.hidden, false);
    assert.equal(menu.tabIndex, -1);
    assert.equal(menu.emit('pointerdown', { pointerType: 'mouse' }).defaultPrevented, false);
    trigger.emit('focusout');
    menu.focus();
    flush();
    assert.equal(menu.hidden, false);
    const click = menu.emit('click');
    assert.equal(click.defaultPrevented, true);
    assert.equal(click.propagationStopped, true);
    assert.equal(menu.hidden, false);
});

test('菜单获得焦点后仍可键盘导航，Escape 关闭并恢复按钮焦点，移出焦点也关闭', t => {
    const { trigger, menu, flush } = createSelectFixture(t);
    trigger.emit('click');
    menu.focus();
    assert.equal(menu.emit('keydown', { key: 'ArrowDown' }).defaultPrevented, true);
    assert.ok(menu.children[0].classList.contains('is-active'));
    menu.emit('keydown', { key: 'Escape' });
    assert.equal(menu.hidden, true);
    assert.equal(globalThis.document.activeElement, trigger);
    trigger.emit('click');
    menu.focus();
    menu.emit('focusout');
    globalThis.document.activeElement = {};
    flush();
    assert.equal(menu.hidden, true);
});

test('隐藏菜单不读取滚动位置，长选项首次展开时生成并保留原生选择', t => {
    const { wrapper, trigger, menu } = createSelectFixture(t);
    const select = wrapper.querySelector('select');
    const label = wrapper.querySelector('[data-custom-select-label]');
    Object.defineProperty(menu, 'scrollTop', {
        get() { assert.equal(menu.hidden, false, '隐藏菜单不应触发同步布局'); return 0; }
    });
    customSelect.enhanceCustomSelect(select);
    assert.equal(menu.children.length, 1);
    select.options[0].selected = false;
    for (let i = 1; i <= 1000; i++) {
        select.options.push({ value: String(i), textContent: `城市 ${i}`, selected: i === 808 });
    }
    select.selectedIndex = 808;
    customSelect.enhanceCustomSelect(select);
    assert.equal(menu.children.length, 0);
    assert.equal(label.textContent, '城市 808');
    trigger.emit('click');
    assert.equal(menu.children.length, 1001);
    assert.equal(trigger.getAttribute('aria-activedescendant'), menu.children[808].id);
    trigger.emit('keydown', { key: 'Escape' });
    select.selectedIndex = 701;
    select.options[808].selected = false;
    select.options[701].selected = true;
    select.emit('change');
    assert.equal(menu.children.length, 0);
    assert.equal(label.textContent, '城市 701');
});

test('关闭的选择框不测量布局，打开后随滚动与缩放更新方向', () => {
    const originals = { document: globalThis.document, window: globalThis.window, requestAnimationFrame: globalThis.requestAnimationFrame };
    const events = {};
    const frames = [];
    const classes = new Set();
    let top = 510;
    let visible = true;
    let measurements = 0;
    let hidden = true;
    let hiddenChanges = 0;
    const menu = {
        get hidden() { return hidden; },
        set hidden(value) { hiddenChanges += 1; hidden = value; },
        scrollHeight: 472,
        cloneNode: () => ({ style: { cssText: '' }, scrollHeight: 472, remove() {} }),
        after(measurement) {
            assert.match(measurement.style.cssText, /display: grid !important/);
            assert.match(measurement.style.cssText, /position: fixed/);
            assert.match(measurement.style.cssText, /visibility: hidden/);
            assert.match(measurement.style.cssText, /transition: none/);
            assert.equal(hidden, true);
        },
        style: { cssText: '' }
    };
    const trigger = {
        getClientRects: () => visible ? [{}] : [],
        getBoundingClientRect: () => {
            measurements += 1;
            return { top, bottom: top + 38, left: 752, right: 995, width: 243 };
        }
    };
    const wrapper = {
        querySelector: selector => selector === '[data-custom-select-trigger]' ? trigger : menu,
        closest: () => true,
        getBoundingClientRect: () => ({ left: 752 }),
        classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) }
    };
    try {
        globalThis.document = {
            documentElement: {},
            querySelectorAll: selector => selector === '[data-custom-select].is-open' && !hidden ? [wrapper] : [],
            addEventListener: (name, handler) => { events[name] = handler; }
        };
        globalThis.window = {
            innerWidth: 1440, innerHeight: 824,
            addEventListener: (name, handler) => { events[name] = handler; }
        };
        globalThis.requestAnimationFrame = callback => frames.push(callback);

        customSelect.enhanceCustomSelects();
        assert.equal(frames.length, 0);
        assert.equal(measurements, 0);
        assert.equal(menu.style.cssText, '');
        assert.equal(hiddenChanges, 0);
        assert.equal(menu.hidden, true);

        events.scroll();
        events.resize();
        assert.equal(frames.length, 0);
        assert.equal(measurements, 0);
        assert.equal(hiddenChanges, 0);

        menu.hidden = false;
        events.resize();
        frames.shift()();
        assert.ok(classes.has('is-open-upward'));

        top = 455;
        events.scroll();
        events.scroll();
        events.resize();
        assert.equal(frames.length, 1);
        frames.shift()();
        assert.ok(classes.has('is-open-downward'));
        assert.ok(!classes.has('is-open-upward'));
        assert.equal(menu.hidden, false);

        globalThis.window.innerHeight = 600;
        events.resize();
        frames.shift()();
        assert.ok(classes.has('is-open-upward'));

        visible = false;
        const previousMeasurements = measurements;
        events.scroll();
        frames.shift()();
        assert.equal(measurements, previousMeasurements);

        menu.hidden = true;
        visible = true;
        top = 100;
        events.scroll();
        assert.equal(frames.length, 0);
        assert.equal(measurements, previousMeasurements);
        assert.equal(menu.style.cssText, '');
        assert.equal(hiddenChanges, 2);
    } finally {
        Object.assign(globalThis, originals);
    }
});

test('打开的菜单按滚动容器可用宽度定位，排除边框与滚动条', t => {
    const { wrapper, trigger, menu } = createSelectFixture(t);
    wrapper.parentElement = {
        handlers: {},
        clientLeft: 1, clientTop: 1, clientWidth: 248, clientHeight: 588,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 260, bottom: 600 })
    };
    globalThis.window.getComputedStyle = () => ({ overflowY: 'auto' });
    trigger.emit('click');
    assert.equal(menu.hidden, false);
    assert.equal(menu.style.width, '232px');
    assert.equal(menu.style.left, '-11px');
    assert.equal(menu.style.maxHeight, '272px');
});

test('横屏筛选菜单向上展开时为夹层的粘性标题和关闭按钮留出空间', t => {
    const { wrapper, trigger, menu } = createSelectFixture(t);
    const header = { getBoundingClientRect: () => ({ bottom: 72 }) };
    wrapper.parentElement = {
        handlers: {}, clientLeft: 0, clientTop: 0, clientWidth: 628, clientHeight: 350,
        getBoundingClientRect: () => ({ left: 18, top: 10 }),
        matches: selector => selector === '.context-panel',
        querySelector: selector => selector === '.context-panel-heading' ? header : null
    };
    globalThis.window.getComputedStyle = el => el === header ? { position: 'sticky' } : { overflowY: 'auto' };
    trigger.getBoundingClientRect = () => ({ top: 250, bottom: 294, left: 34, right: 620, width: 586 });
    trigger.emit('click');
    assert.ok(wrapper.classList.contains('is-open-upward'));
    assert.equal(menu.style.maxHeight, '170px');
});

test('软键盘挤压可视区时，上拉菜单与编辑建议都留在可见纸面内', t => {
    const { wrapper, trigger, menu } = createSelectFixture(t);
    globalThis.window.visualViewport = { width: 224, height: 300, offsetTop: 70, offsetLeft: 25 };
    trigger.getBoundingClientRect = () => ({ top: 288, bottom: 328, left: 120, right: 340, width: 220 });
    trigger.emit('click');
    assert.ok(wrapper.classList.contains('is-open-upward'));
    assert.equal(menu.style.maxHeight, '202px');
    assert.equal(menu.style.width, '208px');
    assert.equal(menu.style.left, '13px');
    wrapper.querySelector = selector => ({
        '[data-editor-autocomplete]': trigger,
        '[data-editor-autocomplete-menu]': menu
    })[selector];
    globalThis.window.visualViewport.height = 560;
    customSelect.updateCustomSelectPlacement(wrapper);
    assert.ok(wrapper.classList.contains('is-open-downward'));
    assert.equal(menu.style.maxHeight, '272px');
});

test('多选的原生值、取消勾选后的键盘位置和滚动位置独立保持，禁用时立即收回', t => {
    const { wrapper, trigger, menu } = createSelectFixture(t);
    const select = wrapper.querySelector('select');
    select.multiple = true;
    select.required = true;
    select.dispatchEvent = event => select.emit(event.type);
    for (const value of ['甲', '乙', '丙']) {
        select.options.push({ value, textContent: value, selected: value !== '乙', disabled: value === '乙' });
    }
    select.options[0].selected = false;
    Object.defineProperty(select, 'selectedOptions', { get: () => select.options.filter(o => o.selected) });
    customSelect.enhanceCustomSelect(select);
    assert.equal(trigger.getAttribute('aria-required'), 'true');
    assert.equal(menu.getAttribute('aria-multiselectable'), 'true');
    trigger.emit('click');
    menu.scrollTop = 60;
    const activeItem = menu.children[1];
    assert.equal(trigger.getAttribute('aria-activedescendant'), menu.children[1].id);
    trigger.emit('keydown', { key: ' ' });
    assert.deepEqual(select.selectedOptions.map(o => o.value), ['丙']);
    assert.equal(menu.children[1], activeItem, '勾选变化不替换已滚到的选项');
    assert.equal(activeItem.getAttribute('aria-selected'), 'false');
    assert.equal(menu.children[3].getAttribute('aria-selected'), 'true');
    assert.equal(menu.scrollTop, 60);
    assert.ok(menu.children[1].classList.contains('is-active'));
    const value = wrapper.dataset.customSelectActiveValue;
    assert.equal(value, '甲');
    trigger.emit('keydown', { key: 'Escape' });
    assert.equal(wrapper.dataset.customSelectActiveValue, undefined);
    wrapper.dataset.customSelectActiveValue = value;
    trigger.emit('click');
    assert.ok(menu.children[1].classList.contains('is-active'));
    trigger.emit('keydown', { key: 'ArrowDown' });
    assert.equal(trigger.getAttribute('aria-activedescendant'), menu.children[3].id);
    select.disabled = true;
    customSelect.enhanceCustomSelect(select);
    assert.equal(menu.hidden, true);
    assert.equal(trigger.disabled, true);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(wrapper.dataset.customSelectActiveValue, undefined);
});
