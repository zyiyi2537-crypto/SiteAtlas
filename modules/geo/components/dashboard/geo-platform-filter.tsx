"use client";

import { DATA_DASHBOARD_PRODUCTS } from "@/lib/shared/data-dashboard";

export function GeoPlatformFilter({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <div
      className="flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-th-border px-2 py-1.5"
      aria-label="AI平台筛选"
    >
      {DATA_DASHBOARD_PRODUCTS.map((platform) => (
        <button
          type="button"
          key={platform.id}
          aria-label={platform.product}
          title={platform.product}
          aria-pressed={selected.includes(platform.id)}
          onClick={() =>
            onChange(
              selected.includes(platform.id)
                ? selected.filter((value) => value !== platform.id)
                : [...selected, platform.id],
            )
          }
          className={`flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 text-[11px] font-semibold transition-colors ${selected.includes(platform.id) ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-transparent text-th-text-muted hover:bg-th-card-hover"}`}
        >
          <span style={{ color: platform.color }}>
            {platform.product === "DeepSeek"
              ? "DS"
              : platform.product.slice(0, 1)}
          </span>
        </button>
      ))}
      <button
        type="button"
        aria-pressed={selected.length === 0}
        className="rounded-md px-2 py-1 text-xs text-th-text-accent hover:bg-th-accent-soft"
        onClick={() => onChange([])}
      >
        {selected.length ? `${selected.length} 个平台 · 重置` : "全部平台"}
      </button>
    </div>
  );
}
