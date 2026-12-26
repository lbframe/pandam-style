/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * What the Vite and the Rsbuild tests share for `extend.apply`: a definition in
 * a file, a page that needs a token which is not there, and the requests of two
 * agents. The one that writes pages holds `consult` only.
 */
export const EXTENSION_GRANTS = [
  'consult',
  'simulate',
  'mutate-sources',
  'extend-design-system',
];
export const definitionName = 'design.config.mjs';
export const extensionPage = 'src/index.js';

export const extensionDefinition = (values = ["ink: '#123456'"]) =>
  `const visibility = 'public';

export default {
  systemId: 'dev-extension@1',
  tokens: {
    colors: {
${values.map((entry) => `      ${entry.replace(/'.*'/, (value) => `{ value: ${value}, visibility }`)},\n`).join('')}    },
  },
};
`;

export const extensionSource = (color) =>
  `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const styles = create({ box: { color: token('colors.${color}') } });
document.body.className = props(styles.box).className;
`;

const request = {
  intent: 'Mark a failed transfer.',
  missingConcept: 'A color for a failure.',
  affectedUsages: [extensionPage],
  alternatives: ['colors.ink has no meaning of failure.'],
  gapType: 'missing-vocabulary',
  proposal: {
    target: { token: 'colors.failure' },
    summary: 'Add a color for a failure.',
  },
  expectedVerification: ['Compile the page.'],
};

const succeeded = (response) => {
  assert.equal(response.outcome, 'success', JSON.stringify(response));
  return response;
};

/** One agent asks, and holds the digest of its request. */
export async function askForToken(consumer) {
  const attached = succeeded(
    await consumer('session.attach', { protocolVersions: [1] }),
  );
  const rev = attached.identities.revision;
  const { result } = succeeded(
    await consumer('extend.request', { rev, request }),
  );
  assert.equal(result.decision.status, 'ready');
  return { rev, requestDigest: result.requestDigest };
}

/** Another agent proposes, and checks an edit of the definition. */
export async function checkExtension(author, root, { rev, requestDigest }) {
  succeeded(await author('session.attach', { protocolVersions: [1] }));
  const proposed = succeeded(
    await author('extend.propose', {
      rev,
      request,
      requestDigest,
      unresolvedReason: null,
    }),
  );
  const text = await fs.readFile(path.join(root, definitionName), 'utf8');
  const start = text.indexOf('      ink:');
  const checked = succeeded(
    await author('extend.check', {
      rev,
      request,
      requestDigest,
      proposalDigest: proposed.result.decision.proposalDigest,
      edit: {
        path: definitionName,
        expectedSha256: createHash('sha256').update(text).digest('hex'),
        edits: [
          {
            start,
            end: start,
            text: "      failure: { value: '#ff0000', visibility },\n",
          },
        ],
      },
    }),
  );
  assert.equal(checked.result.verdict.ok, true);
  assert.deepEqual(checked.result.next, [{ step: 'apply-check' }]);
  return { rev, checkId: checked.result.checkId };
}

/**
 * The disk when the server dies in `extend.apply`, between the two names of the
 * definition. Call it once an apply has succeeded and its server is closed.
 */
export async function cutLastExtension(root, before) {
  const store = path.join(root, '..pandamstyle.pms-source');
  const file = path.join(store, 'journal.json');
  const { outcome: _outcome, ...record } = JSON.parse(
    await fs.readFile(file, 'utf8'),
  );
  await fs.writeFile(
    file,
    JSON.stringify({ ...record, phase: 'writing', completed: 0 }),
  );
  await fs.rename(path.join(root, definitionName), path.join(store, 'next'));
  await fs.writeFile(path.join(store, 'held'), before);
}

/** What the first agent reads once the second one is done. */
export async function readExtension(consumer, requestDigest) {
  const { result, identities } = succeeded(
    await consumer('extend.result', { requestDigest }),
  );
  assert.equal(result.status, 'applied');
  assert.deepEqual(result.page.records, [
    { change: 'added', entity: { token: 'colors.failure' }, usages: null },
  ]);
  assert.deepEqual(identities.revision, result.revision);
  return result;
}
