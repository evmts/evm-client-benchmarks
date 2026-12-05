#!/usr/bin/env bun
/**
 * Deterministic 0-Diff State-Root, Receipts-Root & Engine API Parity Gate.
 *
 * Wired to `bun run verify:state-root-parity` (and Stage 3 of
 * `smithers/client-benchmarks.flow.tsx`).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateSuiteParity } from "../src/schema.ts";

function printHelp(): void {
  console.log(`verify-state-root-parity — Verify 0-diff canonical stateRoot, receiptsRoot & Engine VALID parity

Usage:
  bun scripts/verify-state-root-parity.ts [options]

Options:
  --results-dir <dir>   Directory containing per-client *.json results (default: results)
  --allow-empty         Exit 0 when no *.json result files exist yet (pre-benchmark review gate)
  --strict              Fail if any client in CLIENT_TARGETS is missing a result file
  -h, --help            Show this help message`);
}

function parseArgs(argv: readonly string[]): {
  resultsDir: string;
  allowEmpty: boolean;
  strict: boolean;
  help: boolean;
} {
  let resultsDir = "results";
  let allowEmpty = false;
  let strict = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--allow-empty") {
      allowEmpty = true;
    } else if (arg === "--strict") {
      strict = true;
    } else if (arg === "--results-dir") {
      const next = argv[++i];
      if (!next) {
        console.error("Error: --results-dir requires a directory argument");
        process.exit(2);
      }
      resultsDir = next;
    } else if (arg?.startsWith("--results-dir=")) {
      resultsDir = arg.slice("--results-dir=".length);
    } else if (arg === "--") {
      continue;
    } else {
      console.error(`Unknown option: ${arg}`);
      process.exit(2);
    }
  }
  return { resultsDir, allowEmpty, strict, help };
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  printHelp();
  process.exit(0);
}

const absDir = resolve(process.cwd(), args.resultsDir);
const jsonFiles = existsSync(absDir)
  ? readdirSync(absDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
  : [];

if (jsonFiles.length === 0) {
  if (args.allowEmpty && !args.strict) {
    console.log(
      `verify-state-root-parity OK (pre-benchmark review mode): no result JSON files found in ${args.resultsDir}/ yet.`,
    );
    process.exit(0);
  }
  console.error(
    `verify-state-root-parity FAILED: no result JSON files found in ${args.resultsDir}/ (pass --allow-empty during pre-benchmark review).`,
  );
  process.exit(1);
}

const parsed: unknown[] = [];
for (const file of jsonFiles) {
  const fullPath = resolve(absDir, file);
  try {
    parsed.push(JSON.parse(readFileSync(fullPath, "utf8")));
  } catch (err) {
    console.error(`verify-state-root-parity FAILED: invalid JSON in ${file}: ${String(err)}`);
    process.exit(1);
  }
}

const report = validateSuiteParity(parsed, {
  strictAllTargets: args.strict,
  requireGethBaseline: true,
});

if (!report.valid) {
  console.error(
    `verify-state-root-parity FAILED (${report.issues.length} issue(s) across ${report.clientCount} client(s)):`,
  );
  for (const issue of report.issues) {
    console.error(`  - [${issue.category}] ${issue.path}: ${issue.message}`);
  }
  process.exit(1);
}

console.log(
  `verify-state-root-parity OK: ${report.clientCount} client(s), ${report.configCount} config(s), ${report.verifiedBlocks} verified block witness(es), 0 stateRoot/receiptsRoot diffs.`,
);
