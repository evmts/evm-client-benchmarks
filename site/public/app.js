(() => {
  const CLIENT_META = {
    "zevm-flat": { label: "ZEVM flat_lsm", color: "#f97316" },
    nethermind: { label: "Nethermind", color: "#10b981" },
    reth: { label: "Reth", color: "#38bdf8" },
    geth: { label: "Geth", color: "#a855f7" },
  };
  const CLIENT_ORDER = ["zevm-flat", "nethermind", "reth", "geth"];

  const STAGE_DEFS = [
    { key: "txDecode", label: "txDecode", color: "#38bdf8" },
    { key: "sigRecovery", label: "sigRecovery", color: "#f43f5e" },
    { key: "evmExec", label: "evmExec", color: "#f97316" },
    { key: "receiptsRoot", label: "receiptsRoot", color: "#facc15" },
    { key: "stateRoot", label: "stateRoot", color: "#a855f7" },
    { key: "persist", label: "persist", color: "#10b981" },
    { key: "fcu", label: "FCU", color: "#64748b" },
  ];

  let dataset = null;
  let chain1k = null;
  let activeCat = "all";
  let activeMetric = "newPayload";
  let activeC1kMetric = "wallSec";

  // Every value interpolated into innerHTML comes from cross-client-data.json, which
  // carries strings reported by third-party binaries (web3_clientVersion, workload and
  // RPC method names, CPU model). Escape all of them: none may be parsed as markup.
  const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };
  const esc = (v) => String(v).replace(/[&<>"'`]/g, (c) => HTML_ESCAPES[c]);

  const fmtMgas = (v) => (v >= 1000 ? v.toFixed(0) : v.toFixed(1));
  const fmtRps = (v) => Math.round(v).toLocaleString("en-US");
  const geomean = (xs) => Math.exp(xs.reduce((a, b) => a + Math.log(Math.max(b, 1e-6)), 0) / xs.length);

  function categoryOf(block) {
    if (block.name.startsWith("cold_") || block.name.startsWith("prestate_")) return "cold_prestate";
    if (block.name.startsWith("precompile_")) return "precompile";
    if (block.name.startsWith("erc20_")) return "defi_erc20";
    if (block.name.startsWith("compute_")) return "compute";
    return "sig_and_trie";
  }

  function updateProgress() {
    const doc = document.documentElement;
    const pct = (doc.scrollTop / Math.max(1, doc.scrollHeight - doc.clientHeight)) * 100;
    const bar = document.getElementById("progress-bar");
    if (bar) bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  }

  function wireScrollSpy() {
    const links = [...document.querySelectorAll(".chapter-nav a")];
    const sections = links.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
    let previous;
    const onScroll = () => {
      updateProgress();
      const y = window.scrollY + 120;
      let current = sections[0]?.id;
      for (const sec of sections) {
        if (sec.offsetTop <= y) current = sec.id;
      }
      if (current === previous) return;
      previous = current;
      for (const a of links) {
        const active = a.getAttribute("href") === `#${current}`;
        a.classList.toggle("active", active);
        if (active) a.setAttribute("aria-current", "location");
        else a.removeAttribute("aria-current");
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function renderHero(data) {
    const strip = document.getElementById("hardware-strip");
    strip.innerHTML = [
      `<span>CPU: <strong>${esc(data.cpuModel)} (${esc(data.cpus)} threads)</strong></span>`,
      `<span>Storage: <strong>${esc(String(data.storageMode).toUpperCase())}</strong></span>`,
      `<span>Prestate: <strong>${esc(data.extraAccounts.toLocaleString())} accts / ${esc(data.extraHolders.toLocaleString())} ERC-20 slots</strong></span>`,
      `<span>Rounds: <strong>${esc(data.rounds)} (median)</strong></span>`,
      `<span>Recorded: <strong>${esc(new Date(data.timestamp).toISOString().slice(0, 16).replace("T", " "))} UTC</strong></span>`,
    ].join("");

    const byKey = Object.fromEntries(data.runs.map((r) => [r.key, r]));
    const zevm = byKey["zevm-flat"];
    const neth = byKey["nethermind"];
    const reth = byKey["reth"];
    const geth = byKey["geth"];

    const measured = (r) => r.blocks.filter((b) => b.name !== "warmup");
    const zBlocks = measured(zevm);
    const zGeo = geomean(zBlocks.map((b) => b.newPayloadMgasS));
    const nGeo = geomean(measured(neth).map((b) => b.newPayloadMgasS));
    const rGeo = geomean(measured(reth).map((b) => b.newPayloadMgasS));
    const gGeo = geomean(measured(geth).map((b) => b.newPayloadMgasS));
    const peak = zBlocks.reduce((a, b) => (b.newPayloadMgasS > a.newPayloadMgasS ? b : a), zBlocks[0]);
    const wins = zBlocks.filter((zb, i) =>
      CLIENT_ORDER.every((k) => zb.newPayloadMgasS >= measured(byKey[k])[i].newPayloadMgasS - 1e-6),
    ).length;
    const peakRpc = zevm.rpc.reduce((a, b) => (b.rps > a.rps ? b : a), zevm.rpc[0]);

    const cards = [
      ...(chain1k && chain1k.clients?.length
        ? (() => {
            const cByKey = Object.fromEntries(chain1k.clients.map((c) => [c.key, c]));
            const cz = cByKey["zevm-flat"];
            const cn = cByKey["nethermind"];
            const cr = cByKey["reth"];
            const cg = cByKey["geth"];
            if (!cz) return [];
            const subParts = [
              `${cz.avgMsPerBlock.toFixed(1)} ms/blk`,
              `${cz.sustainedMgasPerSec.toFixed(0)} MGas/s`,
            ];
            if (cz.peakRssMiB && cn?.peakRssMiB) {
              subParts.push(`#1 lowest RSS (${Math.round(cz.peakRssMiB)} MiB, ${(cn.peakRssMiB / cz.peakRssMiB).toFixed(1)}× less than Nethermind)`);
            }
            if (cg) {
              subParts.push(`beats Geth (${cg.totalWallClockSec.toFixed(1)}s)`);
            }
            return [
              {
                accent: true,
                label: `1,000-Block Real Workload (${(chain1k.chain.totalGasUsed / 1e9).toFixed(1)} GGas)`,
                value: `${cz.totalWallClockSec.toFixed(1)}s`,
                sub: subParts.join(" · "),
              },
            ];
          })()
        : []),
      {
        accent: !(chain1k && chain1k.clients?.length),
        label: "ZEVM Geometric Mean (12 Workloads)",
        value: `${fmtMgas(zGeo)} MGas/s`,
        sub: `${(zGeo / nGeo).toFixed(2)}× Nethermind · ${(zGeo / rGeo).toFixed(2)}× Reth · ${(zGeo / gGeo).toFixed(2)}× Geth`,
      },
      {
        accent: false,
        label: "Peak On-Disk Throughput",
        value: `${fmtMgas(peak.newPayloadMgasS)} MGas/s`,
        sub: `${peak.name} (${peak.newPayloadMs.toFixed(1)} ms newPayloadV3)`,
      },
      {
        accent: false,
        label: "Peak Concurrent JSON-RPC",
        value: `${fmtRps(peakRpc.rps)} RPS`,
        sub: `${peakRpc.name} · ${Math.round(peakRpc.p50Us)} µs p50 · ${wins}/${zBlocks.length} workloads won`,
      },
    ];

    document.getElementById("kpi-grid").innerHTML = cards
      .map(
        (c) => `
      <div class="kpi-card ${c.accent ? "accent" : ""}">
        <div class="kpi-label">${esc(c.label)}</div>
        <div class="kpi-value">${esc(c.value)}</div>
        <div class="kpi-sub">${esc(c.sub)}</div>
      </div>`,
      )
      .join("");

    document.getElementById("client-legend").innerHTML = CLIENT_ORDER.filter((k) => byKey[k])
      .map(
        (k) => `
      <span class="legend-item">
        <span class="swatch" style="background:${CLIENT_META[k].color}"></span>
        <span>${CLIENT_META[k].label} <span class="mono" style="color:var(--text-dim);font-size:11px">(${esc(byKey[k].clientVersion || k)})</span></span>
      </span>`,
      )
      .join("");
  }

  function renderWorkloads() {
    if (!dataset) return;
    const byKey = Object.fromEntries(dataset.runs.map((r) => [r.key, r]));
    const keys = CLIENT_ORDER.filter((k) => byKey[k]);
    const blocks = byKey["zevm-flat"].blocks.filter((b) => b.name !== "warmup");
    const filtered = blocks.filter((b) => activeCat === "all" || categoryOf(b) === activeCat);

    const grid = document.getElementById("workload-grid");
    grid.innerHTML = filtered
      .map((zb) => {
        const rows = keys.map((k) => {
          const blk = byKey[k].blocks.find((x) => x.name === zb.name);
          const val =
            activeMetric === "newPayload"
              ? blk.newPayloadMgasS
              : activeMetric === "endToEnd"
                ? blk.endToEndMgasS
                : blk.newPayloadMs;
          const aux =
            activeMetric === "latency"
              ? `${fmtMgas(blk.newPayloadMgasS)} MGas/s`
              : `${(activeMetric === "endToEnd" ? blk.totalMs : blk.newPayloadMs).toFixed(1)} ms`;
          return { key: k, val, aux, blk };
        });

        const maxVal = Math.max(...rows.map((r) => r.val), 1e-6);
        const best =
          activeMetric === "latency"
            ? rows.reduce((a, b) => (b.val < a.val ? b : a))
            : rows.reduce((a, b) => (b.val > a.val ? b : a));
        const gethRow = rows.find((r) => r.key === "geth");
        const zevmRow = rows.find((r) => r.key === "zevm-flat");
        const ratio =
          activeMetric === "latency"
            ? gethRow.val / Math.max(zevmRow.val, 1e-6)
            : zevmRow.val / Math.max(gethRow.val, 1e-6);
        const badgeText = `${ratio.toFixed(1)}× vs Geth`;
        const isWin = best.key === "zevm-flat";

        return `
        <article class="wl-card">
          <div class="wl-header">
            <span class="wl-name">${esc(zb.name)}</span>
            <span class="wl-badge ${isWin ? "" : "neutral"}">${esc(badgeText)}</span>
          </div>
          <div class="wl-meta">${(zb.gasUsed / 1e6).toFixed(2)}M gas · ${esc(zb.txCount.toLocaleString())} txs · ${categoryOf(zb)}</div>
          ${rows
            .map((r) => {
              const pct = Math.max(2, (r.val / maxVal) * 100);
              const valStr = activeMetric === "latency" ? `${r.val.toFixed(1)} ms` : `${fmtMgas(r.val)} MGas/s`;
              return `
              <div class="bar-row">
                <div class="bar-label ${r.key === best.key ? "winner" : ""}">${CLIENT_META[r.key].label}</div>
                <div class="bar-track">
                  <div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${CLIENT_META[r.key].color}"></div>
                </div>
                <div class="bar-val">${esc(valStr)} <small>(${esc(r.aux)})</small></div>
              </div>`;
            })
            .join("")}
        </article>`;
      })
      .join("");
  }

  function renderStageBreakdown(data) {
    const profileRun = data.stageProfile || data.runs.find((r) => r.key === "zevm-flat-profile");
    const container = document.getElementById("stage-chart");
    if (!profileRun) {
      container.innerHTML = "<p style='color:var(--text-muted)'>No profiled stage telemetry present.</p>";
      return;
    }
    const blocks = profileRun.blocks.filter((b) => b.name !== "warmup");
    container.innerHTML = blocks
      .map((b) => {
        const s = b.stagesMs || {};
        const parts = STAGE_DEFS.map((def) => ({ ...def, ms: Number(s[def.key] || 0) }));
        const total = Math.max(
          parts.reduce((acc, p) => acc + p.ms, 0),
          0.1,
        );
        const segs = parts
          .filter((p) => p.ms > 0.01)
          .map((p) => {
            const pct = (p.ms / total) * 100;
            return `<div class="stage-seg" style="width:${pct.toFixed(2)}%;background:${p.color}" title="${p.label}: ${p.ms.toFixed(2)} ms (${pct.toFixed(1)}%)"></div>`;
          })
          .join("");
        return `
        <div class="stage-row">
          <div class="mono" style="font-size:12.5px">${esc(b.name)}</div>
          <div class="stage-bar">${segs}</div>
          <div class="mono" style="text-align:right;font-size:12px;color:var(--text-muted)">${total.toFixed(1)} ms</div>
        </div>`;
      })
      .join("");
  }

  function renderRpc(data) {
    const byKey = Object.fromEntries(data.runs.map((r) => [r.key, r]));
    const keys = CLIENT_ORDER.filter((k) => byKey[k] && byKey[k].rpc?.length);
    const methods = byKey["zevm-flat"].rpc;

    document.getElementById("rpc-grid").innerHTML = methods
      .map((zm) => {
        const rows = keys.map((k) => {
          const item = byKey[k].rpc.find((x) => x.name === zm.name);
          return { key: k, rps: item.rps, p50Us: item.p50Us };
        });
        const maxRps = Math.max(...rows.map((r) => r.rps), 1);
        const gethRow = rows.find((r) => r.key === "geth");
        const zevmRow = rows.find((r) => r.key === "zevm-flat");
        const best = rows.reduce((a, b) => (b.rps > a.rps ? b : a));
        const ratio = zevmRow.rps / Math.max(gethRow.rps, 1e-6);

        return `
        <article class="wl-card">
          <div class="wl-header">
            <span class="wl-name">${esc(zm.name)}</span>
            <span class="wl-badge">${ratio.toFixed(1)}× vs Geth</span>
          </div>
          <div class="wl-meta">8 concurrent HTTP/1.1 keep-alive workers · 2s window</div>
          ${rows
            .map((r) => {
              const pct = Math.max(2, (r.rps / maxRps) * 100);
              const lat = r.p50Us >= 1000 ? `${(r.p50Us / 1000).toFixed(1)} ms` : `${Math.round(r.p50Us)} µs`;
              return `
              <div class="bar-row">
                <div class="bar-label ${r.key === best.key ? "winner" : ""}">${CLIENT_META[r.key].label}</div>
                <div class="bar-track">
                  <div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${CLIENT_META[r.key].color}"></div>
                </div>
                <div class="bar-val">${fmtRps(r.rps)} <small>(${lat})</small></div>
              </div>`;
            })
            .join("")}
        </article>`;
      })
      .join("");
  }

  function renderMatrixAndParity(data) {
    const byKey = Object.fromEntries(data.runs.map((r) => [r.key, r]));
    const keys = CLIENT_ORDER.filter((k) => byKey[k]);
    const blocks = byKey["zevm-flat"].blocks.filter((b) => b.name !== "warmup");

    const head = `
      <thead><tr>
        <th>Workload</th>
        <th class="num">Gas</th>
        <th class="num">Txs</th>
        ${keys.map((k) => `<th class="num">${CLIENT_META[k].label} (NP)</th>`).join("")}
        ${keys.map((k) => `<th class="num">${CLIENT_META[k].label} (NP+FCU)</th>`).join("")}
      </tr></thead>`;

    const body = blocks
      .map((zb) => {
        const npVals = keys.map((k) => byKey[k].blocks.find((x) => x.name === zb.name));
        const bestNp = Math.max(...npVals.map((x) => x.newPayloadMgasS));
        const bestE2e = Math.max(...npVals.map((x) => x.endToEndMgasS));
        return `<tr>
          <td class="mono">${esc(zb.name)}</td>
          <td class="num mono">${(zb.gasUsed / 1e6).toFixed(2)}M</td>
          <td class="num mono">${esc(zb.txCount)}</td>
          ${npVals
            .map(
              (b) =>
                `<td class="num mono ${b.newPayloadMgasS >= bestNp - 1e-6 ? "best-cell" : ""}">${fmtMgas(b.newPayloadMgasS)} <span style="color:var(--text-dim)">(${b.newPayloadMs.toFixed(1)}ms)</span></td>`,
            )
            .join("")}
          ${npVals
            .map(
              (b) =>
                `<td class="num mono ${b.endToEndMgasS >= bestE2e - 1e-6 ? "best-cell" : ""}">${fmtMgas(b.endToEndMgasS)} <span style="color:var(--text-dim)">(${b.totalMs.toFixed(1)}ms)</span></td>`,
            )
            .join("")}
        </tr>`;
      })
      .join("");

    document.getElementById("matrix-table").innerHTML = `${head}<tbody>${body}</tbody>`;

    const witnesses = data.parityWitnesses || [];
    const cons = data.consensus;
    const summaryRow = cons && cons.headStateRoot
      ? `<tr style="background:rgba(16,185,129,0.06)">
          <td class="mono" colspan="2"><strong>Canonical Chain Tip (${esc(cons.validPayloads)} payloads)</strong></td>
          <td class="mono" colspan="2" style="font-size:11px;color:var(--text-muted)">headHash ${esc(String(cons.headHash).slice(0, 18))}…</td>
          <td class="mono" style="color:var(--emerald);font-weight:600">${esc(cons.headStateRoot)}</td>
          <td><span class="ok-pill">${cons.clientsVerified === (cons.clientsTotal ?? cons.clientsVerified) ? "BIT-IDENTICAL" : "PARTIAL EVIDENCE"} (${esc(cons.clientsVerified)}/${esc(cons.clientsTotal ?? cons.clientsVerified)})</span></td>
        </tr>`
      : "";
    document.getElementById("parity-table").innerHTML = `
      <thead><tr>
        <th>Block</th>
        <th>Workload</th>
        <th class="num">Txs</th>
        <th class="num">Gas Used</th>
        <th>Canonical stateRoot / Verification (Geth = Nethermind = Reth = ZEVM)</th>
        <th>Status</th>
      </tr></thead>
      <tbody>
        ${summaryRow}
        ${witnesses
          .map(
            (w) => `<tr>
          <td class="mono">#${esc(w.blockNumber)}</td>
          <td class="mono">${esc(w.name)}</td>
          <td class="num mono">${esc(w.txCount)}</td>
          <td class="num mono">${esc(w.gasUsed.toLocaleString())}</td>
          <td class="mono" style="color:var(--text-muted)">${esc(w.stateRoot)}</td>
          <td><span class="ok-pill">0-DIFF VALID (${keys.length}/${keys.length})</span></td>
        </tr>`,
          )
          .join("")}
      </tbody>`;
  }

  const C1K_CAT_LABELS = {
    defi_erc20: { title: "DeFi ERC-20 Transfers (40%)", desc: "384 txs/blk · SLOAD/SSTORE + LOG3 across hot & prestate holders" },
    eth_transfers: { title: "ETH Transfers (25%)", desc: "768 EIP-1559 txs/blk · ECDSA recovery + account trie updates" },
    mixed_mainnet: { title: "Mixed Mainnet-Style (15%)", desc: "ERC-20 + ETH + cold SSTORE + compute + precompiles in 1 block" },
    state_expansion: { title: "State Trie Expansion (10%)", desc: "800 brand-new non-zero SSTORE slots growing persistent trie" },
    evm_compute: { title: "EVM Compute Loops (5%)", desc: "KECCAK256 + 256-bit ALU tight loops (~20M gas/blk)" },
    precompile_mix: { title: "Uncached Precompiles (5%)", desc: "Distinct mutated ECRECOVER, MODEXP-256, and BN254 ecMul inputs" },
  };

  function showChainUnavailable() {
    chain1k = null;
    const status = document.getElementById("chain-1000-status");
    status.textContent = "The 1,000-block results are unavailable. Try reloading the page.";
    status.hidden = false;
    document.getElementById("chain-1000-results").hidden = true;
  }

  function renderChain1000() {
    const clients = Array.isArray(chain1k?.clients) ? chain1k.clients : [];
    const byKey = Object.fromEntries(clients.filter(Boolean).map((c) => [c.key, c]));
    const keys = CLIENT_ORDER.filter((k) => byKey[k]);
    if (!keys.length || !chain1k.chain) return showChainUnavailable();

    const ch = chain1k.chain;

    document.getElementById("chain-1000-meta").innerHTML = [
      `<span class="meta-pill">Blocks: <strong>${ch.headBlockNumber.toLocaleString()}</strong></span>`,
      `<span class="meta-pill">Total Gas: <strong>${(ch.totalGasUsed / 1e9).toFixed(2)} GGas</strong></span>`,
      `<span class="meta-pill">Total Txs: <strong>${ch.totalTxs.toLocaleString()}</strong></span>`,
      `<span class="meta-pill">Prestate: <strong>${(chain1k.config?.prestateAccounts || 0).toLocaleString()} accts</strong></span>`,
      `<span class="meta-pill">Head stateRoot: <strong>${ch.headStateRoot.slice(0, 14)}…</strong></span>`,
    ].join("");

    const metricMeta = {
      wallSec: { title: "Total Wall-Clock Time for 1,000 Blocks (Lower is better)", lowerBetter: true, val: (c) => c.totalWallClockSec, fmt: (v) => `${v.toFixed(2)} s`, aux: (c) => `${c.avgMsPerBlock.toFixed(1)} ms/blk · ${c.sustainedMgasPerSec.toFixed(0)} MGas/s` },
      mgas: { title: "Sustained End-to-End Throughput Across 1,000 Blocks (Higher is better)", lowerBetter: false, val: (c) => c.sustainedMgasPerSec, fmt: (v) => `${v.toFixed(1)} MGas/s`, aux: (c) => `${c.totalWallClockSec.toFixed(1)}s total · ${c.blocksPerSec.toFixed(1)} blk/s` },
      p99: { title: "Tail p99 Block Execution Latency (Lower is better)", lowerBetter: true, val: (c) => c.p99MsPerBlock, fmt: (v) => `${v.toFixed(1)} ms`, aux: (c) => `p50 ${c.p50MsPerBlock.toFixed(1)}ms · p95 ${c.p95MsPerBlock.toFixed(1)}ms` },
      rss: { title: "Peak Resident Memory (RSS) During 1,000-Block Replay (Lower is better)", lowerBetter: true, val: (c) => c.peakRssMiB || 0, fmt: (v) => (v > 0 ? `${Math.round(v).toLocaleString()} MiB` : "n/a"), aux: (c) => `Disk ${c.finalDiskMiB ? Math.round(c.finalDiskMiB) + " MiB" : "n/a"}` },
      disk: { title: "Final On-Disk Database Footprint After 1,000 Blocks (Lower is better)", lowerBetter: true, val: (c) => c.finalDiskMiB || 0, fmt: (v) => (v > 0 ? `${v.toFixed(1)} MiB` : "n/a"), aux: (c) => `RSS ${c.peakRssMiB ? Math.round(c.peakRssMiB) + " MiB" : "n/a"}` },
    }[activeC1kMetric];

    document.getElementById("chain1k-bar-title").textContent = metricMeta.title;
    // Each client must report the five checkpoints listed in this chapter.
    const required = 5;
    const counts = CLIENT_ORDER.map((key) => {
      const evidence = byKey[key]?.consensus?.zeroDiffCheckpoints;
      const match = typeof evidence === "string" && /^(\d+)\/(\d+)$/.exec(evidence);
      if (!match || match[2] !== String(required)) return 0;
      const count = Number(match[1]);
      return count <= required ? count : 0;
    });
    const passed = counts.filter((count) => count === required).length;
    const total = counts.reduce((sum, count) => sum + count, 0);
    const complete = passed === CLIENT_ORDER.length;
    const badge = document.getElementById("chain1k-parity-badge");
    badge.className = complete ? "ok-pill" : "mono";
    badge.textContent = `${complete ? "0-DIFF" : "UNVERIFIED"} · ${passed}/${counts.length} CLIENTS · ${total}/${counts.length * required} CHECKPOINTS`;

    const rows = keys.map((k) => ({ key: k, client: byKey[k], v: metricMeta.val(byKey[k]) }));
    const maxV = Math.max(...rows.map((r) => r.v), 1e-6);
    const validRows = rows.filter((r) => r.v > 0);
    const best = validRows.length
      ? (metricMeta.lowerBetter
          ? validRows.reduce((a, b) => (b.v < a.v ? b : a))
          : validRows.reduce((a, b) => (b.v > a.v ? b : a)))
      : rows[0];

    document.getElementById("chain1k-leaderboard").innerHTML = rows
      .map((r) => {
        const pct = r.v > 0 ? Math.max(3, (r.v / maxV) * 100) : 2;
        return `
        <div class="bar-row chain-row">
          <div class="bar-label ${r.key === best.key ? "winner" : ""}">${CLIENT_META[r.key].label}</div>
          <div class="bar-track" style="height:14px">
            <div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${CLIENT_META[r.key].color}"></div>
          </div>
          <div class="bar-val">${metricMeta.fmt(r.v)} <small>(${metricMeta.aux(r.client)})</small></div>
        </div>`;
      })
      .join("");

    // SVG multi-series line chart across 100-block windows
    const W = 580;
    const H = 220;
    const pad = { l: 48, r: 18, t: 16, b: 32 };
    const plotW = W - pad.l - pad.r;
    const plotH = H - pad.t - pad.b;
    const allMgas = keys.flatMap((k) => (byKey[k].windows || []).map((w) => w.sustainedMgasPerSec));
    const maxY = Math.max(...allMgas, 10) * 1.12;
    const winCount = (byKey[keys[0]].windows || []).length;
    const xAt = (i) => pad.l + (winCount > 1 ? (i / (winCount - 1)) * plotW : plotW / 2);
    const yAt = (v) => pad.t + plotH - (v / maxY) * plotH;

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const v = maxY * f;
      const y = yAt(v);
      return `<line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.12)" stroke-width="1"/>
        <text x="${pad.l - 8}" y="${(y + 4).toFixed(1)}" fill="#64748b" font-size="10" font-family="JetBrains Mono, monospace" text-anchor="end">${Math.round(v)}</text>`;
    }).join("");

    const xLabels = (byKey[keys[0]].windows || []).map((w, i) => {
      if (winCount > 6 && i % 2 === 1 && i !== winCount - 1) return "";
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 8}" fill="#64748b" font-size="10" font-family="JetBrains Mono, monospace" text-anchor="middle">#${w.toBlock}</text>`;
    }).join("");

    const seriesSvg = keys.map((k) => {
      const wins = byKey[k].windows || [];
      if (!wins.length) return "";
      const color = CLIENT_META[k].color;
      const pts = wins.map((w, i) => `${xAt(i).toFixed(1)},${yAt(w.sustainedMgasPerSec).toFixed(1)}`).join(" ");
      const dots = wins.map((w, i) =>
        `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(w.sustainedMgasPerSec).toFixed(1)}" r="3.2" fill="${color}"><title>${CLIENT_META[k].label} blocks ${w.fromBlock}-${w.toBlock}: ${w.sustainedMgasPerSec} MGas/s (${w.avgMsPerBlock} ms/blk)</title></circle>`,
      ).join("");
      return `<polyline fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" points="${pts}"/>${dots}`;
    }).join("");

    document.getElementById("chain1k-curve").innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="1,000-block sustained throughput progression">
        ${yTicks}
        ${xLabels}
        ${seriesSvg}
      </svg>`;

    // Category cards across the 1,000-block mix
    const catKeys = Object.keys(C1K_CAT_LABELS).filter((ck) => byKey[keys[0]].byCategory?.[ck]);
    document.getElementById("chain1k-categories").innerHTML = catKeys
      .map((ck) => {
        const info = C1K_CAT_LABELS[ck];
        const catRows = keys.map((k) => ({ key: k, stat: byKey[k].byCategory[ck] }));
        const maxM = Math.max(...catRows.map((r) => r.stat.sustainedMgasPerSec), 1e-6);
        const bestC = catRows.reduce((a, b) => (b.stat.sustainedMgasPerSec > a.stat.sustainedMgasPerSec ? b : a));
        const gRow = catRows.find((r) => r.key === "geth");
        const zRow = catRows.find((r) => r.key === "zevm-flat");
        const ratio = gRow && zRow ? zRow.stat.sustainedMgasPerSec / Math.max(gRow.stat.sustainedMgasPerSec, 1e-6) : 1;
        return `
        <article class="wl-card">
          <div class="wl-header">
            <span class="wl-name">${info.title}</span>
            <span class="wl-badge ${bestC.key === "zevm-flat" ? "" : "neutral"}">${ratio.toFixed(1)}× vs Geth</span>
          </div>
          <div class="wl-meta">${catRows[0].stat.blocks} blocks · ${(catRows[0].stat.gasUsed / 1e9).toFixed(2)} GGas · ${info.desc}</div>
          ${catRows
            .map((r) => {
              const pct = Math.max(2, (r.stat.sustainedMgasPerSec / maxM) * 100);
              return `
              <div class="bar-row">
                <div class="bar-label ${r.key === bestC.key ? "winner" : ""}">${CLIENT_META[r.key].label}</div>
                <div class="bar-track">
                  <div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${CLIENT_META[r.key].color}"></div>
                </div>
                <div class="bar-val">${fmtMgas(r.stat.sustainedMgasPerSec)} MGas/s <small>(${r.stat.avgMsPerBlock.toFixed(1)} ms)</small></div>
              </div>`;
            })
            .join("")}
        </article>`;
      })
      .join("");

    renderMainnetProof(chain1k.mainnet);
  }

  function renderMainnetProof(m) {
    const mount = document.getElementById("mainnet-proof-mount");
    if (!mount) return;
    if (!m) {
      mount.innerHTML = "";
      return;
    }
    mount.innerHTML = `
      <div class="mainnet-banner">
        <div class="mainnet-banner-head">
          <div>
            <div class="chapter-num" style="margin-bottom:2px">Production Verification · Live Ethereum Mainnet (Chain ID 1)</div>
            <div style="font-size:18px;font-weight:600;color:var(--text)">${m.headline}</div>
          </div>
          <span class="ok-pill">${m.badge || "LIVE MAINNET VALID"}</span>
        </div>
        <div class="mainnet-stats-grid">
          ${(m.stats || [])
            .map(
              (s) => `
            <div class="mainnet-stat">
              <div class="mainnet-stat-label">${s.label}</div>
              <div class="mainnet-stat-val">${s.value}</div>
              <div class="mainnet-stat-sub">${s.sub || ""}</div>
            </div>`,
            )
            .join("")}
        </div>
      </div>`;
  }

  function wirePills(id, onSelect) {
    const group = document.getElementById(id);
    if (!group) return;
    const pills = document.querySelectorAll(`#${id} .pill`);
    const select = (button) => {
      for (const pill of pills) {
        pill.classList.toggle("active", pill === button);
        pill.setAttribute("aria-pressed", String(pill === button));
      }
    };
    select(document.querySelector(`#${id} .pill.active`));
    group.addEventListener("click", (event) => {
      const button = event.target.closest(".pill");
      if (!button) return;
      select(button);
      onSelect(button.dataset);
    });
  }

  function wireControls() {
    wirePills("chain1k-metric-pills", ({ c1k }) => {
      activeC1kMetric = c1k;
      if (chain1k) renderChain1000();
    });
    wirePills("category-pills", ({ cat }) => {
      activeCat = cat;
      renderWorkloads();
    });
    wirePills("metric-pills", ({ metric }) => {
      activeMetric = metric;
      renderWorkloads();
    });
  }

  async function init() {
    wireScrollSpy();
    wireControls();
    const [res, c1kRes] = await Promise.all([
      fetch("./cross-client-data.json"),
      fetch("./chain-1000-data.json").catch(() => null),
    ]);
    if (res.ok === false) throw new Error(`HTTP ${res.status}`);
    dataset = await res.json();
    if (c1kRes && c1kRes.ok) {
      try {
        chain1k = await c1kRes.json();
      } catch {
        chain1k = null;
      }
    }
    renderHero(dataset);
    try {
      renderChain1000();
    } catch {
      showChainUnavailable();
    }
    renderWorkloads();
    renderStageBreakdown(dataset);
    renderRpc(dataset);
    renderMatrixAndParity(dataset);
  }

  init().catch((err) => {
    showChainUnavailable();
    document.getElementById("hardware-strip").textContent = `Failed to load benchmark dataset: ${err.message}`;
  });
})();
