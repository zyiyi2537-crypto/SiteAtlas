export type PromoImage = {
  src: string;
  alt: string;
  kind?: 'image' | 'virtual';
};

export type RetailPromoHeroProps = {
  eyebrow?: string;
  title: string;
  description?: string;
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel?: string;
  secondaryHref?: string;
  badge?: string;
  image?: PromoImage;
  virtualLabel: string;
};

export default function RetailPromoHero({
  eyebrow,
  title,
  description,
  primaryLabel,
  primaryHref,
  secondaryLabel,
  secondaryHref,
  badge,
  image,
  virtualLabel,
}: RetailPromoHeroProps) {
  const imageIsAvailable = Boolean(image?.src);
  return (
    <section
      aria-label={title}
      className="relative isolate overflow-hidden bg-[#fffaf2] px-5 py-14 text-[#352b25] sm:px-8 sm:py-20 lg:px-12 lg:py-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_1px_1px,rgba(137,92,50,0.16)_1px,transparent_0)] bg-[size:19px_19px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-28 top-8 -z-10 h-72 w-72 rounded-full bg-orange-200/40 blur-3xl sm:h-96 sm:w-96"
      />

      <div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[1fr_0.92fr] lg:gap-16">
        <div className="relative z-10 max-w-2xl">
          {eyebrow ? (
            <p className="mb-5 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-[#a34e2d]">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#e58c54]" />
              {eyebrow}
            </p>
          ) : null}

          <h1 className="max-w-[12ch] text-5xl font-black leading-[0.98] tracking-[-0.055em] sm:text-6xl lg:text-7xl">
            {title}
          </h1>

          {description ? (
            <p className="mt-6 max-w-xl text-base leading-7 text-[#74665c] sm:text-lg sm:leading-8">
              {description}
            </p>
          ) : null}

          <div className="mt-9 flex flex-wrap items-center gap-3">
            <a
              className="group inline-flex min-h-14 items-center gap-4 rounded-full border-2 border-[#382b22] bg-[#382b22] py-2 pl-6 pr-2 text-sm font-bold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-[#513a2a] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a34e2d] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              href={primaryHref}
            >
              <span>{primaryLabel}</span>
              <span
                aria-hidden="true"
                className="grid h-10 w-10 place-items-center rounded-full bg-[#f2a26e] text-lg text-[#352b25] transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
              >
                →
              </span>
            </a>

            {secondaryLabel && secondaryHref ? (
              <a
                className="inline-flex min-h-12 items-center rounded-full border border-[#d7c7b8] px-5 text-sm font-semibold text-[#59483c] transition-colors hover:border-[#a34e2d] hover:text-[#a34e2d] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a34e2d]"
                href={secondaryHref}
              >
                {secondaryLabel}
              </a>
            ) : null}
          </div>

          <div aria-hidden="true" className="mt-10 flex items-center gap-3">
            <span className="h-px w-14 bg-[#d8b99e]" />
            <span className="h-2 w-2 rounded-full bg-[#e58c54]" />
            <span className="h-px w-7 bg-[#d8b99e]" />
          </div>
        </div>

        <div className="relative mx-auto w-full max-w-xl lg:mr-2">
          <div
            aria-hidden="true"
            className="absolute -bottom-5 -left-4 right-8 top-8 rounded-[2.5rem] border border-[#e4c5a5] bg-[#f4dfc5] sm:-bottom-7 sm:-left-6 sm:rounded-[3rem]"
          />

          <div className="relative aspect-[4/4.25] overflow-hidden rounded-[2.25rem] bg-gradient-to-br from-[#f5c89d] via-[#e8a978] to-[#bd7350] shadow-[0_24px_70px_-32px_rgba(88,49,28,0.55)] sm:rounded-[2.75rem]">
            {imageIsAvailable ? (
              <img
                alt={image?.alt ?? ''}
                className="absolute inset-0 h-full w-full object-cover"
                src={image?.src}
              />
            ) : (
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-[radial-gradient(ellipse_at_70%_28%,rgba(255,247,221,0.92),transparent_28%),radial-gradient(ellipse_at_26%_75%,rgba(134,68,44,0.42),transparent_36%),linear-gradient(135deg,#f4c99a_4%,#e9a576_48%,#ba6f4e_100%)]"
              >
                <span className="absolute left-[12%] top-[18%] h-28 w-28 rounded-full border border-white/40 sm:h-40 sm:w-40" />
                <span className="absolute bottom-[12%] right-[10%] h-40 w-40 rounded-full bg-[#f8dfb9]/55 blur-[1px] sm:h-56 sm:w-56" />
              </div>
            )}

            <div
              aria-hidden="true"
              className="absolute bottom-0 left-0 right-0 h-1/3 bg-gradient-to-t from-[#3c2a20]/25 to-transparent"
            />
          </div>

          {badge ? (
            <div className="absolute -right-2 -top-5 grid min-h-24 min-w-24 -rotate-12 place-items-center rounded-full border-2 border-[#fffaf2] bg-[#f29b5e] px-4 text-center text-sm font-black leading-tight text-[#3b2a20] shadow-lg sm:-right-5 sm:-top-7 sm:min-h-28 sm:min-w-28">
              <span className="max-w-[8ch]">{badge}</span>
            </div>
          ) : null}

          {image?.kind === 'virtual' ? (
            <span className="absolute bottom-4 left-4 rounded-full border border-white/50 bg-[#352b25]/80 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
              {virtualLabel}
            </span>
          ) : null}

          <div
            aria-hidden="true"
            className="absolute -bottom-3 right-5 hidden h-12 w-12 rotate-6 rounded-xl border border-white/60 bg-[#f6d4aa]/70 sm:block"
          />
        </div>
      </div>
    </section>
  );
}
