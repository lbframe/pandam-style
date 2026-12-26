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
 * The operational workflows (AG-11.1), each described once. `sequence` repeats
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
