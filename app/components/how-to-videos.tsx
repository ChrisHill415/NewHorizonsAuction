import { HOW_TO_VIDEOS, videoSource, type HowToVideo, type VideoSource } from "@/lib/how-to-videos";

function Player({ title, source }: { title: string; source: VideoSource }) {
  const frame = "aspect-video w-full bg-[#050505]";
  if (source.kind === "youtube") {
    return (
      <iframe
        src={source.src}
        title={title}
        loading="lazy"
        allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        className={`${frame} border-0`}
      />
    );
  }
  if (source.kind === "file") {
    // playsInline keeps iPhones from jumping straight to full screen.
    // "#t=0.1" makes iPhones show the first frame instead of a blank box.
    return (
      <video controls playsInline preload="metadata" aria-label={title} className={frame}>
        <source src={`${source.src}#t=0.1`} />
      </video>
    );
  }
  return (
    <a href={source.src} target="_blank" rel="noopener noreferrer" className="inline-block py-2 text-sm font-semibold underline">
      Watch: {title}
    </a>
  );
}

/**
 * Plays every video that has a link and lists the rest as coming soon.
 * Links are added in lib/how-to-videos.ts.
 */
export function HowToVideos({ ids, columns = true }: { ids?: string[]; columns?: boolean }) {
  const videos = HOW_TO_VIDEOS.filter((video) => !ids || ids.includes(video.id));
  const ready: { video: HowToVideo; source: VideoSource }[] = [];
  const soon: HowToVideo[] = [];
  for (const video of videos) {
    const source = videoSource(video.url);
    if (source) ready.push({ video, source });
    else soon.push(video);
  }

  return (
    <div>
      {ready.length > 0 && (
        <div className={`grid gap-6 ${columns && ready.length > 1 ? "md:grid-cols-2" : "mx-auto max-w-2xl"}`}>
          {ready.map(({ video, source }) => (
            <figure key={video.id} className="m-0">
              <Player title={video.title} source={source} />
              <figcaption className="mt-2 text-sm font-semibold text-[#050505]">{video.title}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {soon.length > 0 && (
        <div className={`text-sm text-slate-600 ${ready.length > 0 ? "mt-6" : ""} ${columns ? "mx-auto max-w-2xl" : ""}`}>
          <p className="font-semibold text-[#050505]">Videos coming soon</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {soon.map((video) => (
              <li key={video.id}>{video.title}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
