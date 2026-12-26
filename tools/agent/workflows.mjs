/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const FILE_EFFECTS = ['writes-sources', 'writes-audit', 'writes-generated'];

const step = (operation, grants, effects, purpose) => ({
  operation,
  grants,
  effects,
  purpose,
});
const attach = step(
  'session.attach',
  ['consult', 'manage-session'],
  [
    'reads-owner-descriptors',
    'session-state:binds-client',
    'session-lifecycle:closes-session',
    'session-lifecycle:releases-output-lease',
  ],
  'Binds the development server that owns the project. manage-session is needed only to replace a standalone owner.',
);
const check = (purpose) =>
  step(
    'check',
    ['consult'],
    ['reads-sources', 'computes', 'session-state:records-validation-verdict'],
    purpose,
  );

/**
 * The workflows (AG-11.1, AG-11.2), each described once. `sequence` repeats
 * the grants and the effects of the registry, so that a reader sees the whole
 * authority of a workflow. `verifyWorkflows` refuses any difference.
 */
export const WORKFLOWS = [
  {
    name: 'installation',
    guide: 'docs/agent-install.md',
    inputs: ['host', 'mode', 'planId', 'planDigest', 'scope'],
    prerequisites: [
      'A Vite build on Linux, with the exact packages in package.json, package-lock.json and node_modules.',
      'An existing design.pandamstyle.config.mjs, src/pandamstyle directory and build script.',
    ],
    sequence: [
      step(
        'discover',
        ['consult'],
        [
          'reads-sources',
          'reads-generated',
          'computes',
          'reads-owner-descriptors',
        ],
        'States the hosts, versions and configuration files, without loading any.',
      ),
      step(
        'install.plan',
        ['consult'],
        ['reads-sources', 'computes'],
        'Names the missing prerequisite, or the file to create.',
      ),
      step(
        'install.apply',
        ['mutate-sources'],
        ['reads-sources', 'computes', 'writes-sources'],
        'Creates the file of the reviewed plan. It replaces nothing.',
      ),
    ],
    writes: ['vite.config.mjs', 'The staging file that the plan names'],
    success: [
      'install.plan answers integrated.',
      'The build that the project declares, run by the agent under its own authorization, publishes the artifacts.',
    ],
    failures: [
      {
        when: 'unconfigured, or unsupported-capability',
        recovery: 'Report the reason. Provide the prerequisite only if asked.',
      },
      {
        when: 'plan-stale, staging-occupied or staging-changed',
        recovery: 'Inspect the files, then plan again.',
      },
      {
        when: 'interrupted',
        recovery:
          'Send the same request again, or plan again. The configuration is absent or complete.',
      },
    ],
  },
  {
    name: 'audit',
    guide: 'docs/agent-audit.md',
    inputs: ['rev', 'steps', 'expectedGenerationId'],
    prerequisites: [
      'A development server or an authorized standalone session.',
    ],
    sequence: [
      step(
        'audit.plan',
        ['consult'],
        [
          'reads-sources',
          'reads-owner-descriptors',
          'reads-registry',
          'computes',
        ],
        'States the owners and the steps, and connects to none.',
      ),
      attach,
      check('Records the verdict. An invalid revision can be audited too.'),
      step(
        'audit.compute',
        ['consult'],
        ['computes'],
        'Gives the coverage, and an unknown entry for each file that was not analysed.',
      ),
      step(
        'audit.read.evidence',
        ['consult'],
        ['reads-generated', 'computes'],
        'States each stored audit report.',
      ),
      step(
        'audit.materialize',
        ['materialize-audit'],
        ['computes', 'writes-audit'],
        'Optional. Writes the report of a valid revision.',
      ),
    ],
    writes: ['The audit directory, by audit.materialize only'],
    success: ['audit.compute answers for the revision that check named.'],
    failures: [
      {
        when: 'An invalid revision',
        recovery:
          'Read the unknown entries and the limitations. audit.materialize needs a valid revision.',
      },
      {
        when: 'unsupportedSteps, or unsupported-capability',
        recovery: 'Report the step as not done.',
      },
      {
        when: 'stale-revision',
        recovery: 'Read session.status, then start again from check.',
      },
    ],
  },
  {
    name: 'migration',
    guide: 'docs/agent-migration.md',
    inputs: ['rev', 'fromVersion', 'toVersion', 'scope', 'changes', 'gaps'],
    prerequisites: [
      'A Vite or Rsbuild development server whose agent.grants hold simulate and mutate-sources.',
      'Edits and gaps written by the agent, on files inside the source roots.',
      'That server runs on Node 22.15 or later in the 22.x line, on 24.x or on 26.x. On another version migration.plan is unsupported: edit the files yourself and check them.',
    ],
    sequence: [
      attach,
      check('Gives the revision and the baseline diagnostics.'),
      step(
        'migration.plan',
        ['simulate'],
        [
          'computes',
          'reads-sources',
          'candidate-state:creates-candidate',
          'candidate-state:runs-candidate-worker',
          'candidate-state:records-candidate-result',
          'candidate-state:stops-candidate-worker',
          'candidate-state:discards-candidate',
          'candidate-state:stores-proposal',
        ],
        'Checks one batch and keeps it only when it is valid.',
      ),
      step(
        'migration.apply',
        ['mutate-sources'],
        [
          'reads-sources',
          'writes-sources',
          'session-state:advances-revision',
          'session-state:revokes-publication-tickets',
        ],
        'Writes the files of the plan, once.',
      ),
      step(
        'checks.run',
        ['run-checks'],
        ['reads-sources', 'reads-generated', 'executes-check'],
        'Optional. Runs a check that the project declares, on the new revision.',
      ),
    ],
    writes: ['The files that the plan edits, inside the scope of the request'],
    success: [
      'migration.apply answers success: the new revision is valid and published.',
      'The verdict pass of a declared check, for the kind of that check.',
    ],
    failures: [
      {
        when: 'candidate-invalid',
        recovery: 'Correct the edits from the diagnostics, then plan again.',
      },
      {
        when: 'plan-stale, base-diverged or conflict',
        recovery:
          'Read the files again. The edits of other programs stayed. Plan again.',
      },
      {
        when: 'interrupted or recovery-required',
        recovery:
          'Review each file by its state. A repeated request writes nothing. Plan a new batch for the rest.',
      },
      {
        when: 'A declaration that the vocabulary cannot express',
        recovery:
          'Keep the file in its old styling and give the gap with a short reason. extend.request asks for a new word.',
      },
    ],
  },
  {
    name: 'measurement',
    guide: 'docs/agent-benchmark.md',
    inputs: ['rev', 'metrics'],
    prerequisites: [
      'An owner that stays open: each value comes from its memory.',
    ],
    sequence: [
      attach,
      check('Records the diagnostics that are counted.'),
      step(
        'measurement.collect',
        ['consult'],
        ['reads-registry', 'computes'],
        'Collect once before a change and once after it, and compare the values by name.',
      ),
    ],
    writes: [],
    success: ['Each value is measured, or unmeasured with a reason.'],
    failures: [
      {
        when: 'unmeasured',
        recovery: 'Report the reason. Do not replace the value.',
      },
      {
        when: 'stale-revision',
        recovery: 'Read the current revision and collect again.',
      },
    ],
  },
  {
    name: 'composition',
    guide: 'docs/agent-use.md',
    inputs: ['rev', 'task', 'level', 'budget', 'text', 'filter', 'entity'],
    prerequisites: [
      'A development server of a qualified host, with a valid project.',
    ],
    sequence: [
      attach,
      check('Validates the revision before and after each edit of a page.'),
      step(
        'context',
        ['consult'],
        ['reads-registry', 'computes'],
        'Gives the vocabulary that matches the task, within a byte budget.',
      ),
      step(
        'query',
        ['consult'],
        ['reads-registry', 'computes'],
        'Optional. Lists public entries by text, kind or property.',
      ),
      step(
        'describe',
        ['consult'],
        ['reads-registry'],
        'Optional. Gives the whole record of one entry.',
      ),
    ],
    writes: [],
    success: [
      'check answers success for the revision that holds the edit. You write the page yourself.',
      'The build of the project passes.',
    ],
    failures: [
      {
        when: 'validation-errors',
        recovery: 'Follow the workflow repair for each diagnostic.',
      },
      {
        when: 'The vocabulary has no word for the intent',
        recovery: 'Follow the workflow extension, or report the gap.',
      },
      {
        when: 'owner-absent',
        recovery:
          'Start the development command. It stops when the project has an error: check it with a standalone owner.',
      },
    ],
  },
  {
    name: 'repair',
    guide: 'docs/agent-repair.md',
    inputs: [
      'rev',
      'diagnostics',
      'selection',
      'changeHash',
      'proposalId',
      'scope',
    ],
    prerequisites: [
      'repair.simulate and repair.apply need a Vite or Rsbuild development server that grants simulate and mutate-sources.',
      'That server runs on Node 22.15 or later in the 22.x line, on 24.x or on 26.x. On another version repair.simulate is unsupported.',
      'Without them, edit the page yourself and check it.',
    ],
    sequence: [
      attach,
      check('Gives the diagnostics and their indexes.'),
      step(
        'repair.propose',
        ['consult'],
        ['computes', 'reads-sources'],
        'Offers the local edits of named diagnostics, or a reason. You choose one.',
      ),
      step(
        'repair.simulate',
        ['simulate'],
        [
          'computes',
          'reads-sources',
          'candidate-state:creates-candidate',
          'candidate-state:runs-candidate-worker',
          'candidate-state:records-candidate-result',
          'candidate-state:stops-candidate-worker',
          'candidate-state:discards-candidate',
          'candidate-state:stores-proposal',
        ],
        'Checks the chosen edit on a copy of the project.',
      ),
      step(
        'repair.apply',
        ['mutate-sources'],
        [
          'reads-sources',
          'writes-sources',
          'session-state:advances-revision',
          'session-state:revokes-publication-tickets',
        ],
        'Writes the checked edit, once.',
      ),
    ],
    writes: ['The page of the chosen edit'],
    success: [
      'repair.apply answers success: the new revision is valid and published.',
      'After an edit of your own, check answers success.',
    ],
    failures: [
      {
        when: 'no-applicable-repair, ambiguous or unsupported',
        recovery: 'Read the reason, and correct the source yourself.',
      },
      {
        when: 'revision-mismatch, base-diverged or conflict',
        recovery: 'Check again and propose again. The other edit stayed.',
      },
      {
        when: 'interrupted, recovery-required or publication-not-observed',
        recovery: 'Follow the workflow recovery.',
      },
    ],
  },
  {
    name: 'extension',
    guide: 'docs/agent-extend.md',
    inputs: [
      'rev',
      'request',
      'requestDigest',
      'proposalDigest',
      'edit',
      'checkId',
    ],
    prerequisites: [
      'extend.request and extend.result need consult only.',
      'The other operations need a Vite or Rsbuild development server that grants simulate, mutate-sources and extend-design-system, with the definition in a file of the project.',
      'That server runs on Node 22.15 or later in the 22.x line, on 24.x or on 26.x. On another version extend.check is unsupported: report the request.',
    ],
    sequence: [
      attach,
      step(
        'extend.request',
        ['consult'],
        ['computes', 'reads-registry'],
        'States the missing word. Gives the digest that links the next steps.',
      ),
      step(
        'extend.propose',
        ['extend-design-system'],
        ['computes', 'reads-registry'],
        'The design-system agent proposes the word, or leaves it unresolved with a reason.',
      ),
      step(
        'extend.check',
        ['extend-design-system', 'simulate'],
        [
          'computes',
          'reads-registry',
          'reads-sources',
          'candidate-state:creates-candidate',
          'candidate-state:runs-candidate-worker',
          'candidate-state:records-candidate-result',
          'candidate-state:stops-candidate-worker',
          'candidate-state:discards-candidate',
          'candidate-state:stores-proposal',
        ],
        'Checks the edit of the definition with every page.',
      ),
      step(
        'extend.apply',
        ['extend-design-system', 'mutate-sources'],
        [
          'reads-sources',
          'writes-sources',
          'session-state:advances-revision',
          'session-state:revokes-publication-tickets',
        ],
        'Writes the checked edit, once.',
      ),
      step(
        'extend.result',
        ['consult'],
        ['reads-registry'],
        'Tells the agent that asked what became of its request.',
      ),
    ],
    writes: ['The module of the design-system definition'],
    success: [
      'extend.result answers applied, and describe finds the new entry.',
    ],
    failures: [
      {
        when: 'unresolved',
        recovery: 'Report the reason and the alternatives. Invent no word.',
      },
      {
        when: 'definition-not-static, definition-differs or definition-unavailable',
        recovery: 'The project edits its definition itself. Report the reason.',
      },
      {
        when: 'stale, revision-mismatch or base-diverged',
        recovery: 'Send extend.request again for the current revision.',
      },
    ],
  },
  {
    name: 'recovery',
    guide: 'docs/agent-recover.md',
    inputs: ['rev', 'proposalId', 'checkId', 'planId', 'planDigest', 'scope'],
    prerequisites: [
      'The development command of the project, started again.',
      'The identities of the request that was cut.',
    ],
    sequence: [
      attach,
      step(
        'session.status',
        ['consult'],
        ['reads-registry'],
        'Gives the current revision, its validity and the last published generation.',
      ),
      ...[
        ['repair.apply', ['mutate-sources']],
        ['extend.apply', ['extend-design-system', 'mutate-sources']],
        ['migration.apply', ['mutate-sources']],
      ].map(([operation, grants]) =>
        step(
          operation,
          grants,
          [
            'reads-sources',
            'writes-sources',
            'session-state:advances-revision',
            'session-state:revokes-publication-tickets',
          ],
          'Only when this request was cut: the same request again. It answers with the recorded state.',
        ),
      ),
      check('Gives the verdict of the files as they are now.'),
    ],
    writes: ['Nothing that the first request wrote. Otherwise its files'],
    success: [
      'check answers success for the current revision.',
      'The state of each file of the cut request is known.',
    ],
    failures: [
      {
        when: 'The development server stops with a diagnostic',
        recovery: 'Correct the source, then start it again.',
      },
      {
        when: 'not-applied or interrupted',
        recovery:
          'Read the files by their state, then make a new request for the rest.',
      },
      {
        when: 'recovery-required',
        recovery: 'Review previous, then send the request again.',
      },
      {
        when: 'journal-invalid',
        recovery:
          'Stop the server and look at the sources. Remove the journal only after that.',
      },
    ],
  },
];

const keyOf = ({ kind, detail }) =>
  detail === undefined ? kind : `${kind}:${detail}`;
const same = (left, right) =>
  left.length === right.length && left.every((value) => right.includes(value));

/** Throws for a workflow that says something else than the registry. */
export function verifyWorkflows(workflows, operations) {
  for (const { name, sequence, writes } of workflows) {
    const effects = [];
    for (const { operation, ...described } of sequence) {
      const entry = operations.find((known) => known.name === operation);
      const refuse = (what) => {
        throw new Error(`Workflow ${name}: ${operation} ${what}.`);
      };
      if (entry?.status !== 'implemented') refuse('is not implemented');
      const grants = new Set([
        entry.requires.grant,
        ...entry.effects.flatMap(({ grant }) => grant ?? []),
      ]);
      if (!same(described.grants, [...grants])) refuse('has other grants');
      if (!same(described.effects, entry.effects.map(keyOf)))
        refuse('has other effects');
      effects.push(...described.effects);
    }
    if (
      effects.some((effect) => FILE_EFFECTS.includes(effect)) !==
      writes.length > 0
    )
      throw new Error(`Workflow ${name}: its writes and its effects differ.`);
  }
  return workflows;
}

/** The operation reference with the workflows that its operations serve. */
export const withWorkflows = (reference) => ({
  ...reference,
  workflows: verifyWorkflows(WORKFLOWS, reference.operations),
});
