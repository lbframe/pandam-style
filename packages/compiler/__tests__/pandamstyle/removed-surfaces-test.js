/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The surfaces that served a person and no agent stay out of the packages: an
 * export, an event, an option or a dependency that comes back fails here. See
 * docs/architecture/ag-13.1-surface-inventory.md.
 */

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { loadCompiler, openProject } = require('./session-helpers');

const REPO = path.resolve(__dirname, '../../../..');
const PACKAGES = ['agent', 'compiler', 'core', 'next', 'rsbuild', 'vite'];
const compiler = loadCompiler();

function filesIn(directory) {
  return fs.existsSync(directory)
    ? fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? filesIn(file) : [file];
      })
    : [];
}
const sources = PACKAGES.flatMap((name) =>
  ['bin', 'src', 'types'].flatMap((part) =>
    filesIn(path.join(REPO, 'packages', name, part)),
  ),
).map((file) => ({
  file: path.relative(REPO, file).split(path.sep).join('/'),
  text: fs.readFileSync(file, 'utf8'),
}));
const filesWith = (pattern) =>
  sources.filter(({ text }) => pattern.test(text)).map(({ file }) => file);

describe('sources', () => {
  test.each([
    [
      'Vite diagnostics overlay',
      /showDiagnostics|pandamstyle-vite-diagnostics/,
    ],
    ['Vite display event', /pandamstyle:diagnostics/],
    [
      'Vite observation events',
      /pandamstyle:(?:revision|transform|performance)\b/,
    ],
    ['diagnostic text renderer', /formatDiagnostic/],
    ['engine console output', /\[stylex\]/],
    ['direction comments', /@(?:ltr|rtl) begin/],
    ['dead import helper', /helper-module-imports/],
    ['command pms-build', /pms-build|PMS_JSON/],
  ])('no package has the %s', (_name, pattern) => {
    expect(filesWith(pattern)).toEqual([]);
  });

  test.each([
    [/\bonDiagnostics\b/, 'packages/next/src/index.js'],
    [/enableMinifiedKeys/, 'packages/compiler/src/api/engine-options.js'],
    [/enableLTRRTLComments/, 'packages/compiler/src/api/engine-options.js'],
    [/legacyDisableLayers/, 'packages/compiler/src/api/engine-options.js'],
    [/useLegacyClassnamesSort/, 'packages/compiler/src/api/engine-options.js'],
  ])('%s is only the name that a refusal gives', (pattern, file) => {
    expect(filesWith(pattern)).toEqual([file]);
  });

  test('the compiler entry exports the machine surface and nothing else', () => {
    const names = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          "import * as entry from '@pandamstyle/compiler'; process.stdout.write(JSON.stringify(Object.keys(entry).sort()));",
        ],
        { cwd: path.join(REPO, 'packages/compiler'), encoding: 'utf8' },
      ),
    );
    expect(names).toEqual([
      'COMPILER_ABI_VERSION',
      'Codes',
      'DIAGNOSTICS_RESULT_KIND',
      'DIAGNOSTICS_RESULT_SCHEMA_VERSION',
      'PmsError',
      'createProjectSession',
    ]);
  });

  test('the compiler ships no command and one bundle of each entry', () => {
    const directory = path.join(REPO, 'packages/compiler');
    const manifest = JSON.parse(
      fs.readFileSync(path.join(directory, 'package.json'), 'utf8'),
    );
    expect(manifest.bin).toBeUndefined();
    expect(manifest.files).not.toContain('bin');
    expect(filesIn(path.join(directory, 'bin'))).toEqual([]);
    // Each entry of the build is named here, so a bundle that comes back fails.
    expect(
      filesIn(path.join(directory, 'lib'))
        .map((file) => path.basename(file).replace(/-[\w-]{8}\.mjs$/, '-*.mjs'))
        .filter((file) => !file.endsWith('-*.mjs'))
        .sort(),
    ).toEqual([
      'agent-client.mjs',
      'agent.mjs',
      'candidate-compiler-load-worker.mjs',
      'candidate-target-data-entry.mjs',
      'compat-data.v1.json',
      'config.mjs',
      'host.mjs',
      'index.mjs',
      'recognized-properties.v1.json',
    ]);
  });

  test.each(PACKAGES)(
    '%s names each of its dependencies in its code',
    (name) => {
      const { dependencies = {} } = JSON.parse(
        fs.readFileSync(
          path.join(REPO, 'packages', name, 'package.json'),
          'utf8',
        ),
      );
      const code = sources
        .filter(({ file }) => file.startsWith(`packages/${name}/`))
        .map(({ text }) => text)
        .join('\n');
      expect(
        Object.keys(dependencies).filter(
          (dependency) =>
            !code.includes(`'${dependency}'`) &&
            !code.includes(`'${dependency}/`),
        ),
      ).toEqual([]);
    },
  );
});

describe('engine options', () => {
  const refused = (run) => {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('PmsError');
      return error.diagnostics.map(({ code, phase, rule, context }) => {
        expect([code, phase, rule]).toEqual([
          'PMS_UNSUPPORTED_FEATURE',
          'configuration',
          'project.engine-options',
        ]);
        return [context.option, context.reason];
      });
    }
    return null;
  };
  const open = (fixture, engineOptions) =>
    fixture.openPublicSession({ engineOptions });

  let fixture;
  beforeAll(() => {
    fixture = openProject('valid');
  });
  afterAll(() => fixture.session.close());

  test.each([
    ['debug', true, 'removed'],
    ['enableMinifiedKeys', false, 'removed'],
    ['enableLTRRTLComments', true, 'removed'],
    ['legacyDisableLayers', true, 'removed'],
    ['useLegacyClassnamesSort', true, 'removed'],
    ['dev', true, 'unknown'],
    ['toString', true, 'unknown'],
    ['propertyValidationMode', 'warn', 'invalid-value'],
    ['styleResolution', 'last-wins', 'invalid-value'],
    ['classNamePrefix', '1 {', 'invalid-value'],
    ['enableMediaQueryOrder', 'yes', 'invalid-value'],
    ['maxRelayDepth', -1, 'invalid-value'],
  ])('%s: %p is refused by name (%s)', (option, value, reason) => {
    expect(refused(() => open(fixture, { [option]: value }))).toEqual([
      [option, reason],
    ]);
  });

  test('every refused option is named', () => {
    expect(
      refused(() => open(fixture, { debug: false, dev: 1, maxRelayDepth: 4 })),
    ).toEqual([
      ['debug', 'removed'],
      ['dev', 'unknown'],
    ]);
  });

  test.each([[true], ['debug'], [[]]])(
    '%p is no object of options',
    (value) => {
      expect(refused(() => open(fixture, value))).toEqual([
        [null, 'not-an-object'],
      ]);
    },
  );

  test('a session keeps its options when a change is refused', async () => {
    const project = open(fixture, {
      classNamePrefix: 'x',
      enableFontSizePxToRem: false,
      enableLegacyValueFlipping: false,
      enableLogicalStylesPolyfill: false,
      enableMediaQueryOrder: true,
      maxRelayDepth: 16,
      propertyValidationMode: 'throw',
      styleResolution: 'property-specificity',
    });
    try {
      const { revision } = await project.initialize();
      const change = (engineOptions) =>
        project.applyChanges({
          baseRevision: revision,
          mode: 'full-discovery',
          changed: [],
          added: [],
          removed: [],
          renamed: [],
          config: { engineOptions },
        });
      await expect(change({ debug: true })).rejects.toMatchObject({
        diagnostics: [
          {
            code: 'PMS_UNSUPPORTED_FEATURE',
            context: { option: 'debug', reason: 'removed' },
          },
        ],
      });
      expect((await project.current()).revision).toEqual(revision);
      const accepted = await change({ propertyValidationMode: 'silent' });
      expect(accepted.revision.revisionId).toBe(revision.revisionId + 1);
    } finally {
      await project.close();
    }
  });
});

test('a compile() refusal locates its diagnostics in fields, not in a label', async () => {
  const fixture = openProject('valid');
  fs.writeFileSync(
    fixture.src('src/absent.js'),
    "import { create, token } from '../generated/design.pandamstyle';\nexport const s = create({ root: { color: token('colors.absent') } });\n",
  );
  const project = fixture.openPublicSession({});
  try {
    const { revision } = await project.initialize();
    const error = await project.compile(revision).then(
      () => null,
      (reason) => reason,
    );
    expect(error?.name).toBe('PmsError');
    expect(error.diagnostics).toHaveLength(1);
    expect(error.diagnostics[0]).toMatchObject({
      code: 'PMS_UNKNOWN_TOKEN',
      source: {
        file: fs.realpathSync(fixture.src('src/absent.js')),
        line: 2,
        column: expect.any(Number),
      },
    });
  } finally {
    await project.close();
    await fixture.session.close();
  }
});

test.each([
  [
    'bug',
    [
      'versions',
      'host',
      'operation',
      'result',
      'revision',
      'expected',
      'reproduction',
    ],
  ],
  ['feature', ['workflow', 'operation', 'evidence', 'behavior']],
])('the %s form asks for the fields of a machine report', (name, ids) => {
  const form = fs.readFileSync(
    path.join(REPO, '.github/ISSUE_TEMPLATE', `${name}.yml`),
    'utf8',
  );
  expect([...form.matchAll(/^ {4}id: (\w+)$/gm)].map(([, id]) => id)).toEqual(
    ids,
  );
  expect(form.match(/required: true/g)).toHaveLength(ids.length);
  expect(form).not.toMatch(/screenshot/i);
});

test('the diagnostic text of an error has no renderer of its own', () => {
  expect(compiler.formatDiagnostic).toBeUndefined();
});
