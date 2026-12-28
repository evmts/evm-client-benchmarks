# `research/` — Existing Full-Client Benchmarks & Fairness Controversies

This directory stores the Phase-0 controversy ledger produced by [`smithers/research-controversies.flow.tsx`](../smithers/research-controversies.flow.tsx).
Before modifying any harness or adding a new benchmark track, refresh [`research/controversies.md`](./controversies.md) to ensure every known fairness dispute in the Ethereum client ecosystem is documented and paired with an explicit harness countermeasure (verified via `bun run verify:docs`).

Document at least five disputes. In each numbered item, put `*Controversy:*` before
`*Countermeasure:*` and write the rule on the same line as its label. The shared
prompt's `**Our Harness Countermeasure:**` label also works. Extra rules under one
dispute cannot fill an empty or missing rule under another.
