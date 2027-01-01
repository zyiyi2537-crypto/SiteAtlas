import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  dispatchNotificationOutbox,
  enqueueNotification,
  notificationChannelStatus,
  outboxSummary,
} from '../src/notification-outbox.js';
import {
  applyMemberDeletion,
  applyOrgDeletion,
  planMemberDeletion,
  planOrgDeletion,
} from '../src/account-deletion.js';

function notificationStore() {
  return { notificationOutbox: [] };
}

function enqueue(store, overrides = {}) {
  return enqueueNotification(store, {
    dedupeKey: 'dedupe-1',
    orgId: 'org-1',
    projectId: 'project-1',
    kind: 'inquiry',
    to: 'owner@example.test',
    subject: 'New inquiry',
    text: 'A visitor sent an inquiry',
    payload: { leadId: 'lead-1', privateField: 'not-for-public-view' },
    ...overrides,
  }, {
    now: () => new Date('2025-01-01T00:00:00.000Z'),
    idGen: () => 'notification-1',
  });
}

test('notification channel status covers absent, webhook, ready SMTP, and invalid URL', () => {
  assert.deepEqual(notificationChannelStatus({}), {
    configured: false,
    channel: null,
    state: 'not_configured',
    reasons: ['no_notification_channel_configured'],
    envReserved: [],
  });

  const webhook = notificationChannelStatus({
    NOTIFY_WEBHOOK_URL: 'https://notify.example.test/hook?token=not-a-secret',
    SMTP_HOST: 'smtp.example.test',
    SMTP_PASS: 'smtp-secret',
  });
  assert.equal(webhook.configured, true);
  assert.equal(webhook.channel, 'webhook');
  assert.equal(webhook.state, 'ready');
  assert.equal(webhook.envReserved.includes('SMTP_HOST'), true);
  assert.equal(JSON.stringify(webhook).includes('not-a-secret'), false);
  assert.equal(JSON.stringify(webhook).includes('smtp-secret'), false);

  const smtp = notificationChannelStatus({
    SMTP_HOST: 'smtp.example.test',
    SMTP_FROM: 'noreply@example.test',
    SMTP_USER: 'smtp-user',
    SMTP_PASS: 'smtp-secret',
  });
  assert.equal(smtp.configured, true);
  assert.equal(smtp.channel, 'smtp');
  assert.equal(smtp.state, 'ready');
  assert.deepEqual(smtp.reasons, []);
  assert.deepEqual(smtp.envReserved, ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']);
  assert.equal(JSON.stringify(smtp).includes('smtp-secret'), false);

  const invalid = notificationChannelStatus({ NOTIFY_WEBHOOK_URL: 'file:///tmp/mail' });
  assert.equal(invalid.configured, false);
  assert.equal(invalid.channel, null);
  assert.equal(invalid.state, 'invalid_config');
  assert.deepEqual(invalid.reasons, ['invalid_webhook_url']);
});

test('enqueue is idempotent by dedupeKey and validates required fields', () => {
  const store = notificationStore();
  const first = enqueue(store);
  const second = enqueue(store);

  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.entry, first.entry);
  assert.equal(store.notificationOutbox.length, 1);
  assert.equal(first.entry.status, 'queued');
  assert.equal(first.entry.attempts, 0);
  assert.throws(
    () => enqueueNotification(store, { dedupeKey: '', kind: 'x', to: 'x', subject: 'x' }),
    TypeError,
  );
});

test('replyTo is stored for plain addresses and dropped otherwise', () => {
  const store = notificationStore();
  const ok = enqueueNotification(store, {
    dedupeKey: 'inquiry:1', kind: 'inquiry', to: 'owner@example.com',
    subject: 's', text: 't', replyTo: 'lead@example.com',
  });
  assert.equal(ok.entry.replyTo, 'lead@example.com');
  const bad = enqueueNotification(store, {
    dedupeKey: 'inquiry:2', kind: 'inquiry', to: 'owner@example.com',
    subject: 's', text: 't', replyTo: 'x@y.z\r\nBcc: evil@example.com',
  });
  assert.equal(bad.entry.replyTo, null);
});

test('unconfigured dispatch blocks due entries without sending or burning attempts', async () => {
  const store = notificationStore();
  const { entry } = enqueue(store);
  const summary = await dispatchNotificationOutbox(store, {
    env: {},
    now: () => new Date('2025-01-01T00:00:00.000Z'),
  });

  assert.equal(summary.attempted, 0);
  assert.equal(summary.sent, 0);
  assert.equal(summary.blocked, 1);
  assert.equal(entry.status, 'queued');
  assert.equal(entry.attempts, 0);
  assert.equal(entry.blockedReason, 'no_notification_channel_configured');
});

test('webhook success sends the idempotency header and sent entries are not resent', async () => {
  const store = notificationStore();
  const { entry } = enqueue(store);
  const requests = [];

  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    return { status: 202 };
  };

  const summary = await dispatchNotificationOutbox(store, {
    env: { NOTIFY_WEBHOOK_URL: 'https://notify.example.test/hook' },
    fetchImpl,
    now: () => new Date('2025-01-01T00:00:00.000Z'),
  });
  assert.equal(summary.sent, 1);
  assert.equal(entry.status, 'sent');
  assert.equal(entry.channel, 'webhook');
  assert.equal(requests[0].options.headers['Idempotency-Key'], 'dedupe-1');
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(JSON.parse(requests[0].options.body).kind, 'inquiry');

  const again = await dispatchNotificationOutbox(store, {
    env: { NOTIFY_WEBHOOK_URL: 'https://notify.example.test/hook' },
    fetchImpl,
    now: () => new Date('2025-01-01T00:01:00.000Z'),
  });
  assert.equal(again.attempted, 0);
  assert.equal(requests.length, 1);
});

test('webhook failures retry with exponential backoff and eventually become dead', async () => {
  const store = notificationStore();
  const { entry } = enqueue(store, { maxAttempts: undefined });
  entry.maxAttempts = 2;
  let clock = new Date('2025-01-01T00:00:00.000Z');
  let calls = 0;

  const fetchImpl = async () => {
    calls += 1;
    return { status: 500 };
  };

  const first = await dispatchNotificationOutbox(store, {
    env: { MAIL_WEBHOOK_URL: 'https://mail.example.test/hook' },
    fetchImpl,
    now: () => clock,
  });
  assert.equal(first.failed, 1);
  assert.equal(first.dead, 0);
  assert.equal(entry.status, 'retry');
  assert.equal(entry.attempts, 1);
  assert.equal(entry.nextAttemptAt, '2025-01-01T00:01:00.000Z');
  assert.equal(entry.lastError, 'webhook_http_500');

  const notDue = await dispatchNotificationOutbox(store, {
    env: { MAIL_WEBHOOK_URL: 'https://mail.example.test/hook' },
    fetchImpl,
    now: () => clock,
  });
  assert.equal(notDue.attempted, 0);

  clock = new Date('2025-01-01T00:01:00.000Z');
  const second = await dispatchNotificationOutbox(store, {
    env: { MAIL_WEBHOOK_URL: 'https://mail.example.test/hook' },
    fetchImpl,
    now: () => clock,
  });
  assert.equal(second.failed, 1);
  assert.equal(second.dead, 1);
  assert.equal(entry.status, 'dead');
  assert.equal(entry.attempts, 2);
  assert.equal(calls, 2);
});

test('SMTP dispatch retains support for an injected sender with validated config', async () => {
  const store = notificationStore();
  const { entry } = enqueue(store);
  let receivedConfig;

  const summary = await dispatchNotificationOutbox(store, {
    env: {
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: '587',
      SMTP_FROM: 'noreply@example.test',
      SMTP_USER: 'smtp-user',
      SMTP_PASS: 'smtp-secret',
    },
    smtpSend: async (_entry, config) => {
      receivedConfig = config;
    },
    now: () => new Date('2025-01-01T00:00:00.000Z'),
  });

  assert.equal(summary.channelStatus.state, 'ready');
  assert.equal(summary.sent, 1);
  assert.equal(entry.channel, 'smtp');
  assert.equal(receivedConfig.host, 'smtp.example.test');
  assert.equal(receivedConfig.user, 'smtp-user');
  assert.equal(receivedConfig.pass, 'smtp-secret');
});

function deletionDb() {
  return {
    users: [
      { id: 'user-a', email: 'owner-a@example.test', orgId: 'org-a', role: 'owner' },
      { id: 'member-a', email: 'member-a@example.test', orgId: 'org-a', role: 'member' },
      { id: 'user-b', email: 'owner-b@example.test', orgId: 'org-b', role: 'owner' },
    ],
    orgs: [
      { id: 'org-a', name: 'Org A', ownerUserId: 'user-a' },
      { id: 'org-b', name: 'Org B', ownerUserId: 'user-b' },
    ],
    orders: [
      { id: 'order-a', orgId: 'org-a' },
      { id: 'order-b', orgId: 'org-b' },
    ],
    projects: [
      {
        id: 'project-a',
        orgId: 'org-a',
        slug: 'alpha',
        slugHistory: [{ slug: 'old-alpha' }, { slug: 'archived-alpha' }, { slug: 'alpha' }],
        publish: true,
      },
      {
        id: 'project-b',
        orgId: 'org-b',
        slug: 'beta',
        slugHistory: [],
        publish: false,
      },
    ],
    jobs: [
      { id: 'job-a-ready', orgId: 'org-a', projectId: 'project-a', state: 'ready' },
      { id: 'job-b', orgId: 'org-b', projectId: 'project-b', state: 'running' },
    ],
    leads: [
      { id: 'lead-a', projectId: 'project-a', content: 'private lead content' },
      { id: 'lead-b', projectId: 'project-b', content: 'other tenant content' },
      { id: 'lead-cross', orgId: 'org-a', projectId: 'project-b', content: 'other tenant content' },
    ],
    sessions: [
      { id: 'session-a', userId: 'user-a' },
      { id: 'session-member-a', userId: 'member-a' },
      { id: 'session-b', userId: 'user-b' },
    ],
    passwordResets: [
      { id: 'reset-a', userId: 'user-a' },
      { id: 'reset-b', userId: 'user-b' },
    ],
    notifications: [
      { id: 'notice-a', orgId: 'org-a' },
      { id: 'notice-b', orgId: 'org-b' },
    ],
    complaints: [
      { id: 'complaint-a', projectId: 'project-a' },
      { id: 'complaint-b', projectId: 'project-b' },
    ],
    usageEvents: [
      { id: 'usage-a', orgId: 'org-a' },
      { id: 'usage-b', orgId: 'org-b' },
    ],
    idempotency: [
      { id: 'idem-a', orgId: 'org-a' },
      { id: 'idem-b', orgId: 'org-b' },
    ],
    metricEvents: [
      { id: 'metric-a', orgId: 'org-a', projectId: 'project-a' },
      { id: 'metric-b', orgId: 'org-b', projectId: 'project-b' },
    ],
    orgMonthlyReports: [
      { id: 'report-a', orgId: 'org-a' },
      { id: 'report-b', orgId: 'org-b' },
    ],
    modelUsageOutbox: [
      { id: 'model-a', orgId: 'org-a', projectId: 'project-a' },
      { id: 'model-b', orgId: 'org-b', projectId: 'project-b' },
    ],
    notificationOutbox: [
      { id: 'outbox-a', orgId: 'org-a' },
      { id: 'outbox-b', orgId: 'org-b' },
    ],
    slugReservations: [
      { slug: 'old-alpha', projectId: 'legacy-project', reservedAt: '2024-01-01', reason: 'prior' },
    ],
    deletionAudit: [],
  };
}

test('organization deletion plan and apply isolate tenants, tombstone slugs, and hash audit email', () => {
  const db = deletionDb();
  const plan = planOrgDeletion(db, 'org-a');

  assert.deepEqual(plan.userIds, ['user-a', 'member-a']);
  assert.deepEqual(plan.projectIds, ['project-a']);
  assert.deepEqual(plan.slugs, ['alpha', 'old-alpha', 'archived-alpha']);
  assert.equal(plan.counts.leads, 1);
  assert.equal(plan.counts.sessions, 2);
  assert.equal(plan.counts.notificationOutbox, 1);

  const result = applyOrgDeletion(db, 'org-a', {
    actorEmail: 'owner-a@example.test',
    now: () => new Date('2025-02-03T04:05:06.000Z'),
    idGen: () => 'audit-org-a',
    exportReceipt: {
      exportedAt: '2025-02-03T04:00:00.000Z',
      skippedExport: false,
      unsafeDetail: 'must not be retained',
    },
  });

  assert.equal(result.auditId, 'audit-org-a');
  assert.deepEqual(result.slugs, ['alpha', 'old-alpha', 'archived-alpha']);
  assert.deepEqual(result.projects, [
    { id: 'project-a', slug: 'alpha', wasPublished: true },
  ]);
  assert.equal(db.orgs.some((org) => org.id === 'org-a'), false);
  assert.equal(db.orgs.some((org) => org.id === 'org-b'), true);
  assert.equal(db.projects.some((project) => project.id === 'project-b'), true);
  assert.equal(db.leads.some((lead) => lead.id === 'lead-cross'), true);
  assert.equal(db.sessions.some((session) => session.userId === 'user-b'), true);
  assert.equal(db.notificationOutbox.length, 1);
  assert.equal(db.notificationOutbox[0].orgId, 'org-b');

  const oldAlphaReservations = db.slugReservations.filter((row) => row.slug === 'old-alpha');
  assert.equal(oldAlphaReservations.length, 1);
  assert.equal(
    db.slugReservations.some((row) => row.slug === 'alpha' && row.reason === 'account_deleted'),
    true,
  );
  assert.equal(
    db.slugReservations.some((row) => row.slug === 'archived-alpha' && row.reason === 'account_deleted'),
    true,
  );

  const audit = db.deletionAudit[0];
  assert.equal(audit.type, 'org_deleted');
  assert.equal(audit.actorEmailHash.length, 64);
  assert.equal(audit.actorEmailHash, createHash('sha256').update('owner-a@example.test').digest('hex'));
  assert.equal(audit.exportReceipt.exportedAt, '2025-02-03T04:00:00.000Z');
  assert.equal('unsafeDetail' in audit.exportReceipt, false);
  assert.equal(JSON.stringify(audit).includes('owner-a@example.test'), false);
  assert.equal(JSON.stringify(audit).includes('private lead content'), false);
  assert.equal(JSON.stringify(audit).includes('Org A'), false);
});

test('running jobs block organization deletion before mutation', () => {
  const db = deletionDb();
  db.jobs.push({ id: 'job-a-running', orgId: 'org-a', state: 'running' });
  const userCount = db.users.length;

  assert.throws(
    () => applyOrgDeletion(db, 'org-a', {
      actorEmail: 'owner-a@example.test',
      now: '2025-01-01T00:00:00.000Z',
      idGen: () => 'must-not-be-used',
    }),
    (error) => error.code === 'RUNNING_JOBS',
  );
  assert.equal(db.users.length, userCount);
  assert.equal(db.orgs.some((org) => org.id === 'org-a'), true);
  assert.equal(db.deletionAudit.length, 0);
});

test('member deletion is limited to members and retains the organization', () => {
  const db = deletionDb();

  assert.equal(planMemberDeletion(db, 'member-a').counts.sessions, 1);
  assert.throws(
    () => applyMemberDeletion(db, 'user-a', {
      actorEmail: 'owner-a@example.test',
      now: '2025-01-01T00:00:00.000Z',
      idGen: () => 'owner-audit',
    }),
    (error) => error.code === 'OWNER_MUST_DELETE_ORG',
  );

  const result = applyMemberDeletion(db, 'member-a', {
    actorEmail: 'member-a@example.test',
    now: () => new Date('2025-03-04T05:06:07.000Z'),
    idGen: () => 'audit-member-a',
  });
  assert.equal(result.auditId, 'audit-member-a');
  assert.equal(db.users.some((user) => user.id === 'member-a'), false);
  assert.equal(db.sessions.some((session) => session.userId === 'member-a'), false);
  assert.equal(db.orgs.some((org) => org.id === 'org-a'), true);
  assert.equal(db.projects.some((project) => project.id === 'project-a'), true);

  const audit = db.deletionAudit[0];
  assert.equal(audit.type, 'member_deleted');
  assert.equal(audit.orgId, 'org-a');
  assert.equal(audit.actorEmailHash.length, 64);
  assert.equal(JSON.stringify(audit).includes('member-a@example.test'), false);
});

test('array store + org-scoped dispatch (console wiring, tenant isolation)', async () => {
  const outbox = [];
  enqueueNotification(outbox, { dedupeKey: 'inquiry:1', orgId: 'org-a', kind: 'inquiry', to: 'a@x.test', subject: 's', text: 't' });
  enqueueNotification(outbox, { dedupeKey: 'inquiry:2', orgId: 'org-b', kind: 'inquiry', to: 'b@x.test', subject: 's', text: 't' });
  let calls = 0;
  const summary = await dispatchNotificationOutbox(outbox, {
    env: { NOTIFY_WEBHOOK_URL: 'https://notify.example.test/hook' },
    orgId: 'org-a',
    fetchImpl: async () => { calls += 1; return { status: 200 }; },
  });
  assert.equal(summary.sent, 1);
  assert.equal(calls, 1);
  assert.equal(outbox.find((e) => e.orgId === 'org-b').status, 'queued');
  assert.equal(outboxSummary(outbox, 'org-a').sent, 1);
});
