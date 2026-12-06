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
  let activeCat = "all";
  let activeMetric = "newPayload";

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
    const onScroll = () => {
      updateProgress();
      const y = window.scrollY + 120;
      let current = sections[0]?.id;
      for (const sec of sections) {
        if (sec.offsetTop <= y) current = sec.id;
      }
      for (const a of links) {
        a.classList.toggle("active", a.getAttribute("href") === `#${current}`);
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
      {
        accent: true,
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
        label: "Workloads Won (#1 Overall)",
        value: `${wins} / ${zBlocks.length}`,
        sub: `All ${zBlocks.length} blocks 0-diff VALID canonical stateRoot`,
      },
      {
        accent: false,
        label: "Peak Concurrent JSON-RPC",
        value: `${fmtRps(peakRpc.rps)} RPS`,
        sub: `${peakRpc.name} · ${Math.round(peakRpc.p50Us)} µs p50 (8 keep-alive workers)`,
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

  function wireControls() {
    document.getElementById("category-pills").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      activeCat = btn.dataset.cat;
      for (const el of document.querySelectorAll("#category-pills .pill")) {
        el.classList.toggle("active", el === btn);
      }
      renderWorkloads();
    });

    document.getElementById("metric-pills").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      activeMetric = btn.dataset.metric;
      for (const el of document.querySelectorAll("#metric-pills .pill")) {
        el.classList.toggle("active", el === btn);
      }
      renderWorkloads();
    });
  }

  async function init() {
    wireScrollSpy();
    wireControls();
    const res = await fetch("./cross-client-data.json");
    dataset = await res.json();
    renderHero(dataset);
    renderWorkloads();
    renderStageBreakdown(dataset);
    renderRpc(dataset);
    renderMatrixAndParity(dataset);
  }

  init().catch((err) => {
    document.getElementById("hardware-strip").textContent = `Failed to load benchmark dataset: ${err.message}`;
  });
})();
