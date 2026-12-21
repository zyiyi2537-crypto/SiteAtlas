"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Bell,
  LoaderCircle,
  MapPin,
  RefreshCw,
  Server,
  Trash2,
  UserPlus,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { errMsg, fmtDate, post } from "@/lib/console";
import type { Me, Order } from "@/lib/console";

type NotificationItem = {
  id: string;
  title?: string;
  body?: string;
  type?: string;
  readAt?: string | null;
  createdAt?: string;
  projectId?: string;
};

type NotificationsResponse = {
  notifications?: NotificationItem[];
  unread?: number;
};

type PublicMember = {
  id: string;
  email: string;
  role?: string;
  createdAt?: string;
};

type MembersResponse = {
  members?: PublicMember[];
};

type EntitlementResponse = {
  order?: Order | null;
};

type SkuRecord = {
  id: string;
  name: string;
  purpose: string;
  vcpu: unknown;
  memoryGb: unknown;
  diskGb: unknown;
  price: unknown;
  priceNote: string;
  regions: string[];
};

type SkusResponse = {
  skus?: unknown[];
  selection?: unknown;
};

type SkuSelectionResponse = {
  selection?: unknown;
  message?: unknown;
  [key: string]: unknown;
};

type SkuSelection = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function valueText(value: unknown, fallback = ""): string {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }

  return String(value);
}

function countValue(value: unknown): string {
  return value === null || value === undefined || value === ""
    ? "0"
    : String(value);
}

function OrderEntitlementCard({
  order,
  loading,
  error,
}: {
  order: Order | null;
  loading: boolean;
  error: string;
}) {
  if (loading) {
    return (
      <Card className="rounded-3xl border-border bg-white">
        <CardContent className="flex min-h-40 items-center justify-center gap-3">
          <LoaderCircle
            className="size-5 animate-spin text-primary"
            aria-hidden="true"
          />
          <span className="text-sm text-muted-foreground">
            正在读取服务权益…
          </span>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="rounded-3xl border-border bg-white">
        <CardHeader>
          <CardTitle className="text-xl">服务权益</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!order) {
    return (
      <Card className="rounded-3xl border-border bg-white">
        <CardHeader>
          <CardTitle className="text-xl">服务权益</CardTitle>
          <CardDescription>
            当前暂无服务权益记录。
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const pkg = asRecord(order.package);
  const items = Array.isArray(pkg.items)
    ? pkg.items.filter(isRecord)
    : [];
  const entitlement = asRecord(order.entitlement);
  const usage = asRecord(order.usage);
  const gate = asRecord(order.activationGate);
  const skuSelection = asRecord(order.skuSelection);
  const hasSkuSelection =
    order.skuSelection !== null &&
    order.skuSelection !== undefined &&
    Object.keys(skuSelection).length > 0;
  const hasSitesLimit =
    entitlement.sitesLimit !== null &&
    entitlement.sitesLimit !== undefined &&
    entitlement.sitesLimit !== "";

  let gateLabel = "";
  if (gate.status === "pending_confirmation") {
    gateLabel = "待确认开通";
  } else if (gate.status === "active") {
    gateLabel = "已开通";
  } else {
    gateLabel = valueText(gate.status, "待确认");
  }

  const expiresAt = valueText(entitlement.expiresAt);
  const priceStatus = valueText(order.priceStatus);
  const skuName = valueText(
    skuSelection.skuName || skuSelection.skuId,
  );
  const skuRegion = valueText(skuSelection.region);

  return (
    <Card className="overflow-hidden rounded-3xl border-border bg-white">
      <CardHeader className="gap-3 border-b border-border/70">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="mb-1 text-xs font-medium tracking-[0.16em] text-muted-foreground">
              服务摘要
            </p>
            <CardTitle className="truncate text-xl">
              {valueText(pkg.name, "网站建设与托管")}
            </CardTitle>
          </div>
          {priceStatus ? (
            <Badge variant="secondary" className="shrink-0">
              {priceStatus}
            </Badge>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-6">
        {items.length ? (
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {items.map((item, index) => (
              <li
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                key={`${valueText(item.label, "service")}-${index}`}
              >
                <span className="min-w-0 truncate">
                  {valueText(item.label, "服务项目")}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {valueText(
                    item.status,
                    item.included ? "已包含" : "未包含",
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            套餐服务信息将在这里展示。
          </p>
        )}

        {hasSitesLimit ? (
          <ul className="divide-y divide-border border-y border-border text-sm">
            <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
              <span>站点额度</span>
              <span className="text-muted-foreground">
                {countValue(usage.sitesUsed)} /{" "}
                {valueText(entitlement.sitesLimit)} 个
              </span>
            </li>
            <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
              <span>本月生成额度</span>
              <span className="text-muted-foreground">
                已用 {countValue(usage.generationsUsedThisMonth)} /{" "}
                {valueText(entitlement.generationsPerMonth)} 次
              </span>
            </li>
            <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
              <span>托管期限</span>
              <span className="text-right text-muted-foreground">
                {valueText(entitlement.hostingTermDays)} 天 · 到期{" "}
                {expiresAt ? expiresAt.slice(0, 10) : ""}
              </span>
            </li>
            <li className="flex min-w-0 flex-wrap justify-between gap-3 py-3">
              <span>到期处理</span>
              <span className="text-right text-muted-foreground">
                {valueText(entitlement.expiryPolicy)}
              </span>
            </li>
          </ul>
        ) : null}

        {hasSkuSelection ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm">
            <span className="min-w-0">
              服务器规格：
              {skuName}
              {skuRegion ? ` · ${skuRegion}` : ""}
            </span>
            <Badge variant="secondary">
              {valueText(skuSelection.priceNote, "待定")}
            </Badge>
          </div>
        ) : null}

        {gate.label || gate.status ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm">
            <span>{valueText(gate.label, "服务开通")}</span>
            <Badge variant="secondary">{gateLabel}</Badge>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function NotificationsPanel({
  onUnreadChange,
}: {
  onUnreadChange: (count: number) => void;
}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadNotifications() {
      setLoading(true);
      setError("");

      try {
        const result = await api<NotificationsResponse>(
          "/api/notifications",
        );

        if (!active) {
          return;
        }

        const nextUnread = Math.max(0, Number(result.unread) || 0);
        setNotifications(
          Array.isArray(result.notifications)
            ? result.notifications
            : [],
        );
        setUnread(nextUnread);
        onUnreadChange(nextUnread);
      } catch (loadError: unknown) {
        if (!active) {
          return;
        }

        setError(errMsg(loadError));
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadNotifications();

    return () => {
      active = false;
    };
  }, [onUnreadChange, reloadKey]);

  async function markAllRead() {
    if (marking || unread === 0) {
      return;
    }

    setMarking(true);
    setActionError("");

    try {
      await post("/api/notifications/read", {});
      setUnread(0);
      onUnreadChange(0);
      setReloadKey((current) => current + 1);
    } catch (markError: unknown) {
      setActionError(errMsg(markError));
    } finally {
      setMarking(false);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <section className="flex min-w-0 flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="mb-2 text-sm text-muted-foreground">消息中心</p>
          <h1 className="text-3xl font-semibold tracking-tight">
            通知
          </h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            查看项目和组织的最新通知。
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={marking || unread === 0}
          onClick={() => void markAllRead()}
          aria-busy={marking}
        >
          {marking ? (
            <LoaderCircle
              className="mr-2 size-4 animate-spin"
              aria-hidden="true"
            />
          ) : null}
          全部标为已读
        </Button>
      </section>

      {actionError ? (
        <p className="text-sm text-destructive" role="alert">
          {actionError}
        </p>
      ) : null}

      <Card className="rounded-3xl border-border bg-white">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl">
              <Bell className="size-5 text-primary" aria-hidden="true" />
              全部通知
            </CardTitle>
            <CardDescription className="mt-1">
              {unread ? `${unread} 条未读通知` : "目前没有未读通知"}
            </CardDescription>
          </div>
          <Badge variant={unread ? "info" : "secondary"}>
            {unread} 条未读
          </Badge>
        </CardHeader>

        <CardContent>
          {loading ? (
            <div className="flex min-h-40 items-center justify-center gap-3">
              <LoaderCircle
                className="size-5 animate-spin text-primary"
                aria-hidden="true"
              />
              <span className="text-sm text-muted-foreground">
                正在读取通知…
              </span>
            </div>
          ) : error ? (
            <div className="flex min-h-40 flex-col items-center justify-center gap-4 text-center">
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setReloadKey((current) => current + 1)}
              >
                <RefreshCw className="mr-2 size-4" aria-hidden="true" />
                重新读取
              </Button>
            </div>
          ) : notifications.length ? (
            <div className="divide-y divide-border rounded-2xl border border-border">
              {notifications.map((notification) => {
                const isUnread = !notification.readAt;
                const createdAt = fmtDate(notification.createdAt);

                return (
                  <article
                    className={[
                      "min-w-0 space-y-2 px-4 py-4 sm:px-5",
                      isUnread ? "bg-primary/[0.025]" : "bg-white",
                    ].join(" ")}
                    key={notification.id}
                  >
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        {isUnread ? (
                          <Badge variant="info">未读</Badge>
                        ) : null}
                        <h2 className="min-w-0 truncate text-sm font-semibold">
                          {notification.title || "通知"}
                        </h2>
                        {notification.type ? (
                          <span className="text-xs text-muted-foreground">
                            {notification.type}
                          </span>
                        ) : null}
                      </div>
                      {createdAt ? (
                        <time
                          className="shrink-0 text-xs text-muted-foreground"
                          dateTime={notification.createdAt}
                        >
                          {createdAt}
                        </time>
                      ) : null}
                    </div>
                    {notification.body ? (
                      <p className="break-words text-sm leading-6 text-muted-foreground">
                        {notification.body}
                      </p>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-center">
              <Bell
                className="size-7 text-muted-foreground/60"
                aria-hidden="true"
              />
              <p className="text-sm text-muted-foreground">
                暂无通知。
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function MembersPanel({ me }: { me: Me }) {
  const isOwner =
    String(me.user.role || "").toLowerCase() === "owner";
  const [members, setMembers] = useState<PublicMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState("");
  const [entitlement, setEntitlement] = useState<Order | null>(null);
  const [entitlementLoading, setEntitlementLoading] = useState(true);
  const [entitlementError, setEntitlementError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePassword, setInvitePassword] = useState("");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteMessage, setInviteMessage] = useState("");
  const [removingId, setRemovingId] = useState("");

  useEffect(() => {
    let active = true;

    async function loadMembers() {
      setMembersLoading(true);
      setMembersError("");

      try {
        const result = await api<MembersResponse>("/api/org/members");

        if (active) {
          setMembers(
            Array.isArray(result.members) ? result.members : [],
          );
        }
      } catch (loadError: unknown) {
        if (active) {
          setMembersError(errMsg(loadError));
        }
      } finally {
        if (active) {
          setMembersLoading(false);
        }
      }
    }

    async function loadEntitlement() {
      setEntitlementLoading(true);
      setEntitlementError("");

      try {
        const result = await api<EntitlementResponse>(
          "/api/org/entitlement",
        );

        if (active) {
          setEntitlement(result.order || null);
        }
      } catch (loadError: unknown) {
        if (active) {
          setEntitlementError(errMsg(loadError));
        }
      } finally {
        if (active) {
          setEntitlementLoading(false);
        }
      }
    }

    void loadMembers();
    void loadEntitlement();

    return () => {
      active = false;
    };
  }, [reloadKey]);

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isOwner || inviting || !event.currentTarget.reportValidity()) {
      return;
    }

    const email = inviteEmail.trim();
    const password = invitePassword;

    setInviting(true);
    setInviteError("");
    setInviteMessage("");

    try {
      const result = await post<{
        member?: PublicMember;
        message?: unknown;
      }>("/api/org/members", {
        email,
        password,
      });

      setInviteEmail("");
      setInvitePassword("");
      setInviteMessage(
        typeof result.message === "string"
          ? result.message
          : "成员已添加",
      );
      setReloadKey((current) => current + 1);
    } catch (inviteFailure: unknown) {
      setInviteError(errMsg(inviteFailure));
    } finally {
      setInviting(false);
    }
  }

  async function removeMember(member: PublicMember) {
    if (
      !isOwner ||
      member.id === me.user.id ||
      String(member.role || "").toLowerCase() === "owner" ||
      removingId
    ) {
      return;
    }

    if (!window.confirm("确认移除该成员？")) {
      return;
    }

    setRemovingId(member.id);
    setMembersError("");

    try {
      await api(`/api/org/members/${encodeURIComponent(member.id)}`, {
        method: "DELETE",
      });
      setMembers((current) =>
        current.filter((item) => item.id !== member.id),
      );
    } catch (removeError: unknown) {
      setMembersError(errMsg(removeError));
    } finally {
      setRemovingId("");
    }
  }

  return (
    <div className="min-w-0 space-y-8">
      <section className="min-w-0">
        <p className="mb-2 text-sm text-muted-foreground">组织设置</p>
        <h1 className="text-3xl font-semibold tracking-tight">
          组织成员
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
          管理可以进入控制台的组织成员。
        </p>
      </section>

      {!isOwner ? (
        <Card className="rounded-3xl border-border bg-white">
          <CardContent className="p-5 text-sm leading-6 text-muted-foreground">
            您当前不是组织所有者，只能查看成员。
          </CardContent>
        </Card>
      ) : (
        <Card className="rounded-3xl border-border bg-white">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <UserPlus className="size-5 text-primary" aria-hidden="true" />
              邀请成员
            </CardTitle>
            <CardDescription className="leading-6">
              成员使用这里设置的邮箱和密码登录控制台。密码至少 8 位。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end"
              onSubmit={inviteMember}
            >
              <div className="min-w-0 space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="member-invite-email"
                >
                  成员邮箱
                </label>
                <Input
                  id="member-invite-email"
                  type="email"
                  name="email"
                  required
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                />
              </div>

              <div className="min-w-0 space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="member-invite-password"
                >
                  初始密码
                </label>
                <Input
                  id="member-invite-password"
                  type="password"
                  name="password"
                  required
                  minLength={8}
                  value={invitePassword}
                  onChange={(event) =>
                    setInvitePassword(event.target.value)
                  }
                  placeholder="至少 8 位"
                  aria-describedby="member-invite-password-hint"
                  autoComplete="new-password"
                />
                <p
                  className="text-xs leading-5 text-muted-foreground"
                  id="member-invite-password-hint"
                >
                  成员用此密码登录。
                </p>
              </div>

              <Button
                type="submit"
                disabled={inviting}
                aria-busy={inviting}
              >
                {inviting ? (
                  <LoaderCircle
                    className="mr-2 size-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : null}
                邀请成员
              </Button>
            </form>

            {inviteError ? (
              <p className="mt-4 text-sm text-destructive" role="alert">
                {inviteError}
              </p>
            ) : null}
            {inviteMessage ? (
              <p className="mt-4 text-sm text-green-700" role="status">
                {inviteMessage}
              </p>
            ) : null}
          </CardContent>
        </Card>
      )}

      <Card className="rounded-3xl border-border bg-white">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-xl">成员列表</CardTitle>
            <CardDescription className="mt-1">
              组织中可以登录控制台的成员。
            </CardDescription>
          </div>
          <Badge variant="secondary">{members.length} 人</Badge>
        </CardHeader>

        <CardContent>
          {membersLoading ? (
            <div className="flex min-h-32 items-center justify-center gap-3">
              <LoaderCircle
                className="size-5 animate-spin text-primary"
                aria-hidden="true"
              />
              <span className="text-sm text-muted-foreground">
                正在读取成员…
              </span>
            </div>
          ) : membersError ? (
            <div className="flex min-h-32 flex-col items-center justify-center gap-4 text-center">
              <p className="text-sm text-destructive" role="alert">
                {membersError}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setReloadKey((current) => current + 1)}
              >
                <RefreshCw className="mr-2 size-4" aria-hidden="true" />
                重新读取
              </Button>
            </div>
          ) : members.length ? (
            <div className="divide-y divide-border rounded-2xl border border-border">
              {members.map((member) => {
                const memberRole = valueText(member.role, "成员");
                const isOwnerMember =
                  member.id === me.user.id ||
                  memberRole.toLowerCase() === "owner";

                return (
                  <div
                    className="flex min-w-0 flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-5"
                    key={member.id}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {member.email}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {memberRole}
                        {member.createdAt
                          ? ` · ${fmtDate(member.createdAt)}`
                          : ""}
                      </p>
                    </div>

                    {isOwnerMember ? (
                      <Badge variant="secondary" className="shrink-0">
                        组织所有者
                      </Badge>
                    ) : isOwner ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={Boolean(removingId)}
                        onClick={() => void removeMember(member)}
                      >
                        {removingId === member.id ? (
                          <LoaderCircle
                            className="mr-2 size-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Trash2
                            className="mr-2 size-4"
                            aria-hidden="true"
                          />
                        )}
                        移除
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex min-h-32 items-center justify-center text-center">
              <p className="text-sm text-muted-foreground">
                暂无组织成员。
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <OrderEntitlementCard
        order={entitlement}
        loading={entitlementLoading}
        error={entitlementError}
      />
    </div>
  );
}

const SKU_REGION_LABEL: Record<string, string> = {
  "cn-hangzhou": "华东（杭州）",
  "cn-shanghai": "华东（上海）",
  "cn-beijing": "华北（北京）",
  "cn-shenzhen": "华南（深圳）",
};

function normalizeSku(value: unknown): SkuRecord | null {
  const record = asRecord(value);
  const id = valueText(record.id);

  if (!id) {
    return null;
  }

  const regions = Array.isArray(record.regions)
    ? record.regions.filter(
        (region): region is string => typeof region === "string",
      )
    : [];

  return {
    id,
    name: valueText(record.name, id),
    purpose: valueText(record.purpose),
    vcpu: record.vcpu,
    memoryGb: record.memoryGb,
    diskGb: record.diskGb,
    price: record.price,
    priceNote: valueText(record.priceNote, "待定"),
    regions,
  };
}

function selectedRegionForSku(
  sku: SkuRecord,
  selection: SkuSelection | null,
  regionBySku: Record<string, string>,
): string {
  const fromState = regionBySku[sku.id];
  if (fromState && sku.regions.includes(fromState)) {
    return fromState;
  }

  const fromSelection =
    selection && valueText(selection.skuId) === sku.id
      ? valueText(selection.region)
      : "";

  if (fromSelection && sku.regions.includes(fromSelection)) {
    return fromSelection;
  }

  return sku.regions[0] || "";
}

export function SkuPanel() {
  const [skus, setSkus] = useState<SkuRecord[]>([]);
  const [selection, setSelection] = useState<SkuSelection | null>(
    null,
  );
  const [regionBySku, setRegionBySku] = useState<Record<string, string>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectingId, setSelectingId] = useState("");
  const [selectionError, setSelectionError] = useState("");
  const [message, setMessage] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadSkus() {
      setLoading(true);
      setError("");
      setSelectionError("");
      setMessage("");

      try {
        const result = await api<SkusResponse>("/api/skus");

        if (!active) {
          return;
        }

        const normalized = Array.isArray(result.skus)
          ? result.skus
              .map(normalizeSku)
              .filter((sku): sku is SkuRecord => sku !== null)
          : [];

        setSkus(normalized);
        setSelection(
          isRecord(result.selection) ? result.selection : null,
        );
      } catch (loadError: unknown) {
        if (active) {
          setError(errMsg(loadError));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadSkus();

    return () => {
      active = false;
    };
  }, [reloadKey]);

  async function selectSku(sku: SkuRecord) {
    if (selectingId) {
      return;
    }

    const region = selectedRegionForSku(sku, selection, regionBySku);

    setSelectingId(sku.id);
    setSelectionError("");
    setMessage("");

    try {
      const result = await post<SkuSelectionResponse>(
        "/api/org/sku-selection",
        {
          skuId: sku.id,
          region: region || null,
        },
      );

      const returnedSelection = isRecord(result.selection)
        ? result.selection
        : null;

      setSelection(
        returnedSelection || {
          skuId: sku.id,
          skuName: sku.name,
          region: region || null,
        },
      );
      setMessage(
        typeof result.message === "string" ? result.message : "",
      );
    } catch (selectError: unknown) {
      setSelectionError(errMsg(selectError));
    } finally {
      setSelectingId("");
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <section className="min-w-0">
        <p className="mb-2 text-sm text-muted-foreground">服务配置</p>
        <h1 className="text-3xl font-semibold tracking-tight">
          服务器规格
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
          为网站托管选择服务器规格与地域。价格待定/开通后确认：现在选择仅记录您的规格意向，不产生支付、不会开通服务器；价格与开通条件确认后，服务方会再与您确认。
        </p>
      </section>

      <Card className="rounded-3xl border-border bg-white">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl">
              <Server className="size-5 text-primary" aria-hidden="true" />
              可选规格
            </CardTitle>
            <CardDescription className="mt-1">
              选择会记录到您的服务订单。
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setReloadKey((current) => current + 1)}
            disabled={loading}
          >
            <RefreshCw className="mr-2 size-4" aria-hidden="true" />
            重新读取
          </Button>
        </CardHeader>

        <CardContent className="space-y-5">
          {loading ? (
            <div className="flex min-h-40 items-center justify-center gap-3">
              <LoaderCircle
                className="size-5 animate-spin text-primary"
                aria-hidden="true"
              />
              <span className="text-sm text-muted-foreground">
                正在读取规格…
              </span>
            </div>
          ) : error ? (
            <div className="flex min-h-40 flex-col items-center justify-center gap-4 text-center">
              <p className="text-sm text-destructive" role="alert">
                规格读取失败：{error}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setReloadKey((current) => current + 1)}
              >
                重新读取
              </Button>
            </div>
          ) : !skus.length ? (
            <div className="flex min-h-40 items-center justify-center text-center">
              <p className="text-sm text-muted-foreground">
                暂无可选规格，请联系服务方。
              </p>
            </div>
          ) : (
            <>
              {selection ? (
                <div className="rounded-2xl bg-[#f5f5f7] px-4 py-3 text-sm leading-6">
                  <span className="text-muted-foreground">
                    当前已记录选择：
                  </span>{" "}
                  <strong>
                    {valueText(
                      selection.skuName || selection.skuId,
                    )}
                  </strong>
                  {valueText(selection.region) ? (
                    <>
                      {" "}
                      ·{" "}
                      {SKU_REGION_LABEL[valueText(selection.region)] ||
                        valueText(selection.region)}
                    </>
                  ) : null}{" "}
                  · {valueText(selection.priceNote, "待定")}
                  {valueText(selection.selectedAt) ? (
                    <>
                      {" "}
                      · 记录于{" "}
                      {fmtDate(valueText(selection.selectedAt))}
                    </>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  尚未选择规格。
                </p>
              )}

              <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2">
                {skus.map((sku) => {
                  const chosen =
                    valueText(selection?.skuId) === sku.id;
                  const selectedRegion = selectedRegionForSku(
                    sku,
                    selection,
                    regionBySku,
                  );
                  const selectionRegion = chosen
                    ? valueText(selection?.region)
                    : "";
                  const regions = selectionRegion &&
                    !sku.regions.includes(selectionRegion)
                    ? [selectionRegion, ...sku.regions]
                    : sku.regions;

                  return (
                    <article
                      className={[
                        "min-w-0 rounded-3xl border bg-white p-5 transition",
                        chosen
                          ? "border-primary ring-1 ring-primary/20"
                          : "border-border",
                      ].join(" ")}
                      key={sku.id}
                    >
                      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                        <h2 className="min-w-0 truncate text-lg font-semibold">
                          {sku.name}
                        </h2>
                        <Badge
                          className="shrink-0"
                          variant={chosen ? "success" : "secondary"}
                        >
                          {chosen ? "已选择" : sku.priceNote}
                        </Badge>
                      </div>

                      {sku.purpose ? (
                        <p className="mt-2 text-sm leading-6 text-muted-foreground">
                          {sku.purpose}
                        </p>
                      ) : null}

                      <dl className="mt-5 grid grid-cols-2 gap-3 rounded-2xl bg-[#f5f5f7] p-4 text-sm">
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            CPU
                          </dt>
                          <dd className="mt-1 font-medium">
                            {valueText(sku.vcpu)} vCPU
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            内存
                          </dt>
                          <dd className="mt-1 font-medium">
                            {valueText(sku.memoryGb)} GB
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            磁盘
                          </dt>
                          <dd className="mt-1 font-medium">
                            {valueText(sku.diskGb)} GB
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            价格
                          </dt>
                          <dd className="mt-1 font-medium">
                            {sku.price === null ||
                            sku.price === undefined
                              ? "待定"
                              : valueText(sku.price)}
                          </dd>
                        </div>
                      </dl>

                      <div className="mt-5 space-y-2">
                        <label
                          className="flex items-center gap-2 text-sm font-medium"
                          htmlFor={`sku-region-${sku.id}`}
                        >
                          <MapPin
                            className="size-4 text-primary"
                            aria-hidden="true"
                          />
                          地域
                        </label>
                        <select
                          id={`sku-region-${sku.id}`}
                          value={selectedRegion}
                          disabled={!regions.length}
                          onChange={(event) =>
                            setRegionBySku((current) => ({
                              ...current,
                              [sku.id]: event.target.value,
                            }))
                          }
                          className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:bg-[#f5f5f7]"
                          aria-label={`${sku.name}地域`}
                        >
                          {regions.length ? (
                            regions.map((region) => (
                              <option key={region} value={region}>
                                {SKU_REGION_LABEL[region] || region}
                              </option>
                            ))
                          ) : (
                            <option value="">暂无地域信息</option>
                          )}
                        </select>
                      </div>

                      <Button
                        type="button"
                        className="mt-5 w-full"
                        variant={chosen ? "outline" : "default"}
                        disabled={selectingId === sku.id}
                        onClick={() => void selectSku(sku)}
                        aria-busy={selectingId === sku.id}
                      >
                        {selectingId === sku.id ? (
                          <LoaderCircle
                            className="mr-2 size-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : null}
                        {chosen ? "更新地域选择" : "选择此规格"}
                      </Button>
                    </article>
                  );
                })}
              </div>

              {selectionError ? (
                <p className="text-sm text-destructive" role="alert">
                  {selectionError}
                </p>
              ) : null}
              {message ? (
                <p className="text-sm text-green-700" role="status">
                  {message}
                </p>
              ) : null}

              <p className="border-t border-border pt-4 text-sm leading-6 text-muted-foreground">
                选择会记录到您的服务订单（未定价草稿），不构成账单；正式开通前服务方会确认价格与条件。
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

