// 只有独立的静态入口带有此标记。地址参数和本地存储都不能切换数据源。
export const example = globalThis.document?.documentElement?.dataset?.edition === 'example' ? createExample() : null;

export function createExample() {
    const notes = new Map();
    const media = new Map();
    const blobs = new Map();
    let ready;

    async function initialize() {
        const { createExampleDiary } = await import('./example-diary.mjs?v=2.1.168');
        for (const note of createExampleDiary()) {
            notes.set(note.record.desc_md, note);
            for (const path of references(note.record)) media.set(path, 'example/' + path.split('/').at(-1));
        }
    }

    // 保留原记录的文件布局供编辑器使用，只把已登记的示例资源或内存附件交给查看器。
    function references(record) {
        return ['photo', 'video'].flatMap(type =>
            (record[type + 's'] || []).map(name => record[type + '_folder'] + '/' + name));
    }

    function collectMedia() {
        const paths = new Set();
        for (const { record } of notes.values()) {
            for (const path of references(record)) paths.add(path);
        }
        for (const path of media.keys()) {
            if (!paths.has(path)) media.delete(path);
        }
        const live = new Set(media.values());
        for (const url of blobs.keys()) {
            if (live.has(url)) continue;
            URL.revokeObjectURL(url);
            blobs.delete(url);
        }
    }

    function save(prepared, previous, requestId, toBlob) {
        const { record, markdown, uploads } = prepared;
        const original = previous?.desc_md;
        if (previous && !notes.has(original)) throw new Error('这篇示例日记已删除，请重新打开。');
        if (record.desc_md !== original && notes.has(record.desc_md)) throw new Error('正文路径已被占用，请在高级文件设置中更改。');
        const saved = { ...record, record_id: previous?.record_id || 'r-' + requestId };
        if (!previous && Array.from(notes.values()).some(note => note.record.record_id === saved.record_id)) {
            throw new Error('这份草稿已保存，请直接修改对应日记。');
        }

        // targetNames 按来源排列，展示顺序由 prepareRecord 处理，避免拖动后错配附件。
        const changes = new Map();
        for (const [type, source, kind] of [['photo', prepared.sourcePhotos, 'image'], ['video', prepared.sourceVideos, 'video']]) {
            const added = uploads.filter(item => item.kind === kind);
            for (const [index, name] of source.targetNames.entries()) {
                const path = record[type + '_folder'] + '/' + name;
                const oldName = source.names[index];
                const folder = previous?.[type + 's']?.includes(oldName) ? previous[type + '_folder'] : source.folder;
                const value = oldName ? media.get(folder + '/' + oldName) : toBlob(added[index - source.names.length]);
                if (!value) throw new Error('示例中找不到附件 ' + name + '，请重新选择文件。');
                if (media.has(path) && media.get(path) !== value) throw new Error('附件重名，请修改文件名后再试。');
                changes.set(path, value);
            }
        }
        for (const [path, value] of changes) {
            if (value instanceof Blob) {
                const url = URL.createObjectURL(value);
                blobs.set(url, value);
                media.set(path, url);
            } else media.set(path, value);
        }
        if (original && original !== saved.desc_md) notes.delete(original);
        notes.set(saved.desc_md, { record: saved, markdown });
        collectMedia();
        return saved;
    }

    return {
        owner: '纸上旅行者',
        picture: 'example/traveler.webp',
        writingId: 'legacy:data/travel-diary/2025/2025-08-06-harbor-6.md',
        async records() {
            await (ready ??= initialize());
            return Array.from(notes.values(), note => note.record).sort((a, b) => a.date.localeCompare(b.date));
        },
        markdown(path) {
            const note = notes.get(path);
            if (!note) throw new Error('找不到示例正文。');
            return note.markdown;
        },
        mediaUrl: path => media.get(path) || '',
        blob: url => blobs.get(url),
        save,
        remove(path) {
            if (!notes.delete(path)) throw new Error('这篇示例日记已删除。');
            collectMedia();
        }
    };
}
