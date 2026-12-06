#!/usr/bin/env bun
/**
 * Transforms an `engine_gas_bench.mjs` cross-client Engine API + JSON-RPC result
 * file into `site/public/cross-client-data.json` for the interactive benchmark UI.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`import-cross-client — Convert engine_gas_bench.mjs JSON into site/public/cross-client-data.json

Usage:
  bun scripts/import-cross-client.ts --in <cross-client.json> [--out site/public/cross-client-data.json]`);
  process.exit(0);
}

let inPath = "";
let outPath = "site/public/cross-client-data.json";
let stageInPath = "";
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--in") inPath = argv[++i] ?? "";
  else if (argv[i] === "--stage-in") stageInPath = argv[++i] ?? "";
  else if (argv[i] === "--out") outPath = argv[++i] ?? outPath;
}
if (!inPath) {
  console.error("Missing required --in <path>");
  process.exit(2);
}

const raw = JSON.parse(readFileSync(resolve(inPath), "utf8")) as {
  timestamp: string;
  arch: string;
  platform: string;
  cpus: number;
  cpuModel: string;
  storageMode: string;
  rounds: number;
  extraAccounts: number;
  extraHolders: number;
  coldWorkloads: boolean;
  genesisHash: string;
  loadavgStart: number[];
  loadavgEnd: number[];
  runs: Array<{
    client: string;
    key: string;
    storage: string;
    clientVersion: string;
    finalDataBytes?: number;
    consensus?: {
      verified?: boolean;
      genesisHash?: string;
      validPayloads?: number;
      headHash?: string;
      headStateRoot?: string;
      stateRoots?: Record<string, string>;
    };
    blocks: Array<{
      name: string;
      category: string;
      txCount: number;
      gasUsed: number;
      newPayloadMs: number;
      fcuMs: number;
      totalMs: number;
      newPayloadMgasS: number;
      endToEndMgasS: number;
      newPayloadMsSpread?: { min: number; median: number; max: number; samples: number[] };
      telemetry?: { summary?: { stagesNs?: Record<string, number> } };
    }>;
    rpc:
      | Array<{ name: string; rps: number; p50Us: number; p95Us?: number; p99Us?: number; count?: number }>
      | Record<string, { rps: number; p50Us: number; p95Us?: number; p99Us?: number; count?: number }>;
  }>;
};

function normalizeRpc(
  rpc:
    | Array<{ name: string; rps: number; p50Us: number; p95Us?: number; p99Us?: number; count?: number }>
    | Record<string, { rps: number; p50Us: number; p95Us?: number; p99Us?: number; count?: number }>
    | undefined,
) {
  if (!rpc) return [];
  if (Array.isArray(rpc)) return rpc;
  return Object.entries(rpc).map(([name, m]) => ({
    name,
    rps: m.rps,
    p50Us: m.p50Us,
    p95Us: m.p95Us,
    p99Us: m.p99Us,
    count: m.count,
  }));
}

const stageSource = stageInPath
  ? (JSON.parse(readFileSync(resolve(stageInPath), "utf8")) as typeof raw)
  : raw;

const profileRun = stageSource.runs.find((r) => r.key === "zevm-flat-profile");
const stageProfile = profileRun
  ? {
      key: profileRun.key,
      client: profileRun.client,
      blocks: profileRun.blocks.map((b) => {
        const s = b.telemetry?.summary?.stagesNs ?? {};
        return {
          name: b.name,
          newPayloadMs: b.newPayloadMs,
          fcuMs: b.fcuMs,
          stagesMs: {
            txDecode: (s.txDecode ?? 0) / 1e6,
            sigRecovery: (s.sigRecovery ?? 0) / 1e6,
            evmExec: (s.evmExec ?? 0) / 1e6,
            receiptsRoot: (s.receiptsRoot ?? 0) / 1e6,
            stateRoot: (s.stateRoot ?? 0) / 1e6,
            persist: (s.persist ?? 0) / 1e6,
            fcu: b.fcuMs,
          },
        };
      }),
    }
  : null;

const primaryRuns = raw.runs.filter((r) => ["zevm-flat", "nethermind", "reth", "geth"].includes(r.key));
const gethRun = primaryRuns.find((r) => r.key === "geth");
const zevmRun = primaryRuns.find((r) => r.key === "zevm-flat");
const stateRoots = (gethRun?.consensus?.stateRoots ?? zevmRun?.consensus?.stateRoots ?? {}) as Record<string, string>;

// Verify all primary runs have matching canonical genesisHash, validPayloads, headHash, and headStateRoot.
// A field is compared whenever both sides report it, including falsy reports such as
// `validPayloads: 0` or an empty hash: those are mismatches, not absent evidence.
const refConsensus = gethRun?.consensus ?? zevmRun?.consensus;
const CONSENSUS_FIELDS = ["genesisHash", "headHash", "headStateRoot", "validPayloads"] as const;
for (const r of primaryRuns) {
  if (r.consensus && r.consensus.verified === false) {
    throw new Error(`Refusing to import unverified consensus run for ${r.key}`);
  }
  if (refConsensus && r.consensus) {
    for (const field of CONSENSUS_FIELDS) {
      const want = refConsensus[field];
      const got = r.consensus[field];
      if (want !== undefined && want !== null && got !== undefined && got !== null && got !== want) {
        throw new Error(`${field} mismatch for ${r.key}: ${String(got)} !== ${String(want)}`);
      }
    }
  }
}

// A run counts as verified only when it carries its own consensus evidence and that
// evidence matches the reference head state root. A run with no `consensus` block is
// imported (its timings are still shown) but is never counted as verified: the
// dashboard's "BIT-IDENTICAL (n/m)" claim must not include clients that proved nothing.
const verifiedRuns = primaryRuns.filter((r) => {
  const c = r.consensus;
  if (c === undefined || c === null || !refConsensus) return false;
  if (c.verified === false) return false;
  if (typeof c.headStateRoot !== "string" || c.headStateRoot.length === 0) return false;
  // Every field the reference reports must be reported by this run with the same value.
  return CONSENSUS_FIELDS.every((field) => {
    const want = refConsensus[field];
    return want === undefined || want === null || c[field] === want;
  });
});

const measuredBlocks = (zevmRun?.blocks ?? []).filter((b) => b.name !== "warmup");
const parityWitnesses = measuredBlocks.map((b, idx) => ({
  blockNumber: idx + 2,
  name: b.name,
  txCount: b.txCount,
  gasUsed: b.gasUsed,
  stateRoot:
    stateRoots[b.name] ??
    (idx === measuredBlocks.length - 1 && refConsensus?.headStateRoot
      ? refConsensus.headStateRoot
      : "ENGINE_VALID (canonical parent chain)"),
}));

const outDoc = {
  schemaVersion: "1.0",
  timestamp: raw.timestamp,
  arch: raw.arch,
  platform: raw.platform,
  cpus: raw.cpus,
  cpuModel: raw.cpuModel,
  storageMode: raw.storageMode,
  rounds: raw.rounds,
  extraAccounts: raw.extraAccounts,
  extraHolders: raw.extraHolders,
  coldWorkloads: raw.coldWorkloads,
  genesisHash: raw.genesisHash,
  consensus: refConsensus
    ? {
        genesisHash: refConsensus.genesisHash ?? raw.genesisHash,
        validPayloads: refConsensus.validPayloads ?? measuredBlocks.length + 1,
        headHash: refConsensus.headHash ?? "",
        headStateRoot: refConsensus.headStateRoot ?? "",
        clientsVerified: verifiedRuns.length,
        clientsTotal: primaryRuns.length,
      }
    : null,
  loadavgStart: raw.loadavgStart,
  loadavgEnd: raw.loadavgEnd,
  runs: primaryRuns.map((r) => ({
    key: r.key,
    client: r.client,
    storage: r.storage,
    clientVersion: r.clientVersion,
    finalDataBytes: r.finalDataBytes ?? 0,
    blocks: r.blocks.map((b) => ({
      name: b.name,
      category: b.category,
      txCount: b.txCount,
      gasUsed: b.gasUsed,
      newPayloadMs: b.newPayloadMs,
      fcuMs: b.fcuMs,
      totalMs: b.totalMs,
      newPayloadMgasS: b.newPayloadMgasS,
      endToEndMgasS: b.endToEndMgasS,
      newPayloadMsSpread: b.newPayloadMsSpread,
    })),
    rpc: normalizeRpc(r.rpc),
  })),
  stageProfile,
  parityWitnesses,
};

const absOut = resolve(outPath);
mkdirSync(dirname(absOut), { recursive: true });
writeFileSync(absOut, `${JSON.stringify(outDoc, null, 2)}\n`, "utf8");
console.log(
  `import-cross-client OK: wrote ${outPath} (${primaryRuns.length} clients, ${verifiedRuns.length} with matching consensus evidence, ${parityWitnesses.length} blocks).`,
);
