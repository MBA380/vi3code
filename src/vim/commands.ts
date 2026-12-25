import type { InspectorTab, ThemeId } from "./types";

export type ParsedCommand =
  | { kind: "new"; title?: string; worktree: boolean }
  | { kind: "split"; action: "vsplit" | "close" | "zen" }
  | { kind: "inspector"; tab: InspectorTab | "close" }
  | { kind: "thread"; action: "archive" | "settle" | "unsettle" | "pin" | "stop" | "force-stop" | "rename" | "fork" | "delete" | "unread" | "group" | "ungroup" | "snooze" | "wake" | "tag" | "untag" | "move-workspace"; arg?: string }
  | { kind: "browser"; url?: string }
  | { kind: "grep"; query?: string }
  | { kind: "project"; action: "add"; path?: string }
  | { kind: "git"; action: "branches" | "pull" | "commit"; message?: string }
  | { kind: "model"; query?: string }
  | { kind: "mode"; mode: "plan" | "default" | "" }
  | { kind: "theme"; theme?: ThemeId }
  | { kind: "settings" }
  | { kind: "details" }
  | { kind: "sidebar-rows" }
  | { kind: "usage" }
  | { kind: "usage-report" }
  | { kind: "voice" }
  | { kind: "mute" }
  | { kind: "stash" }
  | { kind: "pop" }
  | { kind: "reopen" }
  | { kind: "connect"; url?: string }
  | { kind: "demo" }
  | { kind: "update" }
  | { kind: "help" }
  | { kind: "unknown"; raw: string };

export interface ExCommandSuggestion {
  name: string;
  usage: string;
  description: string;
}

const themes: readonly ThemeId[] = ["tokyo-night", "catppuccin", "gruvbox", "obsidian"];
const definitions: [string, string, string][] = [
  ["new n", "[title]", "Create a thread"],
  ["worktree wt", "[title]", "Create a thread in a new worktree"],
  ["vsplit vs split", "", "Split vertically"],
  ["close q", "", "Close active pane"],
  ["only zen", "", "Toggle Zen mode"],
  ["diff", "", "Show diff"],
  ["files", "", "Show files"],
  ["terminal term", "", "Show terminal"],
  ["close-inspector noclose", "", "Close inspector"],
  ["browser b url", "[url]", "Open browser preview"],
  ["grep rg", "[query]", "Search project files"],
  ["add-project project", "[path]", "Add a project"],
  ["git branch branches", "", "Browse Git branches"],
  ["pull", "", "Pull from upstream"],
  ["commit", "[msg]", "Commit changes"],
  ["fork", "", "Fork thread"],
  ["delete", "", "Delete thread permanently"],
  ["unread", "", "Mark thread unread"],
  ["archive", "", "Archive thread"],
  ["settle", "", "Mark thread settled"],
  ["unsettle", "", "Mark thread unsettled"],
  ["pin", "", "Toggle pin"],
  ["snooze", "[1h|3h|tomorrow|1w]", "Snooze thread (default 1h)"],
  ["wake unsnooze", "", "Wake snoozed thread"],
  ["tag", "<name>", "Add tag to thread"],
  ["untag", "<name>", "Remove tag from thread"],
  ["move-project move", "", "Move thread to another project"],
  ["stop", "", "Stop thread"],
  ["force-stop", "", "Force stop thread process"],
  ["rename", "<title>", "Rename thread"],
  ["group", "", "Add or move thread to a group"],
  ["ungroup", "", "Remove thread from its group"],
  ["model m", "[query]", "Choose a model"],
  ["mode", "plan|default", "Set interaction mode"],
  ["plan", "", "Enter plan mode"],
  ["default", "", "Enter default mode"],
  ["theme", "[" + themes.join("|") + "]", "Choose a theme"],
  ["settings", "", "Open settings"],
  ["details", "", "Customize thread details"],
  ["sidebar-rows rows", "", "Customize sidebar thread rows"],
  ["usage", "", "Configure the usage indicator"],
  ["usage-report", "", "View cost, tokens and limits"],
  ["voice", "", "Toggle voice input"],
  ["mute", "", "Toggle notification mute"],
  ["stash", "", "Stash current composer draft"],
  ["pop", "", "Restore stashed composer draft"],
  ["reopen", "", "Reopen last closed view or split"],
  ["connect", "[url]", "Connect to a server"],
  ["demo", "", "Enter demo mode"],
  ["update check-update", "", "Check for vi3code updates"],
  ["help h", "", "Show help"],
];

const aliases = new Map<string, string>();
export const EX_COMMANDS: readonly ExCommandSuggestion[] = definitions.flatMap(
  ([names, args, description]) => {
    const keys = names.split(" ");
    return keys.map(name => {
      aliases.set(name, keys[0]);
      return { name, usage: (":" + name + " " + args).trimEnd(), description };
    });
  },
);

function normalize(input: string) {
  return input.trim().replace(/^:\s*/, "");
}

export function canonicalCommandName(name: string): string {
  const key = normalize(name).toLowerCase();
  return aliases.get(key) ?? key;
}

export function filterExCommands(input: string): readonly ExCommandSuggestion[] {
  const [prefix] = normalize(input).toLowerCase().split(/\s+/);
  return EX_COMMANDS.filter(command => command.name.startsWith(prefix));
}

export function parseExCommand(raw: string): ParsedCommand {
  const input = normalize(raw);
  const [name] = input.split(/\s+/);
  const arg = input.slice(name.length).trim();
  const command = aliases.get(name.toLowerCase());
  const unknown: ParsedCommand = { kind: "unknown", raw };
  switch (command) {
    case "new":
    case "worktree":
      return { kind: "new", worktree: command === "worktree", ...(arg && { title: arg }) };
    case "browser":
      return { kind: "browser", ...(arg && { url: arg }) };
    case "grep":
      return { kind: "grep", ...(arg && { query: arg }) };
    case "add-project":
      return { kind: "project", action: "add", ...(arg && { path: arg }) };
    case "commit":
      return { kind: "git", action: "commit", ...(arg && { message: arg }) };
    case "rename":
      return arg ? { kind: "thread", action: "rename", arg } : unknown;
    case "snooze": {
      if (!arg) return { kind: "thread", action: "snooze", arg: "1h" };
      const preset = arg.toLowerCase();
      return preset === "1h" || preset === "3h" || preset === "tomorrow" || preset === "1w"
        ? { kind: "thread", action: "snooze", arg: preset }
        : unknown;
    }
    case "tag":
    case "untag":
      return { kind: "thread", action: command, arg: arg || "" };
    case "model":
      return arg ? { kind: "model", query: arg } : { kind: "model" };
    case "connect":
      return arg ? { kind: "connect", url: arg } : { kind: "connect" };
    case "mode":
      return arg === "plan" || arg === "default" || arg === "" ? { kind: "mode", mode: arg } : unknown;
    case "theme": {
      if (!arg) return { kind: "theme" };
      const theme = themes.find(id => id === arg);
      return theme ? { kind: "theme", theme } : unknown;
    }
  }
  if (arg) return unknown;
  switch (command) {
    case "vsplit":
    case "close":
      return { kind: "split", action: command };
    case "only":
      return { kind: "split", action: "zen" };
    case "diff":
    case "files":
    case "terminal":
      return { kind: "inspector", tab: command };
    case "close-inspector":
      return { kind: "inspector", tab: "close" };
    case "git":
      return { kind: "git", action: "branches" };
    case "pull":
      return { kind: "git", action: "pull" };
    case "fork":
    case "delete":
    case "unread":
    case "archive":
    case "settle":
    case "unsettle":
    case "pin":
    case "stop":
    case "force-stop":
    case "wake":
    case "group":
    case "ungroup":
      return { kind: "thread", action: command };
    case "move-project":
      return { kind: "thread", action: "move-workspace" };
    case "plan":
    case "default":
      return { kind: "mode", mode: command };
    case "demo":
    case "settings":
    case "details":
    case "sidebar-rows":
    case "usage":
    case "usage-report":
    case "voice":
    case "mute":
    case "stash":
    case "pop":
    case "reopen":
    case "update":
    case "help":
      return { kind: command };
    default:
      return unknown;
  }
}
