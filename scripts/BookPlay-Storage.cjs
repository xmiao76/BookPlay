// Shared by the two PowerShell commands. Use BookPlay's pinned Cloudflare tools.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { DatabaseSync, constants } = require('node:sqlite');

const project = path.resolve(__dirname, '..');
const modules = path.join(project, 'node_modules');
const cli = path.join(modules, 'wrangler/bin/wrangler.js');
const configFile = path.join(project, 'wrangler.jsonc');
const backupRoot = path.join(project, '..', 'DatabaseBackup');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sqlPath = dir => path.join(dir, 'bookplay.sql');
// Arbitrary R2 keys may include slashes, reserved Windows names or case collisions.
const objectPath = (dir, i) => path.join(dir, 'r2', String(i).padStart(8, '0') + '.bin');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
process.env.WRANGLER_SEND_METRICS = 'false';
process.env.WRANGLER_LOG_SANITIZE = 'true';

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function newFolder(root, prefix) {
  fs.mkdirSync(root, { recursive: true });
  const base = fs.realpathSync(root);
  const rel = path.relative(fs.realpathSync(project), base);
  check(path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep),
    'Choose a private folder outside the BookPlay Git repository.');
  const time = new Date().toISOString().replace(/[-:Z]/g, '').replace(/[T.]/g, '-');
  const dir = path.join(base, prefix + '-' + time);
  fs.mkdirSync(dir); // Fail on collision, never reuse or overwrite an existing folder.
  console.log('Folder: ' + dir);
  return dir;
}

// Capture output privately. Wrangler can print credentials or rows of imported SQL.
function wrangler(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
  const auth = args[0] === 'whoami' || args[0] === 'auth';
  check(result.status === 0, auth
    ? 'Please run npx wrangler login in BookPlay and retry.'
    : 'Wrangler ' + args.slice(0, 2).join(' ') + ' failed. Check the Wrangler log locally.');
  if (auth) {
    try { return JSON.parse(result.stdout); }
    catch { throw new Error('Unable to read the Wrangler sign-in. Run npx wrangler login.'); }
  }
}

function localRuntime(config, state, port = 0, worker = {}) {
  const { Miniflare, convertV4MiniflareOptions } = require(path.join(modules, 'miniflare'));
  return new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', port, resourcePersistencePath: path.join(state, 'v3'),
    workers: [{
      name: 'bookplay', compatibilityDate: config.compatibility_date,
      d1Databases: { DB: config.db.database_id }, r2Buckets: { BUCKET: config.bucket.bucket_name },
      modules: [{ type: 'ESModule', path: 'index.js', contents: 'export default {fetch:()=>new Response()}' }],
      ...worker,
    }],
  }));
}

async function localSource(config) {
  const state = path.join(project, '.wrangler/state');
  check(fs.existsSync(path.join(state, 'v3/d1')), 'No local D1 state found. Initialize BookPlay first.');
  const mf = localRuntime(config, state);
  return {
    async page(cursor) {
      const bucket = await mf.getR2Bucket('BUCKET');
      const page = await bucket.list({ cursor, include: ['httpMetadata', 'customMetadata'] });
      return { objects: page.objects, next: page.truncated, cursor: page.cursor };
    },
    async get(item) {
      const value = await (await mf.getR2Bucket('BUCKET')).get(item.key);
      check(value && value.etag === item.etag, 'Local R2 changed. Retry the backup.');
      return Buffer.from(await value.arrayBuffer());
    },
    close: () => mf.dispose(),
  };
}

async function liveSource(config) {
  const accounts = wrangler('whoami', '--json').accounts;
  const id = process.env.CLOUDFLARE_ACCOUNT_ID || config.account_id ||
    (accounts?.length === 1 && accounts[0].id);
  check(/^[a-f0-9]{32}$/i.test(id), 'Set CLOUDFLARE_ACCOUNT_ID to select the BookPlay account.');
  process.env.CLOUDFLARE_ACCOUNT_ID = id;
  let token = wrangler('auth', 'token', '--json').token;
  check(token, 'Sign in with npx wrangler login in BookPlay first.');
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + id;
  const objects = '/r2/buckets/' + encodeURIComponent(config.bucket.bucket_name) + '/objects';

  async function request(route) {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(base + route, {
        headers: { Authorization: 'Bearer ' + token, 'Accept-Encoding': 'identity' },
        redirect: 'error', signal: AbortSignal.timeout(120000),
      });
      if (response.status === 200) return response;
      await response.body?.cancel();
      if (attempt < 3 && [429, 500, 502, 503, 504].includes(response.status)) {
        await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
      } else if (attempt === 0 && response.status === 401) {
        token = wrangler('auth', 'token', '--json').token;
      } else {
        throw new Error('Cloudflare returned HTTP ' + response.status + '. Check account and permissions.');
      }
    }
  }
  const info = await (await request('/d1/database/' + config.db.database_id)).json();
  check(info.success && info.result.name === config.db.database_name, 'Could not confirm the BookPlay D1 database.');
  return {
    async page(cursor) {
      const query = new URLSearchParams({ per_page: '1000' });
      if (cursor) query.set('cursor', cursor);
      const result = await (await request(objects + '?' + query)).json();
      check(result.success && Array.isArray(result.result), 'Unexpected Cloudflare bucket listing.');
      // Cloudflare omits result_info on the last page.
      const info = result.result_info;
      return { objects: result.result, next: info?.is_truncated ?? !!info?.cursor, cursor: info?.cursor };
    },
    async get(item) {
      const key = item.key.split('/').map(encodeURIComponent).join('/');
      check(!key.split('/').some(s => s === '.' || s === '..'), 'R2 key contains an unsupported relative path.');
      const response = await request(objects + '/' + key);
      const etag = response.headers.get('etag');
      check(!etag || cleanEtag(etag) === item.etag, 'R2 object changed. Retry the backup.');
      const data = Buffer.from(await response.arrayBuffer());
      // Single-part R2 ETags also provide a checksum for the downloaded bytes.
      if (/^[a-f0-9]{32}$/i.test(item.etag)) {
        check(createHash('md5').update(data).digest('hex') === item.etag.toLowerCase(),
          'R2 download checksum mismatch. Retry the backup.');
      }
      return data;
    },
  };
}

// The R2 list API returns a bare tag. Downloads can return a weak HTTP ETag (W/"...").
const cleanEtag = value => String(value).replace(/^(?:W\/)?"(.*)"$/, '$1');

async function inventory(source) {
  const files = [];
  const seen = new Set();
  let cursor;
  for (;;) {
    const page = await source.page(cursor);
    for (const item of page.objects) {
      check(typeof item.key === 'string' && Number.isSafeInteger(item.size) && item.etag, 'Invalid R2 listing.');
      files.push({
        key: item.key, size: item.size, etag: cleanEtag(item.etag),
        modified: item.uploaded || item.last_modified,
        httpMetadata: item.httpMetadata || item.http_metadata || {},
        customMetadata: item.customMetadata || item.custom_metadata || {},
      });
    }
    if (!page.next) break;
    check(page.cursor && !seen.has(page.cursor), 'Could not finish listing the R2 bucket.');
    seen.add(page.cursor);
    cursor = page.cursor;
  }
  return files.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
}

// Test the export in memory and check every book's R2 references before marking it complete.
function inspectSql(sql, files) {
  const keys = new Set(files.map(item => item.key));
  check(keys.size === files.length, 'Duplicate R2 key in the backup.');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=OFF; PRAGMA trusted_schema=OFF;');
    db.setAuthorizer((operation, name) => {
      if (operation === constants.SQLITE_ATTACH || operation === constants.SQLITE_DETACH ||
          (operation === constants.SQLITE_PRAGMA && !['foreign_keys', 'defer_foreign_keys'].includes(name.toLowerCase()))) {
        return constants.SQLITE_DENY;
      }
      return constants.SQLITE_OK;
    });
    try { db.exec(sql.toString('utf8')); }
    catch { throw new Error('The D1 dump could not be loaded in the SQLite verification database.'); }
    db.setAuthorizer(null);
    check(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' &&
      !db.prepare('PRAGMA foreign_key_check').get(), 'Database integrity or foreign key check failed.');
    const books = db.prepare('SELECT source_key, cover_key FROM books').all();
    for (const book of books) {
      check(keys.has(book.source_key) && (!book.cover_key || keys.has(book.cover_key)),
        'A book refers to a missing R2 object. Check the bucket before retrying.');
    }
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    const counts = {};
    for (const { name } of tables) {
      check(/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name), 'Unexpected SQL table name.');
      counts[name] = db.prepare('SELECT COUNT(*) AS n FROM "' + name + '"').get().n;
    }
    check('users' in counts && 'messages' in counts && 'd1_migrations' in counts, 'Expected a BookPlay D1 export.');
    return counts;
  } finally {
    db.close();
  }
}

function checkedBytes(file, expected) {
  const data = fs.readFileSync(file);
  check(data.length === expected.size && hash(data) === expected.sha256,
    'Size or SHA-256 mismatch for ' + path.basename(file) + '. Use an intact backup.');
  return data;
}

function verify(dir, manifest) {
  check(manifest.format === 'BookPlay-1' && Array.isArray(manifest.objects), 'Unsupported backup format.');
  const sql = checkedBytes(sqlPath(dir), manifest.database);
  manifest.objects.forEach((item, i) => checkedBytes(objectPath(dir, i), item));
  const counts = inspectSql(sql, manifest.objects);
  console.log('Verified D1 and ' + manifest.objects.length + ' R2 objects. ' +
    'Readers: ' + counts.users + ', books: ' + counts.books + ', messages: ' + counts.messages + '.');
  return counts;
}

async function backup(config, mode, root, checkOnly) {
  const live = mode === 'live';
  check(live || mode === 'local', 'Choose live or local.');
  console.log('Checking ' + mode + ' BookPlay storage...');
  const source = live ? await liveSource(config) : await localSource(config);
  try {
    const files = await inventory(source);
    console.log('D1 bookplay found. R2 contains ' + files.length + ' objects.');
    if (checkOnly) return;
    const dir = newFolder(root, 'bookplay-' + mode);
    fs.mkdirSync(path.join(dir, 'r2'));
    if (live) console.log('Exporting live D1. Database requests may pause during the export.');
    wrangler('d1', 'export', config.db.database_name, live ? '--remote' : '--local',
      '--config', configFile, '--output', sqlPath(dir), '--skip-confirmation');
    const sql = fs.readFileSync(sqlPath(dir));
    const manifest = {
      format: 'BookPlay-1', source: mode, exportedAt: new Date().toISOString(),
      database: { size: sql.length, sha256: hash(sql) }, objects: [],
    };
    console.log('Saving R2 objects...');
    for (const [i, item] of files.entries()) {
      const data = await source.get(item);
      check(data.length === item.size, 'Incomplete R2 download. Retry the backup.');
      fs.writeFileSync(objectPath(dir, i), data, { flag: 'wx' });
      manifest.objects.push({ ...item, sha256: hash(data) });
      if ((i + 1) % 25 === 0) console.log('Saved ' + (i + 1) + ' of ' + files.length + ' objects.');
    }
    check(JSON.stringify(files) === JSON.stringify(await inventory(source)),
      'R2 changed during the backup. Retry when there are no uploads or cover changes.');
    verify(dir, manifest);
    // Only a finished backup has a manifest. Partial downloads are ignored by "latest".
    const temp = path.join(dir, 'manifest.tmp');
    writeJson(temp, manifest);
    fs.renameSync(temp, path.join(dir, 'manifest.json'));
    console.log('Backup complete. Keep this folder private.');
  } finally {
    await source.close?.();
  }
}

function latestLive() {
  const folders = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot) : [];
  const latest = folders.sort().reverse().find(name =>
    name.startsWith('bookplay-live-') && fs.existsSync(path.join(backupRoot, name, 'manifest.json')));
  check(latest, 'No complete live backup in DatabaseBackup. Supply -BackupPath or run Backup-BookPlay.ps1.');
  return path.join(backupRoot, latest);
}

async function restore(config, input, root, verifyOnly, port) {
  const dir = input === 'latest' ? latestLive() : input;
  console.log('Checking ' + dir);
  const manifest = readJson(path.join(dir, 'manifest.json'));
  const counts = verify(dir, manifest);
  if (verifyOnly) return;
  const target = newFolder(root, 'bookplay');
  const state = path.join(target, 'state');
  const local = [config.db.database_name, '--local', '--config', configFile, '--persist-to', state];
  console.log('Importing D1 locally...');
  wrangler('d1', 'execute', ...local, '--file', sqlPath(dir), '--yes');
  const mf = localRuntime(config, state);
  try {
    const db = await mf.getD1Database('DB');
    for (const [name, count] of Object.entries(counts)) {
      const row = await db.prepare('SELECT COUNT(*) AS n FROM "' + name + '"').first();
      check(row.n === count, 'Row count mismatch after local import for ' + name);
    }
    console.log('Restoring and checking R2 objects...');
    const bucket = await mf.getR2Bucket('BUCKET');
    for (const [i, item] of manifest.objects.entries()) {
      const data = checkedBytes(objectPath(dir, i), item);
      const httpMetadata = { ...item.httpMetadata };
      if (httpMetadata.cacheExpiry) httpMetadata.cacheExpiry = new Date(httpMetadata.cacheExpiry);
      await bucket.put(item.key, data, { httpMetadata, customMetadata: item.customMetadata });
      const result = await bucket.get(item.key);
      check(result && hash(Buffer.from(await result.arrayBuffer())) === item.sha256, 'Local R2 verification failed.');
    }
  } finally {
    await mf.dispose();
  }
  console.log('Applying any newer BookPlay migrations locally...');
  wrangler('d1', 'migrations', 'apply', ...local);
  writeJson(path.join(target, 'restore.json'), {
    format: 'BookPlay-local-1', source: dir, restoredAt: new Date().toISOString(),
  });
  console.log('Local restore complete. Original backup unchanged.');
  if (port) await start(config, target, port);
}

// Run only the compiled app with explicit local bindings. No Worker secrets or remote AI.
async function start(config, target, port) {
  const state = path.join(target, 'state');
  check(readJson(path.join(target, 'restore.json')).format === 'BookPlay-local-1' &&
    fs.existsSync(path.join(state, 'v3/d1')), 'Choose an existing BookPlay local restore folder.');
  const root = path.join(project, 'dist/bookplay');
  const client = path.join(project, 'dist/client');
  check(fs.existsSync(path.join(root, 'index.js')) && fs.existsSync(path.join(client, 'index.html')),
    'Build the app with npm run build in BookPlay first. Then use -ResumePath with this restore.');
  const entries = ['index.js', ...fs.readdirSync(path.join(root, 'assets'))
    .filter(name => name.endsWith('.js')).map(name => 'assets/' + name)];
  const mockPort = port === 65535 ? 65534 : port + 1;
  const mf = localRuntime(config, state, port, {
    modulesRoot: root, modules: entries.map(file => ({ type: 'ESModule', path: path.join(root, file) })),
    compatibilityFlags: ['nodejs_compat'],
    bindings: {
      APP_NAME: 'BookPlay', DEV_LOGIN: '1', SIGN_IN: 'open', ADMIN_EMAILS: 'admin@bookplay.test',
      LLM_BASE_URL: 'http://127.0.0.1:' + mockPort, LLM_PROTOCOL: 'openai',
      MODEL_PLAY: 'mock', MODEL_INGEST: 'mock', COVER_ART: 'svg',
      READING_IDLE_TIMEOUT_SECONDS: config.vars.READING_IDLE_TIMEOUT_SECONDS || 120,
      READING_SYNC_INTERVAL_SECONDS: config.vars.READING_SYNC_INTERVAL_SECONDS || 30,
    },
    durableObjects: { PLAYTHROUGH: { className: 'PlaythroughDO', useSQLite: true } },
    workflows: { INGEST: { name: 'bookplay-ingest', className: 'IngestBookWorkflow' } },
    assets: {
      routerConfig: { has_user_worker: true }, directory: client,
      run_worker_first: ['/api/*'], assetConfig: { not_found_handling: 'single-page-application' },
    },
  });
  try {
    const url = await mf.ready;
    process.env.MOCK_LLM_PORT = String(mockPort);
    await import(pathToFileURL(path.join(project, 'scripts/mock-llm.mjs')).href);
    console.log('Open ' + url.origin + ' in a private window. Press Ctrl+C to stop.');
  } catch (error) {
    await mf.dispose();
    throw error;
  }
  process.once('SIGINT', async () => { await mf.dispose(); process.exit(0); });
}

async function main([action, source, target, port]) {
  check(typeof DatabaseSync.prototype.setAuthorizer === 'function', 'Please update to the latest Node 24 release or newer.');
  check(fs.existsSync(cli), 'Run npm ci in the BookPlay project first.');
  const { unstable_readConfig } = require(path.join(modules, 'wrangler'));
  const config = unstable_readConfig({ config: configFile });
  config.db = config.d1_databases.find(item => item.binding === 'DB');
  config.bucket = config.r2_buckets.find(item => item.binding === 'BUCKET');
  check(config.db?.database_name === 'bookplay' && config.db.database_id &&
    config.bucket?.bucket_name === 'bookplay', 'Check the DB and BUCKET bindings in wrangler.jsonc.');
  if (action === 'backup' || action === 'check') return backup(config, source, target, action === 'check');
  if (action === 'resume') return start(config, source, Number(target));
  check(action === 'verify' || action === 'restore', 'Run one of the BookPlay PowerShell scripts.');
  return restore(config, source, target, action === 'verify', Number(port));
}

main(process.argv.slice(2)).catch(error => {
  console.error('BookPlay: ' + error.message);
  process.exitCode = 1;
});
