export type TerminalLinkKind = "url" | "file";

export interface TerminalLinkMatch {
  readonly kind: TerminalLinkKind;
  readonly text: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly url?: string;
  readonly path?: string;
  readonly line?: number;
  readonly column?: number;
}

const HTTP_URL_RE = /https?:\/\/[^\s"'<>`]+/g;
const FILE_URL_RE = /file:\/\/[^\s"'<>`]+/g;
// Matches:
//  - absolute paths: /foo/bar.ts, /foo/bar.ts:12, /foo/bar.ts:12:4, /foo/bar
//  - relative paths with slash: ./src/App.tsx:42:10, ../a/b.ts, src/components/Foo.tsx:10
//  - bare filenames with extension and line: App.tsx:42, index.ts:12:3
const FILE_PATH_RE =
  /(?:(?:\.\.?\/|\/)(?:[A-Za-z0-9_@.-]+\/)*[A-Za-z0-9_@.-]+|(?:[A-Za-z0-9_@.-]+\/)+[A-Za-z0-9_@.-]+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,10})(?::(\d+)(?::(\d+))?)?/g;

const ALWAYS_TRIM_TRAILING = new Set([".", ",", ";", ":", "!", "?"]);
const PAIR_CLOSERS: Readonly<Record<string, string>> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

function countChar(value: string, target: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === target) count++;
  }
  return count;
}

export function trimTrailingPunctuation(raw: string): string {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1]!;
    if (ALWAYS_TRIM_TRAILING.has(ch)) {
      end--;
      continue;
    }
    const opener = PAIR_CLOSERS[ch];
    if (opener) {
      const slice = raw.slice(0, end);
      if (countChar(slice, ch) > countChar(slice, opener)) {
        end--;
        continue;
      }
    }
    break;
  }
  return raw.slice(0, end);
}

function normalizePosixPath(input: string): string {
  const isAbs = input.startsWith("/");
  const parts = input.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!isAbs) {
        stack.push("..");
      }
    } else {
      stack.push(part);
    }
  }
  const joined = stack.join("/");
  return isAbs ? "/" + joined : joined || ".";
}

function resolveAgainstCwd(filePath: string, cwd?: string): string {
  if (!filePath) return filePath;
  if (filePath.startsWith("/")) return normalizePosixPath(filePath);
  if (!cwd) return normalizePosixPath(filePath);
  const base = cwd.replace(/\/+$/, "");
  return normalizePosixPath(`${base}/${filePath}`);
}

function parseLineAndColumn(rawPath: string): { path: string; line?: number; column?: number } {
  const match = rawPath.match(/^(.*?):(\d+)(?::(\d+))?$/);
  if (!match || !match[1]) {
    return { path: rawPath };
  }
  const line = Number.parseInt(match[2]!, 10);
  const column = match[3] ? Number.parseInt(match[3], 10) : undefined;
  return {
    path: match[1],
    ...(Number.isFinite(line) && line > 0 ? { line } : {}),
    ...(column !== undefined && Number.isFinite(column) && column > 0 ? { column } : {}),
  };
}

function parseFileUrl(rawUrl: string): { path: string; line?: number; column?: number } {
  let rest = rawUrl.replace(/^file:\/\/(?:localhost)?/i, "");
  rest = rest.split(/[?#]/, 1)[0] ?? "";
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // Keep raw path if percent-encoding is malformed.
  }
  return parseLineAndColumn(rest);
}

function overlaps(start: number, end: number, ranges: readonly { startIndex: number; endIndex: number }[]): boolean {
  for (const r of ranges) {
    if (start < r.endIndex && end > r.startIndex) return true;
  }
  return false;
}

function isPlausibleFilePath(rawMatch: string, pathPart: string, line?: number, prevChar?: string, nextChar?: string): boolean {
  // Reject matches glued to alphanumeric or URL scheme characters (e.g. `foo://bar/baz` or `user@host/path`).
  if (prevChar && /[A-Za-z0-9_]/.test(prevChar)) return false;
  if (prevChar === ":" || prevChar === "@") return false;
  if (nextChar && /[A-Za-z0-9_/-]/.test(nextChar)) return false;
  // Reject bare root slash or punctuation-only paths.
  if (!pathPart || pathPart === "/" || pathPart === "." || pathPart === "..") return false;
  // Reject standalone slashes like `a/b` with no extension and no line number when it looks like a short flag or ratio (`1/2`, `foo/bar`).
  const hasSlash = pathPart.includes("/");
  const hasExplicitRelative = pathPart.startsWith("./") || pathPart.startsWith("../");
  const isAbs = pathPart.startsWith("/");
  const lastSegment = pathPart.slice(pathPart.lastIndexOf("/") + 1);
  const hasExtension = /\.[A-Za-z0-9]{1,10}$/.test(lastSegment) && !/^\d+\.\d+$/.test(lastSegment);
  if (!hasSlash) {
    // Bare filename must have an extension AND a line number to avoid matching `node.js` prose or version strings.
    return hasExtension && line !== undefined;
  }
  if (/^\d+\/\d+$/.test(pathPart)) return false;
  // Reject `a/b/c` unless it has a file extension, line number, or explicit `./`, `../`, or `/` prefix with extension.
  if (!hasExtension && line === undefined) {
    if (isAbs) {
      // Require at least two segments for absolute extensionless paths (e.g. `/usr/bin/node`, `/abs/Makefile`).
      return pathPart.split("/").filter(Boolean).length >= 2;
    }
    if (hasExplicitRelative) {
      return rawMatch.length >= 4 && !/^\.\.?\/$/.test(rawMatch);
    }
    return false;
  }
  // Reject absolute single-segment tokens like `/api` unless they have an extension or line number.
  if (isAbs && pathPart.split("/").filter(Boolean).length < 2 && !hasExtension && line === undefined) {
    return false;
  }
  return true;
}

/**
 * Extracts clickable HTTP/HTTPS URLs, file:// URLs, and relative/absolute file paths
 * (with optional :line or :line:col) from a single terminal buffer line.
 */
export function extractTerminalLinks(lineText: string, cwd?: string): TerminalLinkMatch[] {
  if (!lineText) return [];
  const matches: TerminalLinkMatch[] = [];

  // 1. HTTP / HTTPS URLs
  HTTP_URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HTTP_URL_RE.exec(lineText)) !== null) {
    const cleaned = trimTrailingPunctuation(m[0]);
    if (!cleaned || /^https?:\/\/$/i.test(cleaned)) continue;
    matches.push({
      kind: "url",
      text: cleaned,
      startIndex: m.index,
      endIndex: m.index + cleaned.length,
      url: cleaned,
    });
  }

  // 2. file:// URLs
  FILE_URL_RE.lastIndex = 0;
  while ((m = FILE_URL_RE.exec(lineText)) !== null) {
    const cleaned = trimTrailingPunctuation(m[0]);
    if (!cleaned || /^file:\/\/$/i.test(cleaned)) continue;
    const startIndex = m.index;
    const endIndex = startIndex + cleaned.length;
    if (overlaps(startIndex, endIndex, matches)) continue;
    const parsed = parseFileUrl(cleaned);
    if (!parsed.path) continue;
    matches.push({
      kind: "file",
      text: cleaned,
      startIndex,
      endIndex,
      path: normalizePosixPath(parsed.path),
      ...(parsed.line !== undefined ? { line: parsed.line } : {}),
      ...(parsed.column !== undefined ? { column: parsed.column } : {}),
    });
  }

  // 3. Relative and absolute file paths (with optional :line or :line:col)
  FILE_PATH_RE.lastIndex = 0;
  while ((m = FILE_PATH_RE.exec(lineText)) !== null) {
    const raw = m[0];
    const cleaned = trimTrailingPunctuation(raw);
    if (!cleaned) continue;
    const startIndex = m.index;
    const endIndex = startIndex + cleaned.length;
    if (overlaps(startIndex, endIndex, matches)) continue;
    const prevChar = startIndex > 0 ? lineText[startIndex - 1] : undefined;
    const nextChar = endIndex < lineText.length ? lineText[endIndex] : undefined;
    const parsed = parseLineAndColumn(cleaned);
    if (!isPlausibleFilePath(cleaned, parsed.path, parsed.line, prevChar, nextChar)) continue;
    matches.push({
      kind: "file",
      text: cleaned,
      startIndex,
      endIndex,
      path: resolveAgainstCwd(parsed.path, cwd),
      ...(parsed.line !== undefined ? { line: parsed.line } : {}),
      ...(parsed.column !== undefined ? { column: parsed.column } : {}),
    });
  }

  matches.sort((a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex);
  return matches;
}
