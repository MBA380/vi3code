import { afterEach, describe, expect, it, vi } from "vitest";
import {
  previewConfigPromiseCache,
  previewConfigValueCache,
  prewarmPreviewConfig,
} from "./previewConfig";

describe("prewarmPreviewConfig", () => {
  afterEach(() => {
    previewConfigPromiseCache.clear();
    previewConfigValueCache.clear();
    vi.unstubAllGlobals();
  });

  it("BUG-P34: evicts cached promise when getPreviewConfig resolves to undefined so subsequent calls retry", async () => {
    const getPreviewConfig = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ partition: "persist:preview", preloadPath: "/p.js" });
    vi.stubGlobal("window", {
      desktopBridge: { preview: { getPreviewConfig } },
    });

    const first = await prewarmPreviewConfig("env-1");
    expect(first).toBeUndefined();
    expect(previewConfigPromiseCache.has("env-1")).toBe(false);

    const second = await prewarmPreviewConfig("env-1");
    expect(second).toEqual({ partition: "persist:preview", preloadPath: "/p.js" });
    expect(getPreviewConfig).toHaveBeenCalledTimes(2);
  });
});
