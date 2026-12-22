export type GalleryQuote = {
  quote: string;
  attribution: string;
  role?: string;
};

export type GalleryQuoteWallProps = {
  heading: string;
  description?: string;
  quotes: GalleryQuote[];
};

const paperTones = [
  'bg-[#f1f0eb]',
  'bg-[#eceeea]',
  'bg-[#f3ede6]',
  'bg-[#efeee8]',
  'bg-[#e9ece8]',
  'bg-[#f2eee9]',
];

export default function GalleryQuoteWall({
  heading,
  description,
  quotes,
}: GalleryQuoteWallProps) {
  return (
    <section
      aria-label={heading}
      className="bg-[#f8f8f5] px-5 py-14 text-[#292a26] sm:px-8 sm:py-20 lg:px-12 lg:py-24"
    >
      <div className="mx-auto max-w-7xl">
        <header className="mb-10 grid gap-5 sm:mb-14 sm:grid-cols-[1fr_0.7fr] sm:items-end sm:gap-10">
          <div>
            <p className="mb-4 text-[10px] font-semibold uppercase tracking-[0.25em] text-[#77796f]">
              {String(quotes.length).padStart(2, '0')}
            </p>
            <h2 className="max-w-3xl font-serif text-4xl leading-[1.06] tracking-[-0.035em] sm:text-5xl lg:text-6xl">
              {heading}
            </h2>
          </div>

          {description ? (
            <p className="max-w-lg border-l border-[#c9c9bf] pl-4 text-sm leading-7 text-[#77796f] sm:justify-self-end sm:text-base">
              {description}
            </p>
          ) : null}
        </header>

        {quotes.length > 0 ? (
          <div className="columns-1 gap-5 md:columns-2 lg:columns-3 lg:gap-6">
            {quotes.map((item, index) => (
              <article
                className={`mb-5 break-inside-avoid rounded-sm border border-[#e4e3dc] p-6 sm:p-7 lg:mb-6 lg:p-8 ${paperTones[index % paperTones.length]}`}
                key={`${item.attribution}-${index}`}
              >
                <span
                  aria-hidden="true"
                  className="block font-serif text-6xl leading-[0.7] text-[#9a9c90]"
                >
                  “
                </span>

                <blockquote className="mt-5">
                  <p className="font-serif text-xl leading-[1.55] tracking-[-0.015em] text-[#33342e] sm:text-2xl">
                    {item.quote}
                  </p>
                </blockquote>

                <footer className="mt-8 flex items-end justify-between gap-4 border-t border-[#d8d8cf] pt-4">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#4b4d46]">
                      {item.attribution}
                    </p>
                    {item.role ? (
                      <p className="mt-1.5 text-xs leading-5 text-[#77796f]">{item.role}</p>
                    ) : null}
                  </div>
                  <span
                    aria-hidden="true"
                    className="mb-1 h-2 w-2 shrink-0 rounded-full bg-[#9a9c90]"
                  />
                </footer>
              </article>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
