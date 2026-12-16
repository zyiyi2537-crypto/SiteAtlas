import {
  DATA_DASHBOARD_PLATFORMS,
  dashboardProduct,
  normalizeDashboardPlatform,
} from "./data-dashboard";
import type { UPlatform, UTopic, UWorkspaceMeta } from "./unicorn";

/** Keep unknown existing selections so editing a plan never silently drops them. */
export function monitoringPlatformKey(value: string) {
  return (
    normalizeDashboardPlatform(value) ||
    ({ kimi: "kimi-app", "xhs-dots": "xhs-dots-app" }[value] ?? value)
  );
}

export function monitoringGroup(topic: UTopic, meta?: UWorkspaceMeta) {
  return meta?.groups[topic.id] ?? topic.keyword;
}

export function monitoringGroups(topics: UTopic[], meta?: UWorkspaceMeta) {
  return [
    ...new Set(
      [
        ...(meta?.question_groups || []),
        ...topics.map((topic) => monitoringGroup(topic, meta)),
      ].filter(Boolean),
    ),
  ];
}

export function monitoringState(
  topic: UTopic,
): "enabled" | "disabled" | "frozen" {
  return !topic.is_active
    ? "frozen"
    : topic.monitoring_enabled
      ? "enabled"
      : "disabled";
}

export function monitoringPlatforms(values: string[]) {
  return [...new Set(values.map(monitoringPlatformKey))];
}

export function monitoringPlatformLabel(
  value: string,
  catalog: UPlatform[] = [],
) {
  const id = monitoringPlatformKey(value);
  const known = DATA_DASHBOARD_PLATFORMS.find((platform) => platform.id === id);
  return known
    ? known.product
    : catalog.find(
        (platform) => monitoringPlatformKey(platform.platform) === id,
      )?.name || id;
}

export function monitoringEstimate(topics: UTopic[], catalog?: UPlatform[]) {
  const active = topics.filter((topic) => monitoringState(topic) === "enabled");
  const prices = new Map(
    (catalog || []).map((platform) => [
      monitoringPlatformKey(platform.platform),
      platform,
    ]),
  );
  let conversations = 0,
    points = 0;
  let complete = Boolean(catalog);
  for (const topic of active) {
    const evidence = new Set(
      monitoringPlatforms(topic.screenshot_platforms || []),
    );
    for (const id of monitoringPlatforms(topic.monitoring_platforms)) {
      conversations++;
      const price = prices.get(id);
      const cost = evidence.has(id)
        ? price?.points_with_evidence
        : price?.points;
      if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0)
        complete = false;
      else points += cost;
    }
  }
  return {
    questions: active.length,
    conversations,
    points: complete ? Math.round(points * 100) / 100 : null,
  };
}

export function filterMonitoringQuestions(
  topics: UTopic[],
  meta: UWorkspaceMeta | undefined,
  filter: {
    q: string;
    group: string;
    state: string;
    platform: string;
    type: string;
  },
) {
  const q = filter.q.trim().toLocaleLowerCase();
  return topics.filter((topic) => {
    const group = monitoringGroup(topic, meta);
    return (
      (!q ||
        [topic.keyword, topic.search_prompt, group].some((text) =>
          text?.toLocaleLowerCase().includes(q),
        )) &&
      (!filter.group ||
        (filter.group === "__ungrouped" ? !group : group === filter.group)) &&
      (!filter.state || monitoringState(topic) === filter.state) &&
      (!filter.platform ||
        monitoringPlatforms(topic.monitoring_platforms).some(id => id === filter.platform || dashboardProduct(id) === filter.platform)) &&
      (!filter.type || topic.topic_type === filter.type)
    );
  });
}

export function renameMonitoringGroup(
  meta: UWorkspaceMeta,
  topics: UTopic[],
  from: string,
  to: string,
): UWorkspaceMeta {
  const groups = { ...meta.groups };
  for (const topic of topics)
    if (monitoringGroup(topic, meta) === from) groups[topic.id] = to;
  return {
    ...meta,
    groups,
    question_groups: [
      ...new Set(
        monitoringGroups(topics, meta)
          .map((group) => (group === from ? to : group))
          .filter(Boolean),
      ),
    ],
  };
}
