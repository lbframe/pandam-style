/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.3 (#70): design-system packages under one authority. A package gives
 * input to the one definition of the project and nothing else. The packed
 * consumers are in `packages/vite/test/design-packages.test.mjs`.
 */

'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const v8 = require('node:v8');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { openAgentProject } = require('./agent-helpers');
const {
  comparePublished,
  loadCompiler,
  measure,
} = require('./session-helpers');
const {
  APPROVED,
  PACKAGES,
  directory,
  evaluate,
  openPackages,
  packageAt,
  place,
  removeAll,
} = require('./design-packages-support');

const compiler = loadCompiler();
const { props } = require('../../../core/src');
const { token } = compiler;
const ref = (name) => ['$resource', name];
const MODES = [
  'application-order',
  'property-specificity',
  'legacy-expand-shorthands',
];

let brand;
let ui;
beforeAll(() => {
  brand = packageAt(path.join(PACKAGES, 'brand'));
  ui = packageAt(path.join(PACKAGES, 'ui'));
});
afterAll(removeAll);

/** The files of a build, by name alone. A package is where its `url` says. */
const FILES = {
  file: (name, from = null) => ({
    name: `assets/${path.basename(name)}`,
    sha256: `${from?.root ?? ''}${name}`.length.toString(),
    type: path.extname(name).slice(1),
  }),
  package: (url) => {
    const { name = 'main', version = '1.0.0' } = Object.fromEntries(
      new URL(url).searchParams,
    );
    return {
      name,
      version,
      place: { root: `/${name}`, directory: `/${name}` },
    };
  },
};
const urlOf = (name, version = '1.0.0') =>
  `file:///x.js?name=${name}&version=${version}`;
// As a session does: the copy first, which reads an object without running it.
const build = (definition, options = {}) =>
  compiler.buildDesignSystem(compiler.snapshotDefinition(definition), options, {
    files: FILES,
  });
/** The definition of the project, with changes. */
const define = (more = {}) => ({
  systemId: 'app',
  packages: {
    brand: { ...brand, url: urlOf('brand', '1.2.0') },
    ui: { ...ui, url: urlOf('ui', '3.0.1') },
  },
  ...APPROVED,
  ...more,
});
const withPackage = (prefix, change) => {
  const { packages } = define();
  return {
    packages: { ...packages, [prefix]: { ...packages[prefix], ...change } },
  };
};
function refusalsOf(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics === undefined) throw error;
    return error.diagnostics;
  }
  return [];
}
const refusalOf = (definition) => {
  const [first] = refusalsOf(() => build(definition));
  return first;
};

// ------------------------------------------------------------ one system ---

/** The two packages and their project, as one author writes them by hand. */
const FLAT = {
  systemId: 'app',
  propertyDomains: { isolation: { values: ['isolate'] } },
  conditions: {
    hover: ':hover',
    wide: '@media (min-width: 60rem)',
  },
  tokens: {
    colors: {
      page: { value: '#eeeeee' },
      brand: {
        accent: { value: '#0055ff', meta: { description: 'Main actions.' } },
        soft: { ref: 'colors.brand.sentinelRaw' },
        sentinelRaw: { value: '#00aaff', visibility: 'private' },
      },
      ui: {
        surface: { ref: 'colors.brand.accent' },
        sentinelRaw: { value: '#cc0000', visibility: 'private' },
      },
    },
    spacing: { brand: { sm: { value: '4px' }, md: { value: '8px' } } },
    fontFamilies: {
      brand: { body: { value: [ref('brandInter'), 'sans-serif'] } },
    },
  },
  themes: {
    night: {
      extends: 'brand.dark',
      tokens: { colors: { ui: { surface: { value: '#111111' } } } },
    },
    'brand.dark': {
      tokens: { colors: { brand: { accent: { value: '#99ccff' } } } },
    },
  },
  resources: {
    brandInter: {
      kind: 'fontFace',
      value: {
        family: 'Acme Inter',
        faces: [{ src: [{ file: './files/inter.woff2' }] }],
      },
    },
    brandLogo: {
      kind: 'asset',
      value: { file: './files/logo.svg', svg: true },
    },
    brandUnused: {
      kind: 'asset',
      value: { file: 'files/unused.svg', svg: true },
    },
  },
  recipes: {
    link: { base: { color: token('colors.brand.accent') } },
    'brand.button': {
      meta: {
        description: 'Starts an action.',
        relations: [
          {
            relation: 'pairs-with',
            target: { token: 'colors.brand.accent' },
          },
        ],
      },
      base: {
        isolation: 'isolate',
        fontFamily: token('fontFamilies.brand.body'),
        color: {
          base: token('colors.brand.accent'),
          hover: token('colors.brand.sentinelRaw'),
        },
      },
      variants: {
        size: {
          sm: { padding: token('spacing.brand.sm') },
          md: {
            padding: {
              base: token('spacing.brand.sm'),
              wide: token('spacing.brand.md'),
            },
          },
        },
      },
      defaultVariants: { size: 'sm' },
    },
    'ui.button': {
      base: {
        backgroundColor: {
          base: token('colors.ui.surface'),
          hover: token('colors.ui.sentinelRaw'),
        },
      },
    },
    'ui.card': {
      slots: ['root', 'body'],
      base: { root: { display: 'flex' }, body: { opacity: 1 } },
    },
    'ui.sentinelPart': { visibility: 'private', base: { display: 'block' } },
  },
};
/**
 * What the project of `FLAT` writes with the packages. The class of a marker is
 * a hash of its name, which no one can write by hand, so it is left out here.
 */
const PROJECT = () =>
  define({
    ...withPackage('ui', {
      markers: undefined,
      conditions: { hover: ui.conditions.hover },
      recipes: {
        ...ui.recipes,
        card: {
          ...ui.recipes.card,
          base: { root: { display: 'flex' }, body: { opacity: 1 } },
        },
      },
    }),
    tokens: { colors: { page: FLAT.tokens.colors.page } },
    themes: { night: FLAT.themes.night },
    recipes: { link: FLAT.recipes.link },
    overrides: {
      tokens: { 'colors.ui.surface': { ref: 'colors.brand.accent' } },
    },
  });

/** The names of the resources of `FLAT`: one author writes no dot in them. */
const byHand = (text) =>
  text
    .replaceAll('.lift"', '-lift"')
    .replace(
      /"brand\.(inter|logo|unused)"/g,
      (_, name) => `"brand${name[0].toUpperCase()}${name.slice(1)}"`,
    );

/** What a design system gives, without what says that it has packages. */
function given(system) {
  const {
    packages,
    registryDigest: _digest,
    ...manifest
  } = JSON.parse(JSON.stringify(system.manifest));
  return {
    css: system.renderCss(),
    rules: system.injected,
    names: Object.keys(system.recipes),
    classes: JSON.stringify(system.recipes),
    themes: system.themeClasses,
    semantics: system.registry.semantics,
    manifest: JSON.parse(byHand(JSON.stringify(manifest))),
    packages,
  };
}

describe('one system', () => {
  test.each(MODES)(
    'packages give what one author writes by hand, in %s',
    (styleResolution) => {
      const { packages, ...composed } = given(
        build(PROJECT(), { styleResolution }),
      );
      const { packages: none, ...flat } = given(
        build(FLAT, { styleResolution }),
      );
      expect(composed).toEqual(flat);
      expect(none).toBeUndefined();
      expect(packages.map(({ digest: _, ...rest }) => rest)).toEqual([
        { prefix: 'brand', name: 'brand', version: '1.2.0' },
        { prefix: 'ui', name: 'ui', version: '3.0.1' },
      ]);
    },
  );

  test('the order of the packages does not change the refusals or the values', () => {
    const { packages, ...project } = PROJECT();
    const other = given(
      build({
        ...project,
        packages: { ui: packages.ui, brand: packages.brand },
      }),
    );
    const one = given(build(PROJECT()));
    expect(Object.keys(other.rules).sort()).toEqual(
      Object.keys(one.rules).sort(),
    );
    expect([...other.names].sort()).toEqual([...one.names].sort());
    // The same input twice is the same output.
    expect(given(build(PROJECT()))).toEqual(one);
  });

  test('a definition without packages is read as it is', () => {
    const copy = compiler.snapshotDefinition(FLAT);
    expect(compiler.composeDefinition(copy, null)).toBe(copy);
    expect(build(FLAT).manifest.packages).toBeUndefined();
    expect(build(FLAT).registry.packages).toBeUndefined();
  });

  test('a page cannot mix two systems, also with the same package in both', () => {
    const [one, two] = ['app', 'other'].map((systemId) =>
      compiler.toRuntimeRefs(
        build({ ...define(), systemId }).recipes['brand.button']({
          size: 'sm',
        }),
        systemId,
      ),
    );
    expect(props(one).className).toContain('x');
    expect(() => props(one, two)).toThrow(/different design systems/);
  });
});

// --------------------------------------------------------------- random ---

/** A small generator with a seed, so a failure can be run again. */
function randomOf(seed) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return {
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    int: (n) => Math.floor(next() * n),
  };
}

/**
 * One random system in the two forms. Each body is written by a function of the
 * names, so the flat form does not go through the composition of the compiler.
 */
function randomPair(seed) {
  const r = randomOf(seed);
  const color = () =>
    `#${(r.int(0xefffff) + 0x100000).toString(16).padStart(6, '0')}`;
  const length = () => `${1 + r.int(40)}px`;
  const conditions = {
    hover: ':hover',
    open: '[data-open]',
    wide: '@media (min-width: 700px)',
  };
  const prefixes = ['a', 'b-c', 'd_1'].slice(0, 1 + r.int(3));
  const parts = prefixes.map((prefix) => {
    // The same local names in each package.
    const colors = ['one', 'two', 'deep.three', 'four'].map((name, i) => ({
      name,
      // A public shadow holds the first one.
      isPrivate: i > 0 && r.chance(0.3),
      to: i > 0 && r.chance(0.4) ? r.int(i) : null,
      value: color(),
    }));
    const sizes = ['one', 'two'].map((name) => ({ name, value: length() }));
    const theme = r.chance(0.7) ? { of: r.int(4), value: color() } : null;
    const recipe = (name) => ({
      name,
      isPrivate: r.chance(0.2),
      base: [r.int(4), r.int(4), r.pick(Object.keys(conditions))],
      sizes: [r.int(2), r.int(2)],
      shadow: r.chance(0.5),
      child: r.pick(['none', 'both']),
    });
    const recipes = ['button', 'field'].map(recipe);
    const has = Object.keys(conditions).filter(
      (name) =>
        r.chance(0.5) || recipes.some(({ base: [, , used] }) => used === name),
    );
    return { prefix, colors, sizes, theme, recipes, has };
  });
  const setIn = (tree, name, value) => {
    const steps = name.split('.');
    let node = tree;
    for (const step of steps.slice(0, -1)) node = node[step] ??= {};
    node[steps.at(-1)] = value;
    return tree;
  };
  /** The body of a part, where `n(kind, name)` is the name that it writes. */
  const body = (part, n, overrides = {}) => {
    const c = (i) => n('token', `colors.${part.colors[i].name}`);
    const tokens = { colors: {}, spacing: {} };
    part.colors.forEach(({ name, isPrivate, to, value }) =>
      setIn(
        tokens.colors,
        name,
        overrides[name] ?? {
          ...(to === null ? { value } : { ref: c(to) }),
          ...(isPrivate ? { visibility: 'private' } : {}),
        },
      ),
    );
    part.sizes.forEach(({ name, value }) =>
      setIn(tokens.spacing, name, { value }),
    );
    return {
      tokens,
      theme:
        part.theme === null
          ? null
          : setIn({}, part.colors[part.theme.of].name, {
              value: part.theme.value,
            }),
      resources: {
        [n('resource', 'lift')]: {
          kind: 'shadow',
          value: [{ x: 0, y: 0, color: token(c(0)) }],
        },
      },
      recipes: Object.fromEntries(
        part.recipes.map((recipe) => [
          n('name', recipe.name),
          {
            ...(recipe.isPrivate ? { visibility: 'private' } : {}),
            base: {
              color: {
                base: token(c(recipe.base[0])),
                [recipe.base[2]]: token(c(recipe.base[1])),
              },
              ...(recipe.shadow
                ? { boxShadow: ref(n('resource', 'lift')) }
                : { opacity: 0.5 }),
            },
            variants: {
              size: Object.fromEntries(
                recipe.sizes.map((size, i) => [
                  `s${i}`,
                  {
                    padding: token(
                      n('token', `spacing.${part.sizes[size].name}`),
                    ),
                  },
                ]),
              ),
            },
            defaultVariants: { size: 's0' },
          },
        ]),
      ),
    };
  };
  const own = {
    page: { value: color() },
    accent: { ref: `colors.${prefixes[0]}.${'one'}` },
  };
  const publicOf = (part) =>
    part.colors.filter(({ isPrivate }) => !isPrivate).map(({ name }) => name);
  const overridden = {};
  for (const part of parts)
    for (const name of publicOf(part))
      if (r.chance(0.25))
        overridden[`${part.prefix}/${name}`] = r.chance(0.5)
          ? { value: color() }
          : { ref: 'colors.page' };
  const short = (kind, name) => name;
  const fullOf = (prefix) => (kind, name) =>
    kind === 'token'
      ? name.replace('.', `.${prefix}.`)
      : `${prefix}${kind === 'resource' ? '-' : '.'}${name}`;

  const projectTheme = {
    extends: null,
    tokens: { colors: { page: { value: color() } } },
  };
  const parent = parts.find(({ theme }) => theme !== null);
  if (parent !== undefined) projectTheme.extends = `${parent.prefix}.dim`;
  else delete projectTheme.extends;
  const base = {
    systemId: 'random',
    conditions: { hover: ':hover' },
    recipes: { own: { base: { color: token('colors.page') } } },
  };
  const packages = Object.fromEntries(
    parts.map((part) => {
      const { theme, ...rest } = body(part, short);
      return [
        part.prefix,
        {
          format: 1,
          url: urlOf(part.prefix),
          conditions: Object.fromEntries(
            part.has.map((name) => [name, conditions[name]]),
          ),
          ...rest,
          ...(theme === null
            ? {}
            : { themes: { dim: { tokens: { colors: theme } } } }),
        },
      ];
    }),
  );
  const composed = {
    ...base,
    tokens: { colors: { ...own } },
    themes: { mine: projectTheme },
    packages,
    overrides: {
      tokens: Object.fromEntries(
        Object.entries(overridden).map(([key, value]) => [
          `colors.${key.replace('/', '.')}`,
          value,
        ]),
      ),
    },
  };
  const flat = {
    ...base,
    conditions: { hover: ':hover' },
    tokens: { colors: { ...own }, spacing: {} },
    themes: { mine: projectTheme },
    recipes: { ...base.recipes },
    resources: {},
  };
  for (const part of parts) {
    const { prefix } = part;
    const written = body(
      part,
      fullOf(prefix),
      Object.fromEntries(
        Object.entries(overridden)
          .filter(([key]) => key.startsWith(`${prefix}/`))
          .map(([key, value]) => [key.slice(prefix.length + 1), value]),
      ),
    );
    flat.tokens.colors[prefix] = written.tokens.colors;
    flat.tokens.spacing[prefix] = written.tokens.spacing;
    if (written.theme !== null)
      flat.themes[`${prefix}.dim`] = {
        tokens: { colors: { [prefix]: written.theme } },
      };
    Object.assign(flat.recipes, written.recipes);
    Object.assign(flat.resources, written.resources);
    for (const name of part.has) flat.conditions[name] ??= conditions[name];
  }
  return { composed, flat };
}

const SEEDS = Array.from({ length: 60 }, (_, i) => 7919 * (i + 1));

/** Each recipe in each theme: the classes that a page puts on an element. */
const rowsOf = (system) =>
  [null, ...Object.keys(system.themes)].flatMap((theme) =>
    Object.keys(system.recipes)
      .filter((name) => system.registry.recipes[name].visibility !== 'private')
      .flatMap((name) =>
        (name === 'own' ? [{}] : [{ size: 's0' }, { size: 's1' }]).map(
          (selection) => {
            const chosen = system.recipes[name](selection);
            return system.props(
              ...(theme === null ? [] : [system.themes[theme]]),
              chosen,
            ).className;
          },
        ),
      ),
  );

test.each(MODES)(
  'random systems are the same in the two forms, in %s',
  (styleResolution) => {
    for (const seed of SEEDS) {
      const { composed, flat } = randomPair(seed);
      const [left, right] = [composed, flat].map((definition) => {
        const system = build(definition, { styleResolution });
        const { packages: _, ...facts } = given(system);
        return { ...facts, rows: rowsOf(system) };
      });
      expect([seed, left]).toEqual([seed, right]);
    }
  },
);

test('the computed values of the two forms are the same in Chromium', () => {
  const pages = MODES.flatMap((styleResolution, mode) =>
    SEEDS.slice(mode * 8, mode * 8 + 8).map((seed) => {
      const { composed, flat } = randomPair(seed);
      return [composed, flat].map((definition) => {
        const system = build(definition, { styleResolution });
        return { css: system.renderCss(), rows: rowsOf(system) };
      });
    }),
  );
  const count = pages.reduce((sum, [{ rows }]) => sum + rows.length, 0);
  expect(count).toBeGreaterThan(150);
  const html = `<!doctype html><title>pending</title><body><script>
const read = ({ css, rows }) => {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = css;
  const out = rows.flatMap((className) => [false, true].map((open) => {
    const node = document.body.appendChild(document.createElement('div'));
    node.className = className;
    node.toggleAttribute('data-open', open);
    const computed = getComputedStyle(node);
    const values = [...computed].map((name) => name + ':' + computed.getPropertyValue(name)).join(';');
    node.remove();
    return values;
  }));
  style.remove();
  return out;
};
const plain = read({ css: '', rows: [''] })[0];
let elements = 0, changed = 0; const differences = [];
for (const [left, right] of ${JSON.stringify(pages).replaceAll('<', '\\u003c')}) {
  const a = read(left), b = read(right);
  elements += a.length;
  a.forEach((values, i) => { if (values !== plain) changed += 1; if (values !== b[i]) differences.push(i); });
}
document.title = JSON.stringify({ elements, changed, differences });
</script>`;
  const profile = directory('pms-packages-browser-');
  const file = path.join(profile, 'page.html');
  fs.writeFileSync(file, html);
  const child = spawnSync(
    process.env.PMS_CHROMIUM ?? 'chromium',
    [
      '--headless',
      '--disable-gpu',
      '--dump-dom',
      `--user-data-dir=${profile}`,
      pathToFileURL(file).href,
    ],
    { encoding: 'utf8', timeout: 50000 },
  );
  if (child.status !== 0) throw new Error(child.stderr || String(child.error));
  const report = JSON.parse(child.stdout.match(/<title>(.*?)<\/title>/s)[1]);
  expect(report).toEqual({
    elements: 2 * count,
    changed: 2 * count,
    differences: [],
  });
}, 60000);

// ------------------------------------------------------------- refusals ---

const color = (value) => ({ value });
const INTER = () => define().packages.brand.resources.inter;
const only = (names) => ({ approvedResources: names });

/**
 * `[name, definition, code, reason, path, text, solution]`: the solution is what
 * the message says to write, and it compiles.
 */
const REFUSALS = () => [
  [
    'a resource with a file that the project did not approve',
    define(only(['brand.logo'])),
    'PMS_INVALID_DEFINITION',
    'approval-missing',
    ['approvedResources'],
    "write approvedResources: ['brand.logo', 'brand.inter', 'brand.unused']",
    define(only(['brand.logo', 'brand.inter', 'brand.unused'])),
  ],
  // A family name is not hashed: `Helvetica` of a package is the one of a page.
  ...[
    ['a local font', { local: 'Comic Sans MS' }],
    ['an address', { url: 'https://cdn.example/inter.woff2' }],
  ].map(([name, source]) => {
    const definition = (approved) =>
      define({
        ...withPackage('brand', {
          resources: {
            ...brand.resources,
            inter: {
              kind: 'fontFace',
              value: { family: 'Helvetica', faces: [{ src: [source] }] },
            },
            // Another name for it writes nothing more, so it has no approval.
            again: { kind: 'fontFace', value: ['$resource', 'inter'] },
          },
        }),
        ...only(approved),
        resourceOrigins: ['https://cdn.example'],
      });
    return [
      `a font face without a file that the project did not approve: ${name}`,
      definition(['brand.logo', 'brand.unused']),
      'PMS_INVALID_DEFINITION',
      'approval-missing',
      ['approvedResources'],
      "write approvedResources: ['brand.logo', 'brand.unused', 'brand.inter']",
      definition(['brand.logo', 'brand.unused', 'brand.inter']),
    ];
  }),
  [
    'an approval of nothing',
    define(only([...APPROVED.approvedResources, 'brand.nothing'])),
    'PMS_INVALID_DEFINITION',
    'approval-unknown',
    ['approvedResources', 3],
    'Remove it',
    define(),
  ],
  [
    'a private resource with a file',
    define(
      withPackage('brand', {
        resources: {
          ...brand.resources,
          inter: { ...INTER(), visibility: 'private' },
        },
      }),
    ),
    'PMS_INVALID_DEFINITION',
    'approval-private',
    ['packages', 'brand', 'resources', { index: 0 }],
    'must be public',
    define(),
  ],
  [
    'a value outside the vocabulary of the project',
    define({ propertyDomains: undefined }),
    'PMS_INVALID_PROPERTY_DOMAIN',
    null,
    null,
    "write isolation: { values: ['isolate'] } in propertyDomains",
    define({ propertyDomains: { isolation: { values: ['isolate'] } } }),
  ],
  [
    'a reset that only the package wants',
    define(withPackage('ui', { needs: { reset: 'base' } })),
    'PMS_INVALID_PROPERTY_DOMAIN',
    null,
    null,
    "reset: 'base'",
    define({
      ...withPackage('ui', { needs: { reset: 'base' } }),
      reset: 'base',
    }),
  ],
  [
    'a token of the project under the prefix of a package',
    define({ tokens: { colors: { brand: { accent: color('red') } } } }),
    'PMS_INVALID_DEFINITION',
    'package-name',
    ['tokens'],
    '`overrides.tokens`',
    define({
      overrides: { tokens: { 'colors.brand.accent': color('#ff0000') } },
    }),
  ],
  [
    'a recipe of the project with the name of one of a package',
    define({ recipes: { 'brand.button': { base: { opacity: 1 } } } }),
    'PMS_INVALID_DEFINITION',
    'package-name',
    ['recipes'],
    'another name',
    define({ recipes: { 'app.button': { base: { opacity: 1 } } } }),
  ],
  [
    'two meanings of one condition, of two packages',
    define(
      withPackage('ui', { conditions: { hover: ':hover:not(:disabled)' } }),
    ),
    'PMS_UNKNOWN_CONDITION',
    'condition-conflict',
    ['packages', 'ui', 'conditions', 'hover'],
    '`overrides.conditions`',
    define({
      ...withPackage('ui', {
        conditions: { ...ui.conditions, hover: ':hover:not(:disabled)' },
      }),
      overrides: { conditions: { hover: ':hover:not(:disabled)' } },
      ...{ recipes: {} },
    }),
  ],
  [
    'two meanings of one condition, the project has one',
    define({ conditions: { wide: '@media (min-width: 64rem)' } }),
    'PMS_UNKNOWN_CONDITION',
    'condition-conflict',
    ['packages', 'brand', 'conditions', 'wide'],
    'remove it from `conditions`',
    define({
      overrides: { conditions: { wide: '@media (min-width: 64rem)' } },
    }),
  ],
  [
    'an override of a group',
    define({ overrides: { tokens: { 'spacing.brand': color('1px') } } }),
    'PMS_INVALID_DEFINITION',
    'override-group',
    ['overrides', 'tokens', 'spacing.brand'],
    'spacing.brand.sm, spacing.brand.md',
    define({ overrides: { tokens: { 'spacing.brand.md': color('1px') } } }),
  ],
  [
    'an override of nothing',
    define({ overrides: { tokens: { 'colors.brand.acent': color('red') } } }),
    'PMS_INVALID_DEFINITION',
    'override-missing',
    ['overrides', 'tokens', 'colors.brand.acent'],
    'no package gives this one',
    define({
      overrides: { tokens: { 'colors.brand.accent': color('#ff0000') } },
    }),
  ],
  [
    'an override of a recipe',
    define({ overrides: { recipes: {} } }),
    'PMS_INVALID_DEFINITION',
    'override-shape',
    ['overrides'],
    'write another one',
    define({ recipes: { own: { base: { opacity: 1 } } } }),
  ],
  [
    'an override by a function',
    define({ overrides: { tokens: { 'colors.brand.accent': () => 'red' } } }),
    'PMS_INVALID_DEFINITION',
    'function',
    null,
    '',
    define({
      overrides: { tokens: { 'colors.brand.accent': color('#ff0000') } },
    }),
  ],
  [
    'an override that changes who sees the token',
    define({
      overrides: {
        tokens: {
          'colors.brand.accent': { value: 'red', visibility: 'private' },
        },
      },
    }),
    'PMS_INVALID_DEFINITION',
    'override-shape',
    ['overrides', 'tokens', 'colors.brand.accent'],
    'value, ref, meta',
    define({
      overrides: { tokens: { 'colors.brand.accent': color('#ff0000') } },
    }),
  ],
  [
    'an override of another kind of resource',
    define({
      overrides: {
        resources: { 'brand.logo': { kind: 'gradient', value: 'none' } },
      },
    }),
    'PMS_INVALID_DEFINITION',
    'override-kind',
    ['overrides', 'resources', 'brand.logo'],
    '"asset"',
    define({
      approvedResources: ['brand.inter', 'brand.unused'],
      overrides: {
        resources: {
          'brand.logo': { kind: 'asset', value: { file: 'own.png' } },
        },
      },
    }),
  ],
  [
    'an override of another kind of condition',
    define({ overrides: { conditions: { wide: ':hover' } } }),
    'PMS_INVALID_DEFINITION',
    'override-kind',
    ['overrides', 'conditions', 'wide'],
    '@media',
    define({ overrides: { conditions: { wide: '@media (min-width: 1px)' } } }),
  ],
  [
    'an override beside a declaration',
    define({
      conditions: { wide: '@media (min-width: 60rem)' },
      overrides: { conditions: { wide: '@media (min-width: 1px)' } },
    }),
    'PMS_INVALID_DEFINITION',
    'override-twice',
    ['overrides', 'conditions', 'wide'],
    'Keep the override alone',
    define({ overrides: { conditions: { wide: '@media (min-width: 1px)' } } }),
  ],
  [
    'a package that is not there',
    define({ packages: { brand: undefined } }),
    'PMS_INVALID_DEFINITION',
    'package-missing',
    ['packages', 'brand'],
    'default export',
    define(),
  ],
  [
    'a definition in place of a package',
    define({ packages: { brand: { tokens: {} } } }),
    'PMS_INVALID_DEFINITION',
    'package-form',
    ['packages', 'brand'],
    'definePackage(',
    define(),
  ],
  [
    'a package of a later format',
    define(withPackage('ui', { format: 2 })),
    'PMS_INVALID_DEFINITION',
    'package-format',
    ['packages', 'ui', 'format'],
    'this compiler reads 1',
    define(),
  ],
  [
    'two versions of one package',
    define({
      packages: {
        ...define().packages,
        old: { ...brand, url: urlOf('brand', '1.1.0') },
      },
    }),
    'PMS_INVALID_DEFINITION',
    'package-twice',
    ['packages', 'old'],
    'in the versions 1.2.0 and 1.1.0',
    define(),
  ],
  [
    'a package in a package',
    define(withPackage('ui', { packages: { brand } })),
    'PMS_INVALID_DEFINITION',
    'package-field',
    ['packages', 'ui'],
    '`overrides`',
    define(),
  ],
  ...[
    'systemId',
    'propertyDomains',
    'patterns',
    'resourceOrigins',
    'enhancements',
    'reset',
    'meta',
  ].map((field) => [
    `${field} in a package`,
    define(withPackage('ui', { [field]: 'x' })),
    'PMS_INVALID_DEFINITION',
    'package-field',
    ['packages', 'ui'],
    `A package has no ${field}.`,
    define(),
  ]),
  [
    'approvals without packages',
    { systemId: 'app', approvedResources: [] },
    'PMS_INVALID_DEFINITION',
    'package-missing',
    ['approvedResources'],
    '`packages`',
    { systemId: 'app' },
  ],
  [
    'an unknown name of a package',
    define({
      recipes: { a: { base: { color: token('colors.brand.acent') } } },
    }),
    'PMS_UNKNOWN_TOKEN',
    'package-reference',
    ['recipes', 'a', 'base', 'color'],
    'gives no public token',
    define({
      recipes: { a: { base: { color: token('colors.brand.accent') } } },
    }),
  ],
  [
    'an address that no origin of the project allows',
    define({
      ...withPackage('ui', {
        resources: {
          far: {
            kind: 'asset',
            value: { url: 'https://cdn.example.com/a.png' },
          },
        },
      }),
    }),
    'PMS_INVALID_RESOURCE',
    null,
    null,
    'https://cdn.example.com',
    define({
      ...withPackage('ui', {
        resources: {
          far: {
            kind: 'asset',
            value: { url: 'https://cdn.example.com/a.png' },
          },
        },
      }),
      resourceOrigins: ['https://cdn.example.com'],
    }),
  ],
];

describe('refusals', () => {
  test('each one is located, and what it says to write compiles', () => {
    for (const [
      name,
      definition,
      code,
      reason,
      at,
      text,
      solution,
    ] of REFUSALS()) {
      const found = refusalOf(definition);
      expect([name, found?.code, found?.context.reason ?? null]).toEqual([
        name,
        code,
        reason ?? found?.context.reason ?? null,
      ]);
      if (at !== null) expect([name, found.context.path]).toEqual([name, at]);
      expect(found.message).toContain(text);
      expect([name, refusalOf(solution)?.message]).toEqual([name, undefined]);
    }
  });

  test('a fault inside a package names the package, its version and the prefix', () => {
    const says =
      'It is in the package "ui" 3.0.1, under the prefix "ui": the project cannot edit it.';
    for (const [change, code] of [
      [{ recipes: { a: { base: { color: 'red' } } } }, 'PMS_FORBIDDEN_VALUE'],
      [
        { recipes: { a: { base: { color: token('colors.no') } } } },
        'PMS_UNKNOWN_TOKEN',
      ],
      [
        { tokens: { colors: { a: { ref: 'colors.no' } } } },
        'PMS_UNKNOWN_TOKEN',
      ],
      // It cannot name what another package gives.
      [
        { recipes: { a: { base: { color: token('colors.brand.accent') } } } },
        'PMS_UNKNOWN_TOKEN',
      ],
      [
        {
          recipes: { a: { base: {}, meta: { related: 1 } } },
        },
        'PMS_INVALID_METADATA',
      ],
    ]) {
      const found = refusalOf(define(withPackage('ui', change)));
      expect([change, found.code]).toEqual([change, code]);
      expect(found.message).toContain(says);
      expect(found.context.package).toEqual({
        prefix: 'ui',
        name: 'ui',
        version: '3.0.1',
      });
    }
  });
});

describe('private names', () => {
  // A private name, and one that does not exist, are one refusal.
  test('the project and the other packages reach none', () => {
    const reach = (name) => [
      define({ recipes: { a: { base: { color: token(name) } } } }),
      define({ tokens: { colors: { a: { ref: name } } } }),
      define({ overrides: { tokens: { [name]: color('red') } } }),
      define({
        overrides: { tokens: { 'colors.ui.surface': { ref: name } } },
      }),
      define({
        themes: {
          t: {
            tokens: {
              colors: { brand: { [name.split('.')[2]]: color('red') } },
            },
          },
        },
      }),
      define({
        resources: {
          s: { kind: 'shadow', value: [{ x: 0, y: 0, color: token(name) }] },
        },
      }),
    ];
    const absent = reach('colors.brand.sentinelNot');
    reach('colors.brand.sentinelRaw').forEach((definition, i) => {
      const found = refusalOf(definition);
      const other = refusalOf(absent[i]);
      expect(found).toBeDefined();
      expect(JSON.stringify(found).replaceAll('Raw', 'Not')).toBe(
        JSON.stringify(other),
      );
    });
  });

  test('a refusal inside a package names no private entity', () => {
    for (const change of [
      {
        recipes: {
          sentinelPart: { visibility: 'private', base: { color: 'red' } },
        },
      },
      {
        tokens: {
          colors: {
            sentinelRaw: { ref: 'colors.sentinelNot', visibility: 'private' },
          },
        },
      },
      {
        resources: {
          sentinelFont: {
            kind: 'shadow',
            value: [{ x: 0, y: 'bad', color: token('colors.surface') }],
            visibility: 'private',
          },
        },
      },
      {
        recipes: {
          a: {
            meta: { description: 'Over colors sentinelRaw.' },
            base: { opacity: 1 },
          },
        },
      },
      {
        conditions: {
          hover: {
            selector: ':hover',
            meta: { usage: ['colors.sentinelRaw'] },
          },
        },
      },
    ]) {
      const found = refusalsOf(() => build(define(withPackage('ui', change))));
      expect(found.length).toBeGreaterThan(0);
      expect(JSON.stringify(found)).not.toMatch(/sentinel/i);
    }
  });
});

// -------------------------------------------------------------- hostile ---

describe('hostile packages', () => {
  const shared = (depth) => {
    let node = { value: 'x' };
    for (let i = 0; i < depth; i++) node = { a: node, b: node };
    return node;
  };
  const looped = {};
  looped.self = looped;
  const trap = () => {
    throw new Error('SENTINEL-RAN');
  };
  const CASES = [
    [
      'a getter',
      {
        get tokens() {
          return trap();
        },
      },
    ],
    [
      'a getter below',
      {
        recipes: {
          a: {
            get base() {
              return trap();
            },
          },
        },
      },
    ],
    ['a proxy', { tokens: new Proxy({}, { ownKeys: trap, get: trap }) }],
    [
      '__proto__',
      JSON.parse('{"tokens":{"colors":{"__proto__":{"value":"red"}}}}'),
    ],
    [
      '__proto__ as a recipe',
      JSON.parse('{"recipes":{"__proto__":{"base":{}}}}'),
    ],
    ['constructor as a recipe', { recipes: { constructor: { base: {} } } }],
    ['shared objects', { tokens: { colors: shared(40) } }],
    ['a loop', { tokens: { colors: looped } }],
    ['a function', { recipes: { a: trap } }],
    ['a control character', { recipes: { 'a\u0007b': { base: {} } } }],
    [
      'an escape of the terminal',
      { tokens: { colors: { '\u001b[2J': color('red') } } },
    ],
    ['a long name', { recipes: { ['a'.repeat(5000)]: { base: {} } } }],
    ['markers that are no list', { markers: 'card' }],
    ['a number as tokens', { tokens: 1 }],
    ['a list as recipes', { recipes: [] }],
    ['needs that are no object', { needs: 'all' }],
    ['needs of more', { needs: { resourceOrigins: ['https://a.example'] } }],
    ['a format as a text', { format: '1' }],
    ['a base theme', { themes: { base: { tokens: {} } } }],
  ];

  test.each(CASES)(
    '%s is refused in short and runs nothing',
    (_name, change) => {
      const { packages } = define();
      const own = Object.defineProperties(
        { ...packages.ui },
        Object.getOwnPropertyDescriptors(change),
      );
      const found = refusalsOf(() =>
        build(define({ packages: { ...packages, ui: own } })),
      );
      const text = JSON.stringify(found);
      expect(found.length).toBeGreaterThan(0);
      expect(text).not.toContain('SENTINEL-RAN');
      expect(text.length).toBeLessThan(20000);
      for (const { message } of found) {
        // eslint-disable-next-line no-control-regex
        expect(message).not.toMatch(/[\u0000-\u0008\u001b]/);
        expect(message.length).toBeLessThan(1500);
      }
      expect({}.value).toBeUndefined();
    },
  );

  test.each([
    '',
    '1a',
    'a.b',
    'a b',
    '__proto__',
    'constructor',
    'base',
    'value',
    'a\u0000',
    'a'.repeat(33),
  ])('%j is no prefix', (prefix) => {
    const packages = JSON.parse(`{${JSON.stringify(prefix)}:null}`);
    packages[prefix] !== null ||
      Object.defineProperty(packages, prefix, {
        value: define().packages.ui,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    const found = refusalOf(define({ packages, approvedResources: [] }));
    expect(found.context.reason).toBe('package-prefix');
  });
});

// -------------------------------------------------- files and sessions ---

const errorsOf = (validation) =>
  validation.diagnostics.filter(({ severity }) => severity === 'error');
const accept = (project, changes) => {
  const validation = project.revise(changes);
  expect(errorsOf(validation)).toEqual([]);
  return validation;
};

describe('a published project', () => {
  test('it owns the files of the packages that the page uses, once', () => {
    const project = openPackages();
    accept(project);
    const outputs = project.outputs();
    const assets = Object.keys(outputs).filter((file) =>
      file.startsWith('assets/'),
    );
    expect(assets).toHaveLength(1);
    expect(outputs[assets[0]]).toBe('wOF2 brand');
    expect(outputs['styles.css'].split(assets[0])).toHaveLength(2);
    // The image of a package is a name that a page can use.
    fs.writeFileSync(
      path.join(project.project, 'src/logo.js'),
      `import { create, props } from '../generated/design.pandamstyle';
const s = create({ a: { backgroundImage: ['$resource', 'brand.logo'] } });
export const logo = props(s.a);
`,
    );
    accept(project);
    expect(
      fs.readdirSync(path.join(project.outDir, 'assets')).sort(),
    ).toHaveLength(2);
    expect(comparePublished(project).findings).toEqual([]);
  });

  test('the identity is in the manifest and in the report, and no path is', () => {
    const [one, two] = [
      openPackages(),
      openPackages(undefined, { workspace: true }),
    ].map((project) => {
      accept(project);
      const outputs = project.outputs();
      for (const [file, text] of Object.entries(outputs)) {
        expect([file, text.includes(project.at.brand)]).toEqual([file, false]);
        expect([file, /node_modules|libs\/brand/.test(text)]).toEqual([
          file,
          false,
        ]);
      }
      const { packages } = JSON.parse(outputs['manifest.json']);
      expect(packages.map(({ digest: _, ...rest }) => rest)).toEqual([
        { prefix: 'brand', name: '@acme/brand', version: '1.2.0' },
        { prefix: 'ui', name: '@acme/ui', version: '3.0.1' },
      ]);
      expect(packages[0].digest).toMatch(/^(?:sha256:)?[0-9a-f]{16,64}$/);
      expect(JSON.parse(outputs['build-report.json']).packages).toEqual(
        packages,
      );
      const { 'build-report.json': _report, ...stable } = outputs;
      return stable;
    });
    // Two checkouts in different directories, one of them with other links.
    expect(two).toEqual(one);
  });

  test('a private name of a package is in no output', () => {
    const project = openPackages();
    accept(project);
    for (const [file, text] of Object.entries(project.outputs()))
      expect([file, /sentinel/i.test(text)]).toEqual([file, false]);
    fs.writeFileSync(
      path.join(project.project, 'src/page.js'),
      `import { create, token } from '../generated/design.pandamstyle';
create({ a: { color: token('colors.brand.sentinelRa'), display: 'x' } });
`,
    );
    const { ok, diagnostics } = project.revise();
    expect(ok).toBe(false);
    expect(
      JSON.stringify(diagnostics).replaceAll('sentinelRa', ''),
    ).not.toMatch(/w["'.]|sentinel/);
  });

  test('a file is found below the package only', () => {
    const outside = directory();
    fs.writeFileSync(path.join(outside, 'a.svg'), '<svg xmlns="x"/>');
    const cases = {
      '../../../secret.svg': 'file-outside',
      '/etc/passwd': 'file-path',
      'files\\logo.svg': 'file-path',
      'files/no.svg': 'file-missing',
      'files/out.svg': 'file-outside',
      'out/a.svg': 'file-outside',
      'files/in.svg': null,
    };
    for (const [file, reason] of Object.entries(cases)) {
      const project = openPackages(({ brand: own, ui: other }) => ({
        systemId: 'app',
        packages: {
          brand: {
            ...own,
            resources: {
              ...own.resources,
              logo: { kind: 'asset', value: { file, svg: true } },
            },
          },
          ui: other,
        },
        ...APPROVED,
      }));
      fs.writeFileSync(path.join(project.root, 'secret.svg'), '<svg/>');
      const files = path.join(project.at.brand, 'files');
      fs.symlinkSync(path.join(outside, 'a.svg'), path.join(files, 'out.svg'));
      fs.symlinkSync(outside, path.join(project.at.brand, 'out'));
      fs.symlinkSync('logo.svg', path.join(files, 'in.svg'));
      const [first] = errorsOf(project.revise());
      expect([file, first?.context.reason ?? null]).toEqual([file, reason]);
      if (reason === null) continue;
      expect(first.message).toContain('"@acme/brand" 1.2.0');
      const text = JSON.stringify(first);
      expect(text).not.toContain(project.root);
      expect(text).not.toContain(outside);
    }
  });

  test('a package that is linked from elsewhere has its own root', () => {
    const elsewhere = directory();
    const project = openPackages();
    fs.renameSync(project.at.brand, path.join(elsewhere, 'brand'));
    fs.symlinkSync(path.join(elsewhere, 'brand'), project.at.brand);
    accept(project, { definition: project.reload() });
    expect(fs.readdirSync(path.join(project.outDir, 'assets'))).toHaveLength(1);
    expect(
      Object.values(project.outputs()).some((text) => text.includes(elsewhere)),
    ).toBe(false);
  });

  test.each([
    ['no url', (own) => ({ ...own, url: undefined }), 'package-url'],
    [
      'an address',
      (own) => ({ ...own, url: 'https://a.example/x.js' }),
      'package-url',
    ],
    [
      'a module that is not there',
      (own) => ({ ...own, url: `${own.url}x` }),
      'package-url',
    ],
  ])('%s is refused', (_name, change, reason) => {
    const project = openPackages(({ brand: own, ui: other }) => ({
      systemId: 'app',
      packages: { brand: change(own), ui: other },
      ...APPROVED,
    }));
    const [first] = errorsOf(project.revise());
    expect(first.context.reason).toBe(reason);
    expect(first.context.path).toEqual(['packages', 'brand', 'url']);
    expect(JSON.stringify(first)).not.toContain(project.root);
  });

  test.each([
    ['none', null],
    ['no JSON', '{'],
    ['a list', '[]'],
    ['no version', '{"name":"@acme/brand"}'],
    ['a name that is a path', '{"name":"../x","version":"1.0.0"}'],
    ['a control character', '{"name":"a\\u0007","version":"1.0.0"}'],
    ['a long version', `{"name":"a","version":"1.0.0-${'a'.repeat(200)}"}`],
  ])('a package.json with %s is refused', (_name, text) => {
    const project = openPackages();
    const file = path.join(project.at.brand, 'package.json');
    if (text === null) fs.rmSync(file);
    else fs.writeFileSync(file, text);
    const [first] = errorsOf(project.revise());
    expect(first.context.reason).toBe('package-json');
    expect(first.message).toContain('valid name and version');
  });

  test('the project itself is no package', () => {
    const project = openPackages();
    fs.writeFileSync(
      path.join(project.project, 'package.json'),
      '{"name":"app","version":"1.0.0"}',
    );
    fs.writeFileSync(path.join(project.project, 'own.js'), '');
    const definition = project.reload();
    definition.packages.ui.url = pathToFileURL(
      path.join(project.project, 'own.js'),
    ).href;
    const [first] = errorsOf(project.revise({ definition }));
    expect(first.context.reason).toBe('package-json');
  });
});

describe('a revision', () => {
  const edit = (file, from, to) => {
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toContain(from);
    fs.writeFileSync(file, text.replace(from, to));
  };

  test('each edit of a package gives what a cold build gives', () => {
    const project = openPackages(undefined, { workspace: true });
    accept(project);
    const css = () => project.read('styles.css');
    expect(css()).toContain('#0055ff');
    const steps = [
      // In a module that the package imports.
      [
        'palette.js',
        '#0055ff',
        '#0066ff',
        () => expect(css()).toContain('#0066ff'),
      ],
      ['index.js', "'8px'", "'9px'", () => expect(css()).toContain('9px')],
      ['index.js', 'Main actions.', 'Main links.', () => {}],
      [
        'index.js',
        "sm: { value: '4px' }",
        "sm: { ref: 'spacing.md' }",
        () => {},
      ],
      [
        'package.json',
        '1.2.0',
        '1.3.0',
        () =>
          expect(
            JSON.parse(project.read('manifest.json')).packages[0].version,
          ).toBe('1.3.0'),
      ],
    ];
    for (const [file, from, to, check] of steps) {
      edit(path.join(project.at.brand, file), from, to);
      accept(project, { definition: project.reload() });
      check();
      expect([file, to, comparePublished(project).findings]).toEqual([
        file,
        to,
        [],
      ]);
    }
  });

  test('files that are old are not read again, and another version is a cold start', () => {
    // Two seconds after its last change, the state of a file is enough.
    const later = Date.now() + 10_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    try {
      const project = openPackages();
      accept(project);
      const page = path.join(project.project, 'src/page.js');
      const { counters } = measure(() => {
        for (const text of ['one', 'two']) {
          fs.appendFileSync(page, `// ${text}\n`);
          accept(project);
        }
      });
      expect(counters.package_file_reads ?? 0).toBe(0);
      expect(counters.design_system_builds ?? 0).toBe(0);
      // An edit of the project builds the system with the same packages.
      const definition = { ...project.reload(), conditions: { x: ':focus' } };
      project.define(definition);
      accept(project, { definition });
      expect(comparePublished(project).findings).toEqual([]);

      edit(path.join(project.at.brand, 'package.json'), '1.2.0', '2.0.0');
      const version = measure(() => accept(project, { definition }));
      expect(version.counters.full_fallback).toBe(1);
      expect(
        JSON.parse(project.read('manifest.json')).packages[0].version,
      ).toBe('2.0.0');
      expect(comparePublished(project).findings).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });

  test('what changes while a build runs is in the next one, and in no part of this one', () => {
    const project = openPackages(undefined, { workspace: true });
    const { session, at } = project;
    session.applyChanges({ initial: true });
    expect(session.validate().ok).toBe(true);
    const font = path.join(at.brand, 'files/inter.woff2');
    const before = fs.readFileSync(font);
    fs.writeFileSync(font, 'wOF2 while the build runs');
    edit(path.join(at.ui, 'package.json'), '3.0.1', '3.0.2');
    session.compile();
    const state = () => {
      const [name] = fs
        .readdirSync(path.join(project.outDir, 'assets'))
        .filter((file) => file.endsWith('.woff2'));
      const { packages } = JSON.parse(project.read('manifest.json'));
      return [
        fs.readFileSync(path.join(project.outDir, 'assets', name)),
        packages[1].version,
      ];
    };
    expect(state()).toEqual([before, '3.0.1']);
    accept(project, { definition: project.reload() });
    expect(state()).toEqual([
      Buffer.from('wOF2 while the build runs'),
      '3.0.2',
    ]);
    expect(comparePublished(project).findings).toEqual([]);
  });

  test('a refused edit keeps the last output, and the next one is as cold', () => {
    const project = openPackages(undefined, { workspace: true });
    accept(project);
    const before = project.outputs();
    const file = path.join(project.at.ui, 'index.js');
    edit(file, "token('colors.surface')", "'red'");
    const refused = project.revise({ definition: project.reload() });
    expect(refused.ok).toBe(false);
    expect(refused.diagnostics[0].message).toContain('"@acme/ui" 3.0.1');
    expect(project.outputs()).toEqual(before);
    edit(file, "'red'", "token('colors.surface')");
    accept(project, { definition: project.reload() });
    expect(comparePublished(project).findings).toEqual([]);
  });

  test('many versions of a package keep the bytes of the last one alone', () => {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    const project = openPackages();
    const font = path.join(project.at.brand, 'files/inter.woff2');
    const manifest = path.join(project.at.brand, 'package.json');
    const held = (from, to) => {
      for (let i = from; i < to; i++) {
        const bytes = Buffer.alloc(2_000_000, i);
        bytes.write('wOF2');
        fs.writeFileSync(font, bytes);
        fs.writeFileSync(
          manifest,
          `{"name":"@acme/brand","version":"2.0.${i}"}`,
        );
        accept(project);
      }
      gc();
      return process.memoryUsage().arrayBuffers;
    };
    const start = held(0, 5);
    // Each revision has another file of two megabytes.
    expect(held(5, 35) - start).toBeLessThan(10_000_000);
    expect(comparePublished(project).findings).toEqual([]);
  });

  test('a file of a package that changes is read again', () => {
    const project = openPackages();
    accept(project);
    const font = path.join(project.at.brand, 'files/inter.woff2');
    fs.writeFileSync(font, 'wOF2 other');
    accept(project);
    const [name] = fs.readdirSync(path.join(project.outDir, 'assets'));
    expect(project.read(`assets/${name}`)).toBe('wOF2 other');
    expect(comparePublished(project).findings).toEqual([]);
  });
});

test('the examples of the reference are accepted as they are written', () => {
  const text = fs.readFileSync(
    path.resolve(__dirname, '../../../../docs/reference/packages.md'),
    'utf8',
  );
  const [brandText, plain, overridden, ...others] = [
    ...text.matchAll(/^```js package\n([^]*?)^```$/gm),
  ].map(([, body]) => body);
  expect(others).toEqual([]);
  const root = directory();
  const write = (name, body) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };
  const install = (name, body) => {
    const at = `app/node_modules/@acme/${name}`;
    write(`${at}/package.json`, `{"name":"@acme/${name}","version":"1.0.0"}`);
    write(`${at}/index.js`, body);
  };
  install('brand', brandText);
  write('app/node_modules/@acme/brand/files/logo.svg', '<svg/>');
  install(
    'ui',
    `import { definePackage } from '@pandamstyle/compiler/config';
export default definePackage({
  format: 1,
  url: import.meta.url,
  tokens: { colors: { accent: { value: '#111111' } } },
});
`,
  );
  const page = write(
    'app/src/page.js',
    `import { create, props, recipes, token } from '../generated/design.pandamstyle';
const s = create({ a: {
  backgroundColor: { base: null, wide: token('colors.brand.accent') },
  backgroundImage: ['$resource', 'brand.logo'],
} });
export const a = props(recipes['brand.button'](), s.a);
`,
  );
  for (const [body, color, width] of [
    [plain, '#0055ff', '60rem'],
    [overridden, '#cc0000', '64rem'],
  ]) {
    compiler.buildProject({
      rootDir: path.join(root, 'app'),
      roots: [path.dirname(page)],
      outDir: path.join(root, 'app/generated'),
      definition: evaluate(write('app/design.js', body)).default,
    });
    const css = fs.readFileSync(
      path.join(root, 'app/generated/styles.css'),
      'utf8',
    );
    expect(css).toContain(color);
    expect(css).toContain(width);
  }
});

test('an agent finds what a package gives by its full name, and nothing private', async () => {
  const root = directory();
  const project = await openAgentProject('valid', {
    definition: {
      systemId: 'app',
      packages: {
        brand: packageAt(place(root, 'brand')),
        ui: packageAt(place(root, 'ui')),
      },
      ...APPROVED,
    },
    prepare: ({ project: at }) => {
      fs.rmSync(path.join(at, 'src'), { recursive: true });
      fs.mkdirSync(path.join(at, 'src'));
    },
  });
  try {
    const rev = await project.revision();
    const ask = async (operation, input) => {
      const answer = await project.dispatch(operation, { rev, ...input });
      expect([input, answer.failure ?? null]).toEqual([input, null]);
      return JSON.stringify(answer.result);
    };
    const context = (text) =>
      ask('context', {
        task: { objective: { text } },
        budget: { bytes: 100000 },
      });
    const answers = [];
    for (const text of ['button', 'accent', 'raw', 'part', 'ui card'])
      answers.push(await ask('query', { text }), await context(text));
    expect(answers.join('\n')).not.toMatch(/sentinel/i);
    for (const name of ['brand.button', 'ui.button', 'colors.brand.accent'])
      expect([name, answers.some((text) => text.includes(name))]).toEqual([
        name,
        true,
      ]);
    const described = await ask('describe', {
      entity: { kind: 'address', address: { recipe: 'brand.button' } },
    });
    expect(described).toContain('Starts an action.');
    expect(described).toContain('colors.brand.accent');
  } finally {
    await project.close();
  }
});
