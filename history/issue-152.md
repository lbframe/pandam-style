# Issue #152: [CE follow-up] Strip comments from published compiler bundles to cut V8 source memory

State: CLOSED. Labels: -. Opened 2026-10-22T08:32:58Z, closed 2026-10-22T09:19:54Z.

Parent epic: #39. Related: #130 (fix B: one non-Latin-1 character forced the bundle source into UTF-16), #150, #76.

**Finding (AG #144 A/B, 20 alternating fresh processes).**
- Adding 17.5 KB to `lib/index.mjs` costs about +2 MB of peak RSS when the module is merely imported, with no session.
- Padding main's bundle with the same amount of comments reproduces the effect.
- The bundles (about 900 KB each for `index.mjs` and `cli.mjs`) are retained as V8 source strings. Every KB of comments is therefore paid in memory by every session, and that cost is amplified by heap sizing.

**Scope.**
- Strip comments, but not license headers, from the published `lib/*.mjs` bundles at build time, using the existing rollup pipeline.
- Keep line structure if feasible, so stack traces stay meaningful. Otherwise ship source maps.
- Prove:
  - byte-identical generated outputs (golden);
  - unchanged behaviour (full suite, `verify-pms`);
  - the bundle size delta;
  - the import and session RSS delta, locally (A/B) and with the CE-00.3 gate on the perf host.
- Check the AG reachability test (`packages/compiler/reachability.v1.json`), AgentDoc pins and any tooling that reads `lib/` text.
