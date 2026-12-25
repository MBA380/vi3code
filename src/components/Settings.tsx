import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowUpCircle,
  Bell,
  ChevronRight,
  Gauge,
  Keyboard,
  Network,
  Settings2,
  Volume2,
  X,
} from "lucide-react";
import {
  getAppVersion,
  isUpdateCheckEnabled,
  setUpdateCheckEnabled,
} from "../protocol/updateChecker";
import {
  getNotificationSettings,
  playNotificationChime,
  subscribeNotificationSettings,
  updateNotificationSettings,
  type NotificationMode,
} from "../state/notifications";
import { workspaceStore, type WorkspaceState } from "../state/store";
import {
  loadPreferences,
  rawAudioChoice,
  setRawAudio,
  updatePreferences,
  useDevicePreferences,
  type GroupMode,
} from "../state/preferences";
import { readScrollAcceleration, SCROLL_SETTING, type ScrollAcceleration } from "../vim/holdScroll";
import type { ThemeId } from "../vim/types";

export function Settings({ state, onCheckForUpdate }: { state: WorkspaceState; onCheckForUpdate?: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const prefs = useDevicePreferences();
  const [native, setNative] = useState(state.activeModal==="automations");
  const [acceleration, setAcceleration] = useState(readScrollAcceleration);
  const [audio, setAudio] = useState(rawAudioChoice);
  const [savingKeys, setSavingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const mountedRef = useRef(true);
  const [autoUpdateCheck, setAutoUpdateCheck] = useState(isUpdateCheckEnabled);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const notifSettings = useSyncExternalStore(
    subscribeNotificationSettings,
    getNotificationSettings,
  );
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unsupported">(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );
  const startSaving = (key: string) =>
    setSavingKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  const stopSaving = (key: string) => {
    if (!mountedRef.current) return;
    setSavingKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    setNative(state.activeModal === "automations");
  }, [state.activeModal]);
  const desktop =
    import.meta.env.VI3_SETTINGS &&
    window.desktopBridge &&
    state.connection.status === "connected" &&
    state.connection.mode === "desktop";
  const tree = state.sidebarViewMode === "tree";
  const threadGroupsEnabled = state.serverConfig?.threadGroupsEnabled === true;
  const groupTintEnabled = prefs.sidebarThreadGroupTint === true;
  const close = () => workspaceStore.setActiveModal(null);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, []);
  useEffect(() => {
    if (!native) return;
    const timer = setInterval(() => {
      try {
        const hash = frame.current?.contentWindow?.location.hash;
        if (hash && !hash.startsWith("#/settings")) setNative(false);
      } catch {
        // An external authentication redirect may temporarily change origins.
      }
    }, 250);
    return () => {
      clearInterval(timer);
      void loadPreferences().catch(() =>
        workspaceStore.pushToast("Could not reload preferences", "warning"),
      );
      if (mountedRef.current) setAudio(rawAudioChoice());
      void workspaceStore
        .refreshSettings()
        .catch(() =>
          workspaceStore.pushToast("Could not refresh T3 settings", "warning"),
        );
    };
  }, [native]);
  return (
    <dialog
      ref={dialog}
      aria-label="Settings"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className={native ? "vi-settings vi-settings-native" : "vi-settings"}
    >
      {native ? (
        <div className="h-full flex flex-col">
          <button
            className="flex items-center gap-2 px-4 py-2 text-xs hover:text-[var(--accent)]"
            onClick={() => setNative(false)}
          >
            <ArrowLeft size={14} /> Back to vi3code
          </button>
          <iframe
            title="T3 Code settings"
            ref={frame}
            className="flex-1 w-full border-none"
            src={state.activeModal==="automations"?"/t3-settings.html#/settings/scheduled-tasks":"/t3-settings.html#/settings/general"}
          />
        </div>
      ) : (
        <div className="p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-lg">Settings</h2>
            <button
              className="vi-tool"
              aria-label="Close settings"
              onClick={close}
            >
              <X size={16} />
            </button>
          </div>
          <h3>Sidebar &amp; Thread groups</h3>
          <div className="flex items-center justify-between gap-3 py-2.5 px-1.5 border-b border-[var(--border)]">
            <span>
              Sidebar thread rows
              <small>
                Choose what each thread row shows, and where.
              </small>
            </span>
            <button
              type="button"
              onClick={() => workspaceStore.setActiveModal("sidebar-rows")}
              className="px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-focus)] shrink-0 cursor-pointer transition-colors"
            >
              Customize
            </button>
          </div>
          <label>
            <span>
              Thread groups
              <small>
                Group related threads in the sidebar (Add/Move to group, forks &amp;
                agent-started threads). Syncs with T3 Code Labs.
              </small>
            </span>
            <input
              type="checkbox"
              checked={threadGroupsEnabled}
              disabled={savingKeys.has("threadGroupsEnabled")}
              onChange={(e) => {
                startSaving("threadGroupsEnabled");
                void workspaceStore
                  .setThreadGroupsEnabled(e.target.checked)
                  .finally(() => stopSaving("threadGroupsEnabled"));
              }}
            />
          </label>
          <label>
            <span>
              Group color background
              <small>
                Tint a thread group and its threads with the group&apos;s icon color.
              </small>
            </span>
            <input
              type="checkbox"
              checked={groupTintEnabled}
              disabled={savingKeys.has("sidebarThreadGroupTint")}
              onChange={(e) => {
                startSaving("sidebarThreadGroupTint");
                void updatePreferences({
                  sidebarThreadGroupTint: e.target.checked,
                })
                  .catch(() =>
                    workspaceStore.pushToast(
                      "Could not save group background preference",
                      "error",
                    ),
                  )
                  .finally(() => stopSaving("sidebarThreadGroupTint"));
              }}
            />
          </label>
          <label>
            <span>
              Boring sidebar (group by project)
              <small>
                Group sidebar threads into project folders instead of the activity
                list. Press M to toggle.
              </small>
            </span>
            <input
              type="checkbox"
              checked={tree}
              onChange={() => workspaceStore.toggleSidebarViewMode()}
            />
          </label>
          {tree && (
            <label>
              Project grouping
              <select
                value={prefs.sidebarProjectGroupingMode ?? "repository"}
                disabled={savingKeys.has("sidebarProjectGroupingMode")}
                onChange={(e) => {
                  startSaving("sidebarProjectGroupingMode");
                  void updatePreferences({
                    sidebarProjectGroupingMode: e.target.value as GroupMode,
                  })
                    .catch(() =>
                      workspaceStore.pushToast(
                        "Could not save grouping",
                        "error",
                      ),
                    )
                    .finally(() => stopSaving("sidebarProjectGroupingMode"));
                }}
              >
                <option value="repository">By repository</option>
                <option value="repository_path">By repository path</option>
                <option value="separate">Keep separate</option>
              </select>
            </label>
          )}
          <h3>Navigation &amp; appearance</h3>
          <label>
            <span>
              Scroll acceleration
              <small>Hold Shift+J or Shift+K to scroll. A tap always moves the same distance.</small>
            </span>
            <select
              value={acceleration}
              onChange={(event) => {
                const mode = event.target.value as ScrollAcceleration;
                try {
                  localStorage.setItem(SCROLL_SETTING, mode);
                  setAcceleration(mode);
                } catch {
                  workspaceStore.pushToast("Could not save scroll acceleration", "warning");
                }
              }}
            >
              <option value="steady">Steady</option>
              <option value="gentle">Gentle</option>
              <option value="fast">Fast</option>
            </select>
          </label>
          <label>
            Theme
            <select
              value={state.theme}
              onChange={(e) =>
                workspaceStore.setTheme(e.target.value as ThemeId)
              }
            >
              {["catppuccin", "tokyo-night", "gruvbox", "obsidian"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            <span>
              Raw audio
              <small>
                Attach WAV recordings on supported models. Other models use
                dictation.
              </small>
            </span>
            <input
              type="checkbox"
              checked={audio !== false}
              onChange={(e) => {
                setRawAudio(e.target.checked);
                setAudio(rawAudioChoice());
              }}
            />
          </label>
          <h3>Notifications</h3>
          <label>
            <span>
              Mode
              <small>
                Alert when a background thread finishes or needs input.
              </small>
            </span>
            <select
              value={notifSettings.mode}
              onChange={(e) =>
                updateNotificationSettings({ mode: e.target.value as NotificationMode })
              }
            >
              <option value="off">Off</option>
              <option value="notifications">Desktop notifications</option>
              <option value="sound">Sound only</option>
              <option value="notifications-and-sound">Notifications &amp; sound</option>
            </select>
          </label>
          <label>
            <span>
              Only when input or approval is needed
              <small>
                Suppress completion alerts unless a thread fails or waits for you.
              </small>
            </span>
            <input
              type="checkbox"
              checked={notifSettings.onlyWhenNeeded}
              onChange={(e) =>
                updateNotificationSettings({ onlyWhenNeeded: e.target.checked })
              }
            />
          </label>
          <label>
            <span>
              Mute notifications
              <small>
                Temporarily silence all alerts. Toggle anytime with :mute.
              </small>
            </span>
            <input
              type="checkbox"
              checked={notifSettings.muted}
              onChange={(e) =>
                updateNotificationSettings({ muted: e.target.checked })
              }
            />
          </label>
          <div className="flex flex-wrap items-center gap-2 py-2 px-1.5 border-b border-[var(--border)]">
            {notifPermission === "default" && (
              <button
                type="button"
                onClick={() => {
                  if (typeof Notification === "undefined") return;
                  void Notification.requestPermission()
                    .then((perm) => {
                      if (mountedRef.current) setNotifPermission(perm);
                      workspaceStore.pushToast(
                        perm === "granted"
                          ? "Browser notifications enabled"
                          : "Browser notifications not enabled",
                        perm === "granted" ? "success" : "warning",
                      );
                    })
                    .catch(() => {
                      workspaceStore.pushToast("Could not request notification permission", "warning");
                    });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent)]/40 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/20 cursor-pointer transition-colors"
              >
                <Bell size={14} />
                Enable browser notifications
              </button>
            )}
            {notifPermission === "denied" && (
              <span className="text-xs text-[var(--text-muted)]">
                Browser notifications are blocked in site settings.
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                playNotificationChime("completion");
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-focus)] cursor-pointer transition-colors"
            >
              <Volume2 size={14} />
              Test chime
            </button>
          </div>
          <button className="vi-settings-link" onClick={()=>workspaceStore.setActiveModal("details")}><Settings2 size={16}/>Thread details<kbd>Space i</kbd></button>
          <h3>Tools</h3>
          {desktop && (
            <button
              className="vi-settings-link"
              onClick={() => setNative(true)}
            >
              <Settings2 size={16} />
              T3 Code settings
              <ChevronRight size={15} />
            </button>
          )}
          <button
            className="vi-settings-link"
            onClick={() => workspaceStore.setActiveModal("usage")}
          >
            <Gauge size={16} />
            Usage indicator<kbd>Space u</kbd>
          </button>
          <button className="vi-settings-link" onClick={() => workspaceStore.setActiveModal("usage-report")}>
            <Gauge size={16} />
            Full usage<kbd>Space ⇧U</kbd>
          </button>
          <button
            className="vi-settings-link"
            onClick={() => workspaceStore.setActiveModal("connection")}
          >
            <Network size={16} />
            Connection<kbd>Space c</kbd>
          </button>
          <button
            className="vi-settings-link"
            onClick={() => workspaceStore.setActiveModal("help")}
          >
            <Keyboard size={16} />
            Keyboard shortcuts<kbd>?</kbd>
          </button>
          <h3>Updates (v{getAppVersion()})</h3>
          <label>
            <span>
              Check for updates automatically
              <small>
                Notify when a newer GitHub release of vi3code is available.
              </small>
            </span>
            <input
              type="checkbox"
              checked={autoUpdateCheck}
              onChange={(e) => {
                setUpdateCheckEnabled(e.target.checked);
                setAutoUpdateCheck(e.target.checked);
              }}
            />
          </label>
          {onCheckForUpdate && (
            <button
              className="vi-settings-link"
              disabled={checkingUpdate}
              onClick={() => {
                setCheckingUpdate(true);
                void onCheckForUpdate().finally(() => setCheckingUpdate(false));
              }}
            >
              <ArrowUpCircle size={16} />
              {checkingUpdate ? "Checking for updates..." : "Check for updates"}
              <kbd>:update</kbd>
            </button>
          )}
          {!desktop && (
            <p className="mt-4 text-xs text-[var(--text-muted)]">
              The full T3 settings panel requires a desktop connection and a
              build with the installed T3 Code app.
            </p>
          )}
        </div>
      )}
    </dialog>
  );
}
