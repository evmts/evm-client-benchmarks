/**
 * Deterministic aggregator transforming validated `results/*.json` files into
 * the spec-driven `site-data.json` format consumed by `@bench/ui`.
 *
 * Guarantees:
 * - Only parity-verified suites are aggregated (fails closed on any parity error).
 * - Output is deterministically sorted regardless of filesystem read order.
 * - Canonical `geth` default baseline speedup ratios (`vsGethWarmSpeedup`,
 *   `vsGethColdSpeedup`) are computed for every row so the reference baseline
 *   is always visible per `evmts/benchmark-methodology`.
 */
import { validateSuiteParity, type ClientBenchmarkResultFile } from "./schema.ts";

export interface AggregatedConfigRow {
  readonly clientId: string;
  readonly clientName: string;
  readonly clientRepo: string;
  readonly configId: string;
  readonly role: "default" | "tuned";
  readonly label: string;
  readonly version: string;
  readonly commitSha: string;
  readonly dbBackend: string;
  readonly buildFlags: readonly string[];
  readonly cliFlags: readonly string[];
  readonly justification: string;
  readonly verifiedBlocks: number;
  readonly warmMgasPerSec: number;
  readonly warmP50Ms: number;
  readonly warmP95Ms: number;
  readonly warmP99Ms: number;
  readonly warmPeakRssBytes: number;
  readonly coldMgasPerSec: number;
  readonly coldP50Ms: number;
  readonly coldP95Ms: number;
  readonly coldP99Ms: number;
  readonly coldPeakRssBytes: number;
  readonly diskSizeBytes: number;
  readonly nvmeReadBytesCold: number;
  readonly nvmeWriteBytesCold: number;
  readonly vsGethWarmSpeedup: number;
  readonly vsGethColdSpeedup: number;
}

export interface ChangelogDelta {
  readonly clientId: string;
  readonly configId: string;
  readonly warmMgasBefore: number;
  readonly warmMgasAfter: number;
  readonly warmDeltaPct: number;
  readonly coldMgasBefore: number;
  readonly coldMgasAfter: number;
  readonly coldDeltaPct: number;
}

export interface SiteDataDocument {
  readonly schemaVersion: "1.0";
  readonly generatedAt: string;
  readonly referenceBaselineId: "geth";
  readonly referenceBaselineConfigId: string;
  readonly track: string;
  readonly hardfork: string;
  readonly clientCount: number;
  readonly configCount: number;
  readonly rankedWarm: readonly AggregatedConfigRow[];
  readonly rankedCold: readonly AggregatedConfigRow[];
  readonly changelog: readonly ChangelogDelta[];
}

/**
 * Locale-independent total order on strings (UTF-16 code units). `localeCompare`
 * depends on the host ICU locale, which would make "deterministic" output vary
 * between machines.
 */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPositiveFinite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

export function computeChangelogDeltas(
  previous: readonly AggregatedConfigRow[],
  current: readonly AggregatedConfigRow[],
): ChangelogDelta[] {
  // The two IDs are independent strings. Either can contain a colon.
  const prevMap = new Map<string, Map<string, AggregatedConfigRow>>();
  for (const row of previous) {
    let configs = prevMap.get(row.clientId);
    if (!configs) {
      configs = new Map();
      prevMap.set(row.clientId, configs);
    }
    configs.set(row.configId, row);
  }
  const deltas: ChangelogDelta[] = [];
  for (const row of current) {
    const prev = prevMap.get(row.clientId)?.get(row.configId);
    if (!prev) continue;
    // Previous rows come from an older site-data.json and are not re-validated here:
    // a zero, negative, or non-finite baseline would emit Infinity/NaN percentages,
    // which JSON.stringify silently turns into `null`.
    for (const [field, value] of [
      ["previous warmMgasPerSec", prev.warmMgasPerSec],
      ["previous coldMgasPerSec", prev.coldMgasPerSec],
      ["current warmMgasPerSec", row.warmMgasPerSec],
      ["current coldMgasPerSec", row.coldMgasPerSec],
    ] as const) {
      if (!isPositiveFinite(value)) {
        throw new RangeError(
          `changelog delta for ${row.clientId}:${row.configId} requires ${field} > 0 and finite, got ${String(value)}`,
        );
      }
    }
    const warmDeltaPct = ((row.warmMgasPerSec - prev.warmMgasPerSec) / prev.warmMgasPerSec) * 100;
    const coldDeltaPct = ((row.coldMgasPerSec - prev.coldMgasPerSec) / prev.coldMgasPerSec) * 100;
    // Positive finite operands can still overflow the ratio (200 / 1e-308).
    if (!Number.isFinite(warmDeltaPct) || !Number.isFinite(coldDeltaPct)) {
      throw new RangeError(
        `changelog delta for ${row.clientId}:${row.configId} is not finite (warm ${warmDeltaPct}%, cold ${coldDeltaPct}%)`,
      );
    }
    deltas.push({
      clientId: row.clientId,
      configId: row.configId,
      warmMgasBefore: prev.warmMgasPerSec,
      warmMgasAfter: row.warmMgasPerSec,
      warmDeltaPct,
      coldMgasBefore: prev.coldMgasPerSec,
      coldMgasAfter: row.coldMgasPerSec,
      coldDeltaPct,
    });
  }
  return deltas.sort(
    (a, b) => compareCodeUnits(a.clientId, b.clientId) || compareCodeUnits(a.configId, b.configId),
  );
}

export function aggregateResults(
  files: readonly ClientBenchmarkResultFile[],
  options: {
    generatedAt?: string;
    previousRows?: readonly AggregatedConfigRow[];
  } = {},
): SiteDataDocument {
  const parity = validateSuiteParity(files, { requireGethBaseline: true });
  if (!parity.valid) {
    const summary = parity.issues.map((i) => `[${i.category}] ${i.path}: ${i.message}`).join("\n");
    throw new Error(`Refusing to aggregate invalid benchmark suite:\n${summary}`);
  }

  // Canonical sort of inputs so aggregation is invariant to file order
  const sortedFiles = [...files].sort((a, b) => compareCodeUnits(a.clientId, b.clientId));

  // One ranking compares one workload: mixing tracks or hardforks would rank
  // configurations that never executed the same blocks against each other.
  const first = sortedFiles[0]!;
  for (const file of sortedFiles) {
    if (file.track !== first.track || file.hardfork !== first.hardfork) {
      throw new Error(
        `Refusing to aggregate mixed benchmark suite: ${file.clientId} ran track "${file.track}" / hardfork "${file.hardfork}" but ${first.clientId} ran track "${first.track}" / hardfork "${first.hardfork}"`,
      );
    }
  }

  const gethFile = sortedFiles.find((f) => f.clientId === "geth")!;
  // Lowest config id among geth's default configs, so the reference baseline does
  // not depend on the order of `configs` inside results/geth.json.
  const gethDefault = [...gethFile.configs]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .find((c) => c.role === "default")!;
  const gethWarmMgas = gethDefault.warmSteadyState.mgasPerSec;
  const gethColdMgas = gethDefault.coldIo.mgasPerSec;

  const rows: AggregatedConfigRow[] = [];
  for (const file of sortedFiles) {
    const sortedConfigs = [...file.configs].sort((a, b) => compareCodeUnits(a.id, b.id));
    for (const cfg of sortedConfigs) {
      rows.push({
        clientId: file.clientId,
        clientName: file.clientName,
        clientRepo: file.clientRepo,
        configId: cfg.id,
        role: cfg.role,
        label: cfg.label,
        version: cfg.version,
        commitSha: cfg.commitSha,
        dbBackend: cfg.dbBackend,
        buildFlags: [...cfg.buildFlags],
        cliFlags: [...cfg.cliFlags],
        justification: cfg.justification,
        verifiedBlocks: cfg.parity.verifiedBlockCount,
        warmMgasPerSec: cfg.warmSteadyState.mgasPerSec,
        warmP50Ms: cfg.warmSteadyState.p50Ms,
        warmP95Ms: cfg.warmSteadyState.p95Ms,
        warmP99Ms: cfg.warmSteadyState.p99Ms,
        warmPeakRssBytes: cfg.warmSteadyState.peakRssBytes,
        coldMgasPerSec: cfg.coldIo.mgasPerSec,
        coldP50Ms: cfg.coldIo.p50Ms,
        coldP95Ms: cfg.coldIo.p95Ms,
        coldP99Ms: cfg.coldIo.p99Ms,
        coldPeakRssBytes: cfg.coldIo.peakRssBytes,
        diskSizeBytes: cfg.warmSteadyState.diskSizeBytes,
        nvmeReadBytesCold: cfg.coldIo.nvmeReadBytes,
        nvmeWriteBytesCold: cfg.coldIo.nvmeWriteBytes,
        vsGethWarmSpeedup: cfg.warmSteadyState.mgasPerSec / gethWarmMgas,
        vsGethColdSpeedup: cfg.coldIo.mgasPerSec / gethColdMgas,
      });
    }
  }

  // Positive finite throughputs can still overflow or underflow the geth ratio
  // (1e308 / 1e-308). Publishing Infinity or 0 as a speedup would be a false claim,
  // and JSON.stringify writes Infinity as `null`.
  for (const row of rows) {
    for (const [field, value] of [
      ["vsGethWarmSpeedup", row.vsGethWarmSpeedup],
      ["vsGethColdSpeedup", row.vsGethColdSpeedup],
    ] as const) {
      if (!isPositiveFinite(value)) {
        throw new RangeError(
          `Refusing to aggregate: ${row.clientId}:${row.configId} ${field} is ${String(value)} (throughput outside the representable ratio range)`,
        );
      }
    }
  }

  const rankedWarm = [...rows].sort(
    (a, b) =>
      b.warmMgasPerSec - a.warmMgasPerSec ||
      compareCodeUnits(a.clientId, b.clientId) ||
      compareCodeUnits(a.configId, b.configId),
  );
  const rankedCold = [...rows].sort(
    (a, b) =>
      b.coldMgasPerSec - a.coldMgasPerSec ||
      compareCodeUnits(a.clientId, b.clientId) ||
      compareCodeUnits(a.configId, b.configId),
  );

  return {
    schemaVersion: "1.0",
    generatedAt: options.generatedAt ?? first.recordedAt,
    referenceBaselineId: "geth",
    referenceBaselineConfigId: gethDefault.id,
    track: first.track,
    hardfork: first.hardfork,
    clientCount: sortedFiles.length,
    configCount: rows.length,
    rankedWarm,
    rankedCold,
    changelog: options.previousRows ? computeChangelogDeltas(options.previousRows, rows) : [],
  };
}
