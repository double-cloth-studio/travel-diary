import { withDatabase, replaceRecords, loadRecords } from '../../js/database.js';

export function seed(root, records = []) {
    withDatabase(root, () => {}, { initialize: true });
    replaceRecords(root, records);
}

export function snapshot(root) {
    return JSON.stringify(loadRecords(root));
}

// 在真实事务更新版本时中止，覆盖记录与文件都已经变更的失败路径。
export function failCommit(root, message = '模拟索引提交失败') {
    withDatabase(root, db => db.exec(`CREATE TRIGGER fail_test BEFORE UPDATE OF revision ON state
        BEGIN SELECT RAISE(ABORT, '${message}'); END`));
    return () => withDatabase(root, db => db.exec('DROP TRIGGER fail_test'));
}

export { withDatabase, loadRecords };
