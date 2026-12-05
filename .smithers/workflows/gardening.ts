import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const promptCheck = CiJob.make("gardening-prompt", {
  steps: [
    {
      name: "verify-prompt",
      run: "test -s .smithers/prompts/gardening.md && head -n 5 .smithers/prompts/gardening.md",
      timeoutSeconds: 60,
    },
    {
      name: "verify-manifest",
      run: "node -e 'const fs = require(\"node:fs\"); const m = JSON.parse(fs.readFileSync(\".smithers/factory.json\", \"utf8\")); if (m.apiVersion !== 1 || !Array.isArray(m.contributes?.triggers)) process.exit(1); console.log(\"triggers:\", m.contributes.triggers.length)'",
      timeoutSeconds: 60,
    },
  ],
})

const verifySuite = CiJob.make("verify-suite", {
  steps: [
    {
      name: "install-deps",
      run: "bun install --frozen-lockfile",
      timeoutSeconds: 180,
    },
    {
      name: "typecheck",
      run: "bun run typecheck",
      timeoutSeconds: 120,
    },
    {
      name: "tests",
      run: "bun test",
      timeoutSeconds: 180,
    },
    {
      name: "docs-parity-and-build",
      run: "bun run verify:docs && bun run check:versions -- --offline && bun run verify:state-root-parity -- --allow-empty && bun run build",
      timeoutSeconds: 180,
    },
  ],
})

export default Flow.make("gardening", {
  description:
    "Daily repository gardening for evmts/evm-client-benchmarks: prompt hygiene, typecheck, unit/property/CLI tests, docs & Spec-Is-Source checks, parity gate, and site-data build.",
  capabilities: ["sandbox:job"],
  modelInvocable: true,
  payload: {
    run: Schema.String,
    repo: Schema.String,
    sha: Schema.String,
    ref: Schema.String,
    event: Schema.String,
  },
  success: Schema.Struct({
    promptCheck: CiJob.Result,
    verifySuite: CiJob.Result,
  }),
  body: (target) =>
    Node.all({
      promptCheck: promptCheck.call(target),
      verifySuite: verifySuite.call(target),
    }),
})
