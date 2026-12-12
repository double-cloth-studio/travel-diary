function failure(status, message, code) {
    return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

// 只有归档格式错误可以直接提示给用户，磁盘异常可能包含本机绝对路径。
function archiveFailure(error) {
    if (error.status || error.syscall || error.path || ['EIO', 'ENOSPC', 'ENOENT', 'EPERM', 'EACCES'].includes(error.code)) return error;
    return failure(400, error.message);
}

module.exports = { failure, archiveFailure };
