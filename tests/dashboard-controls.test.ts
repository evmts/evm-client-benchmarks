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
