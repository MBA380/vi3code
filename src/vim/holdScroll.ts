// Tap distance is independent of the OS repeat delay and the hold-speed preference.
const STEP = 96;
const STEP_MS = 200;
const RAMP_START = 400;
const RAMP_MS = 1200;
const MULTIPLIERS = { steady: 1, gentle: 1.6, fast: 2.25 };
export type ScrollAcceleration = keyof typeof MULTIPLIERS;
export const SCROLL_SETTING = "vi3code:scroll-acceleration";

export function readScrollAcceleration(): ScrollAcceleration {
  try {
    const value = localStorage.getItem(SCROLL_SETTING);
    if (value === "steady" || value === "fast") return value;
  } catch {
    // Storage is optional.
  }
  return "gentle";
}

function speed(elapsed: number, mode: ScrollAcceleration) {
  const t = Math.max(0, Math.min(1, (elapsed - RAMP_START) / RAMP_MS));
  const eased = t * t * (3 - 2 * t);
  return (STEP / STEP_MS) * (1 + (MULTIPLIERS[mode] - 1) * eased);
}

interface Motion {
  element: HTMLElement;
  direction: number;
  position: number;
  target: number;
  elapsed: number;
  lastFrame: number;
  mode: ScrollAcceleration;
  release?: { from: number; duration: number };
}

export function createHoldScroll() {
  let motion: Motion | undefined;
  let frame: number | undefined;
  // Keep swallowing repeats until physical keyup, even if Shift comes up first.
  const pressed = new Set<string>();

  function cancel() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    motion = undefined;
  }

  function tick(now: number) {
    const m = motion;
    if (!m || !m.element.isConnected) return cancel();
    // Retain fractional pixels across frames. Don't catch up with a jump after a stall.
    const dt = Math.max(0, Math.min(50, now - m.lastFrame));
    m.lastFrame = now;
    const before = m.elapsed;
    m.elapsed += dt;
    if (m.release) {
      const t = Math.min(1, m.elapsed / m.release.duration);
      m.position = m.target + (m.release.from - m.target) * (1 - t) ** 2;
    } else {
      // A count or a second quick tap adds distance to the first step only.
      if (before < STEP_MS) {
        const fraction = Math.min(1, dt / (STEP_MS - before));
        m.position += (m.target - m.position) * fraction;
      }
      const held = Math.max(0, m.elapsed - Math.max(before, STEP_MS));
      m.position += m.direction * held * speed(m.elapsed - held / 2, m.mode);
    }
    const end = Math.max(0, m.element.scrollHeight - m.element.clientHeight);
    m.element.scrollTop = Math.max(0, Math.min(end, m.position));
    if (
      (m.release && m.elapsed >= m.release.duration) ||
      (m.direction > 0 ? m.position >= end : m.position <= 0)
    )
      return cancel();
    frame = requestAnimationFrame(tick);
  }

  function start(element: HTMLElement, delta: number) {
    const direction = Math.sign(delta);
    pressed.add(direction > 0 ? "j" : "k");
    const from = element.scrollTop;
    const previous = motion?.element === element && motion.direction === direction ? motion.target : from;
    cancel();
    const base = direction > 0 ? Math.max(from, previous) : Math.min(from, previous);
    const end = Math.max(0, element.scrollHeight - element.clientHeight);
    if (direction > 0 ? from >= end : from <= 0) return;
    motion = {
      element,
      direction,
      target: base + delta * STEP,
      position: from,
      mode: readScrollAcceleration(),
      elapsed: 0,
      lastFrame: performance.now(),
    };
    frame = requestAnimationFrame(tick);
  }

  function release(key: string) {
    const letter = key.toLowerCase();
    pressed.delete(letter);
    const m = motion;
    if (!m || m.release || (key !== "Shift" && letter !== (m.direction > 0 ? "j" : "k"))) return;
    // A short tap completes one step. A sustained hold stops without coasting.
    if (m.elapsed >= STEP_MS) return cancel();
    m.release = { from: m.position, duration: Math.min(120, STEP_MS - m.elapsed) };
    m.elapsed = 0;
    m.lastFrame = performance.now();
  }

  function reset() {
    pressed.clear();
    cancel();
  }

  return { start, release, cancel, reset, isPressed: (key: string) => pressed.has(key.toLowerCase()) };
}
