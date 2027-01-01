import net from 'node:net';
import tls from 'node:tls';

export const SMTP_ENV_NAMES = Object.freeze([
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'SMTP_SECURE',
  'SMTP_ALLOW_PLAINTEXT',
]);

const ERROR_MESSAGES = Object.freeze({
  smtp_config_invalid: 'SMTP configuration is invalid.',
  smtp_header_invalid: 'SMTP message headers are invalid.',
  smtp_connect_failed: 'SMTP connection failed.',
  smtp_tls_failed: 'SMTP TLS negotiation failed.',
  smtp_starttls_unavailable: 'SMTP server does not offer required STARTTLS.',
  smtp_auth_failed: 'SMTP authentication failed or no supported mechanism is available.',
  smtp_sender_rejected: 'SMTP server rejected the sender.',
  smtp_recipient_rejected: 'SMTP server rejected the recipient.',
  smtp_message_rejected: 'SMTP server rejected the message.',
  smtp_timeout: 'SMTP operation timed out.',
  smtp_aborted: 'SMTP operation was aborted.',
  smtp_protocol_error: 'SMTP server returned an invalid or unexpected reply.',
});

export const SMTP_ERROR_CODES = Object.freeze(Object.keys(ERROR_MESSAGES));

export class SmtpError extends Error {
  constructor(code, { responseCode } = {}) {
    const safeCode = Object.hasOwn(ERROR_MESSAGES, code)
      ? code
      : 'smtp_protocol_error';

    super(ERROR_MESSAGES[safeCode]);
    this.name = 'SmtpError';
    this.code = safeCode;

    if (Number.isInteger(responseCode) && responseCode >= 200 && responseCode <= 599) {
      this.responseCode = responseCode;
    }
  }
}

function rawEnvValue(env, name) {
  const value = env?.[name];
  return value === undefined || value === null ? '' : String(value);
}

function parseFlag(value) {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === '' || normalized === 'false' || normalized === '0') return false;
  return null;
}

function hasHeaderControls(value) {
  return typeof value === 'string'
    && /[\u0000-\u001f\u007f\u2028\u2029]/u.test(value);
}

function validDomain(value) {
  if (!value || value.length > 253) return false;

  return value.split('.').every((label) => (
    /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)
  ));
}

function validHost(value) {
  if (net.isIP(value)) return true;
  const domain = value.endsWith('.') ? value.slice(0, -1) : value;
  return validDomain(domain);
}

// A single ASCII addr-spec is supported, optionally with a display name.
// Quoted local parts, comments, groups, and SMTPUTF8 addresses are unsupported.
function parseMailbox(value) {
  if (typeof value !== 'string' || hasHeaderControls(value)) return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  let address = trimmed;
  let displayName = '';

  if (trimmed.includes('<') || trimmed.includes('>')) {
    const match = /^(.*?)<([^<>]+)>$/u.exec(trimmed);
    if (!match) return null;

    displayName = match[1].trim();
    address = match[2].trim();

    if (/[<>]/u.test(displayName)) return null;

    if (displayName.startsWith('"')) {
      if (!/^"(?:[^"\\]|\\["\\])*"$/u.test(displayName)) return null;
      displayName = displayName.slice(1, -1).replace(/\\(["\\])/g, '$1');
    } else if (/[",;:\\()]/u.test(displayName)) {
      return null;
    }
  }

  if (address.length > 254) return null;

  const parts = address.split('@');
  if (parts.length !== 2) return null;

  const [local, domain] = parts;
  if (!local || local.length > 64 || !validDomain(domain)) return null;

  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) {
    return null;
  }

  return { address, displayName };
}

/**
 * Return { config } for valid, complete configuration or { reasons } otherwise.
 *
 * Credentials retain their original whitespace. Other settings are trimmed.
 * Missing host/from takes precedence over other validation errors so partial
 * configuration remains visibly incomplete.
 *
 * SMTP_SECURE=true/1 uses implicit TLS. The default uses STARTTLS and requires
 * the server to advertise it. SMTP_ALLOW_PLAINTEXT=true/1 explicitly permits
 * an unencrypted connection when STARTTLS is absent. Advertised STARTTLS is
 * always attempted, and a failed TLS upgrade never falls back to plaintext.
 *
 * No environment variable disables TLS certificate verification.
 */
export function parseSmtpConfig(env = {}) {
  const rawHost = rawEnvValue(env, 'SMTP_HOST');
  const rawFrom = rawEnvValue(env, 'SMTP_FROM');
  const host = rawHost.trim();
  const from = rawFrom.trim();

  if (!host || !from) {
    return { reasons: ['incomplete_smtp_config'] };
  }

  const reasons = [];
  const secure = parseFlag(rawEnvValue(env, 'SMTP_SECURE'));
  const allowPlaintext = parseFlag(rawEnvValue(env, 'SMTP_ALLOW_PLAINTEXT'));
  const rawPort = rawEnvValue(env, 'SMTP_PORT').trim();
  const port = rawPort === ''
    ? secure === true ? 465 : 587
    : /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;

  const user = rawEnvValue(env, 'SMTP_USER');
  const pass = rawEnvValue(env, 'SMTP_PASS');

  if (hasHeaderControls(rawHost) || !validHost(host)) {
    reasons.push('invalid_smtp_host');
  }

  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    reasons.push('invalid_smtp_port');
  }

  if (secure === null) {
    reasons.push('invalid_smtp_secure');
  }

  if (allowPlaintext === null) {
    reasons.push('invalid_smtp_allow_plaintext');
  }

  if ((user !== '') !== (pass !== '') || user.includes('\0') || pass.includes('\0')) {
    reasons.push('invalid_smtp_auth');
  }

  if (hasHeaderControls(rawFrom) || !parseMailbox(from)) {
    reasons.push('invalid_smtp_from');
  }

  if (reasons.length) return { reasons };

  return {
    config: {
      host,
      port,
      user: user || undefined,
      pass: pass || undefined,
      from,
      secure,
      allowPlaintext,
    },
  };
}

function encodeWords(value) {
  const chunks = [];
  let chunk = '';

  // Forty-two UTF-8 bytes produce encoded words of at most 68 characters.
  // Iterating code points prevents splitting a multibyte character.
  for (const character of value) {
    if (Buffer.byteLength(chunk + character, 'utf8') > 42) {
      chunks.push(chunk);
      chunk = character;
    } else {
      chunk += character;
    }
  }

  if (chunk) chunks.push(chunk);

  return chunks
    .map((part) => `=?UTF-8?B?${Buffer.from(part, 'utf8').toString('base64')}?=`)
    .join('\r\n ');
}

function encodeHeaderText(value) {
  return /[^\x20-\x7e]/u.test(value) || value.length > 60
    ? encodeWords(value)
    : value;
}

function formatMailbox(mailbox) {
  if (!mailbox.displayName) return mailbox.address;

  const display = /[^\x20-\x7e]/u.test(mailbox.displayName)
    || mailbox.displayName.length > 60
    ? encodeWords(mailbox.displayName)
    : `"${mailbox.displayName.replace(/(["\\])/g, '\\$1')}"`;

  return `${display} <${mailbox.address}>`;
}

function makeMessage(entry, from, to) {
  const encodedBody = Buffer.from(String(entry.text ?? ''), 'utf8').toString('base64');
  const body = encodedBody.match(/.{1,76}/g)?.join('\r\n') ?? '';
  const domain = from.address.slice(from.address.lastIndexOf('@') + 1);

  const replyTo = entry.replyTo ? parseMailbox(String(entry.replyTo)) : null;
  const headers = [
    `From: ${formatMailbox(from)}`,
    `To: ${formatMailbox(to)}`,
    ...(replyTo ? [`Reply-To: ${formatMailbox(replyTo)}`] : []),
    `Subject: ${encodeHeaderText(entry.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${globalThis.crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
  ];

  const message = `${headers.join('\r\n')}\r\n\r\n${body}`;

  // Apply SMTP dot transparency before adding the DATA terminator.
  return `${message.replace(/(^|\r\n)\./g, '$1..')}\r\n.\r\n`;
}

const MAX_REPLY_LINE = 8192;
const MAX_REPLY_BYTES = 64 * 1024;
const MAX_QUEUED_REPLIES = 16;

class ReplyReader {
  constructor(socket, errorCode) {
    this.socket = socket;
    this.errorCode = errorCode;
    this.buffer = '';
    this.partial = null;
    this.replies = [];
    this.pending = null;
    this.error = null;

    this.onData = (chunk) => {
      try {
        this.feed(chunk);
      } catch {
        this.fail(new SmtpError('smtp_protocol_error'));
        socket.destroy();
      }
    };

    this.onError = () => this.fail(new SmtpError(this.errorCode()));
    this.onClose = () => this.fail(new SmtpError('smtp_protocol_error'));

    socket.on('data', this.onData);
    socket.on('error', this.onError);
    socket.on('end', this.onClose);
    socket.on('close', this.onClose);
  }

  feed(chunk) {
    if (this.error) return;
    this.buffer += chunk.toString('latin1');

    let newline;
    while ((newline = this.buffer.indexOf('\n')) !== -1) {
      if (newline === 0 || this.buffer[newline - 1] !== '\r') {
        throw new SmtpError('smtp_protocol_error');
      }

      const line = this.buffer.slice(0, newline - 1);
      this.buffer = this.buffer.slice(newline + 1);

      if (line.length > MAX_REPLY_LINE || /[\r\n\0]/.test(line)) {
        throw new SmtpError('smtp_protocol_error');
      }

      const match = /^([2-5]\d{2})(?:([ -])(.*))?$/.exec(line);
      if (!match) throw new SmtpError('smtp_protocol_error');

      const code = Number(match[1]);
      const continuation = match[2] === '-';
      const text = match[3] ?? '';

      if (!this.partial) {
        this.partial = { code, lines: [], bytes: 0 };
      } else if (this.partial.code !== code) {
        throw new SmtpError('smtp_protocol_error');
      }

      this.partial.bytes += line.length + 2;
      this.partial.lines.push(text);

      if (this.partial.bytes > MAX_REPLY_BYTES) {
        throw new SmtpError('smtp_protocol_error');
      }

      if (!continuation) {
        const reply = {
          code: this.partial.code,
          lines: this.partial.lines,
        };
        this.partial = null;

        if (this.pending) {
          const pending = this.pending;
          this.pending = null;
          pending.resolve(reply);
        } else {
          if (this.replies.length >= MAX_QUEUED_REPLIES) {
            throw new SmtpError('smtp_protocol_error');
          }
          this.replies.push(reply);
        }
      }
    }

    if (this.buffer.length > MAX_REPLY_LINE) {
      throw new SmtpError('smtp_protocol_error');
    }
  }

  read() {
    if (this.replies.length) return Promise.resolve(this.replies.shift());
    if (this.error) return Promise.reject(this.error);
    if (this.pending) return Promise.reject(new SmtpError('smtp_protocol_error'));

    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
    });
  }

  fail(error) {
    if (this.error) return;
    this.error = error;

    if (this.pending) {
      const pending = this.pending;
      this.pending = null;
      pending.reject(error);
    }
  }

  detach() {
    this.socket.removeListener('data', this.onData);
    this.socket.removeListener('error', this.onError);
    this.socket.removeListener('end', this.onClose);
    this.socket.removeListener('close', this.onClose);
  }

  prepareUpgrade() {
    if (this.error) throw this.error;

    // No plaintext bytes or replies may cross the STARTTLS boundary.
    if (this.buffer || this.partial || this.replies.length || this.pending) {
      throw new SmtpError('smtp_protocol_error');
    }

    this.socket.pause();
    this.detach();
  }
}

function waitForReady(socket, eventName, makeError) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.removeListener(eventName, onReady);
      socket.removeListener('error', onFailure);
      socket.removeListener('close', onFailure);
    };

    const onReady = () => {
      cleanup();
      resolve();
    };

    const onFailure = () => {
      cleanup();
      reject(makeError());
    };

    socket.once(eventName, onReady);
    socket.once('error', onFailure);
    socket.once('close', onFailure);
  });
}

function expectReply(reply, allowed, errorCode = 'smtp_protocol_error') {
  if (!allowed.includes(reply.code)) {
    throw new SmtpError(errorCode, { responseCode: reply.code });
  }
  return reply;
}

function parseCapabilities(reply) {
  const mechanisms = new Set();
  let starttls = false;

  for (const line of reply.lines) {
    const normalized = line.trim().toUpperCase();

    if (/^STARTTLS(?:\s|$)/.test(normalized)) {
      starttls = true;
    }

    const auth = /^AUTH(?:=|\s+)(.*)$/.exec(normalized);
    if (auth) {
      for (const mechanism of auth[1].split(/\s+/)) {
        if (mechanism) mechanisms.add(mechanism);
      }
    }
  }

  return { starttls, mechanisms };
}

function ehloArgument(socket) {
  const address = socket.localAddress;
  if (net.isIP(address) === 6) return `[IPv6:${address}]`;
  if (net.isIP(address) === 4) return `[${address}]`;
  return 'localhost';
}

async function authenticate(exchange, config, mechanisms) {
  if (!config.user) return;

  if (mechanisms.has('PLAIN')) {
    const payload = Buffer.from(`\0${config.user}\0${config.pass}`, 'utf8')
      .toString('base64');

    let reply = await exchange(`AUTH PLAIN ${payload}`);
    if ([500, 501, 502, 504].includes(reply.code)) {
      // Some servers advertise PLAIN but reject the initial response;
      // retry once in challenge form before considering LOGIN.
      reply = await exchange('AUTH PLAIN');
    }
    if (reply.code === 334) reply = await exchange(payload);
    if (reply.code === 235) return;

    // Retry LOGIN only for unsupported-command/mechanism replies.
    // Credential rejection such as 535 ends the authentication attempt.
    if (!mechanisms.has('LOGIN') || ![500, 501, 502, 504].includes(reply.code)) {
      throw new SmtpError('smtp_auth_failed', { responseCode: reply.code });
    }
  }

  if (!mechanisms.has('LOGIN')) {
    throw new SmtpError('smtp_auth_failed');
  }

  expectReply(await exchange('AUTH LOGIN'), [334], 'smtp_auth_failed');
  expectReply(
    await exchange(Buffer.from(config.user, 'utf8').toString('base64')),
    [334],
    'smtp_auth_failed',
  );
  expectReply(
    await exchange(Buffer.from(config.pass, 'utf8').toString('base64')),
    [235],
    'smtp_auth_failed',
  );
}

function ignoreSocketError() {
  // The active reader and connection waiter translate socket errors.
  // Keep a listener during upgrade and destruction to prevent unhandled events.
}

/**
 * Send one UTF-8 plain-text message to one recipient.
 *
 * opts.timeoutMs bounds connection, negotiation, authentication, DATA, and QUIT.
 * opts.signal aborts and destroys both the raw and upgraded sockets.
 * opts.tlsOptions is an explicit caller-only TLS override, primarily for tests.
 * opts.allowPlaintext is an explicit caller-only boolean override.
 *
 * A successful final DATA reply means the server accepted responsibility.
 * Subsequent QUIT failure does not turn that accepted delivery into a retry.
 */
export async function sendSmtpMail(entry, suppliedConfig, opts = {}) {
  if (
    hasHeaderControls(entry?.to)
    || hasHeaderControls(entry?.subject)
    || hasHeaderControls(suppliedConfig?.from)
  ) {
    throw new SmtpError('smtp_header_invalid');
  }

  const to = parseMailbox(entry?.to);
  if (!to || typeof entry?.subject !== 'string') {
    throw new SmtpError('smtp_header_invalid');
  }

  const parsed = parseSmtpConfig({
    SMTP_HOST: suppliedConfig?.host,
    SMTP_PORT: suppliedConfig?.port,
    SMTP_USER: suppliedConfig?.user,
    SMTP_PASS: suppliedConfig?.pass,
    SMTP_FROM: suppliedConfig?.from,
    SMTP_SECURE: suppliedConfig?.secure,
    SMTP_ALLOW_PLAINTEXT: suppliedConfig?.allowPlaintext,
  });

  if (!parsed.config) throw new SmtpError('smtp_config_invalid');

  const config = parsed.config;
  const from = parseMailbox(config.from);
  const message = makeMessage(entry, from, to);
  const requestedTimeout = Number(opts.timeoutMs ?? 10_000);
  const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
    ? requestedTimeout
    : 10_000;
  const allowPlaintext = opts.allowPlaintext === undefined
    ? config.allowPlaintext
    : opts.allowPlaintext === true;

  const tlsOptions = {
    minVersion: 'TLSv1.2',
    ...opts.tlsOptions,
  };

  // Connection endpoints and upgrade sockets always come from this transport.
  delete tlsOptions.host;
  delete tlsOptions.port;
  delete tlsOptions.socket;

  if (!Object.hasOwn(tlsOptions, 'servername') && !net.isIP(config.host)) {
    tlsOptions.servername = config.host;
  }

  let socket = null;
  let reader = null;
  let failure = null;
  let phase = config.secure ? 'smtp_tls_failed' : 'smtp_connect_failed';
  const sockets = new Set();

  const checkActive = () => {
    if (failure) throw failure;
  };

  const stop = (error) => {
    if (!failure) failure = error;
    reader?.fail(failure);
    for (const trackedSocket of sockets) trackedSocket.destroy();
  };

  const attach = (nextSocket) => {
    socket = nextSocket;
    sockets.add(nextSocket);
    nextSocket.on('error', ignoreSocketError);
    nextSocket.setNoDelay(true);
    reader = new ReplyReader(nextSocket, () => phase);
  };

  const exchange = async (line) => {
    checkActive();
    if (reader.error) throw reader.error;
    socket.write(`${line}\r\n`);
    const reply = await reader.read();
    checkActive();
    return reply;
  };

  const onAbort = () => stop(new SmtpError('smtp_aborted'));
  const timer = setTimeout(() => stop(new SmtpError('smtp_timeout')), timeoutMs);

  try {
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    if (opts.signal?.aborted) onAbort();
    checkActive();

    if (config.secure) {
      attach(tls.connect({
        ...tlsOptions,
        host: config.host,
        port: config.port,
      }));
      await waitForReady(socket, 'secureConnect', () => (
        failure || new SmtpError('smtp_tls_failed')
      ));
    } else {
      attach(net.createConnection({
        host: config.host,
        port: config.port,
      }));
      await waitForReady(socket, 'connect', () => (
        failure || new SmtpError('smtp_connect_failed')
      ));
    }

    checkActive();
    phase = 'smtp_connect_failed';

    expectReply(await reader.read(), [220]);
    checkActive();

    let capabilities = parseCapabilities(expectReply(
      await exchange(`EHLO ${ehloArgument(socket)}`),
      [250],
    ));

    if (!config.secure) {
      if (capabilities.starttls) {
        expectReply(await exchange('STARTTLS'), [220], 'smtp_tls_failed');
        checkActive();

        const rawSocket = socket;
        reader.prepareUpgrade();
        reader = null;
        phase = 'smtp_tls_failed';

        // Wrap the existing connection. Opening a second TCP connection here
        // would lose the SMTP session that accepted STARTTLS.
        attach(tls.connect({
          ...tlsOptions,
          socket: rawSocket,
        }));

        await waitForReady(socket, 'secureConnect', () => (
          failure || new SmtpError('smtp_tls_failed')
        ));

        checkActive();
        phase = 'smtp_connect_failed';

        // RFC 3207 requires discarding all pre-TLS extension knowledge.
        capabilities = parseCapabilities(expectReply(
          await exchange(`EHLO ${ehloArgument(socket)}`),
          [250],
        ));
      } else if (!allowPlaintext) {
        // This happens before AUTH, MAIL FROM, RCPT TO, or DATA.
        throw new SmtpError('smtp_starttls_unavailable');
      }
    }

    await authenticate(exchange, config, capabilities.mechanisms);

    expectReply(
      await exchange(`MAIL FROM:<${from.address}>`),
      [250],
      'smtp_sender_rejected',
    );
    expectReply(
      await exchange(`RCPT TO:<${to.address}>`),
      [250, 251, 252],
      'smtp_recipient_rejected',
    );
    expectReply(await exchange('DATA'), [354], 'smtp_message_rejected');

    checkActive();
    if (reader.error) throw reader.error;
    socket.write(message);
    const accepted = expectReply(
      await reader.read(),
      [250],
      'smtp_message_rejected',
    );

    // Once DATA is accepted, cleanup failure must not create an avoidable
    // duplicate delivery through an outbox retry.
    try {
      expectReply(await exchange('QUIT'), [221]);
    } catch {
      // The accepted DATA reply remains authoritative.
    }

    return { accepted: true, responseCode: accepted.code };
  } catch (error) {
    if (failure) throw failure;
    if (error instanceof SmtpError) throw error;
    throw new SmtpError(phase);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
    reader?.detach();
    for (const trackedSocket of sockets) trackedSocket.destroy();
  }
}
