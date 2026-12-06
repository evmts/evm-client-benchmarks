/**
 * Regression test for the stored-XSS path in the benchmark dashboard.
 *
 * `site/public/app.js` renders `cross-client-data.json` with `innerHTML`. That file
 * carries strings produced by third-party binaries (`web3_clientVersion`, workload
 * and RPC method names, CPU model). Before the SAFETY.md audit those strings were
 * interpolated unescaped, so a client reporting `<img src=x onerror=...>` as its
 * version would have executed script on the published dashboard.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const PAYLOAD = `<img src=x onerror="alert('xss')">`;

interface FakeElement {
  innerHTML: string;
  textContent: string;
}

async function renderDashboard(dataset: unknown): Promise<Map<string, FakeElement>> {
  const elements = new Map<string, FakeElement>();
  const makeElement = (id: string) => ({
    id,
    innerHTML: "",
    textContent: "",
    style: {} as Record<string, string>,
    dataset: {} as Record<string, string>,
    offsetTop: 0,
    classList: { toggle() {} },
    addEventListener() {},
    getAttribute: () => `#${id}`,
  });
  const document = {
    documentElement: { scrollTop: 0, scrollHeight: 1, clientHeight: 1 },
    getElementById(id: string) {
      let el = elements.get(id);
      if (!el) {
        el = makeElement(id);
        elements.set(id, el);
      }
      return el;
    },
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  const window = { scrollY: 0, addEventListener() {} };
  const fetch = async () => ({ json: async () => dataset });

  const source = readFileSync(resolve(ROOT, "site/public/app.js"), "utf8");
  new Function("document", "window", "fetch", source)(document, window, fetch);
  await new Promise((r) => setTimeout(r, 20));
  return elements;
}

function loadDataset(): any {
  return JSON.parse(readFileSync(resolve(ROOT, "site/public/cross-client-data.json"), "utf8"));
}

/** Append the payload to every third-party-controlled string the dashboard renders. */
function poison(data: any): void {
  const tag = (name: string) => (name === "warmup" ? name : `${name}${PAYLOAD}`);
  data.cpuModel = `${data.cpuModel}${PAYLOAD}`;
  data.storageMode = `${data.storageMode}${PAYLOAD}`;
  data.cpus = `${data.cpus}${PAYLOAD}`;
  data.rounds = `${data.rounds}${PAYLOAD}`;
  data.extraAccounts = `${data.extraAccounts}${PAYLOAD}`;
  data.extraHolders = `${data.extraHolders}${PAYLOAD}`;
  for (const run of [...data.runs, ...(data.stageProfile ? [data.stageProfile] : [])]) {
    run.clientVersion = `${run.clientVersion ?? ""}${PAYLOAD}`;
    for (const block of run.blocks ?? []) {
      block.name = tag(block.name);
      block.txCount = `${block.txCount}${PAYLOAD}`;
    }
    for (const method of Array.isArray(run.rpc) ? run.rpc : []) method.name = tag(method.name);
  }
  if (data.consensus) {
    data.consensus.headHash = `${PAYLOAD}${data.consensus.headHash}`;
    data.consensus.headStateRoot = `${data.consensus.headStateRoot}${PAYLOAD}`;
    data.consensus.validPayloads = `${data.consensus.validPayloads}${PAYLOAD}`;
    data.consensus.clientsVerified = `${data.consensus.clientsVerified}${PAYLOAD}`;
  }
  for (const w of data.parityWitnesses ?? []) {
    w.name = tag(w.name);
    w.stateRoot = `${w.stateRoot}${PAYLOAD}`;
    w.blockNumber = `${w.blockNumber}${PAYLOAD}`;
    w.txCount = `${w.txCount}${PAYLOAD}`;
    w.gasUsed = `${w.gasUsed}${PAYLOAD}`;
  }
}

const RENDER_TARGETS = [
  "hardware-strip",
  "kpi-grid",
  "client-legend",
  "workload-grid",
  "stage-chart",
  "rpc-grid",
  "matrix-table",
  "parity-table",
];

describe("dashboard HTML escaping (site/public/app.js)", () => {
  test("renders the committed dataset into every target without error", async () => {
    const elements = await renderDashboard(loadDataset());
    expect(elements.get("hardware-strip")!.textContent).toBe("");
    for (const id of RENDER_TARGETS) {
      expect(elements.get(id)?.innerHTML.length ?? 0, id).toBeGreaterThan(0);
    }
  });

  test("third-party strings are escaped in every innerHTML sink", async () => {
    const data = loadDataset();
    poison(data);
    const elements = await renderDashboard(data);
    expect(elements.get("hardware-strip")!.textContent).toBe("");

    let escapedSinks = 0;
    for (const id of RENDER_TARGETS) {
      const html = elements.get(id)!.innerHTML;
      expect(html, `${id} contains raw markup from the dataset`).not.toContain("<img");
      expect(html, `${id} contains a raw attribute breakout`).not.toContain(`onerror="alert`);
      if (html.includes("&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;")) escapedSinks++;
    }
    // hardware strip, KPI cards, legend, workloads, stage chart, RPC grid, matrix, parity table
    expect(escapedSinks).toBe(RENDER_TARGETS.length);
  });

  test("the only tags emitted are the template's own", async () => {
    const data = loadDataset();
    poison(data);
    const elements = await renderDashboard(data);
    const allowed = new Set(["span", "strong", "div", "article", "small", "thead", "tbody", "tr", "th", "td", "p"]);
    for (const id of RENDER_TARGETS) {
      for (const match of elements.get(id)!.innerHTML.matchAll(/<\/?([a-zA-Z][\w-]*)/g)) {
        expect(allowed.has(match[1]!.toLowerCase()), `${id} emitted <${match[1]}>`).toBe(true);
      }
    }
  });
});
