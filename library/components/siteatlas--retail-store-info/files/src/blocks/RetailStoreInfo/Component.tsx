export type RetailStore = {
  name: string;
  address: string;
  hours: string;
  phone?: string;
};

export type RetailStoreInfoProps = {
  heading: string;
  stores: RetailStore[];
  note?: string;
};

export default function RetailStoreInfo({
  heading,
  stores,
  note,
}: RetailStoreInfoProps) {
  return (
    <section
      aria-label={heading}
      className="bg-[#f7f2e9] px-5 py-14 text-[#332c26] sm:px-8 sm:py-20 lg:px-12 lg:py-24"
    >
      <div className="mx-auto max-w-7xl">
        <header className="mb-9 flex flex-col gap-6 sm:mb-12 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.22em] text-[#9a6440]">
              {stores.length > 0 ? `${String(stores.length).padStart(2, '0')}` : '—'}
            </p>
            <h2 className="max-w-3xl text-3xl font-bold leading-tight tracking-[-0.04em] sm:text-4xl lg:text-5xl">
              {heading}
            </h2>
          </div>

          {note ? (
            <p className="max-w-md border-l-2 border-[#cf9b6f] pl-4 text-sm leading-6 text-[#746b61] sm:text-base sm:leading-7">
              {note}
            </p>
          ) : null}
        </header>

        {stores.length > 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
            {stores.map((store, index) => (
              <li
                className="relative flex min-h-72 flex-col overflow-hidden rounded-2xl border border-[#e5dbce] bg-[#fffdf8] p-5 shadow-[0_16px_38px_-32px_rgba(55,43,32,0.45)] sm:p-6 lg:min-h-80 lg:p-7"
                key={`${store.name}-${index}`}
              >
                <div
                  aria-hidden="true"
                  className="absolute -right-8 -top-10 h-32 w-32 rounded-full border border-[#eadcc9] bg-[#f5eadb]/65"
                />

                <div className="relative flex items-start justify-between gap-4">
                  <h3 className="max-w-[18ch] text-xl font-bold leading-snug tracking-[-0.025em] sm:text-2xl">
                    {store.name}
                  </h3>
                  <span className="shrink-0 rounded-full bg-[#f1e2d0] px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-[#8a5939]">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </div>

                <div className="relative mt-7 border-y border-dashed border-[#e3d5c5] py-4">
                  <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#9b7250]">
                    {store.hours}
                  </p>
                  <p className="text-sm leading-6 text-[#5e554c]">{store.address}</p>
                </div>

                <div className="relative mt-auto flex items-end justify-between gap-3 pt-5">
                  {store.phone ? (
                    <a
                      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#dac5ad] px-4 text-sm font-semibold text-[#60452f] transition-colors hover:border-[#a85f37] hover:bg-[#fff7ec] hover:text-[#984c2a] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#a85f37]"
                      href={`tel:${store.phone.replace(/[^\d+]/g, '')}`}
                    >
                      <span aria-hidden="true" className="text-base">↗</span>
                      <span>{store.phone}</span>
                    </a>
                  ) : (
                    <span aria-hidden="true" className="h-11" />
                  )}

                  <span
                    aria-hidden="true"
                    className="mb-1 h-2.5 w-2.5 rounded-full bg-[#d78652] ring-4 ring-[#f7eee2]"
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
