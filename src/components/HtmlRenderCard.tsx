import { useEffect, useRef, useState } from "react";
import { Maximize2 } from "lucide-react";
import type {
  DynamicToolTurnItem,
  McpAppReference,
  HtmlRenderReference,
} from "../protocol/types";
import { workspaceStore } from "../state/store";
import { Viewer } from "./RichMarkdown";

function record(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function unwrap(output: unknown) {
  let failed = false,
    nodes = 128,
    bytes = 16384;
  function read(
    value: unknown,
    depth: number,
  ): Record<string, unknown> | undefined {
    if (depth > 4 || --nodes < 0) {
      failed = true;
      return;
    }
    if (typeof value === "string") {
      if (
        value.length > bytes ||
        (bytes -= new TextEncoder().encode(value).length) < 0
      ) {
        failed = true;
        return;
      }
      try {
        return read(JSON.parse(value), depth + 1);
      } catch {
        return;
      }
    }
    if (Array.isArray(value)) {
      if (value.length > 32) {
        failed = true;
        return;
      }
      let first;
      for (const block of value) {
        const text = block?.text;
        const nested = read(text?.text ?? text, depth + 1);
        first ??= nested;
      }
      return first;
    }
    if (!value || typeof value !== "object") return;
    const data = record(value);
    failed ||=
      data.isError === true ||
      data.is_error === true ||
      data.error != null ||
      data._tag === "OrchestratorMcpFailure";
    const marker = "\nCommand output:\n";
    const terminal =
      typeof data.output === "string" && data.output.includes(marker)
        ? data.output.slice(data.output.indexOf(marker) + marker.length)
        : undefined;
    const nested = data.structuredContent ?? data.content ?? terminal;
    return nested === undefined ? data : read(nested, depth + 1);
  }
  const result = read(output, 0);
  return failed ? undefined : result;
}

export function extractMcpAppRef(
  item: DynamicToolTurnItem,
): McpAppReference | null {
  if (
    !item.toolName ||
    !(item.toolName.includes(".") || item.toolName.startsWith("mcp__"))
  )
    return null;
  const { attachmentId, server, tool, resourceUri, prefersBorder } = record(
    unwrap(item.output)?.t3McpApp,
  );
  if (
    typeof attachmentId !== "string" ||
    !attachmentId.trim() ||
    typeof server !== "string" ||
    !server.trim() ||
    typeof tool !== "string" ||
    !tool.trim() ||
    typeof resourceUri !== "string" ||
    !resourceUri.startsWith("ui://")
  )
    return null;
  const part = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, "_");
  const prefix = server.startsWith("claude.ai ")
    ? part(server).replace(/_+/g, "_").replace(/^_|_$/g, "")
    : part(server);
  if (
    item.toolName !== server + "." + tool &&
    item.toolName !== "mcp__" + prefix + "__" + part(tool)
  )
    return null;
  return {
    attachmentId,
    server,
    tool,
    resourceUri,
    ...(typeof prefersBorder === "boolean" && { prefersBorder }),
  };
}

type OutputImage = { index: number; mimeType: string; inlineDataUrl?: string };
export function extractToolOutputImages(
  item: DynamicToolTurnItem,
): ReadonlyArray<OutputImage> {
  const images: OutputImage[] = [];
  if (item.outputOmitted || item.viewedImagePath) return images;
  const output = item.output;
  const content =
    output && typeof output === "object" ? record(output).content : undefined;
  const blocks = Array.isArray(output)
    ? output
    : Array.isArray(content)
      ? content
      : [output];
  for (const block of blocks) {
    if (block?.type !== "image") continue;
    const source =
      block.source && typeof block.source === "object"
        ? block.source
        : undefined;
    if (source && source.type !== "base64") continue;
    const mime = source ? source.media_type : block.mimeType;
    if (typeof mime !== "string" || !/^image\/(gif|jpeg|png|webp)$/i.test(mime))
      continue;
    const mimeType = mime.toLowerCase();
    const data = (source ?? block).data;
    images.push({
      index: images.length,
      mimeType,
      ...(typeof data === "string" && {
        inlineDataUrl: "data:" + mimeType + ";base64," + data,
      }),
    });
    if (images.length === 8) break;
  }
  return images;
}

export function extractHtmlRenderRef(
  item: DynamicToolTurnItem,
): HtmlRenderReference | null {
  if (!/^(?:execute|html_render|mcp.*html_render)$/.test(item.toolName ?? ""))
    return null;
  const output = unwrap(item.output);
  if (!output) return null;
  for (const data of [
    record(output.htmlRender),
    output,
    record(output.result),
  ]) {
    const { attachmentId, title, height, inlineHtml } = data;
    if (
      typeof inlineHtml !== "string" &&
      !(typeof attachmentId === "string" && attachmentId)
    )
      continue;
    const heights =
      Array.isArray(data.heights) && data.heights.length <= 24
        ? data.heights
            .filter(
              (pair): pair is [number, number] =>
                Array.isArray(pair) &&
                pair.length === 2 &&
                pair.every(Number.isFinite) &&
                Number.isInteger(pair[0]) &&
                pair[0] > 0 &&
                pair[0] <= 10000 &&
                pair[1] > 0,
            )
            .sort((a, b) => a[0] - b[0])
        : [];
    return {
      attachmentId: typeof attachmentId === "string" ? attachmentId : "",
      title: typeof title === "string" ? title : item.title || "Visualization",
      ...(heights.length && { heights }),
      height:
        typeof height === "number" && Number.isFinite(height) ? height : 260,
      inlineHtml: typeof inlineHtml === "string" ? inlineHtml : undefined,
    };
  }
  return null;
}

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
