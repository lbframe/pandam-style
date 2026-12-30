/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.2: after each edit a warm session shows what a cold process shows. The
 * rules are in `docs/architecture/incremental-identity.md`, and the edits in
 * `incremental-matrix.js`.
 */

'use strict';

jest.autoMockOff();

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openProject } = require('./incremental-matrix');

jest.setTimeout(120000);

let work;
const open = [];
const openIn = async (system, options) => {
  const project = await openProject(system, { work, ...options });
  open.push(project);
  return project;
};
beforeAll(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-matrix-'));
});
afterEach(async () => {
  for (const project of open.splice(0)) await project.close();
});
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

describe('faults that this matrix found', () => {
  test('two texts with one short digest are two rules', async () => {
    const project = await openIn('plain', { seed: 11 });
    const font = (value) => (model) => {
      model.definition.tokens.fontFamilies.a.value = value;
    };
    await project.edit(font('Ab'));
    const { verdict, warm } = await project.edit(font('BA'));
    expect(verdict).toBe('accepted');
    expect(warm.published['styles.css']).toContain('BA');
    expect(project.faults).toEqual([]);
  });
});
