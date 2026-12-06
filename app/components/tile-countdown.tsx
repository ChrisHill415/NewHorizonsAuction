"use client";

// One shared auction clock for every catalog tile (the auction has a single
// start/end time), so 200 tiles don't each ask Supabase for the schedule.
import { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "@/supabase";

type AuctionWindow = {
  starts_at: string | null;
  ends_at: string | null;
  server_now: string;
  phase: "unconfigured" | "upcoming" | "open" | "closed";
  finalized_at: string | null;
};

type Clock = { win: AuctionWindow | null; serverNow: number };

const ClockContext = createContext<Clock>({ win: null, serverNow: 0 });

export function AuctionClockProvider({ children }: { children: React.ReactNode }) {
  const [win, setWin] = useState<AuctionWindow | null>(null);
  const [skew, setSkew] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const load = async () => {
      if (!supabase) return;
      const { data, error } = await supabase.rpc("get_auction_window");
      const w = !error ? (data?.[0] as AuctionWindow | undefined) : undefined;
      if (w) {
        setWin(w);
        setSkew(Date.parse(w.server_now) - Date.now());
      }
    };
    void load();
    const refresh = setInterval(load, 60_000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(refresh);
      clearInterval(tick);
    };
  }, []);

  return <ClockContext.Provider value={{ win, serverNow: now + skew }}>{children}</ClockContext.Provider>;
}

function parts(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return [
    { value: Math.floor(t / 86400), label: "Day" },
    { value: Math.floor((t % 86400) / 3600), label: "Hours" },
    { value: Math.floor((t % 3600) / 60), label: "Minutes" },
    { value: t % 60, label: "Seconds" },
  ];
}

/** "Starts On" / "Ends In" label plus the Day | Hours | Minutes | Seconds strip. */
export function TileCountdown() {
  const { win, serverNow } = useContext(ClockContext);
  const start = win?.starts_at ? Date.parse(win.starts_at) : null;
  const end = win?.ends_at ? Date.parse(win.ends_at) : null;

  let label = "Dates Coming Soon";
  let target: number | null = null;
  if (win && start && end && win.phase !== "unconfigured") {
    if (win.finalized_at || serverNow >= end) label = "Bidding Closed";
    else if (serverNow < start) { label = "Starts In"; target = start; }
    else { label = "Ends In"; target = end; }
  }

  return (
    <div className="w-full">
      <p className="mb-2 text-sm font-medium text-[#14213d]">{label}</p>
      <div className="grid grid-cols-4 divide-x divide-slate-300 bg-slate-100 py-2 tabular-nums">
        {parts(target ? target - serverNow : 0).map((p) => (
          <div key={p.label} className="flex flex-col items-center leading-tight">
            <span className="text-sm font-semibold text-[#14213d]">{target ? p.value : "–"}</span>
            <span className="text-[10px] uppercase tracking-wide text-slate-500">{p.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
