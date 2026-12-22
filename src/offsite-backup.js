// Offsite backup: env-reserved, client-side-encrypted upload/download for
// S3-compatible storage and Aliyun OSS, plus a local restore drill.
//
// Honest state: NO credentials live in this repo and none are required to
// run the drill or the tests. Until the owner fills
// /etc/siteatlas/offsite-backup.env (0600, on the server only — see
// ops/OFFSITE-BACKUP.md), parseOffsiteConfig reports `configured:false`
// with the *names* of the missing variables, never their values.
// A partially-filled config is an error, not a pending state, so a typo
// can never masquerade as "not set up yet" while backups silently stay
// on the same disk.
//
// Encryption happens before anything leaves the host: AES-256-GCM with a
// scrypt-derived key, random salt/IV per archive, the envelope header
// bound as GCM AAD. The object store only ever sees ciphertext plus a
// manifest sidecar (ciphertext digest/size/key id — no plaintext digest,
// no secrets). The manifest is uploaded LAST and is the commit marker:
// an encrypted object without a matching manifest is an orphan from an
// interrupted upload, never a usable backup.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, statfs, writeFile, lstat, readlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const OFFSITE_ENV_NAMES = Object.freeze([
  'SITEATLAS_OFFSITE_PROVIDER',
  'SITEATLAS_OFFSITE_ENDPOINT',
  'SITEATLAS_OFFSITE_REGION',
  'SITEATLAS_OFFSITE_BUCKET',
  'SITEATLAS_OFFSITE_PREFIX',
  'SITEATLAS_OFFSITE_ACCESS_KEY_ID',
  'SITEATLAS_OFFSITE_SECRET_ACCESS_KEY',
  'SITEATLAS_OFFSITE_SESSION_TOKEN',
  'SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE',
  'SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE_PREVIOUS',
  'SITEATLAS_OFFSITE_KEY_ID',
  'SITEATLAS_OFFSITE_PATH_STYLE',
]);

const REQUIRED = Object.freeze([
  'SITEATLAS_OFFSITE_PROVIDER',
  'SITEATLAS_OFFSITE_ENDPOINT',
  'SITEATLAS_OFFSITE_BUCKET',
  'SITEATLAS_OFFSITE_ACCESS_KEY_ID',
  'SITEATLAS_OFFSITE_SECRET_ACCESS_KEY',
  'SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE',
]);

const ERROR_MESSAGES = Object.freeze({
  offsite_not_configured: 'Offsite backup is not configured (missing env vars).',
  offsite_config_invalid: 'Offsite backup configuration is invalid.',
  offsite_encrypt_failed: 'Backup encryption failed.',
  offsite_decrypt_failed: 'Backup decryption failed (wrong passphrase or tampered data).',
  offsite_upload_failed: 'Offsite backup upload failed.',
  offsite_download_failed: 'Offsite backup download failed.',
  offsite_verify_failed: 'Offsite backup verification failed.',
  offsite_drill_failed: 'Local restore drill failed.',
});

export const OFFSITE_ERROR_CODES = Object.freeze(Object.keys(ERROR_MESSAGES));

export class OffsiteBackupError extends Error {
  constructor(code, detail) {
    const safe = Object.hasOwn(ERROR_MESSAGES, code) ? code : 'offsite_config_invalid';
    super(detail ? `${ERROR_MESSAGES[safe]} ${detail}` : ERROR_MESSAGES[safe]);
    this.name = 'OffsiteBackupError';
    this.code = safe;
  }
}

function envValue(env, name) {
  const v = env?.[name];
  return v === undefined || v === null ? '' : String(v).trim();
}

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

/**
 * Parse env into a config. Returns one of:
 *  { configured:false, partial:false, missing:[...names] }  nothing set
 *  { configured:false, partial:true,  missing:[...names] }  some set (error)
 *  { configured:true, provider, endpoint, region, bucket, prefix, ... }
 * Secret values are carried in the returned object for the transport
 * only; callers must never log the config object. Use offsiteStatus()
 * for anything user-visible.
 */
export function parseOffsiteConfig(env = process.env) {
  const values = Object.fromEntries(OFFSITE_ENV_NAMES.map((n) => [n, envValue(env, n)]));
  const missing = REQUIRED.filter((n) => !values[n]);
  const anySet = REQUIRED.some((n) => values[n]);
  if (missing.length) {
    return { configured: false, partial: anySet, missing };
  }
  const invalid = (why) => { throw new OffsiteBackupError('offsite_config_invalid', why); };

  const provider = values.SITEATLAS_OFFSITE_PROVIDER.toLowerCase();
  if (provider !== 's3' && provider !== 'oss') invalid('provider must be s3 or oss');

  let endpoint;
  try { endpoint = new URL(values.SITEATLAS_OFFSITE_ENDPOINT); } catch { invalid('endpoint is not a URL'); }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    invalid('endpoint must not carry credentials, query or fragment');
  }
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && isLoopbackHost(endpoint.hostname))) {
    invalid('endpoint must be https (http only for loopback tests)');
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '');

  const bucket = values.SITEATLAS_OFFSITE_BUCKET;
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('..')) {
    invalid('bucket name is invalid');
  }
  const prefix = (values.SITEATLAS_OFFSITE_PREFIX || 'siteatlas').replace(/^\/+|\/+$/g, '');
  if (!prefix || prefix.split('/').some((seg) => !/^[A-Za-z0-9._-]+$/.test(seg) || seg === '.' || seg === '..')) {
    invalid('prefix is invalid');
  }
  const region = values.SITEATLAS_OFFSITE_REGION || (provider === 's3' ? 'us-east-1' : '');
  if (provider === 's3' && !/^[a-z0-9-]+$/.test(region)) invalid('region is invalid');
  const keyId = values.SITEATLAS_OFFSITE_KEY_ID || 'primary';
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(keyId)) invalid('key id is invalid');
  if (values.SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE.length < 16) {
    invalid('encryption passphrase must be at least 16 characters');
  }
  const pathStyleRaw = values.SITEATLAS_OFFSITE_PATH_STYLE.toLowerCase();
  if (pathStyleRaw && !['true', '1', 'false', '0'].includes(pathStyleRaw)) invalid('path-style flag is invalid');
  // Path-style is the safer default for generic S3-compatible endpoints;
  // OSS always addresses <bucket>.<endpoint-host>.
  const pathStyle = provider === 'oss' ? false : pathStyleRaw !== 'false' && pathStyleRaw !== '0';
  if (!pathStyle && /^\d+\.\d+\.\d+\.\d+$/.test(endpoint.hostname)) {
    // Virtual-hosted addressing needs a DNS endpoint; an IP endpoint
    // would silently drop the bucket from the host (URL setter no-op).
    invalid('virtual-hosted addressing requires a DNS endpoint, not an IP');
  }

  return {
    configured: true,
    partial: false,
    missing: [],
    provider,
    endpoint: endpoint.toString().replace(/\/$/, ''),
    region,
    bucket,
    prefix,
    accessKeyId: values.SITEATLAS_OFFSITE_ACCESS_KEY_ID,
    secretAccessKey: values.SITEATLAS_OFFSITE_SECRET_ACCESS_KEY,
    sessionToken: values.SITEATLAS_OFFSITE_SESSION_TOKEN || '',
    passphrase: values.SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE,
    previousPassphrase: values.SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE_PREVIOUS || '',
    keyId,
    pathStyle,
  };
}

/** User-visible status: names and non-secret settings only, never values. */
export function offsiteStatus(env = process.env) {
  try {
    const cfg = parseOffsiteConfig(env);
    if (!cfg.configured) {
      return { configured: false, partial: cfg.partial, missing: cfg.missing };
    }
    return {
      configured: true,
      provider: cfg.provider,
      endpoint: cfg.endpoint,
      region: cfg.region,
      bucket: cfg.bucket,
      prefix: cfg.prefix,
      keyId: cfg.keyId,
      pathStyle: cfg.pathStyle,
      hasSessionToken: Boolean(cfg.sessionToken),
      hasPreviousPassphrase: Boolean(cfg.previousPassphrase),
    };
  } catch (err) {
    return { configured: false, partial: true, missing: [], error: err.code || 'offsite_config_invalid' };
  }
}

/**
 * Parse a KEY=VALUE env file without evaluating shell. Supports blank
 * lines, # comments and optional single/double quotes. Only known
 * SITEATLAS_OFFSITE_* names are kept.
 */
export function parseOffsiteEnvFile(text) {
  const out = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim().replace(/^export\s+/, '');
    if (!OFFSITE_ENV_NAMES.includes(name)) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      value = value.slice(1, -1);
    }
    out[name] = value;
  }
  return out;
}

// ---------------------------------------------------------------- crypto

const MAGIC = Buffer.from('SATLAS-ENC1\n', 'utf8');
const SCRYPT = Object.freeze({ N: 32768, r: 8, p: 1, keyLen: 32, maxmem: 128 * 1024 * 1024 });

function deriveKey(passphrase, salt, params) {
  return new Promise((resolveKey, reject) => {
    scrypt(passphrase, salt, params.keyLen, {
      N: params.N, r: params.r, p: params.p, maxmem: SCRYPT.maxmem,
    }, (err, key) => (err ? reject(err) : resolveKey(key)));
  });
}

function hashTap(hash) {
  return new Transform({
    transform(chunk, _enc, cb) { hash.update(chunk); cb(null, chunk); },
  });
}

async function sha256File(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hashTap(hash), async (source) => {
    for await (const _chunk of source) { /* drain */ }
  });
  return hash.digest('hex');
}

/**
 * Encrypt a file to `<destPath>` in the SATLAS-ENC1 envelope:
 *   MAGIC | uint32BE headerLen | header JSON | ciphertext | 16B GCM tag
 * Header (bound as AAD): {v, alg, kdf:{name,N,r,p,keyLen}, salt, iv, keyId}
 * Streams throughout — a backup never has to fit in RAM on the small host.
 * Returns { plaintextSha256, ciphertextSha256, plaintextBytes, ciphertextBytes }.
 */
export async function encryptBackupFile({ sourcePath, destPath, passphrase, keyId = 'primary' }) {
  if (!passphrase) throw new OffsiteBackupError('offsite_encrypt_failed', 'no passphrase');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = {
    v: 1,
    alg: 'aes-256-gcm',
    kdf: { name: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, keyLen: SCRYPT.keyLen },
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    keyId,
  };
  const headerJson = Buffer.from(JSON.stringify(header), 'utf8');
  const headerLen = Buffer.alloc(4);
  headerLen.writeUInt32BE(headerJson.length, 0);
  const aad = Buffer.concat([MAGIC, headerLen, headerJson]);

  const key = await deriveKey(passphrase, salt, SCRYPT);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);

  const plainHash = createHash('sha256');
  const cipherHash = createHash('sha256');
  let plaintextBytes = 0;
  const countTap = new Transform({
    transform(chunk, _enc, cb) { plaintextBytes += chunk.length; cb(null, chunk); },
  });

  const tmpPath = `${destPath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    const out = createWriteStream(tmpPath, { mode: 0o600 });
    out.write(aad);
    cipherHash.update(aad);
    await pipeline(
      createReadStream(sourcePath),
      countTap,
      hashTap(plainHash),
      cipher,
      hashTap(cipherHash),
      out,
      { end: false },
    );
    const tag = cipher.getAuthTag();
    cipherHash.update(tag);
    await new Promise((res, rej) => { out.end(tag, (err) => (err ? rej(err) : res())); });
    await rename(tmpPath, destPath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    if (err instanceof OffsiteBackupError) throw err;
    throw new OffsiteBackupError('offsite_encrypt_failed', err.code || err.name);
  } finally {
    key.fill(0);
  }
  const { size } = await stat(destPath);
  return {
    plaintextSha256: plainHash.digest('hex'),
    ciphertextSha256: cipherHash.digest('hex'),
    plaintextBytes,
    ciphertextBytes: size,
    keyId,
  };
}

function validateKdfParams(kdf) {
  // Bound attacker-controlled header params so a hostile object cannot
  // turn restore into a memory/CPU denial of service.
  if (!kdf || kdf.name !== 'scrypt') return false;
  const { N, r, p, keyLen } = kdf;
  return Number.isInteger(N) && N >= 16384 && N <= 262144 && (N & (N - 1)) === 0
    && Number.isInteger(r) && r >= 1 && r <= 16
    && Number.isInteger(p) && p >= 1 && p <= 4
    && keyLen === 32;
}

/**
 * Decrypt a SATLAS-ENC1 file. Tries `passphrase`, then
 * `previousPassphrase` (key rotation: old backups stay readable).
 * Fail-closed: plaintext is written to a temp file and only renamed
 * into place after the GCM tag verifies, so a tampered object or a
 * wrong passphrase never leaves half-decrypted data behind.
 */
export async function decryptBackupFile({ sourcePath, destPath, passphrase, previousPassphrase = '' }) {
  const candidates = [passphrase, previousPassphrase].filter(Boolean);
  if (!candidates.length) throw new OffsiteBackupError('offsite_decrypt_failed', 'no passphrase');
  let lastError;
  for (const candidate of candidates) {
    try {
      return await decryptOnce(sourcePath, destPath, candidate);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof OffsiteBackupError
    ? lastError
    : new OffsiteBackupError('offsite_decrypt_failed');
}

async function decryptOnce(sourcePath, destPath, passphrase) {
  const { size } = await stat(sourcePath);
  const head = Buffer.alloc(MAGIC.length + 4);
  await readRange(sourcePath, head, 0);
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new OffsiteBackupError('offsite_decrypt_failed', 'not a SATLAS-ENC1 file');
  }
  const headerLen = head.readUInt32BE(MAGIC.length);
  if (headerLen < 2 || headerLen > 8192) throw new OffsiteBackupError('offsite_decrypt_failed', 'bad header');
  const headerJson = Buffer.alloc(headerLen);
  await readRange(sourcePath, headerJson, MAGIC.length + 4);
  let header;
  try { header = JSON.parse(headerJson.toString('utf8')); } catch {
    throw new OffsiteBackupError('offsite_decrypt_failed', 'bad header');
  }
  if (header.v !== 1 || header.alg !== 'aes-256-gcm' || !validateKdfParams(header.kdf)) {
    throw new OffsiteBackupError('offsite_decrypt_failed', 'unsupported envelope');
  }
  const salt = Buffer.from(String(header.salt || ''), 'base64');
  const iv = Buffer.from(String(header.iv || ''), 'base64');
  if (salt.length < 16 || salt.length > 64 || iv.length !== 12) {
    throw new OffsiteBackupError('offsite_decrypt_failed', 'bad salt/iv');
  }
  const dataStart = MAGIC.length + 4 + headerLen;
  const tagStart = size - 16;
  if (tagStart < dataStart) throw new OffsiteBackupError('offsite_decrypt_failed', 'truncated');
  const tag = Buffer.alloc(16);
  await readRange(sourcePath, tag, tagStart);

  const key = await deriveKey(passphrase, salt, header.kdf);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.concat([MAGIC, head.subarray(MAGIC.length), headerJson]));
  decipher.setAuthTag(tag);

  const plainHash = createHash('sha256');
  let plaintextBytes = 0;
  const countTap = new Transform({
    transform(chunk, _enc, cb) { plaintextBytes += chunk.length; cb(null, chunk); },
  });
  const tmpPath = `${destPath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    const { Readable } = await import('node:stream');
    const ciphertext = tagStart > dataStart
      ? createReadStream(sourcePath, { start: dataStart, end: tagStart - 1 })
      : Readable.from([]); // empty plaintext: zero ciphertext bytes
    await pipeline(
      ciphertext,
      decipher,
      countTap,
      hashTap(plainHash),
      createWriteStream(tmpPath, { mode: 0o600 }),
    );
    await rename(tmpPath, destPath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw new OffsiteBackupError('offsite_decrypt_failed', 'authentication failed');
  } finally {
    key.fill(0);
  }
  return {
    plaintextSha256: plainHash.digest('hex'),
    plaintextBytes,
    keyId: typeof header.keyId === 'string' ? header.keyId : '',
  };
}

async function readRange(path, buffer, position) {
  const { open } = await import('node:fs/promises');
  const handle = await open(path, 'r');
  try {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
    if (bytesRead !== buffer.length) throw new OffsiteBackupError('offsite_decrypt_failed', 'truncated');
  } finally {
    await handle.close();
  }
}

// ------------------------------------------------------------- transport

function objectUrl(cfg, key) {
  const endpoint = new URL(cfg.endpoint);
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  if (cfg.pathStyle) {
    endpoint.pathname = `${endpoint.pathname}/${cfg.bucket}/${encodedKey}`;
  } else {
    endpoint.hostname = `${cfg.bucket}.${endpoint.hostname}`;
    endpoint.pathname = `${endpoint.pathname}/${encodedKey}`;
  }
  return endpoint;
}

function hmac(key, data, encoding) {
  return createHmac('sha256', key).update(data).digest(encoding);
}

/** AWS SigV4 headers for one request. Exported for tests. */
export function signS3Request({ cfg, method, url, payloadSha256, now = new Date() }) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const headers = {
    host: url.host,
    'x-amz-content-sha256': payloadSha256,
    'x-amz-date': amzDate,
  };
  if (cfg.sessionToken) headers['x-amz-security-token'] = cfg.sessionToken;
  const signedNames = Object.keys(headers).sort();
  const canonicalHeaders = signedNames.map((n) => `${n}:${headers[n].trim()}\n`).join('');
  const canonicalRequest = [
    method,
    url.pathname,
    url.searchParams.toString(),
    canonicalHeaders,
    signedNames.join(';'),
    payloadSha256,
  ].join('\n');
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate, scope,
    createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = hmac(kSigning, stringToSign, 'hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, `
      + `SignedHeaders=${signedNames.join(';')}, Signature=${signature}`,
  };
}

/** Aliyun OSS V1 signature headers for one request. Exported for tests. */
export function signOssRequest({ cfg, method, key, contentMd5 = '', contentType = '', now = new Date() }) {
  const date = now.toUTCString();
  const ossHeaders = {};
  if (cfg.sessionToken) ossHeaders['x-oss-security-token'] = cfg.sessionToken;
  const canonicalOss = Object.keys(ossHeaders).sort()
    .map((n) => `${n}:${ossHeaders[n]}\n`).join('');
  const canonicalResource = `/${cfg.bucket}/${key}`;
  const stringToSign = `${method}\n${contentMd5}\n${contentType}\n${date}\n${canonicalOss}${canonicalResource}`;
  const signature = createHmac('sha1', cfg.secretAccessKey).update(stringToSign).digest('base64');
  return {
    date,
    ...(contentMd5 ? { 'content-md5': contentMd5 } : {}),
    ...(contentType ? { 'content-type': contentType } : {}),
    ...ossHeaders,
    authorization: `OSS ${cfg.accessKeyId}:${signature}`,
  };
}

async function requestWithRetry(fn, { attempts = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fn();
      if (res.status >= 500 && attempt < attempts) {
        await res.arrayBuffer().catch(() => {});
        await sleep(250 * 2 ** (attempt - 1));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt >= attempts) throw err;
      await sleep(250 * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

async function hashFile(path, algorithm, encoding = 'hex') {
  const hash = createHash(algorithm);
  await pipeline(createReadStream(path), hashTap(hash), async (source) => {
    for await (const _chunk of source) { /* drain */ }
  });
  return hash.digest(encoding);
}

async function putObject(cfg, key, bodyPathOrBuffer, { contentType, fetchImpl, sleep } = {}) {
  const url = objectUrl(cfg, key);
  const isBuffer = Buffer.isBuffer(bodyPathOrBuffer);
  // Real uploads stream from disk (the archive must not have to fit in
  // RAM on the 1.8 GiB host). Buffering only happens for the small
  // manifest, or when a fetch implementation is injected (tests).
  const streamFromDisk = !isBuffer && fetchImpl === fetch;
  const bodyBytes = isBuffer ? bodyPathOrBuffer
    : streamFromDisk ? null : await readFile(bodyPathOrBuffer);
  const payloadSha256 = bodyBytes
    ? createHash('sha256').update(bodyBytes).digest('hex')
    : await hashFile(bodyPathOrBuffer, 'sha256');
  const contentMd5 = bodyBytes
    ? createHash('md5').update(bodyBytes).digest('base64')
    : await hashFile(bodyPathOrBuffer, 'md5', 'base64');
  const size = bodyBytes ? bodyBytes.length : (await stat(bodyPathOrBuffer)).size;
  const sign = () => (cfg.provider === 'oss'
    ? signOssRequest({ cfg, method: 'PUT', key, contentMd5, contentType })
    : { ...signS3Request({ cfg, method: 'PUT', url, payloadSha256 }), 'content-type': contentType });

  if (streamFromDisk) {
    const { request } = await import(url.protocol === 'https:' ? 'node:https' : 'node:http');
    const result = await requestWithRetry(() => new Promise((resolveReq, rejectReq) => {
      const req = request(url, {
        method: 'PUT',
        headers: { ...sign(), 'content-length': size },
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolveReq({
          status: res.statusCode,
          ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: { get: (n) => res.headers[n.toLowerCase()] || '' },
          arrayBuffer: async () => Buffer.concat(chunks),
        }));
      });
      req.on('error', rejectReq);
      createReadStream(bodyPathOrBuffer).on('error', rejectReq).pipe(req);
    }), { sleep });
    if (!result.ok) {
      throw new OffsiteBackupError('offsite_upload_failed', `PUT ${key} -> HTTP ${result.status}`);
    }
    return { etag: result.headers.get('etag') || '', bytes: size, sha256: payloadSha256 };
  }

  const res = await requestWithRetry(
    () => fetchImpl(url, { method: 'PUT', headers: sign(), body: bodyBytes }),
    { sleep },
  );
  if (!res.ok) {
    await res.arrayBuffer().catch(() => {});
    throw new OffsiteBackupError('offsite_upload_failed', `PUT ${key} -> HTTP ${res.status}`);
  }
  await res.arrayBuffer().catch(() => {});
  return { etag: res.headers.get('etag') || '', bytes: size, sha256: payloadSha256 };
}

async function headObject(cfg, key, { fetchImpl, sleep } = {}) {
  const url = objectUrl(cfg, key);
  const emptySha = createHash('sha256').update('').digest('hex');
  const res = await requestWithRetry(() => {
    const headers = cfg.provider === 'oss'
      ? signOssRequest({ cfg, method: 'HEAD', key })
      : signS3Request({ cfg, method: 'HEAD', url, payloadSha256: emptySha });
    return fetchImpl(url, { method: 'HEAD', headers });
  }, { sleep });
  if (res.status === 404) return null;
  if (!res.ok) throw new OffsiteBackupError('offsite_verify_failed', `HEAD ${key} -> HTTP ${res.status}`);
  return {
    bytes: Number(res.headers.get('content-length') || NaN),
    etag: res.headers.get('etag') || '',
  };
}

async function getObjectToFile(cfg, key, destPath, { fetchImpl, sleep } = {}) {
  const url = objectUrl(cfg, key);
  const emptySha = createHash('sha256').update('').digest('hex');
  const res = await requestWithRetry(() => {
    const headers = cfg.provider === 'oss'
      ? signOssRequest({ cfg, method: 'GET', key })
      : signS3Request({ cfg, method: 'GET', url, payloadSha256: emptySha });
    return fetchImpl(url, { method: 'GET', headers });
  }, { sleep });
  if (!res.ok || !res.body) {
    await res.arrayBuffer().catch(() => {});
    throw new OffsiteBackupError('offsite_download_failed', `GET ${key} -> HTTP ${res.status}`);
  }
  const hash = createHash('sha256');
  let bytes = 0;
  const tap = new Transform({
    transform(chunk, _enc, cb) { bytes += chunk.length; hash.update(chunk); cb(null, chunk); },
  });
  const tmpPath = `${destPath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    const { Readable } = await import('node:stream');
    await pipeline(Readable.fromWeb(res.body), tap, createWriteStream(tmpPath, { mode: 0o600 }));
    await rename(tmpPath, destPath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw new OffsiteBackupError('offsite_download_failed', err.code || err.name);
  }
  return { bytes, sha256: hash.digest('hex') };
}

function requireConfigured(cfg) {
  if (!cfg?.configured) {
    throw new OffsiteBackupError(
      cfg?.partial ? 'offsite_config_invalid' : 'offsite_not_configured',
      cfg?.missing?.length ? `missing: ${cfg.missing.join(', ')}` : '',
    );
  }
  return cfg;
}

/**
 * Encrypt `archivePath` and upload it, then its manifest (commit
 * marker), verifying each with HEAD. Object key embeds a ciphertext
 * digest prefix so a re-upload of different content never overwrites
 * an earlier backup; re-uploading identical ciphertext is idempotent.
 * The local archive is never touched.
 */
export async function uploadEncryptedBackup({ archivePath, config, fetchImpl = fetch, sleep, now = new Date() }) {
  const cfg = requireConfigured(config);
  const archiveStat = await stat(archivePath).catch(() => {
    throw new OffsiteBackupError('offsite_upload_failed', 'archive not found');
  });
  // Precheck temp space: ciphertext lives next to the archive briefly.
  try {
    const fsStat = await statfs(dirname(resolve(archivePath)));
    const free = Number(fsStat.bavail) * Number(fsStat.bsize);
    if (free < archiveStat.size * 1.1) {
      throw new OffsiteBackupError('offsite_upload_failed', 'insufficient temp disk space');
    }
  } catch (err) {
    if (err instanceof OffsiteBackupError) throw err;
    // statfs unavailable: proceed, encryption will fail loudly if full.
  }

  const workDir = await mkdtemp(join(tmpdir(), 'siteatlas-offsite-'));
  try {
    const encPath = join(workDir, `${basename(archivePath)}.enc`);
    const enc = await encryptBackupFile({
      sourcePath: archivePath, destPath: encPath, passphrase: cfg.passphrase, keyId: cfg.keyId,
    });
    const stamp = basename(archivePath).replace(/\.tar\.gz$/, '').replace(/[^A-Za-z0-9._-]/g, '-');
    const objectKey = `${cfg.prefix}/${stamp}-${enc.ciphertextSha256.slice(0, 12)}.tar.gz.enc`;
    const manifestKey = `${objectKey}.manifest.json`;

    const put = await putObject(cfg, objectKey, encPath, {
      contentType: 'application/octet-stream', fetchImpl, sleep,
    });
    const head = await headObject(cfg, objectKey, { fetchImpl, sleep });
    if (!head || head.bytes !== enc.ciphertextBytes) {
      throw new OffsiteBackupError('offsite_verify_failed', 'uploaded object size mismatch');
    }

    const manifest = {
      v: 1,
      kind: 'siteatlas-offsite-backup',
      objectKey,
      archiveName: basename(archivePath),
      ciphertextSha256: enc.ciphertextSha256,
      ciphertextBytes: enc.ciphertextBytes,
      plaintextBytes: enc.plaintextBytes,
      keyId: cfg.keyId,
      envelope: 'SATLAS-ENC1 aes-256-gcm scrypt',
      createdAt: now.toISOString(),
    };
    await putObject(cfg, manifestKey, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'), {
      contentType: 'application/json', fetchImpl, sleep,
    });
    const manifestHead = await headObject(cfg, manifestKey, { fetchImpl, sleep });
    if (!manifestHead) throw new OffsiteBackupError('offsite_verify_failed', 'manifest missing after upload');

    return {
      objectKey,
      manifestKey,
      ciphertextSha256: enc.ciphertextSha256,
      ciphertextBytes: enc.ciphertextBytes,
      plaintextSha256: enc.plaintextSha256,
      plaintextBytes: enc.plaintextBytes,
      etag: put.etag,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Download an encrypted object (+manifest when present), verify the
 * ciphertext digest against the manifest, then decrypt to `destPath`.
 * Without a manifest the object is treated as an uncommitted orphan
 * unless `allowOrphan` is set explicitly.
 */
export async function downloadAndDecryptBackup({
  objectKey, destPath, config, fetchImpl = fetch, sleep, allowOrphan = false,
}) {
  const cfg = requireConfigured(config);
  if (!objectKey || objectKey.split('/').some((s) => s === '..' || s === '')) {
    throw new OffsiteBackupError('offsite_download_failed', 'invalid object key');
  }
  const workDir = await mkdtemp(join(tmpdir(), 'siteatlas-offsite-'));
  try {
    let manifest = null;
    const manifestPath = join(workDir, 'manifest.json');
    try {
      await getObjectToFile(cfg, `${objectKey}.manifest.json`, manifestPath, { fetchImpl, sleep });
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch (err) {
      if (!allowOrphan) {
        throw new OffsiteBackupError('offsite_verify_failed',
          'no manifest for object (uncommitted orphan?) — pass allowOrphan to override');
      }
    }
    if (manifest && manifest.objectKey !== objectKey) {
      throw new OffsiteBackupError('offsite_verify_failed', 'manifest object key mismatch');
    }
    const encPath = join(workDir, 'backup.tar.gz.enc');
    const got = await getObjectToFile(cfg, objectKey, encPath, { fetchImpl, sleep });
    if (manifest) {
      if (got.sha256 !== manifest.ciphertextSha256 || got.bytes !== manifest.ciphertextBytes) {
        throw new OffsiteBackupError('offsite_verify_failed', 'ciphertext digest/size mismatch vs manifest');
      }
    }
    const dec = await decryptBackupFile({
      sourcePath: encPath,
      destPath,
      passphrase: cfg.passphrase,
      previousPassphrase: cfg.previousPassphrase,
    });
    return { ...dec, manifest, ciphertextSha256: got.sha256, ciphertextBytes: got.bytes };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------- restore drill

async function listTarEntries(archivePath) {
  // -tzf names only; -tvzf for types/link targets. execFile, no shell.
  const { stdout: names } = await execFileAsync('tar', ['-tzf', archivePath], { maxBuffer: 64 * 1024 * 1024 });
  const { stdout: verbose } = await execFileAsync('tar', ['-tvzf', archivePath], { maxBuffer: 64 * 1024 * 1024 });
  const nameList = names.split('\n').filter(Boolean);
  const verboseLines = verbose.split('\n').filter(Boolean);
  return nameList.map((name, i) => ({ name, verbose: verboseLines[i] || '' }));
}

function assertSafeTarEntries(entries) {
  for (const { name, verbose } of entries) {
    const normalized = name.replace(/^\.\//, '');
    if (isAbsolute(name) || normalized.split('/').includes('..')) {
      throw new OffsiteBackupError('offsite_drill_failed', `unsafe tar entry: ${name}`);
    }
    const type = verbose.charAt(0);
    if (type === 'h') {
      throw new OffsiteBackupError('offsite_drill_failed', `hardlink entry refused: ${name}`);
    }
    if (type === 'l') {
      const target = verbose.split(' -> ')[1] || '';
      if (!target || isAbsolute(target) || target.split('/').includes('..')) {
        throw new OffsiteBackupError('offsite_drill_failed', `unsafe symlink entry: ${name}`);
      }
    }
    if (type && !['-', 'd', 'l'].includes(type)) {
      throw new OffsiteBackupError('offsite_drill_failed', `special file entry refused: ${name}`);
    }
  }
}

async function hashTree(root) {
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        files.push({ path: relative(root, full), sha256: await sha256File(full), bytes: (await stat(full)).size });
      } else if (entry.isSymbolicLink()) {
        const target = await readlink(full);
        const resolved = resolve(dirname(full), target);
        if (resolved !== root && !resolved.startsWith(root + sep)) {
          throw new OffsiteBackupError('offsite_drill_failed', `symlink escapes restore dir: ${relative(root, full)}`);
        }
        files.push({ path: relative(root, full), symlink: target });
      }
    }
  }
  await walk(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Local restore drill — proves an archive can come back, with no cloud
 * credentials involved:
 *   archive.tar.gz -> encrypt -> decrypt -> sha256 identical ->
 *   tar listing safety check -> extract into an isolated EMPTY dir ->
 *   MANIFEST.txt present, console db.json parses (when present),
 *   mongo dump gzip magic (when present), per-file hash report.
 * Never writes outside `restoreDir`, refuses a non-empty target, and
 * refuses production-looking target paths.
 */
export async function runRestoreDrill({
  archivePath,
  restoreDir,
  passphrase,
  keyId = 'drill',
  requireManifest = true,
}) {
  if (!passphrase || passphrase.length < 16) {
    throw new OffsiteBackupError('offsite_drill_failed', 'drill passphrase must be at least 16 characters');
  }
  const target = resolve(restoreDir);
  if (['/', '/var', '/var/lib', '/etc', '/opt'].includes(target)
    || target.startsWith('/var/lib/siteatlas')
    || target.startsWith('/etc/siteatlas')) {
    throw new OffsiteBackupError('offsite_drill_failed', 'refusing production-looking restore target');
  }
  await mkdir(target, { recursive: true });
  if ((await readdir(target)).length) {
    throw new OffsiteBackupError('offsite_drill_failed', 'restore target is not empty');
  }
  const archiveSha256 = await sha256File(archivePath).catch(() => {
    throw new OffsiteBackupError('offsite_drill_failed', 'archive not found');
  });

  const workDir = await mkdtemp(join(tmpdir(), 'siteatlas-drill-'));
  const checks = [];
  try {
    const encPath = join(workDir, 'drill.tar.gz.enc');
    const decPath = join(workDir, 'drill.tar.gz');
    const enc = await encryptBackupFile({ sourcePath: archivePath, destPath: encPath, passphrase, keyId });
    checks.push({ name: 'encrypt', ok: true, ciphertextBytes: enc.ciphertextBytes });
    const dec = await decryptBackupFile({ sourcePath: encPath, destPath: decPath, passphrase });
    if (dec.plaintextSha256 !== archiveSha256) {
      throw new OffsiteBackupError('offsite_drill_failed', 'decrypted archive sha256 differs from original');
    }
    checks.push({ name: 'decrypt-sha256-identical', ok: true });

    const entries = await listTarEntries(decPath).catch((err) => {
      if (err instanceof OffsiteBackupError) throw err;
      throw new OffsiteBackupError('offsite_drill_failed', 'archive is not a readable .tar.gz');
    });
    assertSafeTarEntries(entries);
    checks.push({ name: 'tar-entries-safe', ok: true, entries: entries.length });

    await execFileAsync('tar', ['-xzf', decPath, '-C', target, '--no-same-owner', '--no-same-permissions'],
      { maxBuffer: 16 * 1024 * 1024 }).catch(() => {
      throw new OffsiteBackupError('offsite_drill_failed', 'tar extraction failed');
    });
    checks.push({ name: 'extract-isolated', ok: true });

    const files = await hashTree(target);
    const byPath = new Map(files.map((f) => [f.path, f]));
    const hasManifest = byPath.has('MANIFEST.txt');
    if (requireManifest && !hasManifest) {
      throw new OffsiteBackupError('offsite_drill_failed', 'MANIFEST.txt missing from archive');
    }
    checks.push({ name: 'manifest-present', ok: hasManifest, required: requireManifest });

    const dbJson = [...byPath.keys()].find((p) => p.endsWith('siteatlas-console/db.json'));
    if (dbJson) {
      JSON.parse(await readFile(join(target, dbJson), 'utf8'));
      checks.push({ name: 'console-db-json-parses', ok: true, path: dbJson });
    } else {
      checks.push({ name: 'console-db-json-parses', ok: false, skipped: 'not in archive' });
    }

    const mongo = [...byPath.keys()].find((p) => p.endsWith('lanfeng-mongodump.archive.gz'));
    if (mongo) {
      const magic = Buffer.alloc(2);
      await readRange(join(target, mongo), magic, 0);
      const ok = magic[0] === 0x1f && magic[1] === 0x8b;
      if (!ok) throw new OffsiteBackupError('offsite_drill_failed', 'mongo dump is not gzip');
      checks.push({ name: 'mongo-dump-gzip', ok: true, path: mongo });
    } else {
      checks.push({ name: 'mongo-dump-gzip', ok: false, skipped: 'not in archive' });
    }

    const envFiles = files.filter((f) => /(^|\/)(env-files|etc\/siteatlas)\//.test(f.path) && f.path.endsWith('.env'));
    checks.push({
      name: 'env-files-present-values-not-read',
      ok: envFiles.length > 0,
      count: envFiles.length,
      paths: envFiles.map((f) => f.path),
    });

    return {
      ok: true,
      archive: basename(archivePath),
      archiveSha256,
      archiveBytes: (await stat(archivePath)).size,
      restoreDir: target,
      fileCount: files.filter((f) => f.sha256).length,
      files,
      checks,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Build a synthetic backup archive shaped like the real one (drill/tests). */
export async function createDrillFixture({ destPath }) {
  const stage = await mkdtemp(join(tmpdir(), 'siteatlas-fixture-'));
  try {
    await mkdir(join(stage, 'var/lib/siteatlas-console/published/demo'), { recursive: true });
    await mkdir(join(stage, 'mongo'), { recursive: true });
    await mkdir(join(stage, 'etc/nginx'), { recursive: true });
    await mkdir(join(stage, 'env-files'), { recursive: true });
    await writeFile(join(stage, 'MANIFEST.txt'), 'backup_time=fixture\nhostname=drill\n');
    await writeFile(join(stage, 'var/lib/siteatlas-console/db.json'),
      JSON.stringify({ projects: [{ id: 'demo', slug: 'demo' }] }));
    await writeFile(join(stage, 'var/lib/siteatlas-console/published/demo/index.html'),
      '<!doctype html><title>demo</title>\n');
    await writeFile(join(stage, 'var/lib/siteatlas-console/official-inquiries.jsonl'), '');
    // gzip magic + minimal body; drill only checks the magic, like a
    // real mongodump --archive --gzip header.
    const { gzipSync } = await import('node:zlib');
    await writeFile(join(stage, 'mongo/lanfeng-mongodump.archive.gz'), gzipSync(Buffer.from('fixture-mongo-archive')));
    await writeFile(join(stage, 'etc/nginx/nginx.conf'), 'events {}\n');
    await writeFile(join(stage, 'env-files/console.env'), 'EXAMPLE_ONLY=not-a-real-secret\n');
    await mkdir(dirname(resolve(destPath)), { recursive: true });
    await execFileAsync('tar', ['-czf', resolve(destPath), '-C', stage, '.']);
    return { archivePath: resolve(destPath), sha256: await sha256File(destPath) };
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

export { sha256File };
