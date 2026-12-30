'use client';

import { useId, useMemo, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  COMPONENT_GALLERY,
  galleryByStyle,
} from '@/lib/component-gallery';
import type { StylePreset } from '@/lib/style-presets';
import {
  GALLERY_INDUSTRIES,
  PRESET_GALLERY_STYLE,
  SAMPLE_DATA_LABEL,
  SAMPLE_DATA_NOTICE,
  filterGalleryComponents,
  galleryKindsFor,
  kindLabel,
  presetsForIndustry,
  styleLabel,
} from '@/lib/style-gallery';

type GalleryComponent = (typeof COMPONENT_GALLERY.components)[number];

type GalleryKindOption = {
  kind: string;
  label: string;
  count: number;
};


// 选中态弹簧滑动（Motion layoutId，轻微过冲回弹，与顶栏导航同一动效语言）。
// 通用微交互思路独立重写，未复制 React Bits / Animate UI 代码（Commons Clause，仅参考）。
function ChipPill({ layoutId, reduceMotion }: { layoutId: string; reduceMotion: boolean | null }) {
  return (
    <motion.span
      aria-hidden="true"
      layoutId={layoutId}
      className="absolute inset-0 rounded-full bg-[#1d1d1f]"
      transition={
        reduceMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 400, damping: 30, mass: 0.9 }
      }
    />
  );
}

const chipBase =
  'relative inline-flex min-h-10 shrink-0 items-center justify-center rounded-full text-sm font-medium transition-[color,background-color,border-color,transform] duration-200 motion-safe:active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0071e3] focus-visible:outline-offset-2';
const chipIdle =
  'border border-black/[0.1] bg-white text-[#1d1d1f] hover:border-black/20 hover:bg-[#fbfbfd]';
const chipSelected = 'border border-transparent text-white';

export function IndustryFilterChips({
  value,
  onChange,
  label,
  animated = false,
}: {
  value: string;
  onChange: (id: string) => void;
  label?: string;
  /** 官网启用选中态弹簧滑动；控制台默认关闭，保持原样。 */
  animated?: boolean;
}) {
  const groupLabel = label ?? '行业筛选';
  const pillId = useId();
  const reduceMotion = useReducedMotion();

  return (
    <div className="w-full min-w-0">
      <span className="mb-3 block text-sm font-medium text-[#1d1d1f]">
        {groupLabel}
      </span>
      <div
        role="group"
        aria-label={groupLabel}
        className="flex w-full min-w-0 flex-nowrap gap-2 overflow-x-auto pb-1 touch-pan-x lg:flex-wrap lg:overflow-visible"
      >
        {GALLERY_INDUSTRIES.map((industry) => {
          const isSelected = value === industry.id;

          return (
            <button
              key={industry.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onChange(industry.id)}
              className={[
                chipBase,
                'px-4',
                isSelected
                  ? animated
                    ? chipSelected
                    : 'bg-[#1d1d1f] text-white'
                  : chipIdle,
              ].join(' ')}
            >
              {animated && isSelected ? (
                <ChipPill layoutId={pillId} reduceMotion={reduceMotion} />
              ) : null}
              <span className="relative">{industry.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PresetCard({ preset }: { preset: StylePreset }) {
  const preview = preset.preview;
  const colorItems = [
    { label: '主色', value: preset.colors.primary },
    { label: '底色', value: preset.colors.surface },
    { label: '文字色', value: preset.colors.text },
  ];

  return (
    <article className="group h-full overflow-hidden rounded-[28px] border border-black/[0.065] bg-white shadow-[0_12px_40px_rgba(29,29,31,0.04)] transition-[box-shadow,transform,border-color] duration-400 ease-out hover:border-black/[0.12] hover:shadow-[0_24px_64px_rgba(29,29,31,0.12)] motion-safe:hover:-translate-y-1.5">
      <div className="m-2.5 overflow-hidden rounded-[22px] bg-[#f5f5f7]">
        {preview ? (
          <img
            src={preview}
            alt={`${preset.title}风格预览`}
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] w-full object-cover object-top transition-transform duration-700 ease-out motion-safe:group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex aspect-[4/3] items-center justify-center text-sm text-[#6e6e73]">
            暂未提供预览图
          </div>
        )}
      </div>

      <div className="px-5 pb-5 pt-2">
        <h3 className="text-[17px] font-semibold tracking-[-0.015em] text-[#1d1d1f]">
          {preset.title}
        </h3>

        <p
          className="mt-2 line-clamp-2 text-sm leading-6 text-[#6e6e73]"
          title={preset.suits}
        >
          {preset.suits}
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {preset.industries.map((industry) => (
            <span
              key={`${preset.value}-${industry}`}
              className="inline-flex rounded-full bg-[#f5f5f7] px-2.5 py-1 text-xs font-medium text-[#6e6e73]"
            >
              {industry}
            </span>
          ))}
        </div>

        <div className="mt-5 flex items-center gap-3">
          <span className="text-xs font-medium text-[#6e6e73]">配色</span>
          <div className="flex items-center gap-2">
            {colorItems.map((color) => (
              <span
                key={`${preset.value}-${color.label}`}
                title={`${color.label} ${color.value}`}
                className="h-4 w-4 rounded-full border border-black/10"
                style={{ backgroundColor: color.value }}
              />
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}

function GalleryStyleChips({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const total = COMPONENT_GALLERY.components.length;
  const pillId = useId();
  const reduceMotion = useReducedMotion();

  return (
    <div className="min-w-0 flex-1">
      <span className="mb-3 block text-sm font-medium text-[#1d1d1f]">
        组件库风格
      </span>
      <div
        role="group"
        aria-label="组件库风格筛选"
        className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto pb-1 touch-pan-x lg:flex-wrap lg:overflow-visible"
      >
        <button
          type="button"
          aria-pressed={value === 'all'}
          onClick={() => onChange('all')}
          className={[
            chipBase,
            'px-3.5',
            value === 'all' ? chipSelected : chipIdle,
          ].join(' ')}
        >
          {value === 'all' ? (
            <ChipPill layoutId={pillId} reduceMotion={reduceMotion} />
          ) : null}
          <span className="relative">全部风格（{total}）</span>
        </button>

        {COMPONENT_GALLERY.styles.map((style) => (
          <button
            key={style.id}
            type="button"
            aria-pressed={value === style.id}
            onClick={() => onChange(style.id)}
            className={[
              chipBase,
              'px-3.5',
              value === style.id ? chipSelected : chipIdle,
            ].join(' ')}
          >
            {value === style.id ? (
              <ChipPill layoutId={pillId} reduceMotion={reduceMotion} />
            ) : null}
            <span className="relative">
              {styleLabel(style.id)}（{style.componentIds.length}）
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function KindSelect({
  value,
  onChange,
  options,
  total,
}: {
  value: string;
  onChange: (kind: string) => void;
  options: GalleryKindOption[];
  total: number;
}) {
  const selectId = useId();
  return (
    <div className="w-full min-w-0 sm:max-w-xs">
      <label
        htmlFor={selectId}
        className="mb-3 block text-sm font-medium text-[#1d1d1f]"
      >
        内容类型
      </label>
      <select
        id={selectId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full rounded-full border border-black/[0.1] bg-white px-4 text-sm text-[#1d1d1f] outline-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0071e3] focus-visible:outline-offset-2"
      >
        <option value="all">全部类型（{total}）</option>
        {options.map((option) => (
          <option key={option.kind} value={option.kind}>
            {option.label}（{option.count}）
          </option>
        ))}
      </select>
    </div>
  );
}

function ComponentCard({
  item,
  compact = false,
}: {
  item: GalleryComponent;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <article className="min-w-0 overflow-hidden rounded-[20px] border border-black/[0.065] bg-white">
        <div className="relative overflow-hidden bg-[#f5f5f7]">
          <img
            src={item.preview}
            alt={`${item.name}示例预览`}
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] w-full object-cover object-top"
          />
          <span className="absolute right-2.5 top-2.5 rounded-full bg-white/95 px-2 py-1 text-[11px] font-medium text-[#6e6e73] shadow-sm">
            示例数据
          </span>
        </div>
        <div className="min-w-0 p-3">
          <h3 className="truncate text-sm font-semibold text-[#1d1d1f]">
            {item.name}
          </h3>
          <span className="mt-2 inline-flex max-w-full truncate rounded-full bg-[#f5f5f7] px-2.5 py-1 text-xs text-[#6e6e73]">
            {kindLabel(item.kind)}
          </span>
        </div>
      </article>
    );
  }

  return (
    <article className="group h-full min-w-0 overflow-hidden rounded-[28px] border border-black/[0.065] bg-white shadow-[0_12px_40px_rgba(29,29,31,0.04)] transition-[box-shadow,transform,border-color] duration-400 ease-out hover:border-black/[0.12] hover:shadow-[0_24px_64px_rgba(29,29,31,0.12)] motion-safe:hover:-translate-y-1.5">
      <div className="relative mx-2.5 mt-2.5 overflow-hidden rounded-[22px] bg-[#f5f5f7]">
        <img
          src={item.preview}
          alt={`${item.name}示例预览`}
          loading="lazy"
          decoding="async"
          className="aspect-[4/3] w-full object-cover object-top"
        />
        <span className="absolute right-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium text-[#6e6e73] shadow-sm">
          示例数据
        </span>
      </div>

      <div className="min-w-0 px-5 pb-5 pt-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-[17px] font-semibold leading-snug tracking-[-0.015em] text-[#1d1d1f]">
            {item.name}
          </h3>
          <span className="max-w-[42%] shrink-0 truncate rounded-full bg-[#f5f5f7] px-2.5 py-1 text-xs font-medium text-[#6e6e73]">
            {kindLabel(item.kind)}
          </span>
        </div>

        <p className="mt-3 line-clamp-2 text-sm leading-6 text-[#6e6e73]">
          {item.purpose}
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {item.styles.map((styleId) => (
            <span
              key={`${item.id}-${styleId}`}
              className="inline-flex rounded-full border border-black/[0.07] px-2.5 py-1 text-xs text-[#6e6e73]"
            >
              {styleLabel(styleId)}
            </span>
          ))}
        </div>
      </div>
    </article>
  );
}

export function StylesExplorer() {
  const reduceMotion = useReducedMotion();
  const [industryId, setIndustryId] = useState<string>('all');
  const [styleId, setStyleId] = useState<string>('all');
  const [kind, setKind] = useState<string>('all');
  const [expandedFilterKey, setExpandedFilterKey] = useState<string>('');

  const presets = useMemo(
    () => presetsForIndustry(industryId),
    [industryId],
  );

  const baseComponents = useMemo(
    () =>
      filterGalleryComponents({
        industryId,
        styleId,
      }),
    [industryId, styleId],
  );

  const filteredComponents = useMemo(
    () =>
      filterGalleryComponents({
        industryId,
        styleId,
        kind,
      }),
    [industryId, styleId, kind],
  );

  const kindOptions = useMemo(
    () =>
      galleryKindsFor({
        industryId,
        styleId,
      }),
    [industryId, styleId],
  );

  const displayedKindOptions = useMemo(() => {
    if (
      kind === 'all' ||
      kindOptions.some((option) => option.kind === kind)
    ) {
      return kindOptions;
    }

    return [
      {
        kind,
        label: kindLabel(kind),
        count: 0,
      },
      ...kindOptions,
    ];
  }, [kind, kindOptions]);

  const filterKey = `${industryId}:${styleId}:${kind}`;
  const isExpanded = expandedFilterKey === filterKey;
  const visibleComponents = isExpanded
    ? filteredComponents
    : filteredComponents.slice(0, 12);
  const totalComponents = COMPONENT_GALLERY.components.length;

  const handleIndustryChange = (id: string) => {
    setExpandedFilterKey('');
    setIndustryId(id);
  };

  const handleStyleChange = (id: string) => {
    setExpandedFilterKey('');
    setStyleId(id);
  };

  const handleKindChange = (nextKind: string) => {
    setExpandedFilterKey('');
    setKind(nextKind);
  };

  return (
    <div className="min-w-0">
      <div>
        <section aria-label="按行业筛选风格与组件">
          <IndustryFilterChips
            value={industryId}
            onChange={handleIndustryChange}
            label="按行业筛选"
            animated
          />
        </section>
        <section
          className="mt-12 sm:mt-16"
          aria-labelledby="style-presets-heading"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#6e6e73]">
                PRESETS
              </p>
              <h2
                id="style-presets-heading"
                className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-[#1d1d1f] sm:text-3xl"
              >
                风格预设
              </h2>
            </div>
            <p className="text-sm text-[#6e6e73]">
              当前显示{' '}
              <NumberFlow
                value={presets.length}
                transformTiming={{ duration: 650, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
                spinTiming={{ duration: 650, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
                className="font-semibold text-[#1d1d1f] tabular-nums"
              />{' '}
              个方向
            </p>
          </div>

          <div className="mt-7">
            {presets.length > 0 ? (
              <motion.div
                layout={!reduceMotion}
                className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  {presets.map((preset, index) => (
                    <motion.div
                      key={preset.value}
                      layout={!reduceMotion}
                      initial={{ opacity: 0, y: reduceMotion ? 0 : 14, scale: reduceMotion ? 1 : 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: reduceMotion ? 0 : -8, scale: reduceMotion ? 1 : 0.97 }}
                      transition={{
                        duration: reduceMotion ? 0 : 0.45,
                        delay: reduceMotion ? 0 : Math.min(index, 8) * 0.035,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="min-w-0"
                    >
                      <PresetCard preset={preset} />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </motion.div>
            ) : (
              <div className="rounded-[28px] border border-black/[0.065] bg-white px-6 py-12 text-center shadow-[0_12px_40px_rgba(29,29,31,0.04)]">
                <p className="font-medium text-[#1d1d1f]">
                  当前行业暂时没有匹配的风格预设。
                </p>
                <p className="mt-2 text-sm text-[#6e6e73]">
                  可以换一个行业筛选再看看。
                </p>
              </div>
            )}
          </div>
        </section>

        <section
          className="mt-24"
          aria-labelledby="component-gallery-heading"
        >
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#6e6e73]">
              COMPONENT GALLERY
            </p>
            <h2
              id="component-gallery-heading"
              className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-[#1d1d1f] sm:text-3xl"
            >
              组件库真实预览
            </h2>
            <p
              aria-live="polite"
              className="mt-3 text-sm leading-6 text-[#6e6e73]"
            >
              当前筛选下{' '}
              <NumberFlow
                value={filteredComponents.length}
                transformTiming={{ duration: 650, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
                spinTiming={{ duration: 650, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
                className="font-semibold text-[#1d1d1f] tabular-nums"
              />{' '}
              个，共 {totalComponents} 个
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-3 rounded-[24px] border border-black/[0.065] bg-white p-4 sm:flex-row sm:items-start sm:p-5">
            <span className="inline-flex w-fit shrink-0 rounded-full bg-[#eaf3ff] px-3 py-1.5 text-xs font-semibold text-[#0071e3]">
              {SAMPLE_DATA_LABEL}
            </span>
            <p className="text-sm leading-6 text-[#6e6e73]">
              {SAMPLE_DATA_NOTICE}
            </p>
          </div>

          <div className="mt-7 rounded-[24px] border border-black/[0.065] bg-white p-4 shadow-[0_12px_40px_rgba(29,29,31,0.03)] sm:p-5">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <GalleryStyleChips
                value={styleId}
                onChange={handleStyleChange}
              />
              <KindSelect
                value={kind}
                onChange={handleKindChange}
                options={displayedKindOptions}
                total={baseComponents.length}
              />
            </div>
          </div>

          <div className="mt-7">
            {visibleComponents.length > 0 ? (
              <motion.div
                layout={!reduceMotion}
                className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  {visibleComponents.map((item, index) => (
                    <motion.div
                      key={item.id}
                      layout={!reduceMotion}
                      initial={{ opacity: 0, y: reduceMotion ? 0 : 14, scale: reduceMotion ? 1 : 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: reduceMotion ? 0 : -8, scale: reduceMotion ? 1 : 0.97 }}
                      transition={{
                        duration: reduceMotion ? 0 : 0.45,
                        delay: reduceMotion ? 0 : Math.min(index, 8) * 0.035,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="min-w-0"
                    >
                      <ComponentCard item={item} />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </motion.div>
            ) : (
              <div className="rounded-[28px] border border-black/[0.065] bg-white px-6 py-12 text-center shadow-[0_12px_40px_rgba(29,29,31,0.04)]">
                <p className="font-medium text-[#1d1d1f]">
                  当前筛选下没有可展示的组件预览。
                </p>
                <p className="mt-2 text-sm text-[#6e6e73]">
                  可以换一个行业、风格或内容类型再试试。
                </p>
              </div>
            )}
          </div>

          {filteredComponents.length > 12 ? (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={() =>
                  setExpandedFilterKey(isExpanded ? '' : filterKey)
                }
                className="inline-flex min-h-11 items-center justify-center rounded-full border border-black/[0.1] bg-white px-5 text-sm font-medium text-[#1d1d1f] transition-[color,background-color,border-color,transform] duration-200 hover:border-black/20 hover:bg-[#fbfbfd] motion-safe:active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0071e3] focus-visible:outline-offset-2"
              >
                {isExpanded
                  ? '收起'
                  : `展开全部 ${filteredComponents.length} 个`}
              </button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

export function ConsoleStyleGallery({
  presetValue,
}: {
  presetValue: string;
}) {
  const galleryStyleId =
    PRESET_GALLERY_STYLE[presetValue] ?? 'business-steady';
  const components = galleryByStyle(galleryStyleId);
  const compactComponents = components.slice(0, 8);

  return (
    <details className="overflow-hidden rounded-[24px] border border-black/[0.065] bg-white shadow-[0_10px_32px_rgba(29,29,31,0.035)]">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-[#1d1d1f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0071e3] focus-visible:outline-offset-2 sm:px-5">
        <span className="min-w-0 flex-1 leading-6">
          看看「{styleLabel(galleryStyleId)}」风格的组件真实预览（
          {components.length} 个）
        </span>
        <span className="shrink-0 text-xs font-normal text-[#6e6e73]">
          展开查看
        </span>
      </summary>

      <div className="border-t border-black/[0.065] p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <span className="inline-flex w-fit shrink-0 rounded-full bg-[#f5f5f7] px-2.5 py-1 text-[11px] font-semibold text-[#6e6e73]">
            {SAMPLE_DATA_LABEL}
          </span>
          <p className="text-xs leading-5 text-[#6e6e73]">
            {SAMPLE_DATA_NOTICE}
          </p>
        </div>

        {compactComponents.length > 0 ? (
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {compactComponents.map((item) => (
              <ComponentCard
                key={`${galleryStyleId}-${item.id}`}
                item={item}
                compact
              />
            ))}
          </div>
        ) : (
          <p className="mt-4 rounded-2xl bg-[#f5f5f7] px-4 py-6 text-center text-sm text-[#6e6e73]">
            这个风格暂时没有可展示的组件预览。
          </p>
        )}
      </div>
    </details>
  );
}
