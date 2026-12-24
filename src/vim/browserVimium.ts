/**
 * Lightweight Vimium-C-inspired keyboard navigation script injected into
 * Electron <webview> tabs in BrowserPane (T3 Code Desktop).
 *
 * Host messages are emitted via console.debug with VIMIUM_MSG_PREFIX so
 * BrowserPane can handle tab/URL actions without requiring any custom Electron
 * preload or T3 Code fork.
 */

export const VIMIUM_MSG_PREFIX = "__VI3_VIMIUM__:";
export const VIMIUM_HINT_CHARS = "sadfjklewcmpgh";

export type BrowserVimiumHostMessage =
  | { readonly type: "openTab"; readonly url: string; readonly background?: boolean }
  | { readonly type: "focusUrl" }
  | { readonly type: "newTab" }
  | { readonly type: "closeTab" }
  | { readonly type: "prevTab" }
  | { readonly type: "nextTab" }
  | { readonly type: "hardReload" }
  | { readonly type: "toast"; readonly text: string };

/**
 * Generates `count` shortest prefix-free hint strings from `chars`.
 * No hint is a prefix of any other hint, so typing matches unambiguously.
 */
export function generateHintLabels(count: number, chars = VIMIUM_HINT_CHARS): string[] {
  if (count <= 0 || chars.length === 0) return [];
  if (chars.length === 1) {
    return Array.from({ length: count }, (_, i) => chars.repeat(i + 1));
  }
  const queue: string[] = Array.from(chars);
  while (queue.length < count) {
    const prefix = queue.shift()!;
    for (let i = 0; i < chars.length; i++) {
      queue.push(prefix + chars[i]);
    }
  }
  return queue.slice(0, count);
}

/**
 * Parses a guest <webview> console-message string into a typed host action,
 * or returns null if the message is not from the injected Vimium layer.
 */
export function parseBrowserVimiumMessage(
  message: string,
  expectedToken?: string,
): BrowserVimiumHostMessage | null {
  if (!message.startsWith(VIMIUM_MSG_PREFIX)) return null;
  try {
    const parsed = JSON.parse(message.slice(VIMIUM_MSG_PREFIX.length)) as
      | (Partial<BrowserVimiumHostMessage> & { readonly token?: unknown })
      | null;
    if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") return null;
    if (expectedToken && parsed.token !== expectedToken) return null;
    switch (parsed.type) {
      case "openTab":
        return typeof parsed.url === "string" && parsed.url
          ? { type: "openTab", url: parsed.url, background: Boolean(parsed.background) }
          : null;
      case "focusUrl":
      case "newTab":
      case "closeTab":
      case "prevTab":
      case "nextTab":
      case "hardReload":
        return { type: parsed.type };
      case "toast":
        return typeof parsed.text === "string" ? { type: "toast", text: parsed.text } : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * Returns an idempotent IIFE string safe to pass to Electron's
 * `webview.executeJavaScript(...)`. Calling it again cleanly replaces any
 * prior instance without duplicating event listeners.
 */
export function buildBrowserVimiumScript(token = ""): string {
  const prefixJson = JSON.stringify(VIMIUM_MSG_PREFIX);
  const charsJson = JSON.stringify(VIMIUM_HINT_CHARS);
  const tokenJson = JSON.stringify(token);

  return `(() => {
  const PREFIX = ${prefixJson};
  const HINT_CHARS = ${charsJson};
  const TOKEN = ${tokenJson};
  const HOST_KEY = "__vi3Vimium";
  const prev = window[HOST_KEY];
  if (prev && typeof prev.destroy === "function") {
    try { prev.destroy(); } catch {}
  }

  const sendHost = (payload) => {
    try { console.debug(PREFIX + JSON.stringify(TOKEN ? { ...payload, token: TOKEN } : payload)); } catch {}
  };

  const deepActiveElement = () => {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    return el;
  };

  const isTextInput = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      return !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file", "image", "hidden"].includes(type);
    }
    if (el.isContentEditable) return true;
    const role = (el.getAttribute("role") || "").toLowerCase();
    return role === "textbox" || role === "combobox" || role === "searchbox";
  };

  const generateHints = (count) => {
    if (count <= 0) return [];
    const queue = Array.from(HINT_CHARS);
    while (queue.length < count) {
      const p = queue.shift();
      for (let i = 0; i < HINT_CHARS.length; i++) queue.push(p + HINT_CHARS[i]);
    }
    return queue.slice(0, count);
  };

  let hostEl = null;
  let shadow = null;
  let hintLayer = null;
  let hudEl = null;
  let helpEl = null;
  let hudTimer = null;

  const ensureOverlay = () => {
    if (hostEl && hostEl.isConnected && shadow) return;
    hostEl = document.createElement("div");
    hostEl.id = "vi3-vimium-root";
    hostEl.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
    shadow = hostEl.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = \`
      .hints { position: fixed; inset: 0; pointer-events: none; }
      .hint {
        position: fixed;
        display: inline-flex;
        align-items: center;
        padding: 1px 4px;
        border-radius: 3px;
        background: linear-gradient(180deg, #fff785 0%, #ffc542 100%);
        border: 1px solid #c38a22;
        box-shadow: 0 1px 4px rgba(0,0,0,0.45);
        color: #1e1e2e;
        font: 700 11px/1.25 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        letter-spacing: 0.03em;
        text-transform: uppercase;
        white-space: nowrap;
        transform: translate(-2px, -2px);
      }
      .hint.newtab {
        background: linear-gradient(180deg, #a6e3a1 0%, #40a02b 100%);
        border-color: #2b6e1d;
        color: #11111b;
      }
      .hint .matched { opacity: 0.35; }
      .hud {
        position: fixed;
        right: 12px;
        bottom: 10px;
        max-width: min(360px, 80vw);
        padding: 4px 9px;
        border-radius: 6px;
        background: rgba(24, 24, 37, 0.92);
        border: 1px solid rgba(137, 180, 250, 0.45);
        color: #cdd6f4;
        font: 600 11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        box-shadow: 0 4px 14px rgba(0,0,0,0.45);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        opacity: 0;
        transition: opacity 110ms ease;
      }
      .hud.show { opacity: 1; }
      .help {
        position: fixed;
        right: 12px;
        bottom: 42px;
        width: min(320px, calc(100vw - 24px));
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(24, 24, 37, 0.96);
        border: 1px solid rgba(137, 180, 250, 0.4);
        color: #cdd6f4;
        font: 11.5px/1.45 system-ui, -apple-system, sans-serif;
        box-shadow: 0 12px 32px rgba(0,0,0,0.55);
        display: none;
      }
      .help.show { display: block; }
      .help h4 {
        margin: 0 0 6px;
        font-size: 12px;
        color: #89b4fa;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      }
      .help-grid {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 3px 10px;
      }
      .help kbd {
        display: inline-block;
        padding: 0 4px;
        border-radius: 3px;
        background: rgba(49, 50, 68, 0.95);
        border: 1px solid rgba(108, 112, 134, 0.5);
        color: #f9e2af;
        font: 600 10.5px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      }
    \`;
    hintLayer = document.createElement("div");
    hintLayer.className = "hints";
    hudEl = document.createElement("div");
    hudEl.className = "hud";
    helpEl = document.createElement("div");
    helpEl.className = "help";
    const helpTitle = document.createElement("h4");
    helpTitle.textContent = "vi3code Browser Vimium";
    const helpGrid = document.createElement("div");
    helpGrid.className = "help-grid";
    const shortcuts = [
      ["f / F", "Link hints (click / new tab)"],
      ["j / k / h / l", "Scroll (supports count, e.g. 5j)"],
      ["d / u", "Half-page down / up"],
      ["gg / G", "Top / bottom of page"],
      ["H / L", "History back / forward"],
      ["r / R", "Reload / hard reload"],
      ["gi", "Focus first text input"],
      ["o / t / x", "URL bar / new tab / close tab"],
      ["J / K / gT / gt", "Previous / next browser tab"],
      ["yy", "Copy current URL"],
      ["i / Esc", "Pass-through mode / exit"],
      ["Shift+Esc", "Exit browser to vi3code"],
    ];
    for (const [keyText, descText] of shortcuts) {
      const kbd = document.createElement("kbd");
      kbd.textContent = keyText;
      const desc = document.createElement("span");
      desc.textContent = descText;
      helpGrid.append(kbd, desc);
    }
    helpEl.replaceChildren(helpTitle, helpGrid);
    shadow.append(style, hintLayer, helpEl, hudEl);
    (document.documentElement || document.body).appendChild(hostEl);
  };

  const showHud = (text, persistent = false) => {
    ensureOverlay();
    if (hudTimer) { clearTimeout(hudTimer); hudTimer = null; }
    hudEl.textContent = text;
    hudEl.classList.add("show");
    if (!persistent) {
      hudTimer = setTimeout(() => {
        if (hudEl) hudEl.classList.remove("show");
      }, 1500);
    }
  };

  const hideHud = () => {
    if (hudTimer) { clearTimeout(hudTimer); hudTimer = null; }
    if (hudEl) hudEl.classList.remove("show");
  };

  let passThrough = false;
  let pendingKey = "";
  let pendingTimer = null;
  let countBuf = "";
  let activeHints = null; // { newTab: boolean, typed: string, items: Array<{ el, label, badge }> }

  const clearPending = () => {
    pendingKey = "";
    countBuf = "";
    if (pendingTimer) { clearTimeout(pendingTimer); pendingTimer = null; }
  };

  const takeCount = () => {
    const n = countBuf ? Math.max(1, Math.min(50, parseInt(countBuf, 10) || 1)) : 1;
    countBuf = "";
    return n;
  };

  const cancelHints = () => {
    activeHints = null;
    if (hintLayer) hintLayer.replaceChildren();
    if (!passThrough) hideHud();
  };

  const isVisibleClickable = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 3 || rect.height < 3) return false;
    if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) return false;
    return true;
  };

  const collectClickables = (newTabOnly) => {
    const selector = newTabOnly
      ? "a[href], area[href], [role='link']"
      : [
          "a[href]", "area[href]", "button", "summary", "select", "textarea",
          "input:not([type='hidden'])", "label[for]",
          "[role='button']", "[role='link']", "[role='tab']", "[role='menuitem']",
          "[role='checkbox']", "[role='radio']", "[role='switch']", "[role='option']",
          "[onclick]", "[contenteditable='true']", "[contenteditable='']",
          "[tabindex]:not([tabindex='-1'])",
        ].join(",");
    const raw = Array.from(document.querySelectorAll(selector));
    const seen = new Set();
    const out = [];
    for (const el of raw) {
      if (seen.has(el) || !isVisibleClickable(el)) continue;
      // Avoid duplicate nested spans/icons inside an already captured link/button
      const parentAnchor = el.parentElement && el.parentElement.closest("a[href], button");
      if (parentAnchor && seen.has(parentAnchor)) continue;
      seen.add(el);
      out.push(el);
    }
    out.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return Math.abs(ra.top - rb.top) > 6 ? ra.top - rb.top : ra.left - rb.left;
    });
    return out;
  };

  const renderHints = () => {
    if (!activeHints || !hintLayer) return;
    const typed = activeHints.typed;
    for (const item of activeHints.items) {
      if (!item.label.startsWith(typed)) {
        item.badge.style.display = "none";
      } else {
        item.badge.style.display = "inline-flex";
        if (typed) {
          const matchedSpan = document.createElement("span");
          matchedSpan.className = "matched";
          matchedSpan.textContent = typed;
          item.badge.replaceChildren(matchedSpan, document.createTextNode(item.label.slice(typed.length)));
        } else {
          item.badge.textContent = item.label;
        }
      }
    }
  };

  const activateElement = (el, newTab) => {
    const anchor = el.closest ? el.closest("a[href]") : null;
    if (newTab && anchor && anchor.href && /^https?:/i.test(anchor.href)) {
      sendHost({ type: "openTab", url: anchor.href, background: false });
      return;
    }
    if (isTextInput(el)) {
      el.focus();
      try {
        if (typeof el.setSelectionRange === "function" && typeof el.value === "string") {
          el.setSelectionRange(el.value.length, el.value.length);
        }
      } catch {}
      return;
    }
    try { el.focus({ preventScroll: true }); } catch {}
    const rect = el.getBoundingClientRect();
    const cx = rect.left + Math.min(rect.width / 2, 12);
    const cy = rect.top + Math.min(rect.height / 2, 12);
    const opts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, ctrlKey: newTab };
    el.dispatchEvent(new MouseEvent("mouseover", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    if (typeof el.click === "function") el.click();
    else el.dispatchEvent(new MouseEvent("click", opts));
  };

  const startHints = (newTab) => {
    ensureOverlay();
    cancelHints();
    const targets = collectClickables(newTab);
    if (!targets.length) {
      showHud(newTab ? "No visible links" : "No visible clickable elements");
      return;
    }
    const labels = generateHints(targets.length);
    const frag = document.createDocumentFragment();
    const items = targets.map((el, i) => {
      const rect = el.getBoundingClientRect();
      const badge = document.createElement("span");
      badge.className = "hint" + (newTab ? " newtab" : "");
      badge.style.left = Math.max(2, Math.min(window.innerWidth - 28, rect.left)) + "px";
      badge.style.top = Math.max(2, Math.min(window.innerHeight - 18, rect.top)) + "px";
      badge.textContent = labels[i];
      frag.appendChild(badge);
      return { el, label: labels[i], badge };
    });
    hintLayer.appendChild(frag);
    activeHints = { newTab, typed: "", items };
    showHud(newTab ? "HINT (new tab) · Esc to cancel" : "HINT · Esc to cancel", true);
  };

  const deepElementFromPoint = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };

  const findScrollTarget = (dx, dy) => {
    const canScroll = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const st = window.getComputedStyle(el);
      if (dy !== 0) {
        if (!/(auto|scroll|overlay)/.test(st.overflowY)) return false;
        if (el.scrollHeight <= el.clientHeight + 2) return false;
        if (dy > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1) return false;
        if (dy < 0 && el.scrollTop <= 0) return false;
        return true;
      }
      if (dx !== 0) {
        if (!/(auto|scroll|overlay)/.test(st.overflowX)) return false;
        if (el.scrollWidth <= el.clientWidth + 2) return false;
        if (dx > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1) return false;
        if (dx < 0 && el.scrollLeft <= 0) return false;
        return true;
      }
      return false;
    };
    const root = document.scrollingElement || document.documentElement || document.body;
    // Check inner scrollable containers under the viewport center first (handles SPAs / modals).
    let node = deepElementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    while (node && node !== document.body && node !== document.documentElement) {
      if (canScroll(node)) return node;
      if (node.parentElement) {
        node = node.parentElement;
      } else {
        const rn = node.getRootNode && node.getRootNode();
        node = rn && rn.host ? rn.host : null;
      }
    }
    if (root) {
      const rootStyle = window.getComputedStyle(root);
      const axisStyle = dy !== 0 ? rootStyle.overflowY : rootStyle.overflowX;
      if (!/(hidden|clip)/.test(axisStyle)) return window;
    }
    return window;
  };

  const scrollByDelta = (dx, dy) => {
    const target = findScrollTarget(dx, dy);
    if (target === window) {
      window.scrollBy({ left: dx, top: dy, behavior: "smooth" });
    } else {
      target.scrollBy({ left: dx, top: dy, behavior: "smooth" });
    }
  };

  const scrollToEdge = (bottom) => {
    const target = findScrollTarget(0, bottom ? 1 : -1);
    if (target === window) {
      const root = document.scrollingElement || document.documentElement || document.body;
      window.scrollTo({ top: bottom ? (root ? root.scrollHeight : 1e9) : 0, behavior: "auto" });
    } else {
      target.scrollTo({ top: bottom ? target.scrollHeight : 0, behavior: "auto" });
    }
  };

  const isRenderedElement = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 3 && rect.height >= 3;
  };

  const focusTextInput = (index) => {
    const all = Array.from(document.querySelectorAll("input, textarea, [contenteditable='true'], [contenteditable='']"))
      .filter((el) => isTextInput(el) && isRenderedElement(el));
    const inViewport = all.filter(isVisibleClickable);
    const inputs = inViewport.length ? inViewport : all;
    const target = inputs[Math.min(Math.max(0, index - 1), inputs.length - 1)];
    if (!target) {
      showHud("No visible text inputs");
      return;
    }
    target.scrollIntoView({ block: "center" });
    target.focus();
    showHud("Input focused · Esc to blur");
  };

  const copyCurrentUrl = async () => {
    const href = window.location.href;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(href);
        copied = true;
      }
    } catch {}
    if (!copied) {
      const prevFocused = deepActiveElement();
      try {
        const ta = document.createElement("textarea");
        ta.value = href;
        ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        ta.remove();
      } catch {}
      try { if (prevFocused && prevFocused.isConnected && typeof prevFocused.focus === "function") prevFocused.focus({ preventScroll: true }); } catch {}
    }
    showHud(copied ? "Yanked " + href : "URL: " + href);
    if (copied) sendHost({ type: "toast", text: "Copied URL: " + href });
  };

  const onKeyDown = (e) => {
    if (e.isComposing) return;
    // Never steal modified browser/host shortcuts (Shift+Esc, Alt+Esc, Ctrl+*, Meta+*)
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && e.shiftKey) return;

    // 1. Active hint mode captures plain character typing
    if (activeHints) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancelHints();
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        e.stopImmediatePropagation();
        activeHints.typed = activeHints.typed.slice(0, -1);
        renderHints();
        return;
      }
      if (e.key.length === 1) {
        const ch = e.key.toLowerCase();
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!HINT_CHARS.includes(ch)) {
          cancelHints();
          return;
        }
        activeHints.typed += ch;
        const matches = activeHints.items.filter((item) => item.label.startsWith(activeHints.typed));
        if (matches.length === 0) {
          cancelHints();
          return;
        }
        const exact = matches.find((item) => item.label === activeHints.typed);
        if (exact) {
          const { el } = exact;
          const newTab = activeHints.newTab;
          cancelHints();
          activateElement(el, newTab);
          return;
        }
        renderHints();
      }
      return;
    }

    // 2. Pass-through mode lets the web app handle every key except Escape
    if (passThrough) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        passThrough = false;
        showHud("Vimium NORMAL");
      }
      return;
    }

    // 3. Editable elements receive normal typing; Escape blurs back to Vimium NORMAL
    const activeEl = deepActiveElement();
    if (isTextInput(activeEl)) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        try { activeEl.blur(); } catch {}
        showHud("Vimium NORMAL");
      }
      return;
    }

    // 4. Close help overlay on Escape or ?
    if (helpEl && helpEl.classList.contains("show") && (e.key === "Escape" || e.key === "?")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      helpEl.classList.remove("show");
      return;
    }

    if (e.key === "Escape") {
      clearPending();
      hideHud();
      return;
    }

    // 5. Numeric count prefix (1-9, or 0 after digits) with auto-expiry so digits never stick
    if (!pendingKey && (/^[1-9]$/.test(e.key) || (countBuf && /^[0-9]$/.test(e.key)))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      countBuf = (countBuf + e.key).slice(0, 2);
      if (pendingTimer) clearTimeout(pendingTimer);
      pendingTimer = setTimeout(clearPending, 1500);
      return;
    }

    // 6. Two-key chords: gg, gi, gt, gT, yy
    if (pendingKey) {
      const seq = pendingKey + e.key;
      const n = takeCount();
      clearPending();
      if (seq === "gg") {
        e.preventDefault(); e.stopImmediatePropagation();
        scrollToEdge(false);
        return;
      }
      if (seq === "gi") {
        e.preventDefault(); e.stopImmediatePropagation();
        focusTextInput(n);
        return;
      }
      if (seq === "gt") {
        e.preventDefault(); e.stopImmediatePropagation();
        sendHost({ type: "nextTab" });
        return;
      }
      if (seq === "gT") {
        e.preventDefault(); e.stopImmediatePropagation();
        sendHost({ type: "prevTab" });
        return;
      }
      if (seq === "yy") {
        e.preventDefault(); e.stopImmediatePropagation();
        void copyCurrentUrl();
        return;
      }
      return;
    }

    if (e.key === "g" || e.key === "y") {
      e.preventDefault();
      e.stopImmediatePropagation();
      pendingKey = e.key;
      pendingTimer = setTimeout(clearPending, 900);
      return;
    }

    const step = 64;
    switch (e.key) {
      case "j":
        e.preventDefault(); e.stopImmediatePropagation();
        scrollByDelta(0, step * takeCount());
        return;
      case "k":
        e.preventDefault(); e.stopImmediatePropagation();
        scrollByDelta(0, -step * takeCount());
        return;
      case "h":
        e.preventDefault(); e.stopImmediatePropagation();
        scrollByDelta(-step * takeCount(), 0);
        return;
      case "l":
        e.preventDefault(); e.stopImmediatePropagation();
        scrollByDelta(step * takeCount(), 0);
        return;
      case "d":
        e.preventDefault(); e.stopImmediatePropagation();
        scrollByDelta(0, Math.round(window.innerHeight * 0.5) * takeCount());
        return;
      case "u":
        e.preventDefault(); e.stopImmediatePropagation();
        scrollByDelta(0, -Math.round(window.innerHeight * 0.5) * takeCount());
        return;
      case "G":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        scrollToEdge(true);
        return;
      case "f":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        startHints(false);
        return;
      case "F":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        startHints(true);
        return;
      case "H":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        window.history.back();
        return;
      case "L":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        window.history.forward();
        return;
      case "r":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        window.location.reload();
        return;
      case "R":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        sendHost({ type: "hardReload" });
        return;
      case "o":
      case "O":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        sendHost({ type: "focusUrl" });
        return;
      case "t":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        sendHost({ type: "newTab" });
        return;
      case "x":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        sendHost({ type: "closeTab" });
        return;
      case "J":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        sendHost({ type: "prevTab" });
        return;
      case "K":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        sendHost({ type: "nextTab" });
        return;
      case "i":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        passThrough = true;
        showHud("INSERT (pass-through) · Esc to exit", true);
        return;
      case "?":
        e.preventDefault(); e.stopImmediatePropagation();
        takeCount();
        ensureOverlay();
        helpEl.classList.toggle("show");
        return;
    }
  };

  const onViewportChange = () => {
    if (activeHints) cancelHints();
  };

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onViewportChange, { capture: true, passive: true });
  window.addEventListener("resize", onViewportChange, { passive: true });
  window.addEventListener("popstate", onViewportChange);
  window.addEventListener("hashchange", onViewportChange);

  window[HOST_KEY] = {
    version: 1,
    destroy() {
      cancelHints();
      clearPending();
      hideHud();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onViewportChange, { capture: true });
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("popstate", onViewportChange);
      window.removeEventListener("hashchange", onViewportChange);
      if (hostEl) { hostEl.remove(); hostEl = null; shadow = null; hintLayer = null; hudEl = null; helpEl = null; }
      delete window[HOST_KEY];
    },
  };
})();`;
}

export const DESTROY_BROWSER_VIMIUM_SCRIPT =
  `(() => { try { window.__vi3Vimium?.destroy?.(); } catch {} })();`;
