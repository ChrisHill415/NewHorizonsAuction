"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from 'react';
import { requestApi } from '@/lib/client-api';
import { AuctionWordmark } from "./auction-wordmark";
import { useBidderAuth } from "./bidder-auth-provider";

export function SiteHeader() {
  const { user, loading, loggingOut, logout } = useBidderAuth();
  const pathname = usePathname();
  const [adminAccount, setAdminAccount] = useState<typeof user>(null);
  useEffect(() => {
    if (!user || loading) return;
    let active = true;
    void requestApi<{ isAdmin: boolean }>('/api/account', { authenticated: true })
      .then(result => { if (active) setAdminAccount(result.isAdmin ? user : null); })
      .catch(() => { if (active) setAdminAccount(null); });
    return () => { active = false; };
  }, [user, loading, pathname]);
  const fullName = typeof user?.user_metadata.full_name === "string"
    ? user.user_metadata.full_name.trim()
    : "";
  const accountName = fullName || user?.email || "Bidder";
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="brand" aria-label="New Horizons Auction home">
          <AuctionWordmark />
        </Link>
        <nav aria-label="Account navigation">
          <Link href="/" className="nav-link" aria-current={pathname === "/" ? "page" : undefined}>Catalog</Link>
          {loading ? <span className="nav-status">Checking session…</span> : user ? (
            <>
              <Link href="/bids" className="nav-link" aria-current={pathname === '/bids' ? 'page' : undefined}>My bids</Link>
              {adminAccount === user && <Link href="/admin" className="nav-link" aria-current={pathname === '/admin' ? 'page' : undefined}>Manage auction</Link>}
              <span className="nav-identity" title={user.email}>
                <span className="nav-identity-label">Signed in as</span>
                <span className="nav-identity-name">{accountName}</span>
              </span>
              <button type="button" className="nav-link nav-button" onClick={logout} disabled={loggingOut}>{loggingOut ? "Signing out…" : "Log out"}</button>
            </>
          ) : (
            <><Link href="/login" className="nav-link" aria-current={pathname === "/login" ? "page" : undefined}>Sign in</Link><Link href="/register" className="nav-link" aria-current={pathname === "/register" ? "page" : undefined}>Register</Link></>
          )}
        </nav>
      </div>
    </header>
  );
}
