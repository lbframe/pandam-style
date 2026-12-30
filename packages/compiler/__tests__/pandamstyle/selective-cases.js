/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.3: random design systems with a page that uses a part of each, for the
 * two suites that compare the published stylesheet with the complete one.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomOf } = require('./incremental-matrix');
const { sourceOf } = require('./projection-cases');
const { loadCompiler } = require('./session-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const ref = (name) => ['$resource', name];

const range = (count) => Array.from({ length: count }, (_, i) => i);
const byName = (count, prefix, make) =>
  Object.fromEntries(range(count).map((i) => [`${prefix}${i}`, make(i)]));

const CONDITIONS = {
  wide: '@media (min-width: 700px)',
  wider: '@media (min-width: 1100px)',
  dark: '@media (prefers-color-scheme: dark)',
  on: '[data-on]',
  before: '::before',
};

/** A definition, what the page uses of it, and the source of the page. */
function makeProject(seed) {
  const random = randomOf(seed);
  const { int, chance, pick } = random;
  const hex = () => `#${(0x100000 + int(0xefffff)).toString(16)}`;
  const px = () => `${1 + int(60)}px`;
  // The first one of each kind is public: resources name public tokens only.
  const visibility = (i) => (i > 0 && chance(0.3) ? 'private' : 'public');
  const valueOf = (make, condition) =>
    chance(0.25) ? { base: make(), [condition]: make() } : make();
  const colors = byName(8, 'c', (i) =>
    i > 3 && chance(0.4)
      ? { ref: `colors.c${int(4)}`, visibility: 'public' }
      : { value: valueOf(hex, 'dark'), visibility: visibility(i) },
  );
  const spacing = byName(8, 's', (i) => ({
    value: valueOf(px, 'wide'),
    visibility: visibility(i),
  }));
  const fontSizes = byName(3, 'f', () => ({ value: `${10 + int(20)}px` }));
  const override = (names, make, condition) =>
    Object.fromEntries(
      names
        .filter(() => chance(0.4))
        .map((name) => [name, { value: valueOf(make, condition) }]),
    );
  const theme = () => ({
    tokens: {
      colors: override(Object.keys(colors), hex, 'dark'),
      spacing: override(Object.keys(spacing), px, 'wide'),
    },
  });

  // `own` styles are of a recipe, and can name a private token.
  const names = (record, own) =>
    Object.keys(record).filter(
      (name) => own || record[name].visibility !== 'private',
    );
  const values = (own) => {
    const color = () => token(`colors.${pick(names(colors, own))}`);
    const space = () => token(`spacing.${pick(names(spacing, own))}`);
    return {
      color,
      backgroundColor: color,
      borderColor: color,
      padding: space,
      paddingLeft: space,
      margin: space,
      gap: space,
      fontSize: () => token(`fontSizes.${pick(Object.keys(fontSizes))}`),
      opacity: () => pick([0.2, 0.5, 0.8]),
      boxShadow: () => ref('lift'),
      background: () => ref('paint'),
      animationName: () => ref('fade'),
      $use: () => ref('set'),
    };
  };
  const style = (own, size) => {
    const all = values(own);
    const out = {};
    for (let i = 0; i < size; i++) {
      const property = pick(Object.keys(all));
      const value = all[property];
      out[property] =
        property === '$use' || chance(0.7)
          ? value()
          : { base: value(), [pick(['wide', 'dark', 'on'])]: value() };
    }
    if (chance(0.2)) out._before = { content: ref('mark'), opacity: 0.5 };
    return out;
  };
  const recipe = () => {
    const slots = chance(0.3) ? ['root', 'part'] : undefined;
    const styles = (size) =>
      slots === undefined
        ? style(true, size)
        : Object.fromEntries(slots.map((slot) => [slot, style(true, size)]));
    const variants = {
      tone: { a: styles(2), b: styles(2) },
      ...(chance(0.6) ? { on: { true: styles(1), false: styles(1) } } : {}),
    };
    return {
      base: styles(2),
      variants,
      defaultVariants: chance(0.5) ? { tone: 'a' } : {},
      ...(variants.on !== undefined && chance(0.6)
        ? { compoundVariants: [{ tone: 'b', on: true, css: styles(1) }] }
        : {}),
      ...(chance(0.3) ? { responsive: ['wide', 'wider'] } : {}),
      ...(slots === undefined ? {} : { slots }),
    };
  };
  const inside = values(false);
  const definition = {
    systemId: `selective-${seed}`,
    tokens: { colors, spacing, fontSizes },
    themes: { night: theme(), dusk: { extends: 'night', ...theme() } },
    conditions: CONDITIONS,
    resources: {
      mark: { kind: 'content', value: ['x'] },
      lift: {
        kind: 'shadow',
        value: [{ x: 0, y: inside.padding(), color: inside.color() }],
      },
      paint: {
        kind: 'background',
        value: [{ image: { colors: [inside.color(), inside.color()] } }],
      },
      fade: {
        kind: 'keyframes',
        value: { from: { color: inside.color() }, to: { opacity: 0.4 } },
      },
      set: {
        kind: 'declarations',
        value: { paddingTop: inside.padding(), opacity: 0.6 },
      },
      ...(chance(0.4)
        ? {
            text: {
              kind: 'global',
              value: { elements: ['em'], style: { color: inside.color() } },
            },
          }
        : {}),
    },
    propertyDomains: { opacity: { values: [0.2, 0.4, 0.5, 0.6, 0.8] } },
    recipes: byName(int(4), 'r', recipe),
  };
  // Half of the systems have a package: another owner of tokens, a theme and a
  // recipe. The project can replace one of its values.
  if (chance(0.5)) {
    const text = () => token(`colors.${pick(['a', 'raw'])}`);
    definition.packages = {
      kit: {
        format: 1,
        url: 'file:///kit/index.js',
        tokens: {
          colors: {
            a: { value: hex(), visibility: 'public' },
            raw: { value: valueOf(hex, 'kitDark'), visibility: 'private' },
            unread: { value: hex(), visibility: 'public' },
          },
        },
        conditions: { kitDark: '@media (prefers-color-scheme: dark)' },
        themes: { dim: { tokens: { colors: { raw: { value: hex() } } } } },
        recipes: {
          chip: {
            base: { color: text() },
            variants: {
              tone: { a: {}, b: { borderColor: text() } },
            },
          },
        },
      },
    };
    if (chance(0.5))
      definition.overrides = {
        tokens: { 'colors.kit.a': { ref: 'colors.c0' } },
      };
  }
  const open = names(spacing, false);
  const kept = chance(0.4) ? pick(open) : null;
  const gap = chance(0.4) ? token(`spacing.${pick(open)}`) : null;
  const styles = byName(1 + int(3), 'p', () => style(false, 1 + int(3)));
  if (definition.packages !== undefined && chance(0.5))
    styles.kit = { color: token('colors.kit.a') };
  const recipes = {
    ...definition.recipes,
    ...(definition.packages === undefined
      ? {}
      : { 'kit.chip': definition.packages.kit.recipes.chip }),
  };
  // The page calls some recipes. What it does not call stays reachable too.
  const called = Object.keys(recipes).filter(() => chance(0.5));
  const source = [
    "import { create, patterns, props, recipes, themes, token } from '../out/design.js';",
    `const s = create(${sourceOf(styles)});`,
    ...Object.keys(styles).map(
      (name) => `export const ${name} = props(s.${name});`,
    ),
    ...(kept === null ? [] : [`export const kept = token('spacing.${kept}');`]),
    ...(gap === null
      ? []
      : [`export const g = props(patterns.stack({ gap: ${sourceOf(gap)} }));`]),
    ...called.map(
      (id, i) =>
        `export const call${i} = (tone) => recipes[${JSON.stringify(id)}]({ tone });`,
    ),
    'export const dusk = props(themes.dusk);',
    '',
  ].join('\n');
  return { seed, definition, recipes, styles, kept, gap, source, random };
}

/**
 * Builds a project in its own directory, and gives what it published. `others`
 * are the stylesheet that a host reads before the publication, and the one of a
 * full build.
 */
async function publish({ definition, source, other }, config = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-selective-'));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src/page.js'), source);
  if (other !== undefined)
    fs.writeFileSync(path.join(root, 'src/other.js'), other);
  const kit = path.join(root, 'kit');
  if (definition.packages !== undefined) {
    fs.mkdirSync(kit);
    fs.writeFileSync(
      path.join(kit, 'package.json'),
      JSON.stringify({ name: 'kit', version: '1.0.0', type: 'module' }),
    );
    const module = path.join(kit, 'index.js');
    fs.writeFileSync(module, 'export default {};\n');
    const url = pathToFileURL(module).href;
    const packages = { kit: { ...definition.packages.kit, url } };
    definition = { ...definition, packages };
  }
  const options = {
    rootDir: root,
    definition,
    roots: ['src'],
    outDir: path.join(root, 'out'),
    designSystemFile: 'design.js',
    ...config,
  };
  const onDisk = () =>
    fs.readFileSync(path.join(root, 'out/styles.css'), 'utf8');
  const session = compiler.createPublicProjectSession(options);
  let published;
  try {
    const { revision } = await session.initialize();
    const checked = await session.validate(revision);
    if (!checked.ok) throw new Error(JSON.stringify(checked.diagnostics[0]));
    const page = await session.readArtifact(revision, 'src/page.js');
    await session.compile(revision);
    published = {
      css: onDisk(),
      code: page.javascript,
      others: [page.css[0].content],
    };
  } finally {
    await session.close();
    if (published === undefined) fs.rmSync(root, { recursive: true });
  }
  compiler.buildProject({ ...options, roots: [path.join(root, 'src')] });
  published.others.push(onDisk());
  fs.rmSync(root, { recursive: true });
  return published;
}

// The package, without its place on the disk.
const FILES = {
  package: () => ({
    name: 'kit',
    version: '1.0.0',
    place: { root: '/kit', directory: '/kit' },
  }),
};

/**
 * The same system in memory, with the complete stylesheet: the rules of the
 * definition and of the page, before any selection.
 */
function complete({ definition, styles, gap }, useLayers = false) {
  const system = compiler.buildDesignSystem(definition, {}, { files: FILES });
  const { compiled } = system.create({
    ...styles,
    ...(gap === null ? {} : { gap: compiler.patternStyles('stack', { gap }) }),
  });
  const css = compiler.processStylexRules(
    Object.entries(system.injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers },
  );
  return { system, compiled, css };
}

module.exports = { compiler, complete, makeProject, publish };
