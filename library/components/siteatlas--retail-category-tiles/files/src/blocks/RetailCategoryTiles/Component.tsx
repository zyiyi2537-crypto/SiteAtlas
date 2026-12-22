import type { CSSProperties } from 'react';

export type CategoryTileImage = {
  src: string;
  alt: string;
  kind?: 'image' | 'virtual';
};

export type RetailCategoryTile = {
  name: string;
  note?: string;
  href?: string;
  image?: CategoryTileImage;
};

export type RetailCategoryTilesProps = {
  heading: string;
  description?: string;
  tiles: RetailCategoryTile[];
  virtualLabel: string;
};

const tileAccents = [
  'from-[#f4c18d] via-[#e8a477] to-[#b65e43]',
  'from-[#d8c7a1] via-[#bd996e] to-[#856346]',
  'from-[#efbdab] via-[#d88b71] to-[#a95d4d]',
  'from-[#d9d5a8] via-[#aab27d] to-[#64745b]',
  'from-[#c7d6d0] via-[#88aa9c] to-[#55766c]',
  'from-[#e3c9a8] via-[#d2a877] to-[#9f7151]',
  'from-[#edcf9d] via-[#dd9f68] to-[#b26b43]',
  'from-[#d8c1c8] via-[#b58c9b] to-[#815e70]',
];

export default function RetailCategoryTiles({
  heading,
  description,
  tiles,
  virtualLabel,
}: RetailCategoryTilesProps) {
  return (
    <section
      aria-label={heading}
      className="bg-[#fffaf3] px-5 py-14 text-[#382c24] sm:px-8 sm:py-20 lg:px-12 lg:py-24"
    >
      <div className="mx-auto max-w-7xl">
        <header className="mb-9 flex flex-col gap-5 border-b border-[#e8d9c9] pb-7 sm:mb-12 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
          <div className="max-w-2xl">
            <span aria-hidden="true" className="mb-4 block h-1 w-12 rounded-full bg-[#dc8752]" />
            <h2 className="text-3xl font-black tracking-[-0.045em] sm:text-4xl lg:text-5xl">
              {heading}
            </h2>
          </div>
          {description ? (
            <p className="max-w-md text-sm leading-6 text-[#76695f] sm:text-base sm:leading-7">
              {description}
            </p>
          ) : null}
        </header>

        {tiles.length > 0 ? (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 lg:gap-6">
            {tiles.map((tile, index) => {
              const accent = tileAccents[index % tileAccents.length];
              const hasImage = Boolean(tile.image?.src);
              const content = (
                <>
                  {hasImage ? (
                    <img
                      alt={tile.image?.alt ?? ''}
                      className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.035] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                      src={tile.image?.src}
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className={`absolute inset-0 bg-gradient-to-br ${accent}`}
                    >
                      <span className="absolute -right-12 -top-12 h-48 w-48 rounded-full border border-white/35" />
                      <span className="absolute -bottom-14 left-[14%] h-52 w-52 rounded-full bg-white/15 blur-2xl" />
                    </div>
                  )}

                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-[#271d18]/85 via-[#271d18]/12 to-transparent"
                  />

                  <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-5 sm:p-6 lg:p-7">
                    <div className="min-w-0">
                      <h3 className="text-2xl font-bold leading-tight tracking-[-0.035em] text-white sm:text-3xl">
                        {tile.name}
                      </h3>
                      {tile.note ? (
                        <p className="mt-2 max-w-[34ch] text-sm leading-5 text-white/85">
                          {tile.note}
                        </p>
                      ) : null}
                    </div>

                    {tile.href ? (
                      <span
                        aria-hidden="true"
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#fff8ed] text-xl text-[#4a3325] shadow-sm transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                      >
                        ↗
                      </span>
                    ) : null}
                  </div>

                  {tile.image?.kind === 'virtual' ? (
                    <span className="absolute left-4 top-4 rounded-full border border-white/55 bg-[#352b25]/70 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
                      {virtualLabel}
                    </span>
                  ) : null}
                </>
              );

              const tileStyle = {
                '--tile-index': index,
              } as CSSProperties;

              return (
                <li
                  className={index === 0 ? 'sm:col-span-2 lg:col-span-2' : ''}
                  key={`${tile.name}-${index}`}
                >
                  {tile.href ? (
                    <a
                      className="group relative block aspect-[1.16] overflow-hidden rounded-3xl bg-[#d9b18e] shadow-[0_16px_40px_-28px_rgba(65,43,29,0.6)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_22px_48px_-26px_rgba(65,43,29,0.65)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a34e2d] motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:aspect-[1.2] lg:aspect-[1.12]"
                      href={tile.href}
                      style={tileStyle}
                    >
                      {content}
                    </a>
                  ) : (
                    <div
                      className="group relative block aspect-[1.16] overflow-hidden rounded-3xl bg-[#d9b18e] shadow-[0_16px_40px_-28px_rgba(65,43,29,0.6)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_22px_48px_-26px_rgba(65,43,29,0.65)] motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:aspect-[1.2] lg:aspect-[1.12]"
                      style={tileStyle}
                    >
                      {content}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
