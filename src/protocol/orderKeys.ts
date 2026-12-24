/**
 * Lexicographical order keys compatible with upstream T3 Code's
 * `thread.pin.reorder` and `thread.active.reorder` commands.
 */

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
const BASE = ALPHABET.length; // 26
const MAX_KEY_VALUE = BASE ** 10 - 1;

/**
 * Maps a Unix timestamp (ms) to a fixed-width inverted base-26 key (`0<10 chars>n`)
 * matching upstream T3 Code so newer timestamps sort lexicographically smaller.
 */
export function orderKeyForTimestamp(ms: number): string {
  const clamped = Math.min(Math.max(Math.floor(Number.isFinite(ms) ? ms : 0), 0), MAX_KEY_VALUE);
  let t = MAX_KEY_VALUE - clamped;
  let digits = "";
  for (let i = 0; i < 10; i++) {
    digits = ALPHABET.charAt(t % BASE) + digits;
    t = Math.floor(t / BASE);
  }
  return `0${digits}n`;
}

function charIndex(str: string, pos: number, fallback: number): number {
  if (pos >= str.length) return fallback;
  const code = str.charCodeAt(pos);
  if (code >= 97 && code <= 122) return code - 97;
  if (code < 97) return 0;
  return BASE - 1;
}

/**
 * Generates a key strictly between `before` and `after` (either may be null for open ends).
 * Compatible with T3 Code's `a..z` fractional order keys (including `0...n` timestamp keys).
 */
export function orderKeyBetween(before: string | null, after: string | null): string {
  if (before !== null && after !== null && before >= after) {
    return `${before}n`;
  }
  if (before === null && after === null) {
    return "n";
  }

  if (before === null && after !== null) {
    if (!after || /^0+$/.test(after)) {
      throw new RangeError(`Cannot generate an order key strictly before "${after}"`);
    }
    if (after.startsWith("0")) {
      return `0${orderKeyBetween(null, after.slice(1))}`;
    }
    for (let i = 0; i < after.length; i++) {
      const hi = charIndex(after, i, 0);
      if (hi > 1) {
        return after.slice(0, i) + ALPHABET.charAt(Math.floor(hi / 2));
      }
      if (hi === 1) {
        return after.slice(0, i) + "an";
      }
    }
    return `0${after}`;
  }

  if (before !== null && after === null) {
    if (before.startsWith("0")) {
      return `0${orderKeyBetween(before.slice(1), null)}`;
    }
    for (let i = 0; i < before.length; i++) {
      const lo = charIndex(before, i, 0);
      if (lo < BASE - 1) {
        return before.slice(0, i) + ALPHABET.charAt(Math.ceil((lo + BASE - 1) / 2));
      }
    }
    return `${before}n`;
  }

  // Both before and after are non-null and before < after
  const a = before!;
  const b = after!;
  if (a.startsWith("0") && !b.startsWith("0")) {
    // Any key starting with "0" and > a is strictly < b (since '0' < 'a')
    return orderKeyBetween(a, null);
  }
  const prefix = a.startsWith("0") && b.startsWith("0") ? "0" : "";
  const left = prefix ? a.slice(1) : a;
  const right = prefix ? b.slice(1) : b;

  let out = "";
  const maxLen = Math.max(left.length, right.length) + 4;
  for (let i = 0; i < maxLen; i++) {
    const lo = i < left.length ? charIndex(left, i, 0) : 0;
    const hi = i < right.length ? charIndex(right, i, BASE) : BASE;
    if (lo === hi) {
      out += ALPHABET.charAt(lo);
      continue;
    }
    if (hi - lo > 1) {
      out += ALPHABET.charAt(Math.floor((lo + hi) / 2));
      return prefix + out;
    }
    // Adjacent digits: descend using `left`'s digit and find room above remaining suffix of `left`
    out += ALPHABET.charAt(lo);
    for (let j = i + 1; j < maxLen; j++) {
      const lo2 = j < left.length ? charIndex(left, j, 0) : 0;
      if (lo2 < BASE - 1) {
        out += ALPHABET.charAt(Math.ceil((lo2 + BASE) / 2));
        return prefix + out;
      }
      out += "z";
    }
    return prefix + out + "n";
  }
  return `${a}n`;
}

/**
 * Generates `count` strictly increasing keys between `before` and `after`.
 */
export function orderKeysBetween(
  before: string | null,
  after: string | null,
  count: number,
): string[] {
  const result: string[] = [];
  let cursor = before;
  for (let i = 0; i < count; i++) {
    const next = orderKeyBetween(cursor, after);
    result.push(next);
    cursor = next;
  }
  return result;
}
