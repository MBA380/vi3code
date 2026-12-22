import { useEffect, useRef, useState } from "react";
import { Maximize2 } from "lucide-react";
import type {
  McpAppReference,
  HtmlRenderReference,
} from "../protocol/types";
import { workspaceStore } from "../state/store";
import { Viewer } from "./RichMarkdown";
import { record } from "./htmlRenderRef";

export {
  extractHtmlRenderRef,
  extractMcpAppRef,
  extractToolOutputImages,
  type OutputImage,
} from "./htmlRenderRef";

export function McpAppCard({ app }: { app: McpAppReference }) {
  return (
    <RenderFrame
      app
      reference={{
        attachmentId: app.attachmentId,
        title: app.server + "." + app.tool,
        height: 480,
      }}
    />
  );
}
export function HtmlRenderCard({
  reference,
}: {
  reference: HtmlRenderReference;
}) {
  return <RenderFrame reference={reference} />;
}
function RenderFrame({
  app = false,
  reference,
}: {
  app?: boolean;
  reference: HtmlRenderReference;
}) {
  const { attachmentId, title, height, inlineHtml } = reference;
  const sandbox = app
    ? "allow-scripts allow-forms allow-popups"
    : "allow-scripts";
  const iframe = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>();
  const [full, setFull] = useState(false);
  const [size, setSize] = useState(
    Math.min(Math.max(height || 260, 100), 1200),
  );
  useEffect(() => {
    if (inlineHtml !== undefined) return;
    let active = true;
    setUrl(undefined);
    void workspaceStore
      .getBackend()
      ?.createAssetUrl(
        app
          ? {
              _tag: "attachment",
              attachmentId,
              renderIntent: "mcp-app",
              disposition: "inline",
            }
          : {
              _tag: "attachment",
              attachmentId,
              fileName: title + ".html",
              mimeType: "text/html",
              disposition: "inline",
            },
      )
      .then((value) => {
        if (active) setUrl(value);
      })
      .catch(() => {
        if (active) setUrl(null);
      });
    return () => {
      active = false;
    };
  }, [attachmentId, title, inlineHtml, app]);
  useEffect(() => {
    function resize(event: MessageEvent) {
      if (!iframe.current || event.source !== iframe.current.contentWindow)
        return;
      const data = record(event.data);
      const next =
        record(data.params).height ??
        (data.method === "ui/notifications/size-changed"
          ? data.height
          : undefined);
      if (typeof next === "number" && Number.isFinite(next) && next > 0)
        setSize(Math.max(100, Math.min(Math.ceil(next), 16000)));
    }
    window.addEventListener("message", resize);
    return () => window.removeEventListener("message", resize);
  }, []);
  const ready = inlineHtml !== undefined || !!url;
  const heights = reference.heights;
  const lastMeasurement = useRef("");
  useEffect(() => {
    const frame = iframe.current;
    if (!frame || !heights?.length) return;

    const measure = () => {
      const width = frame.clientWidth;
      const key = JSON.stringify([width, heights]);
      if (!width || lastMeasurement.current === key) return;
      lastMeasurement.current = key;
      const i = heights.findIndex(([w]) => w >= width);
      const high = i < 0 ? heights.length - 1 : i;
      const low = i <= 0 || heights[high][0] === width ? high : high - 1;
      setSize(
        Math.min(16000, Math.max(100, heights[low][1], heights[high][1])),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [ready, heights]);
  return (
    <section className="w-full overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-panel)]">
      <header className="flex items-center gap-3 px-3 py-2 border-b border-[var(--border)] text-xs">
        <strong className="truncate">{title}</strong>
        <button
          disabled={!ready}
          className="ml-auto flex items-center gap-1 text-[var(--text-secondary)]"
          onClick={() => setFull(true)}
        >
          <Maximize2 size={13} />
          Fullscreen
        </button>
      </header>
      {ready ? (
        <iframe
          ref={iframe}
          title={title}
          sandbox={sandbox}
          src={url ?? undefined}
          srcDoc={inlineHtml}
          width="100%"
          className="block w-full border-0 transition-[height] duration-200"
          style={{ width: "100%", height: size, border: 0 }}
        />
      ) : (
        <p className="p-3 text-xs">
          {url === null
            ? "Visualization unavailable"
            : "Loading visualization…"}
        </p>
      )}
      {full && (
        <Viewer title={title} close={() => setFull(false)}>
          <iframe
            title={title}
            sandbox={sandbox}
            src={url ?? undefined}
            srcDoc={inlineHtml}
            width="100%"
            className="block h-full w-full border-0"
            style={{ width: "100%", border: 0 }}
          />
        </Viewer>
      )}
    </section>
  );
}
