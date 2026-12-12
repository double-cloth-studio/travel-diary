import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';

const workflow = await readFile(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8');

test('CI 验证字体缓存构建并运行 Node 测试', () => {
    assert.match(workflow, /on:\s*\n\s+push:/);
    assert.match(workflow, /actions\/setup-node@(?:v[0-9]+|[a-f0-9]{40})\b/);
    assert.match(workflow, /npm test/);
    assert.match(workflow, /npm run fonts/);
    assert.doesNotMatch(workflow, /setup-python|pip install|fonttools|npm install|npm ci|deploy-pages|upload-pages|pages: write/);
});

test('拉取请求运行多平台前置检查但跳过需要特权的容器任务', () => {
    assert.match(workflow, /^  pull_request:/m);
    const [checks, container] = workflow.split(/^  container:/m);
    assert.match(checks, /windows-2025/);
    assert.match(checks, /ubuntu-24\.04-arm/);
    for (const command of ['check-runtime-config.js', 'sort-travel-data.js --check', 'sync-asset-versions.js --check']) {
        const position = checks.indexOf('node scripts/' + command);
        assert.ok(position >= 0 && position < checks.indexOf('npm test'), command);
    }
    assert.match(container, /if: github\.event_name != 'pull_request'/);
    assert.equal(workflow.match(/persist-credentials: false/g)?.length, 2);
});

test('仓库移除页面发布工作流和只读 API 文件', async () => {
    await assert.rejects(access(new URL('../.github/workflows/pages.yml', import.meta.url)), { code: 'ENOENT' });
    await assert.rejects(access(new URL('../api/travel-records', import.meta.url)), { code: 'ENOENT' });
});
