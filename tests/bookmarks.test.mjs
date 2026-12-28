import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOK, BOOK_STEP, createCoverBody, fittedBook, sampleCover, solveCover } from '../js/book-model.mjs';
import { createPaper, solvePaper } from '../js/paper-model.mjs';
import {
    CHAPTER, MOBILE_TAB, YEAR_TAB, advanceBookmark, bookmarkState, chapterAt, chapterSeat, followChapter, pressAt, solvePress
} from '../js/bookmark-model.mjs';
import { createBookmarkPress, prepareChapterTabs, updateChapterTabs } from '../js/bookmarks.mjs';

test('三种签的固定边不受力，末端同等按压时挠度更大，短按松手继承速度并最终休眠', () => {
    const lengths = [];
    for (const body of [CHAPTER, MOBILE_TAB, YEAR_TAB]) {
        const press = at => solvePress(body, bookmarkState(), { pressure: 1, at });
        const near = press(.2), tip = press(.8);
        lengths.push(tip.length);
        assert.ok(press(0).every(p => !p.angle && !p.velocity));
        assert.ok(tip.at(-1).angle > 8 * near.at(-1).angle);
        assert.ok(tip.every(p => Math.abs(p.angle) <= body.limit));
        const mid = pressAt(tip, 500 * BOOK_STEP);
        assert.equal(mid.angle, tip[1].angle / 2);
        assert.equal(mid.velocity, tip[1].velocity / 2);
        assert.deepEqual(pressAt(tip, -10), tip[0]);
        assert.equal(pressAt(tip, 24000).angle, tip.at(-1).angle);
        const release = solvePress(body, mid);
        assert.deepEqual(release[0], mid);
        assert.ok(release.some(p => p.angle < 0));
        assert.deepEqual(release.at(-1), { angle: 0, velocity: 0, quiet: 3 });
        const clamped = bookmarkState();
        for (let i = 0; i < 80; i++) advanceBookmark(body, clamped, { pressure: 1, contact: 1 });
        assert.ok(clamped.angle < tip.at(-1).angle / 2);
        assert.equal(clamped.quiet, 3);
    }
    assert.ok(lengths[0] > lengths[1] && lengths[1] > lengths[2]);
});

const names = ['preface', 'ledger', 'archive'];
test('每枚章节签始终留在原纸缝，翻过后从前板量高度，夹层不跟随详情页高亮', () => {
    for (const sheets of [5, 151, 10000]) {
        const material = fittedBook({ ...BOOK, sheets, chapters: { preface: 1, ledger: 2, archive: 3 } });
        const spine = makeSpine();
        for (const position of [0, 1, 2, 3, sheets - 1, 2, 1]) {
            const route = { name: ['cover', ...names][position] ?? 'entry' };
            updateChapterTabs(spine, route, position, material);
            for (const [index, name] of names.entries()) {
                const page = index + 1;
                const seat = chapterSeat(name, position, 1, material);
                assert.equal(seat.left, page < position);
                assert.equal(seat.z, material.paper * (seat.left ? page : sheets - page));
                assert.equal(spine.links[index].flags.has('chapter-tab-left'), seat.left);
                if (route.name === 'entry') assert.equal(spine.links[index]['aria-current'], name === 'ledger' ? 'page' : 'false');
            }
        }
    }
});

test('带签纸叠正反跨过装订线时布面随角度换边，手持和落页都清理临时变换', () => {
    const material = { ...BOOK, sheets: 120, chapters: { preface: 1, ledger: 2, archive: 3 } };
    for (const [from, to] of [[1, 92], [92, 1]]) {
        const spine = makeSpine();
        const motion = prepareChapterTabs(spine, from, to, false, material);
        const track = solvePaper(createPaper({ material, from, to, backwards: from > to }));
        for (const sample of [{ angle: 0, velocity: 0 }, { angle: Math.PI / 2, velocity: 1 }]) {
            motion.step(sample);
            motion.paint();
        }
        for (const link of spine.links) assert.match(link.style.transform, /scaleX\(0\)/);
        const animations = [];
        motion.join(track, {}, animations);
        for (const [i, link] of spine.links.entries()) {
            const keys = animations.find(a => a.owner === link).frames;
            const values = keys.map(k => Number(k.transform.match(/scaleX\(([^)]+)\)/)[1]));
            assert.equal(values[0], from === 1 ? 1 : -1);
            assert.equal(values.at(-1), -values[0]);
            const poses = followChapter(names[i], { from, to, track, material });
            assert.equal(poses[0].height, chapterSeat(names[i], from, 1, material).z);
            assert.ok(Math.abs(poses.at(-1).height - chapterSeat(names[i], to, 1, material).z) < 1e-12);
            let right = 1;
            for (const { turn, offset } of poses) {
                while (keys[right].offset < offset) right++;
                const a = keys[right - 1], b = keys[right];
                const t = (offset - a.offset) / (b.offset - a.offset);
                const projected = values[right - 1] * (1 - t) + values[right] * t;
                assert.ok(1244 * Math.abs((1 - projected) / 2 - turn) < 1);
            }
        }
        motion.clear();
        for (const link of spine.links) {
            assert.equal(link.style.transform, '');
            assert.equal(link.style.transformOrigin, '');
        }
    }
});

test('翻过某一纸折时露出压印，返回时重新收回。未接触的下一章保持静止', () => {
    const move = (from, to, name) => followChapter(name,
        { from, to, track: solvePaper(createPaper({ from, to, backwards: to < from })) });
    assert.deepEqual(names.map(name => chapterSeat(name, 0).page), [2, 10, 24]);
    for (const [from, to, name] of [[2, 10, 'ledger'], [10, 24, 'archive']]) {
        const forward = move(from, to, name), back = move(to, from, name);
        assert.equal(forward[0].reveal, 0);
        assert.equal(forward.at(-1).reveal, 1);
        assert.equal(back[0].reveal, 1);
        assert.equal(back.at(-1).reveal, 0);
        for (const poses of [forward, back]) {
            assert.ok(poses.some(p => p.reveal > 0 && p.reveal < 1 && Math.abs(p.bend) > .0001));
            assert.ok(poses.every(p => p.height >= 0 && Math.abs(p.bend) <= CHAPTER.limit));
            assert.ok(Math.abs(poses.at(-1).velocity) < .008);
        }
        assert.equal(forward.at(-1).z, (BOOK.sheets - to) * BOOK.paper);
    }
    const next = move(2, 10, 'archive');
    assert.ok(next.every(p => !p.bend && !p.reveal && p.z === next[0].z));
});

test('从最后几张纸合书时，金属缀件和布边不进入后封板，受压根部留在原纸层', () => {
    for (const page of [2, 24, 158]) for (const closing of [false, true]) {
        const track = solveCover(createCoverBody(page), closing, 1180);
        for (const name of names) {
            const path = followChapter(name, { from: closing ? page : 0, to: closing ? 0 : page, track, cover: true });
            assert.ok(path.every(p => p.height >= 0 && p.z === path[0].z
                && p.height - CHAPTER.stud * Math.sin(p.bend) >= 0));
            assert.equal(path.at(closing ? -1 : 0).contact, 1);
        }
    }
});

test('合书折返的布签继承摆角、角速度和夹持点速度，贴住封板时不穿过后板', () => {
    const page = 130;
    const body = createCoverBody(page);
    const start = solveCover(body, true, 1180);
    const first = followChapter('archive', { track: start, from: page, to: 0, cover: true });
    const i = first.findIndex((sample, index) => index > 12 && Math.abs(sample.velocity) > .01 && sample.speed);
    assert.ok(i > 0);
    const phase = (i + .4) / (first.length - 1);
    const initial = chapterAt(first, phase);
    const track = solveCover(body, false, 1180, sampleCover(start, start.duration * phase));
    const resumed = followChapter('archive', { track, from: 0, to: page, cover: true, initial });
    for (const [key, field] of [['bend', 'angle'], ['velocity', 'velocity'], ['speed', 'speed']]) {
        const value = first[i][key] * .6 + first[i + 1][key] * .4;
        assert.ok(Math.abs(initial[field] - value) < 1e-10);
        assert.equal(resumed[0][key], initial[field]);
    }
    assert.ok(Math.abs(resumed[0].height - first[i].height) < .00005);
    assert.ok(resumed.every(p => p.height - CHAPTER.stud * Math.sin(p.bend) >= 0));
    assert.equal(resumed.at(-1).contact, 0);

    const last = solveCover(createCoverBody(158), true, 1180);
    const pressed = followChapter('archive', { track: last, from: 158, to: 0, cover: true });
    const peak = path => Math.max(...path.map(p => Math.abs(p.velocity)));
    assert.ok(peak(pressed) > .001 && peak(pressed) < peak(first) / 8);
    assert.ok(pressed.every(p => p.height >= CHAPTER.stud * Math.sin(p.bend)));
});

function makeSpine() {
    const links = names.map(routeLink => {
        const stamp = { style: {}, animate };
        const contact = { style: {}, animate };
        const cloth = { style: {}, animate };
        const flags = new Set();
        function animate(frames) { return { frames, owner: this }; }
        return {
            dataset: { routeLink }, flags, stamp, contact, cloth, animate,
            setAttribute(key, value) { this[key] = value; },
            style: { setProperty(key, value) { this[key] = value; } },
            classList: { add: key => flags.add(key), remove: key => flags.delete(key),
                toggle: (key, value) => value ? flags.add(key) : flags.delete(key) },
            matches: () => false,
            querySelector: selector => ({ '.chapter-contact': contact, '.chapter-cloth': cloth, '.chapter-icon': stamp })[selector]
        };
    });
    return { links, querySelectorAll: () => links };
}

test('扉页、目录、归档按物理页位揭开。详情和相册按来源高亮，不把布签重新塞进书页', () => {
    const spine = makeSpine();
    for (const [name, position, current, count] of [
        ['cover', 0, null, 0], ['preface', 2, 'preface', 1], ['ledger', 10, 'ledger', 2],
        ['archive', 24, 'archive', 3], ['place', 30, 'archive', 3], ['trip', 41, 'ledger', 3],
        ['entry', 98, 'ledger', 3], ['photos', 145, 'ledger', 3], ['photos', 147, 'archive', 3]
    ]) {
        updateChapterTabs(spine, { name, params: { all: position === 147 } }, position);
        spine.links.forEach((link, i) => {
            assert.equal(link['aria-current'], names[i] === current ? 'page' : 'false');
            assert.equal(link.flags.has('chapter-tab-turned'), i < count);
            assert.equal(link.flags.has('chapter-tab-unturned'), i >= count);
        });
    }
});

test('等待时保持原页遮挡，翻阅时夹缝与压印跟随同一坐标，取消后清除临时状态', () => {
    const spine = makeSpine(), [, ledger, archive] = spine.links;
    const motion = prepareChapterTabs(spine, 2, 10);
    updateChapterTabs(spine, { name: 'ledger' }, 10);
    assert.equal(ledger.cloth.style.translate, '-26px');
    assert.equal(ledger.contact.style.translate, '26px');
    assert.equal(ledger.stamp.style.opacity, 0);
    const animations = [];
    motion.join(solvePaper(createPaper({ from: 2, to: 10 })), {}, animations);
    assert.ok(!animations.some(a => a.owner === archive || a.owner === archive.stamp || a.owner === archive.contact || a.owner === archive.cloth));
    const { frames } = animations.find(a => a.owner === ledger);
    const stampFrames = animations.find(a => a.owner === ledger.stamp).frames;
    const contact = animations.find(a => a.owner === ledger.contact).frames;
    const cloth = animations.find(a => a.owner === ledger.cloth).frames;
    assert.equal(contact.length, frames.length);
    assert.equal(cloth.length, frames.length);
    assert.equal(stampFrames.at(-1).opacity, 1);
    for (const [i, frame] of frames.entries()) {
        assert.equal(frame.offset, stampFrames[i].offset);
        assert.equal(frame.offset, contact[i].offset);
        assert.equal('backgroundPosition' in frame, false);
        const edge = Number.parseFloat(contact[i].translate);
        assert.equal('clipPath' in frame, false);
        assert.equal(frame.offset, cloth[i].offset);
        assert.equal(edge + Number.parseFloat(cloth[i].translate), 0);
        assert.ok(Math.abs(edge - (1 - stampFrames[i].opacity) * 26) < .0001);
    }
    motion.clear();
    motion.clear();
    assert.equal(ledger.contact.style.translate, '');
    assert.equal('backgroundPosition' in ledger.style, false);
    assert.equal(ledger.style.translate, '');
    assert.equal(ledger.cloth.style.translate, '');
    assert.equal('clipPath' in ledger.style, false);
    assert.equal(ledger.stamp.style.opacity, '');
    assert.equal(ledger['aria-current'], 'page');
    assert.ok(spine.links.every(l => !l.flags.has('chapter-tab-moving')));
});

test('滑走、丢失捕获和失焦释放唯一的按压。修饰键、禁用、滚动与减少动态效果不留下动作', t => {
    const previous = globalThis.document;
    globalThis.document = new EventTarget();
    t.after(() => {
        if (previous) globalThis.document = previous;
        else delete globalThis.document;
    });
    let reduced = false;
    const gestures = createBookmarkPress({ mobile: () => false, reduced: () => reduced });
    const log = [];
    const target = Object.assign(new EventTarget(), {
        dataset: { ledgerToggle: 'year' }, isConnected: true,
        closest: selector => selector.includes('.year-bookmark') ? target : null,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 70, height: 44 }),
        animate(frames, options) {
            const animation = { frames, options, currentTime: 25, cancel() { this.cancelled = true; } };
            log.push(animation);
            return animation;
        }
    });
    const down = { type: 'pointerdown', target, pointerId: 1, button: 0, clientX: 35, clientY: 40 };
    const send = (name, props = {}) => document.dispatchEvent(Object.assign(new Event(name), { pointerId: 1, ...props }));
    for (const params of [{ ctrlKey: true }, { shiftKey: true }, { button: 1 }, { isPrimary: false }]) {
        gestures.press({ ...down, ...params });
    }
    target.disabled = true;
    gestures.press(down);
    target.disabled = false;
    assert.equal(log.length, 0);
    for (const type of ['pointercancel', 'pointermove', 'lostpointercapture', 'pointerup']) {
        gestures.press(down);
        const pressed = log.at(-1);
        send('pointerup', { pointerId: 2 });
        assert.ok(!pressed.cancelled);
        send(type, { clientX: 53, clientY: 40 });
        assert.ok(pressed.cancelled);
        assert.equal(log.at(-1).options.fill, 'none');
        assert.equal(log.at(-1).frames[0].transform, pressed.frames[3].transform);
        gestures.stop();
        assert.ok(log.at(-1).cancelled);
    }
    gestures.press(down);
    send('scroll');
    assert.ok(log.at(-1).cancelled);
    gestures.press({ type: 'keydown', target, key: ' ' });
    assert.equal(log.at(-1).options.fill, 'forwards');
    target.dispatchEvent(new Event('blur'));
    assert.ok(log.at(-1).cancelled);
    reduced = true;
    const count = log.length;
    gestures.press(down);
    send('pointerup');
    assert.equal(log.length, count);
});

test('合成器只接收必要采样，逐物理步还原夹缝、布边和铆钉投影', () => {
    let count = 0, total = 0, worst = 0;
    for (const [from, to] of [[2, 10], [10, 2], [2, 158], [158, 2], [24, 10]]) {
        const spine = makeSpine(), animations = [];
        const track = solvePaper(createPaper({ from, to, backwards: to < from }));
        prepareChapterTabs(spine, from, to).join(track, {}, animations);
        for (const [i, link] of spine.links.entries()) {
            const keys = animations.find(a => a.owner === link)?.frames;
            if (!keys) continue;
            const poses = followChapter(names[i], { from, to, track });
            const contact = animations.find(a => a.owner === link.contact)?.frames;
            const cloth = animations.find(a => a.owner === link.cloth)?.frames;
            const crosses = chapterSeat(names[i], from).reveal !== chapterSeat(names[i], to).reveal;
            if (crosses) {
                assert.deepEqual(contact.map(f => f.offset), keys.map(f => f.offset));
                assert.deepEqual(cloth.map(f => f.offset), keys.map(f => f.offset));
                keys.forEach((frame, j) => assert.equal(parseFloat(contact[j].translate) + parseFloat(cloth[j].translate), 0));
            } else {
                assert.equal(contact, undefined);
                assert.equal(cloth, undefined);
            }
            count += keys.length;
            total += poses.length;
            assert.equal(keys[0].offset, 0);
            assert.equal(keys.at(-1).offset, 1);
            let right = 1;
            for (const p of poses) {
                while (keys[right].offset < p.offset) right++;
                const a = keys[right - 1], b = keys[right];
                const t = (p.offset - a.offset) / (b.offset - a.offset);
                const project = read => (1 - t) * read(a) + t * read(b);
                const edge = contact && (1 - t) * parseFloat(contact[right - 1].translate) + t * parseFloat(contact[right].translate);
                const gap = crosses ? Math.abs(edge - 26 * (1 - p.reveal)) : 0;
                const rotation = Math.abs(project(k => parseFloat(k.rotate)) - p.bend) * 126;
                const shift = Math.abs(project(k => parseFloat(k.translate)) + 2 * (1 - p.height / (BOOK.sheets * BOOK.paper)));
                // 位移百分比同时影响横纵坐标，宽 126px、高 50px，纵向份额为横向的两倍。
                worst = Math.max(worst, gap + rotation + Math.hypot(1.26, 1) * shift);
            }
        }
    }
    assert.ok(count < total / 3);
    // 合成前误差 0.06px，另计角度写入 CSS 时四位小数的舍入。
    assert.ok(worst < .067, `布签最大投影偏差 ${worst}px`);
});

test('悬停或键盘聚焦时只遮住二十像素，拖动与松手沿用夹缝和布面相反的位移', () => {
    const spine = makeSpine();
    const link = spine.links[1];
    link.matches = selector => selector === ':hover, :focus-visible';
    const motion = prepareChapterTabs(spine, 2, 10);
    assert.equal(link.contact.style.translate, '20px');
    assert.equal(link.cloth.style.translate, '-20px');
    const paper = createPaper({ from: 2, to: 10 });
    const track = solvePaper(paper);
    const held = track.poses.slice(0, Math.ceil(track.poses.length * .62));
    for (const pose of held) {
        motion.step(pose);
        motion.paint();
        const edge = parseFloat(link.contact.style.translate);
        assert.ok(edge >= 0 && edge <= 20);
        assert.equal(edge + parseFloat(link.cloth.style.translate), 0);
        assert.ok(Math.abs(edge - 20 * (1 - link.stamp.style.opacity)) < .0001);
    }
    const animations = [];
    motion.join(solvePaper(paper, { initial: held.at(-1) }), {}, animations, 0);
    for (const part of [link.contact, link.cloth]) {
        const keys = animations.find(a => a.owner === part).frames;
        assert.equal(keys[0].translate, part.style.translate);
        assert.equal(keys.at(-1).translate, '0px');
    }
    motion.clear();
    for (const part of [link.contact, link.cloth, link]) assert.equal(part.style.translate, '');
});
