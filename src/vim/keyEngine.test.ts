import { describe, expect, it } from "vitest";
import { EX_COMMANDS, filterExCommands, parseExCommand } from "./commands";
import {
  ALL_KEYBINDINGS_REFERENCE, CTRL_W_HINTS, G_PREFIX_HINTS, INITIAL_KEY_ENGINE_STATE, LEADER_HINTS, processNormalKey,
} from "./keyEngine";
import type { PaneId, VimAction } from "./types";

function press(sequence: string, pane: PaneId = "primary") {
  let result: ReturnType<typeof processNormalKey> = {
    state: INITIAL_KEY_ENGINE_STATE, action: null, consumed: false,
  };
  for (const token of sequence.split(" ")) {
    const key = token.split("+").at(-1)!;
    result = processNormalKey(result.state, {
      key: key === "Space" ? " " : key,
      ctrlKey: token.startsWith("Ctrl+"),
      altKey: token.startsWith("Alt+"),
      metaKey: token.startsWith("Meta+"),
      shiftKey: token.startsWith("Shift+") || /^[A-Z?]$/.test(key),
    }, pane);
  }
  return result;
}

function bindings(pane: PaneId, cases: Record<string, VimAction>) {
  for (const [sequence, action] of Object.entries(cases)) {
    it(pane + " " + sequence, () => {
      expect(press(sequence, pane)).toStrictEqual({
        action, consumed: true, state: INITIAL_KEY_ENGINE_STATE,
      });
    });
  }
}

describe("normal mode", () => {
  bindings("primary", {
    "5 j": { type: "cursor.move", delta: 5 },
    "1 2 k": { type: "cursor.move", delta: -12 },
    J: { type: "cursor.scroll", delta: 1 },
    K: { type: "cursor.scroll", delta: -1 },
    "3 J": { type: "cursor.scroll", delta: 3 },
    "5 K": { type: "cursor.scroll", delta: -5 },
    "1 0 ArrowDown": { type: "cursor.move", delta: 10 },
    ArrowUp: { type: "cursor.move", delta: -1 },
    "Ctrl+d": { type: "cursor.halfPage", direction: 1 },
    "Ctrl+u": { type: "cursor.halfPage", direction: -1 },
    "Ctrl+o": { type: "history.jump", direction: -1 },
    "Ctrl+i": { type: "history.jump", direction: 1 },
    "Ctrl+Shift+T": { type: "view.reopenClosed" },
    "Space S": { type: "thread.settleAndAdvance" },
    "g g": { type: "cursor.top" },
    G: { type: "cursor.bottom" },
    "g b": { type: "inspector.toggle", tab: "browser" },
    "Space b": { type: "inspector.toggle", tab: "browser" },
    "Space g": { type: "inspector.grep" },
    "Space Shift G": { type: "modal.open", modal: "git-branch" },
    "Space P": { type: "modal.open", modal: "add-project" },
    "Space /": { type: "modal.open", modal: "thread-search" },
    "g d": { type: "inspector.toggle", tab: "diff" },
    "g f": { type: "inspector.toggle", tab: "files" },
    "g t": { type: "inspector.toggle", tab: "terminal" },
    "z a": { type: "fold.toggle" },
    "z o": { type: "fold.open" },
    "z c": { type: "fold.close" },
    "z M": { type: "fold.closeAll" },
    "z R": { type: "fold.openAll" },
    "] a": { type: "workspace.nextAttention", direction: 1 },
    "[ a": { type: "workspace.nextAttention", direction: -1 },
    "] m": { type: "cursor.jumpSection", kind: "message", direction: 1 },
    "[ e": { type: "cursor.jumpSection", kind: "error", direction: -1 },
    "] t": { type: "cursor.jumpSection", kind: "tool", direction: 1 },
    "[ c": { type: "cursor.jumpSection", kind: "hunk", direction: -1 },
    ":": { type: "mode.command" },
    "/": { type: "mode.search" },
    "Ctrl+w v": { type: "workspace.splitVertical" },
    "Ctrl+w h": { type: "focus.direction", direction: "left" },
    "Ctrl+w c": { type: "workspace.closeSplit" },
    "Ctrl+w q": { type: "workspace.closeSplit" },
    "Ctrl+w j": { type: "focus.direction", direction: "down" },
    "Ctrl+w k": { type: "focus.direction", direction: "up" },
    "Ctrl+w l": { type: "focus.direction", direction: "right" },
    "Ctrl+w o": { type: "workspace.maximize" },
    "Ctrl+w x": { type: "workspace.swapSplits" },
    "Ctrl+w =": { type: "workspace.equalizeSplits" },
    "Ctrl+w Ctrl+w": { type: "focus.cycle", direction: 1 },
    "Ctrl+w w": { type: "focus.cycle", direction: 1 },
    "Ctrl+w W": { type: "focus.cycle", direction: -1 },
    "Ctrl+w p": { type: "focus.previous" },
    "Ctrl+w 1": { type: "focus.paneById", pane: "sidebar" },
    "Ctrl+w 2": { type: "focus.paneById", pane: "primary" },
    "Ctrl+w 3": { type: "focus.paneById", pane: "secondary" },
    "Ctrl+w 4": { type: "focus.paneById", pane: "inspector" },
    "Ctrl+h": { type: "focus.direction", direction: "left" },
    "Alt+h": { type: "focus.direction", direction: "left" },
    "Alt+l": { type: "focus.direction", direction: "right" },
    "Space M": { type: "thread.moveProject" },
    "Space D": { type: "thread.delete" },
    "2 3 G": { type: "cursor.line", index: 22 },
    "4 g g": { type: "cursor.line", index: 3 },
    "2 [ u": { type: "cursor.jumpSection", kind: "prompt", direction: -1, count: 2 },
    "] q": { type: "cursor.jumpSection", kind: "queue", direction: 1 },
    "z z": { type: "cursor.align", position: "center" },
    "z t": { type: "cursor.align", position: "start" },
    "z b": { type: "cursor.align", position: "end" },
    H: { type: "cursor.viewport", position: "start" },
    M: { type: "cursor.viewport", position: "center" },
    L: { type: "cursor.viewport", position: "end" },
    "g Ctrl+h": { type: "focus.direction", direction: "left" },
    "Ctrl+j": { type: "focus.direction", direction: "down" },
    "Ctrl+k": { type: "focus.direction", direction: "up" },
    "Ctrl+l": { type: "focus.direction", direction: "right" },
    "Space i": { type: "modal.open", modal: "details" },
    "Space U": { type: "modal.open", modal: "usage-report" },
    "Space u": { type: "modal.open", modal: "usage" },
    "Space Space": { type: "modal.open", modal: "fuzzy" },
    "Space v": { type: "workspace.splitVertical" },
    "Space d": { type: "inspector.toggle", tab: "diff" },
    "Space Shift ?": { type: "modal.open", modal: "help" },
    "?": { type: "modal.open", modal: "help" },
    "Space p": { type: "thread.toggleInteractionMode" },
    "2 Space Escape": { type: "mode.normal" },
    "4 g Ctrl+[": { type: "mode.normal" },
  });
  for (let index = 1; index <= 9; index++) {
    const action = { type: "workspace.selectThreadIndex", index } as const;
    bindings("sidebar", { ["Alt+" + index]: action, ["g " + index]: action });
  }
  it.each([["KeyH", "˙", "left"], ["KeyL", "¬", "right"]])("handles Option on %s", (code, key, direction) => {
    const event = { code, key, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false };
    for (const physicalKey of [code, undefined]) {
      expect(processNormalKey(INITIAL_KEY_ENGINE_STATE, { ...event, code: physicalKey }, "sidebar").action)
        .toEqual({ type: "focus.direction", direction });
    }
    for (const modifier of ["ctrlKey", "metaKey", "shiftKey"]) {
      expect(processNormalKey(INITIAL_KEY_ENGINE_STATE, { ...event, [modifier]: true }, "sidebar").consumed).toBe(false);
    }
  });
  it("publishes hints and waits for the second key", () => {
    expect(press("Space")).toMatchObject({
      action: null, consumed: true, state: { leaderActive: true, hints: LEADER_HINTS },
    });
    expect(LEADER_HINTS).toEqual(expect.arrayContaining([
      { key: "b", label: "Browser Preview" }, { key: "g", label: "Project Grep" },
      { key: "G", label: "Git Branches" }, { key: "P", label: "Add Project" },
      { key: "/", label: "Search All Threads" },
      { key: "M", label: "Move thread to project" }, { key: "D", label: "Delete thread" },
    ]));
    expect(G_PREFIX_HINTS).toContainEqual({ key: "b", label: "Browser Preview" });
    expect(press("Ctrl+w").state.hints).toEqual(CTRL_W_HINTS);
    expect(CTRL_W_HINTS.map(h => h.key)).toEqual(expect.arrayContaining(["Ctrl+w", "w", "W", "p", "1", "2", "3", "4", "x", "=", "o"]));
    for (const { key } of CTRL_W_HINTS) expect(press("Ctrl+w " + key).action).not.toBeNull();
    expect(ALL_KEYBINDINGS_REFERENCE.find(s => s.category === "Normal")?.bindings.map(h => h.key))
      .toEqual(expect.arrayContaining(["Alt+h", "Alt+l"]));
    expect(press("g").state.hints).toEqual(G_PREFIX_HINTS);
    expect(press("1 0").state.countBuffer).toBe("10");
  });
  it.each(["0", "3 Alt+2", "Space x", "g 0", "z j", "Meta+j", "Alt+0", "d d"])(
    "clears invalid input %s without dispatch", sequence => {
      expect(press(sequence)).toEqual({ state: INITIAL_KEY_ENGINE_STATE, action: null, consumed: false });
    },
  );
});

describe("pane bindings", () => {
  for (const pane of ["sidebar", "inspector"] as const) {
    it(`${pane} leaves Ctrl+Shift+Tab to the browser`, () => {
      expect(processNormalKey(INITIAL_KEY_ENGINE_STATE, {
        key: "Tab", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false,
      }, pane)).toStrictEqual({ action: null, consumed: false, state: INITIAL_KEY_ENGINE_STATE });
    });

    it(`${pane} documents both Tab directions`, () => {
      const section = ALL_KEYBINDINGS_REFERENCE.find(({ category }) => category.toLowerCase() === pane);
      expect(section?.bindings.map(({ key }) => key)).toEqual(expect.arrayContaining(["Tab", "Shift+Tab"]));
    });
  }

  it("shows contextual jump hints and clears unmatched prefixes", () => {
    expect(press("]", "sidebar").state.hints.map(h => h.key)).toEqual(["a", "p", "m"]);
    expect(press("[", "inspector").state.hints.map(h => h.key)).toEqual(["a", "c"]);
    expect(press("] q", "sidebar").action).toBeNull();
    expect(press("] p", "primary").action).toBeNull();
  });

  bindings("sidebar", {
    "2 ] p": { type: "cursor.jumpSection", kind: "heading", direction: 1, count: 2 },
    "[ m": { type: "cursor.jumpSection", kind: "message", direction: -1 },
    n: { type: "thread.new" }, W: { type: "thread.new", worktree: true },
    v: { type: "sidebar.openSelected", split: true }, f: { type: "sidebar.cycleFilter" },
    Tab: { type: "sidebar.cycleFilter", direction: 1 },
    "Shift+Tab": { type: "sidebar.cycleFilter", direction: -1 },
    "d d": { type: "thread.archive" }, Enter: { type: "sidebar.openSelected" },
    l: { type: "fold.open" }, h: { type: "fold.close" },
    ArrowLeft: { type: "fold.close" }, ArrowRight: { type: "fold.open" },
    p: { type: "thread.pinToggle" }, s: { type: "thread.settleToggle" },
    Z: { type: "thread.snoozeToggle" },
    t: { type: "modal.open", modal: "thread-tags" },
    P: { type: "modal.open", modal: "move-workspace" },
    M: { type: "sidebar.toggleViewMode" }, F: { type: "thread.fork" },
    u: { type: "thread.markUnread" }, D: { type: "thread.delete" },
    r: { type: "thread.rename" }, x: { type: "thread.archive" },
    N: { type: "search.next", direction: -1 },
  });
  for (const pane of ["primary", "secondary"] as const) {
    bindings(pane, {
      i: { type: "mode.insert", position: "end" }, I: { type: "mode.insert", position: "start" },
      a: { type: "mode.insert", position: "end" }, o: { type: "mode.insert", position: "end" },
      S: { type: "thread.stop" }, "Ctrl+c": { type: "thread.stop" },
      "Ctrl+Enter": { type: "thread.sendQueuedNow" },
      "Meta+Enter": { type: "thread.sendQueuedNow" },
      A: { type: "thread.approve" }, D: { type: "thread.decline" },
      "y y": { type: "thread.yank" }, Y: { type: "thread.yank" },
      "Ctrl+f": { type: "search.transcript" }, N: { type: "search.next", direction: -1 },
      Enter: { type: "fold.toggle" }, l: { type: "fold.open" }, h: { type: "fold.close" },
      n: { type: "search.next", direction: 1 },
    });
  }
  bindings("inspector", {
    i: { type: "mode.insert", position: "end" },
    a: { type: "mode.insert", position: "end" },
    Tab: { type: "inspector.nextTab" }, q: { type: "inspector.toggle" },
    "Shift+Tab": { type: "inspector.prevTab" },
    Enter: { type: "fold.toggle" }, n: { type: "search.next", direction: 1 },
    N: { type: "search.next", direction: -1 },
    "Space V": { type: "thread.voiceToggle" },
    "Space ,": { type: "modal.open", modal: "settings" },
  });
});

describe("Ex commands", () => {
  const cases = {
    "new n": { kind: "new", worktree: false },
    "wt worktree": { kind: "new", worktree: true },
    "vsplit vs split": { kind: "split", action: "vsplit" },
    "q close": { kind: "split", action: "close" },
    "only zen": { kind: "split", action: "zen" },
    "browser b url": { kind: "browser" },
    "grep rg": { kind: "grep" },
    "add-project project": { kind: "project", action: "add" },
    "git branch branches": { kind: "git", action: "branches" },
    pull: { kind: "git", action: "pull" },
    commit: { kind: "git", action: "commit" },
    diff: { kind: "inspector", tab: "diff" },
    files: { kind: "inspector", tab: "files" },
    "term terminal": { kind: "inspector", tab: "terminal" },
    "noclose close-inspector": { kind: "inspector", tab: "close" },
    "model m": { kind: "model" },
    plan: { kind: "mode", mode: "plan" },
    default: { kind: "mode", mode: "default" },
    theme: { kind: "theme" }, settings: { kind: "settings" }, voice: { kind: "voice" }, connect: { kind: "connect" },
    details: { kind: "details" },
    usage: { kind: "usage" },
    "usage-report": { kind: "usage-report" },
    demo: { kind: "demo" }, "help h": { kind: "help" },
  };
  for (const [names, expected] of Object.entries(cases)) {
    it.each(names.split(" "))("parses :%s", name => {
      expect(parseExCommand(":" + name)).toStrictEqual(expected);
    });
  }
  it.each(["fork", "delete", "unread", "archive", "settle", "unsettle", "pin", "stop"])("parses %s", action => {
    expect(parseExCommand(action)).toEqual({ kind: "thread", action });
  });
  it.each(["tokyo-night", "catppuccin", "gruvbox", "obsidian"])("selects %s", theme => {
    expect(parseExCommand(":theme " + theme)).toEqual({ kind: "theme", theme });
  });
  it.each(["browser", "b", "url"])("accepts a URL for %s", name => {
    expect(parseExCommand(":" + name + " localhost:5173/a?q=A")).toStrictEqual({
      kind: "browser", url: "localhost:5173/a?q=A",
    });
  });
  it.each(["grep", "rg"])("preserves query spacing for %s", name => {
    expect(parseExCommand(name + "  Foo  Bar ")).toEqual({ kind: "grep", query: "Foo  Bar" });
  });
  it.each(["add-project", "project"])("accepts spaces in paths for %s", name => {
    expect(parseExCommand(name + " /My Repo")).toEqual({ kind: "project", action: "add", path: "/My Repo" });
  });
  it("preserves the commit message", () => {
    expect(parseExCommand(":commit Fix: handle spaces")).toStrictEqual({
      kind: "git", action: "commit", message: "Fix: handle spaces",
    });
  });
  it.each(["git", "branch", "branches", "pull", "delete", "unread", "fork"])("rejects extra arguments for %s", name => {
    const raw = ":" + name + " extra";
    expect(parseExCommand(raw)).toEqual({ kind: "unknown", raw });
  });
  it("preserves arguments and trims surrounding whitespace", () => {
    expect(parseExCommand(" :n  Fix UI ")).toEqual({ kind: "new", title: "Fix UI", worktree: false });
    expect(parseExCommand("wt Fix UI")).toEqual({ kind: "new", title: "Fix UI", worktree: true });
    expect(parseExCommand(":rename A  B")).toEqual({ kind: "thread", action: "rename", arg: "A  B" });
    expect(parseExCommand(":m My Model")).toEqual({ kind: "model", query: "My Model" });
    expect(parseExCommand(":connect ws://host")).toEqual({ kind: "connect", url: "ws://host" });
    expect(parseExCommand(":mode plan")).toEqual(parseExCommand(":plan"));
    expect(parseExCommand(":mode default")).toEqual(parseExCommand(":default"));
    expect(parseExCommand(":mode")).toEqual({ kind: "mode", mode: "" });
  });
  it.each(["", ":bad arg", ":rename", ":mode auto", ":theme red", ":archive extra"])(
    "returns original invalid command %s", raw => {
      expect(parseExCommand(raw)).toEqual({ kind: "unknown", raw });
    },
  );
  it("filters suggestions by command prefix", () => {
    expect(filterExCommands(":")).toEqual(EX_COMMANDS);
    expect(filterExCommands(":delete")[0].description).toBe("Delete thread permanently");
    expect(filterExCommands(":Te").map(item => item.name).sort()).toEqual(["term", "terminal"]);
    expect(filterExCommands("theme gru").map(item => item.name)).toEqual(["theme"]);
    expect(filterExCommands("zzz")).toEqual([]);
  });
  it("parses :group and :ungroup commands", () => {
    expect(parseExCommand(":group")).toEqual({ kind: "thread", action: "group" });
    expect(parseExCommand(":ungroup")).toEqual({ kind: "thread", action: "ungroup" });
  });
  it("parses snooze, wake, tag, untag, move-project, and force-stop commands", () => {
    expect(parseExCommand(":snooze")).toEqual({ kind: "thread", action: "snooze", arg: "1h" });
    expect(parseExCommand(":snooze 1h")).toEqual({ kind: "thread", action: "snooze", arg: "1h" });
    expect(parseExCommand(":snooze 3h")).toEqual({ kind: "thread", action: "snooze", arg: "3h" });
    expect(parseExCommand(":snooze tomorrow")).toEqual({ kind: "thread", action: "snooze", arg: "tomorrow" });
    expect(parseExCommand(":snooze 1w")).toEqual({ kind: "thread", action: "snooze", arg: "1w" });
    expect(parseExCommand(":snooze bad")).toEqual({ kind: "unknown", raw: ":snooze bad" });
    expect(parseExCommand(":wake")).toEqual({ kind: "thread", action: "wake" });
    expect(parseExCommand(":unsnooze")).toEqual({ kind: "thread", action: "wake" });
    expect(parseExCommand(":tag bug")).toEqual({ kind: "thread", action: "tag", arg: "bug" });
    expect(parseExCommand(":tag")).toEqual({ kind: "thread", action: "tag", arg: "" });
    expect(parseExCommand(":untag bug")).toEqual({ kind: "thread", action: "untag", arg: "bug" });
    expect(parseExCommand(":untag")).toEqual({ kind: "thread", action: "untag", arg: "" });
    expect(parseExCommand(":move-project")).toEqual({ kind: "thread", action: "move-workspace" });
    expect(parseExCommand(":move")).toEqual({ kind: "thread", action: "move-workspace" });
    expect(parseExCommand(":force-stop")).toEqual({ kind: "thread", action: "force-stop" });
  });
  it("parses :mute, :stash, :pop, and :reopen commands", () => {
    expect(parseExCommand(":mute")).toEqual({ kind: "mute" });
    expect(parseExCommand(":stash")).toEqual({ kind: "stash" });
    expect(parseExCommand(":pop")).toEqual({ kind: "pop" });
    expect(parseExCommand(":reopen")).toEqual({ kind: "reopen" });
  });
  it("handles Ctrl+Shift+t (both cases) and leaves Ctrl+Shift+i unbound", () => {
    expect(processNormalKey(INITIAL_KEY_ENGINE_STATE, {
      key: "t", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false,
    }, "primary")).toStrictEqual({
      action: { type: "view.reopenClosed" }, consumed: true, state: INITIAL_KEY_ENGINE_STATE,
    });
    expect(processNormalKey(INITIAL_KEY_ENGINE_STATE, {
      key: "I", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false,
    }, "primary")).toStrictEqual({ action: null, consumed: false, state: INITIAL_KEY_ENGINE_STATE });
  });
});
