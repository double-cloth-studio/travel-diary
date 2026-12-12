// 能力列表只声明协议中已实现的字段，客户端仍须逐项检查服务实际返回的布尔值。
export const WRITER_SERVICE = 'travel-diary-writer-v1';
export const WRITER_FEATURES = Object.freeze([
    'syncMediaFiles', 'mediaOrder', 'mixedMediaOrder', 'partialRecords', 'recordManagement',
    'mediaReferenceRemoval', 'recycleBin', 'recyclePreviews', 'recycleClear', 'recycleDiff',
    'recycleSelection', 'recyclePurgeSelection', 'recycleParts', 'batchDelete'
]);
