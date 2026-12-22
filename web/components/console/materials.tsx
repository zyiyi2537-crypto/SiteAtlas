"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  ChevronRight,
  LoaderCircle,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  ConsoleStyleGallery,
  IndustryFilterChips,
} from "@/components/style-gallery";
import { presetsForIndustry, SAMPLE_DATA_LABEL } from "@/lib/style-gallery";
import {
  errMsg,
  presetByValue,
  STYLE_PRESETS,
  type Project,
} from "@/lib/console";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type SpecForm = {
  key: string;
  label: string;
  value: string;
};

type ProductForm = {
  key: string;
  name: string;
  description: string;
  specs: SpecForm[];
  imageAlt: string;
  assetId: string;
};

type NamedDescriptionForm = {
  key: string;
  name: string;
  description: string;
};

type MilestoneForm = {
  key: string;
  period: string;
  title: string;
  description: string;
};

type TeamMemberForm = {
  key: string;
  name: string;
  role: string;
  description: string;
  visibility: "public" | "internal";
};

type FactoryForm = {
  intro: string;
  location: string;
  processes: NamedDescriptionForm[];
  equipment: NamedDescriptionForm[];
  qualityChecks: NamedDescriptionForm[];
  certifications: NamedDescriptionForm[];
};

type HistoryForm = {
  intro: string;
  founded: string;
  milestones: MilestoneForm[];
  team: TeamMemberForm[];
};

type EditableMaterials = {
  company: {
    name: string;
    contactEmail: string;
    phone: string;
    address: string;
    intro: string;
  };
  logoText: string;
  audience: string;
  sellingPoints: string;
  forbiddenContent: string;
  products: ProductForm[];
  factory: FactoryForm;
  history: HistoryForm;
  stylePreset: string;
};

type Asset = {
  id: string;
  fileName: string;
  originalName: string;
  alt: string;
};

type Gap = {
  label: string;
  severity: string;
};

type ChecklistItem = {
  label: string;
  hint: string;
  status: string;
};

type ChecklistGroup = {
  section: string;
  items: ChecklistItem[];
};

type MaterialsSection =
  | "company"
  | "audience"
  | "products"
  | "factory"
  | "history"
  | "brand"
  | "assets";

const textAreaClassName =
  "w-full min-w-0 rounded-xl border border-border bg-white px-3.5 py-2.5 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20 md:text-sm";

const fieldClassName = "block min-w-0 space-y-2";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function valueText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function boundedPercent(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, numeric));
}

function readGaps(project: Project): Gap[] {
  const completeness = asRecord(project.completeness);
  if (!Array.isArray(completeness.gaps)) return [];

  return completeness.gaps.map((entry) => {
    const gap = asRecord(entry);
    return {
      label: valueText(gap.label),
      severity: valueText(gap.severity).toLowerCase(),
    };
  });
}

function readChecklist(project: Project): ChecklistGroup[] {
  const completeness = asRecord(project.completeness);
  if (!Array.isArray(completeness.checklist)) return [];

  return completeness.checklist.map((entry) => {
    const group = asRecord(entry);
    const items = Array.isArray(group.items)
      ? group.items.map((item) => {
          const record = asRecord(item);
          return {
            label: valueText(record.label),
            hint: valueText(record.hint),
            status: valueText(record.status),
          };
        })
      : [];

    return {
      section: valueText(group.section),
      items,
    };
  });
}

function readAssets(project: Project): Asset[] {
  if (!Array.isArray(project.assets)) return [];

  return project.assets.map((entry) => {
    const asset = asRecord(entry);
    return {
      id: valueText(asset.id),
      fileName: valueText(asset.fileName),
      originalName: valueText(asset.originalName),
      alt: valueText(asset.alt),
    };
  });
}

function styleValueFromProject(project: Project): string {
  const styleRecord = asRecord(project.style);
  const rawValue =
    valueText(project.style) ||
    valueText(styleRecord.stylePreset) ||
    valueText(styleRecord.preset) ||
    valueText(styleRecord.value) ||
    valueText(styleRecord.id);

  const preset = presetByValue(rawValue);
  return valueText(preset.value) || rawValue;
}

const FACTORY_LIST_LIMITS = {
  processes: 12,
  equipment: 12,
  qualityChecks: 12,
  certifications: 8,
} as const;

type FactoryListKey = keyof typeof FACTORY_LIST_LIMITS;

function readNamedDescriptionEntries(
  value: unknown,
  prefix: string,
  limit: number,
): NamedDescriptionForm[] {
  if (!Array.isArray(value)) return [];

  return value.map((entry, index) => {
    const record = asRecord(entry);
    return {
      key: `${prefix}-${index}`,
      name:
        typeof entry === "string"
          ? entry
          : valueText(record.name) || valueText(record.title),
      description:
        typeof entry === "string" ? "" : valueText(record.description),
    };
  });
}

function readMilestoneEntries(value: unknown): MilestoneForm[] {
  if (!Array.isArray(value)) return [];

  return value.map((entry, index) => {
    const record = asRecord(entry);
    return {
      key: `milestone-${index}`,
      period:
        typeof entry === "string"
          ? ""
          : valueText(record.period) || valueText(record.year),
      title:
        typeof entry === "string"
          ? entry
          : valueText(record.title) || valueText(record.name),
      description:
        typeof entry === "string" ? "" : valueText(record.description),
    };
  });
}

function readTeamEntries(value: unknown): TeamMemberForm[] {
  if (!Array.isArray(value)) return [];

  return value.map((entry, index) => {
    const record = asRecord(entry);
    return {
      key: `team-${index}`,
      name: typeof entry === "string" ? entry : valueText(record.name),
      role: typeof entry === "string" ? "" : valueText(record.role),
      description:
        typeof entry === "string" ? "" : valueText(record.description),
      // Server contract: absent visibility already publishes, any
      // explicit non-public value is withheld. Mirror that state so
      // an unrelated save never silently publishes or unpublishes.
      visibility:
        record.visibility === undefined || record.visibility === "public"
          ? "public"
          : "internal",
    };
  });
}

function hasNamedDescriptionContent(entry: NamedDescriptionForm): boolean {
  return Boolean(entry.name.trim() || entry.description.trim());
}

function hasMilestoneContent(entry: MilestoneForm): boolean {
  return Boolean(
    entry.period.trim() || entry.title.trim() || entry.description.trim(),
  );
}

function hasTeamContent(entry: TeamMemberForm): boolean {
  return Boolean(
    entry.name.trim() || entry.role.trim() || entry.description.trim(),
  );
}

function factoryFilledCount(factory: FactoryForm): number {
  return (
    Number(Boolean(factory.intro.trim())) +
    Number(Boolean(factory.location.trim())) +
    factory.processes.filter(hasNamedDescriptionContent).length +
    factory.equipment.filter(hasNamedDescriptionContent).length +
    factory.qualityChecks.filter(hasNamedDescriptionContent).length +
    factory.certifications.filter(hasNamedDescriptionContent).length
  );
}

function historyFilledCount(history: HistoryForm): number {
  return (
    Number(Boolean(history.intro.trim())) +
    Number(Boolean(history.founded.trim())) +
    history.milestones.filter(hasMilestoneContent).length +
    history.team.filter(hasTeamContent).length
  );
}

function hasFactoryContent(factory: FactoryForm): boolean {
  return factoryFilledCount(factory) > 0;
}

function hasHistoryContent(history: HistoryForm): boolean {
  return historyFilledCount(history) > 0;
}

function cleanNamedDescriptionEntries(
  entries: NamedDescriptionForm[],
  limit: number,
): Array<{ name: string; description: string }> {
  return entries
    .map((entry) => ({
      name: entry.name.trim(),
      description: entry.description.trim(),
    }))
    .filter((entry) => entry.name || entry.description)
    .slice(0, limit);
}

function cleanMilestoneEntries(
  entries: MilestoneForm[],
): Array<{ period: string; title: string; description: string }> {
  return entries
    .map((entry) => ({
      period: entry.period.trim(),
      title: entry.title.trim(),
      description: entry.description.trim(),
    }))
    .filter((entry) => entry.period || entry.title || entry.description)
    .slice(0, 20);
}

function cleanTeamEntries(
  entries: TeamMemberForm[],
): Array<{
  name: string;
  role: string;
  description: string;
  visibility: "public" | "internal";
}> {
  return entries
    .map((entry) => ({
      name: entry.name.trim(),
      role: entry.role.trim(),
      description: entry.description.trim(),
      visibility: (entry.visibility === "public" ? "public" : "internal") as "public" | "internal",
    }))
    .filter((entry) => entry.name || entry.role || entry.description)
    .slice(0, 20);
}

function readEditableMaterials(project: Project): EditableMaterials {
  const materials = asRecord(project.materials);
  const company = asRecord(materials.company);
  const brand = asRecord(materials.brand);
  const factory = asRecord(materials.factory);
  const history = asRecord(materials.history);

  const sellingPoints = Array.isArray(materials.sellingPoints)
    ? materials.sellingPoints.map(valueText).join("\n")
    : valueText(materials.sellingPoints);

  const forbiddenContent = Array.isArray(materials.forbiddenContent)
    ? materials.forbiddenContent.map(valueText).join("\n")
    : valueText(materials.forbiddenContent);

  const products = Array.isArray(materials.products)
    ? materials.products.map((entry, productIndex) => {
        const product = asRecord(entry);
        const specs = Array.isArray(product.specs)
          ? product.specs.map((entrySpec, specIndex) => {
              const spec = asRecord(entrySpec);
              return {
                key: `product-${productIndex}-spec-${specIndex}`,
                label: valueText(spec.label),
                value: valueText(spec.value),
              };
            })
          : [];

        return {
          key: `product-${productIndex}`,
          name: valueText(product.name),
          description: valueText(product.description),
          specs,
          imageAlt: valueText(product.imageAlt),
          assetId: valueText(product.assetId),
        };
      })
    : [];

  return {
    company: {
      name: valueText(company.name),
      contactEmail: valueText(company.contactEmail),
      phone: valueText(company.phone),
      address: valueText(company.address),
      intro: valueText(company.intro),
    },
    logoText: valueText(brand.logoText),
    audience: valueText(materials.audience),
    sellingPoints,
    forbiddenContent,
    products,
    factory: {
      intro: valueText(factory.intro),
      location: valueText(factory.location),
      processes: readNamedDescriptionEntries(
        factory.processes,
        "process",
        FACTORY_LIST_LIMITS.processes,
      ),
      equipment: readNamedDescriptionEntries(
        factory.equipment,
        "equipment",
        FACTORY_LIST_LIMITS.equipment,
      ),
      qualityChecks: readNamedDescriptionEntries(
        factory.qualityChecks,
        "quality-check",
        FACTORY_LIST_LIMITS.qualityChecks,
      ),
      certifications: readNamedDescriptionEntries(
        factory.certifications,
        "certification",
        FACTORY_LIST_LIMITS.certifications,
      ),
    },
    history: {
      intro: valueText(history.intro),
      founded: valueText(history.founded),
      milestones: readMilestoneEntries(history.milestones),
      team: readTeamEntries(history.team),
    },
    stylePreset: styleValueFromProject(project),
  };
}

function projectFromResponse(response: unknown): Project {
  const root = asRecord(response);
  if (isRecord(root.project)) {
    return root.project as unknown as Project;
  }
  if (typeof root.id === "string") {
    return root as unknown as Project;
  }
  throw new Error("获取项目资料失败");
}

function errorText(error: unknown, fallback: string): string {
  const message = errMsg(error);
  return typeof message === "string" && message.trim()
    ? message
    : fallback;
}

function imagePreviewUrl(projectId: string, fileName: string): string {
  return `/console/preview/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(fileName)}`;
}

function isImageGap(label: string): boolean {
  return /图片|图像|照片|产品图|image|photo/i.test(label);
}

function scrollToImageAssets(): void {
  document.getElementById("image-assets")?.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
}

function radiusStyle(value: unknown): CSSProperties["borderRadius"] {
  if (typeof value === "number") return `${value}px`;
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    return /^\d+(\.\d+)?$/.test(trimmed) ? `${trimmed}px` : trimmed;
  }
  return "12px";
}

function isProductEmpty(product: ProductForm): boolean {
  return (
    !product.name.trim() &&
    !product.description.trim() &&
    !product.imageAlt.trim() &&
    !product.assetId.trim() &&
    product.specs.every(
      (spec) => !spec.label.trim() && !spec.value.trim(),
    )
  );
}

function CollapseArrow({ expanded }: { expanded: boolean }) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={`size-5 shrink-0 text-muted-foreground transition-transform duration-200 ${
        expanded ? "rotate-90" : ""
      }`}
    />
  );
}

function RepeatableNamedList({
  id,
  title,
  entries,
  maxItems,
  nameMaxLength,
  descriptionMaxLength,
  disabled,
  onAdd,
  onChange,
  onRemove,
}: {
  id: string;
  title: string;
  entries: NamedDescriptionForm[];
  maxItems: number;
  nameMaxLength: number;
  descriptionMaxLength: number;
  disabled: boolean;
  onAdd: () => void;
  onChange: (
    key: string,
    field: "name" | "description",
    value: string,
  ) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-background p-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-semibold text-foreground">
            {title}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            最多 {maxItems} 项（{entries.length}/{maxItems}）
          </p>
          {entries.length > maxItems ? (
            <p className="mt-1 break-words text-xs leading-5 text-destructive">
              已超出上限，保存时只保留前 {maxItems} 项，请删除多余项。
            </p>
          ) : null}
        </div>
        <Button
          disabled={disabled || entries.length >= maxItems}
          onClick={onAdd}
          size="sm"
          type="button"
          variant="outline"
        >
          <Plus aria-hidden="true" className="size-4" />
          添加{title}
        </Button>
      </div>

      {entries.length > 0 ? (
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3">
          {entries.map((entry, index) => {
            const nameId = `${id}-${entry.key}-name`;
            const descriptionId = `${id}-${entry.key}-description`;

            return (
              <article
                className="min-w-0 rounded-xl border border-border bg-white p-4"
                key={entry.key}
              >
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <h4 className="min-w-0 break-words text-sm font-medium text-foreground">
                    {title} {index + 1}
                  </h4>
                  <Button
                    aria-label={`删除${title}第 ${index + 1} 项`}
                    disabled={disabled}
                    onClick={() => onRemove(entry.key)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                    删除
                  </Button>
                </div>

                <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className={fieldClassName} htmlFor={nameId}>
                    <span className="text-sm font-medium text-foreground">
                      名称
                    </span>
                    <Input
                      className="min-w-0 text-base md:text-sm"
                      id={nameId}
                      maxLength={nameMaxLength}
                      value={entry.name}
                      onChange={(event) =>
                        onChange(entry.key, "name", event.target.value)
                      }
                    />
                  </label>

                  <label
                    className={`${fieldClassName} sm:col-span-2`}
                    htmlFor={descriptionId}
                  >
                    <span className="text-sm font-medium text-foreground">
                      说明
                    </span>
                    <textarea
                      className={textAreaClassName}
                      id={descriptionId}
                      maxLength={descriptionMaxLength}
                      rows={3}
                      value={entry.description}
                      onChange={(event) =>
                        onChange(entry.key, "description", event.target.value)
                      }
                    />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="mt-3 rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
          尚未添加。
        </p>
      )}
    </div>
  );
}

function RepeatableMilestoneList({
  id,
  entries,
  disabled,
  onAdd,
  onChange,
  onRemove,
}: {
  id: string;
  entries: MilestoneForm[];
  disabled: boolean;
  onAdd: () => void;
  onChange: (
    key: string,
    field: "period" | "title" | "description",
    value: string,
  ) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-background p-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">发展里程碑</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            最多 20 项（{entries.length}/20）
          </p>
          {entries.length > 20 ? (
            <p className="mt-1 break-words text-xs leading-5 text-destructive">
              已超出上限，保存时只保留前 20 项，请删除多余项。
            </p>
          ) : null}
        </div>
        <Button
          disabled={disabled || entries.length >= 20}
          onClick={onAdd}
          size="sm"
          type="button"
          variant="outline"
        >
          <Plus aria-hidden="true" className="size-4" />
          添加里程碑
        </Button>
      </div>

      {entries.length > 0 ? (
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3">
          {entries.map((entry, index) => {
            const periodId = `${id}-${entry.key}-period`;
            const titleId = `${id}-${entry.key}-title`;
            const descriptionId = `${id}-${entry.key}-description`;

            return (
              <article
                className="min-w-0 rounded-xl border border-border bg-white p-4"
                key={entry.key}
              >
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <h4 className="min-w-0 break-words text-sm font-medium text-foreground">
                    里程碑 {index + 1}
                  </h4>
                  <Button
                    aria-label={`删除第 ${index + 1} 项里程碑`}
                    disabled={disabled}
                    onClick={() => onRemove(entry.key)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                    删除
                  </Button>
                </div>

                <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className={fieldClassName} htmlFor={periodId}>
                    <span className="text-sm font-medium text-foreground">
                      时间
                    </span>
                    <Input
                      className="min-w-0 text-base md:text-sm"
                      id={periodId}
                      maxLength={60}
                      value={entry.period}
                      onChange={(event) =>
                        onChange(entry.key, "period", event.target.value)
                      }
                    />
                  </label>

                  <label className={fieldClassName} htmlFor={titleId}>
                    <span className="text-sm font-medium text-foreground">
                      事项
                    </span>
                    <Input
                      className="min-w-0 text-base md:text-sm"
                      id={titleId}
                      maxLength={200}
                      value={entry.title}
                      onChange={(event) =>
                        onChange(entry.key, "title", event.target.value)
                      }
                    />
                  </label>

                  <label
                    className={`${fieldClassName} sm:col-span-2`}
                    htmlFor={descriptionId}
                  >
                    <span className="text-sm font-medium text-foreground">
                      说明
                    </span>
                    <textarea
                      className={textAreaClassName}
                      id={descriptionId}
                      maxLength={1000}
                      rows={3}
                      value={entry.description}
                      onChange={(event) =>
                        onChange(entry.key, "description", event.target.value)
                      }
                    />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="mt-3 rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
          尚未添加。
        </p>
      )}
    </div>
  );
}

function TeamMembersEditor({
  id,
  entries,
  disabled,
  onAdd,
  onChange,
  onVisibilityChange,
  onRemove,
}: {
  id: string;
  entries: TeamMemberForm[];
  disabled: boolean;
  onAdd: () => void;
  onChange: (
    key: string,
    field: "name" | "role" | "description",
    value: string,
  ) => void;
  onVisibilityChange: (key: string, isPublic: boolean) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-background p-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">团队成员</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            最多 20 项（{entries.length}/20）
          </p>
          {entries.length > 20 ? (
            <p className="mt-1 break-words text-xs leading-5 text-destructive">
              已超出上限，保存时只保留前 20 项，请删除多余项。
            </p>
          ) : null}
        </div>
        <Button
          disabled={disabled || entries.length >= 20}
          onClick={onAdd}
          size="sm"
          type="button"
          variant="outline"
        >
          <Plus aria-hidden="true" className="size-4" />
          添加成员
        </Button>
      </div>

      {entries.length > 0 ? (
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3">
          {entries.map((entry, index) => {
            const nameId = `${id}-${entry.key}-name`;
            const roleId = `${id}-${entry.key}-role`;
            const descriptionId = `${id}-${entry.key}-description`;
            const consentId = `${id}-${entry.key}-public-consent`;

            return (
              <article
                className="min-w-0 rounded-xl border border-border bg-white p-4"
                key={entry.key}
              >
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <h4 className="min-w-0 break-words text-sm font-medium text-foreground">
                    团队成员 {index + 1}
                  </h4>
                  <Button
                    aria-label={`删除第 ${index + 1} 位团队成员`}
                    disabled={disabled}
                    onClick={() => onRemove(entry.key)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                    删除
                  </Button>
                </div>

                <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className={fieldClassName} htmlFor={nameId}>
                    <span className="text-sm font-medium text-foreground">
                      姓名
                    </span>
                    <Input
                      className="min-w-0 text-base md:text-sm"
                      id={nameId}
                      maxLength={120}
                      value={entry.name}
                      onChange={(event) =>
                        onChange(entry.key, "name", event.target.value)
                      }
                    />
                  </label>

                  <label className={fieldClassName} htmlFor={roleId}>
                    <span className="text-sm font-medium text-foreground">
                      职位
                    </span>
                    <Input
                      className="min-w-0 text-base md:text-sm"
                      id={roleId}
                      maxLength={120}
                      value={entry.role}
                      onChange={(event) =>
                        onChange(entry.key, "role", event.target.value)
                      }
                    />
                  </label>

                  <label
                    className={`${fieldClassName} sm:col-span-2`}
                    htmlFor={descriptionId}
                  >
                    <span className="text-sm font-medium text-foreground">
                      介绍
                    </span>
                    <textarea
                      className={textAreaClassName}
                      id={descriptionId}
                      maxLength={600}
                      rows={3}
                      value={entry.description}
                      onChange={(event) =>
                        onChange(entry.key, "description", event.target.value)
                      }
                    />
                  </label>

                  <div className="min-w-0 space-y-2 sm:col-span-2">
                    <label
                      className="flex min-w-0 items-start gap-2 text-sm font-medium text-foreground"
                      htmlFor={consentId}
                    >
                      <input
                        checked={entry.visibility === "public"}
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                        id={consentId}
                        onChange={(event) =>
                          onVisibilityChange(entry.key, event.target.checked)
                        }
                        type="checkbox"
                      />
                      <span className="min-w-0 break-words">
                        同意在网站公开姓名/职位/介绍
                      </span>
                    </label>
                    <p className="break-words text-xs leading-5 text-muted-foreground">
                      勾选表示同意公开：姓名、职位和介绍会在网站展示，并可用于网站内容生成；不勾选则仅内部保存，不公开，也不用于生成。此前已公开的成员会显示为已勾选，可取消勾选改为不公开。
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="mt-3 rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
          尚未添加团队成员。
        </p>
      )}
    </div>
  );
}

export function GapsCard({ project }: { project: Project }) {
  const [checklistExpanded, setChecklistExpanded] = useState(false);
  const completeness = asRecord(project.completeness);
  const percent = boundedPercent(completeness.percent);
  const gaps = readGaps(project);
  const checklist = readChecklist(project);
  const highlightedGap =
    gaps.find((gap) => isImageGap(gap.label)) ?? gaps[0];
  const gapSummary = [
    ...(highlightedGap ? [highlightedGap] : []),
    ...gaps.filter((gap) => gap !== highlightedGap),
  ]
    .map((gap) => gap.label)
    .filter(Boolean)
    .join("、");

  return (
    <Card
      className="min-w-0 rounded-2xl border border-border bg-white px-6 py-2 sm:min-h-[100px] sm:p-4"
      id="materials-completeness"
    >
      <CardContent className="p-0">
        <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 items-center gap-2">
              <CardTitle className="shrink-0 text-sm font-semibold text-foreground sm:text-base">
                资料完整度
              </CardTitle>
              <strong className="shrink-0 text-sm text-foreground sm:text-base">
                {percent}%
              </strong>
              <div
                className="hidden h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-background sm:block"
                role="progressbar"
                aria-label="资料完整度"
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${percent}%` }}
                />
              </div>
              {checklist.length > 0 ? (
                <Button
                  aria-controls="materials-checklist"
                  aria-expanded={checklistExpanded}
                  className="ml-auto shrink-0 px-2.5 sm:hidden"
                  onClick={() => setChecklistExpanded((current) => !current)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {checklistExpanded ? "收起清单" : "展开清单"}
                </Button>
              ) : null}
            </div>

            <div className="flex min-w-0 items-center gap-2">
              {highlightedGap ? (
                <>
                  <Badge
                    className="shrink-0 text-xs"
                    variant={
                      highlightedGap.severity === "required"
                        ? "destructive"
                        : "warning"
                    }
                  >
                    {highlightedGap.severity === "required" ? "必填" : "建议"}
                  </Badge>
                  <span
                    className="min-w-0 flex-1 truncate text-sm text-foreground"
                    title={gapSummary || undefined}
                  >
                    {gapSummary || "待补充"}
                  </span>
                  {isImageGap(highlightedGap.label) ? (
                    <Button
                      className="shrink-0 px-2.5 sm:hidden"
                      onClick={scrollToImageAssets}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      去上传
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                  资料齐全，可以继续下一步。
                </p>
              )}
            </div>
          </div>

          <div className="hidden shrink-0 items-center gap-2 sm:flex">
            {highlightedGap && isImageGap(highlightedGap.label) ? (
              <Button
                className="shrink-0 px-2.5"
                onClick={scrollToImageAssets}
                size="sm"
                type="button"
                variant="outline"
              >
                去上传
              </Button>
            ) : null}
            {checklist.length > 0 ? (
              <Button
                aria-controls="materials-checklist"
                aria-expanded={checklistExpanded}
                className="shrink-0 px-2.5"
                onClick={() => setChecklistExpanded((current) => !current)}
                size="sm"
                type="button"
                variant="outline"
              >
                {checklistExpanded ? "收起清单" : "展开清单"}
              </Button>
            ) : null}
          </div>
        </div>

        {checklist.length > 0 && checklistExpanded ? (
          <div
            className="mt-4 border-t border-border pt-4"
            id="materials-checklist"
          >
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                客户资料清单
              </h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                按清单逐项准备即可，可以分批提供；暂时没有的先空着，缺项我们会明确标出确认，不会自行编造。标「线下确认」的项目（证照、案例等）请通过双方约定渠道提供。
              </p>
            </div>

            <div className="mt-4 space-y-4">
              {checklist.map((group, groupIndex) => (
                <section
                  className="min-w-0"
                  key={`${group.section}-${groupIndex}`}
                >
                  <h4 className="text-sm font-semibold text-foreground">
                    {group.section}
                  </h4>
                  {group.items.length > 0 ? (
                    <ul className="mt-3 space-y-3">
                      {group.items.map((item, itemIndex) => {
                        const statusVariant =
                          item.status === "provided"
                            ? "success"
                            : item.status === "missing"
                              ? "warning"
                              : "secondary";
                        const statusLabel =
                          item.status === "provided"
                            ? "已提供"
                            : item.status === "missing"
                              ? "待补充"
                              : item.status === "manual"
                                ? "线下确认"
                                : "待确认";

                        return (
                          <li
                            className="flex min-w-0 items-start gap-3"
                            key={`${item.label}-${itemIndex}`}
                          >
                            <Badge
                              className="mt-0.5 shrink-0"
                              variant={statusVariant}
                            >
                              {statusLabel}
                            </Badge>
                            <span className="min-w-0 break-words text-sm text-foreground">
                              <strong className="font-semibold">
                                {item.label}
                              </strong>
                              {item.hint ? (
                                <span className="mt-1 block break-words text-xs leading-5 text-muted-foreground">
                                  {item.hint}
                                </span>
                              ) : null}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </section>
              ))}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function MaterialsTab({
  project,
  onProjectChange,
  onSaveAndGenerate,
}: {
  project: Project;
  onProjectChange: (project: Project) => void;
  onSaveAndGenerate: () => Promise<void>;
}) {
  const formId = useId().replace(/:/g, "");
  // Server-resolved cap; 12 is only a display fallback for old APIs.
  const maxProducts = Number(project.limits?.maxProducts) > 0
    ? Number(project.limits?.maxProducts) : 12;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const operationLockRef = useRef(false);
  const nextProductKeyRef = useRef(0);
  const nextSpecKeyRef = useRef(0);
  const nextFactoryEntryKeyRef = useRef(0);
  const nextMilestoneKeyRef = useRef(0);
  const nextTeamKeyRef = useRef(0);

  const [formState, setFormState] = useState<EditableMaterials>(() =>
    readEditableMaterials(project),
  );
  const [expandedProductKeys, setExpandedProductKeys] = useState<Set<string>>(
    () =>
      new Set(
        formState.products
          .filter(isProductEmpty)
          .map((product) => product.key),
      ),
  );
  const [expandedSections, setExpandedSections] = useState<
    Record<MaterialsSection, boolean>
  >(() => ({
    company: true,
    audience: true,
    products: true,
    factory: hasFactoryContent(formState.factory),
    history: hasHistoryContent(formState.history),
    brand: true,
    assets: true,
  }));
  const [uploadAlt, setUploadAlt] = useState("");
  const [selectedFileName, setSelectedFileName] = useState("");
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [styleOptionsExpanded, setStyleOptionsExpanded] = useState(false);
  const [styleIndustry, setStyleIndustry] = useState("all");

  const assets = readAssets(project);
  const isBusy =
    saving ||
    generating ||
    uploading ||
    deletingAssetId !== null;

  useEffect(() => {
    const nextMaterials = readEditableMaterials(project);
    setFormState(nextMaterials);
    setExpandedProductKeys(
      new Set(
        nextMaterials.products
          .filter(isProductEmpty)
          .map((product) => product.key),
      ),
    );
    setExpandedSections((current) => ({
      ...current,
      factory: hasFactoryContent(nextMaterials.factory),
      history: hasHistoryContent(nextMaterials.history),
    }));
    setUploadAlt("");
    setSelectedFileName("");
    setSuccessMessage("");
    setErrorMessage("");
    setStyleOptionsExpanded(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    nextProductKeyRef.current = 0;
    nextSpecKeyRef.current = 0;
    nextFactoryEntryKeyRef.current = 0;
        nextMilestoneKeyRef.current = 0;
        nextTeamKeyRef.current = 0;
  }, [project.id]);

  // Deep link from recovery guidance: ?tab=materials&field=<fieldPath>
  // opens the owning section, scrolls to the exact field and focuses it.
  useEffect(() => {
    const field = new URLSearchParams(window.location.search).get("field");
    if (!field) return;
    const sectionByField: Record<string, MaterialsSection> = {
      "materials.company.intro": "company",
      "materials.company.contactEmail": "company",
      "materials.company.phone": "company",
      "materials.audience": "audience",
      "materials.sellingPoints": "audience",
      "materials.forbiddenContent": "audience",
      "materials.products": "products",
      "materials.factory": "factory",
      "materials.history": "history",
      "project.style": "brand",
    };
    const section = Object.hasOwn(sectionByField, field)
      ? sectionByField[field]
      : field.startsWith("materials.factory.")
        ? "factory"
        : field.startsWith("materials.history.")
          ? "history"
          : undefined;
    if (!section) return;
    setExpandedSections((current) => ({ ...current, [section]: true }));
    if (field === "project.style") setStyleOptionsExpanded(true);
    const timer = window.setTimeout(() => {
      const target =
        document.querySelector<HTMLElement>(
          `[data-materials-field="${field}"]`,
        ) ??
        (field.startsWith("materials.factory.")
          ? document.querySelector<HTMLElement>(
              '[data-materials-field="materials.factory"]',
            )
          : field.startsWith("materials.history.")
            ? document.querySelector<HTMLElement>(
                '[data-materials-field="materials.history"]',
              )
            : null);
      if (!target) return;
      target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
      target.focus({ preventScroll: true });
      target.style.outline = "3px solid rgb(0 113 227 / 0.45)";
      target.style.outlineOffset = "2px";
      window.setTimeout(() => {
        target.style.outline = "";
        target.style.outlineOffset = "";
      }, 4000);
      const url = new URL(window.location.href);
      url.searchParams.delete("field");
      window.history.replaceState(null, "", url);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [project.id]);


  function setSectionOpen(
    section: MaterialsSection,
    open: boolean,
  ): void {
    setExpandedSections((current) => {
      if (current[section] === open) return current;
      return {
        ...current,
        [section]: open,
      };
    });
  }

  function beginOperation(): boolean {
    if (operationLockRef.current) return false;
    operationLockRef.current = true;
    return true;
  }

  function releaseOperation(): void {
    operationLockRef.current = false;
  }

  async function saveMaterials(lockAlreadyHeld = false): Promise<boolean> {
    if (lockAlreadyHeld) {
      if (!operationLockRef.current) return false;
    } else if (!beginOperation()) {
      return false;
    }

    setSaving(true);
    setSuccessMessage("");
    setErrorMessage("");

    const lines = (value: string) =>
      value
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean);

    const preset = presetByValue(formState.stylePreset);
    const payload = {
      company: {
        name: formState.company.name.trim(),
        intro: formState.company.intro.trim(),
        contactEmail: formState.company.contactEmail.trim(),
        phone: formState.company.phone.trim(),
        address: formState.company.address.trim(),
      },
      brand: {
        logoText: formState.logoText.trim(),
        primaryColor: preset.colors.primary,
      },
      stylePreset: formState.stylePreset,
      products: formState.products.map((product) => ({
        name: product.name.trim(),
        description: product.description.trim(),
        specs: product.specs
          .map((spec) => ({
            label: spec.label.trim(),
            value: spec.value.trim(),
          }))
          .filter((spec) => spec.label || spec.value),
        imageAlt: product.imageAlt.trim(),
        assetId: product.assetId.trim() || null,
      })),
      factory: {
        intro: formState.factory.intro.trim(),
        location: formState.factory.location.trim(),
        processes: cleanNamedDescriptionEntries(
          formState.factory.processes,
          FACTORY_LIST_LIMITS.processes,
        ),
        equipment: cleanNamedDescriptionEntries(
          formState.factory.equipment,
          FACTORY_LIST_LIMITS.equipment,
        ),
        qualityChecks: cleanNamedDescriptionEntries(
          formState.factory.qualityChecks,
          FACTORY_LIST_LIMITS.qualityChecks,
        ),
        certifications: cleanNamedDescriptionEntries(
          formState.factory.certifications,
          FACTORY_LIST_LIMITS.certifications,
        ),
      },
      history: {
        intro: formState.history.intro.trim(),
        founded: formState.history.founded.trim(),
        milestones: cleanMilestoneEntries(formState.history.milestones),
        team: cleanTeamEntries(formState.history.team),
      },
      audience: formState.audience.trim(),
      sellingPoints: lines(formState.sellingPoints),
      forbiddenContent: lines(formState.forbiddenContent).join("\n"),
    };

    try {
      const response = await api<unknown>(
        `/api/projects/${encodeURIComponent(project.id)}/materials`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        },
      );
      onProjectChange(projectFromResponse(response));
      setSuccessMessage("资料已保存");
      return true;
    } catch (error) {
      setErrorMessage(errorText(error, "保存资料失败"));
      return false;
    } finally {
      setSaving(false);
      if (!lockAlreadyHeld) releaseOperation();
    }
  }

  async function handleSaveAndGenerate(): Promise<void> {
    if (!beginOperation()) return;

    setGenerating(true);
    setSuccessMessage("");
    setErrorMessage("");

    try {
      const saved = await saveMaterials(true);
      if (!saved) return;
      await onSaveAndGenerate();
    } catch (error) {
      setErrorMessage(errorText(error, "生成失败"));
    } finally {
      setGenerating(false);
      releaseOperation();
    }
  }

  async function handleUpload(): Promise<void> {
    const file = fileInputRef.current?.files?.[0];
    setSuccessMessage("");
    setErrorMessage("");

    if (!file) {
      setErrorMessage("请先选择图片");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage("图片不能超过 2 MB");
      return;
    }
    if (!beginOperation()) return;

    setUploading(true);

    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          resolve(String(reader.result || "").split(",")[1] || "");
        };
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(file);
      });

      await api<unknown>(
        `/api/projects/${encodeURIComponent(project.id)}/assets`,
        {
          method: "POST",
          body: JSON.stringify({
            fileName: file.name,
            contentType: file.type || "application/octet-stream",
            dataBase64,
            alt: uploadAlt.trim(),
          }),
        },
      );

      const refreshed = await api<unknown>(
        `/api/projects/${encodeURIComponent(project.id)}`,
      );
      onProjectChange(projectFromResponse(refreshed));
      setUploadAlt("");
      setSelectedFileName("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setSuccessMessage("图片已上传");
    } catch (error) {
      setErrorMessage(errorText(error, "上传图片失败"));
    } finally {
      setUploading(false);
      releaseOperation();
    }
  }

  async function handleDeleteAsset(assetId: string): Promise<void> {
    if (!beginOperation()) return;

    setDeletingAssetId(assetId);
    setSuccessMessage("");
    setErrorMessage("");

    try {
      await api<unknown>(
        `/api/projects/${encodeURIComponent(project.id)}/assets/${encodeURIComponent(assetId)}`,
        { method: "DELETE" },
      );
      setFormState((current) => ({
        ...current,
        products: current.products.map((product) =>
          product.assetId === assetId ? { ...product, assetId: "" } : product,
        ),
      }));
      const refreshed = await api<unknown>(
        `/api/projects/${encodeURIComponent(project.id)}`,
      );
      onProjectChange(projectFromResponse(refreshed));
      setSuccessMessage("图片已删除");
    } catch (error) {
      setErrorMessage(errorText(error, "删除图片失败"));
    } finally {
      setDeletingAssetId(null);
      releaseOperation();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void saveMaterials();
  }

  function addProduct(): void {
    setSuccessMessage("");
    if (formState.products.length >= maxProducts) {
      setErrorMessage(`最多添加 ${maxProducts} 项`);
      return;
    }

    setErrorMessage("");
    const key = `new-product-${nextProductKeyRef.current++}`;
    setFormState((current) => ({
      ...current,
      products: [
        ...current.products,
        {
          key,
          name: "",
          description: "",
          specs: [],
          imageAlt: "",
          assetId: "",
        },
      ],
    }));
    setExpandedProductKeys((current) => {
      const next = new Set(current);
      next.add(key);
      return next;
    });
  }

  function removeProduct(productKey: string): void {
    setFormState((current) => ({
      ...current,
      products: current.products.filter((product) => product.key !== productKey),
    }));
    setExpandedProductKeys((current) => {
      const next = new Set(current);
      next.delete(productKey);
      return next;
    });
  }

  function addSpec(productKey: string): void {
    const key = `new-spec-${nextSpecKeyRef.current++}`;
    setFormState((current) => ({
      ...current,
      products: current.products.map((product) =>
        product.key === productKey
          ? {
              ...product,
              specs: [...product.specs, { key, label: "", value: "" }],
            }
          : product,
      ),
    }));
  }

  function updateProduct(
    productKey: string,
    field: "name" | "description" | "imageAlt" | "assetId",
    value: string,
  ): void {
    setFormState((current) => ({
      ...current,
      products: current.products.map((product) =>
        product.key === productKey ? { ...product, [field]: value } : product,
      ),
    }));
  }

  function updateSpec(
    productKey: string,
    specKey: string,
    field: "label" | "value",
    value: string,
  ): void {
    setFormState((current) => ({
      ...current,
      products: current.products.map((product) =>
        product.key === productKey
          ? {
              ...product,
              specs: product.specs.map((spec) =>
                spec.key === specKey ? { ...spec, [field]: value } : spec,
              ),
            }
          : product,
      ),
    }));
  }

  function removeSpec(productKey: string, specKey: string): void {
    setFormState((current) => ({
      ...current,
      products: current.products.map((product) =>
        product.key === productKey
          ? {
              ...product,
              specs: product.specs.filter((spec) => spec.key !== specKey),
            }
          : product,
      ),
    }));
  }

  function addFactoryEntry(list: FactoryListKey): void {
    setSuccessMessage("");
    setErrorMessage("");
    const limit = FACTORY_LIST_LIMITS[list];

    if (formState.factory[list].length >= limit) {
      setErrorMessage(`最多 ${limit} 项`);
      return;
    }

    const key = `new-${list}-${nextFactoryEntryKeyRef.current++}`;
    setFormState((current) => ({
      ...current,
      factory: {
        ...current.factory,
        [list]: [
          ...current.factory[list],
          { key, name: "", description: "" },
        ],
      },
    }));
  }

  function updateFactoryEntry(
    list: FactoryListKey,
    key: string,
    field: "name" | "description",
    value: string,
  ): void {
    setFormState((current) => ({
      ...current,
      factory: {
        ...current.factory,
        [list]: current.factory[list].map((entry) =>
          entry.key === key ? { ...entry, [field]: value } : entry,
        ),
      },
    }));
  }

  function removeFactoryEntry(list: FactoryListKey, key: string): void {
    setFormState((current) => ({
      ...current,
      factory: {
        ...current.factory,
        [list]: current.factory[list].filter((entry) => entry.key !== key),
      },
    }));
  }

  function addMilestone(): void {
    setSuccessMessage("");
    setErrorMessage("");
    if (formState.history.milestones.length >= 20) {
      setErrorMessage("最多 20 项");
      return;
    }

    const key = `new-milestone-${nextMilestoneKeyRef.current++}`;
    setFormState((current) => ({
      ...current,
      history: {
        ...current.history,
        milestones: [
          ...current.history.milestones,
          { key, period: "", title: "", description: "" },
        ],
      },
    }));
  }

  function updateMilestone(
    key: string,
    field: "period" | "title" | "description",
    value: string,
  ): void {
    setFormState((current) => ({
      ...current,
      history: {
        ...current.history,
        milestones: current.history.milestones.map((entry) =>
          entry.key === key ? { ...entry, [field]: value } : entry,
        ),
      },
    }));
  }

  function removeMilestone(key: string): void {
    setFormState((current) => ({
      ...current,
      history: {
        ...current.history,
        milestones: current.history.milestones.filter(
          (entry) => entry.key !== key,
        ),
      },
    }));
  }

  function addTeamMember(): void {
    setSuccessMessage("");
    setErrorMessage("");
    if (formState.history.team.length >= 20) {
      setErrorMessage("最多 20 项");
      return;
    }

    const key = `new-team-${nextTeamKeyRef.current++}`;
    setFormState((current) => ({
      ...current,
      history: {
        ...current.history,
        team: [
          ...current.history.team,
          {
            key,
            name: "",
            role: "",
            description: "",
            visibility: "internal",
          },
        ],
      },
    }));
  }

  function updateTeamMember(
    key: string,
    field: "name" | "role" | "description",
    value: string,
  ): void {
    setFormState((current) => ({
      ...current,
      history: {
        ...current.history,
        team: current.history.team.map((entry) =>
          entry.key === key ? { ...entry, [field]: value } : entry,
        ),
      },
    }));
  }

  function setTeamMemberPublic(key: string, isPublic: boolean): void {
    setFormState((current) => ({
      ...current,
      history: {
        ...current.history,
        team: current.history.team.map((entry) =>
          entry.key === key
            ? {
                ...entry,
                visibility: isPublic ? "public" : "internal",
              }
            : entry,
        ),
      },
    }));
  }

  function removeTeamMember(key: string): void {
    setFormState((current) => ({
      ...current,
      history: {
        ...current.history,
        team: current.history.team.filter((entry) => entry.key !== key),
      },
    }));
  }

  const companyNameId = `${formId}-company-name`;
  const contactEmailId = `${formId}-contact-email`;
  const phoneId = `${formId}-phone`;
  const addressId = `${formId}-address`;
  const introId = `${formId}-intro`;
  const audienceId = `${formId}-audience`;
  const sellingPointsId = `${formId}-selling-points`;
  const forbiddenContentId = `${formId}-forbidden-content`;
  const logoTextId = `${formId}-logo-text`;
  const assetFileId = `${formId}-asset-file`;
  const assetAltId = `${formId}-asset-alt`;
  const factoryIntroId = `${formId}-factory-intro`;
  const factoryLocationId = `${formId}-factory-location`;
  const historyIntroId = `${formId}-history-intro`;
  const foundedId = `${formId}-founded`;

  return (
    <div className="min-w-0 space-y-2 pb-[calc(5rem_+_env(safe-area-inset-bottom,_0px))]">
      <GapsCard project={project} />

      <form className="min-w-0 space-y-6" onSubmit={handleSubmit}>


        <details
          className="min-w-0 rounded-3xl border border-border bg-white px-6 py-2 sm:p-8"
          open={expandedSections.company}
          onToggle={(event) =>
            setSectionOpen("company", event.currentTarget.open)
          }
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
            <h2 className="shrink-0 text-base font-semibold text-foreground sm:text-lg">
              公司信息
            </h2>
            <CollapseArrow expanded={expandedSections.company} />
          </summary>

          <div className="mt-3 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldClassName} htmlFor={companyNameId}>
              <span className="text-sm font-medium text-foreground">公司名称</span>
              <Input
                id={companyNameId}
                maxLength={160}
                value={formState.company.name}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    company: { ...current.company, name: event.target.value },
                  }))
                }
              />
            </label>

            <label className={fieldClassName} htmlFor={contactEmailId}>
              <span className="text-sm font-medium text-foreground">联系邮箱</span>
              <Input
                id={contactEmailId}
                data-materials-field="materials.company.contactEmail"
                maxLength={254}
                type="email"
                value={formState.company.contactEmail}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    company: {
                      ...current.company,
                      contactEmail: event.target.value,
                    },
                  }))
                }
              />
            </label>

            <label className={fieldClassName} htmlFor={phoneId}>
              <span className="text-sm font-medium text-foreground">联系电话</span>
              <Input
                id={phoneId}
                data-materials-field="materials.company.phone"
                maxLength={80}
                value={formState.company.phone}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    company: { ...current.company, phone: event.target.value },
                  }))
                }
              />
            </label>

            <label className={fieldClassName} htmlFor={addressId}>
              <span className="text-sm font-medium text-foreground">公司地址</span>
              <Input
                id={addressId}
                maxLength={240}
                value={formState.company.address}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    company: { ...current.company, address: event.target.value },
                  }))
                }
              />
            </label>

            <label
              className={`${fieldClassName} sm:col-span-2`}
              htmlFor={introId}
            >
              <span className="text-sm font-medium text-foreground">公司简介</span>
              <textarea
                className={textAreaClassName}
                id={introId}
                data-materials-field="materials.company.intro"
                rows={4}
                value={formState.company.intro}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    company: { ...current.company, intro: event.target.value },
                  }))
                }
              />
            </label>
          </div>
        </details>

        <details
          className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8"
          open={expandedSections.audience}
          onToggle={(event) =>
            setSectionOpen("audience", event.currentTarget.open)
          }
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-foreground">
              目标客户与卖点
            </h2>
            <CollapseArrow expanded={expandedSections.audience} />
          </summary>

          <div className="mt-6 grid min-w-0 grid-cols-1 gap-4">
            <label className={fieldClassName} htmlFor={audienceId}>
              <span className="text-sm font-medium text-foreground">目标客户</span>
              <textarea
                className={textAreaClassName}
                id={audienceId}
                data-materials-field="materials.audience"
                rows={3}
                value={formState.audience}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    audience: event.target.value,
                  }))
                }
              />
            </label>

            <label className={fieldClassName} htmlFor={sellingPointsId}>
              <span className="text-sm font-medium text-foreground">
                核心卖点，每行一项
              </span>
              <textarea
                className={textAreaClassName}
                id={sellingPointsId}
                data-materials-field="materials.sellingPoints"
                rows={4}
                value={formState.sellingPoints}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    sellingPoints: event.target.value,
                  }))
                }
              />
            </label>

            <label className={fieldClassName} htmlFor={forbiddenContentId}>
              <span className="text-sm font-medium text-foreground">
                禁止出现的内容，每行一项
              </span>
              <textarea
                className={textAreaClassName}
                id={forbiddenContentId}
                data-materials-field="materials.forbiddenContent"
                rows={3}
                value={formState.forbiddenContent}
                onChange={(event) =>
                  setFormState((current) => ({
                    ...current,
                    forbiddenContent: event.target.value,
                  }))
                }
              />
            </label>
          </div>
        </details>

        <details
          className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8"
          open={expandedSections.products}
          onToggle={(event) =>
            setSectionOpen("products", event.currentTarget.open)
          }
        >
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-foreground">产品与服务</h2>
            <span className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">最多 {maxProducts} 项</span>
              <CollapseArrow expanded={expandedSections.products} />
            </span>
          </summary>

          <div className="mt-6" data-materials-field="materials.products" tabIndex={-1}>
            <div className="rounded-2xl border border-border/70 bg-background p-3 sm:p-4">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 break-words text-sm leading-6 text-muted-foreground">
                  逐项填写名称、介绍与规格；图片在下方「图片素材」上传后关联。
                </p>
                <Button
                  disabled={isBusy || formState.products.length >= maxProducts}
                  onClick={addProduct}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Plus aria-hidden="true" className="size-4" />
                  添加产品或服务
                </Button>
              </div>

              {formState.products.length > 0 ? (
                <div className="mt-3 grid min-w-0 grid-cols-1 gap-3">
                  {formState.products.map((product, index) => {
                    const productNameId = `${formId}-${product.key}-name`;
                    const productAltId = `${formId}-${product.key}-image-alt`;
                    const descriptionId = `${formId}-${product.key}-description`;
                    const assetSelectId = `${formId}-${product.key}-asset`;
                    const selectedAsset = assets.find(
                      (asset) => asset.id === product.assetId,
                    );
                    const productExpanded = expandedProductKeys.has(
                      product.key,
                    );

                    return (
                      <details
                        className="min-w-0 rounded-2xl border border-border border-l-4 border-l-primary/40 bg-white p-4 sm:p-5"
                        key={product.key}
                        open={productExpanded}
                        onToggle={(event) => {
                          const details =
                            event.currentTarget as HTMLDetailsElement;
                          setExpandedProductKeys((current) => {
                            const next = new Set(current);
                            if (details.open) {
                              next.add(product.key);
                            } else {
                              next.delete(product.key);
                            }
                            return next;
                          });
                        }}
                      >
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                          <span className="min-w-0 break-words text-base font-semibold text-foreground">
                            {product.name.trim() || `产品或服务 ${index + 1}`}
                          </span>
                          <CollapseArrow expanded={productExpanded} />
                        </summary>

                        <div className="mt-5">
                          <div className="flex min-w-0 flex-wrap items-center justify-end gap-3">
                            <Button
                              disabled={isBusy}
                              onClick={() => removeProduct(product.key)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              <Trash2 aria-hidden="true" className="size-4" />
                              删除
                            </Button>
                          </div>

                          <div className="mt-5 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                            <label
                              className={fieldClassName}
                              htmlFor={productNameId}
                            >
                              <span className="text-sm font-medium text-foreground">
                                名称
                              </span>
                              <Input
                                id={productNameId}
                                maxLength={120}
                                value={product.name}
                                onChange={(event) =>
                                  updateProduct(
                                    product.key,
                                    "name",
                                    event.target.value,
                                  )
                                }
                              />
                            </label>

                            <label
                              className={fieldClassName}
                              htmlFor={productAltId}
                            >
                              <span className="text-sm font-medium text-foreground">
                                图片替代文本
                              </span>
                              <Input
                                id={productAltId}
                                maxLength={240}
                                value={product.imageAlt}
                                onChange={(event) =>
                                  updateProduct(
                                    product.key,
                                    "imageAlt",
                                    event.target.value,
                                  )
                                }
                              />
                            </label>

                            <label
                              className={`${fieldClassName} sm:col-span-2`}
                              htmlFor={descriptionId}
                            >
                              <span className="text-sm font-medium text-foreground">
                                产品或服务介绍
                              </span>
                              <textarea
                                className={textAreaClassName}
                                id={descriptionId}
                                rows={3}
                                value={product.description}
                                onChange={(event) =>
                                  updateProduct(
                                    product.key,
                                    "description",
                                    event.target.value,
                                  )
                                }
                              />
                            </label>

                            <div className="min-w-0 space-y-3 sm:col-span-2">
                              <span className="text-sm font-medium text-foreground">
                                规格参数
                              </span>
                              {product.specs.length > 0 ? (
                                <div className="space-y-3">
                                  {product.specs.map((spec) => {
                                    const specLabelId = `${formId}-${product.key}-${spec.key}-label`;
                                    const specValueId = `${formId}-${product.key}-${spec.key}-value`;

                                    return (
                                      <div
                                        className="grid min-w-0 grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                                        key={spec.key}
                                      >
                                        <Input
                                          aria-label="规格名称"
                                          className="min-w-0"
                                          id={specLabelId}
                                          placeholder="规格名称"
                                          value={spec.label}
                                          onChange={(event) =>
                                            updateSpec(
                                              product.key,
                                              spec.key,
                                              "label",
                                              event.target.value,
                                            )
                                          }
                                        />
                                        <Input
                                          aria-label="规格值"
                                          className="min-w-0"
                                          id={specValueId}
                                          placeholder="规格值"
                                          value={spec.value}
                                          onChange={(event) =>
                                            updateSpec(
                                              product.key,
                                              spec.key,
                                              "value",
                                              event.target.value,
                                            )
                                          }
                                        />
                                        <Button
                                          aria-label="删除规格"
                                          disabled={isBusy}
                                          onClick={() =>
                                            removeSpec(product.key, spec.key)
                                          }
                                          size="sm"
                                          type="button"
                                          variant="ghost"
                                        >
                                          <Trash2
                                            aria-hidden="true"
                                            className="size-4"
                                          />
                                          删除
                                        </Button>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="text-sm text-muted-foreground">
                                  尚未添加规格。
                                </p>
                              )}
                              <Button
                                disabled={isBusy}
                                onClick={() => addSpec(product.key)}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                <Plus aria-hidden="true" className="size-4" />
                                添加规格
                              </Button>
                            </div>

                            <label
                              className={fieldClassName}
                              htmlFor={assetSelectId}
                            >
                              <span className="text-sm font-medium text-foreground">
                                关联图片
                              </span>
                              <select
                                className="w-full min-w-0 rounded-xl border border-border bg-white px-3.5 py-2.5 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/20 md:text-sm"
                                id={assetSelectId}
                                value={product.assetId}
                                onChange={(event) =>
                                  updateProduct(
                                    product.key,
                                    "assetId",
                                    event.target.value,
                                  )
                                }
                              >
                                <option value="">不关联</option>
                                {assets.map((asset) => (
                                  <option key={asset.id} value={asset.id}>
                                    {asset.originalName || asset.fileName}
                                  </option>
                                ))}
                              </select>
                            </label>

                            {selectedAsset ? (
                              <div className="min-w-0 sm:col-span-2">
                                <img
                                  alt={product.imageAlt}
                                  className="max-h-28 max-w-full rounded-xl object-contain"
                                  src={imagePreviewUrl(
                                    project.id,
                                    selectedAsset.fileName,
                                  )}
                                />
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </details>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-3 rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground">
                  尚未添加产品或服务。
                </p>
              )}
            </div>
          </div>
        </details>

        <details
          className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8"
          open={expandedSections.factory}
          onToggle={(event) =>
            setSectionOpen("factory", event.currentTarget.open)
          }
        >
          <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center justify-between gap-3">
            <h2 className="min-w-0 text-lg font-semibold text-foreground">
              工厂与品质
            </h2>
            <span className="flex shrink-0 items-center gap-3">
              <span className="text-sm text-muted-foreground">
                {factoryFilledCount(formState.factory) === 0
                  ? "未填写 · 可选"
                  : `已填写 ${factoryFilledCount(formState.factory)} 项`}
              </span>
              <CollapseArrow expanded={expandedSections.factory} />
            </span>
          </summary>

          <div className="mt-5 space-y-5">
            <p className="break-words text-sm leading-6 text-muted-foreground">
              只填写真实、可核实的信息；留空会在网站显示“待补充”，平台不会替您编造。资质按您提供的内容展示，平台不核验；请线下确认原件，勿填写证书编号。
            </p>

            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <label
                className={`${fieldClassName} sm:col-span-2`}
                htmlFor={factoryIntroId}
              >
                <span className="text-sm font-medium text-foreground">
                  工厂简介
                </span>
                <textarea
                  className={textAreaClassName}
                  data-materials-field="materials.factory"
                  id={factoryIntroId}
                  maxLength={4000}
                  rows={4}
                  value={formState.factory.intro}
                  onChange={(event) =>
                    setFormState((current) => ({
                      ...current,
                      factory: {
                        ...current.factory,
                        intro: event.target.value,
                      },
                    }))
                  }
                />
              </label>

              <label className={fieldClassName} htmlFor={factoryLocationId}>
                <span className="text-sm font-medium text-foreground">
                  工厂所在地
                </span>
                <Input
                  className="min-w-0 text-base md:text-sm"
                  id={factoryLocationId}
                  maxLength={300}
                  placeholder="如：苏州工业园区（对外展示的地址）"
                  value={formState.factory.location}
                  onChange={(event) =>
                    setFormState((current) => ({
                      ...current,
                      factory: {
                        ...current.factory,
                        location: event.target.value,
                      },
                    }))
                  }
                />
              </label>
            </div>

            <RepeatableNamedList
              descriptionMaxLength={1000}
              disabled={isBusy}
              entries={formState.factory.processes}
              id={`${formId}-processes`}
              maxItems={FACTORY_LIST_LIMITS.processes}
              nameMaxLength={200}
              onAdd={() => addFactoryEntry("processes")}
              onChange={(key, field, value) =>
                updateFactoryEntry("processes", key, field, value)
              }
              onRemove={(key) => removeFactoryEntry("processes", key)}
              title="生产工艺"
            />

            <RepeatableNamedList
              descriptionMaxLength={1000}
              disabled={isBusy}
              entries={formState.factory.equipment}
              id={`${formId}-equipment`}
              maxItems={FACTORY_LIST_LIMITS.equipment}
              nameMaxLength={200}
              onAdd={() => addFactoryEntry("equipment")}
              onChange={(key, field, value) =>
                updateFactoryEntry("equipment", key, field, value)
              }
              onRemove={(key) => removeFactoryEntry("equipment", key)}
              title="设备"
            />

            <RepeatableNamedList
              descriptionMaxLength={1000}
              disabled={isBusy}
              entries={formState.factory.qualityChecks}
              id={`${formId}-quality-checks`}
              maxItems={FACTORY_LIST_LIMITS.qualityChecks}
              nameMaxLength={200}
              onAdd={() => addFactoryEntry("qualityChecks")}
              onChange={(key, field, value) =>
                updateFactoryEntry("qualityChecks", key, field, value)
              }
              onRemove={(key) => removeFactoryEntry("qualityChecks", key)}
              title="质量检测"
            />

            <RepeatableNamedList
              descriptionMaxLength={1000}
              disabled={isBusy}
              entries={formState.factory.certifications}
              id={`${formId}-certifications`}
              maxItems={FACTORY_LIST_LIMITS.certifications}
              nameMaxLength={200}
              onAdd={() => addFactoryEntry("certifications")}
              onChange={(key, field, value) =>
                updateFactoryEntry("certifications", key, field, value)
              }
              onRemove={(key) => removeFactoryEntry("certifications", key)}
              title="资质认证"
            />
          </div>
        </details>

        <details
          className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8"
          open={expandedSections.history}
          onToggle={(event) =>
            setSectionOpen("history", event.currentTarget.open)
          }
        >
          <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center justify-between gap-3">
            <h2 className="min-w-0 text-lg font-semibold text-foreground">
              公司历程与团队
            </h2>
            <span className="flex shrink-0 items-center gap-3">
              <span className="text-sm text-muted-foreground">
                {historyFilledCount(formState.history) === 0
                  ? "未填写 · 可选"
                  : `已填写 ${historyFilledCount(formState.history)} 项`}
              </span>
              <CollapseArrow expanded={expandedSections.history} />
            </span>
          </summary>

          <div className="mt-5 space-y-5">
            <p className="break-words text-sm leading-6 text-muted-foreground">
              公司成立时间和里程碑请按实际发生情况填写，不夸大、不虚构。留空会显示“待补充”，平台不会补写。
            </p>

            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <label
                className={`${fieldClassName} sm:col-span-2`}
                htmlFor={historyIntroId}
              >
                <span className="text-sm font-medium text-foreground">
                  公司历程简介
                </span>
                <textarea
                  className={textAreaClassName}
                  data-materials-field="materials.history"
                  id={historyIntroId}
                  maxLength={4000}
                  rows={4}
                  value={formState.history.intro}
                  onChange={(event) =>
                    setFormState((current) => ({
                      ...current,
                      history: {
                        ...current.history,
                        intro: event.target.value,
                      },
                    }))
                  }
                />
              </label>

              <label className={fieldClassName} htmlFor={foundedId}>
                <span className="text-sm font-medium text-foreground">
                  成立时间
                </span>
                <Input
                  className="min-w-0 text-base md:text-sm"
                  id={foundedId}
                  maxLength={60}
                  placeholder="如：2015 年"
                  value={formState.history.founded}
                  onChange={(event) =>
                    setFormState((current) => ({
                      ...current,
                      history: {
                        ...current.history,
                        founded: event.target.value,
                      },
                    }))
                  }
                />
              </label>
            </div>

            <RepeatableMilestoneList
              disabled={isBusy}
              entries={formState.history.milestones}
              id={`${formId}-milestones`}
              onAdd={addMilestone}
              onChange={updateMilestone}
              onRemove={removeMilestone}
            />

            <TeamMembersEditor
              disabled={isBusy}
              entries={formState.history.team}
              id={`${formId}-team`}
              onAdd={addTeamMember}
              onChange={updateTeamMember}
              onRemove={removeTeamMember}
              onVisibilityChange={setTeamMemberPublic}
            />
          </div>
        </details>

        <details
          className="min-w-0 rounded-3xl border border-border bg-white p-6 sm:p-8"
          open={expandedSections.brand}
          onToggle={(event) =>
            setSectionOpen("brand", event.currentTarget.open)
          }
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-foreground">品牌与联系</h2>
            <CollapseArrow expanded={expandedSections.brand} />
          </summary>

          <div className="mt-6 space-y-6">
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <label className={fieldClassName} htmlFor={logoTextId}>
                <span className="text-sm font-medium text-foreground">
                  品牌文字
                </span>
                <Input
                  id={logoTextId}
                  maxLength={80}
                  value={formState.logoText}
                  onChange={(event) =>
                    setFormState((current) => ({
                      ...current,
                      logoText: event.target.value,
                    }))
                  }
                />
              </label>
            </div>

            <div>
              <h3 className="text-base font-semibold text-foreground">
                网站风格
              </h3>
              <p className="mt-2 text-sm text-muted-foreground">
                换一个风格例子，重新生成后网站配色随之更新。卡片为真实预览图（
                {SAMPLE_DATA_LABEL}，图里是虚构示例企业，不是客户网站）。
              </p>

              <div className="mt-4">
                <IndustryFilterChips
                  label="按行业筛选风格"
                  onChange={(industryId) => {
                    setStyleIndustry(industryId);
                    setStyleOptionsExpanded(true);
                  }}
                  value={styleIndustry}
                />
              </div>

              {STYLE_PRESETS.length > 1 ? (
                <div className="mt-4 sm:hidden">
                  <Button
                    aria-expanded={styleOptionsExpanded}
                    onClick={() =>
                      setStyleOptionsExpanded((current) => !current)
                    }
                    type="button"
                    variant="outline"
                  >
                    {styleOptionsExpanded ? "收起风格选项" : "更换风格"}
                  </Button>
                </div>
              ) : null}

              <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" data-materials-field="project.style" tabIndex={-1}>
                {STYLE_PRESETS.map((preset, index) => {
                  const presetValue = valueText(preset.value);
                  const inIndustry = presetsForIndustry(styleIndustry).some(
                    (candidate) => candidate.value === presetValue,
                  );
                  if (!inIndustry && formState.stylePreset !== presetValue) {
                    return null;
                  }
                  const presetId = `${formId}-style-${index}`;
                  const selected = formState.stylePreset === presetValue;
                  const visibilityClass =
                    !selected && !styleOptionsExpanded
                      ? "hidden sm:block"
                      : "block";
                  const previewStyle: CSSProperties = {
                    backgroundColor: valueText(preset.colors.surface),
                    borderRadius: radiusStyle(preset.radius),
                    color: valueText(preset.colors.text),
                  };

                  return (
                    <label
                      className={`${visibilityClass} min-w-0 cursor-pointer rounded-2xl border p-4 transition-colors ${
                        selected
                          ? "border-primary ring-1 ring-primary"
                          : "border-border hover:border-primary/50"
                      } focus-within:ring-2 focus-within:ring-primary/40`}
                      htmlFor={presetId}
                      key={presetValue || index}
                    >
                      <input
                        checked={selected}
                        className="sr-only"
                        id={presetId}
                        name={`${formId}-stylePreset`}
                        type="radio"
                        value={presetValue}
                        onChange={() =>
                          setFormState((current) => ({
                            ...current,
                            stylePreset: presetValue,
                          }))
                        }
                      />
                      <div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-black/10 bg-muted">
                        {preset.preview ? (
                          <img
                            alt={`${valueText(preset.title)}风格真实预览（示例数据）`}
                            className="h-full w-full object-cover object-top"
                            decoding="async"
                            loading="lazy"
                            src={preset.preview}
                          />
                        ) : (
                          <div
                            aria-hidden="true"
                            className="h-full w-full"
                            style={previewStyle}
                          />
                        )}
                        <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium leading-4 text-[#1d1d1f]">
                          {SAMPLE_DATA_LABEL}
                        </span>
                      </div>

                      <div className="mt-3 flex min-w-0 items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block break-words text-sm font-semibold text-foreground">
                            {valueText(preset.title)}
                          </span>
                          <span className="mt-1 block break-words text-xs leading-5 text-muted-foreground">
                            {valueText(preset.suits)}
                          </span>
                        </span>
                        {selected ? (
                          <span className="shrink-0 text-xs font-medium text-primary">
                            已选择
                          </span>
                        ) : null}
                      </div>
                    </label>
                  );
                })}
              </div>

              <ConsoleStyleGallery presetValue={formState.stylePreset} />
            </div>
          </div>
        </details>

        {errorMessage || successMessage ? (
          <div aria-live="polite" className="space-y-2">
            {errorMessage ? (
              <p
                className="break-words text-sm text-destructive"
                role="alert"
              >
                {errorMessage}
              </p>
            ) : null}
            {successMessage ? (
              <p className="break-words text-sm text-foreground" role="status">
                {successMessage}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-white px-4 pt-3 pb-[calc(0.75rem_+_env(safe-area-inset-bottom,_0px))] shadow-[0_-8px_24px_rgba(29,29,31,0.08)] md:left-64 md:px-8">
          <div className="mx-auto flex w-full max-w-screen-2xl justify-end gap-2">
            <Button
              className="px-2"
              disabled={isBusy}
              onClick={() => void saveMaterials()}
              size="sm"
              type="button"
            >
              {saving ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-4 animate-spin"
                />
              ) : null}
              保存资料
            </Button>
            <Button
              className="px-2"
              disabled={isBusy}
              onClick={() => void handleSaveAndGenerate()}
              size="sm"
              type="button"
              variant="outline"
            >
              {generating ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-4 animate-spin"
                />
              ) : null}
              保存并生成
            </Button>
          </div>
        </div>
        <button
          aria-hidden="true"
          className="sr-only"
          tabIndex={-1}
          type="submit"
        />
      </form>

      <details
        className="!mt-6 min-w-0 scroll-mt-24 rounded-3xl border border-border bg-white p-6 sm:p-8"
        id="image-assets"
        open={expandedSections.assets}
        onToggle={(event) =>
          setSectionOpen("assets", event.currentTarget.open)
        }
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-foreground">图片素材</h2>
          <CollapseArrow expanded={expandedSections.assets} />
        </summary>

        <div className="mt-6 space-y-6">
          {assets.length > 0 ? (
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {assets.map((asset) => (
                <article
                  className="min-w-0 rounded-2xl border border-border bg-white p-4"
                  key={asset.id}
                >
                  <img
                    alt={asset.alt}
                    className="max-h-44 w-full rounded-xl bg-background object-contain"
                    src={imagePreviewUrl(project.id, asset.fileName)}
                  />
                  <p className="mt-3 break-words text-sm font-medium text-foreground">
                    {asset.originalName || asset.fileName}
                  </p>
                  <p className="mt-1 break-words text-xs leading-5 text-muted-foreground">
                    {asset.alt}
                  </p>
                  <Button
                    className="mt-3 border-destructive/40 text-destructive hover:bg-destructive/5"
                    disabled={isBusy}
                    onClick={() => void handleDeleteAsset(asset.id)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {deletingAssetId === asset.id ? (
                      <LoaderCircle
                        aria-hidden="true"
                        className="size-4 animate-spin"
                      />
                    ) : (
                      <Trash2 aria-hidden="true" className="size-4" />
                    )}
                    删除
                  </Button>
                </article>
              ))}
            </div>
          ) : (
            <p className="rounded-2xl bg-background px-4 py-3 text-sm text-muted-foreground">
              尚未上传图片。
            </p>
          )}

          <div className="grid min-w-0 grid-cols-1 items-end gap-4 sm:grid-cols-2">
            <div className={fieldClassName}>
              <span className="text-sm font-medium text-foreground">
                选择图片，最大 2 MB
              </span>
              <div className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-white px-3.5 py-2.5 focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/20">
                <input
                  accept="image/*"
                  className="sr-only"
                  id={assetFileId}
                  onChange={(event) =>
                    setSelectedFileName(event.target.files?.[0]?.name ?? "")
                  }
                  ref={fileInputRef}
                  type="file"
                />
                <label
                  className="inline-flex shrink-0 cursor-pointer items-center rounded-lg bg-background px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
                  htmlFor={assetFileId}
                >
                  选择图片
                </label>
                <span
                  aria-live="polite"
                  className="min-w-0 break-all text-sm text-muted-foreground"
                >
                  {selectedFileName
                    ? `已选择：${selectedFileName}`
                    : "未选择文件"}
                </span>
              </div>
            </div>

            <label className={fieldClassName} htmlFor={assetAltId}>
              <span className="text-sm font-medium text-foreground">
                图片替代文本
              </span>
              <Input
                id={assetAltId}
                maxLength={240}
                placeholder="简要描述图片内容"
                value={uploadAlt}
                onChange={(event) => setUploadAlt(event.target.value)}
              />
            </label>

            <div className="sm:col-span-2">
              <Button
                disabled={isBusy}
                onClick={() => void handleUpload()}
                type="button"
                variant="outline"
              >
                {uploading ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="size-4 animate-spin"
                  />
                ) : (
                  <Upload aria-hidden="true" className="size-4" />
                )}
                上传图片
              </Button>
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
