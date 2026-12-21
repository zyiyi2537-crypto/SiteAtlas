"use client";

/**
 * Adapted from Tailark blocks (MIT) registry/bases/radix/mist/blocks/faqs/one.tsx
 * @ 8139698115c1341bfd2e3e286c04bb4d8146f472 — accordion replaced with
 * native details/summary (no extra dependency), copy via props.
 * License: MIT, see web/SOURCES.md.
 */
export type TailarkFaqItem = { id: string; question: string; answer: string };

export function TailarkFaq({
  title,
  description,
  items,
}: {
  title: string;
  description?: string;
  items: TailarkFaqItem[];
}) {
  return (
    <section className="mx-auto w-full max-w-5xl">
      <h2 className="text-3xl font-semibold tracking-[-0.03em] text-[#1d1d1f] sm:text-4xl">
        {title}
      </h2>
      {description ? (
        <p className="mt-4 max-w-2xl text-balance text-[17px] leading-[1.75] text-[#6e6e73]">
          {description}
        </p>
      ) : null}
      <div className="mt-10 rounded-[28px] border border-black/[0.065] bg-white px-6 py-2 shadow-[0_4px_24px_rgba(0,0,0,0.025)] sm:px-8">
        {items.map((item) => (
          <details
            key={item.id}
            className="group border-b border-dotted border-black/15 last:border-b-0"
          >
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 text-base font-medium text-[#1d1d1f] [&::-webkit-details-marker]:hidden">
              {item.question}
              <span
                aria-hidden="true"
                className="text-xl font-light text-[#6e6e73] transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="pb-5 text-base leading-[1.8] text-[#6e6e73]">
              {item.answer}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
