import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import {
  SmtpError,
  parseSmtpConfig,
  sendSmtpMail,
} from '../src/smtp-transport.js';
import {
  dispatchNotificationOutbox,
  enqueueNotification,
  notificationChannelStatus,
} from '../src/notification-outbox.js';

const execFileAsync = promisify(execFile);
const PASSWORD = 'smtp-test-password-7d8a0e';
const NOW = '2025-01-01T00:00:00.000Z';

let certificatePromise;
let certificateDirectory;

after(async () => {
  if (certificateDirectory) {
    await rm(certificateDirectory, { recursive: true, force: true });
  }
});

async function certificateFor(t) {
  if (!certificatePromise) {
    certificatePromise = (async () => {
      certificateDirectory = await mkdtemp(join(tmpdir(), 'siteatlas-smtp-test-'));
      const keyPath = join(certificateDirectory, 'key.pem');
      const certPath = join(certificateDirectory, 'cert.pem');

      await execFileAsync('openssl', [
        'req',
        '-x509',
        '-newkey', 'rsa:2048',
        '-sha256',
        '-nodes',
        '-keyout', keyPath,
        '-out', certPath,
        '-days', '1',
        '-subj', '/CN=localhost',
        '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ], { timeout: 10_000 });

      return {
        key: await readFile(keyPath),
        cert: await readFile(certPath),
      };
    })();
  }

  try {
    return await certificatePromise;
  } catch (error) {
    t.skip(`OpenSSL test certificate generation failed (${error.code || error.name}).`);
    return null;
  }
}

function withinDeadline(promise, timeoutMs = 2000) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Timed out waiting for the fake SMTP server.'));
    }, timeoutMs);
  });

  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function smtpCode(code) {
  return (error) => {
    assert.ok(error instanceof SmtpError);
    assert.equal(error.code, code);
    return true;
  };
}

async function startSmtpServer(t, options = {}) {
  const sessions = [];
  const sockets = new Set();
  const serverErrors = [];
  let resolveConnected;
  const connected = new Promise((resolve) => {
    resolveConnected = resolve;
  });

  const secureContext = options.certificate
    ? tls.createSecureContext(options.certificate)
    : undefined;

  function track(socket) {
    if (sockets.has(socket)) return;
    sockets.add(socket);
    socket.on('error', () => {});
    socket.once('close', () => sockets.delete(socket));
  }

  function begin(initialSocket, initiallySecure) {
    let socket = initialSocket;
    let buffer = '';
    let state = 'command';
    let dataLines = [];
    let authStep = null;
    let loginUser = null;
    let resolveClosed;

    const session = {
      secure: initiallySecure,
      tlsUpgraded: false,
      commands: [],
      order: [],
      wire: '',
      mailFrom: null,
      rcptTo: null,
      messages: [],
      auth: null,
      closed: false,
      handlerError: null,
      closedPromise: new Promise((resolve) => {
        resolveClosed = resolve;
      }),
    };

    if (initiallySecure) {
      session.order.push({ command: 'TLS', secure: true });
    }

    sessions.push(session);

    function attach(nextSocket) {
      socket = nextSocket;
      track(nextSocket);
      nextSocket.setNoDelay(true);
      nextSocket.on('data', onData);
      nextSocket.once('close', () => {
        session.closed = true;
        resolveClosed();
      });
    }

    function reply(value) {
      const wire = value.endsWith('\r\n') ? value : `${value}\r\n`;
      const destination = socket;

      if (options.fragmentReplies) {
        destination.write(wire.slice(0, 2));
        setImmediate(() => {
          if (!destination.destroyed) destination.write(wire.slice(2));
        });
      } else {
        destination.write(wire);
      }
    }

    function finishPlain(payload) {
      const decoded = Buffer.from(payload, 'base64').toString('utf8').split('\0');
      session.auth = {
        mechanism: 'PLAIN',
        user: decoded[1],
        pass: decoded[2],
      };
      authStep = null;
      const code = options.authReply ?? 235;
      reply(`${code} ${options.authText ?? 'Authentication result'}`);
    }

    function handleLine(line) {
      if (state === 'data') {
        if (line === '.') {
          session.messages.push(dataLines.join('\r\n'));
          dataLines = [];
          state = 'command';

          const code = options.messageReply ?? 250;
          if (options.closeAfterAccept && code === 250) {
            socket.end('250 Message accepted\r\n');
          } else {
            reply(`${code} Message result`);
          }
        } else {
          dataLines.push(line.startsWith('..') ? line.slice(1) : line);
        }
        return true;
      }

      session.commands.push(line);
      const command = authStep
        ? 'AUTH_RESPONSE'
        : line.split(/\s+/, 1)[0].toUpperCase();

      session.order.push({ command, secure: session.secure });

      if (authStep === 'plain') {
        finishPlain(line);
        return true;
      }

      if (authStep === 'login-user') {
        loginUser = Buffer.from(line, 'base64').toString('utf8');
        authStep = 'login-pass';
        reply(`334 ${Buffer.from('Password:', 'utf8').toString('base64')}`);
        return true;
      }

      if (authStep === 'login-pass') {
        session.auth = {
          mechanism: 'LOGIN',
          user: loginUser,
          pass: Buffer.from(line, 'base64').toString('utf8'),
        };
        authStep = null;
        const code = options.authReply ?? 235;
        reply(`${code} ${options.authText ?? 'Authentication result'}`);
        return true;
      }

      if (/^EHLO(?:\s|$)/i.test(line)) {
        if (options.ehloReply) {
          reply(options.ehloReply);
          return true;
        }

        const extensions = [];
        if (options.starttls && !session.secure) extensions.push('STARTTLS');

        const mechanisms = session.secure
          ? options.tlsAuthMechanisms ?? options.authMechanisms ?? ['PLAIN', 'LOGIN']
          : options.authMechanisms ?? ['PLAIN', 'LOGIN'];

        if (mechanisms.length) extensions.push(`AUTH ${mechanisms.join(' ')}`);

        reply([
          '250-fake.local',
          ...extensions.map((extension) => `250-${extension}`),
          '250 SIZE 10485760',
        ].join('\r\n'));
        return true;
      }

      if (/^STARTTLS$/i.test(line)) {
        if (!options.starttls || session.secure) {
          reply('502 STARTTLS unavailable');
          return true;
        }

        if (options.starttlsReply && options.starttlsReply !== 220) {
          reply(`${options.starttlsReply} TLS unavailable`);
          return true;
        }

        const rawSocket = socket;
        rawSocket.removeListener('data', onData);
        rawSocket.pause();
        buffer = '';

        // Flush the plaintext reply through the same TCP connection that
        // the TLSSocket will use for its handshake.
        rawSocket.write('220 Ready to start TLS\r\n');

        const upgraded = new tls.TLSSocket(rawSocket, {
          isServer: true,
          secureContext,
        });

        upgraded.once('secure', () => {
          session.secure = true;
          session.tlsUpgraded = true;
          session.order.push({ command: 'TLS', secure: true });
        });

        attach(upgraded);
        return false;
      }

      if (/^AUTH PLAIN(?:\s|$)/i.test(line)) {
        if (options.plainReply) {
          reply(`${options.plainReply} Mechanism unavailable`);
          return true;
        }

        const payload = line.slice('AUTH PLAIN'.length).trim();
        if (payload && options.plainNoInitialResponse) {
          reply('501 Initial response not accepted');
          return true;
        }
        if (!payload || options.plainChallenge) {
          authStep = 'plain';
          reply('334 ');
        } else {
          finishPlain(payload);
        }
        return true;
      }

      if (/^AUTH LOGIN$/i.test(line)) {
        authStep = 'login-user';
        reply(`334 ${Buffer.from('Username:', 'utf8').toString('base64')}`);
        return true;
      }

      const mail = /^MAIL FROM:<([^<>]+)>$/i.exec(line);
      if (mail) {
        session.mailFrom = mail[1];
        reply(`${options.mailReply ?? 250} Sender result`);
        return true;
      }

      const recipient = /^RCPT TO:<([^<>]+)>$/i.exec(line);
      if (recipient) {
        session.rcptTo = recipient[1];
        reply(`${options.rcptReply ?? 250} Recipient result`);
        return true;
      }

      if (/^DATA$/i.test(line)) {
        const code = options.dataReply ?? 354;
        if (code === 354) state = 'data';
        reply(`${code} DATA result`);
        return true;
      }

      if (/^QUIT$/i.test(line)) {
        if (!socket.writableEnded) socket.end('221 Goodbye\r\n');
        return false;
      }

      reply('500 Unknown command');
      return true;
    }

    function onData(chunk) {
      try {
        const text = chunk.toString('utf8');
        session.wire += text;
        buffer += text;

        let boundary;
        while ((boundary = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (handleLine(line) === false) return;
        }
      } catch (error) {
        session.handlerError = error.code || error.name;
        socket.destroy();
      }
    }

    attach(initialSocket);
    resolveConnected(session);

    if (!options.silentGreeting) {
      reply('220-fake.local SMTP test service\r\n220 Ready');
    }
  }

  const server = options.implicitTls
    ? tls.createServer({
      ...options.certificate,
      minVersion: 'TLSv1.2',
    }, (socket) => begin(socket, true))
    : net.createServer((socket) => begin(socket, false));

  server.on('connection', track);
  server.on('error', (error) => serverErrors.push(error.code || error.name));
  server.on('tlsClientError', () => {});

  t.after(async () => {
    const closing = server.listening
      ? new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      })
      : Promise.resolve();

    for (const socket of sockets) socket.destroy();
    await closing;

    assert.deepEqual(serverErrors, []);
    for (const session of sessions) {
      assert.equal(session.handlerError, null);
    }
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      server.removeListener('error', onError);
      resolve();
    });
  });

  return {
    port: server.address().port,
    server,
    sockets,
    sessions,
    connected,
  };
}

function smtpEnv(server, overrides = {}) {
  return {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(server.port),
    SMTP_USER: 'smtp-user',
    SMTP_PASS: PASSWORD,
    SMTP_FROM: 'SiteAtlas 团队 <noreply@example.test>',
    SMTP_ALLOW_PLAINTEXT: '1',
    ...overrides,
  };
}

function configFor(server, overrides = {}) {
  const parsed = parseSmtpConfig(smtpEnv(server, overrides));
  assert.ok(parsed.config);
  return parsed.config;
}

function messageEntry(overrides = {}) {
  return {
    to: 'owner@example.test',
    subject: '新的询盘通知',
    text: '你好，世界。\n网站收到了一条新的询盘。\r\n请及时查看。\n',
    ...overrides,
  };
}

function enqueueTestEntry(store, overrides = {}) {
  return enqueueNotification(store, {
    dedupeKey: 'smtp-test-notification',
    orgId: 'org-1',
    projectId: 'project-1',
    kind: 'inquiry',
    ...messageEntry(),
    ...overrides,
  }, {
    now: NOW,
    idGen: () => 'smtp-notification-1',
  }).entry;
}

function parseMessage(message) {
  const boundary = message.indexOf('\r\n\r\n');
  assert.ok(boundary >= 0);

  const headerText = message.slice(0, boundary).replace(/\r\n[ \t]+/g, ' ');
  const headers = new Map();

  for (const line of headerText.split('\r\n')) {
    const colon = line.indexOf(':');
    assert.ok(colon > 0);
    headers.set(
      line.slice(0, colon).toLowerCase(),
      line.slice(colon + 1).trim(),
    );
  }

  return {
    headers,
    body: message.slice(boundary + 4),
  };
}

function decodeWords(value) {
  return value
    .replace(/(\?=)[ \t]+(?==\?)/g, '$1')
    .replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/gi, (_, payload) => (
      Buffer.from(payload, 'base64').toString('utf8')
    ));
}

function assertNoAuthentication(session) {
  assert.equal(
    session.commands.some((line) => /^AUTH(?:\s|$)/i.test(line)),
    false,
  );
  assert.equal(session.wire.includes(PASSWORD), false);
  assert.equal(
    session.wire.includes(Buffer.from(PASSWORD, 'utf8').toString('base64')),
    false,
  );
  assert.equal(
    session.wire.includes(
      Buffer.from(`\0smtp-user\0${PASSWORD}`, 'utf8').toString('base64'),
    ),
    false,
  );
}

test('SMTP config defaults and credentials preserve their intended semantics', () => {
  const base = {
    SMTP_HOST: 'smtp.example.test',
    SMTP_FROM: 'SiteAtlas 团队 <noreply@example.test>',
  };

  const ordinary = parseSmtpConfig(base);
  assert.equal(ordinary.config.port, 587);
  assert.equal(ordinary.config.secure, false);
  assert.equal(ordinary.config.allowPlaintext, false);

  for (const value of ['true', '1', 'TRUE']) {
    const parsed = parseSmtpConfig({ ...base, SMTP_SECURE: value });
    assert.equal(parsed.config.port, 465);
    assert.equal(parsed.config.secure, true);
  }

  for (const value of ['', 'false', '0']) {
    const parsed = parseSmtpConfig({ ...base, SMTP_SECURE: value });
    assert.equal(parsed.config.port, 587);
    assert.equal(parsed.config.secure, false);
  }

  const credentials = parseSmtpConfig({
    ...base,
    SMTP_USER: 'smtp-user',
    SMTP_PASS: '  password with surrounding spaces  ',
  });
  assert.equal(credentials.config.pass, '  password with surrounding spaces  ');

  const explicitPort = parseSmtpConfig({
    ...base,
    SMTP_SECURE: 'true',
    SMTP_PORT: '2525',
  });
  assert.equal(explicitPort.config.port, 2525);
});

test('channel status validates SMTP and preserves webhook precedence without secrets', () => {
  const base = {
    SMTP_HOST: 'smtp.example.test',
    SMTP_FROM: 'noreply@example.test',
    SMTP_USER: 'smtp-user',
    SMTP_PASS: PASSWORD,
  };

  const ready = notificationChannelStatus(base);
  assert.equal(ready.configured, true);
  assert.equal(ready.channel, 'smtp');
  assert.equal(ready.state, 'ready');
  assert.deepEqual(ready.reasons, []);
  assert.equal(JSON.stringify(ready).includes(PASSWORD), false);
  assert.equal(JSON.stringify(ready).includes('smtp.example.test'), false);

  for (const [overrides, reason] of [
    [{ SMTP_PORT: '0' }, 'invalid_smtp_port'],
    [{ SMTP_PORT: '65536' }, 'invalid_smtp_port'],
    [{ SMTP_PORT: '587.5' }, 'invalid_smtp_port'],
    [{ SMTP_PORT: 'not-a-port' }, 'invalid_smtp_port'],
    [{ SMTP_PORT: '5e2' }, 'invalid_smtp_port'],
    [{ SMTP_PASS: '' }, 'invalid_smtp_auth'],
    [{ SMTP_USER: '' }, 'invalid_smtp_auth'],
    [{ SMTP_FROM: 'not-an-address' }, 'invalid_smtp_from'],
    [{ SMTP_FROM: 'a@example.test\r\nBcc: b@example.test' }, 'invalid_smtp_from'],
    [{ SMTP_SECURE: 'sometimes' }, 'invalid_smtp_secure'],
    [{ SMTP_ALLOW_PLAINTEXT: 'sometimes' }, 'invalid_smtp_allow_plaintext'],
    [{ SMTP_HOST: 'smtp.example.test/path' }, 'invalid_smtp_host'],
  ]) {
    const status = notificationChannelStatus({ ...base, ...overrides });
    assert.equal(status.configured, false);
    assert.equal(status.state, 'invalid_config');
    assert.ok(status.reasons.includes(reason));
    assert.equal(JSON.stringify(status).includes(PASSWORD), false);
  }

  const incomplete = notificationChannelStatus({
    SMTP_HOST: 'smtp.example.test',
    SMTP_PORT: 'invalid',
  });
  assert.equal(incomplete.state, 'not_configured');
  assert.deepEqual(incomplete.reasons, ['incomplete_smtp_config']);

  const webhook = notificationChannelStatus({
    ...base,
    SMTP_PORT: 'invalid',
    NOTIFY_WEBHOOK_URL: 'https://notify.example.test/hook?token=hidden-token',
  });
  assert.equal(webhook.channel, 'webhook');
  assert.equal(webhook.state, 'ready');
  assert.equal(JSON.stringify(webhook).includes('hidden-token'), false);
  assert.equal(JSON.stringify(webhook).includes(PASSWORD), false);

  const invalidWebhook = notificationChannelStatus({
    ...base,
    NOTIFY_WEBHOOK_URL: 'file:///tmp/mail',
  });
  assert.equal(invalidWebhook.state, 'invalid_config');
  assert.equal(invalidWebhook.channel, null);
  assert.deepEqual(invalidWebhook.reasons, ['invalid_webhook_url']);
});

test('explicit plaintext opt-in sends AUTH PLAIN and a UTF-8 MIME message', async (t) => {
  const fake = await startSmtpServer(t, { fragmentReplies: true });
  const entry = messageEntry({
    subject: `新的询盘 ${'中文主题'.repeat(18)}`,
    text: '你好，世界。\n网站有新的询盘。\r\n请及时查看。\n'.repeat(12),
  });

  const result = await sendSmtpMail(entry, configFor(fake), { timeoutMs: 3000 });
  assert.deepEqual(result, { accepted: true, responseCode: 250 });

  assert.equal(fake.sessions.length, 1);
  const session = fake.sessions[0];
  assert.equal(session.mailFrom, 'noreply@example.test');
  assert.equal(session.rcptTo, 'owner@example.test');
  assert.equal(session.auth.mechanism, 'PLAIN');
  assert.equal(session.auth.user, 'smtp-user');
  assert.equal(session.auth.pass, PASSWORD);
  assert.equal(session.messages.length, 1);
  assert.ok(session.commands.includes('QUIT'));

  const { headers, body } = parseMessage(session.messages[0]);
  assert.match(headers.get('subject'), /^=\?UTF-8\?B\?/);
  assert.equal(decodeWords(headers.get('subject')), entry.subject);
  assert.equal(
    decodeWords(headers.get('from')),
    'SiteAtlas 团队 <noreply@example.test>',
  );
  assert.equal(headers.get('to'), entry.to);
  assert.equal(headers.get('mime-version'), '1.0');
  assert.equal(headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(headers.get('content-transfer-encoding'), 'base64');
  assert.match(headers.get('message-id'), /^<[^<>\s]+@example\.test>$/);
  assert.ok(Number.isFinite(Date.parse(headers.get('date'))));
  assert.equal(Buffer.from(body, 'base64').toString('utf8'), entry.text);

  for (const line of body.split('\r\n')) {
    assert.ok(line.length <= 76);
  }
});

test('AUTH PLAIN supports a server challenge after the initial response', async (t) => {
  const fake = await startSmtpServer(t, { plainChallenge: true });

  await sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 });

  assert.equal(fake.sessions[0].auth.mechanism, 'PLAIN');
  assert.equal(fake.sessions[0].auth.user, 'smtp-user');
  assert.equal(fake.sessions[0].auth.pass, PASSWORD);
});

test('AUTH PLAIN retries in challenge form when initial response is rejected', async (t) => {
  const fake = await startSmtpServer(t, {
    authMechanisms: ['PLAIN'],
    plainNoInitialResponse: true,
  });

  await sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 });

  const session = fake.sessions[0];
  assert.equal(session.auth.mechanism, 'PLAIN');
  assert.equal(session.auth.user, 'smtp-user');
  assert.equal(session.auth.pass, PASSWORD);
  assert.ok(session.commands.includes('AUTH PLAIN'));
});

test('AUTH LOGIN is used when PLAIN is not advertised', async (t) => {
  const fake = await startSmtpServer(t, { authMechanisms: ['LOGIN'] });

  await sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 });

  const session = fake.sessions[0];
  assert.equal(session.auth.mechanism, 'LOGIN');
  assert.equal(session.auth.user, 'smtp-user');
  assert.equal(session.auth.pass, PASSWORD);
  assert.ok(session.commands.includes('AUTH LOGIN'));
  assert.equal(
    session.commands.some((line) => /^AUTH PLAIN(?:\s|$)/i.test(line)),
    false,
  );
});

test('unsupported PLAIN falls back to advertised LOGIN', async (t) => {
  const fake = await startSmtpServer(t, {
    authMechanisms: ['PLAIN', 'LOGIN'],
    plainReply: 504,
  });

  await sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 });

  const commands = fake.sessions[0].commands;
  const plain = commands.findIndex((line) => /^AUTH PLAIN /i.test(line));
  const login = commands.indexOf('AUTH LOGIN');

  assert.ok(plain >= 0);
  assert.ok(login > plain);
  assert.equal(fake.sessions[0].auth.mechanism, 'LOGIN');
});

test('STARTTLS upgrades the existing connection and refreshes AUTH capabilities', {
  timeout: 20_000,
}, async (t) => {
  const certificate = await certificateFor(t);
  if (!certificate) return;

  const fake = await startSmtpServer(t, {
    certificate,
    starttls: true,
    authMechanisms: ['PLAIN'],
    tlsAuthMechanisms: ['LOGIN'],
    fragmentReplies: true,
  });

  await sendSmtpMail(
    messageEntry(),
    configFor(fake, { SMTP_ALLOW_PLAINTEXT: '0' }),
    {
      timeoutMs: 5000,
      tlsOptions: { rejectUnauthorized: false },
    },
  );

  assert.equal(fake.sessions.length, 1);
  const session = fake.sessions[0];
  assert.equal(session.tlsUpgraded, true);
  assert.equal(session.auth.mechanism, 'LOGIN');

  const starttls = session.order.findIndex((event) => event.command === 'STARTTLS');
  const secure = session.order.findIndex((event) => event.command === 'TLS');
  const auth = session.order.findIndex((event) => event.command === 'AUTH');
  const ehlo = session.order
    .map((event, index) => ({ ...event, index }))
    .filter((event) => event.command === 'EHLO');

  assert.equal(ehlo.length, 2);
  assert.equal(ehlo[0].secure, false);
  assert.equal(ehlo[1].secure, true);
  assert.ok(starttls > ehlo[0].index);
  assert.ok(secure > starttls);
  assert.ok(ehlo[1].index > secure);
  assert.ok(auth > ehlo[1].index);

  for (const event of session.order.filter((item) => (
    item.command === 'AUTH' || item.command === 'AUTH_RESPONSE'
  ))) {
    assert.equal(event.secure, true);
  }
});

test('SMTP_SECURE=true sends over implicit TLS', { timeout: 20_000 }, async (t) => {
  const certificate = await certificateFor(t);
  if (!certificate) return;

  const fake = await startSmtpServer(t, {
    certificate,
    implicitTls: true,
  });

  const config = configFor(fake, {
    SMTP_SECURE: 'true',
    SMTP_ALLOW_PLAINTEXT: '0',
  });
  assert.equal(config.secure, true);

  await sendSmtpMail(messageEntry(), config, {
    timeoutMs: 5000,
    tlsOptions: { rejectUnauthorized: false },
  });

  const session = fake.sessions[0];
  assert.equal(session.secure, true);
  assert.equal(session.auth.mechanism, 'PLAIN');
  assert.equal(session.messages.length, 1);
  assert.equal(session.commands.includes('STARTTLS'), false);

  for (const event of session.order.filter((item) => item.command === 'AUTH')) {
    assert.equal(event.secure, true);
  }
});

test('implicit TLS verifies certificates by default', { timeout: 20_000 }, async (t) => {
  const certificate = await certificateFor(t);
  if (!certificate) return;

  const fake = await startSmtpServer(t, {
    certificate,
    implicitTls: true,
  });

  await assert.rejects(
    sendSmtpMail(
      messageEntry(),
      configFor(fake, {
        SMTP_SECURE: '1',
        SMTP_ALLOW_PLAINTEXT: '0',
      }),
      { timeoutMs: 3000 },
    ),
    smtpCode('smtp_tls_failed'),
  );

  for (const session of fake.sessions) {
    assertNoAuthentication(session);
  }
});

test('default TLS requirement fails before AUTH or envelope commands', async (t) => {
  const fake = await startSmtpServer(t);

  await assert.rejects(
    sendSmtpMail(
      messageEntry(),
      configFor(fake, { SMTP_ALLOW_PLAINTEXT: '' }),
      { timeoutMs: 3000 },
    ),
    smtpCode('smtp_starttls_unavailable'),
  );

  const session = fake.sessions[0];
  assertNoAuthentication(session);
  assert.equal(session.mailFrom, null);
  assert.equal(session.rcptTo, null);
  assert.equal(session.messages.length, 0);
});

test('advertised STARTTLS failure never downgrades to plaintext', async (t) => {
  const fake = await startSmtpServer(t, {
    starttls: true,
    starttlsReply: 454,
  });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    (error) => {
      smtpCode('smtp_tls_failed')(error);
      assert.equal(error.responseCode, 454);
      return true;
    },
  );

  assertNoAuthentication(fake.sessions[0]);
  assert.equal(fake.sessions[0].mailFrom, null);
});

test('explicit caller plaintext override permits an unauthenticated local relay', async (t) => {
  const fake = await startSmtpServer(t, { authMechanisms: [] });
  const config = configFor(fake, {
    SMTP_USER: '',
    SMTP_PASS: '',
    SMTP_ALLOW_PLAINTEXT: '0',
  });

  const result = await sendSmtpMail(messageEntry(), config, {
    timeoutMs: 3000,
    allowPlaintext: true,
  });

  assert.equal(result.accepted, true);
  assert.equal(fake.sessions[0].messages.length, 1);
  assertNoAuthentication(fake.sessions[0]);
});

test('configured credentials require an advertised supported AUTH mechanism', async (t) => {
  const fake = await startSmtpServer(t, { authMechanisms: ['CRAM-MD5'] });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    smtpCode('smtp_auth_failed'),
  );

  assertNoAuthentication(fake.sessions[0]);
  assert.equal(fake.sessions[0].mailFrom, null);
});

test('535 produces a sanitized typed error and an honest outbox retry', async (t) => {
  const payload = Buffer.from(`\0smtp-user\0${PASSWORD}`, 'utf8').toString('base64');
  const fake = await startSmtpServer(t, {
    authReply: 535,
    authText: `Rejected ${PASSWORD} ${payload}`,
  });
  const env = smtpEnv(fake);
  let receivedError;

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    (error) => {
      smtpCode('smtp_auth_failed')(error);
      receivedError = error;
      return true;
    },
  );

  assert.equal(receivedError.responseCode, 535);
  assert.equal(receivedError.message.includes(PASSWORD), false);
  assert.equal(receivedError.message.includes(payload), false);
  assert.equal(JSON.stringify(receivedError).includes(PASSWORD), false);

  const store = [];
  const entry = enqueueTestEntry(store);
  const summary = await dispatchNotificationOutbox(store, {
    env,
    now: NOW,
    timeoutMs: 3000,
  });

  assert.equal(summary.channelStatus.state, 'ready');
  assert.equal(summary.attempted, 1);
  assert.equal(summary.sent, 0);
  assert.equal(summary.failed, 1);
  assert.equal(entry.status, 'retry');
  assert.equal(entry.attempts, 1);
  assert.equal(entry.lastError, 'smtp_auth_failed');
  assert.equal(entry.nextAttemptAt, '2025-01-01T00:01:00.000Z');
  assert.equal(JSON.stringify(entry).includes(PASSWORD), false);
  assert.equal(JSON.stringify(entry).includes(payload), false);
  assert.equal(JSON.stringify(notificationChannelStatus(env)).includes(PASSWORD), false);

  for (const session of fake.sessions) {
    assert.equal(session.mailFrom, null);
    assert.equal(
      session.commands.some((line) => /^AUTH LOGIN$/i.test(line)),
      false,
    );
  }
});

test('MAIL rejection has a typed sender error', async (t) => {
  const fake = await startSmtpServer(t, { mailReply: 550 });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    (error) => {
      smtpCode('smtp_sender_rejected')(error);
      assert.equal(error.responseCode, 550);
      return true;
    },
  );

  assert.equal(fake.sessions[0].rcptTo, null);
  assert.equal(fake.sessions[0].messages.length, 0);
});

test('RCPT rejection has a typed recipient error', async (t) => {
  const fake = await startSmtpServer(t, { rcptReply: 550 });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    (error) => {
      smtpCode('smtp_recipient_rejected')(error);
      assert.equal(error.responseCode, 550);
      return true;
    },
  );

  assert.equal(fake.sessions[0].messages.length, 0);
  assert.equal(fake.sessions[0].commands.includes('DATA'), false);
});

test('DATA command rejection has a typed message error', async (t) => {
  const fake = await startSmtpServer(t, { dataReply: 554 });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    (error) => {
      smtpCode('smtp_message_rejected')(error);
      assert.equal(error.responseCode, 554);
      return true;
    },
  );

  assert.equal(fake.sessions[0].messages.length, 0);
});

test('final DATA rejection has a typed message error', async (t) => {
  const fake = await startSmtpServer(t, { messageReply: 550 });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    (error) => {
      smtpCode('smtp_message_rejected')(error);
      assert.equal(error.responseCode, 550);
      return true;
    },
  );

  assert.equal(fake.sessions[0].messages.length, 1);
});

test('header injection and invalid recipients fail before connecting', async (t) => {
  const fake = await startSmtpServer(t);
  const config = configFor(fake);

  for (const overrides of [
    { to: 'owner@example.test\r\nBcc: victim@example.test' },
    { to: 'owner@example.test\nRCPT TO:<victim@example.test>' },
    { to: 'one@example.test, two@example.test' },
    { subject: 'Subject\r\nBcc: victim@example.test' },
    { subject: 'Subject\nInjected: value' },
  ]) {
    await assert.rejects(
      sendSmtpMail(messageEntry(overrides), config, { timeoutMs: 3000 }),
      smtpCode('smtp_header_invalid'),
    );
  }

  await assert.rejects(
    sendSmtpMail(messageEntry(), {
      ...config,
      from: 'Sender <sender@example.test>\r\nBcc: victim@example.test',
    }),
    smtpCode('smtp_header_invalid'),
  );

  await assert.rejects(
    sendSmtpMail(messageEntry(), { ...config, port: 0 }),
    smtpCode('smtp_config_invalid'),
  );

  assert.equal(fake.sessions.length, 0);
});

test('mismatched multiline reply codes produce a sanitized protocol error', async (t) => {
  const fake = await startSmtpServer(t, {
    ehloReply: `250-fake.local\r\n550 echoed-${PASSWORD}`,
  });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 3000 }),
    (error) => {
      smtpCode('smtp_protocol_error')(error);
      assert.equal(error.message.includes(PASSWORD), false);
      return true;
    },
  );

  assertNoAuthentication(fake.sessions[0]);
});

test('outbox dispatch uses the real SMTP transport without injection', async (t) => {
  const fake = await startSmtpServer(t);
  const store = [];
  const entry = enqueueTestEntry(store);

  const summary = await dispatchNotificationOutbox(store, {
    env: smtpEnv(fake),
    now: NOW,
    timeoutMs: 3000,
  });

  assert.equal(summary.channelStatus.channel, 'smtp');
  assert.equal(summary.channelStatus.state, 'ready');
  assert.equal(summary.attempted, 1);
  assert.equal(summary.sent, 1);
  assert.equal(summary.failed, 0);
  assert.equal(entry.status, 'sent');
  assert.equal(entry.channel, 'smtp');
  assert.equal(entry.lastError, null);
  assert.equal(entry.sentAt, NOW);
  assert.equal(Object.hasOwn(entry, 'claimedAt'), false);
  assert.equal(fake.sessions[0].messages.length, 1);
});

test('a down SMTP server causes an honest retry', async (t) => {
  const listener = net.createServer();
  t.after(async () => {
    if (listener.listening) {
      await new Promise((resolve) => listener.close(resolve));
    }
  });

  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen({ host: '127.0.0.1', port: 0 }, resolve);
  });

  const port = listener.address().port;
  await new Promise((resolve, reject) => {
    listener.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });

  const store = [];
  const entry = enqueueTestEntry(store);
  const summary = await dispatchNotificationOutbox(store, {
    env: smtpEnv({ port }),
    now: NOW,
    timeoutMs: 1500,
  });

  assert.equal(summary.sent, 0);
  assert.equal(summary.failed, 1);
  assert.equal(entry.status, 'retry');
  assert.equal(entry.attempts, 1);
  assert.equal(entry.sentAt, null);
  assert.equal(entry.lastError, 'smtp_connect_failed');
});

test('greeting timeout destroys the socket promptly', { timeout: 5000 }, async (t) => {
  const fake = await startSmtpServer(t, { silentGreeting: true });

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), { timeoutMs: 150 }),
    smtpCode('smtp_timeout'),
  );

  const session = await withinDeadline(fake.connected);
  await withinDeadline(session.closedPromise);
  assert.equal(session.closed, true);
  assert.equal(fake.sockets.size, 0);
  assert.equal(session.commands.length, 0);
});

test('outbox timeout aborts the real socket and preserves smtp_timeout', {
  timeout: 5000,
}, async (t) => {
  const fake = await startSmtpServer(t, { silentGreeting: true });
  const store = [];
  const entry = enqueueTestEntry(store);

  const summary = await dispatchNotificationOutbox(store, {
    env: smtpEnv(fake),
    now: NOW,
    timeoutMs: 150,
  });

  assert.equal(summary.sent, 0);
  assert.equal(summary.failed, 1);
  assert.equal(entry.status, 'retry');
  assert.equal(entry.attempts, 1);
  assert.equal(entry.lastError, 'smtp_timeout');

  const session = await withinDeadline(fake.connected);
  await withinDeadline(session.closedPromise);
  assert.equal(fake.sockets.size, 0);
});

test('external abort destroys an active socket', { timeout: 5000 }, async (t) => {
  const fake = await startSmtpServer(t, { silentGreeting: true });
  const controller = new AbortController();

  const rejection = assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), {
      timeoutMs: 3000,
      signal: controller.signal,
    }),
    smtpCode('smtp_aborted'),
  );

  const session = await withinDeadline(fake.connected);
  controller.abort();
  await rejection;
  await withinDeadline(session.closedPromise);
  assert.equal(fake.sockets.size, 0);
});

test('an already-aborted signal prevents connection', async (t) => {
  const fake = await startSmtpServer(t);
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    sendSmtpMail(messageEntry(), configFor(fake), {
      signal: controller.signal,
      timeoutMs: 3000,
    }),
    smtpCode('smtp_aborted'),
  );

  assert.equal(fake.sessions.length, 0);
});

test('accepted DATA remains successful when the server closes before QUIT', async (t) => {
  const fake = await startSmtpServer(t, { closeAfterAccept: true });

  const result = await sendSmtpMail(messageEntry(), configFor(fake), {
    timeoutMs: 3000,
  });

  assert.deepEqual(result, { accepted: true, responseCode: 250 });
  assert.equal(fake.sessions[0].messages.length, 1);
});

test('dispatch preserves recognized injected error codes and hides unknown errors', async () => {
  const env = {
    SMTP_HOST: 'smtp.example.test',
    SMTP_FROM: 'noreply@example.test',
  };

  const typedStore = [];
  const typedEntry = enqueueTestEntry(typedStore);
  await dispatchNotificationOutbox(typedStore, {
    env,
    now: NOW,
    smtpSend: async () => {
      throw new SmtpError('smtp_recipient_rejected', { responseCode: 550 });
    },
  });
  assert.equal(typedEntry.lastError, 'smtp_recipient_rejected');

  const unknownStore = [];
  const unknownEntry = enqueueTestEntry(unknownStore);
  await dispatchNotificationOutbox(unknownStore, {
    env,
    now: NOW,
    smtpSend: async () => {
      const error = new Error(`Injected failure containing ${PASSWORD}`);
      error.code = `smtp_unknown_${PASSWORD}`;
      throw error;
    },
  });

  assert.equal(unknownEntry.lastError, 'smtp_send_failed');
  assert.equal(unknownEntry.status, 'retry');
  assert.equal(JSON.stringify(unknownEntry).includes(PASSWORD), false);
});
