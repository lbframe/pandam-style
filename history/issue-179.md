# Issue #179: Clarify owner bridge directory permissions after a late startup refusal

State: OPEN. Labels: -. Opened 2026-12-05T20:55:36Z, closed -.

Follow-up to #155 and #11 from the bounded review. Frequency 1 × severity 2 = 2.

The review reproduced a late `EMFILE` refusal at the final open. In both the prior and fixed implementations, a checked existing runtime directory moved from `0500` to `0700` on the same inode before startup refused. A directory already at `0700` kept its mode. This is existing behavior.

Clarify in the owner bridge contract that placement refusals occur before mode repair and that later I/O failures can occur after repair. Keep the existing safety guarantees for directory identity and concurrent owners.

Evidence: [reviewed source](https://github.com/lbframe/pandam-style/blob/bebe9f29a417e5242194b7a5fbf271631af64cd8/packages/compiler/src/agent/bridge/runtime-dir.js#L186-L210) and [PR #155](https://github.com/lbframe/pandam-style/pull/155).
