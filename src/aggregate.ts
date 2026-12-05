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

export function computeChangelogDeltas(
  previous: readonly AggregatedConfigRow[],
  current: readonly AggregatedConfigRow[],
): ChangelogDelta[] {
  const prevMap = new Map<string, AggregatedConfigRow>();
  for (const row of previous) {
    prevMap.set(`${row.clientId}:${row.configId}`, row);
  }
  const deltas: ChangelogDelta[] = [];
  for (const row of current) {
    const prev = prevMap.get(`${row.clientId}:${row.configId}`);
    if (!prev) continue;
    deltas.push({
      clientId: row.clientId,
      configId: row.configId,
      warmMgasBefore: prev.warmMgasPerSec,
      warmMgasAfter: row.warmMgasPerSec,
      warmDeltaPct: ((row.warmMgasPerSec - prev.warmMgasPerSec) / prev.warmMgasPerSec) * 100,
      coldMgasBefore: prev.coldMgasPerSec,
      coldMgasAfter: row.coldMgasPerSec,
      coldDeltaPct: ((row.coldMgasPerSec - prev.coldMgasPerSec) / prev.coldMgasPerSec) * 100,
    });
  }
  return deltas.sort((a, b) => `${a.clientId}:${a.configId}`.localeCompare(`${b.clientId}:${b.configId}`));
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
  const sortedFiles = [...files].sort((a, b) => a.clientId.localeCompare(b.clientId));
  const gethFile = sortedFiles.find((f) => f.clientId === "geth")!;
  const gethDefault = gethFile.configs.find((c) => c.role === "default")!;
  const gethWarmMgas = gethDefault.warmSteadyState.mgasPerSec;
  const gethColdMgas = gethDefault.coldIo.mgasPerSec;

  const rows: AggregatedConfigRow[] = [];
  for (const file of sortedFiles) {
    const sortedConfigs = [...file.configs].sort((a, b) => a.id.localeCompare(b.id));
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

  const rankedWarm = [...rows].sort(
    (a, b) =>
      b.warmMgasPerSec - a.warmMgasPerSec ||
      a.clientId.localeCompare(b.clientId) ||
      a.configId.localeCompare(b.configId),
  );
  const rankedCold = [...rows].sort(
    (a, b) =>
      b.coldMgasPerSec - a.coldMgasPerSec ||
      a.clientId.localeCompare(b.clientId) ||
      a.configId.localeCompare(b.configId),
  );

  const first = sortedFiles[0]!;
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
