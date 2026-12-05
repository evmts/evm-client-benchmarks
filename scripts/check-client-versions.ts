#!/usr/bin/env bun
/**
 * Client Version Matrix Integrity & Live Upstream Release Drift Checker.
 *
 * Offline mode (--offline, default):
 *   Verifies 100% parity across:
 *     - clients/versions.json
 *     - CLIENT_TARGETS in smithers/client-benchmarks.flow.tsx
 *     - Client Version Matrix table in README.md
 *
 * Live mode (--live):
 *   Queries GitHub Releases API (`gh api repos/<ownerRepo>/releases/latest`)
 *   to detect newer upstream client or harness releases without mutating files.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIENT_TARGETS } from "../smithers/client-benchmarks.flow.tsx";

interface ClientVersionEntry {
  readonly id: string;
  readonly name: string;
  readonly repo: string;
  readonly ownerRepo: string;
  readonly latestRelease: string;
  readonly releasePublishedAt: string;
  readonly language: string;
  readonly storage: string;
  readonly minConfigs: number;
  readonly role: string;
}

interface UpstreamHarnessEntry {
  readonly id: string;
  readonly ownerRepo: string;
  readonly repo: string;
  readonly latestRelease: string;
  readonly releasePublishedAt: string;
}

interface VersionsRegistry {
  readonly schemaVersion: "1.0";
  readonly lastVerifiedAt: string;
  readonly referenceBaselineId: string;
  readonly clients: readonly ClientVersionEntry[];
  readonly upstreamHarnesses: readonly UpstreamHarnessEntry[];
}

function printHelp(): void {
  console.log(`check-client-versions — Verify client version registry parity or check live upstream release drift

Usage:
  bun scripts/check-client-versions.ts [options]

Options:
  --offline     Verify clients/versions.json <-> CLIENT_TARGETS <-> README.md parity (default)
  --live        Query GitHub Releases API via gh CLI to detect newer upstream client releases
  --json        Emit machine-readable JSON output in --live mode
  -h, --help    Show this help message`);
}

const argv = process.argv.slice(2).filter((a) => a !== "--");
if (argv.includes("--help") || argv.includes("-h")) {
  printHelp();
  process.exit(0);
}

const live = argv.includes("--live");
const jsonOut = argv.includes("--json");
const unknownFlags = argv.filter((a) => !["--offline", "--live", "--json"].includes(a));
if (unknownFlags.length > 0) {
  console.error(`Unknown option(s): ${unknownFlags.join(", ")}`);
  process.exit(2);
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(
  readFileSync(resolve(ROOT, "clients/versions.json"), "utf8"),
) as VersionsRegistry;
const readme = readFileSync(resolve(ROOT, "README.md"), "utf8");

const errors: string[] = [];

if (registry.clients.length !== CLIENT_TARGETS.length) {
  errors.push(
    `Client count mismatch: clients/versions.json has ${registry.clients.length}, CLIENT_TARGETS has ${CLIENT_TARGETS.length}`,
  );
}

for (const target of CLIENT_TARGETS) {
  const entry = registry.clients.find((c) => c.id === target.id);
  if (!entry) {
    errors.push(`CLIENT_TARGETS entry "${target.id}" missing from clients/versions.json`);
    continue;
  }
  if (entry.name !== target.name) {
    errors.push(`Name mismatch for "${target.id}": versions.json="${entry.name}" vs flow="${target.name}"`);
  }
  if (entry.repo !== target.repo) {
    errors.push(`Repo URL mismatch for "${target.id}": versions.json="${entry.repo}" vs flow="${target.repo}"`);
  }
  if (entry.minConfigs !== target.minConfigs) {
    errors.push(
      `minConfigs mismatch for "${target.id}": versions.json=${entry.minConfigs} vs flow=${target.minConfigs}`,
    );
  }
  if (`https://github.com/${entry.ownerRepo}` !== entry.repo) {
    errors.push(`ownerRepo "${entry.ownerRepo}" does not match repo URL "${entry.repo}"`);
  }
  if (!readme.includes(`\`${entry.id}\``) || !readme.includes(`\`${entry.latestRelease}\``)) {
    errors.push(
      `README.md Client Version Matrix is missing "${entry.id}" or pinned release "${entry.latestRelease}"`,
    );
  }
  if (!readme.includes(entry.repo)) {
    errors.push(`README.md is missing canonical repository link "${entry.repo}"`);
  }
}

if (errors.length > 0) {
  console.error(`check-client-versions FAILED (${errors.length} parity issue(s)):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

if (!live) {
  console.log(
    `check-client-versions OK (offline): ${registry.clients.length} clients verified in 100% parity across clients/versions.json, smithers/client-benchmarks.flow.tsx, and README.md.`,
  );
  process.exit(0);
}

// Live upstream release drift check via `gh api`
const targetsToCheck = [
  ...registry.clients.map((c) => ({ id: c.id, ownerRepo: c.ownerRepo, pinned: c.latestRelease })),
  ...registry.upstreamHarnesses.map((h) => ({ id: h.id, ownerRepo: h.ownerRepo, pinned: h.latestRelease })),
];

interface DriftRow {
  id: string;
  ownerRepo: string;
  pinned: string;
  upstream: string;
  publishedAt: string;
  drifted: boolean;
}

const rows: DriftRow[] = [];
for (const item of targetsToCheck) {
  const proc = Bun.spawnSync(
    ["gh", "api", `repos/${item.ownerRepo}/releases/latest`, "--jq", ".tag_name + \"|\" + (.published_at // \"\")"],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) {
    const stderr = new TextDecoder().decode(proc.stderr).trim();
    console.error(`Failed querying ${item.ownerRepo}: ${stderr}`);
    process.exit(1);
  }
  const out = new TextDecoder().decode(proc.stdout).trim();
  const [tag = "", publishedAt = ""] = out.split("|");
  rows.push({
    id: item.id,
    ownerRepo: item.ownerRepo,
    pinned: item.pinned,
    upstream: tag,
    publishedAt: publishedAt.slice(0, 10),
    drifted: tag !== item.pinned,
  });
}

const drifted = rows.filter((r) => r.drifted);
if (jsonOut) {
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), driftedCount: drifted.length, rows }, null, 2));
} else {
  for (const r of rows) {
    const marker = r.drifted ? "DRIFT" : "OK   ";
    console.log(`[${marker}] ${r.id.padEnd(16)} pinned=${r.pinned.padEnd(28)} upstream=${r.upstream} (${r.publishedAt})`);
  }
  console.log(`\nLive check summary: ${drifted.length}/${rows.length} target(s) have newer upstream releases.`);
}
process.exit(drifted.length > 0 ? 3 : 0);
