# vi3code

**A keyboard-first, Vim-native custom frontend for [T3 Code](https://github.com/pingdotgg/t3code)** — featuring modal navigation, spatial pane switching, a Neovim-style Which-Key overlay & `:command` bar, and an Orca-inspired parallel worktree workspace.

**Zero fork required.** `vi3code` is a standalone custom frontend that speaks T3 Code's official **Orchestration Protocol v2** and Desktop Bridge directly, so you never have to rebase or maintain a fork of `pingdotgg/t3code`.

![vi3code Split Worktrees and Which-Key Overlay](docs/screenshots/split-whichkey.png)

---

## Highlights

- **True Modal Vim Navigation** — `NORMAL`, `INSERT`, `COMMAND`, and `SEARCH` modes with counted motions (`5j`, `12k`), `gg`/`G`, `Ctrl+d`/`Ctrl+u`, fold controls (`za`/`zo`/`zc`/`zM`/`zR`), section jumps (`]m`/`]t`/`]e`/`]a`), clipboard yank (`yy`), and instant `Esc` / `Ctrl+[` back to `NORMAL`.
- **Full T3 Code Core Feature Parity** —
  - **Rich Chat, Graphs & Media** — Inline **Mermaid** diagrams (`flowchart`, `sequenceDiagram`, `erDiagram`, `xychart-beta`, etc. with Diagram/Source toggle, copy, and zoom), sandboxed **`html_render`** interactive charts/visualizations, **MCP Apps**, persisted & tool-output **images/video/audio** with lightbox, live streaming command output, **Proposed Plan** ("Implement Plan"), **Ask-User** questionnaires, **Approval** cards (`accept` / `acceptForSession` / `acceptAlways` / `decline` / `cancel`), masked **Secret Request** forms, **Checkpoint Rollback**, and **Subagent** jump links.
  - **Native Embedded Browser (`gb` / `Space b`)** — Full Electron `<webview>` inside T3 Code Desktop (`window.desktopBridge.preview`) with multi-tab browsing, `serverTab` session sync, live `subscribePreviewEvents` agent previews, element picker annotations (attach or send directly to composer), screenshot capture, zoom, DevTools, and standalone web iframe fallback.
  - **Unified 4-Tab Inspector (`gd` / `gf` / `gb` / `gt`)** — **Diff & Git VCS** (working-tree / branch-range / commit log diffs, Pull, Commit, Commit+Push, Commit+Push+PR, Branch switcher/creator), **Files & Ripgrep Search** (`Space g`, file viewer, Open in Editor), **Browser**, and **Multi-Tab PTY Terminal** (`@xterm/xterm` with server metadata rediscovery and chunked large-paste support).
  - **Upgraded Composer** — `@` workspace file mentions, image paste/attach (persisted via `assets.persistChatAttachments`), **Steer / Queue** controls, provider-aware **Runtime Mode** cycling, and full **Model & Option Descriptor** (`select` + `boolean` reasoning/effort) picker.
  - **Orca-Inspired Sidebar & Worktree Management** — **Tree vs Activity Feed** (`M`), nested subagent/child threads, Add/Create Project (`Space P`), Search All Threads (`Space /`), Fork/Delete/Pin/Settle/Archive/Rename, PR/Issue badges, and responsive **niri** narrow-tile overlay drawers.
- **Spatial Pane Switching** — Move effortlessly across **Sidebar**, **Primary Thread**, **Split Thread**, and **Inspector Drawer** using `Ctrl+h/j/k/l` or `Ctrl+w h/j/k/l`.
- **Which-Key & `:ex` Command Line** — Press `Space` in `NORMAL` mode for an instant bottom-right Which-Key guide, or `:` for Neovim-style commands (`:vsplit`, `:wt`, `:diff`, `:files`, `:grep`, `:browser`, `:term`, `:branch`, `:pull`, `:commit`, `:fork`, `:project`, `:search`, `:theme gruvbox`, `:mode plan`, `:connect`, `:help`) with Tab completion.
- **Telescope-Style Fuzzy Finder** — Press `Space Space` to fuzzy-jump across threads, worktree branches, and `:ex` commands (`Enter` opens, `Ctrl+v` opens in a vertical split).
- **Zero-Fork Maintenance** — Speaks T3 Code's `/ws?orchestrationProtocol=2` Effect-RPC JSON wire protocol directly, renders future upstream turn-item types gracefully, and includes `pnpm check:upstream` to verify all **39 RPC methods** against `pingdotgg/t3code`.
- **4 Built-In Themes** — `tokyo-night` (default), `catppuccin`, `gruvbox`, and `obsidian` (`:theme <name>`).

---

## Screenshots

### Workspace + Mermaid Diagrams + Unified Diff & VCS Inspector (`gd` / `Space d`)
![vi3code Workspace and Diff Inspector](docs/screenshots/workspace-diff.png)

### Embedded Browser Preview (`gb` / `Space b`) + Interactive Ask-User & Proposed Plan
![vi3code Embedded Browser Preview](docs/screenshots/browser-preview.png)

### Telescope-Style Fuzzy Switcher (`Space Space`)
![vi3code Fuzzy Finder](docs/screenshots/fuzzy-finder.png)

### Gruvbox Theme + Multi-Tab PTY Terminal (`gt`) + `:ex` Autocomplete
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
- Without `window.desktopBridge`, `vi3code` boots into its **Interactive Sandbox** (complete with simulated worktrees, live streaming replies, approval cards, diffs, files, and an interactive PTY terminal) so you can immediately test every Vim binding.
- Press `Space c` (or type `:connect`) to connect directly to any running T3 Code server (`http://127.0.0.1:<port>` + bearer or one-time pairing token).

---

## Vim Keybindings Reference

### Pane & Window Management
| Keys | Action |
| --- | --- |
| `Ctrl+h` / `Ctrl+j` / `Ctrl+k` / `Ctrl+l` | Focus pane left / down / up / right |
| `Ctrl+w h/j/k/l` | Focus pane left / down / up / right |
| `Ctrl+w v` or `Space v` | Split workspace vertically (2 parallel worktree threads) |
| `Ctrl+w c` or `Ctrl+w q` | Close active split or inspector |
| `Ctrl+w o` | Toggle Zen mode (maximize primary pane) |
| `Alt+1`–`9` or `g1`–`g9` | Jump directly to indexed worktree thread `1`–`9` |
| `]a` / `[a` | Jump to next / previous thread needing attention |

### Navigation & Folding (`NORMAL` mode)
| Keys | Action |
| --- | --- |
| `[count] j` / `[count] k` | Move cursor down / up (e.g. `5j`, `12k`) |
| `gg` / `G` | Jump to top / bottom |
| `Ctrl+d` / `Ctrl+u` | Half-page scroll down / up |
| `]m` / `[m` | Next / previous user or assistant message |
| `]t` / `[t` | Next / previous tool execution or file change |
| `]e` / `[e` | Next / previous error or approval request |
| `Enter` / `za` | Toggle fold on focused tool, reasoning, or diff card |
| `zo` / `zc` | Open / close fold (or expand / collapse project in sidebar) |
| `zR` / `zM` | Expand all / collapse all cards in thread |

### Pane-Specific Actions
| Context | Keys | Action |
| --- | --- | --- |
| **Sidebar** | `Enter` / `l` | Open thread (or toggle project) |
| **Sidebar** | `v` | Open selected thread in vertical split |
| **Sidebar** | `n` / `W` | New thread / New isolated Git worktree thread |
| **Sidebar** | `p` / `s` / `dd` / `X` / `r` | Pin / Settle / Archive / Delete / Rename thread |
| **Sidebar** | `M` / `f` / `/` | Toggle Tree vs Activity Feed / Cycle filter / Live filter |
| **Thread** | `i` / `a` / `o` / `I` | Enter `INSERT` mode in prompt composer |
| **Thread** | `yy` / `Y` | Yank focused message, diff, or command output to clipboard |
| **Thread** | `A` / `D` | Approve / Decline pending approval card |
| **Thread** | `S` | Stop / interrupt active agent run |
| **Inspector** | `gd` / `gf` / `gb` / `gt` | Open Diff / Files / Browser / Terminal inspector drawer |
| **Inspector** | `Tab` / `q` | Next inspector tab / Close inspector |
| **Terminal** | `Ctrl+\ Ctrl+n` | Escape PTY terminal back to `NORMAL` mode |

### Leader (`Space`) & `:ex` Commands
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
| `Space m` | `:model` | Open Model, Provider & Reasoning/Option picker |
| `Space p` | `:mode plan` / `:mode default` | Toggle Plan vs Default interaction mode |
| `Space s` | `:settle` / `:archive` / `:pin` | Triage current thread |
| `Space c` | `:connect [url]` / `:demo` | Connect to T3 Code server or Interactive Sandbox |
| `Space ?` | `:help` | Open full keybinding cheatsheet |
| — | `:theme tokyo-night\|catppuccin\|gruvbox\|obsidian` | Switch color theme |

---

## Why Not a Fork? (Following Upstream Safely)

Maintaining a fork of a fast-moving monorepo like `pingdotgg/t3code` leads to constant merge conflicts across shared packages, build tooling, and desktop internals. `vi3code` avoids that completely:

1. **Protocol-Boundary Isolation (`src/protocol/`)** — Only 3 small files talk to T3 Code (`rpcClient.ts`, `t3Connection.ts`, `types.ts`). They speak T3 Code's public Effect-RPC v4 WebSocket JSON protocol (`/ws?orchestrationProtocol=2`) and OAuth token exchange / WebSocket ticket HTTP endpoints directly.
2. **Uncompacted, Forward-Compatible Wire Mode** — `vi3code` subscribes with uncompacted shell & thread streams (`compactShell` omitted) and renders any unknown future `OrchestrationV2TurnItem` cleanly as a collapsible structured card instead of failing schema decoding.
3. **Defensive Desktop Bridge** — Every `window.desktopBridge` call is feature-checked before invocation, preserving compatibility across nightly and stable desktop releases.
4. **Automated Upstream Drift Check** — Run `pnpm check:upstream` anytime to verify that `ORCHESTRATION_PROTOCOL_VERSION` and every RPC method used by `vi3code` still match `pingdotgg/t3code` `main`.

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
│   │   └── demoBackend.ts           # Built-in interactive sandbox backend
│   ├── state/
│   │   └── store.ts                 # Reactive workspace store + hash routing (#/thread, #/split)
│   ├── vim/
│   │   ├── types.ts                 # Modes, panes, VimAction union
│   │   ├── keyEngine.ts             # Pure modal keybinding state machine + Which-Key hints
│   │   └── commands.ts              # :ex command parser & autocomplete registry
│   └── components/                  # Sidebar, split ThreadPane, TurnItemCard, InspectorDrawer, StatusLine, modals
└── docs/screenshots/                # Captured screenshots of live builds
```

## Development

```bash
pnpm dev             # Start dev server (with T3 Code Desktop plugin) on 127.0.0.1:5173
pnpm build           # Type-check and build production bundle to dist/
pnpm test            # Run Vitest suite (213 tests covering Vim engine, :ex parser, RPC & protocol v2)
pnpm check:upstream  # Verify protocol v2 & all 39 RPC methods against pingdotgg/t3code main
```

## License

MIT
