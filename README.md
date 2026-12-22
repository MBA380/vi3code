# vi3code

**A keyboard-first, Vim-native custom frontend for [T3 Code](https://github.com/pingdotgg/t3code)** — combining T3 Code's calm default layout, sidebar, and Thread Context Rail with modal Vim navigation, spatial pane switching, a Neovim-style Which-Key overlay & `:command` bar, and parallel split worktrees.

**Zero fork required.** `vi3code` is a standalone custom frontend that speaks T3 Code's official **Orchestration Protocol v2** and Desktop Bridge directly, so you never have to rebase or maintain a fork of `pingdotgg/t3code`.

![vi3code Catppuccin Workspace with Thread Context Rail](docs/screenshots/hero-catppuccin.png)

### Keyboard walkthrough

Follow the shortcuts along the bottom to search a conversation, open a second thread, review a diff, and run a terminal command. The recording uses the built-in sandbox and sample project data.

[![vi3code walkthrough with keyboard shortcuts](docs/demo/vi3code-demo.gif)](https://github.com/MBA380/vi3code/raw/refs/heads/main/docs/demo/vi3code-demo.mp4)

[Watch or download the full-resolution MP4](https://github.com/MBA380/vi3code/raw/refs/heads/main/docs/demo/vi3code-demo.mp4) · 38 seconds · 1600 × 1080

---

## Highlights

- **True Modal Vim Navigation** — `NORMAL`, `INSERT`, `COMMAND`, and `SEARCH` modes with counted motions (`5j`, `12k`), `gg`/`G`, `Ctrl+d`/`Ctrl+u`, `Tab`/`Shift+Tab` forward & backward view cycling, fold controls (`za`/`zo`/`zc`/`zM`/`zR` including nested `zc`), section jumps (`]m`/`]t`/`]e`/`]a`), clipboard yank (`yy`), and instant `Esc` / `Ctrl+[` back to `NORMAL`.
- **Calm, Default T3 Code Ergonomics** —
  - **Centered 760px Reading Column** — Right-aligned user prompt bubbles, borderless assistant prose, and two-level collapsed workgroup dropdowns (`Worked for 10m >`, `Thought for Xs >`, `Continued >`) that hide reasoning, CLI commands, and file edits until you expand them.
  - **Default T3 Code Sidebar (No Subagent Clutter)** — Pinned and Active (Inbox) threads on top with collapsible bottom-docked **`Working`** (with live elapsed timers) and **`Settled`** shelves using upstream T3 Code ordering, hiding subagents/side chats from the main list. Toggle Project Tree view anytime with `M`.
  - **Thread Context Rail** — Floating right-hand workspace card showing machine hostname + path copy, **`Open in Editor`** (`Open in Zed`, VS Code, Cursor, etc. with dropdown picker), runnable & addable **Project Scripts**, **Lineage** (`Previous agents`, active subagents, forks), **Side chats** (click to open side-by-side in split pane `P2`), linked PRs/issues, and live plan checklists.
  - **Command-Palette New-Thread Picker (`Space n` / `n`)** — Instant project selector with `No project` (`Ctrl+Alt+N` via `projects.ensureScratch`), monogrammed projects (`Ctrl+1`–`9`), and `Local`/`Worktree` toggle (`Space w` defaults to Worktree).
- **Full T3 Code Core Feature Parity** —
  - **Rich Chat, Graphs & Media** — Inline **Mermaid** diagrams (`flowchart`, `sequenceDiagram`, `erDiagram`, `xychart-beta`, etc. with Diagram/Source toggle, copy, and zoom), sandboxed **`html_render`** interactive charts/visualizations, **MCP Apps**, persisted & tool-output **images/video/audio** with lightbox, live streaming command output, **Proposed Plan** ("Implement Plan"), **Ask-User** questionnaires, **Approval** cards (`accept` / `acceptForSession` / `acceptAlways` / `decline` / `cancel`), masked **Secret Request** forms, and **Checkpoint Rollback**.
  - **Voice notes and dictation** — Record 16 kHz WAV attachments for audio-capable models, or dictate into the composer.
  - **Native Embedded Browser (`gb` / `Space b`)** — Full Electron `<webview>` inside T3 Code Desktop (`window.desktopBridge.preview`) with multi-tab browsing, `serverTab` session sync, live `subscribePreviewEvents` agent previews, element picker annotations, screenshot capture, zoom, DevTools, and standalone iframe fallback.
  - **Unified 4-Tab Inspector (`gd` / `gf` / `gb` / `gt`)** — **Diff & Git VCS** (working-tree / branch-range / commit log diffs, Pull, Commit, Commit+Push, Commit+Push+PR, Branch switcher/creator), **Files & Ripgrep Search** (`Space g`, file viewer, Open in Editor), **Browser**, and **Multi-Tab PTY Terminal** (`@xterm/xterm` with live theme sync, server metadata rediscovery, and chunked large-paste support).
  - **Redesigned Model & Options Picker (`Space m`)** — Fuzzy-filterable provider/model list with dedicated **Model Options** (`select` + `boolean` reasoning/effort descriptors) and provider-aware **Runtime Mode** pills.
- **Spatial Pane Switching & Split Worktrees** — Move across **Sidebar**, **Primary Thread (`P1`)**, **Split Thread (`P2`)**, and **Inspector Drawer** using `Ctrl+h/j/k/l` or `Ctrl+w h/j/k/l`, with responsive **niri** narrow-tile overlay drawers and native Desktop `titleBarOverlay` close-button clearance.
- **Zero-Fork Maintenance** — Speaks T3 Code's `/ws?orchestrationProtocol=2` Effect-RPC JSON wire protocol directly, renders unknown future turn-item types gracefully, and includes `pnpm check:upstream` to verify all **56 RPC methods** against `pingdotgg/t3code`.
- **4 Theme-Harmonized Palettes** — `tokyo-night`, `catppuccin`, `gruvbox`, and `obsidian` (`:theme <name>`), applied consistently across prose, inline code, modals, and the integrated PTY terminal.

---

## Settings and Thread Groups

Open the sidebar gear, press `Space ,`, or run `:settings`.

- **Thread groups** shares T3 Code’s **Labs → Thread groups** server setting (`threadGroupsEnabled`). When enabled, related threads (including forks, agent-started threads, and manually grouped threads) cluster into collapsible sidebar groups. Right-click any thread (or press `m` in the sidebar / `Space T` / `:group`) to **Add to group…**, **Move to group…**, **Create a new group** (with icon, emoji, or monogram and the 18-color palette), **Edit** or **Dissolve** a group, or **Remove from group** (`U` / `:ungroup`).
- **Group color background** shares T3 Code’s **Labs → Group color background** (`sidebarThreadGroupTint`) preference to tint each thread group and its member rows with the group’s icon color.
- **Boring sidebar (group by project)** shares T3 Code’s **Labs → Boring sidebar** preference (`M` to toggle) to organize threads by repository, repository-relative path, or separate project while keeping each thread in its original checkout.

On desktop, **T3 Code settings** opens the installed app’s own settings pages. Server settings apply through T3 Code. vi3code also reads project and thread defaults, sidebar grouping and sorting, chat width, send shortcuts, follow-up behavior, usage display, and voice preferences. Some options are specific to the bundled interface, including its keybindings and appearance. Use vi3code’s own theme and Vim controls for those.

The production build finds the installed T3 desktop archive on common Linux, macOS and Windows paths. Set `T3CODE_ASAR` to your trusted installation’s absolute `resources/app.asar` path if needed. Run `pnpm build` again after updating T3. The matching client assets stay in your local, ignored `dist/` directory. Sandbox, remote-only and development sessions use vi3code’s own controls.

## Thread details

Right-click the right sidebar, click the sliders beside **Thread details**, or press `Space i` in Normal mode. You can also use `:details` or **Settings → Thread details**. The panel button in the thread toolbar opens a drawer on narrow screens.

- Use `j` / `k` or the arrow keys to move. Press `Enter` or `Space` to toggle a row and `Esc` to close.
- Drag a row or use `Shift+J` / `Shift+K` to move its section. Git actions move with Changes, and Lineage moves with Side chats. Each row has its own visibility switch.
- **Reset to default** restores T3's order and visibility. Desktop saves to T3's client settings. The sandbox saves in the browser.

T3 hides Git actions, Agent tasks, Usage limits, Context window, and Machine load by default. Turn them on individually. Sections such as Servers, Automations, and Repositories appear when the thread has matching data. Hover over a meter for details. The white line marks even usage pace on limits and the auto-compaction threshold on context when reported.

![Thread details menu in the Catppuccin sandbox](docs/screenshots/thread-details.png)

## Voice notes

Press `Alt+v` to record. A live waveform appears above the composer. Press it again to preview the recording, or press `Esc` to discard it. You can play, seek, remove, send or queue a voice note. The recording stays in the draft until you send it.

**Raw audio** uses a WAV file when T3 reports that the selected model supports audio. Otherwise the microphone uses dictation. Turn off Raw audio to always dictate. Dictation can use the server’s configured cloud speech providers if local transcription fails.

## Answering questions

Pending questions stay above the composer. Choose an option with **1–9** or **Alt+1–9** while typing. A single choice advances automatically. For multiple selections, use **Next** or **Submit**. Use **Back** to revise an earlier answer. When the question allows a written answer, press **i** and type in the composer.

Your regular draft stays separate. Switching threads keeps your answers and position. If T3 expires or cancels a question, unsent text and attachments return to the thread draft. Message-mode questions remain answerable after a turn ends while T3 still lists the request as pending.

## Usage indicator

Click the bottom bar or press `Space u` to see the provider’s **5h and weekly limits together**, including any model-specific allowances. The bottom bar itself shows one meter. The bar follows the focused thread unless you pin a provider. Auto selects its 5-hour limit, then weekly if no 5-hour limit is available. You can also choose a specific window for each provider, including separate model allowances.

The fill shows the percentage remaining by default. The white line shows the percentage of time left until reset. If the fill ends before the line, you're spending faster than an even pace. **Used** reverses both measurements. T3 Code must report a reset time and window duration for the line to appear.

Select **View full usage**, click the limits in Thread details, or press `Space` then `Shift+U` to open **Cost**, **Tokens**, and **Limits**. Desktop uses the installed T3 Code Usage panel, including its environment filters and pricing tools. Without the bundled client, the basic view covers the connected environment. The sandbox uses sample data.

![Codex session and weekly limits in the vi3code sandbox](docs/screenshots/usage-indicator.png)

## Screenshots

### Find in conversation (`Ctrl+f`)

Press `Enter` or `Shift+Enter` to move between matches. After closing the search bar, use `n` and `N` to continue the same search.

![Highlighted matches in the current conversation](docs/screenshots/conversation-find.png)

### Split threads (`Space v`) and the clickable shortcut menu (`Space`)
![vi3code Split Worktrees and Which-Key Overlay](docs/screenshots/split-whichkey.png)

### Review changes in the diff inspector (`gd`)
![vi3code Workspace and Diff Inspector](docs/screenshots/workspace-diff.png)

### Command-Palette New-Thread Picker (`Space n` / `n`)
![vi3code New Thread Project Picker](docs/screenshots/new-thread-picker.png)

### Model favorites, reasoning effort, and runtime permissions (`Space m`)
![vi3code Model Picker](docs/screenshots/model-picker.png)

### Telescope-Style Fuzzy Switcher (`Space Space`)
![vi3code Fuzzy Finder](docs/screenshots/fuzzy-finder.png)

### Preview a local page in the browser (`gb`)
![vi3code Embedded Browser Preview](docs/screenshots/browser-preview.png)

### Terminal in Gruvbox (`gt`) and command completion
![vi3code Gruvbox Terminal and Command Bar](docs/screenshots/terminal-gruvbox.png)

---

## Quick Start

```bash
git clone https://github.com/MBA380/vi3code.git
cd vi3code
pnpm install
```

### Option 1: Load inside T3 Code Desktop (Built Folder — Recommended)

T3 Code Desktop natively supports external custom frontends via `View → Use Custom Frontend…` (see upstream [`docs/user/custom-frontends.md`](https://github.com/pingdotgg/t3code/blob/main/docs/user/custom-frontends.md)):

1. Build `vi3code`:
   ```bash
   pnpm build
   ```
   *(Or run `pnpm build:watch` to rebuild automatically on edits — T3 Code Desktop watches `dist/` and reloads automatically.)*
2. In **T3 Code Desktop**, open **View → Use Custom Frontend…** *(tap `Alt` on Linux/Windows to reveal the menu bar)*.
3. Browse to or paste the absolute path to your `vi3code/dist` folder, then select **Trust and Use**.
4. `vi3code` automatically discovers your local backend via `window.desktopBridge` and keeps your running agents, worktrees, and preferences intact.
5. To switch back anytime, click **Restore Bundled UI** in `:connect` (`Space c`) or use **View → Restore Bundled Frontend**.

### Option 2: Live Dev Server inside T3 Code Desktop (HMR)

`vi3code` ships a self-contained [`vite/t3DesktopFrontendPlugin.ts`](vite/t3DesktopFrontendPlugin.ts) implementing T3 Code Desktop's ML-DSA-44 challenge-response signing and SSE heartbeat:

```bash
pnpm dev
```

Open **View → Use Custom Frontend…**, paste `http://127.0.0.1:5173`, compare the fingerprint logged in your terminal, and click **Trust and Use**.

### Option 3: Standalone Browser or Interactive Sandbox

```bash
pnpm dev
```

Open `http://127.0.0.1:5173` in any browser:
- Without `window.desktopBridge`, `vi3code` boots into its **Interactive Sandbox** (complete with simulated worktrees, Mermaid & `html_render` charts, subagents & side chats, approval cards, diffs, files, and an interactive PTY terminal) so you can immediately test every Vim binding.
- Press `Space c` (or type `:connect`) to connect directly to any running T3 Code server (`http://127.0.0.1:<port>` + bearer or one-time pairing token).

---

## Vim Keybindings Reference

Press `?` and then `/` to filter shortcuts by key or action. Press `Enter` to read the matches with `j` and `k`, then `q` to close help.

- **Switch threads** with `/` and part of the title. Move through results with `Ctrl+j/k`, `Ctrl+n/p` or the arrow keys. `Enter` opens the selection, `Shift+Enter` or `Ctrl+Enter` opens a split, `Tab` keeps the filter, and `Esc` cancels. The fuzzy switcher (`Space Space`) uses the same open and split shortcuts and supports pasting with `Ctrl+v`.
- **Read long chats** with `Shift+J/K` or half-page scrolls. If your selection scrolls offscreen, `j/k` resumes at the visible edge. Use `2[u` to go back two prompts and `zz` to center the selection.
- **Choose a command** with `:` and a prefix. Use arrows or `Ctrl+j/k` to select, `Tab` to complete the name for arguments, or `Enter` to run it.

### Pane & Window Management
| Keys | Action |
| --- | --- |
| `Ctrl+h` / `Ctrl+j` / `Ctrl+k` / `Ctrl+l` | Focus pane left / down / up / right |
| `Ctrl+w h/j/k/l` | Focus pane left / down / up / right |
| `Ctrl+w w` / `Ctrl+w W` | Cycle forward / backward through visible panes, wrapping at either end |
| `Ctrl+w v` or `Space v` | Split workspace vertically (2 parallel worktree threads) |
| `Ctrl+w c` or `Ctrl+w q` | Close active split or inspector |
| `Ctrl+w o` | Toggle Zen mode (maximize primary pane) |
| `Alt+1`–`9` or `g1`–`g9` | Jump directly to indexed thread `1`–`9` |
| `]a` / `[a` | Jump to next / previous thread needing attention |

### Navigation & Folding (`NORMAL` mode)
| Keys | Action |
| --- | --- |
| `[count] j` / `[count] k` | Move cursor down / up (e.g. `5j`, `12k`) |
| `Shift+J` / `Shift+K` | Scroll down / up without moving the cursor. Tap for one step, use a count for several, or hold for continuous scrolling. Adjust **Settings → Scroll acceleration** to Steady, Gentle (default), or Fast. |
| `gg` / `G` | Jump to the top or return to the latest message and follow new output |
| `12G` / `12gg` | Select row 12 in the current list or conversation |
| `H` / `M` / `L` | Select the first, middle or last visible chat row |
| `zt` / `zz` / `zb` | Align the selected chat or sidebar row at the top, center or bottom |
| `Ctrl+f` | Find text in the current conversation. Expand folded sections first to include them. |
| `Enter` / `Shift+Enter` in Find | Next or previous match. Press `Esc` to close and use `n` / `N` to repeat the search. |
| `Ctrl+d` / `Ctrl+u` | Half-page scroll down / up |
| `]u` / `[u` | Next / previous prompt you sent |
| `]q` / `[q` | Next / previous queued prompt. Press `Enter` to edit it. |
| `]c` / `[c` | Next / previous file change in chat or hunk in Diff |
| `]m` / `[m` | Next / previous user or assistant message |
| `]t` / `[t` | Next / previous collapsed workgroup or tool card |
| `]e` / `[e` | Next / previous error or approval request |
| `Enter` / `za` | Toggle fold on focused workgroup, reasoning, command, or shelf |
| `zo` / `zc` | Open / close fold (nested `zc` collapses parent workgroup) |
| `zR` / `zM` | Expand all / collapse all in the focused chat or sidebar |

### Pane-Specific Actions
| Context | Keys | Action |
| --- | --- | --- |
| **Sidebar** | `Enter` | Open a thread or toggle a project, group or shelf |
| **Sidebar** | `h` / `l` or `←` / `→` | Collapse or go to parent / expand, enter first child or open thread |
| **Sidebar** | `]p` / `[p` · `]m` / `[m` | Jump between headings · jump between threads, skipping headings |
| **Sidebar** | `v` | Open selected thread in vertical split |
| **Sidebar** | `Tab` / `Shift+Tab` | Cycle sidebar filters forward / backward |
| **Sidebar** | `n` / `W` | Open New Thread project picker (Local / Worktree) |
| **Sidebar** | `p` / `s` / `dd` / `D` / `r` | Pin / Settle / Archive / Delete / Rename thread |
| **Sidebar** | `m` / `U` | Add or move to thread group / Remove from group |
| **Sidebar** | `M` / `f` / `/` | Toggle Default vs Project Tree / Cycle filter / Live filter |
| **Thread** | `i` / `a` / `o` / `I` | Enter `INSERT` mode in prompt composer |
| **Thread** | `Tab` / `Esc` | Accept or dismiss the visible follow-up suggestion. In an empty editor, `→` also accepts it. |
| **Thread** | `yy` / `Y` | Yank focused message, workgroup summary, diff, or output |
| **Thread** | `A` / `D` | Approve / Decline pending approval card |
| **Thread** | `S` | Stop / interrupt active agent run |
| **Inspector** | `gd` / `gf` / `gb` / `gt` | Open Diff / Files / Browser / Terminal (auto-focuses terminal) |
| **Files** | `/` or `i` | Focus the file filter or grep query |
| **Files** | `h` / `l` or `Enter` | Go up one folder / open selection |
| **Files & Diff** | `j/k` · `gg/G` · `Shift+J/K` | Select a file · first/last file · scroll the preview |
| **Inspector** | `Tab` / `Shift+Tab` / `q` | Next tab / Previous tab / Close inspector |
| **Terminal** | `i` / `a` / `Enter` | Focus terminal and start typing (`INSERT` mode) |
| **Terminal** | `Shift+Esc` or `Ctrl+\ Ctrl+n` | Unfocus terminal back to Inspector `NORMAL` mode |
| **Terminal** | `Ctrl+h` | Jump straight out of terminal back to the chat pane |
| **Global** | `Alt+v` (or `Space V` / `:voice`) | Start or stop a voice note or dictation in Normal or Insert mode |

### Leader (`Space`) & `:ex` Commands

Press `Space` to see the shortcuts. Type the next key or click an action in the menu.

| Leader | `:ex` Command | Action |
| --- | --- | --- |
| `Space Space` | — | Open Telescope-style Fuzzy Switcher |
| `Space /` | `:search [query]` | Search across all thread messages |
| `Space g` | `:grep [query]` | Ripgrep project content search |
| `Space b` | `:browser [url]` | Toggle Embedded Browser preview |
| `Space G` | `:branch` / `:pull` / `:commit [msg]` | Git branches, pull, commit/push/PR |
| `Space P` | `:project` | Add or create project workspace |
| `Space n` / `Space w` | `:new [title]` / `:wt [title]` / `:fork` | Launch thread / worktree / fork thread |
| `Space v` | `:vsplit` / `:close` / `:zen` | Split workspace / close split / toggle Zen mode |
| `Space d` / `Space t` | `:diff` / `:files` / `:term` | Toggle Diff / Files / PTY Terminal inspector |
| `Space e` | — | Toggle sidebar explorer |
| `Space ,` or `Ctrl+,` | `:settings` | Settings and project grouping |
| `Space i` | `:details` | Choose and reorder thread details |
| `Space u` | `:usage` | View provider limits and configure the bottom bar |
| `Space U` | `:usage-report` | Open full usage, costs and tokens |
| `Space m` | `:model` | Open Model, Provider & Reasoning/Option picker |
| `Space p` | `:mode plan` / `:mode default` | Toggle Plan vs Default interaction mode |
| `Space s` | `:settle` / `:archive` / `:pin` | Triage current thread |
| `Space T` | `:group` / `:ungroup` | Add/move thread to a Thread Group or ungroup it |
| `Space c` | `:connect [url]` / `:demo` | Connect to T3 Code server or Interactive Sandbox |
| `?` or `Space ?` | `:help` | Open full keybinding cheatsheet |
| — | `:theme tokyo-night\|catppuccin\|gruvbox\|obsidian` | Switch color theme |

---

## Why Not a Fork? (Following Upstream Safely)

Maintaining a fork of a fast-moving monorepo like `pingdotgg/t3code` leads to constant merge conflicts across shared packages, build tooling, and desktop internals. `vi3code` avoids that completely:

1. **Protocol-Boundary Isolation (`src/protocol/`)** — Clean protocol modules (`rpcClient.ts`, `t3Connection.ts`, `voice.ts`, `types.ts`) speak T3 Code's public Effect-RPC v4 WebSocket JSON protocol (`/ws?orchestrationProtocol=2`), OAuth token exchange / WebSocket ticket endpoints, and `/api/voice/transcribe` directly.
2. **Uncompacted, Forward-Compatible Wire Mode** — `vi3code` subscribes with uncompacted shell & thread streams (`compactShell` omitted) and renders any unknown future `OrchestrationV2TurnItem` cleanly as a collapsible structured card instead of failing schema decoding.
3. **Defensive Desktop Bridge** — Every `window.desktopBridge` call is feature-checked before invocation, preserving compatibility across nightly and stable desktop releases.
4. **Automated Upstream Drift Check** — Run `pnpm check:upstream` anytime to verify that `ORCHESTRATION_PROTOCOL_VERSION`, RPC method names, and thread details options, defaults, and order still match `pingdotgg/t3code` `main`.

---

## Project Structure

```text
vi3code/
├── vite/
│   └── t3DesktopFrontendPlugin.ts   # Self-contained ML-DSA-44 T3 Code Desktop Vite dev plugin
├── scripts/
│   └── check-upstream-protocol.mjs  # Upstream pingdotgg/t3code protocol drift checker
├── src/
│   ├── protocol/
│   │   ├── types.ts                 # Forward-compatible Orchestration v2 types & DesktopBridge
│   │   ├── rpcClient.ts             # Zero-dependency Effect-RPC v4 WebSocket JSON client
│   │   ├── t3Connection.ts          # DesktopBridge + OAuth/ticket auth + RPC adapter
│   │   ├── voice.ts                 # Native 16 kHz PCM voice recorder & T3 Code binary encoder
│   │   └── demoBackend.ts           # Built-in interactive sandbox backend
│   ├── state/
│   │   └── store.ts                 # Reactive workspace store + hash routing (#/thread, #/split)
│   ├── vim/
│   │   ├── types.ts                 # Modes, panes, VimAction union
│   │   ├── keyEngine.ts             # Pure modal keybinding state machine + Which-Key hints
│   │   └── commands.ts              # :ex command parser & autocomplete registry
│   └── components/                  # Sidebar, ThreadPane, ThreadContextRail, TurnItemCard, InspectorDrawer, Modals
└── docs/
    ├── screenshots/                 # Live-captured screenshots across themes & panes
    └── demo/                        # Interactive walkthrough GIF & MP4 video
```

## Development

```bash
pnpm dev             # Start dev server (with T3 Code Desktop plugin) on 127.0.0.1:5173
pnpm build           # Type-check and build production bundle to dist/
pnpm test            # Run Vitest suite (tests covering Vim engine, :ex parser, voice, sidebar, protocol v2)
pnpm check:upstream  # Verify protocol v2 & all 56 RPC methods against pingdotgg/t3code main
```

## License

MIT
