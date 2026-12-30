# Agent contract: extend the design system

## Objective

Add one missing word to the design system, by request. Two roles take part. The
agent that writes pages asks, and holds `consult`. The design-system agent
decides, and edits the definition. One agent can have both roles when the task
authorizes the change of the design system. Never invent the word in a page.

## Ask for a word

Send `extend.request` for the current revision. Put the input in a file:

```json input:extend.request
{
  "rev": {
    "projectId": "<from check>",
    "sessionId": "<from check>",
    "revisionId": 1
  },
  "request": {
    "intent": "Mark a failed transfer.",
    "missingConcept": "A color for a failure.",
    "affectedUsages": ["src/transfer.js"],
    "alternatives": ["colors.text.primary does not mean a failure."],
    "gapType": "missing-vocabulary",
    "proposal": {
      "target": { "token": "colors.failure" },
      "summary": "Add a public color for a failure."
    },
    "expectedVerification": ["Compile src/transfer.js."]
  }
}
```

```sh
node_modules/.bin/pandamstyle-agent extend.request --input -
```

Paths and descriptions are caller claims. The operation reads the current
consumer vocabulary, including whether the proposed address exists or its
required parent is available. Private addresses have the same treatment as
unknown addresses. The result has a `requestDigest` and a decision with
`status: "ready"`, or `status: "unresolved"` and a reason.

Keep the original request, its digest and the `rev` together when you hand it to
the design-system agent. Request text and digests confer no authority. After a
revision change, repeat `extend.request` with the new `rev`.

## Answer a request

This needs a Vite or Rsbuild development server whose configuration grants
`simulate`, `mutate-sources` and `extend-design-system`. Without it, report the
request: the project edits its definition itself. Go on with the same `rev`,
request and digest:

1. Send `extend.propose` with `unresolvedReason: null` to propose the word, or
   with a reason to leave the request open. The compiler rechecks the request. A
   `proposed` result has `verification: "pending"` and a `proposalDigest`.
2. Write the edit of the definition file yourself: ranges of the current text in
   UTF-16 units, with its SHA-256. The compiler invents no name and no value.
3. Send it with `extend.check`. Nothing is written. Read `verdict`,
   `diagnostics`, and `page`, which states each removed, changed and added entry
   of the public vocabulary with the sites that use it. A removal that breaks a
   page has no `checkId`. The check can accept a global rule or a reset
   that the edit adds beside the requested token, and `page` lists only the token.
4. Send the `checkId` with `extend.apply`. Read `state`, `verdict` and
   `publication`, and follow `next`.

```sh
node_modules/.bin/pandamstyle-agent extend.propose --input -
node_modules/.bin/pandamstyle-agent extend.check --input -
node_modules/.bin/pandamstyle-agent extend.apply --rev session \
  --input '{"checkId":"<from extend.check>"}'
```

The accepted form of a definition, every field and every reason are in the
[reference](reference/compiler-api.md#extending-the-design-system).

## Use the word

The agent that asked reads the outcome with its digest:

```sh
node_modules/.bin/pandamstyle-agent extend.result \
  --input '{"requestDigest":"<from extend.request>"}'
```

With `status: "applied"`, read the vocabulary again and use the new word. With
`status: "stale"`, the definition or the sources changed first: send
`extend.request` again. With `status: "unresolved"`, report the reason and its
alternatives.
