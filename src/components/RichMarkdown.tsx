import {
  createContext,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, Image as ImageIcon, Maximize2, X } from "lucide-react";
import { parseInlineContextUrl } from "../state/composerInlineImages";
import { workspaceStore } from "../state/store";
import { localMediaPath, mediaKind, normalizeLocalMediaPath } from "./workspaceMedia";

export interface LightboxImage {
  readonly src: string;
  readonly alt: string;
}

export function ImageLightbox({
  images,
  initialIndex = 0,
  close,
}: {
  images: readonly LightboxImage[];
  initialIndex?: number;
  close: () => void;
}) {
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, images.length - 1)),
  );
  const ref = useRef<HTMLDialogElement>(null);
  const current = images[index] ?? images[0];
  const hasMany = images.length > 1;
  const step = (delta: number) => {
    if (!hasMany) return;
    setIndex((prev) => (prev + delta + images.length) % images.length);
  };
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);
  if (!current) return null;
  const label = hasMany
    ? `${current.alt || "Image"} (${index + 1}/${images.length})`
    : current.alt || "Image";
  return createPortal(
    <dialog
      ref={ref}
      aria-label={label}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "ArrowLeft" || e.key === "h")) {
          e.preventDefault();
          step(-1);
        } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "ArrowRight" || e.key === "l")) {
          e.preventDefault();
          step(1);
        } else if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) close();
      }}
      className="m-auto w-[96vw] h-[94vh] rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-primary)] backdrop:bg-[var(--bg-app)]/85 p-0"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border)] text-sm shrink-0">
          <span className="truncate font-medium">{label}</span>
          <button
            type="button"
            className="ml-auto rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            aria-label="Close viewer"
            onClick={close}
          >
            <X size={18} />
          </button>
        </header>
        <div
          className="relative flex-1 min-h-0 overflow-auto grid place-items-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          {hasMany && (
            <button
              type="button"
              aria-label="Previous image"
              onClick={(e) => {
                e.stopPropagation();
                step(-1);
              }}
              className="absolute left-3 top-1/2 -translate-y-1/2 z-10 rounded-full border border-[var(--border)] bg-[var(--bg-elevated)]/90 p-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shadow cursor-pointer"
            >
              <ChevronLeft size={18} />
            </button>
          )}
          <img
            src={current.src}
            alt={current.alt}
            className="max-h-[82vh] max-w-[90vw] object-contain rounded-lg"
          />
          {hasMany && (
            <button
              type="button"
              aria-label="Next image"
              onClick={(e) => {
                e.stopPropagation();
                step(1);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 z-10 rounded-full border border-[var(--border)] bg-[var(--bg-elevated)]/90 p-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shadow cursor-pointer"
            >
              <ChevronRight size={18} />
            </button>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

export function Viewer({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.stopPropagation()}
      className="m-auto w-[96vw] h-[94vh] rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-primary)] backdrop:bg-[var(--bg-app)]/80"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-2 p-3 border-b border-[var(--border)] text-sm">
          <span className="truncate">{title}</span>
          <button className="ml-auto" aria-label="Close viewer" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <div className="flex-1 min-h-0 overflow-auto grid place-items-center">
          {children}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

function loadMermaid() {
  return import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      theme: "dark",
      securityLevel: "strict",
      suppressErrorRendering: true,
    });
    return mermaid;
  });
}
let engine: ReturnType<typeof loadMermaid> | undefined;
let diagramId = 0;
function Block({ code, language }: { code: string; language: string }) {
  const diagram = language.toLowerCase() === "mermaid";
  const [source, setSource] = useState(false),
    [wrap, setWrap] = useState(false),
    [copied, setCopied] = useState(false),
    [full, setFull] = useState(false);
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (!diagram) return;
    let active = true;
    setSvg(null);
    const timer = setTimeout(async () => {
      try {
        const mermaid = await (engine ??= loadMermaid());
        if (!active) return;
        const result = await mermaid.render("viDiagram" + ++diagramId, code);
        if (active)
          setSvg(
            "data:image/svg+xml;charset=utf-8," +
              encodeURIComponent(result.svg),
          );
      } catch {
        if (active) setSvg("");
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [code, diagram]);
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 1600);
      return () => clearTimeout(timer);
    }
  }, [copied]);
  const showCode = !diagram || source || !svg;
  const content = showCode ? (
    <pre
      style={{
        whiteSpace: wrap ? "pre-wrap" : "pre",
        overflowWrap: wrap ? "anywhere" : "normal",
        margin: 0,
        border: 0,
      }}
      className="w-full p-3 overflow-auto"
    >
      <code>{code}</code>
    </pre>
  ) : (
    <img
      className="w-full object-contain bg-[var(--bg-panel)] p-3"
      src={svg}
      alt="Mermaid diagram"
    />
  );
  return (
    <section className="my-3 overflow-hidden rounded-lg border border-[var(--border)]">
      <header className="flex flex-wrap items-center gap-3 px-3 py-2 text-[11px] font-mono bg-[var(--bg-sidebar)]/80 border-b border-[var(--border)] text-[var(--text-secondary)]">
        <span className="rounded bg-[var(--bg-elevated)] px-1.5 text-[var(--code-text)]">
          {language || "text"}
        </span>
        {diagram &&
          ["Diagram", "Source"].map((label, i) => (
            <button
              key={label}
              aria-pressed={source === !!i}
              className="aria-pressed:text-[var(--accent)]"
              onClick={() => setSource(!!i)}
            >
              {label}
            </button>
          ))}
        <span className="flex-1" />
        {showCode && (
          <button
            aria-pressed={wrap}
            className="aria-pressed:text-[var(--accent)]"
            onClick={() => setWrap(!wrap)}
          >
            Wrap
          </button>
        )}
        <button
          className="flex gap-1 items-center"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied(true);
            } catch {
              workspaceStore.pushToast("Copy failed", "error");
            }
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}{" "}
          {copied ? "Copied" : diagram ? "Copy Mermaid" : "Copy"}
        </button>
        {diagram && (
          <button title="Expand fullscreen" onClick={() => setFull(true)}>
            <Maximize2 size={14} />
          </button>
        )}
      </header>
      {content}
      {diagram && !source && !svg && (
        <div className="px-3 py-1 text-xs text-[var(--text-muted)]">
          {svg === null
            ? "Rendering diagram…"
            : "Waiting for valid Mermaid syntax"}
        </div>
      )}
      {full && (
        <Viewer title="Mermaid" close={() => setFull(false)}>
          {content}
        </Viewer>
      )}
    </section>
  );
}

function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
export function Media({
  threadId,
  src,
  alt = "",
  expanded = false,
}: {
  expanded?: boolean;
  threadId: string;
  src: string;
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);
  const direct = /^(https?:|data:)/i.test(src);
  const [asset, setAsset] = useState<string | null>();
  const [full, setFull] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (direct || !src) return;
    let active = true;
    setAsset(undefined);
    const path = normalizeLocalMediaPath(src);
    void workspaceStore
      .getBackend()
      ?.createAssetUrl({ _tag: "media-file", threadId, path })
      .then((url) => {
        if (active) setAsset(url);
      })
      .catch(() => {
        if (active) setAsset(null);
      });
    return () => {
      active = false;
    };
  }, [direct, threadId, src]);
  const url = direct ? src : asset;
  if (failed) return <span role="alert">Could not preview {alt || "media"}.</span>;
  if (!url)
    return (
      <span className="text-xs opacity-70">
        {alt || "Media"} · {asset === null ? "unavailable" : "loading…"}
      </span>
    );
  const kind = mediaKind(src);
  if (kind === "video")
    return (
      <video
        src={url}
        controls
        playsInline
        onError={() => setFailed(true)}
        className={expanded ? "w-full max-h-[85vh]" : "max-h-96 max-w-full rounded-lg border border-[var(--border)]"}
      />
    );
  if (kind === "audio")
    return <audio src={url} controls onError={() => setFailed(true)} />;
  if (expanded)
    return <img src={url} alt={alt} onError={() => setFailed(true)} className="max-h-[85vh] object-contain" />;
  return (
    <>
      <button
        className="cursor-zoom-in max-w-full"
        aria-label={"Expand " + (alt || "image")}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setFull(true);
        }}
      >
        <img
          src={url}
          alt={alt}
          className="max-h-96 rounded-lg border border-[var(--border)]"
        />
      </button>
      {full && (
        <Viewer title={alt || "Image"} close={() => setFull(false)}>
          <img src={url} alt={alt} className="max-h-[85vh] object-contain" />
        </Viewer>
      )}
    </>
  );
}

export function MediaLink({ threadId, href, children, className }: {
  threadId: string;
  href: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const title = normalizeLocalMediaPath(href).split("/").at(-1) || "Media";
  return (
    <>
      <a href={href} className={className} onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOpen(true);
      }}>
        {children}
      </a>
      {open && (
        <Viewer title={title} close={() => setOpen(false)}>
          <Media key={href} threadId={threadId} src={href} alt={title} expanded />
        </Viewer>
      )}
    </>
  );
}

const Context = createContext({ threadId: "", cwd: "" });
const components: Components = {
  table({ children }) {
    return (
      <div className="my-2 overflow-x-auto">
        <table>{children}</table>
      </div>
    );
  },
  pre({ node, children }) {
    const code = node?.children[0];
    if (code?.type !== "element") return <pre>{children}</pre>;
    const first = code.children[0];
    if (first && first.type !== "text") return <pre>{children}</pre>;
    const rawClass = code.properties?.className;
    const classes = Array.isArray(rawClass) ? rawClass.map(String) : [String(rawClass ?? "")];
    const langClass = classes.find((c) => c.startsWith("language-")) ?? "";
    const language = langClass.replace(/^language-/, "");
    const text = first?.type === "text" ? first.value.replace(/\n$/, "") : "";
    return <Block code={text} language={language} />;
  },
  img: function InlineMedia({ src, alt }) {
    const { threadId } = useContext(Context);
    return typeof src === "string" && src ? (
      <Media key={src} src={src} threadId={threadId} alt={alt} />
    ) : (
      alt
    );
  },
  a: function Link({ href = "", children }) {
    const { cwd, threadId } = useContext(Context);
    const inlineCtx = parseInlineContextUrl(href);
    if (inlineCtx?.kind === "image") {
      return (
        <span
          data-inline-image-ref={href}
          className="inline-flex items-center gap-1 align-baseline mx-0.5 px-1 py-0.25 rounded bg-[var(--bg-elevated)]/90 border border-[var(--border)]/70 text-[13.5px] font-medium text-[var(--text-primary)] select-none"
        >
          <ImageIcon size={12} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
          <span className="max-w-[200px] truncate">{children}</span>
        </span>
      );
    }
    const media = localMediaPath(href);
    if (media)
      return <MediaLink threadId={threadId} href={media}>{children}</MediaLink>;
    if (/^file:\/\/|^\//i.test(href)) {
      const path = decode(href.replace(/^file:\/\//i, "")).replace(
        /(:\d+(:\d+)?|#L\d+)$/,
        "",
      );
      const relative = cwd && path.startsWith(cwd + "/")
        ? path.slice(cwd.length + 1)
        : path;
      return (
        <span className="group/file">
          <a
            href={href}
            onClick={(e) => {
              e.preventDefault();
              workspaceStore.openFileInInspector(relative);
            }}
          >
            {children}
          </a>
          <button
            title="Open in external editor"
            className="ml-1 opacity-0 group-hover/file:opacity-100 focus:opacity-100"
            onClick={() =>
              void workspaceStore
                .getBackend()
                ?.openInEditor(path)
                .catch(() =>
                  workspaceStore.pushToast("Could not open editor", "error"),
                )
            }
          >
            <ExternalLink size={12} />
          </button>
        </span>
      );
    }
    return (
      <a
        href={href || undefined}
        onClick={(e) => {
          if (/^t3-thread:\/\//i.test(href)) {
            e.preventDefault();
            const id = href.split(/[?#]/)[0].split("/").filter(Boolean).at(-1);
            if (id) workspaceStore.openThread(decode(id), { focus: true });
          } else if (/^https?:\/\//i.test(href)) {
            e.preventDefault();
            if (e.ctrlKey || e.metaKey) {
              if (window.desktopBridge?.openExternal)
                void window.desktopBridge.openExternal(href);
              else window.open(href, "_blank", "noopener,noreferrer");
            } else workspaceStore.openBrowserUrl(href);
          }
        }}
      >
        {children}
      </a>
    );
  },
};
const REMARK_PLUGINS = [remarkGfm];
function markdownUrlTransform(url: string, key: string): string {
  return /^(file|t3-thread|t3-context):\/\//i.test(url) ||
    (key === "src" && /^data:(image|video|audio)\//i.test(url))
    ? url
    : defaultUrlTransform(url);
}

export const RichMarkdown = memo(function RichMarkdown({
  threadId,
  cwd,
  children,
}: {
  threadId: string;
  cwd: string;
  children: string;
}) {
  const contextValue = useMemo(() => ({ threadId, cwd }), [threadId, cwd]);
  return (
    <Context.Provider value={contextValue}>
      <div className="vi-prose min-w-0 break-words">
        <Markdown
          remarkPlugins={REMARK_PLUGINS}
          components={components}
          urlTransform={markdownUrlTransform}
        >
          {children}
        </Markdown>
      </div>
    </Context.Provider>
  );
});
