import { describe, expect, it } from "vitest";
import {
  detectComposerTrigger,
  isCurrencyAmountQuery,
  isLineReferenceQuery,
  isPathWord,
  searchProviderSkills,
  searchSlashCommandItems,
} from "./composerTriggers";

describe("composerTriggers", () => {
  it("detects mention, skill, and slash triggers and suppresses false positives", () => {
    expect(detectComposerTrigger("check @src/ap", 13)).toEqual({
      kind: "mention",
      query: "src/ap",
      start: 6,
      end: 13,
      atPromptStart: false,
    });
    expect(detectComposerTrigger("@file.ts:12-20", 14)).toBeNull();
    expect(detectComposerTrigger("see @src/foo.ts:99", 18)).toBeNull();
    expect(isLineReferenceQuery("file.ts:12")).toBe(true);
    expect(isLineReferenceQuery("file.ts:12:4")).toBe(true);
    expect(isLineReferenceQuery("file.ts")).toBe(false);

    expect(detectComposerTrigger("run $rev", 8)).toEqual({
      kind: "skill",
      query: "rev",
      start: 4,
      end: 8,
      atPromptStart: false,
    });
    expect(detectComposerTrigger("costs $5", 8)).toBeNull();
    expect(detectComposerTrigger("budget $10k", 11)).toBeNull();
    expect(detectComposerTrigger("plan $20/month", 14)).toBeNull();
    expect(isCurrencyAmountQuery("1,200.50")).toBe(true);
    expect(isCurrencyAmountQuery("deploy")).toBe(false);

    expect(detectComposerTrigger("/mod", 4)).toEqual({
      kind: "slash",
      query: "mod",
      start: 0,
      end: 4,
      atPromptStart: true,
    });
    expect(detectComposerTrigger("use /mod", 8)).toEqual({
      kind: "slash",
      query: "mod",
      start: 4,
      end: 8,
      atPromptStart: false,
    });
    expect(detectComposerTrigger("/src/foo.ts", 11)).toBeNull();
    expect(detectComposerTrigger("path /a\\b", 9)).toBeNull();
    expect(isPathWord("/src/foo.ts")).toBe(true);
    expect(isPathWord("/model")).toBe(false);
  });

  it("filters, deduplicates, and ranks provider skills", () => {
    const skills = [
      { name: "disabled-skill", enabled: false, description: "alpha" },
      { name: "hidden-skill", userInvocable: false, description: "alpha" },
      { name: "dup", description: "first" },
      { name: "dup", description: "second" },
      { name: "beta", scope: "alpha-scope" },
      { name: "gamma", description: "alpha description" },
      { name: "delta", shortDescription: "alpha short" },
      { name: "epsilon", displayName: "Alpha Display" },
      { name: "alpha-tool", displayName: "Zed" },
    ];

    const results = searchProviderSkills(skills, "alpha");
    expect(results.map((s) => s.name)).toEqual([
      "alpha-tool",
      "epsilon",
      "delta",
      "gamma",
      "beta",
    ]);

    const all = searchProviderSkills(skills, "");
    expect(all.filter((s) => s.name === "dup")).toHaveLength(1);
    expect(all.find((s) => s.name === "dup")?.description).toBe("first");
    expect(all.find((s) => s.name === "disabled-skill")).toBeUndefined();
    expect(all.find((s) => s.name === "hidden-skill")).toBeUndefined();
  });

  it("merges built-in, provider, and skill slash commands by prompt position", () => {
    const providerCommands = [
      { name: "fork", description: "provider duplicate fork" },
      { name: "review", description: "Run review", input: { hint: "path" } },
    ];
    const skills = [
      { name: "commit", shortDescription: "Write a commit" },
      { name: "off", enabled: false },
    ];

    const atStart = searchSlashCommandItems(providerCommands, skills, "", true);
    expect(atStart.map((i) => i.insertText)).toEqual([
      "/model",
      "/fork",
      "/clear",
      "/review",
      "/skill:commit",
    ]);
    expect(atStart.find((i) => i.name === "fork")?.source).toBe("builtin");
    expect(atStart.find((i) => i.name === "review")?.hint).toBe("path");

    const midPrompt = searchSlashCommandItems(providerCommands, skills, "", false);
    expect(midPrompt.map((i) => i.insertText)).toEqual(["/model", "/skill:commit"]);

    const queried = searchSlashCommandItems(providerCommands, skills, "com", true);
    expect(queried.map((i) => i.insertText)).toEqual(["/skill:commit"]);
  });
});
