export interface UpdateInfo {
  readonly currentVersion: string;
  readonly latestVersion: string;
  readonly tagName: string;
  readonly name: string;
  readonly url: string;
  readonly publishedAt: string | null;
  readonly notes: string;
}

export type UpdateCheckResult =
  | { readonly status: "available"; readonly update: UpdateInfo }
  | { readonly status: "up-to-date"; readonly currentVersion: string; readonly latestVersion: string | null }
  | { readonly status: "error"; readonly message: string };

interface CachedCheck {
  readonly checkedAt: number;
  readonly currentVersion: string;
  readonly repo?: string;
  readonly result: UpdateCheckResult;
}

export const DEFAULT_UPDATE_REPO = "MBA380/vi3code";
export const UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

const CACHE_KEY = "vi3code:update-check:v1";
const DISMISSED_KEY = "vi3code:update-dismissed:v1";
const ENABLED_KEY = "vi3code:update-check-enabled:v1";

export function getAppVersion(): string {
  const raw = import.meta.env.VI3_VERSION;
  return typeof raw === "string" && raw.trim() ? normalizeVersion(raw) : "0.1.0";
}

export function getUpdateRepo(): string {
  const raw = import.meta.env.VI3_REPO;
  return typeof raw === "string" && raw.trim() ? raw.trim() : DEFAULT_UPDATE_REPO;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, "");
}

interface ParsedSemver {
  readonly core: readonly [number, number, number];
  readonly prerelease: readonly string[];
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = normalizeVersion(raw).split("+")[0] ?? "";
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2] ?? "0");
  const patch = Number(match[3] ?? "0");
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) return null;
  let prerelease: string[] = [];
  if (match[4] !== undefined) {
    prerelease = match[4].split(".");
    if (prerelease.some((id) => id.length === 0)) return null;
  }
  return { core: [major, minor, patch], prerelease };
}

/**
 * Returns > 0 if `a > b`, < 0 if `a < b`, or 0 if equal (or unparseable).
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  for (let i = 0; i < 3; i += 1) {
    const diff = pa.core[i] - pb.core[i];
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }

  // A release without prerelease identifiers has higher precedence than a prerelease.
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    const na = /^\d+$/.test(ia) ? Number(ia) : null;
    const nb = /^\d+$/.test(ib) ? Number(ib) : null;
    if (na !== null && nb !== null) return na > nb ? 1 : -1;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return ia > ib ? 1 : -1;
  }
  return 0;
}

export function extractReleaseSummary(body: string | null | undefined): string {
  if (!body) return "";
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine
      .trim()
      .replace(/^#+\s*/, "")
      .replace(/^[-*]\s+/, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .trim();
    if (!line || /^what'?s changed$/i.test(line) || /^full changelog/i.test(line)) continue;
    return line.length > 140 ? `${line.slice(0, 137)}...` : line;
  }
  return "";
}

export function parseReleasePayload(
  payload: unknown,
  currentVersion: string,
  repo = DEFAULT_UPDATE_REPO,
): UpdateCheckResult {
  if (!payload || typeof payload !== "object") {
    return { status: "error", message: "Invalid release response" };
  }
  const record = payload as Record<string, unknown>;
  if (record.draft === true || record.prerelease === true) {
    return { status: "up-to-date", currentVersion: normalizeVersion(currentVersion), latestVersion: null };
  }
  const tagName = typeof record.tag_name === "string" ? record.tag_name.trim() : "";
  if (!tagName) {
    return { status: "error", message: "Release response missing tag_name" };
  }

  const normalizedCurrent = normalizeVersion(currentVersion);
  const latestVersion = normalizeVersion(tagName);
  if (!parseSemver(latestVersion)) {
    return { status: "error", message: `Invalid release version tag: ${tagName}` };
  }
  if (compareSemver(latestVersion, normalizedCurrent) <= 0) {
    return { status: "up-to-date", currentVersion: normalizedCurrent, latestVersion };
  }

  const htmlUrl =
    typeof record.html_url === "string" && /^https:\/\/github\.com\//.test(record.html_url)
      ? record.html_url
      : `https://github.com/${repo}/releases/tag/${encodeURIComponent(tagName)}`;

  return {
    status: "available",
    update: {
      currentVersion: normalizedCurrent,
      latestVersion,
      tagName,
      name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : tagName,
      url: htmlUrl,
      publishedAt: typeof record.published_at === "string" ? record.published_at : null,
      notes: extractReleaseSummary(typeof record.body === "string" ? record.body : ""),
    },
  };
}

export function isUpdateCheckEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setUpdateCheckEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(enabled));
  } catch {
    // Storage may be unavailable or restricted.
  }
}

export function getDismissedUpdateVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export function dismissUpdateVersion(version: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, normalizeVersion(version));
  } catch {
    // Storage may be unavailable or restricted.
  }
}

export function clearDismissedUpdateVersion(): void {
  try {
    localStorage.removeItem(DISMISSED_KEY);
  } catch {
    // Storage may be unavailable or restricted.
  }
}

function readCachedCheck(currentVersion: string, repo: string, now: number): UpdateCheckResult | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedCheck;
    if (
      !parsed ||
      typeof parsed.checkedAt !== "number" ||
      parsed.currentVersion !== normalizeVersion(currentVersion) ||
      parsed.repo !== repo ||
      now < parsed.checkedAt ||
      now - parsed.checkedAt > UPDATE_CHECK_TTL_MS ||
      parsed.result?.status === "error"
    ) {
      return null;
    }
    return parsed.result;
  } catch {
    return null;
  }
}

function writeCachedCheck(currentVersion: string, repo: string, result: UpdateCheckResult, now: number): void {
  if (result.status === "error") return;
  try {
    const entry: CachedCheck = {
      checkedAt: now,
      currentVersion: normalizeVersion(currentVersion),
      repo,
      result,
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Storage may be unavailable or restricted.
  }
}

export interface CheckForUpdateOptions {
  readonly force?: boolean;
  readonly currentVersion?: string;
  readonly repo?: string;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly now?: number;
}

export async function checkForUpdate(
  options: CheckForUpdateOptions = {},
): Promise<UpdateCheckResult> {
  const currentVersion = normalizeVersion(options.currentVersion ?? getAppVersion());
  const repo = options.repo ?? getUpdateRepo();
  const now = options.now ?? Date.now();

  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return { status: "error", message: `Invalid repository name: ${repo}` };
  }

  if (!options.force) {
    const cached = readCachedCheck(currentVersion, repo, now);
    if (cached) return cached;
  }

  const fetchFn = options.fetchImpl ?? fetch;
  try {
    const response = await fetchFn(
      `https://api.github.com/repos/${repo}/releases/latest`,
      {
        headers: { Accept: "application/vnd.github+json" },
        signal: options.signal,
      },
    );

    if (response.status === 404) {
      const result: UpdateCheckResult = {
        status: "up-to-date",
        currentVersion,
        latestVersion: null,
      };
      writeCachedCheck(currentVersion, repo, result, now);
      return result;
    }

    if (!response.ok) {
      return {
        status: "error",
        message: `GitHub API returned ${response.status}`,
      };
    }

    const payload: unknown = await response.json();
    const result = parseReleasePayload(payload, currentVersion, repo);
    writeCachedCheck(currentVersion, repo, result, now);
    return result;
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Could not check for updates",
    };
  }
}
