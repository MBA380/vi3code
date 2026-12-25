export const EXPECTED_ORCHESTRATION_PROTOCOL_VERSION = 2;
export const VERSION_SKEW_DISMISSED_STORAGE_KEY = "vi3code:version-skew-dismissed:v1";

export type ServerInstallationKind =
  | "npm-global"
  | "t3-launcher"
  | "pnpm-dlx"
  | "bunx"
  | (string & {});

export interface ServerInstallationInfo {
  readonly kind?: ServerInstallationKind;
  readonly packageName?: string;
}

export interface VersionSkewConfigInput {
  readonly serverVersion?: string;
  readonly orchestrationProtocolVersion?: number;
  readonly serverInstallation?: ServerInstallationInfo | null;
  readonly serverSelfUpdate?: boolean;
}

export interface VersionSkewInfo {
  readonly expectedProtocolVersion: number;
  readonly actualProtocolVersion: number;
  readonly serverVersion?: string;
  readonly direction: "server-older" | "server-newer";
  readonly summary: string;
  readonly updateCommand: string | null;
  readonly updateInstructions: string;
  readonly dismissalKey: string;
}

export function formatServerUpdateInstructions(
  installation?: ServerInstallationInfo | null,
): { readonly command: string | null; readonly instructions: string } {
  const pkg = installation?.packageName?.trim() || "t3code";
  switch (installation?.kind) {
    case "npm-global": {
      const command = `npm install -g ${pkg}@latest`;
      return {
        command,
        instructions: `Update the server with \`${command}\` and restart it.`,
      };
    }
    case "t3-launcher": {
      const command = "t3 update";
      return {
        command,
        instructions: `Update via the T3 launcher (\`${command}\`) and reconnect.`,
      };
    }
    case "pnpm-dlx": {
      const command = `pnpm dlx ${pkg}@latest`;
      return {
        command,
        instructions: `Restart the server using \`${command}\`.`,
      };
    }
    case "bunx": {
      const command = `bunx ${pkg}@latest`;
      return {
        command,
        instructions: `Restart the server using \`${command}\`.`,
      };
    }
    default:
      return {
        command: null,
        instructions: "Update or restart the connected t3code server to match this frontend.",
      };
  }
}

export function evaluateVersionSkew(
  config: VersionSkewConfigInput | null | undefined,
): VersionSkewInfo | null {
  if (!config) return null;
  const actual = config.orchestrationProtocolVersion;
  if (typeof actual !== "number" || !Number.isFinite(actual)) return null;
  if (actual === EXPECTED_ORCHESTRATION_PROTOCOL_VERSION) return null;

  const direction: VersionSkewInfo["direction"] =
    actual < EXPECTED_ORCHESTRATION_PROTOCOL_VERSION ? "server-older" : "server-newer";
  const serverVersion = config.serverVersion?.trim() || undefined;
  const versionSuffix = serverVersion ? ` (v${serverVersion})` : "";
  const summary =
    direction === "server-older"
      ? `Connected server${versionSuffix} uses older orchestration protocol v${actual}; vi3code expects v${EXPECTED_ORCHESTRATION_PROTOCOL_VERSION}.`
      : `Connected server${versionSuffix} uses newer orchestration protocol v${actual}; vi3code expects v${EXPECTED_ORCHESTRATION_PROTOCOL_VERSION}.`;

  const { command, instructions } = formatServerUpdateInstructions(config.serverInstallation);
  const dismissalKey = `proto:${actual}->${EXPECTED_ORCHESTRATION_PROTOCOL_VERSION}:${serverVersion ?? "unknown"}`;

  return {
    expectedProtocolVersion: EXPECTED_ORCHESTRATION_PROTOCOL_VERSION,
    actualProtocolVersion: actual,
    ...(serverVersion ? { serverVersion } : {}),
    direction,
    summary,
    updateCommand: command,
    updateInstructions: instructions,
    dismissalKey,
  };
}

function readDismissedKeys(): Set<string> {
  try {
    if (typeof sessionStorage === "undefined") return new Set();
    const raw = sessionStorage.getItem(VERSION_SKEW_DISMISSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

function writeDismissedKeys(keys: Set<string>): void {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(VERSION_SKEW_DISMISSED_STORAGE_KEY, JSON.stringify([...keys]));
    }
  } catch {
    // Ignore storage unavailability.
  }
}

export function isVersionSkewDismissed(dismissalKey: string): boolean {
  return readDismissedKeys().has(dismissalKey);
}

export function dismissVersionSkew(dismissalKey: string): void {
  const keys = readDismissedKeys();
  keys.add(dismissalKey);
  writeDismissedKeys(keys);
}

export function clearVersionSkewDismissals(): void {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(VERSION_SKEW_DISMISSED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability.
  }
}
