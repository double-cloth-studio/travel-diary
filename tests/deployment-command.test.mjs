import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
let bash = 'bash';
if (process.platform === 'win32') {
    bash = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git/bin/bash.exe');
}
let available = true;
try {
    if (process.platform === 'win32') await access(bash);
    else await execute(bash, ['--version']);
} catch { available = false; }

test('部署 exec 在四种模式中保留覆盖文件、运行目录和原始命令参数', { skip: !available }, async t => {
    const directory = await mkdtemp(path.join(tmpdir(), 'travel-deploy-command-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const config = path.join(directory, 'test.env').replaceAll('\\', '/');
    const startup = path.join(directory, 'mock.bash').replaceAll('\\', '/');
    // 只替代 Docker 外部边界，实际执行部署脚本的配置选择和参数转发。
    await writeFile(startup, `docker() {
    if [[ "$*" == *"config --environment"* ]]; then
        printf 'COMPOSE_PROJECT_NAME=travel-test\\n'
    elif [[ "$*" == *" exec "* ]]; then
        printf '%s\\0' "\${COMPOSE_FILE:-compose.yaml}" "$@"
    fi
}
`);
    for (const mode of ['standalone', 'portal']) {
        for (const offline of ['0', '1']) {
            await writeFile(config, `TRAVEL_DEPLOYMENT_MODE=${mode}\nTRAVEL_OFFLINE=${offline}\n`);
            const env = { ...process.env, TRAVEL_ENV_FILE: config, BASH_ENV: startup };
            for (const name of ['COMPOSE_FILE', 'TRAVEL_DEPLOYMENT_MODE', 'TRAVEL_OFFLINE', 'TRAVEL_BUILD']) delete env[name];
            const { stdout } = await execute(bash, ['scripts/deploy.sh', 'exec', 'npm', 'run', 'config:check', '--', '--dir', '/path with spaces'], {
                cwd: path.resolve(import.meta.dirname, '..'), env
            });
            const files = ['compose.yaml', ...(offline === '1' ? ['compose.offline.yaml'] : []), ...(mode === 'portal' ? ['compose.portal.yaml'] : [])];
            assert.deepEqual(stdout.split('\0').filter(Boolean), [files.join(':'), 'compose', '--env-file', config,
                'exec', '-w', '/var/lib/travel-diary', 'app', 'npm', 'run', 'config:check', '--', '--dir', '/path with spaces']);
            const nonInteractive = await execute(bash, ['scripts/deploy.sh', 'exec', '-T', 'npm', 'run', 'config:check'], {
                cwd: path.resolve(import.meta.dirname, '..'), env
            });
            assert.deepEqual(nonInteractive.stdout.split('\0').filter(Boolean), [files.join(':'), 'compose', '--env-file', config,
                'exec', '-T', '-w', '/var/lib/travel-diary', 'app', 'npm', 'run', 'config:check']);
            await assert.rejects(execute(bash, ['scripts/deploy.sh', 'exec'], {
                cwd: path.resolve(import.meta.dirname, '..'), env
            }), error => error.code === 1 && error.stderr.includes('用法'));
        }
    }
});
