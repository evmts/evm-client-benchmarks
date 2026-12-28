#!/usr/bin/env bun
/**
 * Documentation, Spec-Is-Source, Prompt Placeholder & Controversy Ledger Gate.
 *
 * Usage:
 *   bun scripts/verify-docs.ts [--help]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIENT_TARGETS, renderClientChampionPrompt } from "../smithers/client-benchmarks.flow.tsx";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`verify-docs — Validate Markdown links, folder specs, controversy ledger, and prompt rendering

Usage:
  bun scripts/verify-docs.ts [options]

Options:
  -h, --help    Show this help message`);
  process.exit(0);
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const errors: string[] = [];

function collectMarkdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (
      entry === "node_modules" ||
      entry === ".git" ||
      entry === ".jj" ||
      entry === ".smithers" ||
      entry === ".lake" ||
      entry === ".uphill"
    ) {
      continue;
    }
    const full = resolve(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectMarkdownFiles(full));
    } else if (entry.endsWith(".md")) {
      out.push(full);
    }
  }
  return out;
}

// 1. Every documented repository directory must carry spec.md (Spec-Is-Source rule)
const requiredSpecDirs = [".", "clients", "formal", "harnesses", "prompts", "research", "results", "site", "smithers", "verify/smt"];
for (const dir of requiredSpecDirs) {
  const specPath = resolve(ROOT, dir, "spec.md");
  if (!existsSync(specPath)) {
    errors.push(`Missing required spec.md in folder "${dir}"`);
  }
}

// 2. Validate every local relative Markdown link
const mdFiles = collectMarkdownFiles(ROOT);
const LINK_RE = /\[[^\]]+\]\(([^)]+)\)/g;

for (const file of mdFiles) {
  const content = readFileSync(file, "utf8");
  for (const match of content.matchAll(LINK_RE)) {
    const rawTarget = match[1]?.trim() ?? "";
    if (
      rawTarget.length === 0 ||
      rawTarget.startsWith("http://") ||
      rawTarget.startsWith("https://") ||
      rawTarget.startsWith("mailto:") ||
      rawTarget.startsWith("#")
    ) {
      continue;
    }
    const [targetPath] = rawTarget.split("#");
    if (!targetPath) continue;
    const resolved = resolve(dirname(file), targetPath);
    if (!existsSync(resolved)) {
      errors.push(`Broken local link in ${file.slice(ROOT.length + 1)}: "${rawTarget}"`);
    }
  }
}

// 3. Validate research/controversies.md pairs every Controversy with a Countermeasure
const ledgerPath = resolve(ROOT, "research/controversies.md");
if (!existsSync(ledgerPath)) {
  errors.push("Missing Phase-0 research/controversies.md ledger");
} else {
  const ledger = readFileSync(ledgerPath, "utf8");
  const entries = ledger.split(/\*{1,2}Controversy:\*{1,2}/i).slice(1);
  if (entries.length < 5) {
    errors.push(`Expected >= 5 documented fairness controversies, found ${entries.length}`);
  }
  for (const [index, entry] of entries.entries()) {
    // Stop at the next numbered item or heading, even before its controversy label.
    const body = entry.split(/^[ \t]*(?:\d+\.|#{1,6})[ \t]+/m, 1)[0] ?? "";
    if (!/\*{1,2}(?:Our Harness )?Countermeasure:\*{1,2}[ \t]+\S/i.test(body)) {
      errors.push(`research/controversies.md: controversy ${index + 1} needs a nonempty countermeasure`);
    }
  }
}

// 4. Verify renderClientChampionPrompt interpolates every target with zero stray {{...}} tokens
for (const target of CLIENT_TARGETS) {
  try {
    const rendered = renderClientChampionPrompt(target);
    if (!rendered.includes(`at least ${target.minConfigs} meaningful configurations`)) {
      errors.push(`Rendered prompt for ${target.id} did not interpolate minConfigs=${target.minConfigs}`);
    }
    if (/\{\{[A-Z0-9_]+\}\}/.test(rendered)) {
      errors.push(`Rendered prompt for ${target.id} still contains unreplaced placeholders`);
    }
  } catch (err) {
    errors.push(`Failed rendering prompt for ${target.id}: ${String(err)}`);
  }
}

// 5. Reject legacy hyperledger/besu URL drift
for (const file of [...mdFiles, resolve(ROOT, "smithers/client-benchmarks.flow.tsx"), resolve(ROOT, "clients/versions.json")]) {
  const content = readFileSync(file, "utf8");
  if (content.includes("github.com/hyperledger/besu")) {
    errors.push(`Stale redirect URL "github.com/hyperledger/besu" found in ${file.slice(ROOT.length + 1)} (use github.com/besu-eth/besu)`);
  }
}

if (errors.length > 0) {
  console.error(`verify-docs FAILED (${errors.length} issue(s)):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `verify-docs OK: checked ${mdFiles.length} Markdown files, ${requiredSpecDirs.length} folder specs, controversy ledger, and ${CLIENT_TARGETS.length} champion prompts.`,
);
