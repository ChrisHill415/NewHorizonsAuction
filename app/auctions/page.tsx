import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { ITEM_CATEGORIES } from "@/item-categories";
import { categoryLabel, firstPhoto, getCurrentBids, getItems, type Item } from "@/lib/catalog-data";
import { CatalogLive, ItemCard, WhyBand } from "@/app/components/catalog-item-card";

type SearchParams = Promise<{ category?: string; sort?: string; page?: string }>;

const PER_PAGE = 12;

const SORTS = {
  newest: "Newest",
  "price-asc": "Price: low to high",
  "price-desc": "Price: high to low",
} as const;
type SortKey = keyof typeof SORTS;

// Keeps the chosen category, sort and page together in the address bar.
function catalogHref(category: string | undefined, sort: SortKey, page = 1) {
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (sort !== "newest") params.set("sort", sort);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/auctions?${query}#items` : "/auctions#items";
}

/* ---------- Banner: wordmark, then a strip of item photos ---------- */

function Banner({ photos }: { photos: { src: string; alt: string }[] }) {
  return (
    <section aria-label="Audrey Grace Auction">
      <div className="flex flex-col items-center bg-white px-6 py-14 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/audrey-grace-logo.png" alt="Audrey Grace Auction" className="h-auto w-full max-w-md invert" />
      </div>
      {photos.length > 0 && (
        <div className="grid grid-cols-3 gap-1 bg-[#050505]">
          {photos.map((photo) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={photo.src} src={photo.src} alt={photo.alt} className="aspect-[4/3] w-full object-cover" />
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------- Page numbers: 1 2 3 … Next, plus "12/70" ---------- */

function Pagination({
  page,
  pages,
  shownTo,
  total,
  category,
  sort,
}: {
  page: number;
  pages: number;
  shownTo: number;
  total: number;
  category?: string;
  sort: SortKey;
}) {
  if (pages <= 1) return null;
  const box = (active: boolean) =>
    `flex h-10 min-w-10 items-center justify-center border px-3 text-sm ${
      active ? "border-[#050505] bg-[#050505] text-white!" : "border-slate-300 bg-white text-[#050505] hover:border-[#050505]"
    }`;

  return (
    <nav aria-label="Pages" className="mt-10 flex flex-col items-center gap-3">
      <div className="flex flex-wrap justify-center gap-2">
        {page > 1 && <Link href={catalogHref(category, sort, page - 1)} className={box(false)}>Previous</Link>}
        {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
          <Link key={n} href={catalogHref(category, sort, n)} className={box(n === page)} aria-current={n === page ? "page" : undefined}>
            {n}
          </Link>
        ))}
        {page < pages && <Link href={catalogHref(category, sort, page + 1)} className={box(false)}>Next</Link>}
      </div>
      <p className="text-sm text-slate-500">{shownTo}/{total}</p>
    </nav>
  );
}

/* ---------- Catalog: category tabs, sort, grid, pages ---------- */

async function Catalog({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const [{ category, sort: rawSort, page: rawPage }, items, currentBids] = await Promise.all([
    searchParams,
    getItems(),
    getCurrentBids(),
  ]);
  const sort: SortKey = rawSort && rawSort in SORTS ? (rawSort as SortKey) : "newest";

  const bannerPhotos = items
    .map((item) => ({ src: firstPhoto(item), alt: item.title }))
    .filter((p): p is { src: string; alt: string } => Boolean(p.src))
    .slice(0, 3);

  const categories = Array.from(
    new Set<string>([
      ...ITEM_CATEGORIES,
      ...items.map((item) => item.category).filter((c): c is string => Boolean(c)),
    ]),
  );

  const priceOf = (item: Item) => currentBids.get(item.id) ?? Number(item.minimum_bid);
  const filtered = items
    .filter((item) => !category || item.category === category)
    .sort((a, b) => {
      if (sort === "price-asc") return priceOf(a) - priceOf(b);
      if (sort === "price-desc") return priceOf(b) - priceOf(a);
      return 0; // newest: already ordered by the database
    });

  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const page = Math.min(Math.max(1, Number.parseInt(rawPage ?? "1", 10) || 1), pages);
  const shown = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const shownTo = (page - 1) * PER_PAGE + shown.length;

  const tab = (active: boolean) =>
    `border-b-2 px-1 pb-2 text-xs font-semibold uppercase tracking-[0.18em] ${
      active ? "border-[#050505] text-[#050505]" : "border-transparent text-slate-500 hover:text-[#050505]"
    }`;

  return (
    <>
      <Banner photos={bannerPhotos} />

      <section id="items" className="scroll-mt-4 px-4 py-12 sm:px-8">
        <h1 className="mb-8 text-center text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
          Auction Items
        </h1>

        {items.length === 0 ? (
          <p className="border border-dashed border-slate-300 p-10 text-center text-slate-600">
            No items yet. Published items will show up here.
          </p>
        ) : (
          <>
            <nav aria-label="Browse by category" className="mb-6 flex flex-wrap justify-center gap-x-8 gap-y-3">
              <Link href={catalogHref(undefined, sort)} className={tab(!category)} aria-current={!category ? "page" : undefined}>
                All Items
              </Link>
              {categories.map((c) => (
                <Link key={c} href={catalogHref(c, sort)} className={tab(category === c)} aria-current={category === c ? "page" : undefined}>
                  {categoryLabel(c)}
                </Link>
              ))}
            </nav>

            <div className="mb-8 flex flex-col items-center justify-between gap-3 border-y border-slate-200 py-3 text-sm sm:flex-row">
              <p className="text-slate-600">
                Showing {filtered.length === 0 ? 0 : (page - 1) * PER_PAGE + 1}–{shownTo} of {filtered.length}{" "}
                {filtered.length === 1 ? "item" : "items"}
                {category ? ` in ${categoryLabel(category)}` : ""}
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <span className="text-slate-500">Sort:</span>
                {(Object.keys(SORTS) as SortKey[]).map((key) => (
                  <Link
                    key={key}
                    href={catalogHref(category, key)}
                    className={sort === key ? "font-semibold text-[#050505] underline" : "text-slate-600 hover:underline"}
                  >
                    {SORTS[key]}
                  </Link>
                ))}
              </div>
            </div>

            {shown.length === 0 ? (
              <p className="border border-dashed border-slate-300 p-10 text-center text-slate-600">
                No items in this category yet.{" "}
                <Link href={catalogHref(undefined, sort)} className="underline">See all items</Link>
              </p>
            ) : (
              <CatalogLive itemIds={shown.map((item) => item.id)} initial={Object.fromEntries(currentBids)}>
                <div className="grid grid-cols-1 gap-x-2 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
                  {shown.map((item) => (
                    <ItemCard key={item.id} item={item} />
                  ))}
                </div>
              </CatalogLive>
            )}

            <Pagination page={page} pages={pages} shownTo={shownTo} total={filtered.length} category={category} sort={sort} />
          </>
        )}
      </section>

      <WhyBand />
    </>
  );
}

function CatalogSkeleton() {
  return (
    <>
      <div className="h-64 animate-pulse bg-white" />
      <p role="status" className="px-8 pt-10 text-center text-slate-600">Loading auction items…</p>
      <div className="grid grid-cols-1 gap-2 p-8 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="aspect-[3/4] animate-pulse bg-white" />
        ))}
      </div>
    </>
  );
}

export default function AuctionsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto min-h-screen max-w-[1280px] bg-[#f5f5f5]">
      <Suspense fallback={<CatalogSkeleton />}>
        <Catalog searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
