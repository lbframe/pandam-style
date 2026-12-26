/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The readable report of a qualification: the gates, both arms and October
// beside each other, the waits and the pairs whose arms ran far apart.

const number = (x, digits = 3) =>
  x == null ? 'unknown' : Number(x).toFixed(digits);

function shown(e) {
  if (e == null) return 'none';
  if (e.fraction != null) return `${(100 * e.fraction).toFixed(1)}%`;
  if (e.geometricMean != null) return e.geometricMean.toPrecision(5);
  return e.mean == null ? 'unknown' : number(e.mean, 2);
}

const table = (head, rows) => [
  `| ${head.join(' | ')} |`,
  `|${head.map(() => ' --- |').join('')}`,
  ...rows.map((r) => `| ${r.join(' | ')} |`),
  '',
];

export function renderVerdict(v, journal) {
  const waits = journal.filter((e) => e.type === 'wait');
  const lines = [
    `# Qualification ${v.runId}: ${v.verdict}`,
    '',
    `${v.verdictReason}.`,
    '',
    ...(v.synthetic
      ? ['**Synthetic: fake CLIs, not a measurement of a product.**', '']
      : []),
    `Candidate: commit \`${v.products.candidate.sourceCommit}\`, build \`${v.products.candidate.digest}\`.`,
    `Control: Alpha 1, commit \`${v.products.control.sourceCommit}\`, build \`${v.products.control.digest}\`.`,
    '',
    '## Gates',
    '',
    'The reference is the control of this run. October is information: no gate reads it.',
    '',
    ...table(
      [
        'Model',
        'Gate',
        'Tasks',
        'Outcome',
        'p',
        'Control',
        'Candidate',
        'October',
      ],
      v.gates.map((g) => [
        g.modelKey,
        g.gate,
        g.tasks,
        `${g.outcome}${g.blocking ? '' : ' (not blocking)'}`,
        number(g.pValue, 5),
        shown(g.estimates.control),
        shown(g.estimates.candidate),
        shown(g.estimates.october),
      ]),
    ),
    '## For #20 (baseline/PLAN-20.md)',
    '',
    ...table(
      ['Model', 'Context reduction', 'p'],
      Object.entries(v.issue20.contextReduction).map(([m, c]) => [
        m,
        c.reduction ? 'shown' : 'not shown',
        number(c.pValue, 5),
      ]),
    ),
    `Success over ${v.issue20.success.pairs} pairs: mean loss ${number(v.issue20.success.meanLoss)}, 95% upper bound ${number(v.issue20.success.upper95)}. A loss under ${v.issue20.success.margin} is ${v.issue20.success.lossUnderMargin ? 'shown' : `not shown (it takes ${v.issue20.success.minPairs} pairs or more)`}.`,
    '',
    '## Run',
    '',
    `- ${v.pairs.planned} pairs; the control ran first in ${v.pairs.firstArm.control}, the candidate in ${v.pairs.firstArm.candidate}.`,
    `- ${waits.length} waits, ${waits.reduce((a, w) => a + w.seconds, 0)} seconds in all${waits.length ? ` (${[...new Set(waits.flatMap((w) => w.reasons))].join(', ')})` : ''}.`,
    `- ${journal.filter((e) => e.type === 'resume').length} resumes.`,
    ...v.withoutResult.map(
      (r) =>
        `- **No result:** ${r.arm}, ${r.taskId} / ${r.modelKey} rep ${r.repetition}, after ${r.attempts} attempts (${r.withoutRecord} without a record, last code ${r.lastCode ?? 'none'}). ${r.arm === 'candidate' ? 'It counts as the worst value.' : 'It is no evidence for the control.'}`,
    ),
    ...v.pairs.apart.map(
      (p) =>
        `- ${p.taskId} / ${p.modelKey} rep ${p.repetition}: its arms ran ${p.seconds} seconds apart.`,
    ),
    ...v.reviewItems.map((r) => `- ${r.modelKey} / ${r.taskId}: ${r.item}.`),
    '',
  ];
  return lines.join('\n');
}
