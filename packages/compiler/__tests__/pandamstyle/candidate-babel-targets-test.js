/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compiler, emptyMutation, openAgentProject } from './agent-helpers.js';

const babel = jest.requireActual('@babel/core');
const cwd = process.cwd();
let scratch;
let project;
let designSystem;
beforeEach(async () => {
  project = await openAgentProject('valid', { initialize: false });
  designSystem = compiler.buildDesignSystem(project.definition());
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-g2-'));
  process.chdir(scratch);
});

afterEach(async () => {
  await project.close();
  process.chdir(cwd);
  fs.rmSync(scratch, { recursive: true, force: true });
});

test.each([
  ['no config', null, {}],
  ['IE 11', 'ie 11', { ie: '11.0.0' }],
])(
  '%s reaches both Babel passes with the original implicit targets',
  async (_, query, expected) => {
    if (query != null) fs.writeFileSync('.browserslistrc', query);
    const original = babel.loadOptions({ babelrc: false, configFile: false });
    expect(original.targets).toEqual(expected);
    await project.session.initialize();
    const revision = await project.revision();
    expect((await project.session.validate(revision)).ok).toBe(true);
    const base =
      await project.session[compiler.AGENT_SESSION_HOOKS].candidateBase(
        revision,
      );
    expect(base.babelTargets).toEqual({ targets: original.targets });
    expect(base.babelTargetsDigest).toMatch(/^[a-f0-9]{64}$/);
    const filename = project.fixture.src('src/business-data.ts');
    const code = fs.readFileSync(filename, 'utf8');
    const passes = [];
    const observer = (pass, targets) => passes.push({ pass, targets });
    const direct = compiler.compileFile(
      code,
      filename,
      designSystem,
      {},
      project.fixture.project,
      undefined,
      observer,
    );
    const captured = compiler.compileFile(
      code,
      filename,
      designSystem,
      {},
      project.fixture.project,
      base.babelTargets,
      observer,
    );
    expect(captured).toEqual(direct);
    expect(passes).toEqual(
      [1, 2, 1, 2].map((pass) => ({ pass, targets: expected })),
    );
  },
);

test.each(['unknown', 'conflict'])(
  '%s keeps the implicit Babel error when a module reaches its first pass',
  async (kind) => {
    fs.writeFileSync(
      '.browserslistrc',
      kind === 'unknown' ? 'unknown-browser 1' : 'ie 11',
    );
    if (kind === 'conflict') fs.writeFileSync('browserslist', 'ie 11');
    let original;
    try {
      babel.transformSync('export {};', { babelrc: false, configFile: false });
    } catch (error) {
      original = error.message;
    }
    expect(original).toEqual(expect.any(String));
    await project.session.initialize();
    const revision = await project.revision();
    expect((await project.session.validate(revision)).ok).toBe(false);
    const base =
      await project.session[compiler.AGENT_SESSION_HOOKS].candidateBase(
        revision,
      );
    expect(base.babelTargets.failure.message).toBe(original);
    expect(base.babelTargets.failure.lookupPaths).toContain(
      path.join(scratch, '.browserslistrc'),
    );
    expect(
      JSON.stringify(await project.session.agentResult(revision)),
    ).toContain(original);
  },
);

const withoutBabelPass = [
  ['empty project', [], true],
  ['coverage gap', ['missing-root'], false],
].flatMap(([revisionKind, roots, expected]) =>
  [
    ['no config', null],
    ['IE 11', 'ie 11'],
    ['unknown', 'unknown-browser 1'],
    ['conflict', 'ie 11'],
  ].map(([configKind, query]) => [
    revisionKind,
    configKind,
    roots,
    expected,
    query,
  ]),
);

test.each(withoutBabelPass)(
  '%s with %s reaches no Babel pass',
  async (_, configKind, roots, expected, query) => {
    if (query != null) fs.writeFileSync('.browserslistrc', query);
    if (configKind === 'conflict') fs.writeFileSync('browserslist', 'ie 11');
    await project.session.initialize();
    const revision = await project.revision();
    const changed = await project.session.applyChanges({
      ...emptyMutation(revision),
      config: { roots },
    });
    const validation = await project.session.validate(changed.revision);
    expect(validation.ok).toBe(expected);
    const document = JSON.stringify(
      await project.session.agentResult(changed.revision),
    );
    expect(document).not.toContain('unknown-browser 1');
    expect(document).not.toContain(
      'contains both .browserslistrc and browserslist',
    );
  },
);
