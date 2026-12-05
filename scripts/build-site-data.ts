#!/usr/bin/env bun
/**
 * Builds deterministic `site/public/site-data.json` from validated `results/*.json`.
 *
 * During the pre-benchmark human review phase (when no result JSON files have
 * been generated yet), performs a dry-run flow & schema readiness check without
 * launching any live client benchmarks.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { aggregateResults } from "../src/aggregate.ts";
import type { ClientBenchmarkResultFile } from "../src/schema.ts";
import clientBenchmarksFlow from "../smithers/client-benchmarks.flow.tsx";
import researchControversiesFlow from "../smithers/research-controversies.flow.tsx";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`build-site-data — Aggregate validated results/*.json into site/public/site-data.json

Usage:
  bun scripts/build-site-data.ts [options]

Options:
  --results-dir <dir>   Directory containing per-client *.json results (default: results)
  --out <path>          Output JSON path (default: site/public/site-data.json)
  -h, --help            Show this help message`);
  process.exit(0);
}

let resultsDir = "results";
let outPath = "site/public/site-data.json";
const argv = process.argv.slice(2).filter((a) => a !== "--");
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "--results-dir") {
    resultsDir = argv[++i] ?? resultsDir;
  } else if (arg === "--out") {
    outPath = argv[++i] ?? outPath;
  } else {
    console.error(`Unknown option: ${arg}`);
    process.exit(2);
  }
}

// Sanity-check both Smithers flow exports load cleanly
if (clientBenchmarksFlow.stages.length === 0 || researchControversiesFlow.stages.length === 0) {
  console.error("build-site-data FAILED: Smithers workflow definitions must declare stages");
  process.exit(1);
}

const absResults = resolve(process.cwd(), resultsDir);
const jsonFiles = existsSync(absResults)
  ? readdirSync(absResults)
      .filter((f) => f.endsWith(".json"))
      .sort()
  : [];

if (jsonFiles.length === 0) {
  console.log(
    `build OK (pre-benchmark review mode): validated ${clientBenchmarksFlow.stages.length} benchmark stages and ${researchControversiesFlow.stages.length} research stage; awaiting reviewed benchmark results in ${resultsDir}/.`,
  );
  process.exit(0);
}

const loaded = jsonFiles.map(
  (file) => JSON.parse(readFileSync(resolve(absResults, file), "utf8")) as ClientBenchmarkResultFile,
);
const siteData = aggregateResults(loaded);
const absOut = resolve(process.cwd(), outPath);
mkdirSync(dirname(absOut), { recursive: true });
writeFileSync(absOut, `${JSON.stringify(siteData, null, 2)}\n`, "utf8");
console.log(
  `build OK: wrote ${outPath} (${siteData.clientCount} clients, ${siteData.configCount} configs, baseline=${siteData.referenceBaselineConfigId}).`,
);
