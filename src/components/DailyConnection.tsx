import { useEffect, useRef, useState } from "react";
import type { DailyCall, DailyNetworkStatsData } from "@daily-co/daily-js";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { withinReconnectGrace } from "@/lib/live-connection";
import {
  SAVER_RECEIVE,
  SAVER_SEND,
  STANDARD_RECEIVE,
  USAGE_POLL_MS,
  addUsage,
} from "@/lib/data-saver";

/** Data saver tweaks are a nicety: if one is refused, the class carries on exactly as before. */
async function tryQuietly(step: () => unknown) {
  try {
    await step();
  } catch (error) {
    console.debug("[data saver] skipped:", error);
  }
}

/** Switch the video we RECEIVE to its smallest size (or back to normal). Only ever called when something changed. */
async function setLowQualityVideo(instance: DailyCall, low: boolean) {
  if (low) {
    await tryQuietly(() => instance.setBandwidth(SAVER_SEND));
    await tryQuietly(() => instance.updateReceiveSettings(SAVER_RECEIVE));
  } else {
    await tryQuietly(() => instance.setBandwidth({ kbs: "NO_CAP" }));
    await tryQuietly(() => instance.updateReceiveSettings(STANDARD_RECEIVE));
  }
}

export function DailyConnection({ url, audioOnly, dataSaver = false, onLeave, onConnectionChange, onUsage, onWeakConnection }: {
  url: string; audioOnly: boolean; onLeave: () => void; onConnectionChange?: ((connected: boolean) => void) | undefined;
  /** The student's Data saver choice: camera starts off and everyone's video arrives at its smallest size. */
  dataSaver?: boolean;
  /** Running total of bytes used on this call, reported every few seconds (for the on-screen counter). */
  onUsage?: ((totalBytes: number) => void) | undefined;
  /** Called when the connection turns bad, so the page can offer Data saver. */
  onWeakConnection?: (() => void) | undefined;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const call = useRef<DailyCall | null>(null);
  const callbacks = useRef({ onLeave, onConnectionChange, onUsage, onWeakConnection });
  callbacks.current = { onLeave, onConnectionChange, onUsage, onWeakConnection };
  // Smaller video is wanted for Data saver AND while the class is "audio only" (pop quizzes hide the picture,
  // so there is no reason to keep downloading it at full size).
  const lowVideo = dataSaver || audioOnly;
  const lowVideoRef = useRef(lowVideo);
  lowVideoRef.current = lowVideo;
  const startedOff = useRef(dataSaver);
  startedOff.current = dataSaver;
  /** Whether smaller video is currently asked for — so a normal student never triggers any extra call. */
  const lowApplied = useRef(false);
  const retry = useRef<() => void>(() => {});
  const [status, setStatus] = useState("Connecting…");

  useEffect(() => {
    let disposed = false;
    let interruptedAt: number | null = null;
    let joining = false;
    let hasJoined = false;
    let fatal = false;
    let graceTimeout: ReturnType<typeof setTimeout> | undefined;
    let meter: ReturnType<typeof setInterval> | undefined;
    let usage = 0;
    const connection = (connected: boolean) => callbacks.current.onConnectionChange?.(connected);
    const interrupted = () => {
      if (disposed) return;
      if (interruptedAt === null) {
        interruptedAt = Date.now();
        graceTimeout = setTimeout(() => callbacks.current.onLeave(), 120_000);
      }
      setStatus(navigator.onLine ? "Reconnecting…" : "Offline · reconnecting…");
      connection(false);
    };
    const join = async () => {
      const instance = call.current;
      if (!instance || joining || disposed || !navigator.onLine) return;
      if (instance.meetingState() === "joined-meeting" && !fatal) return;
      joining = true;
      try {
        if (fatal && instance.meetingState() === "joined-meeting") await instance.leave();
        const parsed = new URL(url);
        const token = parsed.searchParams.get("t");
        parsed.searchParams.delete("t");
        await instance.join({ url: parsed.toString(), ...(token ? { token } : {}) });
      } catch { interrupted(); }
      finally { joining = false; }
    };
    retry.current = () => { if (interruptedAt !== null) { fatal = true; void join(); } };
    void import("@daily-co/daily-js").then(({ default: Daily }) => {
      if (disposed || !mount.current) return;
      const instance = Daily.createFrame(mount.current, {
        showLeaveButton: true,
        ...(startedOff.current ? { startVideoOff: true } : {}),
      });
      call.current = instance;
      const frame = instance.iframe();
      if (frame) { frame.className = "size-full border-0"; frame.title = "Live class"; }
      instance.on("joined-meeting", () => {
        if (disposed) return;
        hasJoined = true; fatal = false; interruptedAt = null;
        clearTimeout(graceTimeout);
        setStatus("Connected"); connection(true);
        // (Re)apply after every join — a rejoin after a drop starts from the room's defaults again.
        if (lowVideoRef.current) { lowApplied.current = true; void setLowQualityVideo(instance, true); }
        if (!meter && callbacks.current.onUsage) {
          meter = setInterval(() => { void (async () => {
            if (instance.meetingState() !== "joined-meeting") return;
            try {
              const latest = ((await instance.getNetworkStats()).stats as Partial<DailyNetworkStatsData>).latest;
              if (!latest) return;
              usage = addUsage(usage, latest.recvBitsPerSecond, latest.sendBitsPerSecond, USAGE_POLL_MS / 1000);
              callbacks.current.onUsage?.(usage);
            } catch { /* the counter is a nicety and must never disturb the class */ }
          })(); }, USAGE_POLL_MS);
        }
      });
      instance.on("network-quality-change", (event) => {
        if (event?.networkState === "bad") callbacks.current.onWeakConnection?.();
      });
      instance.on("network-connection", (event) => {
        if (event?.event === "interrupted") interrupted();
        if (event?.event === "connected" && event.type !== "signaling" && instance.meetingState() === "joined-meeting") {
          interruptedAt = null; fatal = false; setStatus("Connected"); connection(true);
          clearTimeout(graceTimeout);
        }
      });
      instance.on("error", () => { fatal = true; interrupted(); });
      instance.on("left-meeting", () => {
        if (disposed) return;
        connection(false);
        if (interruptedAt !== null || fatal || !navigator.onLine) { interrupted(); void join(); }
        else if (hasJoined) callbacks.current.onLeave();
      });
      void join();
    }).catch(interrupted);
    const offline = () => interrupted();
    const recover = () => { if (interruptedAt !== null) void join(); };
    const visible = () => { if (document.visibilityState === "visible") recover(); };
    window.addEventListener("offline", offline);
    window.addEventListener("online", recover);
    document.addEventListener("visibilitychange", visible);
    const timer = setInterval(() => {
      if (interruptedAt === null) return;
      if (!withinReconnectGrace(interruptedAt, Date.now())) return;
      void join();
    }, 3000);
    return () => {
      disposed = true; clearInterval(timer); clearTimeout(graceTimeout); clearInterval(meter);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", recover);
      document.removeEventListener("visibilitychange", visible);
      const instance = call.current; call.current = null;
      void instance?.destroy();
    };
  }, [url]);

  // The student flips Data saver (or a pop quiz starts/ends) while already in the call.
  useEffect(() => {
    const instance = call.current;
    if (!instance || instance.meetingState() !== "joined-meeting") return;
    if (lowVideo === lowApplied.current) return;
    lowApplied.current = lowVideo;
    void setLowQualityVideo(instance, lowVideo);
  }, [lowVideo]);
  // Turning Data saver on also switches the student's own camera off (they can turn it back on).
  useEffect(() => {
    const instance = call.current;
    if (dataSaver && instance && instance.meetingState() === "joined-meeting") void tryQuietly(() => instance.setLocalVideo(false));
  }, [dataSaver]);

  return <>
    <div ref={mount} className={audioOnly ? "pointer-events-none fixed size-px opacity-0" : "size-full"} />
    {status === "Connected" ? (
      // Collapses to a tiny dot once connected so it never covers the video or page controls.
      <div className="absolute bottom-2 left-2 z-20" role="status" title="Live class connected" aria-label="Live class connected">
        <span className="block size-2 rounded-full bg-success shadow" />
      </div>
    ) : (
      <div className="absolute bottom-2 left-2 z-20 flex max-w-[calc(100%-3rem)] items-center gap-1.5 rounded-full border border-border bg-card py-1 pl-2 pr-1 text-card-foreground shadow-md" role="status">
        <span className="pulse-dot size-1.5 shrink-0 rounded-full bg-warning" />
        <span className="truncate text-[11px] font-bold leading-none">{status}</span>
        <Button size="icon" variant="ghost" aria-label="Reconnect live class" title="Reconnect" onClick={() => retry.current()} className="size-5 min-h-0 shrink-0 rounded-full p-0"><RotateCw className="size-3" /></Button>
      </div>
    )}
  </>;
}