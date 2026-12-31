const fs = require('node:fs/promises');
const path = require('node:path');
const { withDatabase, commitChanges } = require('./database.js');
const { checkedDirectory } = require('./data-path.js');

const active = new Set();

async function identity(file) {
    try {
        const stat = await fs.lstat(file, { bigint: true });
        if (stat.isSymbolicLink()) throw new Error('事务文件不能是链接。');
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
async function move(root, source, target) {
    const id = await identity(source);
    const seq = id && log(root, source, target, id);
    await fs.rename(source, target);
    return seq;
}

async function created(root, target) {
    log(root, null, target, await identity(target));
}

function commitFiles(root) {
    commitChanges(root, () => {});
}

function finish(root, preserve = false) {
    if (!active.has(path.resolve(root))) return;
    if (!preserve) withDatabase(root, db => db.exec('DELETE FROM file_operation'));
    active.delete(path.resolve(root));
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
        if (current !== step.identity || (source && await identity(source))) throw new Error('文件身份冲突，停止自动恢复。');
        if (source) await fs.rename(target, source);
        else {
            const dir = await fs.mkdtemp(path.join(root, '.diary/recovered-'));
            await fs.rename(target, path.join(dir, path.basename(target)));
        }
    }
    // 每一步撤回后单独确认，恢复过程中再次退出也能从剩余步骤继续。
    for (const step of steps) {
        await restore(step);
        withDatabase(root, db => db.prepare('DELETE FROM file_operation WHERE seq=?').run(step.seq));
    }
}

module.exports = { move, created, finish, recover, commitFiles };
