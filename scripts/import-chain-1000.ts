#!/usr/bin/env bun
/**
 * Imports a `chain_1000_bench.mjs` 1,000-block consecutive real-workload result JSON
 * (and optional live Ethereum Mainnet telemetry JSON) into `site/public/chain-1000-data.json`,
 * enforcing strict 0-diff canonical `headHash` and `headStateRoot` across all clients.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

let inPath = "";
let mainnetPath = "";
let outPath = "site/public/chain-1000-data.json";
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--in") inPath = argv[++i] ?? "";
  else if (argv[i] === "--mainnet") mainnetPath = argv[++i] ?? "";
  else if (argv[i] === "--out") outPath = argv[++i] ?? outPath;
}
if (!inPath) {
  console.error("Usage: bun scripts/import-chain-1000.ts --in <chain-1000-results.json> [--mainnet <mainnet.json>] [--out site/public/chain-1000-data.json]");
  process.exit(2);
}

const raw = JSON.parse(readFileSync(resolve(inPath), "utf8"));
const primary = (Array.isArray(raw?.clients) ? raw.clients : []).filter((c: any) =>
  ["zevm-flat", "nethermind", "reth", "geth"].includes(c?.key)
);
if (primary.length === 0) {
  throw new Error("No primary clients (zevm-flat, nethermind, reth, geth) found in input JSON.");
}

// Enforce 100% 0-diff canonical parity across all clients
for (const c of primary) {
  if (!c.consensus || typeof c.consensus !== "object") {
    throw new Error(`Missing consensus for ${c.key}`);
  }
}
const ref = raw.chain ?? primary[0].consensus;
for (const field of ["genesisHash", "headHash", "headStateRoot"]) {
  if (typeof ref[field] !== "string" || !/^0x[0-9a-f]{64}$/i.test(ref[field])) {
    throw new Error(`Missing or invalid reference ${field}`);
  }
}
if (!Number.isSafeInteger(ref.headBlockNumber) || ref.headBlockNumber < 1) {
  throw new Error("Expected a positive reference headBlockNumber");
}
for (const c of primary) {
  if (c.consensus.genesisHash !== ref.genesisHash) {
    throw new Error(`Genesis hash mismatch for ${c.key}: ${c.consensus.genesisHash} !== ${ref.genesisHash}`);
  }
  if (c.consensus.headHash !== ref.headHash) {
    throw new Error(`Head hash mismatch for ${c.key}: ${c.consensus.headHash} !== ${ref.headHash}`);
  }
  if (c.consensus.headStateRoot !== ref.headStateRoot) {
    throw new Error(`Head stateRoot mismatch for ${c.key}: ${c.consensus.headStateRoot} !== ${ref.headStateRoot}`);
  }
  if (c.consensus.headBlockNumber !== undefined && c.consensus.headBlockNumber !== ref.headBlockNumber) {
    throw new Error(`Consensus height mismatch for ${c.key}: ${c.consensus.headBlockNumber} !== ${ref.headBlockNumber}`);
  }
  if (c.blocksExecuted !== ref.headBlockNumber) {
    throw new Error(`Block count mismatch for ${c.key}: ${c.blocksExecuted} !== ${ref.headBlockNumber}`);
  }
}

const mainnet = mainnetPath ? JSON.parse(readFileSync(resolve(mainnetPath), "utf8")) : null;

const out = {
  schemaVersion: "1.0",
  benchmark: raw.benchmark || "chain-1000-real-workload",
  timestamp: raw.timestamp,
  host: raw.host,
  config: raw.config,
  chain: ref,
  clients: primary,
  mainnet,
};

const absOut = resolve(outPath);
mkdirSync(dirname(absOut), { recursive: true });
writeFileSync(absOut, `${JSON.stringify(out, null, 2)}\n`, "utf8");
console.log(`import-chain-1000 OK: wrote ${outPath} (${primary.length} clients, ${ref.headBlockNumber} blocks, 0-diff verified).`);
