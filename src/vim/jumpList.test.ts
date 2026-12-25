import { describe, expect, it } from "vitest";
import {
  INITIAL_JUMP_LIST,
  MAX_JUMP_ENTRIES,
  pruneMissingThreads,
  pushJump,
  stepJump,
} from "./jumpList";

describe("jumpList", () => {
  it("supports push, dedupe, back/forward stepping, and forward truncation", () => {
    let state = INITIAL_JUMP_LIST;
    state = pushJump(state, { threadId: "t1", pane: "primary" });
    // Consecutive duplicate ignored
    expect(pushJump(state, { threadId: "t1", pane: "primary" })).toBe(state);

    state = pushJump(state, { threadId: "t2", pane: "primary" });
    state = pushJump(state, { threadId: "t3", pane: "inspector", inspectorTab: "files", filePath: "a.ts", line: 10 });
    expect(state.index).toBe(2);

    const back1 = stepJump(state, -1);
    expect(back1.entry?.threadId).toBe("t2");
    const back2 = stepJump(back1.state, -1);
    expect(back2.entry?.threadId).toBe("t1");
    expect(stepJump(back2.state, -1).entry).toBeNull();

    const fwd = stepJump(back2.state, 1);
    expect(fwd.entry?.threadId).toBe("t2");

    // New jump from middle truncates forward entry t3
    const branched = pushJump(fwd.state, { threadId: "t4", pane: "secondary" });
    expect(branched.entries.map((e) => e.threadId)).toEqual(["t1", "t2", "t4"]);
    expect(stepJump(branched, 1).entry).toBeNull();
  });

  it("caps history at 100 entries", () => {
    let state = INITIAL_JUMP_LIST;
    for (let i = 0; i < MAX_JUMP_ENTRIES + 25; i++) {
      state = pushJump(state, { threadId: `t-${i}`, pane: "primary" });
    }
    expect(state.entries).toHaveLength(MAX_JUMP_ENTRIES);
    expect(state.entries[0]?.threadId).toBe("t-25");
    expect(state.entries.at(-1)?.threadId).toBe(`t-${MAX_JUMP_ENTRIES + 24}`);
    expect(state.index).toBe(MAX_JUMP_ENTRIES - 1);
  });

  it("prunes deleted threads and preserves cursor position", () => {
    let state = INITIAL_JUMP_LIST;
    state = pushJump(state, { threadId: "t1", pane: "primary" });
    state = pushJump(state, { threadId: "t2", pane: "primary" });
    state = pushJump(state, { threadId: "t3", pane: "primary" });
    state = stepJump(state, -1).state; // pointing at t2

    const pruned = pruneMissingThreads(state, new Set(["t1", "t3"]));
    expect(pruned.entries.map((e) => e.threadId)).toEqual(["t1", "t3"]);
    expect(pruned.index).toBe(0);

    const emptied = pruneMissingThreads(state, new Set());
    expect(emptied).toEqual(INITIAL_JUMP_LIST);
  });
});
