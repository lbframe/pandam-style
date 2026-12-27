# Issue #387: [AG-08.1 follow-up] Vite does not serve a save that follows another write by a few milliseconds, and an untested grant check

State: OPEN. Labels: -. Opened 2026-12-26T07:39:29Z, closed -.

Two points from the independent review of #381 (#26). None blocked the merge: score = frequency × severity, and a point blocks from 5.

| Score | Point | How to see it |
| --- | --- | --- |
| 1 × 4 | Vite: a save of the definition a few milliseconds after another write stays on disk but is not served. It is older than #381. | With a Vite development server whose definition `d.mjs` holds a used color `#222222`, in the project root: `cp d.mjs t; sed -i s/222222/333333/ t; mv t d.mjs; sleep .02; sed s/333333/444444/ d.mjs > u; cat u > d.mjs`. After 4 s, `/__pandamstyle.css` still has the middle value. A Node script of the same steps gave this 3 times of 3. `packages/vite/src/index.js:536` |
| 1 × 2 | No test fails without the second grant check of `extend.apply`. | `sed -i "s/name === 'extend.apply' ? \['extend-design-system'\] : \[\]/[]/" packages/compiler/src/agent/repair/apply.js`, then build: the 32 tests of `extend-apply-operation-test.js` stay green. |

**Done when** the last save is the one that is served, and the mutation is rejected.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

