import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import {
  OffsiteBackupError,
  createDrillFixture,
  decryptBackupFile,
  downloadAndDecryptBackup,
  encryptBackupFile,
  offsiteStatus,
  parseOffsiteConfig,
  parseOffsiteEnvFile,
  runRestoreDrill,
  uploadEncryptedBackup,
} from '../src/offsite-backup.js';

const execFileAsync = promisify(execFile);
const PASSPHRASE = 'test-passphrase-at-least-16-chars';
const SECRET = 'test-secret-access-key-do-not-leak';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'siteatlas-offsite-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fullEnv(endpoint, provider = 's3') {
  return {
    SITEATLAS_OFFSITE_PROVIDER: provider,
    SITEATLAS_OFFSITE_ENDPOINT: endpoint,
    SITEATLAS_OFFSITE_REGION: 'cn-hangzhou',
    SITEATLAS_OFFSITE_BUCKET: 'siteatlas-backups',
    SITEATLAS_OFFSITE_PREFIX: 'prod',
    SITEATLAS_OFFSITE_ACCESS_KEY_ID: 'test-access-key-id',
    SITEATLAS_OFFSITE_SECRET_ACCESS_KEY: SECRET,
    SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE: PASSPHRASE,
  };
}

// In-memory fake object store speaking just enough S3/OSS PUT/HEAD/GET,
// recording requests so tests can verify signing + ciphertext-only.
async function fakeStore(t) {
  const objects = new Map();
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requests.push({ method: req.method, url: req.url, headers: req.headers, body });
    const key = decodeURIComponent(req.url.replace(/^\//, ''));
    if (req.method === 'PUT') {
      objects.set(key, body);
      res.writeHead(200, { etag: `"${createHash('md5').update(body).digest('hex')}"` });
      res.end();
    } else if (req.method === 'HEAD') {
      const obj = objects.get(key);
      if (!obj) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-length': obj.length, etag: '"x"' });
      res.end();
    } else if (req.method === 'GET') {
      const obj = objects.get(key);
      if (!obj) { res.writeHead(404); res.end('nope'); return; }
      res.writeHead(200, { 'content-length': obj.length });
      res.end(obj);
    } else {
      res.writeHead(405); res.end();
    }
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  t.after(() => server.close());
  return { objects, requests, endpoint: `http://127.0.0.1:${server.address().port}` };
}

test('config: nothing set is honest pending, names only, no values', () => {
  const cfg = parseOffsiteConfig({});
  assert.equal(cfg.configured, false);
  assert.equal(cfg.partial, false);
  assert.ok(cfg.missing.includes('SITEATLAS_OFFSITE_BUCKET'));
  const status = offsiteStatus({});
  assert.equal(status.configured, false);
  assert.ok(!JSON.stringify(status).includes(SECRET));
});

test('config: partial config is flagged, status never leaks secret values', () => {
  const env = { SITEATLAS_OFFSITE_BUCKET: 'b', SITEATLAS_OFFSITE_SECRET_ACCESS_KEY: SECRET };
  const cfg = parseOffsiteConfig(env);
  assert.equal(cfg.partial, true);
  assert.ok(!JSON.stringify(offsiteStatus(env)).includes(SECRET));
  assert.ok(!JSON.stringify(cfg.missing).includes(SECRET));
});

test('config: rejects plaintext http off loopback, bad provider, short passphrase', async (t) => {
  const store = await fakeStore(t);
  assert.throws(
    () => parseOffsiteConfig(fullEnv('http://storage.example.com')),
    (e) => e instanceof OffsiteBackupError && e.code === 'offsite_config_invalid',
  );
  assert.throws(() => parseOffsiteConfig(fullEnv(store.endpoint, 'ftp')), /invalid/);
  const short = fullEnv(store.endpoint);
  short.SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE = 'short';
  assert.throws(() => parseOffsiteConfig(short), /invalid/);
  const traversal = fullEnv(store.endpoint);
  traversal.SITEATLAS_OFFSITE_PREFIX = '../escape';
  assert.throws(() => parseOffsiteConfig(traversal), /invalid/);
});

test('env file parser: quotes, comments, unknown names dropped, no eval', () => {
  const parsed = parseOffsiteEnvFile([
    '# comment',
    'SITEATLAS_OFFSITE_BUCKET="my-bucket"',
    "SITEATLAS_OFFSITE_PREFIX='prod/siteatlas'",
    'EVIL=$(rm -rf /)',
    'PATH=/usr/bin',
    'export SITEATLAS_OFFSITE_PROVIDER=oss',
  ].join('\n'));
  assert.deepEqual(parsed, {
    SITEATLAS_OFFSITE_BUCKET: 'my-bucket',
    SITEATLAS_OFFSITE_PREFIX: 'prod/siteatlas',
    SITEATLAS_OFFSITE_PROVIDER: 'oss',
  });
});

test('encrypt/decrypt roundtrip; tamper and wrong passphrase fail closed with no plaintext left', async (t) => {
  const dir = await tempDir(t);
  const source = join(dir, 'a.tar.gz');
  const enc = join(dir, 'a.tar.gz.enc');
  const dec = join(dir, 'a.out.tar.gz');
  await writeFile(source, Buffer.from('pretend-archive-'.repeat(5000)));

  const encResult = await encryptBackupFile({ sourcePath: source, destPath: enc, passphrase: PASSPHRASE });
  const cipherBytes = await readFile(enc);
  assert.ok(!cipherBytes.includes('pretend-archive'));
  const decResult = await decryptBackupFile({ sourcePath: enc, destPath: dec, passphrase: PASSPHRASE });
  assert.equal(decResult.plaintextSha256, encResult.plaintextSha256);
  assert.deepEqual(await readFile(dec), await readFile(source));

  // Wrong passphrase: throws, destination not created.
  const dec2 = join(dir, 'wrong.tar.gz');
  await assert.rejects(
    decryptBackupFile({ sourcePath: enc, destPath: dec2, passphrase: 'wrong-passphrase-16chars!' }),
    (e) => e.code === 'offsite_decrypt_failed',
  );
  await assert.rejects(stat(dec2));

  // Tampered ciphertext byte.
  const tampered = Buffer.from(cipherBytes);
  tampered[tampered.length - 20] ^= 0xff;
  const encBad = join(dir, 'bad.enc');
  await writeFile(encBad, tampered);
  await assert.rejects(
    decryptBackupFile({ sourcePath: encBad, destPath: dec2, passphrase: PASSPHRASE }),
    (e) => e.code === 'offsite_decrypt_failed',
  );
  await assert.rejects(stat(dec2));

  // Previous passphrase (rotation) still decrypts.
  const rotated = await decryptBackupFile({
    sourcePath: enc, destPath: dec2,
    passphrase: 'new-passphrase-at-least-16', previousPassphrase: PASSPHRASE,
  });
  assert.equal(rotated.plaintextSha256, encResult.plaintextSha256);
});

test('encrypt/decrypt empty file', async (t) => {
  const dir = await tempDir(t);
  const source = join(dir, 'empty');
  await writeFile(source, '');
  await encryptBackupFile({ sourcePath: source, destPath: join(dir, 'e.enc'), passphrase: PASSPHRASE });
  const dec = await decryptBackupFile({
    sourcePath: join(dir, 'e.enc'), destPath: join(dir, 'e.out'), passphrase: PASSPHRASE,
  });
  assert.equal(dec.plaintextBytes, 0);
});

test('S3: upload encrypts, SigV4-signs, manifest last; download roundtrips', async (t) => {
  const dir = await tempDir(t);
  const store = await fakeStore(t);
  const archive = join(dir, 'siteatlas-20261222-000000.tar.gz');
  await writeFile(archive, Buffer.from('archive-body-'.repeat(2000)));
  const config = parseOffsiteConfig(fullEnv(store.endpoint, 's3'));

  const up = await uploadEncryptedBackup({ archivePath: archive, config, sleep: async () => {} });
  assert.match(up.objectKey, /^prod\/siteatlas-20261222-000000-[0-9a-f]{12}\.tar\.gz\.enc$/);

  const puts = store.requests.filter((r) => r.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.ok(puts[0].url.endsWith('.tar.gz.enc'), 'ciphertext first');
  assert.ok(puts[1].url.endsWith('.manifest.json'), 'manifest last (commit marker)');
  assert.ok(!puts[0].body.includes('archive-body'), 'store only sees ciphertext');
  assert.match(puts[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=test-access-key-id\/\d{8}\/cn-hangzhou\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  const manifest = JSON.parse(puts[1].body.toString('utf8'));
  assert.equal(manifest.ciphertextSha256, up.ciphertextSha256);
  assert.ok(!('plaintextSha256' in manifest), 'no plaintext digest in manifest');
  assert.ok(!puts[1].body.toString('utf8').includes(SECRET));
  assert.ok(!puts[1].body.toString('utf8').includes(PASSPHRASE));

  const dest = join(dir, 'restored.tar.gz');
  const down = await downloadAndDecryptBackup({
    objectKey: up.objectKey, destPath: dest, config, sleep: async () => {},
  });
  assert.equal(down.plaintextSha256, up.plaintextSha256);
  assert.deepEqual(await readFile(dest), await readFile(archive));
});

test('OSS: native V1 signature verifies against the secret', async (t) => {
  const dir = await tempDir(t);
  const store = await fakeStore(t);
  const archive = join(dir, 'siteatlas-20261222-010000.tar.gz');
  await writeFile(archive, 'oss-archive-body');
  const config = parseOffsiteConfig(fullEnv('https://oss-cn-hangzhou.aliyuncs.com', 'oss'));
  // Fake store is path-based; OSS addressing is bucket-host based, so
  // point fetch at the fake while keeping the signed URL for asserts.
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url: String(url), opts });
    const path = new URL(url).pathname;
    return fetch(`${store.endpoint}${path}`, opts);
  };
  const up = await uploadEncryptedBackup({ archivePath: archive, config, fetchImpl, sleep: async () => {} });
  const put = seen.find((r) => r.opts.method === 'PUT' && r.url.endsWith('.enc'));
  assert.ok(put.url.includes('siteatlas-backups.oss-cn-hangzhou.aliyuncs.com'), 'virtual-hosted bucket addressing');
  const headers = put.opts.headers;
  const match = /^OSS test-access-key-id:(.+)$/.exec(headers.authorization);
  assert.ok(match, 'OSS V1 authorization shape');
  const stringToSign = `PUT\n${headers['content-md5']}\n${headers['content-type']}\n${headers.date}\n/siteatlas-backups/${up.objectKey}`;
  const expected = createHmac('sha1', SECRET).update(stringToSign).digest('base64');
  assert.equal(match[1], expected);
});

test('download refuses orphan object without manifest unless explicitly allowed', async (t) => {
  const dir = await tempDir(t);
  const store = await fakeStore(t);
  const archive = join(dir, 'siteatlas-20261222-020000.tar.gz');
  await writeFile(archive, 'orphan-body');
  const config = parseOffsiteConfig(fullEnv(store.endpoint, 's3'));
  const up = await uploadEncryptedBackup({ archivePath: archive, config, sleep: async () => {} });
  // Simulate interrupted upload: manifest never landed.
  for (const key of [...store.objects.keys()]) {
    if (key.endsWith('.manifest.json')) store.objects.delete(key);
  }
  await assert.rejects(
    downloadAndDecryptBackup({ objectKey: up.objectKey, destPath: join(dir, 'x.tar.gz'), config, sleep: async () => {} }),
    (e) => e.code === 'offsite_verify_failed',
  );
  const down = await downloadAndDecryptBackup({
    objectKey: up.objectKey, destPath: join(dir, 'x.tar.gz'), config, sleep: async () => {}, allowOrphan: true,
  });
  assert.equal(down.plaintextSha256, up.plaintextSha256);
});

test('upload with no config is honest not-configured, partial is invalid', async (t) => {
  const dir = await tempDir(t);
  const archive = join(dir, 'a.tar.gz');
  await writeFile(archive, 'x');
  await assert.rejects(
    uploadEncryptedBackup({ archivePath: archive, config: parseOffsiteConfig({}) }),
    (e) => e.code === 'offsite_not_configured',
  );
  await assert.rejects(
    uploadEncryptedBackup({
      archivePath: archive,
      config: parseOffsiteConfig({ SITEATLAS_OFFSITE_BUCKET: 'b' }),
    }),
    (e) => e.code === 'offsite_config_invalid',
  );
});

test('restore drill: fixture archive encrypts, decrypts, extracts and verifies', async (t) => {
  const dir = await tempDir(t);
  const fixture = await createDrillFixture({ destPath: join(dir, 'siteatlas-fixture.tar.gz') });
  const report = await runRestoreDrill({
    archivePath: fixture.archivePath,
    restoreDir: join(dir, 'restored'),
    passphrase: PASSPHRASE,
  });
  assert.equal(report.ok, true);
  assert.equal(report.archiveSha256, fixture.sha256);
  const check = Object.fromEntries(report.checks.map((c) => [c.name, c]));
  assert.equal(check['decrypt-sha256-identical'].ok, true);
  assert.equal(check['manifest-present'].ok, true);
  assert.equal(check['console-db-json-parses'].ok, true);
  assert.equal(check['mongo-dump-gzip'].ok, true);
  assert.equal(check['env-files-present-values-not-read'].count, 1);
  assert.ok(report.files.some((f) => f.path.endsWith('published/demo/index.html')));
  assert.ok(!JSON.stringify(report).includes('not-a-real-secret'), 'env values never in report');
});

test('restore drill: refuses non-empty target and path-traversal tar', async (t) => {
  const dir = await tempDir(t);
  const fixture = await createDrillFixture({ destPath: join(dir, 'f.tar.gz') });
  const occupied = join(dir, 'occupied');
  await mkdir(occupied);
  await writeFile(join(occupied, 'keep.txt'), 'keep');
  await assert.rejects(
    runRestoreDrill({ archivePath: fixture.archivePath, restoreDir: occupied, passphrase: PASSPHRASE }),
    (e) => e.code === 'offsite_drill_failed',
  );
  assert.equal(await readFile(join(occupied, 'keep.txt'), 'utf8'), 'keep');

  // Craft a tar with a ../ entry (GNU tar needs --transform or -P to
  // create it; use python tarfile for a faithful hostile archive).
  const evil = join(dir, 'evil.tar.gz');
  await execFileAsync('python3', ['-c', `
import tarfile, io, sys
with tarfile.open(sys.argv[1], 'w:gz') as tf:
    for name, data in [('MANIFEST.txt', b'x'), ('../escape.txt', b'pwned')]:
        info = tarfile.TarInfo(name)
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
`, evil]);
  await assert.rejects(
    runRestoreDrill({ archivePath: evil, restoreDir: join(dir, 'evil-out'), passphrase: PASSPHRASE }),
    (e) => e.code === 'offsite_drill_failed',
  );
  await assert.rejects(stat(join(dir, 'escape.txt')));
});

test('backup.sh: incomplete archive never uploaded, missing CLI fails loudly', async () => {
  const sh = await readFile(new URL('../ops/backup/siteatlas-backup.sh', import.meta.url), 'utf8');
  assert.match(sh, /if \[ "\$FAIL" -ne 0 \]; then[\s\S]*offsite upload skipped/);
  assert.match(sh, /ERROR offsite CLI not available[\s\S]*FAIL=1/);
  assert.match(sh, /3\) log "offsite backup pending: not configured/);
});

test('CLI status/drill run with zero credentials and leak nothing', async (t) => {
  const dir = await tempDir(t);
  const env = { ...process.env, SITEATLAS_OFFSITE_ENV_FILE: join(dir, 'absent.env') };
  for (const name of Object.keys(env)) {
    if (name.startsWith('SITEATLAS_OFFSITE_') && name !== 'SITEATLAS_OFFSITE_ENV_FILE') delete env[name];
  }
  const status = await execFileAsync('node', ['scripts/offsite-backup.mjs', 'status'], { env });
  const parsed = JSON.parse(status.stdout);
  assert.equal(parsed.configured, false);
  assert.ok(parsed.missing.length >= 6);

  const drill = await execFileAsync('node', ['scripts/offsite-backup.mjs', 'drill'], { env });
  const report = JSON.parse(drill.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.fixture, true);
});
