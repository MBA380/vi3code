import { describe, expect, it } from "vitest";
import {
  armFreshSession,
  detectComposerTrigger,
  disarmFreshSession,
  isClearComposerCommand,
  isCompactComposerCommand,
  isCurrencyAmountQuery,
  isForkComposerCommand,
  isFreshSessionArmed,
  isLineReferenceQuery,
  isModelComposerCommand,
  isPathWord,
  isSecretComposerCommand,
  isUsageLimitsCommand,
  parseCodexFeedbackCommand,
  parseSideChatCommand,
  pastedSecretReference,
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
    expect(detectComposerTrigger("/btw", 4)).toEqual({
      kind: "slash",
      query: "btw",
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

  it("merges built-in, provider, and skill slash commands by prompt position and availability", () => {
    const providerCommands = [
      { name: "fork", description: "provider duplicate fork" },
      { name: "btw", description: "provider duplicate btw" },
      { name: "compact", description: "Compact thread context" },
      { name: "review", description: "Run review", input: { hint: "path" } },
    ];
    const skills = [
      { name: "commit", shortDescription: "Write a commit" },
      { name: "off", enabled: false },
    ];

    const atStart = searchSlashCommandItems(providerCommands, skills, "", true, {
      usageLimitsAvailable: true,
    });
    expect(atStart.map((i) => i.insertText)).toEqual([
      "/model",
      "/secret",
      "/side",
      "/btw",
      "/fork",
      "/clear",
      "/compact",
      "/review",
      "/usage-limits",
      "/skill:commit",
    ]);
    expect(atStart.find((i) => i.name === "fork")?.source).toBe("builtin");
    expect(atStart.find((i) => i.name === "btw")?.source).toBe("builtin");
    expect(atStart.find((i) => i.name === "review")?.hint).toBe("path");

    const restricted = searchSlashCommandItems(providerCommands, skills, "", true, {
      secretAvailable: false,
      sideChatAvailable: false,
      forkAvailable: false,
      freshSessionAvailable: false,
      compactAvailable: false,
    });
    expect(restricted.map((i) => i.insertText)).toEqual(["/model", "/review", "/skill:commit"]);

    const midPrompt = searchSlashCommandItems(providerCommands, skills, "", false);
    expect(midPrompt.map((i) => i.insertText)).toEqual(["/model", "/secret", "/skill:commit"]);

    const btwQueried = searchSlashCommandItems(providerCommands, skills, "btw", true);
    expect(btwQueried.map((i) => i.insertText)).toEqual(["/btw"]);

    // Provider slash command matching a skill name shadows `/skill:<name>` at prompt start
    const shadowed = searchSlashCommandItems(
      [{ name: "orca-cli", description: "Native orca command" }],
      [{ name: "orca-cli", description: "Skill duplicate" }, { name: "extra", description: "Other skill" }],
      "",
      true,
    );
    expect(shadowed.map((i) => i.insertText)).toContain("/orca-cli");
    expect(shadowed.map((i) => i.insertText)).not.toContain("/skill:orca-cli");
    expect(shadowed.map((i) => i.insertText)).toContain("/skill:extra");
  });

  it("parses /btw, /side, /clear, /fork, /model, /secret, /usage-limits, /compact, and /feedback", () => {
    expect(parseSideChatCommand("/btw how does auth work?")).toEqual({ prompt: "how does auth work?" });
    expect(parseSideChatCommand("/btw /btw double prefix")).toEqual({ prompt: "double prefix" });
    expect(parseSideChatCommand("/btw")).toEqual({ prompt: "" });
    expect(parseSideChatCommand("/side /btw stays literal")).toEqual({ prompt: "/btw stays literal" });
    expect(parseSideChatCommand("/side\nmultiline question")).toEqual({ prompt: "multiline question" });
    expect(parseSideChatCommand("/sideways nope")).toBeNull();
    expect(parseSideChatCommand("not /btw")).toBeNull();

    expect(isClearComposerCommand("/clear")).toBe(true);
    expect(isClearComposerCommand("  /CLEAR  ")).toBe(true);
    expect(isClearComposerCommand("/clear extra")).toBe(false);

    expect(isForkComposerCommand("/fork")).toBe(true);
    expect(isForkComposerCommand("/fork extra")).toBe(false);

    expect(isModelComposerCommand("/model")).toBe(true);
    expect(isSecretComposerCommand("/secret")).toBe(true);
    expect(isUsageLimitsCommand("/usage-limits")).toBe(true);
    expect(isCompactComposerCommand("/compact")).toBe(true);
    expect(isCompactComposerCommand("/compact focus on tests")).toBe(true);
    expect(isCompactComposerCommand("/compaction")).toBe(false);

    expect(parseCodexFeedbackCommand("/feedback")).toEqual({});
    expect(parseCodexFeedbackCommand("/feedback slow response")).toEqual({ reason: "slow response" });
    expect(parseCodexFeedbackCommand("hello /feedback")).toBeNull();

    expect(pastedSecretReference("API_KEY", "/tmp/secrets/files/abc")).toBe(
      "API_KEY (saved in `/tmp/secrets/files/abc`; read it inside commands and never print it)",
    );

    armFreshSession("t-fresh");
    expect(isFreshSessionArmed("t-fresh")).toBe(true);
    disarmFreshSession("t-fresh");
    expect(isFreshSessionArmed("t-fresh")).toBe(false);
  });
});
