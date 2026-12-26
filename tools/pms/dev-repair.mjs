/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { token } from '@pandamstyle/compiler/config';

/**
 * What the Vite and the Rsbuild tests share for `repair.apply`: a design system
 * with one recipe, a page that selects a value of it, and the requests that an
 * agent sends.
 */
export const REPAIR_GRANTS = ['consult', 'simulate', 'mutate-sources'];
export const repairFile = 'src/index.js';

export const repairDefinition = {
  systemId: 'dev-repair@1',
  conditions: { hover: ':hover' },
  tokens: {
    colors: {
      ink: { value: '#123456', visibility: 'public' },
      paper: { value: '#fedcba', visibility: 'public' },
      secret: { value: '#0badf00d', visibility: 'private' },
    },
  },
  recipes: {
    button: {
      variants: {
        variant: {
          primary: { color: token('colors.ink') },
          secondary: { color: token('colors.paper') },
        },
      },
    },
  },
};

// The stylesheet holds every variant, so `display` tells the published ones apart.
export const repairSource = (variant, display = 'block') =>
  `import { create, props, recipes } from '../.pandamstyle/design.pandamstyle.js';
const button = recipes.button({ variant: '${variant}' });
const styles = create({ box: { display: '${display}' } });
document.body.className = props(button, styles.box).className;
`;

/** The `display` that a stylesheet publishes. */
export const displayOf = (css) => /\{display:(\w+)\}/.exec(css)?.[1];

/** Error, propose, simulate. The caller applies the proposal. */
export async function simulateRepair(
  dispatch,
  value = 'secondary',
  code = 'PMS_INVALID_VARIANT_VALUE',
) {
  const attached = await dispatch('session.attach', { protocolVersions: [1] });
  assert.equal(attached.outcome, 'success', JSON.stringify(attached.failure));
  const rev = attached.identities.revision;
  const checked = await dispatch('check', { rev });
  assert.equal(checked.result.document.diagnostics.length, 1);
  assert.equal(checked.result.document.diagnostics[0].code, code);
  const proposed = await dispatch('repair.propose', { rev, diagnostics: [0] });
  assert.equal(proposed.outcome, 'success', JSON.stringify(proposed));
  const [{ alternatives }] = proposed.result.page.records;
  const { alternativeId, changeHash } = alternatives.entries.find(
    ({ choice }) => choice.value === value,
  );
  const simulated = await dispatch('repair.simulate', {
    rev,
    selection: { diagnostic: 0, alternativeId },
    changeHash,
  });
  assert.equal(simulated.outcome, 'success', JSON.stringify(simulated));
  assert.equal(typeof simulated.result.proposalId, 'string');
  assert.deepEqual(simulated.result.next, [{ step: 'apply-proposal' }]);
  return { rev, proposalId: simulated.result.proposalId };
}

/** The names that a transaction must not leave in its store. */
export async function storeEntries(root) {
  return (
    await fs
      .readdir(path.join(root, '..pandamstyle.pms-source'))
      .catch(() => [])
  ).sort();
}

/** The parts of an answer that a repeated request must repeat. */
export const receiptOf = ({ outcome, failure, result }) => ({
  outcome,
  reason: failure?.reason ?? null,
  result,
});
