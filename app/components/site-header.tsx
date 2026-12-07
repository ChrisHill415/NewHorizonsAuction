"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/supabase";
import { requestApi } from "@/lib/client-api";
import { AuctionWordmark } from "./auction-wordmark";
import { useBidderAuth } from "./bidder-auth-provider";

type AdminMembershipCheck = {
  user: User;
  status: "approved" | "not-approved" | "error";
};

const subscribeToHydration = () => () => {};
const getClientHydrationSnapshot = () => true;
const getServerHydrationSnapshot = () => false;

export function SiteHeader() {
  const { user, loading, loggingOut, logout } = useBidderAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [auctionAdmin, setAuctionAdmin] = useState<User | null>(null);
  useEffect(() => {
    if (!user || loading) return;
    let active = true;
    void requestApi<{ isAdmin: boolean }>('/api/account', { authenticated: true })
      .then(result => { if (active) setAuctionAdmin(result.isAdmin ? user : null); })
      .catch(() => { if (active) setAuctionAdmin(null); });
    return () => { active = false; };
  }, [user, loading, pathname]);
  const fullName = typeof user?.user_metadata.full_name === "string"
    ? user.user_metadata.full_name.trim()
    : "";
  const accountName = fullName || user?.email || "Bidder";
  const isHydrated = useSyncExternalStore(
    subscribeToHydration,
    getClientHydrationSnapshot,
    getServerHydrationSnapshot,
  );
  const [membershipCheck, setMembershipCheck] =
    useState<AdminMembershipCheck | null>(null);

  useEffect(() => {
    if (loading || !user || !supabase) return;
    const client: NonNullable<typeof supabase> = supabase;
    const verifiedUser = user;
    const verifiedUserId = user.id;

    let active = true;

    async function verifyMembership() {
      try {
        const { data, error } = await client
          .from("approved_admins")
          .select("user_id")
          .eq("user_id", verifiedUserId)
          .maybeSingle();

        if (!active) return;
        if (error) {
          console.error(
            "Could not verify approved-admin navigation access.",
            error,
          );
          setMembershipCheck({ user: verifiedUser, status: "error" });
          return;
        }
        setMembershipCheck({
          user: verifiedUser,
          status: data ? "approved" : "not-approved",
        });
      } catch (error) {
        if (!active) return;
        console.error("Approved-admin navigation check failed.", error);
        setMembershipCheck({ user: verifiedUser, status: "error" });
      }
    }

    void verifyMembership();
    return () => {
      active = false;
    };
  }, [loading, user]);

  const isVerifiedAdmin =
    user !== null &&
    membershipCheck?.user === user &&
    membershipCheck.status === "approved";

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="brand" aria-label="Audrey Grace Auction home">
          <AuctionWordmark />
        </Link>
        <nav aria-label="Account navigation">
          <Link
            href="/"
            className="nav-link"
            aria-current={pathname === "/" ? "page" : undefined}
          >
            Home
          </Link>
          <Link
            href="/about"
            className="nav-link"
            aria-current={pathname === "/about" ? "page" : undefined}
          >
            About the Auction
          </Link>
          <Link
            href="/auctions"
            className="nav-link"
            aria-current={
              pathname === "/auctions" || pathname.startsWith("/items/") ? "page" : undefined
            }
          >
            Auctions
          </Link>
          {!isHydrated || loading ? (
            <span className="nav-status">Checking session…</span>
          ) : user ? (
            <>
              <Link href="/bids" className="nav-link" aria-current={pathname === '/bids' ? 'page' : undefined}>My bids</Link>
              <Link href="/profile" className="nav-link" aria-current={pathname === '/profile' ? 'page' : undefined}>Profile</Link>
              {auctionAdmin === user && <Link href="/admin" className="nav-link" aria-current={pathname === '/admin' ? 'page' : undefined}>Manage auction</Link>}
              {isVerifiedAdmin && (
                <>
                  <Link
                    href="/admin/items"
                    className="nav-link"
                    aria-current={
                      pathname.startsWith("/admin/items") ? "page" : undefined
                    }
                  >
                    Manage items
                  </Link>
                  <Link
                    href="/admin/items/new"
                    className="nav-link"
                    aria-current={
                      pathname === "/admin/items/new" ? "page" : undefined
                    }
                  >
                    New item
                  </Link>
                  <Link
                    href="/admin/auction-settings"
                    className="nav-link"
                    aria-current={
                      pathname === "/admin/auction-settings" ? "page" : undefined
                    }
                  >
                    Auction settings
                  </Link>
                  <Link
                    href="/admin/auction-results"
                    className="nav-link"
                    aria-current={
                      pathname === "/admin/auction-results" ? "page" : undefined
                    }
                  >
                    Auction results
                  </Link>
                </>
              )}
              <span className="nav-identity" title={user.email}>
                <span className="nav-identity-label">Signed in as</span>
                <span className="nav-identity-name">{accountName}</span>
              </span>
              <button
                type="button"
                className="nav-link nav-button"
                onClick={async () => {
                  setMembershipCheck(null);
                  setAuctionAdmin(null);
                  await logout();

                  const result = await supabase?.auth.getSession();
                  if (
  (pathname === "/bids" || pathname === "/profile") &&
  !result?.data.session
) {
  router.replace("/login");
}
                }}
                 
                disabled={loggingOut}
              >
                {loggingOut ? "Signing out…" : "Log out"}
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="nav-link"
                aria-current={pathname === "/login" ? "page" : undefined}
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="nav-link"
                aria-current={pathname === "/register" ? "page" : undefined}
              >
                Register
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
