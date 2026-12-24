import { useState, useRef, useEffect } from "react";
import { Play, Pause, X, LoaderCircle } from "lucide-react";
import { workspaceStore } from "../state/store";
import type { TurnItemAttachment } from "../protocol/types";
import { decodeDataUrlBytes, parseWavPcm, waveform } from "../protocol/voice";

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
  const [fallbackSrc, setFallbackSrc] = useState("");
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [time, setTime] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(40).fill(0.15));
  const { id, name, mimeType, dataUrl, path } = file;

  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    let started = false;
    setSrc("");
    setSeconds(0);
    setLevels(Array(40).fill(0.15));
    setError(false);
    setPlaying(false);
    setTime(0);
    setFallbackSrc("");

    async function decodeWaveformNonFatal(bytes: Uint8Array) {
      const parsed = parseWavPcm(bytes);
      if (parsed) {
        if (!abort.signal.aborted) {
          setLevels(waveform(parsed.samples));
          setSeconds(parsed.duration);
        }
        return;
      }
      try {
        const AudioCtx =
          window.OfflineAudioContext ??
          (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
            .webkitOfflineAudioContext;
        if (!AudioCtx) return;
        const context = new AudioCtx(1, 1, 16000);
        const copy = bytes.slice().buffer;
        const buffer = await context.decodeAudioData(copy);
        if (!abort.signal.aborted) {
          setLevels(waveform(buffer.getChannelData(0)));
          setSeconds(buffer.duration);
        }
      } catch {
        // Keep audio playable even if waveform decoding fails
      }
    }

    async function load() {
      const inlineData = dataUrl ?? (path?.startsWith("data:audio/") ? path : undefined);
      if (inlineData) {
        const decoded = decodeDataUrlBytes(inlineData);
        if (!decoded) throw Error("Invalid audio data");
        const blob = new Blob([decoded.bytes], {
          type: mimeType || decoded.mimeType || "audio/wav",
        });
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        // Use data URL directly as primary src (works under strict CSP / file:// / custom schemes)
        // with blob URL as backup
        setSrc(inlineData);
        setFallbackSrc(objectUrl);
        await decodeWaveformNonFatal(decoded.bytes);
        return;
      }

      const url =
        id &&
        (await workspaceStore.getBackend()?.createAssetUrl({
          _tag: "attachment",
          attachmentId: id,
          fileName: name,
          mimeType,
          disposition: "inline",
        }));
      if (!url) throw Error("Missing attachment");

      if (url.startsWith("data:")) {
        const decoded = decodeDataUrlBytes(url);
        if (!decoded) throw Error("Invalid attachment data");
        const blob = new Blob([decoded.bytes], {
          type: mimeType || decoded.mimeType || "audio/wav",
        });
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(url);
        setFallbackSrc(objectUrl);
        await decodeWaveformNonFatal(decoded.bytes);
        return;
      }

      // Immediately make the remote/local HTTP audio playable even before waveform extraction
      if (!abort.signal.aborted) setSrc(url);

      // Fetch bytes non-fatally to extract waveform bars (and offer blob fallback)
      try {
        const response = await fetch(url, { signal: abort.signal });
        if (!response.ok) return;
        const arrayBuf = await response.arrayBuffer();
        if (abort.signal.aborted) return;
        const bytes = new Uint8Array(arrayBuf);
        const blob = new Blob([bytes], {
          type: mimeType || response.headers.get("content-type") || "audio/wav",
        });
        objectUrl = URL.createObjectURL(blob);
        setFallbackSrc(objectUrl);
        await decodeWaveformNonFatal(bytes);
      } catch {
        // Keep streaming directly from <audio src={url}>
      }
    }

    const startLoad = () => {
      if (started) return;
      started = true;
      void load().catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    };

    if (dataUrl || path?.startsWith("data:audio/") || typeof IntersectionObserver === "undefined") {
      startLoad();
      return () => {
        abort.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    const host = ref.current?.parentElement;
    if (!host) {
      startLoad();
      return () => {
        abort.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        startLoad();
      }
    });
    observer.observe(host);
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
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setSeconds(d);
        }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setTime(0)}
        onError={(e) => {
          const current = e.currentTarget.getAttribute("src");
          if (!current) return;
          if (fallbackSrc && current !== fallbackSrc) {
            setSrc(fallbackSrc);
            setFallbackSrc("");
            return;
          }
          setError(true);
        }}
      />
      {error ? (
        <span className="pl-2 flex-1 truncate">Audio unavailable</span>
      ) : (
        <>
          <button
            type="button"
            className="vi-note-play"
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
              max={seconds || 1}
              step=".01"
              value={time}
              onChange={(e) => {
                if (ref.current) ref.current.currentTime = e.currentTarget.valueAsNumber;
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
