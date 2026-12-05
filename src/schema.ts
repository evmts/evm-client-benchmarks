/**
 * Full Ethereum Execution Client Benchmark Result Schema & 0-Diff Parity Gate.
 *
 * Enforces every invariant from METHODOLOGY.md, harnesses/spec.md, and
 * research/controversies.md:
 *  - Deterministic Engine API `VALID` status + exact 32-byte `stateRoot` and
 *    `receiptsRoot` across the entire block window.
 *  - Cross-client canonical stateRoot & receiptsRoot consensus across all clients
 *    for identical block windows.
 *  - Both Cold I/O (`dropCachesVerified: true`) and Warm Steady-State tracks.
 *  - Multi-configuration mandate (>= 2 configs per client, >= 3 for reth-guillotine)
 *    with at least one `default` baseline and one `tuned` variant.
 *  - EIP-7870 bare-metal hardware, cgroup v2 RAM limit, pruning mode, and
 *    pre-synced block height parity across clients.
 */
import { CLIENT_TARGETS, type ClientTarget } from "../smithers/client-benchmarks.flow.tsx";

export type EnginePayloadStatus = "VALID" | "INVALID" | "SYNCING" | "ACCEPTED";
export type PruningMode = "full-standard" | "archive" | "minimal";

export interface BlockParityWitness {
  readonly blockNumber: number;
  readonly stateRoot: string;
  readonly receiptsRoot: string;
  readonly gasUsed: number;
  readonly status: EnginePayloadStatus;
}

export interface EngineRegimeMetrics {
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly mgasPerSec: number;
  /** Peak RSS from Linux cgroup v2 `memory.peak`. */
  readonly peakRssBytes: number;
  /** Post-compaction datadir size in bytes. */
  readonly diskSizeBytes: number;
  /** Cumulative NVMe read bytes from cgroup v2 `io.stat`. */
  readonly nvmeReadBytes: number;
  /** Cumulative NVMe write bytes from cgroup v2 `io.stat`. */
  readonly nvmeWriteBytes: number;
  /** Average CPU utilization percentage (0..cores*100). */
  readonly cpuUtilizationPct?: number;
}

export interface ColdIoMetrics extends EngineRegimeMetrics {
  /** Must be true: proves `sync && echo 3 > /proc/sys/vm/drop_caches` + fresh client restart preceded the window. */
  readonly dropCachesVerified: boolean;
}

export interface ClientConfigurationResult {
  readonly id: string;
  readonly role: "default" | "tuned";
  readonly label: string;
  readonly version: string;
  readonly commitSha: string;
  readonly toolchain: string;
  readonly dbBackend: string;
  readonly buildFlags: readonly string[];
  readonly cliFlags: readonly string[];
  readonly justification: string;
  readonly parity: {
    readonly allValid: boolean;
    readonly verifiedBlockCount: number;
    readonly startBlock: number;
    readonly endBlock: number;
    readonly finalStateRoot: string;
    readonly finalReceiptsRoot: string;
    readonly blocks: readonly BlockParityWitness[];
  };
  readonly coldIo: ColdIoMetrics;
  readonly warmSteadyState: EngineRegimeMetrics;
}

export interface HardwareEnvelope {
  readonly profile: "eip-7870-full-node" | "eip-7870-attester" | "eip-7870-builder" | "bare-metal-custom";
  readonly hostId: string;
  readonly cpuModel: string;
  readonly cpuCores: number;
  readonly ramGiB: number;
  readonly cgroupMemoryLimitGiB: number;
  readonly nvmeModel: string;
  readonly kernel: string;
  readonly cpuPinned: boolean;
  readonly pruningMode: PruningMode;
  readonly preSyncedHeight: number;
}

export interface ClientBenchmarkResultFile {
  readonly schemaVersion: "1.0";
  readonly clientId: string;
  readonly clientName: string;
  readonly clientRepo: string;
  readonly recordedAt: string;
  readonly track: "mainnet-1000" | "gas-limit-stress";
  readonly hardfork: string;
  readonly hardware: HardwareEnvelope;
  readonly configs: readonly ClientConfigurationResult[];
}

export interface ParityValidationIssue {
  readonly category:
    | "schema"
    | "state_root_parity"
    | "engine_status"
    | "cross_client_consensus"
    | "multi_config"
    | "cold_warm_io"
    | "hardware_fairness"
    | "quantile_monotonicity";
  readonly path: string;
  readonly message: string;
}

export interface ParityValidationReport {
  readonly valid: boolean;
  readonly clientCount: number;
  readonly configCount: number;
  readonly verifiedBlocks: number;
  readonly issues: readonly ParityValidationIssue[];
}

const BYTES32_HEX_RE = /^0x[0-9a-f]{64}$/i;
const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const HTTPS_URL_RE = /^https:\/\/[a-zA-Z0-9.-]+(\/[^\s]*)?$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isPositiveFinite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function validateEngineRegime(
  raw: unknown,
  path: string,
  requireDropCaches: boolean,
  issues: ParityValidationIssue[],
): void {
  if (typeof raw !== "object" || raw === null) {
    issues.push({
      category: "cold_warm_io",
      path,
      message: `${requireDropCaches ? "coldIo" : "warmSteadyState"} metrics object is required`,
    });
    return;
  }
  const r = raw as Record<string, unknown>;

  if (requireDropCaches && r.dropCachesVerified !== true) {
    issues.push({
      category: "cold_warm_io",
      path: `${path}.dropCachesVerified`,
      message: "coldIo must set dropCachesVerified: true (sync && echo 3 > /proc/sys/vm/drop_caches + restart)",
    });
  }

  const quantileKeys = ["minMs", "p50Ms", "p95Ms", "p99Ms", "maxMs"] as const;
  let allNumeric = true;
  for (const k of quantileKeys) {
    if (!isPositiveFinite(r[k])) {
      allNumeric = false;
      issues.push({
        category: "schema",
        path: `${path}.${k}`,
        message: `${k} must be a strictly positive finite millisecond value`,
      });
    }
  }
  if (allNumeric) {
    const [minMs, p50Ms, p95Ms, p99Ms, maxMs] = [
      r.minMs as number,
      r.p50Ms as number,
      r.p95Ms as number,
      r.p99Ms as number,
      r.maxMs as number,
    ];
    if (!(minMs <= p50Ms && p50Ms <= p95Ms && p95Ms <= p99Ms && p99Ms <= maxMs)) {
      issues.push({
        category: "quantile_monotonicity",
        path,
        message: `latency quantiles must be monotonic: min (${minMs}) <= p50 (${p50Ms}) <= p95 (${p95Ms}) <= p99 (${p99Ms}) <= max (${maxMs})`,
      });
    }
  }

  if (!isPositiveFinite(r.mgasPerSec)) {
    issues.push({ category: "schema", path: `${path}.mgasPerSec`, message: "mgasPerSec must be > 0" });
  }
  if (!isPositiveFinite(r.peakRssBytes)) {
    issues.push({
      category: "hardware_fairness",
      path: `${path}.peakRssBytes`,
      message: "cgroup v2 peakRssBytes must be > 0",
    });
  }
  if (!isPositiveFinite(r.diskSizeBytes)) {
    issues.push({
      category: "hardware_fairness",
      path: `${path}.diskSizeBytes`,
      message: "post-compaction diskSizeBytes must be > 0",
    });
  }
  if (!isNonNegativeFinite(r.nvmeReadBytes)) {
    issues.push({
      category: "hardware_fairness",
      path: `${path}.nvmeReadBytes`,
      message: "nvmeReadBytes (cgroup v2 io.stat) must be >= 0",
    });
  }
  if (!isNonNegativeFinite(r.nvmeWriteBytes)) {
    issues.push({
      category: "hardware_fairness",
      path: `${path}.nvmeWriteBytes`,
      message: "nvmeWriteBytes (cgroup v2 io.stat) must be >= 0",
    });
  }
}

export function validateClientResult(
  input: unknown,
  options: { targets?: readonly ClientTarget[]; minBlockWindow?: number } = {},
): ParityValidationReport {
  const targets = options.targets ?? CLIENT_TARGETS;
  const minBlockWindow = options.minBlockWindow ?? 1;
  const issues: ParityValidationIssue[] = [];

  if (typeof input !== "object" || input === null) {
    return {
      valid: false,
      clientCount: 0,
      configCount: 0,
      verifiedBlocks: 0,
      issues: [{ category: "schema", path: "$", message: "client result file must be a JSON object" }],
    };
  }

  const doc = input as Record<string, unknown>;
  if (doc.schemaVersion !== "1.0") {
    issues.push({
      category: "schema",
      path: "$.schemaVersion",
      message: `expected schemaVersion "1.0", got ${JSON.stringify(doc.schemaVersion)}`,
    });
  }
  if (!isNonEmptyString(doc.clientId)) {
    issues.push({ category: "schema", path: "$.clientId", message: "clientId is required" });
  }
  if (!isNonEmptyString(doc.clientName)) {
    issues.push({ category: "schema", path: "$.clientName", message: "clientName is required" });
  }
  if (!isNonEmptyString(doc.clientRepo) || !HTTPS_URL_RE.test(doc.clientRepo)) {
    issues.push({ category: "schema", path: "$.clientRepo", message: "clientRepo must be an https:// URL" });
  }
  if (!isNonEmptyString(doc.recordedAt) || !ISO_TS_RE.test(doc.recordedAt)) {
    issues.push({ category: "schema", path: "$.recordedAt", message: "recordedAt must be ISO-8601" });
  }
  if (doc.track !== "mainnet-1000" && doc.track !== "gas-limit-stress") {
    issues.push({
      category: "schema",
      path: "$.track",
      message: 'track must be "mainnet-1000" or "gas-limit-stress"',
    });
  }
  if (!isNonEmptyString(doc.hardfork)) {
    issues.push({ category: "schema", path: "$.hardfork", message: "hardfork must be disclosed (e.g., Osaka, Amsterdam)" });
  }

  const matchedTarget = typeof doc.clientId === "string" ? targets.find((t) => t.id === doc.clientId) : undefined;
  const requiredMinConfigs = matchedTarget?.minConfigs ?? 2;

  // Hardware & fairness disclosure
  if (typeof doc.hardware !== "object" || doc.hardware === null) {
    issues.push({ category: "hardware_fairness", path: "$.hardware", message: "hardware envelope is required" });
  } else {
    const hw = doc.hardware as Record<string, unknown>;
    if (!isNonEmptyString(hw.hostId)) {
      issues.push({ category: "hardware_fairness", path: "$.hardware.hostId", message: "hostId is required" });
    }
    if (!isNonEmptyString(hw.cpuModel)) {
      issues.push({ category: "hardware_fairness", path: "$.hardware.cpuModel", message: "cpuModel is required" });
    }
    if (!Number.isInteger(hw.cpuCores) || (hw.cpuCores as number) < 1) {
      issues.push({ category: "hardware_fairness", path: "$.hardware.cpuCores", message: "cpuCores must be integer >= 1" });
    }
    if (!isPositiveFinite(hw.ramGiB)) {
      issues.push({ category: "hardware_fairness", path: "$.hardware.ramGiB", message: "ramGiB must be > 0" });
    }
    if (!isPositiveFinite(hw.cgroupMemoryLimitGiB)) {
      issues.push({
        category: "hardware_fairness",
        path: "$.hardware.cgroupMemoryLimitGiB",
        message: "cgroupMemoryLimitGiB must be disclosed (> 0)",
      });
    }
    if (!isNonEmptyString(hw.nvmeModel)) {
      issues.push({ category: "hardware_fairness", path: "$.hardware.nvmeModel", message: "nvmeModel is required" });
    }
    if (!isNonEmptyString(hw.kernel)) {
      issues.push({ category: "hardware_fairness", path: "$.hardware.kernel", message: "kernel version is required" });
    }
    if (hw.cpuPinned !== true) {
      issues.push({
        category: "hardware_fairness",
        path: "$.hardware.cpuPinned",
        message: "CPU core pinning (taskset) must be enabled (cpuPinned: true)",
      });
    }
    if (hw.pruningMode !== "full-standard" && hw.pruningMode !== "archive" && hw.pruningMode !== "minimal") {
      issues.push({
        category: "hardware_fairness",
        path: "$.hardware.pruningMode",
        message: 'pruningMode must be "full-standard", "archive", or "minimal"',
      });
    }
    if (!Number.isInteger(hw.preSyncedHeight) || (hw.preSyncedHeight as number) < 0) {
      issues.push({
        category: "hardware_fairness",
        path: "$.hardware.preSyncedHeight",
        message: "preSyncedHeight must be an integer >= 0",
      });
    }
  }

  if (!Array.isArray(doc.configs)) {
    issues.push({ category: "multi_config", path: "$.configs", message: "configs must be an array" });
    return { valid: false, clientCount: 1, configCount: 0, verifiedBlocks: 0, issues };
  }

  if (doc.configs.length < requiredMinConfigs) {
    issues.push({
      category: "multi_config",
      path: "$.configs",
      message: `${String(doc.clientId)} requires at least ${requiredMinConfigs} configurations, got ${doc.configs.length}`,
    });
  }

  const seenConfigIds = new Set<string>();
  let hasDefault = false;
  let hasTuned = false;
  let totalVerifiedBlocks = 0;

  for (let i = 0; i < doc.configs.length; i++) {
    const cfgPath = `$.configs[${i}]`;
    const raw = doc.configs[i];
    if (typeof raw !== "object" || raw === null) {
      issues.push({ category: "schema", path: cfgPath, message: "config entry must be an object" });
      continue;
    }
    const cfg = raw as Record<string, unknown>;

    if (!isNonEmptyString(cfg.id)) {
      issues.push({ category: "schema", path: `${cfgPath}.id`, message: "config id is required" });
    } else if (seenConfigIds.has(cfg.id)) {
      issues.push({ category: "multi_config", path: `${cfgPath}.id`, message: `duplicate config id "${cfg.id}"` });
    } else {
      seenConfigIds.add(cfg.id);
    }

    if (cfg.role === "default") hasDefault = true;
    else if (cfg.role === "tuned") hasTuned = true;
    else {
      issues.push({
        category: "multi_config",
        path: `${cfgPath}.role`,
        message: 'role must be "default" or "tuned"',
      });
    }

    if (!isNonEmptyString(cfg.label)) {
      issues.push({ category: "schema", path: `${cfgPath}.label`, message: "label is required" });
    }
    if (!isNonEmptyString(cfg.version)) {
      issues.push({ category: "schema", path: `${cfgPath}.version`, message: "version is required" });
    }
    if (!isNonEmptyString(cfg.commitSha) || !COMMIT_SHA_RE.test(cfg.commitSha)) {
      issues.push({ category: "schema", path: `${cfgPath}.commitSha`, message: "commitSha must be 7-40 hex chars" });
    }
    if (!isNonEmptyString(cfg.toolchain)) {
      issues.push({ category: "schema", path: `${cfgPath}.toolchain`, message: "toolchain is required" });
    }
    if (!isNonEmptyString(cfg.dbBackend)) {
      issues.push({ category: "hardware_fairness", path: `${cfgPath}.dbBackend`, message: "dbBackend must be disclosed" });
    }
    if (!Array.isArray(cfg.buildFlags) || !cfg.buildFlags.every((f) => typeof f === "string")) {
      issues.push({ category: "schema", path: `${cfgPath}.buildFlags`, message: "buildFlags must be a string array" });
    }
    if (!Array.isArray(cfg.cliFlags) || !cfg.cliFlags.every((f) => typeof f === "string")) {
      issues.push({ category: "schema", path: `${cfgPath}.cliFlags`, message: "cliFlags must be a string array" });
    }
    if (!isNonEmptyString(cfg.justification) || cfg.justification.trim().length < 20) {
      issues.push({
        category: "multi_config",
        path: `${cfgPath}.justification`,
        message: "justification must explain optimization choices and trade-offs (>= 20 chars)",
      });
    }

    // 0-Diff State-Root, Receipts-Root & Engine VALID parity gate
    if (typeof cfg.parity !== "object" || cfg.parity === null) {
      issues.push({ category: "state_root_parity", path: `${cfgPath}.parity`, message: "parity object is required" });
    } else {
      const parity = cfg.parity as Record<string, unknown>;
      if (parity.allValid !== true) {
        issues.push({
          category: "engine_status",
          path: `${cfgPath}.parity.allValid`,
          message: "all blocks must return Engine API status VALID (allValid !== true)",
        });
      }
      if (!isNonEmptyString(parity.finalStateRoot) || !BYTES32_HEX_RE.test(parity.finalStateRoot)) {
        issues.push({
          category: "state_root_parity",
          path: `${cfgPath}.parity.finalStateRoot`,
          message: "finalStateRoot must be a 0x-prefixed 32-byte hex string",
        });
      }
      if (!isNonEmptyString(parity.finalReceiptsRoot) || !BYTES32_HEX_RE.test(parity.finalReceiptsRoot)) {
        issues.push({
          category: "state_root_parity",
          path: `${cfgPath}.parity.finalReceiptsRoot`,
          message: "finalReceiptsRoot must be a 0x-prefixed 32-byte hex string",
        });
      }
      if (!Array.isArray(parity.blocks) || parity.blocks.length < minBlockWindow) {
        issues.push({
          category: "state_root_parity",
          path: `${cfgPath}.parity.blocks`,
          message: `parity.blocks must contain at least ${minBlockWindow} block witness(es)`,
        });
      } else {
        const blocks = parity.blocks as Array<Record<string, unknown>>;
        if (parity.verifiedBlockCount !== blocks.length) {
          issues.push({
            category: "state_root_parity",
            path: `${cfgPath}.parity.verifiedBlockCount`,
            message: `verifiedBlockCount (${String(parity.verifiedBlockCount)}) does not match blocks.length (${blocks.length})`,
          });
        }
        let prevBlockNum: number | null = null;
        for (let b = 0; b < blocks.length; b++) {
          const blk = blocks[b];
          const blkPath = `${cfgPath}.parity.blocks[${b}]`;
          if (typeof blk !== "object" || blk === null) {
            issues.push({ category: "state_root_parity", path: blkPath, message: "block witness must be an object" });
            continue;
          }
          if (!Number.isInteger(blk.blockNumber) || (blk.blockNumber as number) < 0) {
            issues.push({ category: "state_root_parity", path: `${blkPath}.blockNumber`, message: "blockNumber must be integer >= 0" });
          } else if (prevBlockNum !== null && (blk.blockNumber as number) <= prevBlockNum) {
            issues.push({
              category: "state_root_parity",
              path: `${blkPath}.blockNumber`,
              message: `block numbers must strictly increase (${blk.blockNumber} <= ${prevBlockNum})`,
            });
          } else {
            prevBlockNum = blk.blockNumber as number;
          }

          if (blk.status !== "VALID") {
            issues.push({
              category: "engine_status",
              path: `${blkPath}.status`,
              message: `block ${String(blk.blockNumber)} returned Engine status "${String(blk.status)}" (must be "VALID")`,
            });
          }
          if (!isNonEmptyString(blk.stateRoot) || !BYTES32_HEX_RE.test(blk.stateRoot)) {
            issues.push({
              category: "state_root_parity",
              path: `${blkPath}.stateRoot`,
              message: `block ${String(blk.blockNumber)} stateRoot must be a 32-byte 0x hex hash`,
            });
          }
          if (!isNonEmptyString(blk.receiptsRoot) || !BYTES32_HEX_RE.test(blk.receiptsRoot)) {
            issues.push({
              category: "state_root_parity",
              path: `${blkPath}.receiptsRoot`,
              message: `block ${String(blk.blockNumber)} receiptsRoot must be a 32-byte 0x hex hash`,
            });
          }
          if (!isNonNegativeFinite(blk.gasUsed)) {
            issues.push({
              category: "state_root_parity",
              path: `${blkPath}.gasUsed`,
              message: `block ${String(blk.blockNumber)} gasUsed must be >= 0`,
            });
          }
        }

        const first = blocks[0];
        const last = blocks[blocks.length - 1];
        if (first && parity.startBlock !== first.blockNumber) {
          issues.push({
            category: "state_root_parity",
            path: `${cfgPath}.parity.startBlock`,
            message: `startBlock (${String(parity.startBlock)}) must match first block (${String(first.blockNumber)})`,
          });
        }
        if (last) {
          if (parity.endBlock !== last.blockNumber) {
            issues.push({
              category: "state_root_parity",
              path: `${cfgPath}.parity.endBlock`,
              message: `endBlock (${String(parity.endBlock)}) must match last block (${String(last.blockNumber)})`,
            });
          }
          if (
            typeof last.stateRoot === "string" &&
            typeof parity.finalStateRoot === "string" &&
            last.stateRoot.toLowerCase() !== parity.finalStateRoot.toLowerCase()
          ) {
            issues.push({
              category: "state_root_parity",
              path: `${cfgPath}.parity.finalStateRoot`,
              message: `finalStateRoot (${parity.finalStateRoot}) does not match last block stateRoot (${last.stateRoot})`,
            });
          }
          if (
            typeof last.receiptsRoot === "string" &&
            typeof parity.finalReceiptsRoot === "string" &&
            last.receiptsRoot.toLowerCase() !== parity.finalReceiptsRoot.toLowerCase()
          ) {
            issues.push({
              category: "state_root_parity",
              path: `${cfgPath}.parity.finalReceiptsRoot`,
              message: `finalReceiptsRoot (${parity.finalReceiptsRoot}) does not match last block receiptsRoot (${last.receiptsRoot})`,
            });
          }
        }
        totalVerifiedBlocks += blocks.length;
      }
    }

    validateEngineRegime(cfg.coldIo, `${cfgPath}.coldIo`, true, issues);
    validateEngineRegime(cfg.warmSteadyState, `${cfgPath}.warmSteadyState`, false, issues);
  }

  if (doc.configs.length >= requiredMinConfigs) {
    if (!hasDefault) {
      issues.push({
        category: "multi_config",
        path: "$.configs",
        message: 'every client must include an official "default" baseline configuration',
      });
    }
    if (!hasTuned) {
      issues.push({
        category: "multi_config",
        path: "$.configs",
        message: 'every client must include at least one "tuned" configuration',
      });
    }
  }

  return {
    valid: issues.length === 0,
    clientCount: 1,
    configCount: doc.configs.length,
    verifiedBlocks: totalVerifiedBlocks,
    issues,
  };
}

/**
 * Validates an entire suite of client benchmark result files, enforcing:
 *  1. Every client file passes `validateClientResult`.
 *  2. Cross-client canonical `stateRoot`, `receiptsRoot`, and `gasUsed` match
 *     bit-for-bit on every shared block number across every client & config!
 *  3. Hardware fairness parity: identical pruningMode, preSyncedHeight, and
 *     cgroupMemoryLimitGiB across clients within the same track.
 *  4. Optional strict completeness: every target in CLIENT_TARGETS is present
 *     (and canonical baseline `geth` is never omitted).
 */
export function validateSuiteParity(
  files: readonly unknown[],
  options: {
    targets?: readonly ClientTarget[];
    strictAllTargets?: boolean;
    requireGethBaseline?: boolean;
    canonicalRoots?: ReadonlyMap<number, { stateRoot: string; receiptsRoot: string; gasUsed?: number }>;
  } = {},
): ParityValidationReport {
  const targets = options.targets ?? CLIENT_TARGETS;
  const issues: ParityValidationIssue[] = [];
  let configCount = 0;
  let verifiedBlocks = 0;

  if (files.length === 0) {
    return {
      valid: false,
      clientCount: 0,
      configCount: 0,
      verifiedBlocks: 0,
      issues: [{ category: "schema", path: "$", message: "no client result files provided" }],
    };
  }

  const seenClientIds = new Set<string>();
  // Track-scoped consensus map: track -> blockNumber -> { stateRoot, receiptsRoot, gasUsed, source }
  const trackConsensus = new Map<
    string,
    Map<number, { stateRoot: string; receiptsRoot: string; gasUsed: number; source: string }>
  >();
  // Track-scoped fairness envelope: track -> { pruningMode, preSyncedHeight, cgroupMemoryLimitGiB, source }
  const trackFairness = new Map<
    string,
    { pruningMode: string; preSyncedHeight: number; cgroupMemoryLimitGiB: number; source: string }
  >();

  for (let f = 0; f < files.length; f++) {
    const file = files[f];
    const single = validateClientResult(file, { targets });
    configCount += single.configCount;
    verifiedBlocks += single.verifiedBlocks;

    const clientId =
      typeof file === "object" && file !== null && typeof (file as Record<string, unknown>).clientId === "string"
        ? ((file as Record<string, unknown>).clientId as string)
        : `file[${f}]`;

    for (const issue of single.issues) {
      issues.push({
        category: issue.category,
        path: `${clientId}.${issue.path.replace(/^\$\.?/, "")}`,
        message: issue.message,
      });
    }

    if (typeof file !== "object" || file === null) continue;
    const typed = file as Partial<ClientBenchmarkResultFile>;
    if (typed.clientId) {
      if (seenClientIds.has(typed.clientId)) {
        issues.push({
          category: "schema",
          path: `${typed.clientId}`,
          message: `duplicate result file for clientId "${typed.clientId}"`,
        });
      }
      seenClientIds.add(typed.clientId);
    }

    const trackKey = typed.track ?? "unknown";
    if (typed.hardware) {
      const ref = trackFairness.get(trackKey);
      if (!ref) {
        trackFairness.set(trackKey, {
          pruningMode: typed.hardware.pruningMode,
          preSyncedHeight: typed.hardware.preSyncedHeight,
          cgroupMemoryLimitGiB: typed.hardware.cgroupMemoryLimitGiB,
          source: clientId,
        });
      } else {
        if (typed.hardware.pruningMode !== ref.pruningMode) {
          issues.push({
            category: "hardware_fairness",
            path: `${clientId}.hardware.pruningMode`,
            message: `pruningMode "${typed.hardware.pruningMode}" mismatches ${ref.source} ("${ref.pruningMode}")`,
          });
        }
        if (typed.hardware.preSyncedHeight !== ref.preSyncedHeight) {
          issues.push({
            category: "hardware_fairness",
            path: `${clientId}.hardware.preSyncedHeight`,
            message: `preSyncedHeight ${typed.hardware.preSyncedHeight} mismatches ${ref.source} (${ref.preSyncedHeight})`,
          });
        }
        if (typed.hardware.cgroupMemoryLimitGiB !== ref.cgroupMemoryLimitGiB) {
          issues.push({
            category: "hardware_fairness",
            path: `${clientId}.hardware.cgroupMemoryLimitGiB`,
            message: `cgroupMemoryLimitGiB ${typed.hardware.cgroupMemoryLimitGiB} mismatches ${ref.source} (${ref.cgroupMemoryLimitGiB})`,
          });
        }
      }
    }

    let consensusMap = trackConsensus.get(trackKey);
    if (!consensusMap) {
      consensusMap = new Map();
      trackConsensus.set(trackKey, consensusMap);
    }

    for (const cfg of typed.configs ?? []) {
      const cfgSource = `${clientId}/${cfg.id}`;
      for (const blk of cfg.parity?.blocks ?? []) {
        const sr = typeof blk.stateRoot === "string" ? blk.stateRoot.toLowerCase() : "";
        const rr = typeof blk.receiptsRoot === "string" ? blk.receiptsRoot.toLowerCase() : "";

        // Check against optional external canonical oracle
        const expectedCanonical = options.canonicalRoots?.get(blk.blockNumber);
        if (expectedCanonical) {
          if (sr !== expectedCanonical.stateRoot.toLowerCase()) {
            issues.push({
              category: "state_root_parity",
              path: `${cfgSource}.block[${blk.blockNumber}].stateRoot`,
              message: `stateRoot ${sr} does not match canonical oracle ${expectedCanonical.stateRoot.toLowerCase()}`,
            });
          }
          if (rr !== expectedCanonical.receiptsRoot.toLowerCase()) {
            issues.push({
              category: "state_root_parity",
              path: `${cfgSource}.block[${blk.blockNumber}].receiptsRoot`,
              message: `receiptsRoot ${rr} does not match canonical oracle ${expectedCanonical.receiptsRoot.toLowerCase()}`,
            });
          }
        }

        // Cross-client consensus check
        const existing = consensusMap.get(blk.blockNumber);
        if (!existing) {
          consensusMap.set(blk.blockNumber, {
            stateRoot: sr,
            receiptsRoot: rr,
            gasUsed: blk.gasUsed,
            source: cfgSource,
          });
        } else {
          if (existing.stateRoot !== sr) {
            issues.push({
              category: "cross_client_consensus",
              path: `${cfgSource}.block[${blk.blockNumber}].stateRoot`,
              message: `cross-client stateRoot divergence at block ${blk.blockNumber}: ${cfgSource} produced ${sr} vs ${existing.source} ${existing.stateRoot}`,
            });
          }
          if (existing.receiptsRoot !== rr) {
            issues.push({
              category: "cross_client_consensus",
              path: `${cfgSource}.block[${blk.blockNumber}].receiptsRoot`,
              message: `cross-client receiptsRoot divergence at block ${blk.blockNumber}: ${cfgSource} produced ${rr} vs ${existing.source} ${existing.receiptsRoot}`,
            });
          }
          if (existing.gasUsed !== blk.gasUsed) {
            issues.push({
              category: "cross_client_consensus",
              path: `${cfgSource}.block[${blk.blockNumber}].gasUsed`,
              message: `cross-client gasUsed divergence at block ${blk.blockNumber}: ${cfgSource} reported ${blk.gasUsed} vs ${existing.source} ${existing.gasUsed}`,
            });
          }
        }
      }
    }
  }

  if (options.requireGethBaseline !== false && !seenClientIds.has("geth")) {
    issues.push({
      category: "multi_config",
      path: "$",
      message: 'canonical Ethereum reference baseline "geth" is required in every benchmark suite',
    });
  }

  if (options.strictAllTargets) {
    for (const target of targets) {
      if (!seenClientIds.has(target.id)) {
        issues.push({
          category: "schema",
          path: `results/${target.id}.json`,
          message: `missing required result file for target "${target.id}" (${target.name})`,
        });
      }
    }
  }

  return {
    valid: issues.length === 0,
    clientCount: files.length,
    configCount,
    verifiedBlocks,
    issues,
  };
}
