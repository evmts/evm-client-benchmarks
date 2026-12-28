import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test("the metric group reports exactly one selection before and after a change", () => {
  const states = new Map<string, string>();
  const pills = ["newPayload", "latency"].map((metric) => ({
    dataset: { metric },
    classList: { toggle() {} },
    setAttribute(name: string, value: string) {
      if (name === "aria-pressed") states.set(metric, value);
    },
  }));
  let click: (event: unknown) => void = () => {};
  const group = {
    addEventListener(name: string, handler: typeof click) {
      if (name === "click") click = handler;
    },
  };
  const document = {
    documentElement: { scrollTop: 0, scrollHeight: 1, clientHeight: 1 },
    getElementById: (id: string) => (id === "metric-pills" ? group : null),
    querySelectorAll: (selector: string) => selector === "#metric-pills .pill" ? pills : [],
    querySelector: (selector: string) => selector === "#metric-pills .pill.active" ? pills[0] : null,
  };
  const source = readFileSync(resolve(import.meta.dir, "../site/public/app.js"), "utf8");
  const window = { scrollY: 0, addEventListener() {} };
  new Function("document", "window", "fetch", source)(document, window, () => new Promise(() => {}));
  expect(Object.fromEntries(states)).toEqual({ newPayload: "true", latency: "false" });
  click({ target: { closest: () => pills[1] } });
  expect(Object.fromEntries(states)).toEqual({ newPayload: "false", latency: "true" });
});

const site = (file: string) => readFileSync(resolve(import.meta.dir, "../site/public", file), "utf8");

async function leaderboard(chain: unknown, fail = false) {
  let click!: (event: unknown) => void;
  const makeElement = () => ({
    textContent: "", innerHTML: "", hidden: false, style: {}, dataset: {},
    classList: { toggle() {} },
    addEventListener(_: string, _handler: typeof click) {},
  });
  const elements = new Map<string, ReturnType<typeof makeElement>>();
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id)!;
  };
  const document = {
    documentElement: { scrollTop: 0, scrollHeight: 1, clientHeight: 1 },
    getElementById: get, querySelectorAll: () => [], querySelector: () => null,
  };
  const fetch = async (path: string) => {
    if (fail) throw new Error("offline");
    const data = path.includes("1000") ? chain : JSON.parse(site("cross-client-data.json"));
    return { ok: !!data, status: data ? 200 : 404, json: async () => data };
  };
  const group = get("chain1k-metric-pills");
  group.addEventListener = (_, handler) => { click = handler; };
  new Function("document", "window", "fetch", site("app.js"))(document, { scrollY: 0, addEventListener() {} }, fetch);
  await Bun.sleep(0);
  return { get, rss: () => click({ target: { closest: () => ({ dataset: { c1k: "rss" } }) } }) };
}

test("checkpoint evidence stays accurate when switching to RSS", async () => {
  for (const [count, expected] of [
    ["5/5", "0-DIFF · 4/4 CLIENTS · 20/20"],
    ["4/5", "UNVERIFIED · 3/4 CLIENTS · 19/20"],
    [undefined, "UNVERIFIED · 3/4 CLIENTS · 15/20"],
    ["4/4", "UNVERIFIED · 3/4 CLIENTS · 15/20"],
  ] as const) {
    const chain = JSON.parse(site("chain-1000-data.json"));
    chain.clients[0].consensus.zeroDiffCheckpoints = count;
    const { get, rss } = await leaderboard(chain);
    const badge = get("chain1k-parity-badge");
    expect(badge.textContent).toContain(expected);
    rss();
    expect(get("chain1k-bar-title").textContent).toContain("RSS");
    expect(badge.textContent).toContain(expected);
  }
});

test("an absent client cannot count as full parity", async () => {
  const chain = JSON.parse(site("chain-1000-data.json"));
  chain.clients.pop();
  const { get } = await leaderboard(chain);
  expect(get("chain1k-parity-badge").textContent).toContain("UNVERIFIED · 3/4 CLIENTS");
});

test("pending and unavailable chapters never claim verification", async () => {
  const html = site("index.html");
  expect(html).toContain('href="#chain-1000"');
  expect(html).toMatch(/<section id="chain-1000"[^>]*>[\s\S]*?id="chain-1000-status"[\s\S]*?id="chain-1000-results"/);
  expect(html).toMatch(/id="chain1k-parity-badge"[^>]*>PENDING/);
  for (const fail of [false, true]) {
    const { get } = await leaderboard(null, fail);
    expect(get("chain-1000").style).not.toHaveProperty("display", "none");
    expect(get("chain-1000-status").textContent).toMatch(/unavailable/i);
    expect(get("chain-1000-results").hidden).toBe(true);
    if (!fail) expect(get("workload-grid").innerHTML).toContain("bar-row");
  }
});
