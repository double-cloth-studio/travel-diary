import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

test('源码构建支持可选的完整提交 SHA，独立及托管共用一个服务和具名卷', async () => {
    const dockerfile = await readFile('Dockerfile', 'utf8');
    const compose = await readFile('compose.yaml', 'utf8');
    assert.match(dockerfile, /^ARG VCS_REF=unknown$/m);
    assert.match(dockerfile, /org\.opencontainers\.image\.revision="\$\{VCS_REF\}"/);
    assert.match(compose, /^\s+VCS_REF: \$\{VCS_REF:-unknown\}$/m);
    assert.deepEqual((await readdir('.')).filter(name => /^compose.*\.ya?ml$/.test(name)), ['compose.yaml']);
    assert.match(compose, /^services:\s+app:\s+build:\s+context: \.$/m);
    assert.match(compose, /^    ports: \["127\.0\.0\.1:\$\{TRAVEL_PORT:-9000\}:\$\{TRAVEL_PORT:-9000\}"\]$/m);
    assert.match(compose, /runtime:\/var\/lib\/travel-diary/);
    assert.match(compose, /stop_grace_period: 130s/);
    assert.doesNotMatch(compose, /(?:entrypoint|network_mode|networks|container_name|privileged|profiles|external|image):/);
    assert.match(dockerfile, /USER node\s+EXPOSE 9000\s+STOPSIGNAL SIGTERM\s+HEALTHCHECK/);
    assert.match(dockerfile, /\/readyz/);
    assert.match(dockerfile, /^CMD \["node", "js\/server.js"\]$/m);
});

test('镜像构建白名单只收录程序与公共资源，排除个人数据、配置、证书和测试', async () => {
    const rules = (await readFile('.dockerignore', 'utf8')).split(/\r?\n/).filter(line => line && !line.startsWith('#'));
    assert.equal(rules[0], '**');
    assert.deepEqual(rules.filter(line => line.startsWith('!') && !line.startsWith('!scripts/')), [
        '!Dockerfile', '!.dockerignore', '!package.json', '!LICENSE', '!index.html',
        '!js/', '!js/**', '!css/', '!css/**', '!assets/', '!assets/**'
    ]);
    const scripts = rules.filter(line => line.startsWith('!scripts/') && line !== '!scripts/');
    assert.ok(rules.indexOf('scripts/**') > rules.indexOf('!scripts/'));
    assert.ok(rules.indexOf('scripts/**') < rules.indexOf(scripts[0]));
    for (const file of scripts) {
        assert.match(file, /^!scripts\/[\w-]+\.m?js$/);
        assert.doesNotMatch(file, /test-|example|update-|sync-/);
        assert.ok((await readFile(file.slice(1))).length > 0);
    }
    for (const file of ['deployment-backup.js', 'set-auth-password.js', 'media-preview-batch.mjs', 'build-fonts.mjs']) {
        assert.ok(scripts.includes('!scripts/' + file));
    }
    for (const suffix of ['.env*', '*.local.json', '*.sqlite*', '*.db*', '*.key', '*.pem', '*.crt', '.secrets', 'auth.json']) {
        assert.ok(rules.indexOf('**/' + suffix) > rules.indexOf('!assets/**'), suffix);
    }
    const dockerfile = await readFile('Dockerfile', 'utf8');
    assert.doesNotMatch(dockerfile, /\bADD\b|COPY \. |COPY .*\/var\/lib|^ENTRYPOINT |PASSWORD|COPY .*\.env|\.secrets/m);
});
