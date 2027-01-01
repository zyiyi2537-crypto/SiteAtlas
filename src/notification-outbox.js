import { randomUUID } from 'node:crypto';

import {
  SMTP_ENV_NAMES,
  SMTP_ERROR_CODES,
  parseSmtpConfig,
  sendSmtpMail,
} from './smtp-transport.js';

const SMTP_ERROR_CODE_SET = new Set(SMTP_ERROR_CODES);

function envValue(env, name) {
  return env && env[name] !== undefined && env[name] !== null
    ? String(env[name]).trim()
    : '';
}

function normalizeNow(now) {
  const value = typeof now === 'function' ? now() : now;
  const date = value === undefined || value === null
    ? new Date()
    : value instanceof Date
      ? value
      : new Date(value);

  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('now must provide a valid date');
  }
  return date.toISOString();
}

function getWebhookConfig(env) {
  const rawUrl = envValue(env, 'NOTIFY_WEBHOOK_URL')
    || envValue(env, 'MAIL_WEBHOOK_URL');

  if (!rawUrl) return { configured: false, url: null };

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { configured: true, url: null };
    }
    return { configured: true, url: parsed.toString() };
  } catch {
    return { configured: true, url: null };
  }
}

function resolveChannelStatus(env = {}) {
  const smtpReserved = SMTP_ENV_NAMES.filter((name) => envValue(env, name) !== '');
  const webhook = getWebhookConfig(env);

  // Webhook takes precedence, including invalid webhook configuration.
  if (webhook.configured) {
    if (!webhook.url) {
      return {
        status: {
          configured: false,
          channel: null,
          state: 'invalid_config',
          reasons: ['invalid_webhook_url'],
          envReserved: smtpReserved,
        },
        webhookUrl: null,
      };
    }

    return {
      status: {
        configured: true,
        channel: 'webhook',
        state: 'ready',
        reasons: [],
        envReserved: smtpReserved,
      },
      webhookUrl: webhook.url,
    };
  }

  const smtp = parseSmtpConfig(env);

  if (smtp.config) {
    return {
      status: {
        configured: true,
        channel: 'smtp',
        state: 'ready',
        reasons: [],
        envReserved: smtpReserved,
      },
      webhookUrl: null,
      smtpConfig: smtp.config,
    };
  }

  if (!smtp.reasons.includes('incomplete_smtp_config')) {
    return {
      status: {
        configured: false,
        channel: 'smtp',
        state: 'invalid_config',
        reasons: smtp.reasons,
        envReserved: smtpReserved,
      },
      webhookUrl: null,
    };
  }

  return {
    status: {
      configured: false,
      channel: null,
      state: 'not_configured',
      reasons: [
        smtpReserved.length
          ? 'incomplete_smtp_config'
          : 'no_notification_channel_configured',
      ],
      envReserved: smtpReserved,
    },
    webhookUrl: null,
  };
}

export function notificationChannelStatus(env = {}) {
  return resolveChannelStatus(env).status;
}

function ensureOutbox(store) {
  // Accept the outbox array itself (console) or a db-shaped object.
  if (Array.isArray(store)) return store;
  if (!store || typeof store !== 'object') {
    throw new TypeError('store must be an array or an object');
  }
  if (!Array.isArray(store.notificationOutbox)) {
    store.notificationOutbox = [];
  }
  return store.notificationOutbox;
}

export function enqueueNotification(
  store,
  {
    dedupeKey,
    orgId = null,
    projectId = null,
    kind,
    to,
    subject,
    text = '',
    replyTo = null,
    payload = null,
  } = {},
  opts = {},
) {
  for (const [name, value] of Object.entries({ dedupeKey, kind, to, subject })) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new TypeError(`${name} must be a non-empty string`);
    }
  }

  const outbox = ensureOutbox(store);
  const duplicate = outbox.find((entry) => entry?.dedupeKey === dedupeKey);
  if (duplicate) return { entry: duplicate, duplicate: true };

  const now = normalizeNow(opts.now);
  const requestedMaxAttempts = Number(opts.maxAttempts ?? 5);
  const maxAttempts = Number.isFinite(requestedMaxAttempts)
    ? Math.max(1, Math.floor(requestedMaxAttempts))
    : 5;
  const idGen = typeof opts.idGen === 'function' ? opts.idGen : randomUUID;

  const entry = {
    id: idGen(),
    dedupeKey,
    orgId,
    projectId,
    kind,
    to,
    subject,
    text,
    // Optional Reply-To (e.g. inquiry mail replies go to the lead).
    // Stored only when it looks like a plain address; header safety
    // is re-checked at SMTP message build time.
    replyTo: typeof replyTo === 'string'
      && /^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(replyTo.trim())
      ? replyTo.trim()
      : null,
    payload,
    status: 'queued',
    attempts: 0,
    maxAttempts,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
    lastError: null,
    sentAt: null,
    channel: null,
    blockedReason: null,
  };

  outbox.push(entry);
  return { entry, duplicate: false };
}

function dateMs(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function makeTimeoutPromise(timeoutMs, onTimeout) {
  let timer;
  const promise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new Error('notification_timeout'));
    }, timeoutMs);
  });
  return { promise, clear: () => clearTimeout(timer) };
}

function selectDueEntries(outbox, now, limit, orgId) {
  const nowMs = dateMs(now);
  const staleBefore = nowMs - 10 * 60 * 1000;

  for (const entry of outbox) {
    if (entry?.status !== 'sending') continue;
    const claimedAtMs = dateMs(entry.claimedAt);
    if (!Number.isFinite(claimedAtMs) || claimedAtMs <= staleBefore) {
      entry.status = 'retry';
      entry.nextAttemptAt = now;
      entry.updatedAt = now;
      delete entry.claimedAt;
    }
  }

  return outbox
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => (
      (entry?.status === 'queued' || entry?.status === 'retry')
      && dateMs(entry.nextAttemptAt) <= nowMs
      && (orgId === undefined || entry?.orgId === orgId)
    ))
    .sort((a, b) => {
      const createdA = dateMs(a.entry.createdAt);
      const createdB = dateMs(b.entry.createdAt);
      const comparableA = Number.isFinite(createdA) ? createdA : 0;
      const comparableB = Number.isFinite(createdB) ? createdB : 0;
      return comparableA - comparableB || a.index - b.index;
    })
    .slice(0, limit)
    .map(({ entry }) => entry);
}

function markFailure(entry, now, errorCode) {
  const attempts = (Number.isFinite(Number(entry.attempts)) ? Number(entry.attempts) : 0) + 1;
  const maxAttempts = Math.max(1, Number(entry.maxAttempts) || 5);
  entry.attempts = attempts;
  entry.lastError = String(errorCode).slice(0, 200);
  entry.updatedAt = now;
  entry.blockedReason = null;
  delete entry.claimedAt;

  if (attempts >= maxAttempts) {
    entry.status = 'dead';
    return true;
  }

  const delayMs = Math.min(60_000 * (2 ** (attempts - 1)), 60 * 60 * 1000);
  entry.status = 'retry';
  entry.nextAttemptAt = new Date(dateMs(now) + delayMs).toISOString();
  return false;
}

export async function dispatchNotificationOutbox(
  store,
  {
    env = {},
    fetchImpl = globalThis.fetch,
    smtpSend,
    now,
    limit = 20,
    timeoutMs = 10_000,
    orgId,
  } = {},
) {
  const outbox = ensureOutbox(store);
  const currentTime = normalizeNow(now);
  const numericLimit = Number(limit);
  const safeLimit = Number.isFinite(numericLimit)
    ? Math.max(0, Math.floor(numericLimit))
    : 20;
  const channelResolution = resolveChannelStatus(env);
  const channelStatus = channelResolution.status;
  const entries = selectDueEntries(outbox, currentTime, safeLimit, orgId);
  const summary = {
    attempted: 0,
    sent: 0,
    failed: 0,
    dead: 0,
    blocked: 0,
    channelStatus,
  };

  if (channelStatus.state !== 'ready') {
    const reason = channelStatus.reasons[0] || channelStatus.state;
    for (const entry of entries) {
      entry.blockedReason = reason;
      entry.updatedAt = currentTime;
      summary.blocked += 1;
    }
    return summary;
  }

  const requestedTimeout = Number(timeoutMs);
  const timeout = Number.isFinite(requestedTimeout) && requestedTimeout > 0
    ? requestedTimeout
    : 10_000;

  for (const entry of entries) {
    // Claim synchronously before awaiting transport so another dispatch skips it.
    entry.status = 'sending';
    entry.claimedAt = currentTime;
    entry.updatedAt = currentTime;
    entry.blockedReason = null;
    summary.attempted += 1;

    let failureCode = null;
    try {
      if (channelStatus.channel === 'webhook') {
        const controller = new AbortController();
        let timedOut = false;
        const timeoutResult = makeTimeoutPromise(timeout, () => {
          timedOut = true;
          controller.abort();
        });

        try {
          const response = await Promise.race([
            Promise.resolve().then(() => fetchImpl(channelResolution.webhookUrl, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'Idempotency-Key': entry.dedupeKey,
              },
              body: JSON.stringify({
                id: entry.id,
                dedupeKey: entry.dedupeKey,
                kind: entry.kind,
                to: entry.to,
                subject: entry.subject,
                text: entry.text,
                replyTo: entry.replyTo ?? null,
                payload: entry.payload,
                orgId: entry.orgId,
                projectId: entry.projectId,
              }),
              signal: controller.signal,
            })),
            timeoutResult.promise,
          ]);

          const statusCode = Number(response?.status);
          if (!Number.isFinite(statusCode) || statusCode < 200 || statusCode >= 300) {
            failureCode = Number.isFinite(statusCode)
              ? `webhook_http_${statusCode}`
              : 'webhook_request_failed';
          }
        } catch {
          failureCode = timedOut ? 'webhook_timeout' : 'webhook_request_failed';
        } finally {
          timeoutResult.clear();
        }
      } else {
        const controller = new AbortController();
        const sender = typeof smtpSend === 'function' ? smtpSend : sendSmtpMail;
        let timedOut = false;
        const timeoutResult = makeTimeoutPromise(timeout, () => {
          timedOut = true;
          controller.abort();
        });

        try {
          await Promise.race([
            Promise.resolve().then(() => sender(entry, channelResolution.smtpConfig, {
              timeoutMs: timeout,
              signal: controller.signal,
            })),
            timeoutResult.promise,
          ]);
        } catch (error) {
          // Only recognized codes may reach persisted entries. Unknown injected
          // errors can contain secrets in their message or code.
          failureCode = timedOut
            ? 'smtp_timeout'
            : SMTP_ERROR_CODE_SET.has(error?.code)
              ? error.code
              : 'smtp_send_failed';
        } finally {
          timeoutResult.clear();
        }
      }
    } catch {
      failureCode = channelStatus.channel === 'smtp'
        ? 'smtp_send_failed'
        : 'webhook_request_failed';
    }

    if (failureCode) {
      summary.failed += 1;
      if (markFailure(entry, currentTime, failureCode)) summary.dead += 1;
      continue;
    }

    entry.status = 'sent';
    entry.sentAt = currentTime;
    entry.updatedAt = currentTime;
    entry.lastError = null;
    entry.channel = channelStatus.channel;
    entry.blockedReason = null;
    delete entry.claimedAt;
    summary.sent += 1;
  }

  return summary;
}

export function publicNotificationEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return {
    id: entry.id,
    status: entry.status,
    attempts: entry.attempts,
    nextAttemptAt: entry.nextAttemptAt,
    lastError: entry.lastError,
    blockedReason: entry.blockedReason,
    sentAt: entry.sentAt,
    channel: entry.channel,
    kind: entry.kind,
    projectId: entry.projectId ?? null,
    to: entry.to,
    subject: entry.subject,
    createdAt: entry.createdAt,
  };
}

export function outboxSummary(store, orgId) {
  const counts = {
    total: 0,
    queued: 0,
    retry: 0,
    sending: 0,
    sent: 0,
    dead: 0,
  };

  const outbox = Array.isArray(store)
    ? store
    : Array.isArray(store?.notificationOutbox) ? store.notificationOutbox : [];
  for (const entry of outbox) {
    if (entry?.orgId !== orgId) continue;
    counts.total += 1;
    if (Object.hasOwn(counts, entry.status)) counts[entry.status] += 1;
  }
  return counts;
}
