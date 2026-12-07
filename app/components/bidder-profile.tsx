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
          <p>Sign in to edit your bidder name, phone number, and email address.</p>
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
      <p className="card-intro">Keep your name, phone number, and email address up to date.</p>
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
      <EmailChangeForm user={user} />
    </section>
  );
}

function EmailChangeForm({ user }: { user: User }) {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<AuthNotice | null>(null);
  const visibleNotice = notice ?? (user.new_email ? {
    kind: "success" as const,
    text: `Email change pending for ${user.new_email}. Follow the confirmation link in your new inbox to finish. After confirmation, we’ll notify your previous email address of the change.`,
  } : null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || pending) return;
    setNotice(null);
    const newEmail = email.trim();
    if (newEmail.toLowerCase() === user.email?.toLowerCase()) {
      setNotice({ kind: "error", text: "Enter an email address different from your current email." });
      return;
    }
    setPending(true);
    try {
      const { data, error } = await supabase.auth.updateUser({ email: newEmail }, {
        emailRedirectTo: `${window.location.origin}/profile`,
      });
      if (error) {
        if (error.status === 0) {
          setNotice({ kind: "error", text: "We couldn’t connect. Check your connection and try again." });
          return;
        }
        const text = error.status === 429 || error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit"
          ? "Too many attempts. Please wait a few minutes before trying again."
          : error.code === "email_exists" || error.code === "user_already_exists"
            ? "An account already uses this email. Please choose another email address."
            : error.code === "email_address_invalid" || error.code === "email_address_not_authorized"
              ? "We couldn’t use this email address. Please check it and try another address."
              : "We couldn’t change your email. Please try again. If your session has expired, sign in again.";
        setNotice({ kind: "error", text });
        return;
      }
      setEmail("");
      setNotice({ kind: "success", text: data.user?.email?.toLowerCase() === newEmail.toLowerCase()
        ? "Your email address has been updated."
        : `Check your inbox at ${newEmail} for a confirmation link. Your current email stays in use until you confirm your new address. After confirmation, we’ll notify your previous email address of the change.` });
    } catch {
      setNotice({ kind: "error", text: "We couldn’t connect. Check your connection and try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="profile-email-section" aria-labelledby="change-email-title" aria-busy={pending}>
      <h2 id="change-email-title">Change email</h2>
      <p className="card-intro">Confirm your new email address using the link we send there. After confirmation, your previous email address will receive a notification showing your new address.</p>
      {visibleNotice && <p className={`notice notice-${visibleNotice.kind}`} role={visibleNotice.kind === "error" ? "alert" : "status"}>{visibleNotice.text}</p>}
      <form onSubmit={submit}>
        <fieldset disabled={pending || !supabase}>
          <label htmlFor="profile-email">New email address</label>
          <input id="profile-email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required maxLength={254} placeholder="you@example.com" value={email} onChange={event => { setEmail(event.target.value); setNotice(null); }} />
          <button type="submit" className="button button-full">{pending ? "Sending…" : "Change email"}<span aria-hidden="true">↗</span></button>
        </fieldset>
      </form>
    </section>
  );
}
