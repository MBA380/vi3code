import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Camera, CodeXml, ExternalLink, Globe, LoaderCircle,
  Minus, MousePointer2, Plus, RefreshCw, RotateCw, Square, X,
} from "lucide-react";
import type {
  DesktopPreviewBridge, DesktopPreviewForwardedShortcut, DesktopPreviewWebviewConfig, PreviewSessionInfo, PreviewStreamEvent, ChatAttachmentInput,
} from "../protocol/types";
import type { ThreadServer } from "../protocol/threadDetails";
import { getCachedPreviewConfig, prewarmPreviewConfig } from "../protocol/previewConfig";
export { prewarmPreviewConfig };
import { useWorkspaceSelector, workspaceStore } from "../state/store";
import {
  DESTROY_BROWSER_VIMIUM_SCRIPT,
  buildBrowserVimiumScript,
  parseBrowserVimiumMessage,
  type BrowserVimiumHostMessage,
} from "../vim/browserVimium";

const BROWSER_VIMIUM_STORAGE_KEY = "vi3code.browserVimium";
const BROWSER_VIMIUM_TOKEN =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `vi3-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const BROWSER_VIMIUM_SCRIPT = buildBrowserVimiumScript(BROWSER_VIMIUM_TOKEN);
const ENSURE_BROWSER_VIMIUM_SCRIPT =
  `if (!window.__vi3Vimium) { ${BROWSER_VIMIUM_SCRIPT} }`;

function loadBrowserVimiumEnabled(): boolean {
  try {
    return localStorage.getItem(BROWSER_VIMIUM_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function saveBrowserVimiumEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(BROWSER_VIMIUM_STORAGE_KEY, String(enabled));
  } catch {}
}

const BROWSER_FORWARDED_SHORTCUTS: ReadonlyArray<DesktopPreviewForwardedShortcut> = [
  // Shift+Esc / Alt+Esc / F6: release browser focus back to Inspector NORMAL mode
  { command: "workspace.focusNext", shortcut: { key: "escape", metaKey: false, ctrlKey: false, shiftKey: true, altKey: false, modKey: false } },
  { command: "workspace.focusNext", shortcut: { key: "escape", metaKey: false, ctrlKey: false, shiftKey: false, altKey: true, modKey: false } },
  { command: "workspace.focusNext", shortcut: { key: "f6", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, modKey: false } },
  // Electron guests have a separate event loop and cannot bubble shortcuts to the host.
  { command: "workspace.focusPrevious", shortcut: { key: "h", metaKey: false, ctrlKey: false, shiftKey: false, altKey: true, modKey: false } },
  { command: "workspace.focusRight", shortcut: { key: "l", metaKey: false, ctrlKey: false, shiftKey: false, altKey: true, modKey: false } },
  { command: "workspace.focusPrevious", shortcut: { key: "h", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, modKey: false } },
  { command: "workspace.focusPrevious", shortcut: { key: "f6", metaKey: false, ctrlKey: false, shiftKey: true, altKey: false, modKey: false } },
  { command: "preview.focusUrl", shortcut: { key: "k", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, modKey: false } },
  { command: "preview.focusUrl", shortcut: { key: "l", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, modKey: false } },
];

export interface BrowserPaneProps {
  readonly threadId: string | null;
  readonly environmentId?: string;
  readonly pendingUrl: string | null;
  readonly onConsumePendingUrl: () => void;
  readonly active: boolean;
  readonly hasPendingChord?: boolean;
}

interface Tab {
  tabId: string;
  runtimeTabId: string;
  serverTabId?: string;
  runtime?: PreviewSessionInfo["runtime"];
  headless?: boolean;
  error?: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomFactor: number;
  history: string[];
  index: number;
  revision: number;
  session?: Promise<PreviewSessionInfo | null>;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(value);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      },
    );
  });
}

const FALLBACK_PORTS = [3000, 5173, 8080, 4173];
const FALLBACK_QUICK_LINKS = [
  "http://127.0.0.1:5173", "http://localhost:3000",
  "http://localhost:8080", "https://github.com/pingdotgg/t3code",
];

export interface BrowserQuickLinkItem {
  readonly url: string;
  readonly label: string;
  readonly port?: number;
  readonly pid?: number;
  readonly processName?: string;
  readonly currentThread?: boolean;
  readonly live: boolean;
}

export function mergeBrowserQuickLinks(
  servers: ReadonlyArray<ThreadServer>,
  threadId?: string | null,
  fallbackUrls: ReadonlyArray<string> = FALLBACK_QUICK_LINKS,
): BrowserQuickLinkItem[] {
  const seen = new Set<string>();
  const currentThreadItems: BrowserQuickLinkItem[] = [];
  const otherLiveItems: BrowserQuickLinkItem[] = [];

  for (const s of servers) {
    if (!s?.url) continue;
    const norm = s.url.replace(/\/+$/, "").toLowerCase();
    const portKey = s.port ? `port:${s.port}` : norm;
    if (seen.has(norm) || seen.has(portKey)) continue;
    seen.add(norm);
    if (s.port) seen.add(portKey);
    const isCurrent = Boolean(threadId && (s.agent?.threadId === threadId || s.terminal?.threadId === threadId));
    const item: BrowserQuickLinkItem = {
      url: s.url,
      label: s.processName ? `${s.processName} :${s.port}` : s.url,
      port: s.port,
      pid: s.pid ?? undefined,
      processName: s.processName ?? undefined,
      currentThread: isCurrent,
      live: true,
    };
    if (isCurrent) currentThreadItems.push(item);
    else otherLiveItems.push(item);
  }

  const liveItems = [...currentThreadItems, ...otherLiveItems];
  if (liveItems.length > 0) return liveItems;

  return fallbackUrls.map((url) => {
    let port: number | undefined;
    try {
      const p = Number(new URL(url).port);
      if (p > 0) port = p;
    } catch {}
    return { url, label: url, port, live: false };
  });
}

function report(error: unknown) {
  workspaceStore.pushToast(error instanceof Error ? error.message : String(error), "error");
}

export function isSelfOriginUrl(
  url: string,
  hostOrigin = typeof window !== "undefined" ? window.location.origin : "",
): boolean {
  if (!url || !hostOrigin || hostOrigin === "null") return false;
  try {
    return new URL(url).origin === hostOrigin;
  } catch {
    return false;
  }
}

function address(input: string) {
  const value = input.trim();
  if (!value || value === "about:blank") return "";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])([:/?#]|$)/i.test(value);
  const candidate = local ? "http://" + value
    : /^[^/:?#]+:\d+([/?#]|$)/.test(value) ? "https://" + value
    : /^[a-z][\w+.-]*:/i.test(value) ? value : "https://" + value;
  try {
    const url = new URL(candidate);
    if (["http:", "https:"].includes(url.protocol)) return url.href;
  } catch {
    // Invalid host or port.
  }
  return "";
}

let nextId = 0;
function makeTab(session?: PreviewSessionInfo): Tab {
  const runtimeTabId = "vi3-" + Date.now() + "-" + ++nextId;
  const url = address(session?.url ?? "");
  return {
    runtimeTabId, tabId: session?.tabId ?? runtimeTabId,
    serverTabId: session?.tabId, runtime: session?.runtime, headless: session?.headless,
    error: session?.errorDescription,
    url, title: session?.title || "", loading: session?.loading ?? !!url,
    canGoBack: !!session?.canGoBack, canGoForward: !!session?.canGoForward, zoomFactor: 1,
    history: url ? [url] : [], index: url ? 0 : -1, revision: 0,
    session: session && Promise.resolve(session),
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function visit(tab: Tab, url: string, threadId: string | null): Tab {
  const history = [...tab.history.slice(0, tab.index + 1), url];
  const session = tab.session ?? (threadId
    ? workspaceStore.getBackend()?.openPreviewSession(threadId, url).catch(error => {
        report(error);
        return null;
      })
    : undefined);
  return {
    ...tab, session, error: undefined, url, history, index: history.length - 1, title: safeHost(url),
    canGoBack: history.length > 1, canGoForward: false, loading: true,
    revision: tab.revision + 1,
  };
}

interface GuestProps {
  threadId: string | null;
  bridge: DesktopPreviewBridge;
  config?: DesktopPreviewWebviewConfig;
  configReady: boolean;
  tab: Tab;
  shown: boolean;
  focusNonce: number;
  vimiumEnabled: boolean;
  onFocusChange: (focused: boolean) => void;
  onVimiumAction: (msg: BrowserVimiumHostMessage) => void;
  update: (id: string, patch: Partial<Tab>) => void;
  open: (url: string, background?: boolean) => void;
}

type ElectronWebviewElement = HTMLElement & {
  getWebContentsId(): number;
  executeJavaScript?(code: string, userGesture?: boolean): Promise<unknown>;
};

function DesktopGuest({
  threadId,
  bridge,
  config,
  configReady,
  tab,
  shown,
  focusNonce,
  vimiumEnabled,
  onFocusChange,
  onVimiumAction,
  update,
  open,
}: GuestProps) {
  const id = tab.runtimeTabId;
  const [created, setCreated] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [initialUrl, setInitialUrl] = useState(tab.url);
  const revision = useRef(tab.revision);
  const attachedIdRef = useRef<number | undefined>(undefined);
  const guestRef = useRef<ElectronWebviewElement | null>(null);
  const lastConsumedFocusNonceRef = useRef(focusNonce);
  const sessionRef = useRef(tab.session);
  const serverTabIdRef = useRef(tab.serverTabId);
  const vimiumEnabledRef = useRef(vimiumEnabled);
  const onFocusChangeRef = useRef(onFocusChange);
  const onVimiumActionRef = useRef(onVimiumAction);
  sessionRef.current = tab.session;
  serverTabIdRef.current = tab.serverTabId;
  vimiumEnabledRef.current = vimiumEnabled;
  onFocusChangeRef.current = onFocusChange;
  onVimiumActionRef.current = onVimiumAction;

  const syncVimium = useCallback((guest: ElectronWebviewElement | null, enabled: boolean, onlyIfMissing = false) => {
    if (!guest?.isConnected || typeof guest.executeJavaScript !== "function") return;
    const code = enabled ? (onlyIfMissing ? ENSURE_BROWSER_VIMIUM_SCRIPT : BROWSER_VIMIUM_SCRIPT) : DESTROY_BROWSER_VIMIUM_SCRIPT;
    void guest.executeJavaScript(code).catch(() => {});
  }, []);
  useEffect(() => {
    if (!initialUrl && tab.url) {
      revision.current = tab.revision;
      setInitialUrl(tab.url);
    }
  }, [initialUrl, tab.url, tab.revision]);

  useEffect(() => {
    let disposed = false;
    if (!initialUrl) return;
    let allocated = false;
    let serverTabId = serverTabIdRef.current;
    const unsubscribe = bridge.onStateChange?.((target, state) => {
      if (target !== id) return;
      if (state.webContentsId === null) {
        attachedIdRef.current = undefined;
        setRegistered(false);
      }
      const patch: Partial<Tab> = {};
      const nav = state.navStatus;
      if (nav) {
        const activeServerTabId = serverTabIdRef.current ?? serverTabId;
        if (threadId && activeServerTabId) {
          void workspaceStore.getBackend()?.reportPreviewStatus?.(threadId, activeServerTabId, nav,
            Boolean(state.canGoBack), Boolean(state.canGoForward)).catch(() => {});
        }
        patch.error = nav.kind === "LoadFailed" ? nav.description : undefined;
        patch.loading = nav.kind === "Loading";
        if (nav.kind !== "Idle") {
          const nextUrl = address(nav.url);
          if (nextUrl) patch.url = nextUrl;
          if (nav.title) patch.title = nav.title;
        }
      } else {
        if (state.url && address(state.url)) patch.url = address(state.url);
        if (state.title != null) patch.title = state.title;
        if (state.isLoading != null) patch.loading = state.isLoading;
      }
      if (state.canGoBack != null) patch.canGoBack = state.canGoBack;
      if (state.canGoForward != null) patch.canGoForward = state.canGoForward;
      if (state.zoomFactor != null) patch.zoomFactor = state.zoomFactor;
      update(id, patch);
    });
    const unlink = bridge.onOpenLink?.(event => {
      if (event.tabId === id) open(event.url, event.background);
    });
    // Skip the discarded effect during React's development mount check.
    const sessionPromise = sessionRef.current
      ? withTimeout(Promise.resolve(sessionRef.current), 2000, null)
      : Promise.resolve(null);
    void sessionPromise.then(async session => {
      if (disposed) return;
      serverTabId = session?.tabId ?? serverTabIdRef.current ?? serverTabId;
      const serverTab = threadId && serverTabId ? { threadId, tabId: serverTabId } : undefined;
      await bridge.createTab(id, { colorScheme: "dark", serverTab });
      allocated = true;
      if (disposed) await bridge.closeTab(id);
      else setCreated(true);
    }).catch(report);
    return () => {
      disposed = true;
      unsubscribe?.();
      unlink?.();
      if (allocated) void bridge.closeTab(id).catch(report);
    };
  }, [bridge, id, update, open, initialUrl, threadId]);

  const attach = useCallback((node: HTMLElement | null) => {
    if (!node) {
      guestRef.current = null;
      return;
    }
    const guest = node as ElectronWebviewElement;
    guestRef.current = guest;
    const register = async (isDomReady: boolean) => {
      if (!guest.isConnected) return;
      let contentsId: number;
      try {
        contentsId = guest.getWebContentsId();
      } catch (error) {
        // Electron throws on did-attach before dom-ready has fired; wait for dom-ready silently.
        if (!isDomReady) return;
        report(error);
        return;
      }
      if (!Number.isInteger(contentsId) || contentsId <= 0 || attachedIdRef.current === contentsId) return;
      attachedIdRef.current = contentsId;
      try {
        await bridge.registerWebview(id, contentsId);
        setRegistered(true);
      } catch (error) {
        attachedIdRef.current = undefined;
        report(error);
      }
    };
    const onDidAttach = () => { void register(false); };
    const onDomReady = () => {
      void register(true);
      syncVimium(guest, vimiumEnabledRef.current, false);
    };
    const onDidNavigate = () => {
      if (vimiumEnabledRef.current) syncVimium(guest, true, true);
    };
    const onConsoleMessage = (event: Event) => {
      const msg = (event as Event & { message?: unknown }).message;
      if (typeof msg !== "string") return;
      const parsed = parseBrowserVimiumMessage(msg, BROWSER_VIMIUM_TOKEN);
      if (parsed) onVimiumActionRef.current(parsed);
    };
    const onFocus = () => {
      onFocusChangeRef.current(true);
      workspaceStore.setActivePane("inspector");
      workspaceStore.setActiveRegion("browser-viewport");
      workspaceStore.setVimMode("INSERT");
    };
    const onBlur = () => {
      onFocusChangeRef.current(false);
      const state = workspaceStore.getState();
      if (state.activePane === "inspector" && state.activeRegion === "browser-viewport" && state.vimMode === "INSERT") {
        workspaceStore.setVimMode("NORMAL");
      }
    };
    guest.addEventListener("did-attach", onDidAttach);
    guest.addEventListener("dom-ready", onDomReady);
    guest.addEventListener("did-navigate", onDidNavigate);
    guest.addEventListener("did-finish-load", onDidNavigate);
    guest.addEventListener("console-message", onConsoleMessage);
    guest.addEventListener("focus", onFocus);
    guest.addEventListener("blur", onBlur);
    return () => {
      guest.removeEventListener("did-attach", onDidAttach);
      guest.removeEventListener("dom-ready", onDomReady);
      guest.removeEventListener("did-navigate", onDidNavigate);
      guest.removeEventListener("did-finish-load", onDidNavigate);
      guest.removeEventListener("console-message", onConsoleMessage);
      guest.removeEventListener("focus", onFocus);
      guest.removeEventListener("blur", onBlur);
      if (document.activeElement === guest) onBlur();
    };
  }, [bridge, id, syncVimium]);

  useEffect(() => {
    if (registered) syncVimium(guestRef.current, vimiumEnabled);
  }, [registered, vimiumEnabled, syncVimium]);

  useEffect(() => {
    if (!shown) {
      // Advance consumed nonce while hidden so switching back to this tab later never steals focus.
      lastConsumedFocusNonceRef.current = focusNonce;
      return;
    }
    if (focusNonce === 0 || focusNonce === lastConsumedFocusNonceRef.current) return;
    lastConsumedFocusNonceRef.current = focusNonce;
    const raf = requestAnimationFrame(() => {
      const state = workspaceStore.getState();
      if (!state.activeModal && state.activePane === "inspector" && state.activeRegion === "browser-viewport") {
        guestRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [focusNonce, shown]);

  useEffect(() => {
    if (registered) void bridge.setShown?.(id, shown).catch(report);
  }, [bridge, id, registered, shown]);

  useEffect(() => {
    if (!registered || revision.current === tab.revision) return;
    revision.current = tab.revision;
    void bridge.navigate(id, tab.url).catch(report);
  }, [registered, bridge, id, tab.revision, tab.url]);

  // Changing src on bridge events would reload redirects and break native history.
  return created && configReady && initialUrl ? React.createElement("webview", {
    ref: attach, src: initialUrl, partition: config?.partition,
    preload: config?.preloadUrl ?? config?.preloadPath ?? config?.preload ?? undefined,
    webpreferences: config?.webPreferences, allowpopups: "true",
    style: { width: "100%", height: "100%" },
  }) : null;
}

const buttonClass = "shrink-0 rounded p-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:cursor-default";
function control(label: string, icon: React.ReactNode, run?: () => unknown) {
  return <button type="button" title={label} aria-label={label} className={buttonClass}
    disabled={!run} onClick={() => { if (run) void Promise.resolve(run()).catch(report); }}>
    {icon}
  </button>;
}

export const BrowserPane: React.FC<BrowserPaneProps> = props => (
  <ThreadBrowser key={JSON.stringify([props.environmentId, props.threadId])} {...props} />
);

function ThreadBrowser({ threadId, environmentId, pendingUrl, onConsumePendingUrl, active, hasPendingChord = false }: BrowserPaneProps) {
  const desktopPreview = window.desktopBridge?.preview;
  const envKey = environmentId || "local";
  const initialCachedConfig = getCachedPreviewConfig(envKey);
  const [config, setConfig] = useState<DesktopPreviewWebviewConfig | undefined>(initialCachedConfig);
  const [configReady, setConfigReady] = useState<boolean>(!desktopPreview?.getPreviewConfig || Boolean(initialCachedConfig));
  const [tabs, setTabs] = useState<Tab[]>(() => [makeTab()]);
  const [activeTabId, select] = useState<string>(() => tabs[0]?.tabId ?? "");
  const [draft, setDraft] = useState<string | null>(null);
  const [vimiumEnabled, setVimiumEnabled] = useState<boolean>(loadBrowserVimiumEnabled);
  const [guestFocused, setGuestFocused] = useState(false);
  const [urlFocused, setUrlFocused] = useState(false);
  const [landingIdx, setLandingIdx] = useState(0);
  const [guestFocusNonce, setGuestFocusNonce] = useState(0);
  const [discoveredServers, setDiscoveredServers] = useState<readonly ThreadServer[]>([]);
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const backend = workspaceStore.getBackend();
    setDiscoveredServers([]);
    return backend?.subscribeServers?.((all) => {
      setDiscoveredServers(Array.isArray(all) ? all : []);
    });
  }, [threadId, envKey]);

  const quickLinkItems = useMemo(
    () => mergeBrowserQuickLinks(discoveredServers, threadId),
    [discoveredServers, threadId],
  );
  const quickLinksRef = useRef(quickLinkItems);
  quickLinksRef.current = quickLinkItems;

  useEffect(() => {
    setLandingIdx((i) => Math.max(0, Math.min(i, Math.max(0, quickLinkItems.length - 1))));
  }, [quickLinkItems.length]);
  const region = useWorkspaceSelector(state => state.activeRegion);
  const focusRequest = useWorkspaceSelector(state => state.focusRequest);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const input = useRef<HTMLInputElement>(null);
  const tab = tabs.find(item => item.tabId === activeTabId || item.serverTabId === activeTabId) ?? tabs[0];

  // Clear guest focus indicator when switching tabs or leaving the browser pane.
  // Do NOT depend on tab?.url: redirects/SPAs change tab.url while the webview stays focused.
  useLayoutEffect(() => {
    const guest = document.activeElement;
    if (guest instanceof HTMLElement && guest.tagName === "WEBVIEW" && viewport.current?.contains(guest) &&
        (!active || guest.closest("[hidden]"))) {
      guest.blur();
    }
    if (!active || document.activeElement?.tagName !== "WEBVIEW") setGuestFocused(false);
  }, [activeTabId, active]);

  const releaseGuest = useCallback(() => {
    if (document.activeElement?.tagName === "WEBVIEW") (document.activeElement as HTMLElement).blur();
    setGuestFocused(false);
    workspaceStore.setVimMode("NORMAL");
    viewport.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!active || !desktopPreview?.setForwardedShortcuts) return;
    void desktopPreview.setForwardedShortcuts(BROWSER_FORWARDED_SHORTCUTS).catch(() => {});
    const unsubMenu = window.desktopBridge?.onMenuAction?.((action) => {
      const state = workspaceStore.getState();
      if (state.activeModal || state.activePane !== "inspector" || state.inspectorTab !== "browser") return;
      if (action === "workspace.focusNext") {
        releaseGuest();
      } else if (action === "workspace.focusPrevious" || action === "workspace.focusRight") {
        releaseGuest();
        workspaceStore.focusDirection(action === "workspace.focusPrevious" ? "left" : "right");
      } else if (action === "preview.focusUrl") {
        releaseGuest();
        workspaceStore.focusPane("inspector", "browser-address");
      }
    });
    return () => {
      unsubMenu?.();
      void desktopPreview.setForwardedShortcuts?.([]).catch(() => {});
    };
  }, [active, desktopPreview, releaseGuest]);

  useEffect(() => {
    let disposed = false;
    const backend = workspaceStore.getBackend();
    const queued: PreviewStreamEvent[] = [];
    let loaded = false;
    function apply(event: PreviewStreamEvent) {
      if (disposed || ("snapshot" in event ? event.snapshot.threadId : event.threadId) !== threadId) return;
      if (!loaded) { queued.push(event); return; }
      if (event.type === "closed") {
        const curr = tabsRef.current;
        const closedIdx = curr.findIndex(item => item.serverTabId === event.tabId);
        const currentActiveTabId = activeTabIdRef.current;
        const wasActive =
          closedIdx >= 0 &&
          (curr[closedIdx]!.tabId === currentActiveTabId ||
            curr[closedIdx]!.serverTabId === currentActiveTabId);
        const blank = makeTab();
        const nextList = curr.filter(item => item.serverTabId !== event.tabId);
        if (!nextList.length) nextList.push(blank);
        setTabs(items => {
          const remaining = items.filter(item => item.serverTabId !== event.tabId);
          return remaining.length ? remaining : [blank];
        });
        if (wasActive) {
          select(nextList[Math.min(closedIdx, nextList.length - 1)]!.tabId);
        }
      } else if (event.type === "failed") {
        setTabs(items => items.map(item => item.serverTabId === event.tabId ? {
          ...item, loading: false, error: event.description || "Navigation failed",
          url: address(event.url) || item.url, title: event.title || item.title,
          canGoBack: event.canGoBack ?? item.canGoBack, canGoForward: event.canGoForward ?? item.canGoForward,
        } : item));
      } else {
        const snap = event.snapshot;
        const next = makeTab(snap);
        const curr = tabsRef.current;
        const alreadyKnown = curr.some(item => item.serverTabId === snap.tabId);
        const hasPendingLocal =
          !alreadyKnown &&
          curr.some(item => !item.serverTabId && Boolean(item.session));
        setTabs(items => {
          const existingByServer = items.find(item => item.serverTabId === snap.tabId);
          if (existingByServer) {
            return items.map(item => {
              if (item.serverTabId !== snap.tabId) return item;
              const resolvedUrl = next.url || item.url;
              const changed = Boolean(next.url) && item.url !== next.url;
              const history = changed ? [...item.history.slice(0, item.index + 1), next.url] : item.history;
              return {
                ...item,
                url: resolvedUrl,
                title: next.title || item.title,
                loading: next.loading,
                error: next.error,
                runtime: snap.runtime ?? item.runtime,
                headless: snap.headless ?? item.headless,
                canGoBack: snap.canGoBack,
                canGoForward: snap.canGoForward,
                history,
                index: changed ? history.length - 1 : item.index,
              };
            });
          }
          // If a local tab just called preview.open and its stream event arrived before the RPC
          // reply, bind serverTabId onto that existing local tab instead of spawning a duplicate.
          const pendingLocal =
            items.find(item => !item.serverTabId && Boolean(item.session) && Boolean(next.url) && item.url === next.url) ??
            items.find(item => !item.serverTabId && Boolean(item.session));
          if (pendingLocal) {
            return items.map(item =>
              item !== pendingLocal
                ? item
                : {
                    ...item,
                    serverTabId: snap.tabId,
                    url: item.url || next.url,
                    title: item.title || next.title,
                    runtime: snap.runtime ?? item.runtime,
                    headless: snap.headless ?? item.headless,
                    canGoBack: snap.canGoBack ?? item.canGoBack,
                    canGoForward: snap.canGoForward ?? item.canGoForward,
                  },
            );
          }
          return [...items, next];
        });
        if (snap.reveal && !hasPendingLocal) select(snap.tabId);
      }
    }
    const unsubscribe = threadId ? backend?.subscribePreviewEvents?.(apply) : undefined;
    if (desktopPreview?.getPreviewConfig) {
      void withTimeout(
        prewarmPreviewConfig(envKey).catch((err) => {
          report(err);
          return undefined;
        }),
        4000,
        undefined,
      ).then((settings) => {
        if (disposed) return;
        if (settings) setConfig(settings);
        setConfigReady(true);
      });
    } else {
      setConfigReady(true);
    }
    if (threadId && backend) {
      void withTimeout(
        backend.listPreviewSessions(threadId).catch((err) => {
          report(err);
          return [] as ReadonlyArray<PreviewSessionInfo>;
        }),
        4000,
        [] as ReadonlyArray<PreviewSessionInfo>,
      ).then((sessions) => {
        if (disposed) return;
        if (sessions && sessions.length > 0) {
          const restored = sessions.map(makeTab);
          let replacedBlank = false;
          setTabs((current) => {
            const onlyBlank = current.length === 1 && !current[0]!.url && !current[0]!.session;
            if (onlyBlank) {
              replacedBlank = true;
              return restored;
            }
            const existingServerIds = new Set(current.map((t) => t.serverTabId).filter(Boolean));
            const additions = restored.filter((t) => !t.serverTabId || !existingServerIds.has(t.serverTabId));
            return additions.length ? [...current, ...additions] : current;
          });
          const revealId = sessions.find((s) => s.reveal)?.tabId;
          if (revealId) select(revealId);
          else if (replacedBlank && restored[0]) select(restored[0].tabId);
        }
        loaded = true;
        queued.forEach(apply);
        queued.length = 0;
      });
    } else {
      loaded = true;
    }
    return () => { disposed = true; unsubscribe?.(); };
  }, [threadId, envKey, desktopPreview]);

  // A local open and its stream event may arrive in either order. Keep the mounted guest.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const attachedSessionsRef = useRef(new Set<string>());
  useEffect(() => {
    for (const item of tabs) {
      if (!item.session || item.serverTabId || attachedSessionsRef.current.has(item.runtimeTabId)) continue;
      const runtimeTabId = item.runtimeTabId;
      attachedSessionsRef.current.add(runtimeTabId);
      void item.session.then(session => {
        attachedSessionsRef.current.delete(runtimeTabId);
        if (!mountedRef.current) return;
        setTabs(items => {
          if (!session) return items.map(t => t.runtimeTabId === runtimeTabId ? { ...t, session: undefined } : t);
          const streamed = items.find(t => t.runtimeTabId !== runtimeTabId && t.serverTabId === session.tabId);
          return items
            .filter(t => t !== streamed)
            .map(t => t.runtimeTabId !== runtimeTabId ? t : {
              ...t,
              serverTabId: session.tabId,
              runtime: streamed?.runtime ?? session.runtime ?? t.runtime,
              headless: streamed?.headless ?? session.headless ?? t.headless,
              url: streamed?.url || t.url,
              title: streamed?.title || t.title,
              loading: streamed?.loading ?? t.loading,
              canGoBack: streamed?.canGoBack ?? t.canGoBack,
              canGoForward: streamed?.canGoForward ?? t.canGoForward,
              error: streamed?.error ?? t.error,
            });
        });
      });
    }
  }, [tabs]);

  const update = useCallback((id: string, patch: Partial<Tab>) => {
    setTabs(items => items.map(item => item.runtimeTabId === id ? { ...item, ...patch } : item));
  }, []);

  const open = useCallback((raw = "", background = false) => {
    const url = address(raw);
    if (raw && !url) return report("Enter an HTTP or HTTPS address.");
    if (!desktopPreview && url && isSelfOriginUrl(url)) {
      return report("Cannot preview the vi3code host origin inside itself.");
    }
    const next = url ? visit(makeTab(), url, threadId) : makeTab();
    setTabs(items => [...items, next]);
    if (!background) select(next.tabId);
  }, [threadId, desktopPreview]);

  const navigate = useCallback((raw: string): boolean => {
    const url = address(raw);
    if (!url) {
      report("Enter an HTTP or HTTPS address.");
      return false;
    }
    if (!desktopPreview && isSelfOriginUrl(url)) {
      report("Cannot preview the vi3code host origin inside itself.");
      return false;
    }
    if (tab) update(tab.runtimeTabId, visit(tab, url, threadId));
    else open(url);
    return true;
  }, [tab, threadId, desktopPreview, update, open]);

  const consumed = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingUrl) consumed.current = null;
    if (!tab || !pendingUrl || consumed.current === pendingUrl) return;
    consumed.current = pendingUrl;
    navigate(pendingUrl);
    onConsumePendingUrl();
  }, [tab, pendingUrl, navigate, onConsumePendingUrl]);

  useLayoutEffect(() => {
    if (!active) input.current?.blur();
    setDraft(null);
  }, [activeTabId, active]);

  useLayoutEffect(() => {
    if (!active || workspaceStore.getState().activeModal) return;
    if (region === "browser-address") {
      input.current?.focus({ preventScroll: true });
    } else if (region === "browser-viewport" && (focusRequest?.region === "browser-viewport" ||
        document.activeElement === document.body)) {
      viewport.current?.focus({ preventScroll: true });
    }
  }, [active, region, focusRequest, !!tab]);
  useLayoutEffect(() => {
    const field = input.current;
    return () => { if (field && document.activeElement === field) field.blur(); };
  }, [!!tab]);

  const close = useCallback((item: Tab) => {
    const curr = tabsRef.current;
    const idx = curr.findIndex(other => other.runtimeTabId === item.runtimeTabId);
    const blank = makeTab();
    setTabs(items => {
      const remaining = items.filter(other => other.runtimeTabId !== item.runtimeTabId);
      return remaining.length ? remaining : [blank];
    });
    if (item.tabId === activeTabId || (item.serverTabId && item.serverTabId === activeTabId)) {
      const remaining = curr.filter(other => other.runtimeTabId !== item.runtimeTabId);
      const next = remaining.length ? remaining[Math.min(Math.max(0, idx), remaining.length - 1)]! : blank;
      select(next.tabId);
    }
    const backend = workspaceStore.getBackend();
    if (!threadId || !backend) return;
    if (item.serverTabId) {
      void backend.closePreviewSession(threadId, item.serverTabId).catch(report);
    } else if (item.session) {
      void item.session.then(session => {
        if (session) return backend.closePreviewSession(threadId, session.tabId);
      }).catch(report);
    }
  }, [activeTabId, threadId]);

  const switchTab = useCallback((delta: -1 | 1, focusPageIfLoaded = false) => {
    const curr = tabsRef.current;
    if (curr.length <= 1) return;
    const idx = curr.findIndex(t => t.tabId === activeTabId || t.serverTabId === activeTabId);
    const base = idx >= 0 ? idx : 0;
    const target = curr[(base + delta + curr.length) % curr.length]!;
    select(target.tabId);
    if (focusPageIfLoaded && target.url && desktopPreview) {
      setGuestFocusNonce(n => n + 1);
    }
  }, [activeTabId, desktopPreview]);

  // Vim keyboard navigation for the Browser pane in NORMAL mode (including the New Tab landing page).
  useEffect(() => {
    if (!active || !tab || guestFocused || urlFocused || hasPendingChord) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const store = workspaceStore.getState();
      if (store.activeModal !== null || store.vimMode !== "NORMAL") return;
      if (event.target instanceof HTMLElement) {
        const tag = event.target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          tag === "WEBVIEW" ||
          tag === "BUTTON" ||
          tag === "A" ||
          event.target.closest("button, a")
        )
          return;
      }
      if (event.metaKey || event.altKey) return;
      if (event.ctrlKey) {
        if (!event.shiftKey && event.key.toLowerCase() === "l") {
          event.preventDefault();
          event.stopImmediatePropagation();
          input.current?.focus();
        }
        return;
      }

      const consume = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };

      const isLanding = !tab.url;
      switch (event.key) {
        case "o":
        case "O":
        case "/":
          consume();
          input.current?.focus();
          return;
        case "t":
          consume();
          open();
          workspaceStore.focusPane("inspector", "browser-address");
          return;
        case "x":
          consume();
          close(tab);
          return;
        case "J":
          if (tabsRef.current.length > 1) {
            consume();
            switchTab(-1, false);
          }
          return;
        case "K":
          if (tabsRef.current.length > 1) {
            consume();
            switchTab(1, false);
          }
          return;
        case "v":
          if (desktopPreview) {
            consume();
            const next = !vimiumEnabled;
            setVimiumEnabled(next);
            saveBrowserVimiumEnabled(next);
            workspaceStore.pushToast(next ? "Browser Vimium enabled" : "Browser Vimium disabled", "info");
          }
          return;
        case "i":
        case "a":
          consume();
          if (isLanding) {
            input.current?.focus();
          } else if (desktopPreview) {
            setGuestFocusNonce((n) => n + 1);
          } else {
            input.current?.focus();
          }
          return;
        case "Enter":
          consume();
          if (isLanding) {
            const links = quickLinksRef.current;
            const item = links[Math.min(landingIdx, Math.max(0, links.length - 1))];
            if (item?.url) navigate(item.url);
          } else if (desktopPreview) {
            setGuestFocusNonce((n) => n + 1);
          }
          return;
        case "j":
        case "ArrowDown":
          if (isLanding) {
            consume();
            setLandingIdx((i) => Math.min(Math.max(0, quickLinksRef.current.length - 1), i + 1));
          }
          return;
        case "k":
        case "ArrowUp":
          if (isLanding) {
            consume();
            setLandingIdx((i) => Math.max(0, i - 1));
          }
          return;
        case "G":
        case "End":
          if (isLanding) {
            consume();
            setLandingIdx(Math.max(0, quickLinksRef.current.length - 1));
          }
          return;
        case "Home":
          if (isLanding) {
            consume();
            setLandingIdx(0);
          }
          return;
        case "H":
          if (!isLanding && tab.canGoBack) {
            consume();
            if (desktopPreview) void desktopPreview.goBack(tab.runtimeTabId).catch(report);
            else {
              const nextIdx = tab.index - 1;
              if (tab.history[nextIdx]) {
                update(tab.runtimeTabId, {
                  index: nextIdx, url: tab.history[nextIdx], title: safeHost(tab.history[nextIdx]),
                  canGoBack: nextIdx > 0, canGoForward: nextIdx < tab.history.length - 1, loading: true,
                  revision: tab.revision + 1,
                });
              }
            }
          }
          return;
        case "L":
          if (!isLanding && tab.canGoForward) {
            consume();
            if (desktopPreview) void desktopPreview.goForward(tab.runtimeTabId).catch(report);
            else {
              const nextIdx = tab.index + 1;
              if (tab.history[nextIdx]) {
                update(tab.runtimeTabId, {
                  index: nextIdx, url: tab.history[nextIdx], title: safeHost(tab.history[nextIdx]),
                  canGoBack: nextIdx > 0, canGoForward: nextIdx < tab.history.length - 1, loading: true,
                  revision: tab.revision + 1,
                });
              }
            }
          }
          return;
        case "r":
          if (!isLanding) {
            consume();
            if (desktopPreview) void desktopPreview.refresh(tab.runtimeTabId).catch(report);
            else update(tab.runtimeTabId, { revision: tab.revision + 1, loading: true });
          }
          return;
        default:
          if (isLanding && /^[1-9]$/.test(event.key)) {
            const targetItem = quickLinksRef.current[Number(event.key) - 1];
            if (targetItem?.url) {
              consume();
              setLandingIdx(Number(event.key) - 1);
              navigate(targetItem.url);
            }
          }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active, tab, guestFocused, urlFocused, hasPendingChord, landingIdx, vimiumEnabled, desktopPreview, open, close, switchTab, navigate, update]);

  if (!tab) return <div className="p-4">Loading browser…</div>;
  const id = tab.runtimeTabId;
  function move(delta: number) {
    if (desktopPreview) return delta < 0 ? desktopPreview.goBack(id) : desktopPreview.goForward(id);
    const index = tab.index + delta;
    if (!tab.history[index]) return;
    update(id, {
      index, url: tab.history[index], title: safeHost(tab.history[index]),
      canGoBack: index > 0, canGoForward: index < tab.history.length - 1, loading: true,
      revision: tab.revision + 1,
    });
  }
  const external = () => window.desktopBridge?.openExternal
    ? window.desktopBridge.openExternal(tab.url)
    : window.open(tab.url, "_blank", "noopener,noreferrer");
  const desktop = desktopPreview;
  async function pickElement() {
    if (!threadId) return;
    const result = await desktop?.pickElement?.(id);
    if (!result) return;
    const {annotation} = result;
    if (result.screenshotFailed) workspaceStore.pushToast("Could not include the annotation screenshot", "warning");
    const text = [
      "Browser annotation: " + (annotation.pageTitle || tab.title || "Untitled"),
      "URL: " + annotation.pageUrl,
      "Comment: " + annotation.comment,
      ...(annotation.elements ?? []).map(({element}, i) => {
        const source = element?.source;
        return "Element " + (i + 1) + ": " + [
          element?.tagName && "<" + element.tagName + ">",
          element?.selector && "selector " + element.selector,
          element?.componentName && "component " + element.componentName,
          source?.fileName && source.fileName + (source.lineNumber != null ? ":" + source.lineNumber : ""),
        ].filter(Boolean).join(" · ");
      }),
    ].join("\n");
    const attachments: ChatAttachmentInput[] = [];
    const dataUrl = annotation.screenshot?.dataUrl;
    if (dataUrl) {
      const payload = dataUrl.slice(dataUrl.indexOf(",") + 1).replace(/=+$/, "");
      attachments.push({id: annotation.id, name:"annotation.png", mimeType:"image/png", dataUrl,
        sizeBytes: Math.floor(payload.length * 3 / 4)});
    }
    if (result.submission === "send") {
      if (await workspaceStore.sendMessage(threadId, text, {attachments}))
        workspaceStore.pushToast("Sent element annotation", "success");
    } else {
      workspaceStore.injectComposerDraft(threadId, text, attachments);
      workspaceStore.pushToast("Attached element annotation to composer", "info");
    }
  }
  async function captureScreenshot() {
    const result = await desktop?.captureScreenshot?.(id);
    if (!result) return;
    if (!("path" in result)) return report(result.error || result.message || result.reason || "Screenshot failed");
    if (!result.path) return report("Screenshot path unavailable");
    if (desktop?.copyArtifactToClipboard) {
      try {
        await desktop.copyArtifactToClipboard(result.path);
        workspaceStore.pushToast("Screenshot saved & copied: " + result.path.split(/[\\/]/).pop(), "success");
      } catch {
        workspaceStore.pushToast("Copy failed. Screenshot saved at " + result.path, "warning");
      }
    } else workspaceStore.pushToast("Screenshot saved: " + result.path, "success");
  }
  return <section aria-label="Browser preview" className="flex h-full min-h-0 min-w-0 flex-col bg-[var(--bg-panel)] text-xs text-[var(--text-secondary)]">
    <div className="flex shrink-0 items-center overflow-x-auto border-b border-[var(--border)]">
      {tabs.map(item => <div key={item.runtimeTabId}
        className={"flex shrink-0 items-center border-r border-[var(--border)] " +
          (item === tab ? "bg-[var(--bg-active)] text-[var(--accent)]" : "")}>
        <button className="flex items-center gap-2 p-2" title={item.url} aria-pressed={item === tab}
          onClick={() => select(item.tabId)}>
          {item.loading ? <LoaderCircle className="animate-spin" size={13}/> : <Globe size={13}/>}
          <span className="max-w-32 truncate">{item.title || item.url || "New tab"}</span>
        </button>
        {control("Close tab", <X size={13}/>, () => close(item))}
      </div>)}
      {control("New tab", <Plus size={15}/>, () => open())}
    </div>
    <form className="flex shrink-0 items-center gap-0.5 p-1" onSubmit={event => {
      event.preventDefault();
      if (navigate(draft ?? tab.url)) input.current?.blur();
    }}>
      {control("Back", <ArrowLeft size={15}/>, tab.canGoBack ? () => move(-1) : undefined)}
      {control("Forward", <ArrowRight size={15}/>, tab.canGoForward ? () => move(1) : undefined)}
      {desktop && tab.loading
        ? control("Stop", <Square size={14}/>, () => desktop.stopLoading(id))
        : control("Reload", <RotateCw size={15}/>, tab.url ? () => desktop
          ? desktop.refresh(id) : update(id, { revision: tab.revision + 1, loading: true }) : undefined)}
      <input ref={input} aria-label="Address" placeholder="Enter URL or localhost:port" spellCheck={false}
        className="min-w-0 flex-1 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 py-1 outline-none focus:border-[var(--accent)]"
        value={draft ?? tab.url} onChange={event => setDraft(event.target.value)}
        data-inspector-region="browser-address"
        onFocus={event => {
          setUrlFocused(true);
          workspaceStore.setActivePane("inspector");
          workspaceStore.setActiveRegion("browser-address");
          workspaceStore.setVimMode("INSERT");
          event.currentTarget.select();
        }}
        onBlur={() => {
          setUrlFocused(false);
          setDraft(null);
          const state = workspaceStore.getState();
          if (state.activePane === "inspector" && state.activeRegion === "browser-address") {
            workspaceStore.setActiveRegion("browser-viewport");
          }
          if (state.vimMode === "INSERT") workspaceStore.setVimMode("NORMAL");
        }}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || event.defaultPrevented) return;
          const ctrl = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
          if (event.key === "Escape" || (ctrl && event.key === "j")) {
            event.preventDefault();
            workspaceStore.focusDirection("down");
          } else if (ctrl && event.key === "h") {
            event.preventDefault();
            event.currentTarget.blur();
            workspaceStore.focusDirection("left");
          }
        }}/>
      {!desktop && (tab.headless || tab.runtime === "server") && <span className="rounded bg-[var(--bg-elevated)] px-2 py-1">Server browser</span>}
      {control("Open external", <ExternalLink size={15}/>, tab.url ? external : undefined)}
    </form>
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--border)] px-2 pb-1.5">
      {quickLinkItems.some((item) => item.live)
        ? quickLinkItems.filter((item) => item.live).slice(0, 6).map((item) => (
          <span key={item.url} className="inline-flex items-center rounded-full bg-[var(--bg-elevated)] border border-[var(--border)]/70">
            <button
              type="button"
              title={`${item.processName || "Local server"} · ${item.url}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 hover:text-[var(--accent)] cursor-pointer"
              onClick={() => navigate(item.url)}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${item.currentThread ? "bg-[var(--green)]" : "bg-[var(--accent)]"}`} />
              <span>{item.processName ? `${item.processName}` : ""}:{item.port ?? ""}</span>
            </button>
            {item.pid != null && item.pid > 0 && workspaceStore.getBackend()?.stopServer && (
              <button
                type="button"
                aria-label={`Stop server on port ${item.port}`}
                title={`Stop server on port ${item.port}`}
                onClick={() => {
                  if (confirm(`Stop ${item.processName || "server"} on port ${item.port}?`)) {
                    void workspaceStore.getBackend()?.stopServer?.(item.pid!, item.port ?? 0).catch(report);
                  }
                }}
                className="pr-1.5 pl-0.5 py-0.5 text-[var(--text-muted)] hover:text-[var(--red)] cursor-pointer"
              >
                <Square size={9} />
              </button>
            )}
          </span>
        ))
        : FALLBACK_PORTS.map(port => (
          <button
            key={port}
            type="button"
            className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 hover:text-[var(--accent)] cursor-pointer"
            onClick={() => navigate("localhost:" + port)}
          >
            :{port}
          </button>
        ))}
      {desktop && tab.url && <>
        {control("Hard reload", <RefreshCw size={14}/>, desktop.hardReload && (() => desktop.hardReload?.(id)))}
        {control("Zoom out", <Minus size={14}/>, desktop.zoomOut && (() => desktop.zoomOut?.(id)))}
        {control("Reset zoom", Math.round(tab.zoomFactor * 100) + "%", desktop.resetZoom && (() => desktop.resetZoom?.(id)))}
        {control("Zoom in", <Plus size={14}/>, desktop.zoomIn && (() => desktop.zoomIn?.(id)))}
        {control("Pick element", <MousePointer2 size={14}/>, desktop.pickElement && threadId ? pickElement : undefined)}
        {control("Capture screenshot", <Camera size={14}/>, desktop.captureScreenshot && captureScreenshot)}
        {control("DevTools", <CodeXml size={14}/>, desktop.openDevTools && (() => desktop.openDevTools?.(id)))}
      </>}
      {desktop && (
        <button
          type="button"
          aria-pressed={vimiumEnabled}
          title={
            vimiumEnabled
              ? "Browser Vimium ON (v to toggle · f/F hints · j/k/h/l/d/u/gg/G scroll · J/K/gT/gt tabs · H/L history · gi input · i pass-through · ? help)"
              : "Browser Vimium OFF (v to toggle). Click to enable in-page Vimium navigation."
          }
          onClick={() => {
            const next = !vimiumEnabled;
            setVimiumEnabled(next);
            saveBrowserVimiumEnabled(next);
            workspaceStore.pushToast(next ? "Browser Vimium enabled" : "Browser Vimium disabled", "info");
          }}
          className={`ml-auto rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors cursor-pointer ${
            vimiumEnabled
              ? "border-[var(--accent)]/60 bg-[var(--accent-soft)]/50 text-[var(--accent)]"
              : "border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          Vim {vimiumEnabled ? "ON" : "OFF"}
        </button>
      )}
    </div>
    {/* Live Keyboard Focus Banner — unmistakably shows when keyboard input is captured inside the browser */}
    <div
      data-browser-focus-state={guestFocused ? "in-page" : urlFocused ? "url" : active ? "normal" : "inactive"}
      className={`flex shrink-0 items-center justify-between gap-2 px-2.5 py-1 border-b font-mono text-[10.5px] transition-colors ${
        guestFocused
          ? "bg-[var(--accent)]/18 border-[var(--accent)]/70 text-[var(--accent)]"
          : urlFocused
            ? "bg-[var(--amber)]/14 border-[var(--amber)]/60 text-[var(--amber)]"
            : active
              ? "bg-[var(--bg-elevated)]/80 border-[var(--border-focus)]/50 text-[var(--text-secondary)]"
              : "bg-[var(--bg-sidebar)]/50 border-[var(--border)] text-[var(--text-muted)]"
      }`}
    >
      <div className="flex items-center gap-1.5 min-w-0 truncate">
        <span
          className={`inline-block w-2 h-2 rounded-full shrink-0 ${
            guestFocused
              ? "bg-[var(--green)] shadow-[0_0_6px_var(--green)] animate-pulse"
              : urlFocused
                ? "bg-[var(--amber)]"
                : active
                  ? "bg-[var(--accent)]"
                  : "bg-[var(--text-muted)]/40"
          }`}
        />
        {guestFocused ? (
          <span className="truncate font-semibold">
            IN BROWSER{desktop && vimiumEnabled ? " · ? help" : ""}
          </span>
        ) : urlFocused ? (
          <span className="truncate font-semibold">URL BAR · Enter go · Esc normal</span>
        ) : active ? (
          <span className="truncate">
            {!tab.url
              ? "NEW TAB · J/K tabs · j/k move · Enter open · o URL"
              : "BROWSER · J/K tabs · i/Enter page · o URL"}
          </span>
        ) : (
          <span className="truncate">Browser unfocused · gb to focus</span>
        )}
      </div>
      {guestFocused ? (
        <button
          type="button"
          title="Return to workspace (Shift+Esc)"
          onMouseDown={event => event.preventDefault()}
          onClick={releaseGuest}
          className="shrink-0 rounded-full border border-[var(--accent)]/60 bg-[var(--bg-panel)]/80 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          Return to workspace (Shift+Esc)
        </button>
      ) : active && !urlFocused && tab.url && desktop ? (
        <button
          type="button"
          title="Focus inside web page (Enter or i)"
          onClick={() => setGuestFocusNonce((n) => n + 1)}
          className="shrink-0 rounded border border-[var(--border)] bg-[var(--bg-app)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)]/60 cursor-pointer"
        >
          Enter → page
        </button>
      ) : null}
    </div>
    {tab.error && <div role="alert" className="break-words px-3 py-2 text-[var(--red)]">{tab.error}</div>}
    <div
      ref={viewport}
      tabIndex={-1}
      data-inspector-region="browser-viewport"
      className={`min-h-0 flex-1 overflow-auto outline-none transition-shadow ${
        guestFocused
          ? "ring-2 ring-inset ring-[var(--accent)]"
          : active && !urlFocused
            ? "ring-1 ring-inset ring-[var(--border-focus)]/50"
            : ""
      }`}
    >
      {!tab.url && <div className="mx-auto max-w-sm px-5 py-8">
        <Globe className="mb-3 text-[var(--accent)]" size={26}/>
        <h3 className="mb-1.5 text-base font-semibold text-[var(--text-primary)]">Browser preview</h3>
        <p className="mb-4 leading-5">Enter an address above or choose a quick link with <kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">j</kbd>/<kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">k</kbd> + <kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">Enter</kbd> or <kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">1</kbd>-<kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">4</kbd>.
          {!desktop && " If a site blocks embedded previews, open it in a new tab."}</p>
        {quickLinkItems.map((item, idx) => {
          const isSelected = active && !urlFocused && idx === landingIdx;
          return (
            <div key={item.url} className="mb-2 flex items-center gap-1.5">
              <button
                type="button"
                data-quick-link-idx={idx}
                aria-current={isSelected ? "true" : undefined}
                onMouseEnter={() => setLandingIdx(idx)}
                onClick={() => navigate(item.url)}
                className={`flex min-w-0 flex-1 items-center gap-2.5 rounded border p-2.5 text-left transition-colors cursor-pointer ${
                  isSelected
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/50 text-[var(--text-primary)] ring-1 ring-[var(--accent)]/60"
                    : "border-[var(--border)] bg-[var(--bg-elevated)] hover:text-[var(--accent)] hover:border-[var(--accent)]/40"
                }`}
              >
                <kbd className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                  isSelected
                    ? "border-[var(--accent)]/70 bg-[var(--accent)]/20 text-[var(--accent)] font-semibold"
                    : "border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-muted)]"
                }`}>
                  {idx + 1}
                </kbd>
                {item.live && (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${item.currentThread ? "bg-[var(--green)]" : "bg-[var(--accent)]"}`}
                    title={item.currentThread ? "Started by this thread" : "Running local server"}
                  />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {item.label}
                  {item.live && item.label !== item.url && (
                    <span className="ml-2 text-[10.5px] text-[var(--text-muted)]">{item.url}</span>
                  )}
                </span>
              </button>
              {item.live && item.pid != null && item.pid > 0 && workspaceStore.getBackend()?.stopServer && (
                <button
                  type="button"
                  title={`Stop server on port ${item.port}`}
                  aria-label={`Stop server on port ${item.port}`}
                  onClick={() => {
                    if (confirm(`Stop ${item.processName || "server"} on port ${item.port}?`)) {
                      void workspaceStore.getBackend()?.stopServer?.(item.pid!, item.port ?? 0).catch(report);
                    }
                  }}
                  className="shrink-0 rounded border border-[var(--border)] bg-[var(--bg-elevated)] p-2.5 text-[var(--text-muted)] hover:border-[var(--red)]/60 hover:text-[var(--red)] cursor-pointer"
                >
                  <Square size={12} />
                </button>
              )}
            </div>
          );
        })}
        <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-[var(--text-muted)]">
          <span><kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1">J/K</kbd> Switch tabs</span>
          <span><kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1">o</kbd> URL bar</span>
          <span><kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1">t</kbd> New tab</span>
          <span><kbd className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1">x</kbd> Close tab</span>
        </div>
      </div>}
      {tabs.map(item => (desktop || item.url) && <div key={item.runtimeTabId} className="h-full" hidden={item !== tab || !item.url}>
        {desktop ? <DesktopGuest threadId={threadId} bridge={desktop} tab={item} config={config} configReady={configReady} shown={active && item === tab}
          focusNonce={guestFocusNonce}
          vimiumEnabled={vimiumEnabled}
          onFocusChange={setGuestFocused}
          onVimiumAction={msg => {
            if (msg.type === "openTab") open(msg.url, msg.background);
            else if (msg.type === "focusUrl") {
              workspaceStore.setActivePane("inspector");
              input.current?.focus();
            } else if (msg.type === "newTab") {
              open();
              workspaceStore.focusPane("inspector", "browser-address");
            } else if (msg.type === "closeTab") {
              close(item);
            } else if (msg.type === "prevTab" || msg.type === "nextTab") {
              switchTab(msg.type === "nextTab" ? 1 : -1, true);
            } else if (msg.type === "hardReload") {
              void desktop.hardReload?.(item.runtimeTabId)?.catch(report);
            } else if (msg.type === "toast") {
              workspaceStore.pushToast(msg.text, "info");
            }
          }}
          update={update} open={open}/> :
          isSelfOriginUrl(item.url) ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center font-mono text-xs text-[var(--text-muted)]">
              <p className="text-[var(--text-primary)]">Preview blocked</p>
              <p>Cannot frame the vi3code host origin ({safeHost(item.url)}) inside itself. Open a different dev-server port or origin.</p>
            </div>
          ) : (
            <iframe key={item.revision} title={item.title || "Preview"} className="h-full w-full border-0 bg-white"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups" src={item.url}
              onLoad={() => update(item.runtimeTabId, { loading: false })}/>
          )}
      </div>)}
    </div>
  </section>;
}
