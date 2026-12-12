import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Maximize2, Minimize2, SignalLow, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DailyConnection } from "@/components/DailyConnection";
import { formatUsage } from "@/lib/data-saver";

// Starts as a small floating window so the class page stays usable; expand anytime.
// audioOnly keeps the room connected (tutor's voice) with the video hidden — used during pop quizzes.
// overlay renders on top of the video (e.g. the tutor's "student wants to join" notices).
// onDataSaverChange (students) adds a Data saver button and a running data counter to the header.
export function LiveRoom({ url, onLeave, leaveLabel = "Leave", startExpanded = false, audioOnly = false, overlay, onConnectionChange, dataSaver = false, onDataSaverChange, onWeakConnection }: { url: string; onLeave: () => void; leaveLabel?: string; startExpanded?: boolean; audioOnly?: boolean; overlay?: React.ReactNode; onConnectionChange?: (connected: boolean) => void; dataSaver?: boolean; onDataSaverChange?: (on: boolean) => void; onWeakConnection?: () => void }) {
  const [big, setBig] = useState(startExpanded);
  const [usage, setUsage] = useState(0);
  return (
    <div
      className={cn(
        "fixed z-50 flex flex-col overflow-hidden bg-foreground shadow-2xl",
        audioOnly ? "bottom-4 right-3 h-28 w-[min(380px,calc(100vw-1.5rem))] rounded-lg" : big ? "inset-0 h-dvh pb-[env(safe-area-inset-bottom)]" : "bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 h-[min(230px,40dvh)] w-[min(380px,calc(100vw-1.5rem))] rounded-2xl border-2 border-foreground",
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <span className="inline-flex items-center gap-2 text-sm font-bold text-background">
          <span className="pulse-dot size-2 rounded-full bg-primary" /> Live class
        </span>
        <div className="flex items-center gap-1">
          {onDataSaverChange && usage > 0 && (
            <span className="mr-1 text-[11px] font-bold tabular-nums text-background/80" title="Data used in this class so far (estimate)">≈{formatUsage(usage)}</span>
          )}
          {onDataSaverChange && (
            <Button
              size="sm"
              variant={dataSaver ? "default" : "secondary"}
              aria-pressed={dataSaver}
              onClick={() => onDataSaverChange(!dataSaver)}
              aria-label={dataSaver ? "Turn off data saver" : "Turn on data saver"}
              title={dataSaver ? "Data saver is on: smaller video, camera off" : "Turn on data saver to use less data"}
              className="h-11 min-w-11 rounded-full px-2 font-bold sm:h-7 sm:min-w-7"
            >
              <SignalLow className="size-4" /> {big && (dataSaver ? "Saver on" : "Data saver")}
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => setBig(!big)} className="h-11 min-w-11 rounded-full px-2 font-bold sm:h-7 sm:min-w-7" aria-label={big ? "Minimise" : "Expand"}>
            {big ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Button>
          <Button size="sm" variant="secondary" onClick={onLeave} aria-label={leaveLabel} className="h-11 min-w-11 rounded-full px-2 font-bold sm:h-7 sm:min-w-7">
            <X className="size-4" /> {big && leaveLabel}
          </Button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <DailyConnection url={url} audioOnly={audioOnly} dataSaver={dataSaver} onLeave={onLeave} onConnectionChange={onConnectionChange} onUsage={onDataSaverChange ? setUsage : undefined} onWeakConnection={onWeakConnection} />
        {overlay && <div className="absolute left-2 top-2 z-10 grid max-h-[80%] w-[min(320px,calc(100%-1rem))] gap-2 overflow-y-auto">{overlay}</div>}
      </div>
    </div>
  );
}
