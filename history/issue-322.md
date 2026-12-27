# Issue #322: AG-02.4 · Follow-ups from the review of T09 after a late delivery (#286)

State: OPEN. Labels: -. Opened 2026-12-25T13:50:04Z, closed -.

Follow-ups from the independent review of #286 at `044b6bb1bf7c8948915d3f934bb57cfbc843190d` (verdict: approve, no blocking finding). The product defect found by that review has its own issue. Refs #16.

- [ ] **The restart path can hide an intermittent product failure.** With a product that skips its input re-read before commit for the first two races, T09 still passes on attempt 3. Print the number of missed attempts on PASS, lower the cap, and record the time between the external write and the commit.
- [ ] **Test gaps.** Removing the check on the external admission's owner and file survives the repository test. `sourceWatcherObservation({afterRejection})`, `currentSourceTransform`, the cold restart and the observer's session filter are covered only by the browser run.
- [ ] **Some valid-looking event orders fail at once instead of retrying:** a watcher revision, then the rejection, then the external admission; a validation-stale rejection after a late commit; a no-op revision prepared before the late write. None was seen in a real run.

