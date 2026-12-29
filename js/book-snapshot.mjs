// 只在准备翻动时测量真实页面。裁掉不可见部分后再复制纸带，完成后由过渡层一起释放。
const PAGE_TURN_ASSET_WAIT_MS = 2000;
const INNER_PAGE_WAIT_MS = 240;

// 横向位置不能被 cloneNode 复制。等整组纸带挂载后再写入，避免逐条纸带触发布局。
export function restoreYearBookmarks(scope, yearBookmarksScrollLeft) {
    if (!yearBookmarksScrollLeft) return;
    scope.querySelectorAll('.year-bookmarks').forEach(yearBookmarks => {
        yearBookmarks.scrollLeft = yearBookmarksScrollLeft;
    });
}

// 标题、正文和年份按钮都按显示顺序排列，按可见边界二分查找。
export function findStackBoundary(items, matches) {
    let start = 0;
    let end = items.length;
    while (start < end) {
        const middle = (start + end) >>> 1;
        if (matches(items[middle].getBoundingClientRect())) end = middle;
        else start = middle + 1;
    }
    return start;
}

function cloneTransitionStack(stack, top, bottom, attachments) {
    const items = stack.children;
    const first = findStackBoundary(items, rect => rect.bottom >= top);
    const after = findStackBoundary(items, rect => rect.top > bottom);
    const copy = stack.cloneNode(false);
    const reserve = (start, end) => {
        if (start >= end) return;
        const head = items[start];
        const tail = items[end - 1];
        // 两端的真实坐标包含行间距和折叠后的段落间距。保留分组相邻选择器及首尾外边距。
        const height = tail.getBoundingClientRect().bottom - head.getBoundingClientRect().top;
        const spacer = head.cloneNode(false);
        if (!head.classList.contains('ledger-year-group')) spacer.className = '';
        Object.assign(spacer.style, {
            display: 'block', height: `${height}px`, minHeight: `${height}px`, boxSizing: 'border-box',
            marginTop: getComputedStyle(head).marginTop, marginBottom: getComputedStyle(tail).marginBottom,
            visibility: 'hidden'
        });
        copy.appendChild(spacer);
    };
    reserve(0, first);
    for (let index = first; index < after; index += 1) {
        const item = items[index];
        const card = item.firstElementChild;
        if (attachments && card?.classList?.contains('clipped-date')) {
            const bounds = card.getBoundingClientRect();
            const { clips, left, top, height } = attachments;
            clips.push({ x: bounds.left - left, y: bounds.top - top, height, wire: card.firstElementChild.offsetWidth });
        }
        // 有序列表的每一项都保留 Markdown 给出的 value，裁去前文不影响编号。
        copy.appendChild(item.matches('.ledger-year-group, .ledger-year-entries, ul, ol')
            ? cloneTransitionStack(item, top, bottom, attachments) : item.cloneNode(true));
    }
    reserve(after, items.length);
    return copy;
}

// 屏外年份只保留宽度。左右各多留一枚按钮，保留边缘阴影和「全部」旁的分隔线。
export function cloneTransitionYears(group) {
    const bar = group.parentElement;
    const buttons = group.children;
    if (!buttons.length || bar.scrollWidth <= bar.clientWidth) return;
    const { left, right } = bar.getBoundingClientRect();
    const first = Math.max(0, findStackBoundary(buttons, rect => rect.right >= left) - 1);
    const end = Math.min(buttons.length, findStackBoundary(buttons, rect => rect.left > right) + 1);
    if (first >= end || (!first && end === buttons.length)) return;

    const copy = group.cloneNode(false);
    // 原组横向溢出时本就在单行，裁剪后仍保持横向滚动的宽度。
    Object.assign(copy.style, { flexWrap: 'nowrap', maxWidth: 'none' });
    for (let i = first; i < end; i += 1) copy.appendChild(buttons[i].cloneNode(true));
    const bounds = index => buttons[index].getBoundingClientRect();
    if (first) copy.firstElementChild.style.marginInlineStart = `${bounds(first).left - bounds(0).left}px`;
    if (end < buttons.length) copy.lastElementChild.style.marginInlineEnd = `${bounds(buttons.length - 1).right - bounds(end - 1).right}px`;
    return copy;
}

// 相纸已冻结为独立的绝对定位单元。裁剪边界引用原始旋转后的矩形，两端另给阴影留余量。
// 元数据只跟随活动快照。读不到边界时沿用整组相纸，不能因外层复制遗漏图片。
const photoBands = new WeakMap();

export function createPaperSampler(page) {
    const groups = page.querySelectorAll('.photo-sleeve');
    const isolate = page.querySelectorAll('[id]').length > 0;
    const template = groups.length ? page.cloneNode(true) : page;
    const photos = Array.from(groups, group => Array.from(group.children, item => ({
        item, bounds: photoBands.get(item)
    })));
    if (groups.length) template.querySelectorAll('.photo-sleeve').forEach(group => group.replaceChildren());
    return (left, width) => {
        const copy = template.cloneNode(true);
        if (photos.length) copy.querySelectorAll('.photo-sleeve').forEach((group, i) => {
            for (const { item, bounds } of photos[i]) {
                if (!bounds || bounds.left < left + width && bounds.right > left) group.appendChild(item.cloneNode(true));
            }
        });
        return isolate ? isolateTransitionIds(copy) : copy;
    };
}

// 先裁掉屏外内容并冻结可见媒体，再复制条带，避免为每条纸带创建视频解码器。
export function cloneTransitionContent(node, viewport, attachments, omit = []) {
    const replacements = new Map();
    const branches = new Set();
    const replace = (source, copy) => {
        replacements.set(source, copy);
        for (let parent = source.parentNode; parent && parent !== node; parent = parent.parentNode) {
            if (branches.has(parent)) break;
            branches.add(parent);
        }
        branches.add(node);
    };
    for (const part of omit) replace(part, null);
    node.querySelectorAll('.year-bookmark-buttons').forEach(group => {
        const copy = cloneTransitionYears(group);
        if (copy) replace(group, copy);
    });
    const top = viewport.top - 24;
    const bottom = viewport.bottom + 24;
    node.querySelectorAll('.timeline-list, .place-records:not(.entry-photos-page), .entry-book-article .markdown-content, .archive-country-list').forEach(stack => {
        replace(stack, cloneTransitionStack(stack, top, bottom, attachments));
    });
    // 首尾控制区在深滚动时可能完全离开视口。保留相邻样式与原有高度，纸带里不再重复排版。
    if (attachments) node.querySelectorAll('.entry-neighbors, .entry-running-head, .entry-book-heading, .entry-book-toolbar, '
        + '.preface-tool-section, .index-filter-section, .index-dashboard, .ledger-catalog-tools, '
        + '.ledger-page > .page-head, .archive-page > .page-head, .archive-media-section').forEach(part => {
        const rect = part.getBoundingClientRect();
        if (!rect.height || rect.bottom >= top && rect.top <= bottom) return;
        const copy = part.cloneNode(false);
        const height = `${rect.height}px`;
        Object.assign(copy.style, { visibility: 'hidden', height, minHeight: height, boxSizing: 'border-box' });
        replace(part, copy);
    });
    // 选择框的可见值由按钮绘制，屏外原生选项与收起的菜单不参与纸面排版。
    node.querySelectorAll('.custom-select-native, .custom-select-menu[hidden]').forEach(menu => replace(menu, null));
    const photoBounds = new Map();
    node.querySelectorAll('.photo-sleeve-button').forEach(row => {
        const rect = row.getBoundingClientRect();
        photoBounds.set(row, rect);
        if (!rect.height || rect.bottom < top || rect.top > bottom) replace(row, null);
    });
    node.querySelectorAll('.photo-sleeve-button img, .photo-sleeve-button video, [data-profile-picture-image]').forEach(media => {
        if (replacements.has(media.closest('.photo-sleeve-button'))) return;
        replace(media, createTransitionMediaImage(media));
    });
    const clone = source => {
        if (replacements.has(source)) return replacements.get(source);
        if (!branches.has(source)) return source.cloneNode(true);
        const copy = source.cloneNode(false);
        source.childNodes.forEach(child => {
            const childCopy = clone(child);
            if (childCopy) copy.appendChild(childCopy);
        });
        return copy;
    };
    // 附件网格固定为原尺寸，只复制可见子项；屏外几百项不再进入每条纸带。
    node.querySelectorAll('.photo-sleeve').forEach(sleeve => {
        const bounds = sleeve.getBoundingClientRect();
        const children = Array.from(sleeve.children, child => ({ child, rect: photoBounds.get(child) || child.getBoundingClientRect() }));
        const copy = sleeve.cloneNode(false);
        Object.assign(copy.style, { display: 'block', position: 'relative',
            width: `${bounds.width}px`, height: `${bounds.height}px`, boxSizing: 'border-box',
            margin: getComputedStyle(sleeve).margin });
        children.forEach(({ child, rect }) => {
            if (!rect.height || rect.bottom < top || rect.top > bottom) return;
            const style = getComputedStyle(child);
            const width = parseFloat(style.width) || child.offsetWidth;
            const height = parseFloat(style.height) || child.offsetHeight;
            const item = clone(child);
            Object.assign(item.style, { position: 'absolute', margin: '0', width: `${width}px`, height: `${height}px`,
                left: `${rect.left + rect.width / 2 - width / 2 - bounds.left - sleeve.clientLeft}px`,
                top: `${rect.top + rect.height / 2 - height / 2 - bounds.top - sleeve.clientTop}px`,
                transform: style.transform, padding: style.padding, borderTop: style.borderTop });
            if (attachments && Number.isFinite(rect.left + rect.right + attachments.left)) {
                photoBands.set(item, { left: rect.left - attachments.left - 18, right: rect.right - attachments.left + 18 });
            }
            copy.appendChild(item);
        });
        replace(sleeve, copy);
    });
    return clone(node);
}

export function createTransitionMediaImage(media) {
    const image = document.createElement('img');
    image.alt = '';
    image.hidden = Boolean(media.hidden);
    // 只给已裁小的本地静帧使用同步解码，避免平面旧页和纸带交接时先露出空白相框。
    image.decoding = 'sync';
    image.style.visibility = 'hidden';
    const sourceWidth = media.videoWidth || media.naturalWidth;
    const sourceHeight = media.videoHeight || media.naturalHeight;
    const rect = media.getBoundingClientRect();
    if (!sourceWidth || !sourceHeight || !rect.width || !rect.height) return image;
    const canvas = document.createElement('canvas');
    // 缩略图只需覆盖当前显示尺寸，限制纹理大小，避免各条带重复绘制原始大图。
    const scale = Math.min(window.devicePixelRatio || 1, 2, 512 / Math.max(rect.width, rect.height));
    canvas.width = Math.max(1, Math.round(rect.width * scale));
    canvas.height = Math.max(1, Math.round(rect.height * scale));
    try {
        // 翻页只绘制一次就同步读回。相册预览已是 JPEG，沿用该格式以缩短编码等待。
        const context = canvas.getContext('2d', { willReadFrequently: true });
        const ratio = Math.max(canvas.width / sourceWidth, canvas.height / sourceHeight);
        const width = sourceWidth * ratio;
        const height = sourceHeight * ratio;
        context.drawImage(media, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
        image.src = media.matches?.('.photo-sleeve-button img')
            ? canvas.toDataURL('image/jpeg', .88)
            : canvas.toDataURL('image/webp', .8);
        image.style.visibility = '';
    } catch {
        // 媒体未解码或画布被跨源资源污染时保留纸面占位，不阻断导航。
    }
    return image;
}

let transitionPathSequence = 0;

// 扉页环形印字使用 SVG 局部路径。每次复制都重新配对，原页卸载后纸带仍能独立绘制。
export function isolateTransitionIds(clone) {
    clone.removeAttribute('id');
    const paths = new Map();
    clone.querySelectorAll('textPath[href^="#"]').forEach(text => {
        const reference = text.getAttribute('href').slice(1);
        if (!paths.has(reference)) paths.set(reference, `turn-path-${++transitionPathSequence}`);
        text.setAttribute('href', `#${paths.get(reference)}`);
    });
    clone.querySelectorAll('[id]').forEach(element => {
        if (paths.has(element.id)) element.id = paths.get(element.id);
        else element.removeAttribute('id');
    });
    return clone;
}

export function prepareTransitionClone(node, className, options = {}) {
    const { viewport = { top: 0, bottom: window.innerHeight }, attachments, omit } = options;
    const clone = isolateTransitionIds(cloneTransitionContent(node, viewport, attachments, omit));
    clone.querySelectorAll('[data-action]').forEach(element => element.removeAttribute('data-action'));
    clone.querySelectorAll('[tabindex]').forEach(element => element.removeAttribute('tabindex'));
    clone.classList.add(className);
    clone.setAttribute('aria-hidden', 'true');
    clone.inert = true;
    return clone;
}

export function createTransitionBook(spread, mobile) {
    const source = spread.parentElement;
    // 这些表面已由书壳独立绘制，复制时直接跳过，防止内衬再次包含封扣。
    const omit = source.querySelectorAll('.closed-book-cover, .closed-book-depth, .book-open-fastener');
    const clone = prepareTransitionClone(source, 'book-transition-book', { omit });
    if (mobile) freezeMobilePaperBackground(clone.querySelector('.page-spread'), spread.getBoundingClientRect().top);
    if (mobile) return { source, clone };

    // 封板内衬只显示左页，平放的纸芯只显示右页。复制空书壳保留两列尺寸，
    // 两页各自只用一份内容，印章路径、媒体快照和滚动槽不再重复。
    const left = clone.querySelector('.paper-page-left');
    const right = clone.querySelector('.paper-page-right');
    const blankRight = right.cloneNode(false);
    left.replaceWith(left.cloneNode(false));
    right.replaceWith(blankRight);
    const lining = clone.cloneNode(true);
    lining.querySelector('.paper-page-left').replaceWith(left);
    blankRight.replaceWith(right);
    return { source, clone, lining };
}

export function freezeMobilePaperBackground(snapshot, top) {
    if (!snapshot || !getComputedStyle(document.body).getPropertyValue?.('--mobile-paper-backdrop')) return;
    // 变换后的纸带会把固定背景放大到整篇正文。按原视口尺寸和滚动位置把衬底贴进副本。
    const paper = getComputedStyle(document.body, '::after');
    const layer = document.createElement('div');
    layer.className = 'mobile-page-paper';
    Object.assign(layer.style, {
        top: `${-(top ?? 0)}px`, height: paper.height,
        background: paper.background, backgroundBlendMode: paper.backgroundBlendMode
    });
    snapshot.append(layer);
}

export function cloneTurningPage(page, clips) {
    const rect = page.getBoundingClientRect();
    const attachments = clips && { clips, left: rect.left, top: rect.top, height: rect.height };
    const clone = prepareTransitionClone(page, 'book-page-copy', { viewport: rect, attachments });
    // 固定纸面与内边距，避免切换路由后旧页套用新章节的样式。
    const style = getComputedStyle(page);
    clone.style.background = style.background;
    clone.style.backgroundBlendMode = style.backgroundBlendMode;
    clone.style.padding = style.padding;
    return clone;
}

export function captureMobilePage(spread, bounds, top, clips) {
    const attachments = clips && { clips, left: bounds.left, top, height: window.innerHeight - top };
    const snapshot = prepareTransitionClone(spread, 'mobile-page-snapshot', { attachments });
    // 副本隐藏横向滚动条时也要保留它占用的高度，否则整栏记录会在起翻时上跳。
    const years = snapshot.querySelector('.year-bookmarks');
    if (years) years.style.height = `${spread.querySelector('.year-bookmarks').getBoundingClientRect().height}px`;
    // 固定当前路由的纸面和阅读顺序，尤其是详情页的 display: contents 布局。
    const selector = '.paper-page, .entry-book-index, .entry-book-summary, .entry-book-media, .entry-neighbors, '
        + '.place-page, .place-summary, .place-records, .place-media, .place-neighbors, '
        + '.entry-photos-summary, .entry-photos-page > .journal-label';
    const originals = [spread, ...spread.querySelectorAll(selector)];
    [snapshot, ...snapshot.querySelectorAll(selector)].forEach((node, index) => {
        const style = getComputedStyle(originals[index]);
        // 纸边只占左右两侧，四边不同时 border 简写会读到空字符串。
        for (const property of ['display', 'flexDirection', 'alignItems', 'gap', 'order',
            'padding', 'margin', 'borderWidth', 'borderStyle', 'borderColor', 'borderRadius',
            'background', 'backgroundBlendMode',
            'backgroundAttachment', 'boxShadow', 'minHeight', 'overflow']) {
            node.style[property] = style[property];
        }
    });
    const rect = spread.getBoundingClientRect();
    freezeMobilePaperBackground(snapshot, rect.top);
    snapshot.querySelectorAll('.context-panel').forEach(panel => panel.remove());
    Object.assign(snapshot.style, { width: `${bounds.width}px`, height: `${rect.height}px`, top: `${rect.top - top}px` });
    return snapshot;
}

export function waitForVisibleAssets(pages, onReady, pendingFontStyles, loadPreview, previewWait) {
    const pending = [];
    const previews = [];
    let previewTimer;
    const backgrounds = new Set();
    const collectBackground = style => {
        for (const match of (style.backgroundImage || '').matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
            backgrounds.add(match[1]);
        }
    };
    if (getComputedStyle(document.body).getPropertyValue?.('--mobile-paper-backdrop')) {
        collectBackground(getComputedStyle(document.body, '::after'));
    }
    const visible = new Set();
    new Set(pages).forEach(page => {
        const bounds = page.getBoundingClientRect();
        // 手机详情页使用 display: contents，纸页自身没有矩形，改用视口判断子元素。
        const top = bounds.bottom > bounds.top ? Math.max(0, bounds.top) : 0;
        const bottom = bounds.bottom > bounds.top ? Math.min(window.innerHeight, bounds.bottom) : window.innerHeight;
        collectBackground(getComputedStyle(page));
        page.querySelectorAll('img[src], .photo-sleeve img, [data-profile-picture-image]').forEach(image => {
            if (visible.has(image)) return;
            // 头像加载前保持 hidden，用相框判断可见性，避免漏掉尚无 src 的头像。
            const rect = image.hasAttribute?.('data-profile-picture-image')
                ? image.parentElement.getBoundingClientRect() : image.getBoundingClientRect();
            if (!rect.width || !rect.height || rect.bottom <= top || rect.top >= bottom) return;
            visible.add(image);
        });
    });
    // 先完成几何读取，再触发懒加载。重叠容器里同一图片只准备一次。
    for (const image of visible) {
        const preview = loadPreview(image);
        if (preview && previewWait != null && image.closest?.('.photo-sleeve')) previews.push(preview);
        else if (preview) pending.push(preview);
        else if (image.decode) pending.push(image.decode());
    }
    // 只给可替换的相纸预览留一小段等待时间。慢图沿用纸色占位，真实页面继续原来的加载与重试。
    // 纸面、字体、头像和开合书仍等到就绪，未解码的原图不会直接复制到动画里。
    if (previews.length && !previewWait) {
        // 真实相册处理加载失败和重试。此处只观察任务结束，不让预览影响翻动。
        void Promise.allSettled(previews);
    } else if (previews.length) pending.push(Promise.race([
        Promise.all(previews),
        new Promise(resolve => { previewTimer = setTimeout(resolve, previewWait); })
    ]));
    backgrounds.forEach(src => {
        const image = new Image();
        image.src = src;
        pending.push(image.decode());
    });
    // 样式表到达前的 fonts.ready 只代表系统字体。与图片共用这一次等待和超时。
    if (pendingFontStyles) pending.push(pendingFontStyles.then(() => document.fonts?.ready));
    else if (document.fonts) pending.push(document.fonts.ready);
    if (!pending.length) {
        onReady(true);
        return () => {};
    }
    let finished = false;
    let timer;
    const finish = ready => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearTimeout(previewTimer);
        onReady(ready);
    };
    // 资源失败或过慢时通知调用方选择替代画面，迟到的资源不能再启动一次翻动。
    timer = setTimeout(() => finish(false), previewWait == null ? PAGE_TURN_ASSET_WAIT_MS : INNER_PAGE_WAIT_MS);
    Promise.all(pending).then(() => finish(true), () => finish(false));
    return () => { finished = true; clearTimeout(timer); clearTimeout(previewTimer); };
}
