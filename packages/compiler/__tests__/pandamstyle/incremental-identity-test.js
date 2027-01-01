/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.2: which identity each input of a build moves. The table is the one of
 * `docs/architecture/incremental-identity.md`, read from that page. Each input
 * is changed in a warm session, and the identities are compared with those
 * before the change. An input without a row fails with its name.
 */

'use strict';

jest.autoMockOff();

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openSession } = require('./incremental-observe.cjs');
const {
  CONFIG,
  EDITS,
  OPTIONS,
  copyOf,
  leavesOf,
  openProject,
  poolOf,
  randomOf,
  vary,
} = require('./incremental-matrix');
const { categories, kinds } = require('./projection-cases');

const PAGE = path.resolve(
  __dirname,
  '../../../../docs/architecture/incremental-identity.md',
);
const TYPES = path.resolve(__dirname, '../../types/index.d.ts');

/** The identities, by the name of their column. */
const IDENTITIES = {
  registry: ({ identities }) => identities.registryDigest,
  module: ({ published }) => published[designOf(published)],
  types: ({ published }) =>
    published[designOf(published).replace(/js$/, 'd.ts')],
  manifest: ({ published }) => published['manifest.json'],
  css: ({ published }) => published['styles.css'],
  'css map': ({ identities }) => identities.cssMap,
  page: ({ published }) => published['js/src/a.js'],
  'artifact set': ({ published }) =>
    JSON.parse(published['artifacts.json']).artifactSetDigest,
  report: ({ published }) => published['build-report.json'],
  // Not an identity: the kept results of a session, of which a page lost its own.
  session: ({ compiled }) => compiled,
};
const designOf = (published) =>
  JSON.parse(published['artifacts.json']).artifacts.designModule.file;

/** The fields of an interface of the types, by name. */
function fieldsOf(name) {
  const text = fs.readFileSync(TYPES, 'utf8');
  const [, body] = text.match(
    new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`),
  );
  return [...body.matchAll(/^ {2}readonly (\w+)\??:/gm)].map(([, key]) => key);
}

// ------------------------------------------------------------- the inputs ---

/** How many values are tried on one leaf. */
const DRAWS = 4;
/** Changes the first leaf below `keys` that has another valid value. */
const other =
  (...keys) =>
  (model, attempt, random) => {
    const leaves = leavesOf(model.definition, keys);
    if (attempt >= leaves.length * DRAWS) return false;
    const [holder, key] = leaves[Math.floor(attempt / DRAWS)];
    holder[key] = vary(holder[key], model, random);
    return undefined;
  };
const put = (change) => (model, attempt) =>
  attempt > 0 ? false : change(model);
const field = (name, value) =>
  put((model) => {
    model.definition[name] = value;
  });

/** The inputs that no list of the compiler names. */
const INPUTS = {
  'definition.systemId': field('systemId', 'another'),
  'definition.conditions': other('conditions', 'hover'),
  'definition.markers': field('markers', ['card', 'more']),
  'definition.themes': other('themes', 'dark'),
  'definition.recipes': other('recipes', 'button'),
  'definition.patterns': field('patterns', ['visuallyHidden']),
  'definition.propertyDomains': field('propertyDomains', {
    isolation: { values: ['isolate'] },
  }),
  'definition.resourceOrigins': field('resourceOrigins', [
    'https://cdn.example.com',
    'https://more.example.com',
  ]),
  'definition.approvedStylesheets': field('approvedStylesheets', [
    '@acme/ui/styles.css',
  ]),
  'definition.reset': field('reset', 'base'),
  'definition.meta': field('meta', { description: 'Another text.' }),
  'definition.enhancements': field('enhancements', [
    { feature: 'selector::has', fallback: { kind: 'degrade' } },
  ]),
  'order of the definition': put((model) => {
    const { colors } = model.definition.tokens;
    model.definition.tokens.colors = Object.fromEntries(
      Object.entries(colors).reverse(),
    );
  }),
  'metadata of a member': put((model) => {
    model.definition.tokens.colors.a.meta = { description: 'A colour.' };
  }),
  'bytes of a resource file': put((model) => {
    model.files['images/one.png'] += 'x';
  }),
  'source file': put((model) => {
    model.modules['src/a.js'].styles.pop();
  }),
  'source file, no style': put((model) => {
    model.modules['src/a.js'].imports.push('lib/values.js');
  }),
  'imported module': put((model) => {
    model.modules['lib/values.js'].value += 1;
  }),
  'way to the design system': put((model) => {
    model.modules['src/a.js'].design = 'src/relay.js';
  }),
  'another page': put((model) => {
    model.modules['src/z.js'] = copyOf(model.modules['src/b.tsx']);
  }),
};
for (const category of categories())
  INPUTS[`tokens.${category}`] = other('tokens', category, 'a');
for (const kind of kinds())
  INPUTS[`resources: ${kind}`] = (model, attempt, random) => {
    const { resources } = model.definition;
    const names = Object.keys(resources).filter(
      (name) =>
        resources[name].kind === kind &&
        resources[name].visibility !== 'private' &&
        resources[name].value[0] !== '$resource',
    );
    const leaves = names.flatMap((name) =>
      leavesOf(model.definition, ['resources', name, 'value']),
    );
    if (attempt < leaves.length * DRAWS) {
      const [holder, key] = leaves[Math.floor(attempt / DRAWS)];
      holder[key] = vary(holder[key], model, random);
      return undefined;
    }
    // No leaf has another valid value: a layer more, or a layer less.
    const { value } = resources[names[0]];
    if (!Array.isArray(value) || attempt > leaves.length * DRAWS) return false;
    value.push(copyOf(value[0]));
    return undefined;
  };
for (const [name, values] of Object.entries(OPTIONS))
  INPUTS[`engineOptions.${name}`] = put((model) => {
    [, model.config.engineOptions[name]] = values;
  });
for (const [name, values] of Object.entries(CONFIG))
  INPUTS[name] = put((model) => {
    model.config[name] = values.at(-1);
  });

/** The inputs of a package, in a project that has one: `lib`. */
const LIB = 'libs/lib';
const PACKAGE_INPUTS = {
  'definition.packages': other('packages', 'lib', 'tokens', 'colors', 'a'),
  'definition.overrides': other('overrides', 'tokens', 'spacing.lib.a'),
  'definition.approvedResources': put((model) => {
    model.definition.approvedResources.reverse();
  }),
  'module of a package, the same data': put((model) => {
    model.notes[`${LIB}/index.js`] = '// A note.\n';
  }),
  'file of a package': put((model) => {
    model.files[`${LIB}/images/one.png`] += 'x';
  }),
  'version of a package': put((model) => {
    const file = `${LIB}/package.json`;
    model.files[file] = model.files[file].replace('1.0.0', '1.0.1');
  }),
  'package.json of a package, the same version': put((model) => {
    model.files[`${LIB}/package.json`] += '\n';
  }),
  'place of a package': put((model) => {
    EDITS['package, linked or installed'](model, randomOf(1));
  }),
};
Object.assign(INPUTS, PACKAGE_INPUTS);

let work;
const projects = {};
const projectOf = (name) =>
  name.startsWith('engineOptions.')
    ? 'options'
    : Object.hasOwn(PACKAGE_INPUTS, name)
      ? 'packages'
      : 'definition';

beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-identity-'));
  const { styles, calls } = poolOf('resources');
  projects.definition = await openProject('resources', {
    seed: 1,
    work,
    prepare(model) {
      // One style for each category of tokens and each kind of resource.
      const page = model.modules['src/a.js'];
      const { resources } = model.definition;
      const wanted = [
        '"_hover":',
        ...categories().map((name) => `"$token":"${name}.a"`),
        ...kinds().flatMap((kind) =>
          Object.keys(resources)
            .filter((name) => resources[name].kind === kind)
            .slice(0, 1)
            .map((name) => `["$resource","${name}"]`),
        ),
      ];
      page.calls = calls.filter(({ id }) => id === 'button').slice(0, 1);
      page.styles = wanted.flatMap((text) => {
        const found = styles.find((style) =>
          JSON.stringify(style).includes(text),
        );
        return found == null ? [] : [found];
      });
    },
  });
  // A page with a colour, a length, a file and a recipe of a package.
  projects.packages = await openProject('packages', {
    seed: 3,
    work,
    prepare(model) {
      const { definition } = model;
      definition.overrides.tokens['spacing.lib.a'] = { value: '3px' };
      const image = Object.keys(definition.packages.lib.resources).find(
        (name) =>
          definition.packages.lib.resources[name].value?.file?.endsWith(
            'one.png',
          ),
      );
      const page = model.modules['src/a.js'];
      page.calls = poolOf('packages')
        .calls.filter(({ id }) => id === 'lib.button')
        .slice(0, 1);
      page.styles = [
        { color: { $token: 'colors.lib.a' } },
        { paddingTop: { $token: 'spacing.lib.a' } },
        { backgroundImage: ['$resource', `lib.${image}`] },
      ];
    },
  });
  // A page that each resolution of the engine takes.
  projects.options = await openProject('plain', {
    seed: 2,
    work,
    prepare(model) {
      const page = model.modules['src/a.js'];
      const size = { $token: 'spacing.a' };
      page.calls = [];
      page.styles = [
        { paddingInline: size, paddingLeft: size, marginInlineStart: size },
        { fontSize: { $token: 'fontSizes.a' } },
      ];
      model.modules = {
        'src/a.js': page,
        'src/b.tsx': {
          ...copyOf(page),
          styles: [{ paddingInline: size }],
          theme: null,
        },
      };
    },
  });
}, 60000);
afterAll(async () => {
  for (const project of Object.values(projects)) await project.close();
  fs.rmSync(work, { recursive: true, force: true });
});
/** The rows of the page: `{ name: [the identities that move] }`. */
function documentedRows() {
  const text = fs.readFileSync(PAGE, 'utf8');
  const [header, , ...rows] = text
    .slice(text.indexOf('| Input '))
    .split('\n\n')[0]
    .trim()
    .split('\n')
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  const columns = header.slice(1);
  expect(columns).toEqual(Object.keys(IDENTITIES));
  return Object.fromEntries(
    rows.flatMap(([names, ...cells]) =>
      [...names.matchAll(/`([^`]+)`/g)].map(([, name]) => [
        name,
        columns.filter((_, i) => cells[i] === 'x'),
      ]),
    ),
  );
}

/** Applies one input to the project, and names the identities that moved. */
async function movedBy(name, project, start, base) {
  const random = randomOf(name.length);
  for (let attempt = 0; ; attempt++) {
    const model = copyOf(start);
    if (INPUTS[name](model, attempt, random) === false) return 'refused';
    const after = await project.look(model);
    if (!after.ok) continue;
    after.compiled = project.report().incremental.filesCompiled;
    await project.look(start);
    return Object.keys(IDENTITIES).filter(
      (column) => IDENTITIES[column](base) !== IDENTITIES[column](after),
    );
  }
}

test('each input moves the identities of its row', async () => {
  const moved = {};
  for (const [sort, project] of Object.entries(projects)) {
    const start = copyOf(project.model);
    const base = await project.look();
    expect(base).toMatchObject({ ok: true });
    base.compiled = 0;
    for (const name of Object.keys(INPUTS))
      if (projectOf(name) === sort)
        moved[name] = await movedBy(name, project, start, base);
  }
  if (process.env.PMS_IDENTITY_ROWS)
    fs.writeFileSync(process.env.PMS_IDENTITY_ROWS, JSON.stringify(moved));
  expect(moved).toEqual(documentedRows());
}, 120000);

test('each field of the definition and of the configuration is an input', () => {
  const fields = fieldsOf('Definition')
    .filter((name) => name !== 'resources')
    .map((name) => `definition.${name}`);
  // `definition` is the rows above it.
  const config = fieldsOf('ProjectConfigChanges').filter(
    (name) => !['definition', 'engineOptions'].includes(name),
  );
  let admitted;
  try {
    openSession({
      rootDir: work,
      definition: { systemId: 'none' },
      config: { roots: ['.'], engineOptions: { none: 1 } },
    });
  } catch (error) {
    ({ admitted } = error.diagnostics[0].context);
  }
  const options = admitted.map((name) => `engineOptions.${name}`);
  expect(options.length).toBeGreaterThan(5);
  const inputs = Object.keys(INPUTS);
  expect(
    [...fields, ...config, ...options].filter((name) => !inputs.includes(name)),
  ).toEqual([]);
});
