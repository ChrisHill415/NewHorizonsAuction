import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { firstPhoto, getItems } from "@/lib/catalog-data";
import { WhyBand } from "@/app/components/catalog-item-card";
import { ABOUT_LETTER } from "./about-letter";

export const metadata = { title: "About the Auction | Audrey Grace Auction" };

// The letter text lives in ./about-letter.ts so it's easy to paste in
// Jane's wording without touching this layout.

// Turns **bold** into <strong>bold</strong>.
function withBold(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="text-[#050505]">{part.slice(2, -2)}</strong>
    ) : (
      part
    ),
  );
}

async function SidePhoto() {
  await connection();
  const photo = (await getItems()).map(firstPhoto).find(Boolean);
  if (!photo) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={photo} alt="An item from this year's auction" className="mt-8 aspect-[4/3] w-full object-cover" />;
}

export default function AboutPage() {
  return (
    <main className="mx-auto min-h-screen max-w-[1280px] bg-white">
      <div className="px-6 py-12 sm:px-12">
        <h1 className="text-4xl font-black uppercase tracking-wide text-[#050505] sm:text-5xl">About the Auction</h1>

        <div className="mt-12 grid gap-12 lg:grid-cols-[1.4fr_1fr]">
          {/* Letter-style text column (edit the words in about-letter.ts) */}
          <div className="space-y-5 text-[15px] leading-relaxed text-slate-700">
            {ABOUT_LETTER.map((paragraph, i) =>
              paragraph.startsWith("## ") ? (
                <h2 key={i} className="pt-4 text-lg font-bold uppercase tracking-wider text-[#050505]">
                  {paragraph.slice(3)}
                </h2>
              ) : (
                <p key={i}>{withBold(paragraph)}</p>
              ),
            )}
          </div>

          {/* Wordmark + photo column */}
          <aside>
            <div className="flex flex-col items-center border border-slate-200 px-6 py-12 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/audrey-grace-logo.png" alt="Audrey Grace Auction" className="h-auto w-full max-w-xs invert" />
            </div>
            <Suspense fallback={null}>
              <SidePhoto />
            </Suspense>
            <div className="mt-8 flex flex-col gap-3">
              <Link
                href="/auctions#items"
                className="bg-[#050505] px-8 py-3 text-center text-xs font-semibold uppercase tracking-[0.2em] text-white! hover:bg-[#14213d]"
              >
                Browse the Auction
              </Link>
              <a
                href="https://www.newhorizonsinc.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="border border-[#050505] px-8 py-3 text-center text-xs font-semibold uppercase tracking-[0.2em] text-[#050505]! hover:bg-slate-50"
              >
                Visit New Horizons
              </a>
            </div>
          </aside>
        </div>
      </div>

      <WhyBand />
    </main>
  );
}
