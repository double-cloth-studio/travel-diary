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

test('拉取请求运行多平台前置检查和无特权的容器测试', () => {
    assert.match(workflow, /^  pull_request:/m);
    const [checks, container] = workflow.split(/^  container:/m);
    assert.match(checks, /windows-2025/);
    assert.match(checks, /ubuntu-24\.04-arm/);
    for (const command of ['check-runtime-config.js', 'sort-travel-data.js --check', 'sync-asset-versions.js --check']) {
        const position = checks.indexOf('node scripts/' + command);
        assert.ok(position >= 0 && position < checks.indexOf('npm test'), command);
    }
    assert.match(container, /runs-on: ubuntu-24\.04/);
    assert.match(container, /npm run test:deployment/);
    assert.doesNotMatch(container, /privileged|packages: write|pull_request|strategy:/);
    assert.equal(workflow.match(/persist-credentials: false/g)?.length, 2);
});

test('Pages 只从 main 构建并发布独立示例，工作流不检出个人数据或提供伪 API', async () => {
    const pages = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
    assert.match(pages, /branches: \[main\]/);
    assert.match(pages, /if: github.ref == 'refs\/heads\/main'/);
    assert.doesNotMatch(pages, /pull_request|\/data\/|\.secrets|\.cache\/|include-hidden-files/);
    assert.match(pages, /persist-credentials: false\s+sparse-checkout-cone-mode: false\s+sparse-checkout: \|/);
    const [build, deploy] = pages.split(/^  deploy:/m);
    assert.doesNotMatch(build, /pages: write|id-token: write/);
    assert.match(build, /node --test tests\/example\.test\.mjs/);
    assert.match(build, /site="\$\(node scripts\/example\.mjs --build\)"/);
    assert.match(build, /actions\/upload-pages-artifact@[a-f0-9]{40}[^\n]*\s+with:\s+path: \$\{\{ steps\.example\.outputs\.site \}\}/);
    assert.match(deploy, /needs: build[\s\S]*pages: write\s+id-token: write[\s\S]*name: github-pages/);
    assert.match(deploy, /actions\/deploy-pages@[a-f0-9]{40}/);
    await assert.rejects(access(new URL('../api/travel-records', import.meta.url)), { code: 'ENOENT' });
});
