/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#84): writes the readable page of the proof records.
//
//   node tests/core-evolution/proofs/page.mjs

import fs from 'node:fs';
import path from 'node:path';

import { isMain } from '../../../tools/pms/is-main.mjs';
import { readJson, REGISTRY, REPO } from './catalogue.mjs';
import { AMENDED, AMENDMENTS } from './amendments.mjs';
import { PROPERTIES } from './properties.mjs';

export const PAGE = 'docs/research/ce-15.2-proof-matrix.md';
const DIRECTORY = 'tests/core-evolution/proofs';

const code = (names) => names.map((name) => `\`${name}\``).join(', ');
const cell = (text) => text.replaceAll('|', '\\|');

/** The classes of a capability, each with its state: `E2 E3, E4 partial`. */
function classesText(classes) {
  const byState = new Map();
  for (const [name, state] of Object.entries(classes)) {
    if (!byState.has(state)) byState.set(state, []);
    byState.get(state).push(name);
  }
  return [...byState]
    .map(([state, names]) => `${names.join(' ')} ${state}`)
    .join('; ');
}

/** The old and the new expectation of an amended assertion, in a sentence. */
function amendedText({ id, was, now, why }) {
  const old =
    was.accepted === true
      ? 'no diagnostic'
      : was.declarationsEquivalent.split(', ')[1];
  const own =
    now.diagnostics == null
      ? `the ${now.rules.length} declarations of its \`route.css\` in the one stylesheet \`${now.stylesheet}\`, and the computed styles of the reference in ${now.states.length} states of \`${now.document}\`. It costs: the first route also loads the rules of the second one, ${now.cost.bytes} of ${now.cost.of} bytes, ${now.cost.gzip} with gzip`
      : `${now.diagnostics
          .map(
            ({ code: name, property, value, conditions, engines, place }) =>
              `\`${name}\` for \`${property}: ${value}\`${conditions.length === 0 ? '' : ` under ${code(conditions)}`} at \`${place.file}:${place.line}\` (${engines.join(', ')})`,
          )
          .join('; ')}; and no other`;
  return `\`${id}\` amended (${AMENDED.issue}). It was: ${old}. It is: ${own}. ${why}`;
}

export function pageOf({
  registry,
  records,
  requests,
  properties,
  amendments,
}) {
  const nameOf = new Map(
    registry.capabilities.map(({ id, capability }) => [id, capability]),
  );
  // The refused names that the scope decision leaves out, or the other ones.
  const refusedOf = ({ leftOut, properties: own }, isLeftOut) =>
    (own?.notAdmitted ?? []).filter(
      (name) => (leftOut ?? '').includes(code([name])) === isLeftOut,
    );
  const limitsOf = ({ gaps }) =>
    gaps.filter(({ state }) => state === 'accepted limit').length;
  const gapsOf = (record) => [
    ...(record.deferred == null ? [] : [record.deferred]),
    ...record.gaps.map(
      ({ sets, classes, state, missing }) =>
        `**${classes.join(' ')} ${state}**, ${code(sets)}: ${missing}`,
    ),
    ...(record.leftOut == null ? [] : [record.leftOut]),
    ...(record.amended ?? []).map((id) =>
      amendedText(amendments.amendments.find((one) => one.id === id)),
    ),
    ...(refusedOf(record, false).length > 0
      ? [`Not admitted: ${code(refusedOf(record, false))}.`]
      : []),
    ...(record.properties?.withoutBrowserProof.length > 0
      ? [
          `Admitted, without a browser proof: ${code(record.properties.withoutBrowserProof)}.`,
        ]
      : []),
  ];
  const open = records.filter((record) => gapsOf(record).length > 0);
  return `# CE-15.2 what is proved of each capability

[#84](https://github.com/lbframe/pandam-style/issues/84) asks which promise of the core
evolution is proved, and by what. This page is written from the records in
\`tests/core-evolution/proofs\`: \`node tests/core-evolution/proofs/page.mjs\`. Each record
links the tests, and the tooling tests check the links. The
[registry](core-evolution-registry.md) keeps the plan.

- **E1** reads sources, **E2** is accepted syntax and diagnostics, **E3** is emitted CSS,
  **E4** is what a browser computes, paints or does, **E5** is a host with the packages
  installed from their archives.
- \`proved\`: each planned fixture set has a proof of the class, or the pair has no meaning and
  the record says why. \`partial\`, \`missing\` and \`pending\` name what they lack below.
- \`left out\` counts the properties that a browser lacks and that the
  [scope decision of 2026-12-31](../architecture/core-evolution-scope-2026-12-31.md) leaves out.
  They stay refused, and are named below.
- \`accepted limit\` is no proof. It is a limit that the
  [scope decision of 2027-01-01](../architecture/core-evolution-scope-2027-01-01.md) accepts: a
  \`proved\` capability with one is proved without it. Each is named below, and the check
  refuses one that grows.
- \`amended\` counts the assertions of the frozen corpus that the design contradicts. The corpus
  keeps its bytes, and \`${AMENDMENTS}\` has the new expectation of each.
- E4 is Chromium. What ran in another browser is in [CE-13.4](ce-13.4-browsers.md). Its workflow
  \`browsers\` already blocks each merge here by the rule of the coordinator.
  [CE-14.2](ce-14.2-comparison.md) has the ten pages in each.

## The capabilities

| Capability | State | Classes |
| --- | --- | --- |
${records
  .map(
    (record) =>
      `| ${record.capability} ${cell(nameOf.get(record.capability))} | ${record.state}${limitsOf(record) === 0 ? '' : `, ${limitsOf(record)} accepted limit`}${record.leftOut == null ? '' : `, ${refusedOf(record, true).length} left out`}${record.amended == null ? '' : `, ${record.amended.length} amended`} | ${record.deferred != null && record.proofs.length === 0 ? '-' : classesText(record.classes)} |`,
  )
  .join('\n')}

## What is not proved, accepted as a limit, left out or amended

${open
  .map(
    (record) =>
      `### ${record.capability}\n\n${gapsOf(record)
        .map((gap) => `- ${gap}`)
        .join('\n')}`,
  )
  .join('\n\n')}

## The request cases

| Case | State | What is missing |
| --- | --- | --- |
${Object.entries(requests.requests)
  .map(
    ([id, { request, state, gaps }]) =>
      `| ${id} ${cell(request)} | ${state} | ${gaps.map(({ classes, missing }) => `${classes.join(' ')}: ${cell(missing)}`).join(' ') || '-'} |`,
  )
  .join('\n')}

## The required properties

\`${PROPERTIES}\` has one entry for each property that an accepted profile requires: how a
definition writes it, and the browser proof that has its name. A proof is a case of
\`tools/pms/engine-cases.mjs\`, which fails when its rule is lost, or a test that was seen to fail
when the compiler lost the declaration. The names without a row, and the names without a
browser proof, are under their capability above: ${properties.notAdmitted.length} and ${properties.withoutBrowserProof.length}.
`;
}

if (isMain(import.meta.url)) {
  const registry = readJson(REGISTRY);
  const page = pageOf({
    registry,
    records: registry.capabilities.map(({ id }) =>
      readJson(`${DIRECTORY}/${id}.json`),
    ),
    requests: readJson(`${DIRECTORY}/requests.json`),
    properties: readJson(`${DIRECTORY}/${PROPERTIES}`),
    amendments: readJson(`${DIRECTORY}/${AMENDMENTS}`),
  });
  fs.writeFileSync(path.join(REPO, PAGE), page);
}
