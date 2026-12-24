import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const scriptSource = readFileSync(
  new URL("../../vite/settingsBridge.js", import.meta.url),
  "utf8",
);

function loadBridge(parentBridge: unknown, parentRealm?: vm.Context) {
  const listeners = new Map<string, () => void>();
  const pCtx = parentRealm ?? vm.createContext({});
  const parentObject = vm.runInContext("Object", pCtx) as typeof Object;
  const parent = { desktopBridge: parentBridge, Object: parentObject };
  const win: Record<string, unknown> = {
    desktopBridge: undefined,
    addEventListener: (event: string, fn: () => void) => listeners.set(event, fn),
  };
  const context = vm.createContext({
    parent,
    window: win,
    Proxy,
    Reflect,
    Set,
    Object,
  });
  vm.runInContext(scriptSource, context);
  return {
    bridge: win.desktopBridge as Record<string, unknown>,
    parentObject,
    firePageHide: () => listeners.get("pagehide")?.(),
  };
}

describe("settingsBridge.js", () => {
  it("BUG-P04: preserves `this` binding for regular and on* methods and tracks disposers", () => {
    const off = vi.fn();
    const api = {
      tag: "native",
      getTag() {
        return this.tag;
      },
      onChange(cb: (v: string) => void) {
        cb(this.tag);
        return off;
      },
    };
    const { bridge, firePageHide } = loadBridge(api);
    expect((bridge.getTag as () => string)()).toBe("native");

    const received: string[] = [];
    const onChange = bridge.onChange as (cb: (v: string) => void) => () => void;
    onChange((v) => received.push(v));
    expect(received).toEqual(["native"]);
    expect(off).not.toHaveBeenCalled();

    firePageHide();
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("BUG-P04: wraps cross-realm plain objects while preserving arrays, Dates, and Promises", async () => {
    const off = vi.fn();
    const parentCtx = vm.createContext({});
    const parentRealmNested = vm.runInContext(
      `({ off: null, onNested() { return this.off; } })`,
      parentCtx,
    );
    parentRealmNested.off = off;
    const date = new Date("2026-01-01T00:00:00Z");
    const arr = [1, 2, 3];
    const promise = Promise.resolve("ok");
    const api = {
      nested: parentRealmNested,
      arr,
      date,
      promise,
      nullProto: Object.assign(Object.create(null), { value: 42 }),
    };
    const { bridge, firePageHide } = loadBridge(api, parentCtx);

    // Non-plain objects are NOT wrapped in a Proxy over {}
    expect(bridge.arr).toBe(arr);
    expect(Array.isArray(bridge.arr)).toBe(true);
    expect(bridge.date).toBe(date);
    expect(bridge.promise).toBe(promise);
    await expect(bridge.promise).resolves.toBe("ok");

    // Both same-realm null-proto and cross-realm parent.Object.prototype plain objects ARE wrapped
    expect((bridge.nullProto as { value: number }).value).toBe(42);
    const unsub = (bridge.nested as { onNested: () => () => void }).onNested();
    expect(typeof unsub).toBe("function");
    firePageHide();
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("BUG-P05: returns valid property descriptors with values so Object.keys and Object.assign work", () => {
    const api = {
      version: "1.2.3",
      nested: { ok: true },
    };
    const { bridge } = loadBridge(api);

    expect(Object.keys(bridge)).toEqual(["version", "nested"]);
    const desc = Object.getOwnPropertyDescriptor(bridge, "version");
    expect(desc).toMatchObject({
      configurable: true,
      enumerable: true,
      value: "1.2.3",
    });
    expect(Object.assign({}, bridge)).toMatchObject({
      version: "1.2.3",
      nested: { ok: true },
    });
  });
});
