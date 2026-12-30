/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-06.1: what the published files show to a reader who has them.
 *
 * Their boundary is the file permission of the host. The fields are the exact
 * list of `docs/architecture/diagnostics-protocol-v1.md`, read here from that
 * document, so a new field fails until it is documented.
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  compiler,
  emptyMutation,
  openAgentProject,
} = require('./agent-helpers');
const { freshCopyOf, runBuild } = require('./pms-helpers');
const { loadCompiler } = require('./session-helpers');

const { token } = loadCompiler();
const PROTOCOL = path.resolve(
  __dirname,
  '../../../../docs/architecture/diagnostics-protocol-v1.md',
);
const SECTION = '### Fields of the published files';
const HEADER =
  "import { create, token } from '../generated/design.pandamstyle';\n";

/** `file object` -> sorted field names, from the table of the protocol. */
function documentedFields() {
  const text = fs.readFileSync(PROTOCOL, 'utf8');
  const section = text.slice(text.indexOf(SECTION) + SECTION.length);
  const table = section.slice(0, section.search(/^#/m));
  return new Map(
    [...table.matchAll(/^\| `([^`]+)`\s*\| (.+?)\s*\|$/gm)].map(
      ([, object, fields]) => [
        object,
        [...fields.matchAll(/`([^`]+)`/g)].map((match) => match[1]).sort(),
      ],
    ),
  );
}

/** Adds the field names of every object of `value` to `fields`. */
function collectFields(value, object, fields) {
  if (Array.isArray(value)) {
    for (const entry of value) collectFields(entry, `${object}[]`, fields);
  } else if (value !== null && typeof value === 'object') {
    const names = fields.get(object) ?? new Set();
    fields.set(object, names);
    for (const [name, child] of Object.entries(value)) {
      names.add(name);
      const parent = object.includes(' ') ? `${object}.` : `${object} `;
      collectFields(child, parent + name, fields);
    }
  }
}

const listed = (fields) =>
  Object.fromEntries(
    [...fields]
      .map(([object, names]) => [object, [...names].sort()])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
const readJson = (dir, name) =>
  JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const documentedFor = (name) =>
  listed(
    [...documentedFields()].filter(([object]) => object.split(' ')[0] === name),
  );

const PRIVATE_NAME = 'publishedSentinel';
const PRIVATE_VALUE = '7654px';
const UNREAD_VALUE = '7653px';

describe('the published files', () => {
  let project;
  let outDir;
  const publish = async (edit) => {
    const definition = project.definition();
    definition.tokens.spacing[PRIVATE_NAME] = {
      value: PRIVATE_VALUE,
      visibility: 'private',
    };
    definition.tokens.spacing[`${PRIVATE_NAME}Unread`] = {
      value: UNREAD_VALUE,
      visibility: 'private',
    };
    definition.recipes[PRIVATE_NAME] = {
      visibility: 'private',
      variants: {
        [`${PRIVATE_NAME}Axis`]: {
          [`${PRIVATE_NAME}Value`]: {
            padding: token(`spacing.${PRIVATE_NAME}`),
          },
        },
      },
    };
    // A feature the default targets lack, for the failing entries.
    definition.conditions.stuck = '@container scroll-state(stuck: top)';
    definition.recipes.sticky = { base: { _stuck: { display: 'flex' } } };
    edit?.(definition);
    await project.session.applyChanges({
      ...emptyMutation(await project.revision()),
      definition,
    });
    const rev = await project.revision();
    expect((await project.session.validate(rev)).ok).toBe(true);
    await project.session.compile(rev);
  };

  beforeAll(async () => {
    project = await openAgentProject();
    ({ outDir } = project.fixture);
    fs.writeFileSync(
      project.fixture.src('src/published.js'),
      `${HEADER}export const load = () => import('react');\nexport const s = create({ a: { padding: token('spacing.sm') } });`,
    );
    await publish();
  });
  afterAll(() => project?.close());

  test('the build report has exactly the documented fields, first and incremental', async () => {
    const report = () => {
      const fields = new Map();
      collectFields(
        readJson(outDir, 'build-report.json'),
        'build-report.json',
        fields,
      );
      return listed(fields);
    };
    const documented = documentedFor('build-report.json');
    expect(Object.keys(documented).length).toBeGreaterThan(5);
    expect(report()).toEqual(documented);
    fs.appendFileSync(
      project.fixture.src('src/published.js'),
      "\nexport const t = create({ a: { gap: token('spacing.md') } });",
    );
    await publish();
    expect(report()).toEqual(documented);
  });

  test('the report of the command line adds no field', () => {
    const copy = freshCopyOf('valid');
    expect(runBuild(copy).status).toBe(0);
    const fields = new Map();
    collectFields(
      readJson(path.join(copy, 'generated'), 'build-report.json'),
      'build-report.json',
      fields,
    );
    const documented = documentedFor('build-report.json');
    for (const [object, names] of fields)
      expect(documented[object]).toEqual([...names].sort());
  });

  test('the generated files have exactly the documented fields', () => {
    const fields = new Map();
    collectFields(readJson(outDir, 'artifacts.json'), 'artifacts.json', fields);
    expect(listed(fields)).toEqual(documentedFor('artifacts.json'));

    expect({
      'manifest.json': Object.keys(readJson(outDir, 'manifest.json')).sort(),
    }).toEqual(documentedFor('manifest.json'));

    const module = fs.readFileSync(
      path.join(outDir, 'design.pandamstyle.js'),
      'utf8',
    );
    const [, identity] = module.match(
      /^export const __pandamstyle = (\{[\s\S]*?^\});/m,
    );
    const marker = new Map();
    collectFields(
      { __pandamstyle: JSON.parse(identity) },
      'design.pandamstyle.js',
      marker,
    );
    marker.set(
      'design.pandamstyle.js',
      [...module.matchAll(/^export const (\w+)/gm)].map((match) => match[1]),
    );
    expect(listed(marker)).toEqual(documentedFor('design.pandamstyle.js'));
  });

  test('no file names a private declaration, and only the style sheet has its value', () => {
    const files = fs
      .readdirSync(outDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name));
    expect(files.length).toBeGreaterThan(5);
    const holding = (text) =>
      files
        .filter((file) => fs.readFileSync(file, 'utf8').includes(text))
        .map((file) => path.relative(outDir, file));
    // The control: a public name is found by the same search.
    expect(holding('spacing.sm')).toContain('manifest.json');
    expect(holding(PRIVATE_NAME)).toEqual([]);
    // Documented: the style sheet declares each token that a rule reads, under a
    // hashed name.
    expect(holding(PRIVATE_VALUE)).toEqual(['styles.css']);
    expect(holding(UNREAD_VALUE)).toEqual([]);
  });

  test('the registry digest stays in the files and out of the agent answers', async () => {
    const { registryDigest } = readJson(outDir, 'artifacts.json');
    expect(registryDigest).toMatch(/^[0-9a-f]+$/);
    expect(readJson(outDir, 'build-report.json').registryDigest).toBe(
      registryDigest,
    );
    const response = await project.dispatch('check', {
      rev: await project.revision(),
    });
    expect(response.outcome).toBe('success');
    expect(JSON.stringify(response)).not.toContain(registryDigest);
    expect(
      compiler.validateSchema(
        compiler.REGISTRY.byName.check.output,
        response.result,
      ),
    ).toBeNull();
  });
});
