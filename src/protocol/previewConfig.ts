import type { DesktopPreviewWebviewConfig } from "./types";

export const previewConfigPromiseCache = new Map<string, Promise<DesktopPreviewWebviewConfig | undefined>>();
export const previewConfigValueCache = new Map<string, DesktopPreviewWebviewConfig>();

export function getCachedPreviewConfig(environmentId?: string): DesktopPreviewWebviewConfig | undefined {
  return previewConfigValueCache.get(environmentId || "local");
}

export function prewarmPreviewConfig(environmentId?: string): Promise<DesktopPreviewWebviewConfig | undefined> {
  const desktopPreview = typeof window !== "undefined" ? window.desktopBridge?.preview : undefined;
  if (!desktopPreview?.getPreviewConfig) return Promise.resolve(undefined);
  const envKey = environmentId || "local";
  const cachedValue = previewConfigValueCache.get(envKey);
  if (cachedValue) return Promise.resolve(cachedValue);
  const existing = previewConfigPromiseCache.get(envKey);
  if (existing) return existing;
  const req = desktopPreview
    .getPreviewConfig(envKey)
    .then((cfg) => {
      if (cfg) {
        previewConfigValueCache.set(envKey, cfg);
        return cfg;
      }
      previewConfigPromiseCache.delete(envKey);
      return undefined;
    })
    .catch((err) => {
      previewConfigPromiseCache.delete(envKey);
      throw err;
    });
  previewConfigPromiseCache.set(envKey, req);
  return req;
}
