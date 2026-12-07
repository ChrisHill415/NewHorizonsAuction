// Catalog tile + the live data wrappers, shared by the Home and Auctions pages.
import Link from "next/link";
import { categoryLabel, firstPhoto, type Item } from "@/lib/catalog-data";
import { LiveBidInline, LivePricesProvider } from "./live-catalog-prices";
import { MyBidsProvider, MyMaxBidBadge } from "./my-max-bids";
import { AuctionClockProvider, TileCountdown } from "./tile-countdown";

/** Live prices, the bidder's own maximums, and one shared countdown clock. */
export function CatalogLive({
  itemIds,
  initial,
  children,
}: {
  itemIds: string[];
  initial: Record<string, number>;
  children: React.ReactNode;
}) {
  return (
    <LivePricesProvider itemIds={itemIds} initial={initial}>
      <MyBidsProvider>
        <AuctionClockProvider>{children}</AuctionClockProvider>
      </MyBidsProvider>
    </LivePricesProvider>
  );
}

export function ItemCard({ item }: { item: Item }) {
  const photoUrl = firstPhoto(item);

  return (
    <article className="flex flex-col bg-white text-center">
      <Link href={`/items/${item.id}`} className="block aspect-square w-full overflow-hidden bg-[#050505]">
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoUrl}
            alt={item.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 hover:scale-105"
          />
        ) : (
          <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-6xl font-black text-white/20">
            {item.title.charAt(0)}
          </span>
        )}
      </Link>

      <div className="flex flex-1 flex-col items-center gap-2 px-4 pb-5 pt-4">
        {item.category && (
          <p className="text-xs tracking-[0.15em] text-slate-500">{categoryLabel(item.category)}</p>
        )}
        <h2 className="text-base font-bold uppercase tracking-[0.12em] text-[#050505]">
          <Link href={`/items/${item.id}`} className="hover:underline">{item.title}</Link>
        </h2>

        <LiveBidInline itemId={item.id} minimumBid={Number(item.minimum_bid)} />
        {/* Only shows for a signed-in bidder who has bid on this item */}
        <MyMaxBidBadge itemId={item.id} />

        <div className="mt-auto w-full pt-2">
          <TileCountdown />
        </div>

        <Link
          href={`/items/${item.id}`}
          className="mt-3 bg-[#050505] px-6 py-2.5 text-xs font-semibold uppercase tracking-[0.2em] text-white! hover:bg-[#14213d]"
        >
          View &amp; Bid
        </Link>
      </div>
    </article>
  );
}

/** The black "Why?" band used at the bottom of the public pages. */
export function WhyBand() {
  return (
    <section className="bg-[#050505] px-6 py-16 text-center text-white">
      <h2 className="text-xs font-semibold uppercase tracking-[0.3em] text-[#80b9df]">Why?</h2>
      <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-slate-200">
        Each year thousands of children are victims of abuse. For over FIFTY years, New Horizons and the Audrey Grace House (non- profit 501©3) has provided services to “at-risk” youth and developed a reputation as the benchmark for offering quality, continuum-of-care treatment services for those kids with the highest level of need.
      </p>
      <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-slate-200">
        Services include residential care, foster homes, therapeutic group homes, family services, adoption programs and emergency shelter.
      </p>
      <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-slate-200">
        Thank you to every donor, bidder and person who helps us to make this one of the longest running horse industry charity auctions.      </p>
      <a
        href="https://www.newhorizonsinc.com/"
        target="_blank"
        rel="noopener noreferrer"
        className="mt-6 inline-block text-xs font-semibold uppercase tracking-[0.2em] text-white! underline"
      >
        Learn about New Horizons
      </a>
    </section>
  );
}
