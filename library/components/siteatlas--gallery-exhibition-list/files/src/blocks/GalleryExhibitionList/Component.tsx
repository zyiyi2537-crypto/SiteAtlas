export type ExhibitionImage = {
  src: string;
  alt: string;
  kind?: 'image' | 'virtual';
};

export type ExhibitionStatus = 'ongoing' | 'upcoming' | 'closed';

export type GalleryExhibition = {
  title: string;
  venue?: string;
  dateLabel: string;
  status?: ExhibitionStatus;
  href?: string;
  image?: ExhibitionImage;
};

export type GalleryExhibitionListProps = {
  heading: string;
  description?: string;
  exhibitions: GalleryExhibition[];
  virtualLabel: string;
};

const statusText: Record<ExhibitionStatus, string> = {
  ongoing: '展出中',
  upcoming: '即将开幕',
  closed: '已闭幕',
};

const statusStyle: Record<ExhibitionStatus, string> = {
  ongoing: 'bg-[#e8eee7] text-[#49634d] ring-[#d6e2d4]',
  upcoming: 'bg-[#f1ece2] text-[#806742] ring-[#e8deca]',
  closed: 'bg-[#efedeb] text-[#77716d] ring-[#e4e1de]',
};

export default function GalleryExhibitionList({
  heading,
  description,
  exhibitions,
  virtualLabel,
}: GalleryExhibitionListProps) {
  return (
    <section
      aria-label={heading}
      className="bg-[#faf9f6] px-5 py-14 text-[#262622] sm:px-8 sm:py-20 lg:px-12 lg:py-24"
    >
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 grid gap-5 border-b border-[#d9d7d0] pb-7 sm:mb-10 sm:grid-cols-[1fr_0.72fr] sm:items-end sm:gap-10 sm:pb-9">
          <div>
            <p className="mb-4 h-px w-16 bg-[#8b897f]" />
            <h2 className="font-serif text-4xl leading-[1.05] tracking-[-0.035em] sm:text-5xl lg:text-6xl">
              {heading}
            </h2>
          </div>
          {description ? (
            <p className="max-w-lg text-sm leading-7 text-[#77766e] sm:justify-self-end sm:text-base">
              {description}
            </p>
          ) : null}
        </header>

        {exhibitions.length > 0 ? (
          <ol className="divide-y divide-[#d9d7d0] border-b border-[#d9d7d0]">
            {exhibitions.map((exhibition, index) => {
              const details = (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                      <p className="font-mono text-xs tracking-[0.08em] text-[#77766e] sm:text-sm">
                        {exhibition.dateLabel}
                      </p>
                      {exhibition.status ? (
                        <span
                          className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-semibold tracking-[0.04em] ring-1 ring-inset sm:text-[11px] ${statusStyle[exhibition.status]}`}
                        >
                          {statusText[exhibition.status]}
                        </span>
                      ) : null}
                    </div>

                    <h3 className="max-w-3xl font-serif text-2xl leading-tight tracking-[-0.025em] sm:text-3xl lg:text-4xl">
                      {exhibition.title}
                    </h3>

                    {exhibition.venue ? (
                      <p className="mt-3 text-sm leading-6 text-[#77766e]">{exhibition.venue}</p>
                    ) : null}
                  </div>

                  {exhibition.image?.src ? (
                    <div className="relative hidden h-24 w-32 shrink-0 overflow-hidden rounded-sm bg-[#e8e5df] sm:block lg:h-28 lg:w-40">
                      <img
                        alt={exhibition.image.alt}
                        className="h-full w-full object-cover"
                        src={exhibition.image.src}
                      />
                      {exhibition.image.kind === 'virtual' ? (
                        <span className="absolute bottom-2 left-2 rounded-full bg-[#242420]/80 px-2 py-1 text-[10px] font-medium text-white">
                          {virtualLabel}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div
                      aria-hidden="true"
                      className="relative hidden h-24 w-32 shrink-0 overflow-hidden rounded-sm bg-[linear-gradient(145deg,#dedbd3,#b8b6aa_52%,#888a80)] sm:block lg:h-28 lg:w-40"
                    >
                      <span className="absolute -right-5 -top-7 h-24 w-24 rounded-full border border-white/35" />
                      <span className="absolute bottom-0 left-0 h-1/2 w-full bg-gradient-to-t from-[#33362f]/20 to-transparent" />
                    </div>
                  )}

                  {exhibition.href ? (
                    <span
                      aria-hidden="true"
                      className="ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#d6d3ca] text-lg text-[#52524c] transition-colors group-hover:border-[#5c6057] group-hover:bg-[#5c6057] group-hover:text-white"
                    >
                      ↗
                    </span>
                  ) : null}
                </>
              );

              return (
                <li className="group" key={`${exhibition.title}-${index}`}>
                  {exhibition.href ? (
                    <a
                      className="flex min-h-32 items-center gap-4 py-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#74776d] sm:gap-6 sm:py-7 lg:gap-8"
                      href={exhibition.href}
                    >
                      {details}
                    </a>
                  ) : (
                    <div className="flex min-h-32 items-center gap-4 py-6 sm:gap-6 sm:py-7 lg:gap-8">
                      {details}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>
    </section>
  );
}
