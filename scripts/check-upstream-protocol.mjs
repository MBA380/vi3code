#!/usr/bin/env node
/**
 * Upstream Protocol Drift Checker for vi3code
 *
 * Fetches T3 Code's public contract files from `pingdotgg/t3code` on GitHub and verifies
 * that `ORCHESTRATION_PROTOCOL_VERSION` and every RPC method used by vi3code remain valid.
 *
 * Usage:
 *   pnpm check:upstream
 */

const EXPECTED_PROTOCOL_VERSION = 2;

const USED_METHODS = [
  "server.getConfig",
  "orchestration.subscribeShell",
  "orchestration.subscribeThread",
  "orchestration.dispatchCommand",
  "orchestration.launchThread",
  "review.getDiffPreview",
  "projects.listEntries",
  "projects.searchEntries",
  "projects.readFile",
  "terminal.attach",
  "terminal.write",
  "terminal.resize",
];

async function fetchRaw(path) {
  const url = `https://raw.githubusercontent.com/pingdotgg/t3code/main/${path}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (${res.status})`);
  }
  return res.text();
}

async function main() {
  console.log("Checking upstream pingdotgg/t3code protocol compatibility...");
  const [envTs, rpcTs, orchTs] = await Promise.all([
    fetchRaw("packages/contracts/src/environment.ts"),
    fetchRaw("packages/contracts/src/rpc.ts"),
    fetchRaw("packages/contracts/src/orchestrationV2.ts"),
  ]);

  const versionMatch = envTs.match(/ORCHESTRATION_PROTOCOL_VERSION\s*=\s*(\d+)/);
  const upstreamVersion = versionMatch ? Number(versionMatch[1]) : null;
  if (upstreamVersion !== EXPECTED_PROTOCOL_VERSION) {
    console.error(
      `[DRIFT] Upstream ORCHESTRATION_PROTOCOL_VERSION is ${upstreamVersion}, expected ${EXPECTED_PROTOCOL_VERSION}`,
    );
    process.exitCode = 1;
  } else {
    console.log(`[OK] ORCHESTRATION_PROTOCOL_VERSION = ${upstreamVersion}`);
  }

  const combined = `${rpcTs}\n${orchTs}`;
  let missing = 0;
  for (const method of USED_METHODS) {
    if (combined.includes(`"${method}"`)) {
      console.log(`[OK] ${method}`);
    } else {
      console.error(`[MISSING] ${method} not found in upstream contracts`);
      missing += 1;
    }
  }

  if (missing > 0) {
    process.exitCode = 1;
  } else {
    console.log("\nAll vi3code RPC methods match upstream pingdotgg/t3code main.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
