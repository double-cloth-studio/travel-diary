// 标题单独成行，媒体行保留原始索引，查看器与滚动窗口共用同一份顺序。
export function buildPhotoSleeveRows(media, columns, grouped) {
    const rows = [];
    let start = 0;
    while (start < media.length) {
        if (grouped && (start === 0 || media[start].recordId !== media[start - 1].recordId)) {
            rows.push({ start, end: start, heading: true });
        }
        let end = start + 1;
        while (end < media.length && end - start < columns
            && (!grouped || media[end].recordId === media[start].recordId)) end++;
        rows.push({ start, end, heading: false });
        start = end;
    }
    return rows;
}

// 同一相册的筛选共用媒体对象。关闭相册后，标题尺寸随媒体对象一起释放。
const measuredHeadings = new WeakMap();

export function mountVirtualPhotoSleeve(sleeve, { media, grouped, renderItem, renderHeading, mountMedia, releaseMedia }) {
    const content = document.createElement('div');
    content.className = 'photo-sleeve-virtual-content';
    sleeve.append(content);
    const mounted = new Map();
    let mounting = [];
    let rows = [];
    let columns = 0;
    let width = 0;
    let needsLayout = true;
    let measuredLayout;
    let frame;
    let disposed = false;
    let windowFrom = Infinity;
    let windowTo = -Infinity;
    let previousView;
    let headerHeight = 0;
    let displayFrame;
    let displayTimer;
    let lastScrollPosition;
    let displayAfter = 0;
    let displayUntil = 0;
    let scrollDirection = 0;
    const displayWaiters = new Map();

    function flushDisplay() {
        displayFrame = undefined;
        displayTimer = undefined;
        // 已到达的缓存通常很快就能解码。给同批后续图片留 4 毫秒，不必每两张再等一帧。
        displayUntil = performance.now() + 4;
        for (const resolve of displayWaiters.values()) resolve();
        displayWaiters.clear();
    }

    function scheduleDisplay() {
        if (displayFrame !== undefined || displayTimer !== undefined || !displayWaiters.size) return;
        const delay = displayAfter - performance.now();
        if (delay > 0) displayTimer = setTimeout(() => {
            displayTimer = undefined;
            scheduleDisplay();
        }, delay);
        else displayFrame = requestAnimationFrame(flushDisplay);
    }

    function waitForDisplayFrame(image) {
        if (disposed || (!image && performance.now() < displayUntil)) return Promise.resolve();
        // 共用的两项解码队列按帧放行；快速掠过时先等待短暂空隙再处理当前窗口。
        return new Promise(resolve => {
            // 首次挂载按图片登记，可随虚拟行提前释放。解码队列的等待各自独立。
            displayWaiters.set(image ?? resolve, resolve);
            scheduleDisplay();
        });
    }

    function handleScroll(event) {
        // 左页筛选和查看器的滚动不阻塞右页附件；手机由文档滚动。
        if (event.target !== document && !event.target.contains?.(sleeve)) return;
        const position = event.target === document ? window.scrollY : event.target.scrollTop;
        const now = performance.now();
        const delta = Math.abs(position - lastScrollPosition);
        if (delta >= 80) {
            // 高速掠过时仍更新行窗口，仅将预读和纹理上传推迟到最后一次快速滚动后的短暂空隙。
            scrollDirection = Math.sign(position - lastScrollPosition);
            displayAfter = now + 100;
            displayUntil = 0;
            cancelAnimationFrame(displayFrame);
            displayFrame = undefined;
            clearTimeout(displayTimer);
            displayTimer = undefined;
            scheduleDisplay();
        }
        lastScrollPosition = position;
        scheduleUpdate();
    }

    function handleScrollEnd(event) {
        if (event.target !== document && !event.target.contains?.(sleeve)) return;
        // 浏览器已确认滚动结束，无需继续等满 100 毫秒。没有该事件时保留原有定时器。
        displayAfter = 0;
        clearTimeout(displayTimer);
        displayTimer = undefined;
        scheduleDisplay();
    }

    function createRow(row) {
        const node = document.createElement('div');
        node.className = 'photo-sleeve-virtual-row';
        node.innerHTML = row.heading ? renderHeading(media[row.start], row.start)
            : media.slice(row.start, row.end).map((item, offset) => renderItem(item, row.start + offset)).join('');
        return node;
    }

    function mountRow(index) {
        if (mounted.has(index)) return mounted.get(index);
        const row = rows[index];
        const node = createRow(row);
        node.dataset.virtualRow = String(index);
        node.style.top = `${row.top}px`;
        const following = [...content.children].find(child => Number(child.dataset.virtualRow) > index);
        content.insertBefore(node, following || null);
        mounted.set(index, node);
        mounting.push(...node.querySelectorAll('img'));
        return node;
    }

    function removeRow(index, node) {
        node.querySelectorAll('img').forEach(image => {
            displayWaiters.get(image)?.();
            displayWaiters.delete(image);
            releaseMedia(image);
        });
        node.remove();
        mounted.delete(index);
    }

    function layout(resized) {
        const style = getComputedStyle(sleeve);
        const measuredWidth = style.width;
        const nextColumns = style.gridTemplateColumns.split(' ').filter(Boolean).length || 1;
        const gap = parseFloat(style.rowGap) || 0;
        // 手机地址栏、软键盘改变可见高度时只更新窗口和焦点，保留全部行的实测位置。
        if (!resized && measuredLayout && measuredLayout.width === measuredWidth
            && measuredLayout.gap === gap && columns === nextColumns) return;
        if (columns !== nextColumns) {
            for (const [index, node] of mounted) removeRow(index, node);
            columns = nextColumns;
        }
        content.style.setProperty('--photo-columns', columns);
        const reuseHeadings = !rows.length && document.fonts?.status === 'loaded';
        rows = buildPhotoSleeveRows(media, columns, grouped);
        // 一次批量测量当前列宽下的按钮和各组标题，长标题换行也参与总高度。
        const probe = document.createElement('div');
        probe.className = 'photo-sleeve-virtual-probe';
        const sample = createRow({ start: 0, end: 1, heading: false });
        // 只在同宽、同为首行或同为普通标题时复用。字体加载和换列仍按新纸面实测。
        const pending = rows.filter(row => {
            if (!row.heading) return false;
            const saved = reuseHeadings && measuredHeadings.get(media[row.start]);
            if (!saved || saved.width !== measuredWidth || saved.first !== (row.start === 0)) return true;
            row.height = saved.height;
            return false;
        });
        const headings = pending.map(createRow);
        probe.append(sample, ...headings);
        content.append(probe);
        // 纸页动画可能缩放祖先元素，使用未经过变换的布局高度计算滚动范围。
        const itemHeight = parseFloat(getComputedStyle(sample).height);
        const fontsReady = document.fonts?.status === 'loaded';
        pending.forEach((row, index) => {
            row.height = parseFloat(getComputedStyle(headings[index]).height);
            if (fontsReady) measuredHeadings.set(media[row.start], {
                width: measuredWidth, first: row.start === 0, height: row.height
            });
        });
        probe.remove();
        let top = 0;
        for (const row of rows) {
            row.top = top;
            if (!row.heading) row.height = itemHeight;
            top += row.height + gap;
        }
        for (const [index, node] of mounted) node.style.top = `${rows[index].top}px`;
        content.style.height = `${Math.max(0, top - gap)}px`;
        measuredLayout = { width: measuredWidth, gap };
    }

    function update() {
        frame = undefined;
        if (disposed || !sleeve.isConnected) return;
        const nextWidth = sleeve.clientWidth;
        if (!nextWidth) return;
        // 桌面右页独立滚动，手机纸页 display: contents 时由窗口滚动。
        const page = sleeve.closest('.paper-page');
        const pageBounds = page?.getBoundingClientRect();
        const clipped = pageBounds?.height > 0 && /(auto|scroll)/.test(getComputedStyle(page).overflowY);
        const changedContainer = previousView && clipped !== previousView.clipped;
        const resized = nextWidth !== width || changedContainer;
        if (needsLayout || resized) {
            headerHeight = clipped ? 0 : parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
        }
        // 桌面上、下两道纸边等宽，不在可滚动的相册窗口内。
        const trim = clipped ? page.clientTop || 0 : 0;
        const top = clipped ? Math.max(0, pageBounds.top + trim) : headerHeight;
        const bottom = clipped ? Math.min(innerHeight, pageBounds.bottom - trim) : innerHeight;
        let contentTop = content.getBoundingClientRect().top;
        if (needsLayout || resized) {
            windowFrom = Infinity;
            windowTo = -Infinity;
            width = nextWidth;
            needsLayout = false;
            // 换列或切换滚动容器后，新容器的 scrollTop 无法反映原来的阅读位置。
            const shrank = previousView && bottom - top < previousView.to - previousView.from - 1;
            const old = resized || shrank ? previousView : null;
            const offset = old ? old.from : top - contentTop;
            const visibleRow = offset > 0 ? rows[findRow(offset)] : null;
            const focusIndex = Number(document.activeElement?.closest('.photo-sleeve-button')?.dataset.mediaIndex);
            const restoreFocus = Number.isInteger(focusIndex) && content.contains(document.activeElement);
            const oldFocus = old && restoreFocus && rows[findMediaRow(focusIndex)];
            const wasVisible = oldFocus && oldFocus.top < old.to && oldFocus.top + oldFocus.height > old.from;
            layout(resized);
            contentTop = content.getBoundingClientRect().top;
            const focused = restoreFocus ? findMediaRow(focusIndex) : -1;
            // 只让原来可见的焦点居中。主动滚离的照片仍保留焦点，不抢回视口。
            let delta = 0;
            if (wasVisible && focused >= 0) {
                const row = rows[focused];
                const rowTop = contentTop + row.top;
                if (resized || rowTop < top || rowTop + row.height > bottom) {
                    delta = rowTop + row.height / 2 - (top + bottom) / 2;
                }
            } else if (visibleRow) {
                const index = findMediaRow(visibleRow.start);
                const anchor = rows[visibleRow.heading ? index - 1 : index];
                if (anchor) delta = contentTop - top + anchor.top + Math.min(offset - visibleRow.top, anchor.height);
            } else if (changedContainer && offset <= 0) {
                // 相册开头没有可用的行锚点，清除另一滚动容器残留的深滚动位置。
                delta = -(clipped ? page.scrollTop : window.scrollY);
            }
            if (Math.abs(delta) >= 1) {
                if (clipped) page.scrollTop += delta;
                else window.scrollBy({ top: delta, behavior: 'instant' });
                contentTop = content.getBoundingClientRect().top;
            }
            if (focused >= 0) {
                mountRow(focused).querySelector(`[data-media-index="${focusIndex}"]`).focus({ preventScroll: true });
            }
        }
        const viewport = Math.max(300, bottom - top);
        const visibleFrom = top - contentTop;
        const visibleTo = bottom - contentTop;
        previousView = { from: visibleFrom, to: visibleTo, clipped };
        // 手机惯性滑动时，把原有的四屏缓冲向前移一屏多，反向仍留相框。桌面和慢滑保持对称。
        const direction = !clipped && displayAfter > performance.now() ? scrollDirection : 0;
        const overscan = viewport * 2;
        if (visibleFrom >= windowFrom + (direction < 0 ? overscan : viewport / 2)
            && visibleTo <= windowTo - (direction > 0 ? overscan : viewport / 2)) return;
        const lead = direction * viewport * 1.25;
        const from = visibleFrom - overscan + lead;
        const to = visibleTo + overscan + lead;
        windowFrom = from;
        windowTo = to;
        const needed = new Set();
        for (let index = findRow(from); index < rows.length && rows[index].top <= to; index++) {
            needed.add(index);
            mountRow(index);
        }
        for (const [index, node] of mounted) {
            if (!needed.has(index) && !node.contains(document.activeElement)) removeRow(index, node);
        }
        // 先完成所有行的增删，再启动观察与预读，避免每插入一行便触发布局。
        flushMedia();
    }

    function flushMedia() {
        const images = mounting;
        mounting = [];
        images.forEach(image => mountMedia(image, waitForDisplayFrame));
    }

    function findRow(offset) {
        let low = 0;
        let high = rows.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (rows[middle].top + rows[middle].height < offset) low = middle + 1;
            else high = middle;
        }
        return low;
    }

    // 分组标题的 end 等于首个附件的索引，第一个 end 更大的行才包含该附件。
    function findMediaRow(index) {
        let low = 0;
        let high = rows.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (rows[middle].end <= index) low = middle + 1;
            else high = middle;
        }
        return low;
    }

    function scheduleUpdate() {
        if (!disposed && frame === undefined) frame = requestAnimationFrame(update);
    }

    function invalidateLayout() {
        needsLayout = true;
        scheduleUpdate();
    }

    function invalidateFonts() {
        measuredLayout = undefined;
        invalidateLayout();
    }

    function mediaButton(index) {
        if (disposed || !sleeve.isConnected || !rows.length
            || !Number.isInteger(index) || index < 0 || index >= media.length) return null;
        const node = mountRow(findMediaRow(index));
        flushMedia();
        return node.querySelector(`[data-media-index="${index}"]`);
    }

    function handleKeydown(event) {
        if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
        const button = event.target.closest('.photo-sleeve-button');
        if (!button) return;
        const next = Number(button.dataset.mediaIndex) + (event.shiftKey ? -1 : 1);
        const target = mediaButton(next);
        if (!target) return;
        event.preventDefault();
        target.focus();
        scheduleUpdate();
    }

    addEventListener('scroll', handleScroll, { capture: true, passive: true });
    addEventListener('scrollend', handleScrollEnd, true);
    addEventListener('resize', invalidateLayout);
    sleeve.addEventListener('keydown', handleKeydown);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleUpdate) : null;
    observer?.observe(sleeve);
    document.fonts?.addEventListener('loadingdone', invalidateFonts);
    // 首次测量时字体已就绪，无需紧接着再排一次全部标题。迟到字形由 loadingdone 处理。
    if (document.fonts?.status === 'loading') document.fonts.ready.then(invalidateFonts);
    update();
    function dispose() {
        disposed = true;
        cancelAnimationFrame(frame);
        observer?.disconnect();
        removeEventListener('scroll', handleScroll, true);
        removeEventListener('scrollend', handleScrollEnd, true);
        cancelAnimationFrame(displayFrame);
        clearTimeout(displayTimer);
        flushDisplay();
        removeEventListener('resize', invalidateLayout);
        document.fonts?.removeEventListener('loadingdone', invalidateFonts);
        sleeve.removeEventListener('keydown', handleKeydown);
        for (const [index, node] of mounted) removeRow(index, node);
    }
    // 折返后滚动位置已恢复，首帧不必等待浏览器派发 scroll。
    function refresh() {
        cancelAnimationFrame(frame);
        update();
    }
    return { media, mediaButton, refresh, dispose };
}
