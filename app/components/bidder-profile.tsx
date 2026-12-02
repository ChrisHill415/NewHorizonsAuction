"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/supabase";
import { useBidderAuth, type AuthNotice } from "./bidder-auth-provider";

export function BidderProfile() {
  const { user, loading, sessionError } = useBidderAuth();

  return (
    <main className="auction-shell profile-shell">
      {loading ? <p role="status">Checking your session…</p> : user ? (
        <ProfileForm key={user.id} user={user} />
      ) : (
        <>
          <h1>My profile</h1>
          {sessionError && <p className="notice notice-error" role="alert">{sessionError}</p>}
          <p>Sign in to edit your bidder name and phone number.</p>
          <Link className="auction-button" href="/login?next=/profile">Sign in to edit your profile</Link>
        </>
      )}
    </main>
  );
}

function ProfileForm({ user }: { user: User }) {
  const [name, setName] = useState(typeof user.user_metadata.full_name === "string" ? user.user_metadata.full_name : "");
  const [phone, setPhone] = useState(typeof user.user_metadata.phone === "string" ? user.user_metadata.phone : "");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<AuthNotice | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || pending) return;
    setNotice(null);
    const fullName = name.trim();
    const phoneNumber = phone.trim();
    if (!fullName) {
      setNotice({ kind: "error", text: "Please enter your name." });
      return;
    }
    setPending(true);
    try {
      const { error } = await supabase.auth.updateUser({ data: { full_name: fullName, phone: phoneNumber } });
      if (error) {
        setNotice({ kind: "error", text: "We couldn’t save your profile. Please try again." });
        return;
      }
      setName(fullName);
      setPhone(phoneNumber);
      setNotice({ kind: "success", text: "Your profile has been updated." });
    } catch {
      setNotice({ kind: "error", text: "We couldn’t connect. Check your connection and try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="account-card" aria-labelledby="profile-title" aria-busy={pending}>
      <p className="eyebrow">YOUR BIDDER ACCOUNT</p>
      <h1 id="profile-title">My profile</h1>
      <p className="card-intro">Keep your name and phone number up to date.</p>
      <p className="account-email">{user.email}</p>
      {notice && <p className={`notice notice-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>{notice.text}</p>}
      <form onSubmit={submit}>
        <fieldset disabled={pending || !supabase}>
          <label htmlFor="profile-name">Full name</label>
          <input id="profile-name" name="name" type="text" autoComplete="name" required maxLength={200} value={name} onChange={event => { setName(event.target.value); setNotice(null); }} />
          <label htmlFor="profile-phone">Phone number (optional)</label>
          <input id="profile-phone" name="phone" type="tel" autoComplete="tel" maxLength={40} value={phone} onChange={event => { setPhone(event.target.value); setNotice(null); }} />
          <button type="submit" className="button button-full">{pending ? "Saving…" : "Save changes"}<span aria-hidden="true">↗</span></button>
        </fieldset>
      </form>
    </section>
  );
}
