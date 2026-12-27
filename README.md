# vi3code

A keyboard-first, Vim-native custom frontend for [T3 Code](https://github.com/pingdotgg/t3code) — zero fork required. Speaks T3 Code's Orchestration Protocol v2 directly so upstream updates keep working.

https://github.com/user-attachments/assets/4fe607e7-d5e4-4f2b-ada3-d96f6dea9f2a

## Features

- **Modal Vim navigation** — `NORMAL` / `INSERT` / `COMMAND` / `SEARCH` modes, counted motions, folding, jump-list, and Which-Key (`Space`)
- **Spatial pane switching & split worktrees** — jump between sidebar, parallel threads, and inspector with `Ctrl+h/j/k/l`
- **Vimium in the built-in browser** — scroll (`j`/`k`/`d`/`gg`), click links with hints (`f`), navigate history (`Shift+H`), and exit with `Shift+Esc`
- **Integrated inspector** — Diff & inline review comments (`gd`), Files & ripgrep (`gf`), Browser (`gb`), and multi-tab PTY terminal (`gt`)
- **4 themes & full T3 Code parity** — `:theme tokyo-night | catppuccin | gruvbox | obsidian`, slash commands, usage analytics, voice notes, Mermaid, and MCP apps

## Quick Start

```bash
git clone https://github.com/MBA380/vi3code.git
cd vi3code
pnpm install && pnpm build
```

1. In **T3 Code Desktop**, open **View → Use Custom Frontend…** *(tap `Alt` on Linux/Windows for the menu bar)*.
2. Select your `vi3code/dist` folder *(or extract a bundle from [Releases](https://github.com/MBA380/vi3code/releases))* and click **Trust and Use**.
3. Switch back anytime via **View → Restore Bundled Frontend**.

For live HMR inside T3 Code Desktop or the standalone browser sandbox, run `pnpm dev` and point to `http://127.0.0.1:5173`.

## Essential Keys

Press `?` in the app for the full searchable cheatsheet, or `Space` for the Which-Key menu.

| Keys | Action |
| --- | --- |
| `Ctrl+h/j/k/l` | Move focus across panes |
| `Space v` / `Ctrl+w c` | Vertical split / close pane |
| `Space Space` / `Space /` | Fuzzy switcher / search all threads |
| `Space n` / `Space w` | New thread / new worktree thread |
| `gb` · `i` · `f` · `Shift+Esc` | Open browser · focus page · link hints · leave page |
| `gd` / `gf` / `gt` / `q` | Diff / Files / Terminal / close inspector |
| `Space m` / `Space U` | Model picker / full usage report |
| `:theme <name>` | Switch theme (`tokyo-night`, `catppuccin`, `gruvbox`, `obsidian`) |

## Development

```bash
pnpm dev             # Dev server + T3 Code Desktop HMR plugin (127.0.0.1:5173)
pnpm build           # Type-check and build dist/
pnpm test            # Run Vitest suite
pnpm check:upstream  # Verify Orchestration Protocol v2 parity against pingdotgg/t3code
```

## License

MIT
