const fs = require('node:fs/promises');
const path = require('node:path');
const { withDatabase, commitChanges } = require('./database.js');
const { checkedDirectory } = require('./data-path.js');
const { failure } = require('./data-error.js');
const { fileVersion } = require('./file-stream.js');

const active = new Set();

async function identity(file, expectedVersion) {
    try {
        const stat = await fs.lstat(file, { bigint: true });
        if (stat.isSymbolicLink()) throw new Error('事务文件不能是链接。');
        if (expectedVersion !== undefined && (!stat.isFile() || stat.nlink !== 1n || fileVersion(stat) !== expectedVersion)) {
            throw failure(409, '准备期间文件已变化，请刷新后重新核对。');
        }
        return [stat.dev, stat.ino, stat.birthtimeNs].join(':');
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function log(root, source, target, id) {
    const relative = file => path.relative(root, file).split(path.sep).join('/');
    const entry = withDatabase(root, db => db.prepare('INSERT INTO file_operation(source,target,identity) VALUES(?,?,?)')
        .run(source && relative(source), relative(target), id));
    active.add(path.resolve(root));
    return entry.lastInsertRowid;
}

// 先持久化原件身份再移动。新文件在独占创建后、写入内容前登记。
async function move(root, source, target, expectedVersion) {
    const id = await identity(source, expectedVersion);
    if (!id) {
        if (expectedVersion !== undefined) throw failure(409, '准备期间文件已移除，请刷新后重新核对。');
        throw Object.assign(new Error('待移动的文件不存在。'), { code: 'ENOENT' });
    }
    const seq = log(root, source, target, id);
    await fs.rename(source, target);
    return seq;
}

async function created(root, target) {
    log(root, null, target, await identity(target));
}

function commitFiles(root, expected) {
    commitChanges(root, () => {}, expected);
}

// NTFS 可能让替换文件继承同名原件的创建时间。设备和文件编号仍须一致，
// 且继承的时间必须来自同一事务中先移走的原件。
function matchesTarget(step, current, steps) {
    if (current === step.identity) return true;
    if (process.platform !== 'win32' || !current || !step.source) return false;
    const [dev, ino] = step.identity.split(':');
    return steps.some(old => old.seq < step.seq && old.source === step.target
        && current === [dev, ino, old.identity.split(':')[2]].join(':'));
}

async function finish(root, preserve = false) {
    if (!active.delete(path.resolve(root)) || preserve) return;
    const pending = withDatabase(root, db => {
        const steps = db.prepare('SELECT * FROM file_operation WHERE committed=0 ORDER BY seq DESC').all();
        if (!steps.length) db.exec('DELETE FROM file_operation');
        return steps;
    });
    if (!pending.length) return;

    // 业务回滚可能仅完成了一部分。仍在目标位置的文件连同其创建步骤交给启动恢复。
    const remaining = [];
    const moved = new Set();
    for (const step of pending) {
        if (!moved.has(step.identity) && !matchesTarget(step, await identity(path.join(root, step.target)), pending)) continue;
        remaining.push(step.seq);
        if (step.source) moved.add(step.identity);
    }
    withDatabase(root, db => db.prepare('DELETE FROM file_operation WHERE seq NOT IN (SELECT value FROM json_each(?))')
        .run(JSON.stringify(remaining)));
    if (remaining.length) throw failure(500, '未能完全还原文件，请停止写入并按维护指南检查恢复结果。', 'DATA_ROLLBACK_INCOMPLETE');
}

// 崩溃后在独占锁内逆序恢复。身份冲突保留现场，新增文件移入隔离目录，绝不删除不明原件。
async function recover(root) {
    const steps = withDatabase(root, db => db.prepare('SELECT * FROM file_operation ORDER BY seq DESC').all());
    const resolve = async name => {
        if (!name || name.split('/').some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))) {
            throw new Error('文件恢复路径无效。');
        }
        const parent = path.posix.dirname(name);
        if (parent !== '.') await checkedDirectory(root, parent, true);
        return path.join(root, name);
    };
    async function restore(step) {
        if (step.committed) {
            if (/^data\/.*\.bak$/.test(step.target)) {
                const backup = await resolve(step.target);
                if (await identity(backup) === step.identity) {
                    const dir = await fs.mkdtemp(path.join(root, '.diary/recovered-'));
                    await fs.rename(backup, path.join(dir, path.basename(backup)));
                }
            }
            return;
        }
        const target = await resolve(step.target);
        const source = step.source && await resolve(step.source);
        if (source && await identity(source) === step.identity) return;
        const current = await identity(target);
        if (!source && !current) return;
        if (!matchesTarget(step, current, steps) || (source && await identity(source))) throw new Error('文件身份冲突，停止自动恢复。');
        if (source) {
            if (current === step.identity || !steps.some(old => old.seq < step.seq && !old.source
                && old.target === step.source && old.identity === step.identity)) {
                await fs.rename(target, source);
                return;
            }
            // 临时文件已继承旧时间，改回临时名也未必恢复原时间。先登记现址再直接隔离，
            // 即使中途停机，下一次启动也能按新建文件继续处理。
            withDatabase(root, db => db.prepare('UPDATE file_operation SET source=NULL, identity=? WHERE seq=?')
                .run(current, step.seq));
        }
        const dir = await fs.mkdtemp(path.join(root, '.diary/recovered-'));
        await fs.rename(target, path.join(dir, path.basename(target)));
    }
    // 每一步撤回后单独确认，恢复过程中再次退出也能从剩余步骤继续。
    for (const step of steps) {
        await restore(step);
        withDatabase(root, db => db.prepare('DELETE FROM file_operation WHERE seq=?').run(step.seq));
    }
}

module.exports = { move, created, finish, recover, commitFiles };
