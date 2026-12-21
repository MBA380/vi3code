#!/usr/bin/env node
/**
 * Bidirectional Upstream Protocol & Feature Parity Checker for vi3code
 *
 * Fetches T3 Code's public contract files from `pingdotgg/t3code` on GitHub and:
 *   1. Verifies `ORCHESTRATION_PROTOCOL_VERSION` and every RPC method, orchestration
 *      command, and turn-item type implemented by vi3code still exists upstream (drift check).
 *   2. Scans ALL upstream RPC methods, orchestration commands, and turn-item types against
 *      `upstream-parity.json` so any newly shipped upstream feature is flagged as [NEW UPSTREAM].
 *
 * Usage:
 *   pnpm check:upstream          # Drift check + new upstream feature scan
 *   pnpm audit:upstream          # Same + prints full list of planned/unimplemented upstream features
 */

import { readFileSync } from "node:fs";

const manifest = JSON.parse(
  readFileSync(new URL("../upstream-parity.json", import.meta.url), "utf8"),
);
const showAudit = process.argv.includes("--audit");

async function fetchRaw(path) {
  const url = `https://raw.githubusercontent.com/pingdotgg/t3code/main/${path}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (${res.status})`);
  }
  return res.text();
}

function matchesPattern(name, patterns) {
  return patterns.some((pat) =>
    pat.endsWith("*") ? name.startsWith(pat.slice(0, -1)) : name === pat,
  );
}

function flattenPlanned(plannedMap) {
  return Object.values(plannedMap).flat();
}

async function main() {
  console.log("Checking upstream pingdotgg/t3code protocol & feature parity...\n");
  const [envTs, rpcTs, orchTs, detailsTs] = await Promise.all([
    fetchRaw("packages/contracts/src/environment.ts"),
    fetchRaw("packages/contracts/src/rpc.ts"),
    fetchRaw("packages/contracts/src/orchestrationV2.ts"),
    fetchRaw("apps/web/src/components/chat/threadDetailsItems.ts"),
  ]);

  const combined = `${rpcTs}\n${orchTs}`;
  let failures = 0;

  // 1. Protocol version check
  const versionMatch = envTs.match(/ORCHESTRATION_PROTOCOL_VERSION\s*=\s*(\d+)/);
  const upstreamVersion = versionMatch ? Number(versionMatch[1]) : null;
  if (upstreamVersion !== manifest.protocolVersion) {
    console.error(
      `[DRIFT] Upstream ORCHESTRATION_PROTOCOL_VERSION is ${upstreamVersion}, expected ${manifest.protocolVersion}`,
    );
    failures += 1;
  } else {
    console.log(`[OK] ORCHESTRATION_PROTOCOL_VERSION = ${upstreamVersion}`);
  }

  // 2. Verify all implemented RPCs, commands, and turn item types still exist upstream
  const missingRpcs = manifest.rpcMethods.implemented.filter(
    (m) => !combined.includes(`"${m}"`),
  );
  const missingCmds = manifest.orchestrationCommands.implemented.filter(
    (c) => !orchTs.includes(`"${c}"`),
  );
  const missingTurnItems = manifest.turnItemTypes.implemented.filter(
    (t) => !orchTs.includes(`"${t}"`),
  );

  for (const m of missingRpcs) {
    console.error(`[DRIFT] Implemented RPC missing upstream: ${m}`);
    failures += 1;
  }
  for (const c of missingCmds) {
    console.error(`[DRIFT] Implemented command missing upstream: ${c}`);
    failures += 1;
  }
  for (const t of missingTurnItems) {
    console.error(`[DRIFT] Implemented turn-item type missing upstream: ${t}`);
    failures += 1;
  }

  if (failures === 0) {
    console.log(
      `[OK] All ${manifest.rpcMethods.implemented.length} implemented RPCs, ` +
        `${manifest.orchestrationCommands.implemented.length} commands, and ` +
        `${manifest.turnItemTypes.implemented.length} turn-item types match upstream main.`,
    );
  }

  // New display preferences can ship without a new RPC. Compare the two persisted
  // ID lists and their order without importing or executing upstream code.
  const local = readFileSync(new URL("../src/state/threadDetails.ts", import.meta.url), "utf8");
  const rows = [...local.matchAll(/\[\s*"([\w-]+)",\s*"[^"]+",\s*(true|false),\s*"([\w-]+)"/g)];
  const settings = detailsTs.split("const THREAD_DETAILS_ITEMS =")[1]?.split("] as const")[0] ?? "";
  const layout = detailsTs.split("const THREAD_DETAILS_BLOCKS =")[1]?.split("] as const")[0] ?? "";
  const defaults = [...settings.matchAll(/\bid:\s*"([^"]+)"[\s\S]*?defaultVisible:\s*(true|false)/g)]
    .map(([, id, visible]) => id + "=" + visible);
  const blocks = [...layout.matchAll(/\bid:\s*"([^"]+)"/g)].map(([, id]) => id);
  for (const [name, expected, actual] of [
    ["options", defaults, rows.map(([, id, visible]) => id + "=" + visible)],
    ["layout", blocks, [...new Set(rows.map((row) => row[3]))]],
  ]) {
    if (!expected.length || expected.join() !== actual.join()) {
      console.error(`[DRIFT] Thread details ${name} differ.\nT3: ${expected.join(", ")}\nvi3code: ${actual.join(", ")}`);
      failures += 1;
    } else {
      console.log(`[OK] Thread details ${name} match upstream (${expected.length}).`);
    }
  }

  // 3. Bidirectional scan: discover ALL upstream RPC methods & commands/events
  const upstreamRpcs = [
    ...new Set([
      ...[...rpcTs.matchAll(/:\s*"([a-zA-Z0-9_.-]+)"/g)]
        .map((m) => m[1])
        .filter((s) => s.includes(".") || s.startsWith("subscribe")),
      ...[...orchTs.matchAll(/:\s*"(orchestration\.[a-zA-Z0-9_.-]+)"/g)].map(
        (m) => m[1],
      ),
    ]),
  ].sort();

  const plannedRpcPatterns = flattenPlanned(manifest.rpcMethods.planned);
  const rpcCounts = { implemented: 0, delegated: 0, planned: 0, ignored: 0 };
  const newUpstreamRpcs = [];

  for (const rpc of upstreamRpcs) {
    if (manifest.rpcMethods.implemented.includes(rpc)) {
      rpcCounts.implemented += 1;
    } else if (
      manifest.rpcMethods.delegatedToSettingsPrefixes.some((p) =>
        rpc.startsWith(p),
      )
    ) {
      rpcCounts.delegated += 1;
    } else if (matchesPattern(rpc, plannedRpcPatterns)) {
      rpcCounts.planned += 1;
    } else if (manifest.rpcMethods.ignored.includes(rpc)) {
      rpcCounts.ignored += 1;
    } else {
      newUpstreamRpcs.push(rpc);
    }
  }

  // Scan orchestration dotted command/event literals (contains '.')
  const upstreamDotted = [
    ...new Set(
      [...orchTs.matchAll(/type:\s*Schema\.Literal\("([a-z0-9._-]+)"\)/g)]
        .map((m) => m[1])
        .filter((s) => s.includes(".")),
    ),
  ].sort();

  const plannedCmdPatterns = flattenPlanned(manifest.orchestrationCommands.planned);
  const newUpstreamCmds = [];
  for (const cmd of upstreamDotted) {
    if (
      !manifest.orchestrationCommands.implemented.includes(cmd) &&
      !manifest.orchestrationCommands.internalOrEvents.includes(cmd) &&
      !matchesPattern(cmd, plannedCmdPatterns)
    ) {
      newUpstreamCmds.push(cmd);
    }
  }

  console.log("\n=== Upstream Parity Summary ===");
  console.log(
    `RPCs (${upstreamRpcs.length} total): ${rpcCounts.implemented} implemented, ` +
      `${rpcCounts.delegated} delegated to T3 Settings, ${rpcCounts.planned} tracked/planned, ` +
      `${rpcCounts.ignored} ignored, ${newUpstreamRpcs.length} new`,
  );
  console.log(
    `Orchestration commands/events (${upstreamDotted.length} total): ` +
      `${manifest.orchestrationCommands.implemented.length} implemented, ` +
      `${plannedCmdPatterns.length} tracked/planned, ${newUpstreamCmds.length} new`,
  );

  if (newUpstreamRpcs.length > 0 || newUpstreamCmds.length > 0) {
    console.log("\n=== [NEW UPSTREAM] Uncategorized Upstream Additions ===");
    for (const r of newUpstreamRpcs) console.log(`  [NEW RPC]     ${r}`);
    for (const c of newUpstreamCmds) console.log(`  [NEW COMMAND] ${c}`);
    console.log(
      "\nAdd these to upstream-parity.json under implemented, delegated, planned, or ignored.",
    );
  } else {
    console.log("\n[OK] Zero uncategorized upstream RPCs or commands.");
  }

  if (showAudit) {
    console.log("\n=== Tracked Unimplemented Upstream Features (Planned) ===");
    for (const [category, items] of Object.entries(manifest.rpcMethods.planned)) {
      console.log(`  • ${category}: ${items.join(", ")}`);
    }
    for (const [category, items] of Object.entries(manifest.orchestrationCommands.planned)) {
      console.log(`  • ${category} (commands): ${items.join(", ")}`);
    }
  }

  if (failures > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
