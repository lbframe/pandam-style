# Issue #143: [CE follow-up] next-qualification reads computed styles before the page's elements exist (flaky under load)

State: CLOSED. Labels: -. Opened 2026-10-22T04:33:01Z, closed 2026-10-22T09:14:03Z.

Parent epic: #39.

**Symptom.** During a wave of concurrent CI jobs on the self-hosted runner (2026-10-22, about 04:05–04:17 UTC), the \`next-qualification\` step of \`verify-pms.sh\` failed on three unrelated PRs, one of them docs-only (#136, #137, #138). Error:

\`\`\`
TypeError: Failed to execute 'getComputedStyle' on 'Window': parameter 1 is not of type 'Element'.
  at styles (tools/pms/qualify-next.mjs:1455)
  at qualifyRuntime (tools/pms/qualify-next.mjs:1173)
\`\`\`

AG also saw node22 T10/T11 fail in the same wave, while node24 and node26 passed.

**Cause.** \`styles()\` calls \`getComputedStyle(document.querySelector('#server-style' | '#client-style'))\` straight after \`page.goto(...)\`, without waiting for those elements. On a loaded host, the dev server can still be serving an intermediate page, so the element is null. This is a harness race, not a product failure. The related Vite pilot HMR timeout on #136 may belong to the same family.

**Scope.**
- Wait for the qualified elements before reading styles, using \`page.waitForSelector\` with a bounded timeout.
- If an element is still missing, fail with an explicit message that includes the page URL, status and a short body excerpt, rather than a TypeError.
- Audit the other \`page.evaluate\` reads in \`qualify-next.mjs\`, the Rsbuild and Vite pilot qualifications, and the semantic oracle for the same pattern.
- Don't loosen any assertion on the values themselves.
