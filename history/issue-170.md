# Issue #170: AG-02.1 residual: failed close of a replaced standalone owner keeps its output lease

State: OPEN. Labels: -. Opened 2026-12-05T06:13:12Z, closed -.

Follow-up from the round 2 review of #164 (F1, frequency 1 × severity 7 = 7, below the project threshold of 8).

When closing the replaced standalone owner fails (injected through the lease's `net.Server#close`), both replacement paths keep the old output lease held, even after a later replacement succeeds. Today only process teardown releases it.

Expected behaviour: a failed cleanup can be retried, so a later replacement or close releases the lease. Only the injected `net.Server#close` failure was exercised; other close failures are unverified.

Source: `packages/compiler/src/agent/workspace.js:183` at `d1711189`.
