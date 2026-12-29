import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import {
  firstPhoto,
  formatEasternLong,
  getAuctionWindow,
  getCatalogPrices,
  getCurrentBids,
  getItems,
} from "@/lib/catalog-data";
import { CatalogLive, ItemCard, WhyBand } from "@/app/components/catalog-item-card";
import { FundraisingProgress } from "@/app/components/fundraising-progress";
import { totalCurrentBids } from "@/lib/fundraising";

const button =
  "px-8 py-3 text-xs font-semibold uppercase tracking-[0.2em] transition-colors";

/* ---------- Hero: big photo background, headline, two buttons ---------- */

async function Hero() {
  await connection();
  const [items, win] = await Promise.all([getItems(), getAuctionWindow()]);
  const photo = items.map(firstPhoto).find(Boolean);

  let dates = "Auction dates coming soon";
  if (win?.starts_at && win.ends_at && win.phase !== "unconfigured") {
    if (win.phase === "closed" || win.finalized_at) dates = "Bidding has closed. Thank you!";
    else if (win.phase === "upcoming") dates = `Bidding opens ${formatEasternLong(win.starts_at)}`;
    else dates = `Bidding is open until ${formatEasternLong(win.ends_at)}`;
  }

  return <HeroView photo={photo} dates={dates} />;
}

function HeroView({ photo, dates }: { photo?: string; dates: string }) {
  return (
    <section className="relative isolate flex min-h-[520px] items-center justify-center overflow-hidden bg-[#050505] px-6 py-24 text-center text-white">
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt="" aria-hidden="true" className="absolute inset-0 -z-10 h-full w-full object-cover opacity-40" />
      )}
      <div className="max-w-3xl">
        <h1 className="text-4xl font-light leading-tight sm:text-6xl">
          A Legacy of Love!! <span className="font-semibold">| The Audrey Grace Auction</span>
        </h1>
        <p className="mt-4 text-base text-slate-200 sm:text-lg">Every penny raised goes directly to the charity.</p>
        <p className="mt-2 text-sm font-semibold uppercase tracking-[0.2em] text-[#80b9df]">{dates}</p>
        <div className="mt-10 flex flex-col justify-center gap-4 sm:flex-row">
          <Link
            href={`/auctions?category=${encodeURIComponent("Stallion breeding")}#items`}
            className={`${button} rounded-full bg-[#80b9df] text-[#050505]! hover:bg-white`}
          >
            View the Stallions
          </Link>
          <Link href="/auctions#items" className={`${button} rounded-full bg-white/20 text-white! hover:bg-white/40`}>
            View the Items
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ---------- Fundraising total ---------- */

async function Fundraising() {
  await connection();
  const prices = await getCatalogPrices();
  // No bar is better than a wrong $0 when prices can't be read.
  if (!prices) return null;
  return <FundraisingProgress initialTotal={totalCurrentBids(prices)} />;
}

/* ---------- Featured items: the newest three ---------- */

async function Featured() {
  await connection();
  const [items, currentBids] = await Promise.all([getItems(), getCurrentBids()]);
  const featured = items.slice(0, 3);
  if (featured.length === 0) return null;

  return (
    <section className="bg-[#f5f5f5] px-4 py-16 sm:px-8">
      <h2 className="mb-2 text-center text-3xl font-light text-[#050505]">Featured Items</h2>
      <p className="mb-10 text-center text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
        A few of this year&apos;s donations
      </p>
      <CatalogLive itemIds={featured.map((item) => item.id)} initial={Object.fromEntries(currentBids)}>
        <div className="grid grid-cols-1 gap-x-2 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
          {featured.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </div>
      </CatalogLive>
      <div className="mt-10 text-center">
        <Link href="/auctions#items" className={`${button} inline-block bg-[#050505] text-white! hover:bg-[#14213d]`}>
          See All Items
        </Link>
      </div>
    </section>
  );
}

/* ---------- Page ---------- */

export default function Home() {
  return (
    <main className="mx-auto min-h-screen max-w-[1280px] bg-white">
      <Suspense fallback={<HeroView dates="" />}>
        <Hero />
      </Suspense>

      {/* To hide the total from bidders, remove this block. */}
      <Suspense fallback={null}>
        <Fundraising />
      </Suspense>

      {/* Welcome */}
      <section className="px-6 py-20 text-center">
        <h2 className="text-3xl font-light text-[#050505] sm:text-4xl">Welcome to the new home of the Audrey Grace Auction</h2>
        <p className="mx-auto mt-6 max-w-2xl leading-relaxed text-slate-600">
          New Website – Same Bidding Experience!
          Celebrating 25 years of generosity from the horse industry to New Horizons 
          for the development of the Audrey Grace House, a 
          residential treatment center for children suffering from emotional, 
          behavioral, attachment, and relationship issues resulting from abuse 
          and neglect. 
        </p>
      </section>

      <Suspense fallback={<p role="status" className="py-16 text-center text-slate-600">Loading featured items…</p>}>
        <Featured />
      </Suspense>

      {/* How to bid */}
      <section className="px-6 py-20">
        <h2 className="text-center text-4xl font-light text-[#050505]">How to Bid</h2>
        <p className="mt-3 text-center text-xs font-semibold uppercase tracking-[0.3em] text-slate-400">
          Create an account | Bidding 101
        </p>
        <div className="mx-auto mt-10 grid max-w-5xl gap-6 md:grid-cols-2">
          <div className="border border-slate-200 p-8 shadow-sm">
            <h3 className="text-center text-sm font-semibold uppercase tracking-[0.15em] text-[#050505]">Create an Account</h3>
            <p className="mt-4 text-sm leading-relaxed text-slate-600">
              All users must register for a new account in order to bid in the Audrey Grace Auction. To do so click on the <strong>Register</strong> tab and set up a new account. This should not take more than a few minutes to do but we recommend you do this in advance of the auction for you are ready to bid.
            </p>
            <div className="mt-6 text-center">
              <Link href="/register" className={`${button} inline-block bg-[#050505] text-white! hover:bg-[#14213d]`}>
                Register
              </Link>
            </div>
          </div>
          <div className="border border-slate-200 p-8 shadow-sm">
            <h3 className="text-center text-sm font-semibold uppercase tracking-[0.15em] text-[#050505]">Bidding 101</h3>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
              <li>In order to bid on any item you must be logged in to your account. Do so under the <strong>Register</strong> page. </li>
              <li>
                Every item has a minimum starting bid as well as set bidding increments. In order to bid, once logged in simply enter your bid, and confirm the bid. Please be sure to refresh the browser often and each item have a refresh icon on the page so you can be sure you are seeing the most current bidding status. 
              </li>
              <li>This auction has proxy bidding enabled. This allows you to set a maximum you wish to pay for an item no have the system bid for you.  The system will bid only in the set increments if there is a valid registered bid placed against you. <strong>YOU WILL NOT PAY MORE FOR USING PROXY BIDDING.</strong> This simply allows you to avoid the stress of last minute bidding should you prefer.</li>
              <li>All auctions will automatically close.</li>
            </ul>
          </div>
        </div>

        {/* Contact for bidding problems */}
        <div className="mt-12 text-center">
          <p className="text-lg text-slate-600">If you have any issues please contact us at:</p>
          <a
            href="mailto:Info@audreygraceauction.com"
            className="mt-4 inline-block text-lg font-semibold text-slate-700 underline hover:text-[#050505]"
          >
            Info@audreygraceauction.com
          </a>
        </div>
      </section>

      <WhyBand />
    </main>
  );
}
