"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "@/supabase";
import { useBidderAuth } from "../../components/bidder-auth-provider";
import { confirmItemDeletion } from "./deletion";

type ManagedItem = {
  id: string;
  title: string;
  description: string | null;
  retail_value: number | null;
  minimum_bid: number | null;
  bid_increment: number | null;
  donor_url: string | null;
  status: "draft" | "published";
  created_at: string;
};

type ApiResult = {
  items?: ManagedItem[];
  message?: string;
  deletionEnabled?: boolean;
  deletionMessage?: string;
};

function ItemSection({
  title,
  items,
  deletionEnabled,
  deletingItemId,
  onDelete,
}: {
  title: string;
  items: ManagedItem[];
  deletionEnabled: boolean;
  deletingItemId: string | null;
  onDelete: (item: ManagedItem) => void;
}) {
  return (
    <section className="mt-8" aria-labelledby={`${title.toLowerCase()}-heading`}>
      <h2
        className="font-serif text-2xl font-semibold text-stone-950"
        id={`${title.toLowerCase()}-heading`}
      >
        {title} <span className="text-base font-normal text-stone-600">({items.length})</span>
      </h2>
      {items.length === 0 ? (
        <div className="mt-3 rounded-lg border border-dashed border-stone-300 bg-white p-6 text-sm text-stone-700">
          {title === "Draft" ? (
            <>
              <p>No drafts yet. Drafts are private until you publish them.</p>
              <Link
                className="mt-3 inline-block font-semibold underline underline-offset-2"
                href="/admin/items/new"
              >
                Add an item
              </Link>
            </>
          ) : (
            <p>
              No published items yet. Publish a completed draft to add an item
              to the public catalog.
            </p>
          )}
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-stone-200 overflow-hidden rounded-lg border border-stone-200 bg-white">
          {items.map((item) => (
            <li
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
              key={item.id}
            >
              <div className="min-w-0">
                <h3 className="font-semibold text-stone-950">{item.title}</h3>
                <p className="mt-1 line-clamp-2 text-sm text-stone-600">
                  {item.description || "No description yet"}
                </p>
                <p className="mt-1 text-xs text-stone-500">
                  Added {new Date(item.created_at).toLocaleDateString()}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Link
                  className="inline-flex min-h-10 items-center justify-center rounded-lg border border-stone-400 px-4 py-2 text-sm font-semibold text-stone-900 hover:bg-stone-100"
                  href={`/admin/items/${encodeURIComponent(item.id)}`}
                >
                  Edit item
                </Link>
                {deletionEnabled &&
                  (item.status === "draft" || item.status === "published") && (
                    <button
                      className="inline-flex min-h-10 items-center justify-center rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-800 enabled:hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={deletingItemId !== null}
                      onClick={() => onDelete(item)}
                      type="button"
                    >
                      {deletingItemId === item.id ? "Deleting…" : "Delete"}
                    </button>
                  )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function AdminItemsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useBidderAuth();
  const [items, setItems] = useState<ManagedItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(true);
  const [deletionEnabled, setDeletionEnabled] = useState(false);
  const [deletionMessage, setDeletionMessage] = useState(
    "Item deletion is disabled until the live database dependencies are reviewed and the reviewed DELETE policy is enabled.",
  );
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [messageForUser, setMessageForUser] = useState<{
    userId: string;
    text: string;
  } | null>(null);
  const [verifiedAdminUserId, setVerifiedAdminUserId] = useState<string | null>(
    null,
  );
  const isAdmin = user !== null && verifiedAdminUserId === user.id;
  const hasMessageForCurrentUser =
    messageForUser?.userId === user?.id && messageForUser !== null;
  const loadingCurrentUserItems =
    Boolean(user && supabase) &&
    (loadingItems ||
      (verifiedAdminUserId !== user?.id && !hasMessageForCurrentUser));
  const message =
    !authLoading && !user
      ? "Sign in with an approved admin account to manage items."
      : user && !supabase
        ? "Supabase is not configured in this environment."
        : messageForUser && user && messageForUser.userId === user.id
          ? messageForUser.text
          : null;

  useEffect(() => {
    if (authLoading || !user || !supabase) return;

    const userId = user.id;
    let active = true;
    const client = supabase;

    async function loadItems() {
      try {
        const { data, error } = await client.auth.getSession();
        if (error || !data.session) {
          throw new Error("Your session has expired. Please sign in again.");
        }
        const response = await fetch("/api/admin/items?list=true", {
          headers: { Authorization: `Bearer ${data.session.access_token}` },
          cache: "no-store",
        });
        if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
          throw new Error(
            `The item list could not be loaded (HTTP ${response.status}). Try again, and contact support if the problem continues.`,
          );
        }
        let result: ApiResult;
        try {
          result = (await response.json()) as ApiResult;
        } catch {
          throw new Error("The item list response was unreadable. Try again.");
        }
        if (!response.ok) {
          if (response.status === 403) setVerifiedAdminUserId(null);
          throw new Error(
            result.message ?? "The item list could not be loaded.",
          );
        }
        if (!Array.isArray(result.items)) {
          throw new Error("The item list response was incomplete. Try again.");
        }
        if (!active) return;
        setVerifiedAdminUserId(userId);
        setItems(result.items);
        setDeletionEnabled(result.deletionEnabled === true);
        setDeletionMessage(
          result.deletionMessage ??
            "Item deletion is disabled until the live database dependencies are reviewed and the reviewed DELETE policy is enabled.",
        );
        setMessageForUser(null);
      } catch (error) {
        if (!active) return;
        setMessageForUser({
          userId,
          text:
            error instanceof Error
              ? error.message
              : "The item list could not be loaded.",
        });
      } finally {
        if (active) setLoadingItems(false);
      }
    }

    void loadItems();
    return () => {
      active = false;
    };
  }, [authLoading, user]);

  async function deleteItem(item: ManagedItem) {
    if (!deletionEnabled || !supabase || deletingItemId !== null) return;
    if (!confirmItemDeletion(item, (message) => window.confirm(message))) {
      return;
    }

    setDeletingItemId(item.id);
    setDeleteNotice(null);
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch(
        `/api/admin/items/${encodeURIComponent(item.id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${data.session.access_token}` },
          cache: "no-store",
        },
      );
      const result = (await response.json()) as ApiResult;
      if (!response.ok) {
        throw new Error(result.message ?? "The item could not be deleted.");
      }

      setItems((currentItems) =>
        currentItems.filter((currentItem) => currentItem.id !== item.id),
      );
      setDeleteNotice({
        kind: "success",
        text: result.message ?? "Item deleted successfully.",
      });
      router.refresh();
    } catch (error) {
      setDeleteNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "The item could not be deleted.",
      });
    } finally {
      setDeletingItemId(null);
    }
  }

  const drafts = items.filter((item) => item.status === "draft");
  const published = items.filter((item) => item.status === "published");

  return (
    <main className="min-h-screen bg-stone-50 px-4 py-10 font-sans text-stone-900 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-stone-600">
              New Horizons Auction
            </p>
            <h1 className="mt-2 font-serif text-3xl font-semibold text-stone-950 sm:text-4xl">
              Item management
            </h1>
            <p className="mt-2 text-stone-700">
              Drafts are private. Publishing a completed item makes it visible
              in the public auction catalog.
            </p>
          </div>
          {isAdmin && (
            <Link
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-stone-950 px-5 py-2.5 text-sm font-semibold !text-white hover:bg-stone-800"
              href="/admin/items/new"
            >
              Add new item
            </Link>
          )}
        </header>

        {(authLoading || loadingCurrentUserItems) && (
          <p className="mt-8 text-sm text-stone-700" role="status">
            Loading items…
          </p>
        )}
        {message && (
          <div className="mt-8 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
            <p role="alert">{message}</p>
            {!user && (
              <Link
                className="mt-2 inline-block font-semibold underline underline-offset-2"
                href="/login"
              >
                Sign in
              </Link>
            )}
            {user && (
              <button
                className="mt-3 inline-block font-semibold underline underline-offset-2"
                onClick={() => window.location.reload()}
                type="button"
              >
                Try again
              </button>
            )}
          </div>
        )}
        {!loadingCurrentUserItems && !authLoading && isAdmin && (
          <>
            {deleteNotice && (
              <p
                className={`mt-6 rounded-lg border p-4 text-sm ${
                  deleteNotice.kind === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
                role={deleteNotice.kind === "success" ? "status" : "alert"}
              >
                {deleteNotice.text}
              </p>
            )}
            {items.length > 0 && !deletionEnabled && (
              <p
                className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
                role="status"
              >
                {deletionMessage}
              </p>
            )}
            <ItemSection
              title="Draft"
              items={drafts}
              deletionEnabled={deletionEnabled}
              deletingItemId={deletingItemId}
              onDelete={deleteItem}
            />
            <ItemSection
              title="Published"
              items={published}
              deletionEnabled={deletionEnabled}
              deletingItemId={deletingItemId}
              onDelete={deleteItem}
            />
          </>
        )}
      </div>
    </main>
  );
}
