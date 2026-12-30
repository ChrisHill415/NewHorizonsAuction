import Link from "next/link";
import { HowToPay } from "./how-to-pay";
import { HowToVideos } from "./how-to-videos";

const button =
  "inline-block bg-[#050505] px-8 py-3 text-xs font-semibold uppercase tracking-[0.2em] text-white! transition-colors hover:bg-[#14213d]";
const card = "border border-slate-200 p-6 shadow-sm sm:p-8";
const cardTitle = "text-center text-sm font-semibold uppercase tracking-[0.15em] text-[#050505]";
const body = "text-sm leading-relaxed text-slate-600";

/** The How to Bid section on the home page. Other pages link to /#how-to-bid. */
export function HowToBid() {
  return (
    <section id="how-to-bid" className="scroll-mt-6 px-6 py-20">
      <h2 className="text-center text-4xl font-light text-[#050505]">How to Bid</h2>
      <p className="mt-3 text-center text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
        Register | Bid | Pay if you win
      </p>

      <div className="mx-auto mt-10 max-w-5xl space-y-6">
        <div className="grid gap-6 md:grid-cols-2">
          <div className={card}>
            <h3 className={cardTitle}>1. Create an account</h3>
            <div className={`mt-4 space-y-3 ${body}`}>
              <p>
                Everyone needs an account to bid, even if you have bid in a past Audrey Grace Auction. Press{" "}
                <strong>Register</strong>, then enter your name, email address, and a password. We don&apos;t ask for a
                credit card.
              </p>
              <p>
                It takes a few minutes. We recommend registering before the auction opens so you are ready to bid. Watch
                your inbox for an email asking you to confirm your address.
              </p>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
              <Link href="/register" className={button}>Register</Link>
              <Link href="/login" className="text-sm font-semibold text-[#050505] underline">Sign in</Link>
            </div>
          </div>

          <div className={card}>
            <h3 className={cardTitle}>2. Place a bid</h3>
            <ol className={`mt-4 list-decimal space-y-3 pl-5 ${body}`}>
              <li>Sign in, then open the item you want.</li>
              <li>
                In the <strong>Maximum bid</strong> box, type the most you are willing to pay. The page shows the lowest
                amount you can enter.
              </li>
              <li>Press <strong>Place bid</strong>.</li>
              <li>
                See every item you&apos;ve bid on, and whether you are winning, under <strong>My bids</strong>.
              </li>
            </ol>
            <p className={`mt-3 ${body}`}>
              Prices update on their own, so you don&apos;t need to refresh the page. Every item closes at the same time,
              and the highest bid wins.
            </p>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className={card}>
            <h3 className={cardTitle}>3. Let the site bid for you</h3>
            <div className={`mt-4 space-y-3 ${body}`}>
              <p>
                This is called automatic bidding, or proxy bidding. You tell us your maximum once. We bid only as much as
                it takes to keep you in the lead, and <strong>never more than your maximum</strong>. Other bidders
                can&apos;t see your maximum.
              </p>
              <p>
                <strong>Example:</strong> an item starts at $100 and goes up by $10. You enter a maximum of $250, and the
                price shows $100. Someone else bids $150, so we raise your bid to $160 and you are still winning. If
                someone enters a maximum of $300, the price becomes $260 and you have been outbid.
              </p>
              <p>
                If two people enter the same maximum, the person who entered it first stays in the lead. If that happens to
                you, a message tells you the amount to beat.
              </p>
            </div>
          </div>

          <div className={card}>
            <h3 className={cardTitle}>4. If you are outbid</h3>
            <div className={`mt-4 space-y-3 ${body}`}>
              <p>
                We email you when someone passes your maximum. Use the link in the email to go straight back to the item,
                then enter a higher maximum if you would like to keep bidding.
              </p>
              <p>
                You won&apos;t get an email while your maximum is still winning. Emails can be delayed, so check{" "}
                <strong>My bids</strong> as the auction gets close to ending.
              </p>
              <p>If you win, we email you after the auction closes with how to pay.</p>
            </div>
          </div>
        </div>

        <HowToPay heading="5. If you win, how to pay" />

        <div id="videos" className={`scroll-mt-6 ${card}`}>
          <h3 className={`mb-6 ${cardTitle}`}>Watch how it works</h3>
          <HowToVideos />
        </div>
      </div>

      <div className="mt-12 text-center">
        <p className="text-lg text-slate-600">If you have any issues please contact us at:</p>
        <a
          href="mailto:Info@audreygraceauction.com"
          className="mt-4 inline-block text-lg font-semibold text-slate-700 underline [overflow-wrap:anywhere] hover:text-[#050505]"
        >
          Info@audreygraceauction.com
        </a>
      </div>
    </section>
  );
}
