export const INLINE_CONTEXT_PREFIX = "t3-context://v1/";
export const CONTEXT_ID_RE = /^[a-z0-9_-]{1,128}$/;

const INLINE_IMAGE_REF_PATTERN =
  /\[([^\[\]\r\n]+)\]\(t3-context:\/\/v1\/(image|file)\/([a-z0-9_-]{1,128})\)/g;

const INLINE_CONTEXT_URL_PATTERN =
  /^t3-context:\/\/v1\/(image|file)\/([a-z0-9_-]{1,128})$/i;

export type InlineContextKind = "image" | "file";

export interface InlineImageRef {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly contextId: string;
  readonly kind: InlineContextKind;
  readonly raw: string;
}

export type InlineImageSegment =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "image";
      readonly label: string;
      readonly contextId: string;
      readonly raw: string;
    };

export function toImageContextId(attachmentId: string): string {
  const sanitized = attachmentId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = sanitized || "attachment";
  return `image_${base}`.slice(0, 128);
}

export function sanitizeInlineImageLabel(name: string): string {
  const cleaned = name
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "image.png";
}

export function formatInlineImageRef(name: string, contextId: string): string {
  const safeLabel = sanitizeInlineImageLabel(name);
  const safeId = CONTEXT_ID_RE.test(contextId) ? contextId : toImageContextId(contextId);
  return `[${safeLabel}](t3-context://v1/image/${safeId})`;
}

export function parseInlineContextUrl(
  url: string,
): { readonly kind: InlineContextKind; readonly contextId: string } | null {
  const match = INLINE_CONTEXT_URL_PATTERN.exec(url.trim());
  if (!match) return null;
  const kind = match[1]!.toLowerCase() as InlineContextKind;
  const contextId = match[2]!.toLowerCase();
  return { kind, contextId };
}

export function parseInlineImageRefs(text: string): InlineImageRef[] {
  if (!text || !text.includes(INLINE_CONTEXT_PREFIX)) return [];
  const refs: InlineImageRef[] = [];
  INLINE_IMAGE_REF_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_IMAGE_REF_PATTERN.exec(text)) !== null) {
    const raw = match[0]!;
    refs.push({
      start: match.index,
      end: match.index + raw.length,
      label: match[1]!,
      kind: match[2] as InlineContextKind,
      contextId: match[3]!,
      raw,
    });
  }
  return refs;
}

export function removeInlineImageRefsForId(text: string, contextId: string): string {
  if (!text || !contextId || !text.includes(INLINE_CONTEXT_PREFIX)) return text;
  const refs = parseInlineImageRefs(text).filter((ref) => ref.contextId === contextId);
  if (refs.length === 0) return text;

  let result = text;
  // Process right-to-left so earlier indices stay valid.
  for (let i = refs.length - 1; i >= 0; i -= 1) {
    const ref = refs[i]!;
    let start = ref.start;
    let end = ref.end;

    const hasSpaceBefore = start > 0 && /[ \t]/.test(result[start - 1]!);
    const hasSpaceAfter = end < result.length && /[ \t]/.test(result[end]!);

    if (hasSpaceBefore && hasSpaceAfter) {
      // Collapse surrounding horizontal spaces into a single space.
      while (start > 0 && /[ \t]/.test(result[start - 1]!)) start -= 1;
      while (end < result.length && /[ \t]/.test(result[end]!)) end += 1;
      result = result.slice(0, start) + " " + result.slice(end);
    } else if (hasSpaceBefore) {
      // At end of text or before newline: drop leading horizontal whitespace.
      while (start > 0 && /[ \t]/.test(result[start - 1]!)) start -= 1;
      result = result.slice(0, start) + result.slice(end);
    } else if (hasSpaceAfter) {
      // At start of text or after newline: drop trailing horizontal whitespace.
      while (end < result.length && /[ \t]/.test(result[end]!)) end += 1;
      result = result.slice(0, start) + result.slice(end);
    } else {
      result = result.slice(0, start) + result.slice(end);
    }
  }

  return result;
}

export function extractRemainingImageContextIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const ref of parseInlineImageRefs(text)) {
    if (ref.kind === "image") ids.add(ref.contextId);
  }
  return ids;
}

export function splitTextWithInlineImageRefs(text: string): InlineImageSegment[] {
  if (!text) return [];
  const refs = parseInlineImageRefs(text).filter((ref) => ref.kind === "image");
  if (refs.length === 0) {
    return [{ kind: "text", text }];
  }

  const segments: InlineImageSegment[] = [];
  let cursor = 0;
  for (const ref of refs) {
    if (ref.start > cursor) {
      segments.push({ kind: "text", text: text.slice(cursor, ref.start) });
    }
    segments.push({
      kind: "image",
      label: ref.label,
      contextId: ref.contextId,
      raw: ref.raw,
    });
    cursor = ref.end;
  }
  if (cursor < text.length) {
    segments.push({ kind: "text", text: text.slice(cursor) });
  }
  return segments;
}
