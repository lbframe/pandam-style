/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ways to write one accepted value through the exported types (CE-12.1). A
 * page can annotate a style, spread it, or take it from a function, and then
 * the types know less than in a literal: a value is a union, and a property is
 * optional. What the compiler accepts stays accepted in each form.
 */

'use strict';

const { tokenPathOf } = require('./session-helpers').loadCompiler();

const isToken = (value) => tokenPathOf(value, 'author') != null;
const isRecord = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !isToken(value);

function sourceOf(value) {
  if (isToken(value)) return `token('${tokenPathOf(value, 'author')}')`;
  if (Array.isArray(value)) return `[${value.map(sourceOf).join(', ')}]`;
  if (isRecord(value))
    return `{ ${Object.entries(value)
      .map(([key, child]) => `${JSON.stringify(key)}: ${sourceOf(child)}`)
      .join(', ')} }`;
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

const FORMS_HEADER = [
  "import { create, token, type PandamStyleTokenRef, type PmsResponsive, type PmsStyleRule, type PmsStyleSheet, type TokenPathByCategory } from './design';",
  'declare const on: boolean;',
  'declare const exact: <const T>(value: T) => T;',
  'declare const ruleOf: (rule: PmsStyleRule) => PmsStyleRule;',
  'declare const same: <R extends PmsStyleRule>(rule: R) => R;',
  'declare const sameSheet: <S extends PmsStyleSheet>(sheet: S) => S;',
].join(' ');

/**
 * The forms of a style. `s` is the source of the style, `k` its property, `v`
 * the value there, and `state` and `inner` are two conditions. `other`, or `o`, is
 * another accepted style and `w` another accepted value of the property. A form
 * gives the statement, and the style that the compiler reads when it is not the
 * one of the case. `loose` marks a form where a value can be `undefined`:
 * `exactOptionalPropertyTypes` refuses it, rightly.
 */
const STYLE_FORMS = {
  'an annotated rule': ({ s }) => [
    `const r: PmsStyleRule = ${s}; create({ box: r });`,
  ],
  'a spread': ({ s, o, style, other }) => [
    `const r: PmsStyleRule = ${s}; create({ box: { ...r, ...${o} } });`,
    { ...style, ...other },
  ],
  'a spread of two rules': ({ s, o, style, other }) => [
    `const r: PmsStyleRule = ${s}; const q: PmsStyleRule = ${o}; create({ box: { ...r, ...q } });`,
    { ...style, ...other },
  ],
  'a state': ({ s, state, style }) => [
    `const r: PmsStyleRule = ${s}; create({ box: { _${state}: r } });`,
    { [`_${state}`]: style },
  ],
  'a state in a state': ({ s, state, inner, style }) => [
    `const r: PmsStyleRule = { _${inner}: ${s} }; create({ box: { _${state}: r } });`,
    { [`_${state}`]: { [`_${inner}`]: style } },
  ],
  'an annotated sheet': ({ s }) => [
    `const r: PmsStyleSheet = { box: ${s} }; create(r); create({ ...r });`,
  ],
  'a record of rules': ({ s, o }) => [
    `const r: Record<'a' | 'b', PmsStyleRule> = { a: ${s}, b: ${o} }; create(r); create({ box: r.a });`,
  ],
  'a cast': ({ s }) => [`create({ box: ${s} as PmsStyleRule });`],
  satisfies: ({ s }) => [
    `const r = ${s} satisfies PmsStyleRule; create({ box: r });`,
  ],
  'a constant': ({ s }) => [`const r = exact(${s}); create({ box: r });`],
  'a function': ({ s }) => [`create({ box: ruleOf(${s}) });`],
  'a parameter of a function': ({ s }) => [
    `((r: PmsStyleRule, all: PmsStyleSheet) => [create({ box: r }), create(all)])(${s}, { box: ${s} });`,
  ],
  'a generic with a constraint': ({ s }) => [
    `create({ box: same(${s}) }); create(sameSheet({ box: ${s} }));`,
  ],
  'a conditional expression': ({ s, o }) => [
    `create({ box: on ? ${s} : ${o} });`,
  ],
  'a conditional expression of rules': ({ s, o }) => [
    `const r: PmsStyleRule = ${o}; create({ box: on ? ${s} : r });`,
  ],
  'an optional rule': ({ s }) => [
    `const p = {} as { r?: PmsStyleRule }; create({ box: { ...p.r } }); create({ box: p.r ?? ${s} });`,
  ],
  'a part of a rule': ({ s, k }) => [
    `const r: Pick<PmsStyleRule, ${k}> = ${s}; create({ box: r }); create({ box: r as Readonly<typeof r> });`,
  ],
  'a typed value': ({ k, v }) => [
    `((v: Exclude<PmsStyleRule[${k}], undefined>) => create({ box: { ${k}: v } }))(${v});`,
  ],
  'a typed value with undefined': ({ k, v }) => [
    `((v: PmsStyleRule[${k}]) => create({ box: { ${k}: v } }))(${v});`,
    undefined,
    'loose',
  ],
  'a typed map': ({ k, v, key, value, state }) => [
    `const m: PmsStyleRule[${k}] = { base: ${v}, ${state}: ${v} }; create({ box: { ${k}: m } }); create({ box: { ${k}: { ...m } } });`,
    { [key]: { base: value, [state]: value } },
  ],
  'a responsive value': ({ k, v, key, value, state, inner }) => [
    `const x = exact(${v}); ((m: PmsResponsive<typeof x>) => create({ box: { ${k}: m } }))({ base: x, ${state}: { ${inner}: x } });`,
    { [key]: { base: value, [state]: { [inner]: value } } },
  ],
  'a map with an optional arm': ({ k, v, key, value, state }) => [
    `const x = exact(${v}); ((m: { base: typeof x; ${state}?: typeof x }) => create({ box: { ${k}: m } }))({ base: x, ${state}: x });`,
    { [key]: { base: value, [state]: value } },
  ],
  'a conditional value': ({ k, v, w }) => [
    `create({ box: { ${k}: on ? ${v} : ${w} } });`,
  ],
  'a conditional arm': ({ k, v, w, key, value, state }) => [
    `create({ box: { ${k}: { base: ${v}, ${state}: on ? ${v} : ${w} } } });`,
    { [key]: { base: value, [state]: value } },
  ],
  'a conditional map': ({ k, v, w, key, value, state }) => [
    `create({ box: { ${k}: on ? { base: ${v} } : { default: ${w}, ${state}: ${v} } } });`,
    { [key]: { default: value, [state]: value } },
  ],
  'an optional value': ({ k, v }) => [
    `const x = exact(${v}); ((r: { ${k}?: typeof x }) => create({ box: r }))({ ${k}: x });`,
  ],
  'a typed token': ({ k, value }) => {
    if (!isToken(value)) return null;
    const category = JSON.stringify(tokenPathOf(value, 'author').split('.')[0]);
    return [
      `((t: PandamStyleTokenRef<${category}, TokenPathByCategory<${category}>>) => create({ box: { ${k}: t } }))(${sourceOf(value)});`,
    ];
  },
};

/**
 * `{ form, text, style, loose }` for `count` forms of each accepted style, or
 * all of them. The forms turn, so that each one meets many properties. A key
 * that is no row of the table (`$use`, a condition block, what only a resource
 * supplies) meets every form once.
 */
function formsOf(system, styles, count = Infinity) {
  const { conditionNames } = system.snapshot.vocabulary;
  const { descriptors } = system.snapshot.properties;
  const [state, inner] = conditionNames;
  const names = Object.keys(STYLE_FORMS);
  const twins = new Map();
  const cases = [];
  let turn = 0;
  let other = {};
  for (const style of styles) {
    const [[key, value] = []] = Object.entries(style);
    if (key == null) continue;
    const isSpecial = !twins.has(key) && !Object.hasOwn(descriptors, key);
    const turns = isSpecial ? names.length : Math.min(count, names.length);
    const twin = twins.get(key) ?? value;
    twins.set(key, value);
    const facts = {
      style,
      other,
      key,
      value,
      state,
      inner,
      s: sourceOf(style),
      o: sourceOf(other),
      k: JSON.stringify(key),
      v: sourceOf(value),
      w: sourceOf(twin),
    };
    for (let i = 0; i < turns; i++) {
      const form = names[turn++ % names.length];
      const made = STYLE_FORMS[form](facts);
      if (made == null) continue;
      const [text, read = style, loose] = made;
      cases.push({
        form,
        text: `{ ${text} }`,
        style: read,
        loose: loose != null,
      });
    }
    other = style;
  }
  return cases;
}

const quoted = (value) => JSON.stringify(value);
const upper = (id) => id[0].toUpperCase() + id.slice(1);
/** The names that a text of declarations exports as a type. */
const exportedTypes = (text) =>
  [...text.matchAll(/^export (?:type|interface) (\w+)/gm)].map(([, id]) => id);
const importOf = (names, from) =>
  `import type { ${names.join(', ')} } from '${from}';`;

/**
 * `{ header, lines }`: a page that writes each other exported type of a system,
 * from its manifest: tokens, conditions, themes, selections and parameters.
 */
function exportedPage(design, manifest) {
  const lines = [];
  for (const category of manifest.tokenCategories) {
    const path = Object.keys(manifest.tokens).find((id) =>
      id.startsWith(`${category}.`),
    );
    if (path == null) continue;
    const [c, id] = [quoted(category), quoted(path)];
    lines.push(
      `{ const c: PublicTokenCategory = ${c}; const p: ${upper(category)}TokenPath = ${id}; const q: TokenPathByCategory<${c}> = p; token(q); token(p as PublicTokenPath); const r: PandamStyleTokenRef<${c}, ${id}> = token(${id}); [c, r]; }`,
    );
  }
  for (const [id, recipe] of Object.entries(manifest.recipes)) {
    const call = `recipes[${quoted(id)}]`;
    const selection = `NonNullable<Parameters<typeof ${call}>[0]>`;
    for (const [axis, values] of Object.entries(recipe.axes))
      for (const value of values) {
        const v = value === 'true' || value === 'false' ? value : quoted(value);
        const one = `{ ${quoted(axis)}: ${v} }`;
        lines.push(
          `{ const i: PublicRecipeId = ${quoted(id)}; const a: PublicRecipeAxis<${quoted(id)}> = ${quoted(axis)}; const v: PublicRecipeAxisValue<${quoted(id)}> = ${v}; const n: RecipeAxisName = a; const w: RecipeAxisValue = v; [i, n, w]; }`,
          ...(recipe.responsive ?? []).map((name) => {
            const map = `{ ${quoted(axis)}: { ${quoted(name)}: ${v} } }`;
            return `{ const x = ${v}; const s: ${selection} = { ${quoted(axis)}: { base: ${v}, ${quoted(name)}: ${v} } }; ${call}(s); ${call}({ ...s }); ${call}({ ${quoted(axis)}: { default: x, ${quoted(name)}: x } }); ${call}(on ? ${map} : ${one}); ((v: Exclude<${selection}[${quoted(axis)}], undefined>) => ${call}({ ${quoted(axis)}: v }))({ ${quoted(name)}: x }); ${call}(${call}.getVariantProps(${map})); }`;
          }),
          `{ const s: ${selection} = ${one}; ${call}(s); ${call}({ ...s }); ${call}(on ? s : ${one}); ${call}(on ? s : null); ((p: { s?: ${selection} }) => ${call}(p.s))({ s }); ${call}(${call}.getVariantProps(s)); ${call}(${call}.splitVariantProps({ ...s })[0]); }`,
        );
      }
  }
  for (const [id, { parameters }] of Object.entries(manifest.patterns))
    for (const [name, { category, values, responsive }] of Object.entries(
      parameters,
    )) {
      const options = `${upper(id)}PatternOptions`;
      const v =
        category == null ? sourceOf(values[0]) : `token('${category}.a')`;
      const call = `patterns[${quoted(id)}]`;
      lines.push(
        `{ const i: PatternName = ${quoted(id)}; const o: ${options} = { ${quoted(name)}: ${v} }; ${call}(o); ${call}({ ...o }); ${call}(on ? o : { ${quoted(name)}: ${v} }); ((v: ${options}[${quoted(name)}]) => v)(${v}); [i]; }`,
      );
      if (responsive)
        lines.push(
          `{ const x = exact(${v}); const m: PmsResponsive<typeof x> = { base: x, hover: x }; const o: ${options} = { ${quoted(name)}: m }; ${call}(o); }`,
        );
    }
  for (const name of manifest.themes) {
    const n = quoted(name);
    lines.push(
      `{ const n: ThemeName = ${n}; const p: ThemeParent<${n}> = themeDetails[${n}].extends; const o = {} as ThemeOverrideTokenPath<${n}>; const v = {} as ThemeTokenValue<${n}, 'colors.a'>; const r = {} as ThemeTokenRemap<${n}, 'colors.b'>; const all: PmsCompositionInput[] = [themes[n], null, false, [undefined]]; props(themes[${n}], ...all); props(all); props(on && themes[n]); const t: PublicTokenPath = o; const text: string = v; const to: PublicTokenPath = r; [p, t, text, to]; }`,
    );
  }
  lines.push(
    '{ const c: PmsConditionName = "hover"; const r: PmsStyleRule = { [`_${c}` as const]: { opacity: 0.5 } }; const s: PmsStyleSheet = { r }; const t = {} as PmsConditionTree; create(s); [t]; }',
  );
  return {
    header: [
      "import { create, patterns, props, recipes, themes, token, manifest } from './design';",
      importOf(exportedTypes(design), './design'),
      'const { themeDetails } = manifest; declare const on: boolean; declare const exact: <const T>(value: T) => T;',
    ].join(' '),
    lines,
  };
}

const SDK_FORMS_HEADER =
  "import type { Definition, ResourceDefinition } from '@pandamstyle/compiler'; import { defineConfig, token } from '@pandamstyle/compiler/config'; declare const on: boolean; declare const same: <R extends ResourceDefinition>(value: R) => R; declare const made: (value: ResourceDefinition) => ResourceDefinition;";

/** The same for the value of a resource, written with the types of the SDK. */
const sdkFormOf = ({ kind, value }) => {
  const s = sourceOf({ kind, value });
  const k = quoted(kind);
  return `{ const r: ResourceDefinition = ${s}; const v: (ResourceDefinition & { kind: ${k} })['value'] = ${sourceOf(value)}; const d: Definition = { systemId: 'one', resources: { r, same: same(${s}), made: made(${s}), maybe: on ? r : ${s} } }; defineConfig(d); defineConfig({ ...d, resources: { ...d.resources, v: { kind: ${k}, value: v } as ResourceDefinition } }); }`;
};

module.exports = {
  FORMS_HEADER,
  SDK_FORMS_HEADER,
  STYLE_FORMS,
  exportedPage,
  exportedTypes,
  formsOf,
  sdkFormOf,
  sourceOf,
};
