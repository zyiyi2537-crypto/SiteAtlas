#!/usr/bin/env node
// Offsite backup CLI (env-reserved; no credentials in repo).
//
//   node scripts/offsite-backup.mjs status
//   node scripts/offsite-backup.mjs upload <archive.tar.gz>
//   node scripts/offsite-backup.mjs download <object-key> <dest.tar.gz> [--allow-orphan]
//   node scripts/offsite-backup.mjs drill [--archive <a.tar.gz> | --fixture] [--restore-dir <dir>] [--keep]
//
// Config comes from the environment, overlaid by
// $SITEATLAS_OFFSITE_ENV_FILE (default /etc/siteatlas/offsite-backup.env
// when it exists). The env file is parsed, never shell-evaluated.
// `status` prints only variable *names* that are missing — never values.
// Exit codes: 0 ok / honestly-not-configured for status+drill,
// 2 partial-or-invalid config, 1 operation failure.
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  OffsiteBackupError,
  createDrillFixture,
  downloadAndDecryptBackup,
  offsiteStatus,
  parseOffsiteConfig,
  parseOffsiteEnvFile,
  runRestoreDrill,
  uploadEncryptedBackup,
} from '../src/offsite-backup.js';

async function loadEnv() {
  const envFile = process.env.SITEATLAS_OFFSITE_ENV_FILE || '/etc/siteatlas/offsite-backup.env';
  let fromFile = {};
  if (existsSync(envFile)) {
    fromFile = parseOffsiteEnvFile(await readFile(envFile, 'utf8'));
  }
  // Explicit process env wins over the file.
  return { ...fromFile, ...process.env };
}

function fail(err) {
  const code = err instanceof OffsiteBackupError ? err.code : 'offsite_operation_failed';
  console.error(JSON.stringify({ ok: false, error: code, message: err.message }));
  process.exit(code === 'offsite_config_invalid' || code === 'offsite_not_configured' ? 2 : 1);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const env = await loadEnv();

  if (command === 'status') {
    console.log(JSON.stringify(offsiteStatus(env), null, 2));
    return;
  }

  if (command === 'upload') {
    const archivePath = args[0];
    if (!archivePath) throw new OffsiteBackupError('offsite_upload_failed', 'usage: upload <archive.tar.gz>');
    const config = parseOffsiteConfig(env);
    if (!config.configured && !config.partial) {
      // Honest pending: nothing set at all. Distinct exit so callers
      // (backup.sh) can log-and-continue vs partial-config failure.
      console.log(JSON.stringify({ ok: false, pending: true, missing: config.missing }));
      process.exit(3);
    }
    const result = await uploadEncryptedBackup({ archivePath, config });
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    return;
  }

  if (command === 'download') {
    const [objectKey, destPath] = args;
    if (!objectKey || !destPath) {
      throw new OffsiteBackupError('offsite_download_failed', 'usage: download <object-key> <dest.tar.gz>');
    }
    const result = await downloadAndDecryptBackup({
      objectKey,
      destPath,
      config: parseOffsiteConfig(env),
      allowOrphan: args.includes('--allow-orphan'),
    });
    console.log(JSON.stringify({
      ok: true,
      plaintextSha256: result.plaintextSha256,
      plaintextBytes: result.plaintextBytes,
      keyId: result.keyId,
      manifestCreatedAt: result.manifest?.createdAt || null,
    }, null, 2));
    return;
  }

  if (command === 'drill') {
    const get = (flag) => {
      const i = args.indexOf(flag);
      return i >= 0 ? args[i + 1] : '';
    };
    const keep = args.includes('--keep');
    const workDir = await mkdtemp(join(tmpdir(), 'siteatlas-drill-cli-'));
    try {
      let archivePath = get('--archive');
      if (!archivePath) {
        // Default: synthetic fixture shaped like a real backup, so the
        // drill runs anywhere with zero credentials and zero prod data.
        const fixture = await createDrillFixture({ destPath: join(workDir, 'siteatlas-fixture.tar.gz') });
        archivePath = fixture.archivePath;
      }
      const restoreDir = get('--restore-dir') || join(workDir, 'restored');
      const passphrase = env.SITEATLAS_OFFSITE_ENCRYPTION_PASSPHRASE
        || 'drill-only-passphrase-not-a-real-secret';
      const report = await runRestoreDrill({
        archivePath,
        restoreDir,
        passphrase,
        requireManifest: !args.includes('--allow-missing-manifest'),
      });
      console.log(JSON.stringify({ ...report, fixture: !get('--archive') }, null, 2));
      if (!keep && !get('--restore-dir')) {
        await rm(restoreDir, { recursive: true, force: true });
      }
    } finally {
      if (!keep) await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
    return;
  }

  console.error('usage: offsite-backup.mjs status|upload <archive>|download <key> <dest>|drill [--archive <a>|--fixture] [--restore-dir <dir>] [--keep]');
  process.exit(64);
}

main().catch(fail);
