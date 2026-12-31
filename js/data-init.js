const fs = require('node:fs/promises');
const path = require('node:path');
const { DATABASE, withDatabase } = require('./database.js');
const { acquireStartupLock } = require('./data-lock.js');
const { recover } = require('./file-journal.js');
const { isWithinRoot, ordinaryPath } = require('./data-path.js');

function defaultProfilePicture() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5uoAAAAASUVORK5CYII=',
    'base64'
  );
}

async function ensureDataStructure(rootDir) {
  const resolvedRoot = await fs.realpath(rootDir);
  const release = await acquireStartupLock(resolvedRoot);
  try {
    const exists = async name => fs.lstat(path.join(resolvedRoot, name)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (await exists('data') && (await fs.readdir(await ordinaryPath(resolvedRoot, 'data', true))).some(name => /\.json$/i.test(name))) {
      throw new Error('数据目录含未知索引，请停服检查，禁止创建空库。');
    }
    if (!await exists(DATABASE) && (await exists('.diary') || (await exists('data/travel-diary')
        && (await fs.readdir(await ordinaryPath(resolvedRoot, 'data/travel-diary', true))).length))) {
      throw new Error('已有日记但数据库缺失，请恢复备份。');
    }
    withDatabase(resolvedRoot, () => {}, { initialize: true });
    await recover(resolvedRoot);
  } finally { await release(); }
  const directories = ['.secrets', '.cache', 'data', 'data/travel-diary', 'data/photos', 'data/videos', 'data/profile'];
  let secretsCreated = false;

  for (const relativePath of directories) {
    const directory = path.join(resolvedRoot, ...relativePath.split('/'));
    let created = false;
    try {
      await fs.mkdir(directory, { mode: 0o700 });
      created = true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (relativePath === '.secrets') secretsCreated = created;
    const stats = await fs.lstat(directory);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error(`${relativePath} 必须是项目内的普通目录。`);
    }
    const realDirectory = await fs.realpath(directory);
    if (!isWithinRoot(resolvedRoot, realDirectory)) {
      throw new Error(`${relativePath} 不能指向项目目录之外。`);
    }
  }

  const initialFiles = [
    {
      path: path.join(resolvedRoot, 'data', 'profile', 'profile-picture.png'),
      content: defaultProfilePicture(),
      label: 'data/profile/profile-picture.png'
    }
  ];

  for (const file of initialFiles) {
    let created = false;
    try {
      const handle = await fs.open(file.path, 'wx');
      created = true;
      try {
        await handle.writeFile(file.content);
        await handle.sync();
      } finally { await handle.close(); }
    } catch (error) {
      if (error.code !== 'EEXIST') {
        if (created) await fs.unlink(file.path).catch(() => {});
        throw error;
      }
    }

    const stats = await fs.lstat(file.path);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new Error(`${file.label} 必须是项目内的普通文件。`);
    }
  }

  const authFile = path.join(resolvedRoot, '.secrets', 'auth.json');
  let authConfigured = false;
  try {
    const authStat = await fs.lstat(authFile);
    if (authStat.isSymbolicLink() || !authStat.isFile()) {
      throw new Error('.secrets/auth.json 必须是项目内的普通文件。');
    }
    authConfigured = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { authConfigured, secretsCreated };
}

module.exports = { ensureDataStructure, defaultProfilePicture };
