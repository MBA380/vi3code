import { useState, useRef, useEffect } from "react";
import { Play, Pause, X, LoaderCircle } from "lucide-react";
import { workspaceStore } from "../state/store";
import type { TurnItemAttachment } from "../protocol/types";
import { waveform } from "../protocol/voice";

export function Wave({
  levels,
  progress = 0,
}: {
  levels: number[];
  progress?: number;
}) {
  return (
    <span className="vi-wave" aria-hidden="true">
      {levels.map((v, i) => (
        <i
          key={i}
          style={{
            height: Math.max(2, Math.round(v * 24)),
            opacity: i < progress * levels.length ? 0.38 : 1,
          }}
        />
      ))}
    </span>
  );
}

export function AudioNote({
  file,
  remove,
}: {
  file: TurnItemAttachment & { dataUrl?: string };
  remove?: () => void;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState("");
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [time, setTime] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(40).fill(0));
  const { id, name, mimeType, dataUrl, path } = file;
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    let started = false;
    async function load() {
      const url =
        dataUrl ??
        (path?.startsWith("data:audio/")
          ? path
          : id &&
            (await workspaceStore.getBackend()?.createAssetUrl({
              _tag: "attachment",
              attachmentId: id,
              fileName: name,
              mimeType,
              disposition: "inline",
            })));
      if (!url) throw Error("Missing attachment");
      const response = await fetch(url, { signal: abort.signal });
      if (!response.ok) throw Error("Could not load recording");
      const blob = await response.blob();
      if (abort.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
      const context = new OfflineAudioContext(1, 1, 16000);
      const buffer = await context.decodeAudioData(await blob.arrayBuffer());
      if (!abort.signal.aborted) {
        setLevels(waveform(buffer.getChannelData(0)));
        setSeconds(buffer.duration);
      }
    }
    const observer = new IntersectionObserver((entries) => {
      if (started || !entries.some((entry) => entry.isIntersecting)) return;
      started = true;
      void load().catch(() => {
        if (!abort.signal.aborted && !objectUrl) setError(true);
      });
    });
    observer.observe(ref.current!.parentElement!);
    return () => {
      observer.disconnect();
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, name, mimeType, path, dataUrl]);
  const shown = Math.floor(playing ? time : seconds);
  return (
    <span
      className={"vi-note" + (remove ? " vi-note-draft" : "")}
      onClick={(e) => e.stopPropagation()}
    >
      <audio
        ref={ref}
        src={src || undefined}
        onLoadedMetadata={(e) => setSeconds(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setTime(0)}
        onError={() => setError(true)}
      />
      {error ? (
        <span>Audio unavailable</span>
      ) : (
        <>
          <button
            type="button"
            aria-label={playing ? "Pause recording" : "Play recording"}
            disabled={!src}
            onClick={() => {
              const el = ref.current!;
              if (el.paused) void el.play().catch(() => setError(true));
              else el.pause();
            }}
          >
            {!src ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : playing ? (
              <Pause size={14} fill="currentColor" />
            ) : (
              <Play size={14} fill="currentColor" />
            )}
          </button>
          <span className="relative min-w-0 flex-1">
            <Wave levels={levels} progress={seconds ? time / seconds : 0} />
            <input
              type="range"
              className="absolute inset-0 w-full cursor-pointer opacity-0"
              aria-label="Seek recording"
              min={0}
              max={seconds}
              step=".01"
              value={time}
              onChange={(e) => {
                ref.current!.currentTime = e.currentTarget.valueAsNumber;
              }}
            />
          </span>
          <span>
            {Math.floor(shown / 60)}:{String(shown % 60).padStart(2, "0")}
          </span>
        </>
      )}
      {remove && (
        <button type="button" aria-label="Remove recording" onClick={remove}>
          <X size={15} />
        </button>
      )}
    </span>
  );
}
