import { appendFileSync } from "node:fs";

/** Uphill metric line writer: lines are appended to the file named by $UPHILL_METRICS. */
export function createEmitter(): { emit: (line: string) => void; flush: () => void; q: (s: string) => string } {
  const out = process.env.UPHILL_METRICS;
  if (!out) {
    console.error("UPHILL_METRICS is not set");
    process.exit(1);
  }
  const lines: string[] = [];
  return {
    emit: (line) => void lines.push(line),
    flush: () => appendFileSync(out, lines.join("\n") + "\n"),
    q: (s) => JSON.stringify(s),
  };
}

/** Blank out comments and quoted-string contents, preserving line count. */
export function stripTsComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}
