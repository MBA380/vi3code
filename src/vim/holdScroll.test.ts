import { afterEach, describe, expect, it, vi } from "vitest";
import { createHoldScroll, type ScrollAcceleration } from "./holdScroll";

function setup(mode?: ScrollAcceleration) {
  let now = 0;
  let frame: FrameRequestCallback | undefined;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("localStorage", { getItem: () => mode });
  vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => {
    expect(frame).toBeUndefined();
    frame = next;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frame = undefined;
  });
  const pane = { scrollTop: 5000, scrollHeight: 20000, clientHeight: 500, isConnected: true } as HTMLElement;
  const scroll = createHoldScroll();
  function advance(ms: number, interval = 16) {
    const start = pane.scrollTop;
    const end = now + ms;
    while (now < end) {
      now = Math.min(now + interval, end);
      const next = frame;
      frame = undefined;
      next?.(now);
    }
    return pane.scrollTop - start;
  }
  return { pane, scroll, advance, pending: () => !!frame };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Shift+J and Shift+K", () => {
  it("accumulates quick taps and respects numeric prefixes", () => {
    const { scroll, pane, advance, pending } = setup();
    scroll.start(pane, 1);
    scroll.release("J");
    advance(64);
    scroll.start(pane, 1);
    advance(32);
    scroll.release("j");
    advance(150);
    expect(pane.scrollTop).toBe(5192);
    scroll.start(pane, -3);
    scroll.release("K");
    expect(advance(150)).toBe(-288);
    expect(pending()).toBe(false);
  });

  it.each([8, 16, 33])("ramps gradually to a bounded speed at %i ms per frame", (interval) => {
    const { scroll, pane, advance } = setup();
    scroll.start(pane, 1);
    const distances = Array.from({ length: 6 }, () => advance(400, interval));
    expect(distances[0]).toBeCloseTo(192);
    expect(distances[1]).toBeGreaterThan(distances[0]);
    expect(distances[2]).toBeGreaterThan(distances[1]);
    expect(distances[3]).toBeGreaterThan(distances[2]);
    expect(distances[4]).toBeCloseTo(192 * 1.6);
    expect(distances[5]).toBeCloseTo(distances[4]);
    scroll.release("J");
    expect(advance(100)).toBe(0);
  });

  it.each([
    ["steady", 1],
    ["fast", 2.25],
  ] as const)("applies %s to holds only", (mode, multiplier) => {
    const { scroll, pane, advance } = setup(mode);
    scroll.start(pane, -1);
    expect(advance(200)).toBeCloseTo(-96);
    advance(1400);
    expect(advance(500)).toBeCloseTo(-240 * multiplier);
  });

  it("reverses immediately at the starting speed and ignores the old key release", () => {
    const { scroll, pane, advance } = setup();
    scroll.start(pane, 1);
    advance(1800);
    scroll.start(pane, -1);
    scroll.release("J");
    expect(advance(400)).toBeCloseTo(-192);
    scroll.release("Shift");
    expect(advance(100)).toBe(0);
    expect(scroll.isPressed("k")).toBe(true);
    scroll.release("k");
    expect(scroll.isPressed("K")).toBe(false);
  });

  it("stops at boundaries and on cancellation or detachment", () => {
    const { scroll, pane, advance, pending } = setup();
    pane.scrollTop = 20;
    scroll.start(pane, -1);
    advance(300);
    expect(pane.scrollTop).toBe(0);
    expect(pending()).toBe(false);
    pane.scrollTop = 19493;
    scroll.start(pane, 1);
    advance(32);
    expect(pane.scrollTop).toBe(19500);
    expect(pending()).toBe(false);
    pane.scrollTop = 100;
    scroll.start(pane, 1);
    advance(50);
    scroll.cancel();
    expect(advance(500)).toBe(0);
    scroll.start(pane, 1);
    Object.defineProperty(pane, "isConnected", { value: false });
    expect(advance(500)).toBe(0);
    expect(pending()).toBe(false);
    scroll.reset();
    expect(scroll.isPressed("J")).toBe(false);
  });
});
