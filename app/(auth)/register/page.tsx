import type { Metadata } from "next";
import { SIGN_UP_VIDEO_IDS } from "@/lib/how-to-videos";
import { BidderAccount } from "../../components/bidder-account";
import { HowToVideos } from "../../components/how-to-videos";

export const metadata: Metadata = { title: "Register | New Horizons Auction" };

export default function RegisterPage() {
  return (
    <div className="account-column">
      <details className="account-videos">
        <summary>First time here? Watch how to register</summary>
        <div className="mt-4">
          <HowToVideos ids={SIGN_UP_VIDEO_IDS} columns={false} />
        </div>
      </details>
      <BidderAccount mode="register" />
    </div>
  );
}
