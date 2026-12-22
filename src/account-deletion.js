import { createHash, randomUUID } from 'node:crypto';

const ORG_COLLECTIONS = [
  'users',
  'orgs',
  'orders',
  'projects',
  'jobs',
  'leads',
  'sessions',
  'passwordResets',
  'notifications',
  'complaints',
  'usageEvents',
  'idempotency',
  'metricEvents',
  'orgMonthlyReports',
  'modelUsageOutbox',
  'notificationOutbox',
];

function rows(db, collection) {
  return Array.isArray(db?.[collection]) ? db[collection] : [];
}

function ensureRows(db, collection) {
  if (!Array.isArray(db[collection])) db[collection] = [];
  return db[collection];
}

function uniqueIds(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const id = item?.id;
    if (id === undefined || id === null || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function projectSlugs(project) {
  const result = [];
  if (typeof project?.slug === 'string' && project.slug !== '') {
    result.push(project.slug);
  }

  if (Array.isArray(project?.slugHistory)) {
    for (const historyItem of project.slugHistory) {
      const slug = typeof historyItem === 'string' ? historyItem : historyItem?.slug;
      if (typeof slug === 'string' && slug !== '') result.push(slug);
    }
  }
  return result;
}

function orgPredicates(orgId, userIds, projectIds) {
  const userIdSet = new Set(userIds);
  const projectIdSet = new Set(projectIds);

  return {
    users: (row) => row?.orgId === orgId,
    orgs: (row) => row?.id === orgId,
    orders: (row) => row?.orgId === orgId,
    projects: (row) => row?.orgId === orgId,
    jobs: (row) => row?.orgId === orgId || projectIdSet.has(row?.projectId),
    leads: (row) => projectIdSet.has(row?.projectId),
    sessions: (row) => userIdSet.has(row?.userId),
    passwordResets: (row) => userIdSet.has(row?.userId),
    notifications: (row) => row?.orgId === orgId || projectIdSet.has(row?.projectId),
    complaints: (row) => projectIdSet.has(row?.projectId),
    usageEvents: (row) => row?.orgId === orgId || projectIdSet.has(row?.projectId),
    idempotency: (row) => row?.orgId === orgId,
    metricEvents: (row) => row?.orgId === orgId || projectIdSet.has(row?.projectId),
    orgMonthlyReports: (row) => row?.orgId === orgId,
    modelUsageOutbox: (row) => row?.orgId === orgId || projectIdSet.has(row?.projectId),
    notificationOutbox: (row) => row?.orgId === orgId || projectIdSet.has(row?.projectId),
  };
}

function orgPlan(db, orgId) {
  const org = rows(db, 'orgs').find((row) => row?.id === orgId);
  if (!org) return null;

  const users = rows(db, 'users').filter((row) => row?.orgId === orgId);
  const projects = rows(db, 'projects').filter((row) => row?.orgId === orgId);
  const userIds = uniqueIds(users);
  const projectIds = uniqueIds(projects);
  const predicates = orgPredicates(orgId, userIds, projectIds);

  const slugs = [];
  const seenSlugs = new Set();
  for (const project of projects) {
    for (const slug of projectSlugs(project)) {
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      slugs.push(slug);
    }
  }

  const counts = {};
  for (const collection of ORG_COLLECTIONS) {
    counts[collection] = rows(db, collection)
      .filter(predicates[collection]).length;
  }

  const runningJobIds = rows(db, 'jobs')
    .filter((job) => job?.orgId === orgId && job.state !== 'ready' && job.state !== 'failed')
    .map((job) => job.id);

  return {
    orgId,
    userIds,
    projectIds,
    slugs,
    counts,
    runningJobIds,
  };
}

export function planOrgDeletion(db, orgId) {
  if (!db || typeof db !== 'object') return null;
  return orgPlan(db, orgId);
}

function deletionError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizedNow(now) {
  const value = typeof now === 'function' ? now() : now;
  const date = value === undefined || value === null
    ? new Date()
    : value instanceof Date
      ? value
      : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('now must provide a valid date');
  return date.toISOString();
}

function emailHash(email) {
  return createHash('sha256')
    .update(String(email ?? ''), 'utf8')
    .digest('hex');
}

function removeMatching(db, collection, predicate) {
  if (!Array.isArray(db[collection])) return;
  db[collection] = db[collection].filter((row) => !predicate(row));
}

function exportReceiptView(exportReceipt) {
  if (exportReceipt === null || exportReceipt === undefined) return null;
  return {
    exportedAt: exportReceipt && typeof exportReceipt === 'object'
      ? exportReceipt.exportedAt ?? null
      : null,
    skippedExport: Boolean(
      exportReceipt
      && typeof exportReceipt === 'object'
      && exportReceipt.skippedExport,
    ),
  };
}

export function applyOrgDeletion(
  db,
  orgId,
  {
    actorEmail,
    now,
    idGen = randomUUID,
    exportReceipt = null,
  } = {},
) {
  const plan = planOrgDeletion(db, orgId);
  if (!plan) throw deletionError('Organization not found', 'ORG_NOT_FOUND');
  if (plan.runningJobIds.length > 0) {
    throw deletionError('Organization has running jobs', 'RUNNING_JOBS');
  }

  const deletedAt = normalizedNow(now);
  const projects = rows(db, 'projects')
    .filter((project) => project?.orgId === orgId)
    .map((project) => ({
      id: project.id,
      slug: project.slug ?? null,
      wasPublished: Boolean(project.publish),
    }));

  const projectBySlug = new Map();
  for (const project of rows(db, 'projects').filter((row) => row?.orgId === orgId)) {
    for (const slug of projectSlugs(project)) {
      if (!projectBySlug.has(slug)) projectBySlug.set(slug, project.id);
    }
  }

  const predicates = orgPredicates(orgId, plan.userIds, plan.projectIds);
  for (const collection of ORG_COLLECTIONS) {
    removeMatching(db, collection, predicates[collection]);
  }

  const slugReservations = ensureRows(db, 'slugReservations');
  const existingSlugs = new Set(
    slugReservations.map((reservation) => reservation?.slug),
  );

  for (const slug of plan.slugs) {
    if (existingSlugs.has(slug)) continue;
    slugReservations.push({
      slug,
      projectId: projectBySlug.get(slug) ?? null,
      reservedAt: deletedAt,
      reason: 'account_deleted',
    });
    existingSlugs.add(slug);
  }

  const idGenFn = typeof idGen === 'function' ? idGen : randomUUID;
  const auditId = idGenFn();
  const audit = {
    id: auditId,
    type: 'org_deleted',
    orgId,
    at: deletedAt,
    actorEmailHash: emailHash(actorEmail),
    counts: { ...plan.counts },
    slugs: [...plan.slugs],
    exportReceipt: exportReceiptView(exportReceipt),
  };
  ensureRows(db, 'deletionAudit').push(audit);

  return {
    summary: { ...plan.counts },
    slugs: [...plan.slugs],
    projects,
    auditId,
  };
}

export function planMemberDeletion(db, userId) {
  if (!db || typeof db !== 'object') return null;
  const user = rows(db, 'users').find((row) => row?.id === userId);
  if (!user) return null;

  return {
    userId,
    orgId: user.orgId ?? null,
    role: user.role,
    counts: {
      users: 1,
      sessions: rows(db, 'sessions').filter((row) => row?.userId === userId).length,
      passwordResets: rows(db, 'passwordResets')
        .filter((row) => row?.userId === userId).length,
    },
  };
}

export function applyMemberDeletion(
  db,
  userId,
  { actorEmail, now, idGen = randomUUID, exportReceipt = null } = {},
) {
  const user = rows(db, 'users').find((row) => row?.id === userId);
  if (!user) throw deletionError('User not found', 'USER_NOT_FOUND');
  if (user.role === 'owner') {
    throw deletionError('Owner must delete the organization', 'OWNER_MUST_DELETE_ORG');
  }
  if (user.role !== 'member') {
    throw deletionError('Only members can be deleted independently', 'MEMBER_ONLY');
  }

  const plan = planMemberDeletion(db, userId);
  const deletedAt = normalizedNow(now);
  removeMatching(db, 'users', (row) => row?.id === userId);
  removeMatching(db, 'sessions', (row) => row?.userId === userId);
  removeMatching(db, 'passwordResets', (row) => row?.userId === userId);

  const idGenFn = typeof idGen === 'function' ? idGen : randomUUID;
  const auditId = idGenFn();
  ensureRows(db, 'deletionAudit').push({
    id: auditId,
    type: 'member_deleted',
    orgId: user.orgId ?? null,
    at: deletedAt,
    actorEmailHash: emailHash(actorEmail),
    counts: { ...plan.counts },
    exportReceipt: exportReceiptView(exportReceipt),
  });

  return {
    summary: { ...plan.counts },
    auditId,
  };
}
