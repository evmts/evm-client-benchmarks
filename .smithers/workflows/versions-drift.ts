import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const liveVersionsDrift = CiJob.make("live-versions-drift", {
  steps: [
    {
      name: "install-deps",
      run: "bun install --frozen-lockfile",
      timeoutSeconds: 180,
    },
    {
      name: "offline-registry-check",
      run: "bun run check:versions -- --offline",
      timeoutSeconds: 60,
    },
    {
      name: "live-release-drift-check",
      run: "bun run check:versions -- --live --json",
      timeoutSeconds: 180,
    },
  ],
})

const parityAndInvariants = CiJob.make("parity-and-invariants", {
  steps: [
    {
      name: "install-deps",
      run: "bun install --frozen-lockfile",
      timeoutSeconds: 180,
    },
    {
      name: "zero-diff-parity-tests",
      run: "bun test tests/schema-parity.test.ts tests/stats-invariants.test.ts && bun run verify:state-root-parity -- --allow-empty",
      timeoutSeconds: 180,
    },
  ],
})

export default Flow.make("versions-drift", {
  description:
    "Daily upstream client & harness release drift check (bun run check:versions -- --live --json) and 0-diff state-root parity verification for evmts/evm-client-benchmarks.",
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
    liveVersionsDrift: CiJob.Result,
    parityAndInvariants: CiJob.Result,
  }),
  body: (target) =>
    Node.all({
      liveVersionsDrift: liveVersionsDrift.call(target),
      parityAndInvariants: parityAndInvariants.call(target),
    }),
})
