import type { Metadata } from "next";
import { BidderProfile } from "@/app/components/bidder-profile";

export const metadata: Metadata = { title: "My profile | New Horizons Auction" };

export default function ProfilePage() {
  return <BidderProfile />;
}
