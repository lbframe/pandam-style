# Issue #150: [CE follow-up] Own a private Babel traverse instance so the compiler can bound its NodePath cache

State: CLOSED. Labels: -. Opened 2026-10-22T07:55:50Z, closed 2026-10-22T14:12:57Z.

Parent epic: #39. Related: #130 (fix E withdrawn), #76 (CE-12.3).

**Finding (CE-02.1 memory investigation).** CE-02.1 itself retains only about 0.4 MB at the peak of a c10000 session. The session-peak growth seen on the perf host (+35 MB c10000 session minimum, now 2.7 MB under the limit) instead tracks Babel's shared NodePath cache table:
- the table holds 2.1–4.3 MB, and its capacity depends on GC timing;
- V8 then sizes the heap at about 4× live, which turns those few MB into tens of MB of RSS.

With the cache neutralised, CE-02.1's local gap on the minimum disappears (−2 MB). Fix E in #130 showed both sides of the lever:
- the gain: about −6 MB RSS on c1000 and −11% c10000 full CPU;
- why it was withdrawn: `@babel/traverse`'s cache is a module singleton shared with every other Babel user in the process, so clearing it broke re-entrant compilations. A regression test now covers this (`babel-path-cache-test.js`).

**Proposal (a spike first, then a decision).** Run the compiler's two Babel passes on a traverse instance the compiler alone owns, then bound or clear that private cache after each file. Candidates:
- bundle a private copy of `@babel/traverse` and its cache;
- isolate the module instance.

The spike measures:
- correctness: the re-entrancy tests stay green, golden outputs stay byte-identical;
- bundle size;
- import heap;
- c1000/c10000 retained heap, peak RSS and CPU against main;
- the dependency and licensing implications of a duplicated Babel.

**Decision rule.** Adopt it if it recovers at least 5 MB RSS on the session cells with no correctness or byte change, and if the dependency cost is acceptable. Otherwise record the result here and leave it to CE-12.3.
