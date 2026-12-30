// The "how to" videos shown in How to Bid (home page) and on the sign up page.
//
// TO ADD A VIDEO: paste its link between the quotes after "url".
//   YouTube:    "https://youtu.be/abc123XYZ_0"  (unlisted videos work)
//   Video file: "/videos/register.mp4"          (put the file in public/videos)
// Leave url as "" while a video isn't ready. It is listed as "coming soon".

export type HowToVideo = { id: string; title: string; url: string };

export const HOW_TO_VIDEOS: HowToVideo[] = [
  // SAMPLE clip, only here to prove videos play. Replace with the real link.
  { id: "register", title: "How to register", url: "/videos/sample.mp4" },
  { id: "sign-in", title: "How to sign in", url: "" },
  { id: "place-bid", title: "How to place a bid", url: "" },
  { id: "automatic-bidding", title: "How automatic bidding works", url: "" },
  { id: "reset-password", title: "How to reset your password", url: "" },
];

/** Which of the videos above also appear on the sign up page. */
export const SIGN_UP_VIDEO_IDS = ["register", "sign-in"];

export type VideoSource =
  | { kind: "youtube"; src: string }
  | { kind: "file"; src: string }
  | { kind: "link"; src: string };

/** Works out how to play a link. Returns null when there's no usable link yet. */
export function videoSource(url: string): VideoSource | null {
  const value = url.trim();
  if (!value) return null;
  if (/^\/(?!\/).+\.(mp4|webm)$/i.test(value)) return { kind: "file", src: value };

  let link: URL;
  try {
    link = new URL(value);
  } catch {
    return null;
  }
  if (link.protocol !== "https:") return null;

  const host = link.hostname.replace(/^(www|m)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = link.pathname.slice(1);
  else if (host === "youtube.com") {
    id = link.searchParams.get("v") ?? link.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] ?? null;
  }
  if (id && /^[\w-]{11}$/.test(id)) {
    return { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
  }
  if (/\.(mp4|webm)$/i.test(link.pathname)) return { kind: "file", src: link.href };
  // Anything else (Loom, Google Drive...) still works as a plain link.
  return { kind: "link", src: link.href };
}
