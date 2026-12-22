import type {
  DynamicToolTurnItem,
  HtmlRenderReference,
  McpAppReference,
} from "../protocol/types";

const UTF8_ENCODER = new TextEncoder();

export function record(value: unknown): Record<string, unknown> {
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
        (bytes -= UTF8_ENCODER.encode(value).length) < 0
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

const mcpAppRefCache = new WeakMap<DynamicToolTurnItem, McpAppReference | null>();

export function extractMcpAppRef(
  item: DynamicToolTurnItem,
): McpAppReference | null {
  if (mcpAppRefCache.has(item)) return mcpAppRefCache.get(item)!;
  const result = computeMcpAppRef(item);
  mcpAppRefCache.set(item, result);
  return result;
}

function computeMcpAppRef(item: DynamicToolTurnItem): McpAppReference | null {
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

export type OutputImage = {
  index: number;
  mimeType: string;
  inlineDataUrl?: string;
};

const toolOutputImagesCache = new WeakMap<
  DynamicToolTurnItem,
  ReadonlyArray<OutputImage>
>();

export function extractToolOutputImages(
  item: DynamicToolTurnItem,
): ReadonlyArray<OutputImage> {
  if (toolOutputImagesCache.has(item)) return toolOutputImagesCache.get(item)!;
  const images = computeToolOutputImages(item);
  toolOutputImagesCache.set(item, images);
  return images;
}

function computeToolOutputImages(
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

const htmlRenderRefCache = new WeakMap<
  DynamicToolTurnItem,
  HtmlRenderReference | null
>();

export function extractHtmlRenderRef(
  item: DynamicToolTurnItem,
): HtmlRenderReference | null {
  if (htmlRenderRefCache.has(item)) return htmlRenderRefCache.get(item)!;
  const result = computeHtmlRenderRef(item);
  htmlRenderRefCache.set(item, result);
  return result;
}

function computeHtmlRenderRef(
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
