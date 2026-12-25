import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EXPECTED_ORCHESTRATION_PROTOCOL_VERSION,
  clearVersionSkewDismissals,
  dismissVersionSkew,
  evaluateVersionSkew,
  formatServerUpdateInstructions,
  isVersionSkewDismissed,
} from "./versionSkew";

describe("versionSkew", () => {
  const originalSessionStorage = globalThis.sessionStorage;
  let storage = new Map<string, string>();

  beforeEach(() => {
    storage = new Map();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: originalSessionStorage });
  });

  it("returns null when protocol matches or is absent", () => {
    expect(evaluateVersionSkew(null)).toBeNull();
    expect(evaluateVersionSkew({})).toBeNull();
    expect(
      evaluateVersionSkew({ orchestrationProtocolVersion: EXPECTED_ORCHESTRATION_PROTOCOL_VERSION }),
    ).toBeNull();
  });

  it("reports older/newer server skew with install-specific update instructions", () => {
    const older = evaluateVersionSkew({
      serverVersion: "0.9.0",
      orchestrationProtocolVersion: 1,
      serverInstallation: { kind: "npm-global", packageName: "t3code" },
    });
    expect(older).toMatchObject({
      direction: "server-older",
      actualProtocolVersion: 1,
      expectedProtocolVersion: 2,
      serverVersion: "0.9.0",
      updateCommand: "npm install -g t3code@latest",
    });

    const newer = evaluateVersionSkew({
      orchestrationProtocolVersion: 3,
      serverInstallation: { kind: "t3-launcher" },
    });
    expect(newer?.direction).toBe("server-newer");
    expect(newer?.updateCommand).toBe("t3 update");

    expect(formatServerUpdateInstructions({ kind: "pnpm-dlx" }).command).toBe("pnpm dlx t3code@latest");
    expect(formatServerUpdateInstructions({ kind: "bunx" }).command).toBe("bunx t3code@latest");
    expect(formatServerUpdateInstructions(null).command).toBeNull();
  });

  it("persists per-version dismissal keys in sessionStorage", () => {
    const skew = evaluateVersionSkew({
      serverVersion: "0.9.0",
      orchestrationProtocolVersion: 1,
    })!;
    expect(isVersionSkewDismissed(skew.dismissalKey)).toBe(false);
    dismissVersionSkew(skew.dismissalKey);
    expect(isVersionSkewDismissed(skew.dismissalKey)).toBe(true);
    expect(isVersionSkewDismissed("proto:3->2:1.0.0")).toBe(false);
    clearVersionSkewDismissals();
    expect(isVersionSkewDismissed(skew.dismissalKey)).toBe(false);
  });
});
