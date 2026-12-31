/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The ways to write one CSS declaration in PandamStyle (CE-15.0).
//
// `candidatesOf` proposes; it never decides. Domains, token categories and
// record fields are read from the compiler's own descriptors, and the measure
// compiles every candidate before it counts. A candidate holds the style and
// what the definition must approve; `use.token` registers a token value.

import {
  fontParts,
  lineParts,
  motionParts,
  spelling,
  splitValue,
  transitionParts,
} from './css-equality.mjs';

export const camelKey = (property) =>
  property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

const literalsOf = (value) =>
  value.trim() !== '' && Number.isFinite(Number(value))
    ? [Number(value), value]
    : [value];

/** The ways to write the value of one property, in order of preference. */
function valueForms(compiler, key, value, use) {
  const descriptor = compiler.descriptorOf(key);
  if (descriptor?.default == null) return [];
  const { default: byDefault, standard } = descriptor;
  const forms = [];
  const literals = literalsOf(value);
  for (const literal of literals)
    if (
      byDefault.values.includes(literal) ||
      (literal === 0 && byDefault.values.includes('0'))
    )
      forms.push({ how: 'default', value: literal });
  const approvals = literals
    .map((literal) => {
      const [refusal] = compiler.normalizePropertyDomains({
        [key]: { values: [literal] },
      }).diagnostics;
      if (refusal == null) return literal;
      // The definition writes the spelling that the compiler asks for.
      return refusal.rule === 'property-domains.non-canonical'
        ? refusal.context.canonical
        : null;
    })
    .filter((literal) => literal != null)
    .map((literal) => ({
      how: 'approval',
      value: literal,
      approve: { values: [literal] },
    }));
  const tokens = (categories, how) =>
    categories.map((category) => ({
      how,
      value: use.token(category, value),
      ...(how === 'approval' ? { approve: { tokens: [category] } } : {}),
    }));
  const byToken = tokens(byDefault.tokens, 'token');
  // A keyword is approved as itself. A token is for a value of the project.
  forms.push(
    ...(/\d/.test(value) ? [byToken, approvals] : [approvals, byToken]).flat(),
    ...tokens(
      standard.tokens.filter((c) => !byDefault.tokens.includes(c)),
      'approval',
    ),
  );
  return forms;
}

const styleOf = (key, form, extra) => ({
  style: { [key]: form.value },
  approve: form.approve == null ? {} : { [key]: form.approve },
  ...extra,
});

/** Every combination of the forms of the parts, at most 64. */
function combinations(lists) {
  let out = [[]];
  for (const list of lists)
    out = out.flatMap((prior) => list.map((form) => [...prior, form]));
  return out.slice(0, 64);
}

function needsOf(forms) {
  return ['approval', 'token'].filter((how) =>
    forms.some((f) => f.how === how),
  );
}

// A record or a tuple. Each part takes the domain of every longhand it sets.
function compositeForms(compiler, key, parts, use, { as, approve = {} }) {
  const lists = parts.map(({ keys, value, fixed }) => {
    if (fixed != null) return [{ how: 'resource', value: fixed }];
    const forms = valueForms(compiler, keys[0], value, use);
    // A token holds one value. A list is approved as it is written.
    return keys[0] === 'transitionTimingFunction' &&
      splitValue(value, ',').length > 1
      ? forms.filter((form) => form.how === 'approval' && !form.approve.tokens)
      : forms;
  });
  return combinations(lists).map((forms) => {
    const approvals = { ...approve };
    forms.forEach((form, i) => {
      if (form.approve != null)
        for (const k of parts[i].keys) approvals[k] = form.approve;
    });
    return {
      result: 'composite',
      form: as,
      needs: [
        ...new Set([
          ...(Object.keys(approvals).length > 0 ? ['approval'] : []),
          ...needsOf(forms),
        ]),
      ],
      style: {
        [key]:
          as === 'tuple'
            ? forms.map((form) => form.value)
            : [
                Object.fromEntries(
                  forms.map((form, i) => [parts[i].field, form.value]),
                ),
              ],
      },
      approve: approvals,
    };
  });
}

function recordForms(compiler, key, values, use, options = {}) {
  const fields = compiler.descriptorOf(key)?.composite?.fields;
  if (fields == null) return [];
  const parts = Object.entries(values).map(([field, value]) => ({
    field,
    keys: fields[field] ?? [field],
    ...(typeof value === 'string' ? { value } : { fixed: value }),
  }));
  return compositeForms(compiler, key, parts, use, {
    as: 'record',
    ...options,
  });
}

/** A CSS track list as the value of a `tracks` resource. */
export function trackList(value) {
  const track = (text) => {
    const call = /^([\w-]+)\((.*)\)$/.exec(text);
    if (call == null) return text;
    const args = splitValue(call[2], ',');
    if (call[1] === 'minmax')
      return { min: args[0] === '0' ? 0 : args[0], max: args[1] };
    if (call[1] === 'repeat')
      return {
        repeat: /^\d+$/.test(args[0]) ? Number(args[0]) : args[0],
        tracks: splitValue(args[1]).map(track),
      };
    throw new Error(`unread track ${text}`);
  };
  return splitValue(value).map(track);
}

const line = (key, value, parts = lineParts(value)) =>
  Object.fromEntries(
    Object.entries(parts).map(([part, text]) => [
      `${key}${part[0].toUpperCase()}${part.slice(1)}`,
      text,
    ]),
  );
const motion = (key, parts) =>
  Object.fromEntries(
    Object.entries(parts).map(([part, text]) => [
      camelKey(`${key}-${part}`),
      text,
    ]),
  );

const COMPOSITES = {
  outline: (c, value, use) => {
    const parts = lineParts(value);
    const style = parts.style == null ? null : { values: [parts.style] };
    return recordForms(c, 'outline', line('outline', value), use, {
      approve: style == null ? {} : { outlineStyle: style },
    });
  },
  background: (c, value, use) =>
    recordForms(
      c,
      'background',
      { backgroundColor: value === 'none' ? 'transparent' : value },
      use,
    ),
  font: (c, value, use) =>
    recordForms(
      c,
      'font',
      Object.fromEntries(
        Object.entries(fontParts(value)).map(([k, v]) => [camelKey(k), v]),
      ),
      use,
    ),
  animation: (c, value, use) => {
    const { name, ...rest } = motionParts(value, 'name');
    return recordForms(
      c,
      'animation',
      {
        animationName: ['$resource', use.keyframes(name)],
        ...motion('animation', rest),
      },
      use,
    );
  },
  // An author writes the names of the properties as in a style. A component
  // other than the names and the easings holds one value.
  transition: (c, value, use) => {
    const { property, ...rest } = transitionParts(value);
    if ([rest.duration, rest.delay].some((v) => v && splitValue(v, ',')[1]))
      return [];
    return recordForms(
      c,
      'transition',
      motion('transition', {
        property: splitValue(property, ',').map(camelKey).join(', '),
        ...rest,
      }),
      use,
    );
  },
};

// `font: inherit` as every longhand that a style can write.
const FONT = [
  'font-family',
  'font-size',
  'font-size-adjust',
  'font-weight',
  'font-style',
  'font-stretch',
  'line-height',
  'font-kerning',
  'font-optical-sizing',
  'font-feature-settings',
  'font-variation-settings',
  'font-variant-alternates',
  'font-variant-caps',
  'font-variant-east-asian',
  'font-variant-ligatures',
  'font-variant-numeric',
  'font-variant-position',
];

const REWRITES = {
  font: (c, value) =>
    value === 'inherit'
      ? [
          {
            ...longhands(
              Object.fromEntries(FONT.map((k) => [camelKey(k), value])),
            ),
            rule: 'inherited-font-as-longhands',
          },
        ]
      : [],
  // A rectangle without area, on a box out of flow: nothing is painted and
  // nothing takes the pointer. An inset of one half gives the same.
  clip: (c, value, use) =>
    /^rect\(0(?:px)?(?:, ?0(?:px)?){3}\)$/.test(value)
      ? [
          {
            style: {
              clipPath: [
                '$resource',
                use.resource('clipShape', [{ inset: ['50%'] }]),
              ],
            },
            approve: {},
            rule: 'empty-clip-as-clip-path',
          },
        ]
      : [],
  // The compiler writes the prefixed form beside each `user-select`.
  '-webkit-user-select': (c, value, use) =>
    valueForms(c, 'userSelect', value, use).map((form) => ({
      ...styleOf('userSelect', form),
      rule: 'prefixed-form-written-by-compiler',
    })),
  // The longhands state what the shorthand leaves initial (CE-06.2).
  'text-decoration': (c, value) => {
    const [line, style = 'solid', ...rest] = splitValue(value);
    return rest.length > 0
      ? []
      : [
          longhands({
            textDecorationLine: line,
            textDecorationStyle: style,
            textDecorationColor: 'currentColor',
            textDecorationThickness: 'auto',
          }),
        ];
  },
  'list-style': (c, value) =>
    splitValue(value).length > 1
      ? []
      : [
          longhands({
            listStyleType: value,
            listStylePosition: 'outside',
            listStyleImage: 'none',
          }),
        ],
};

function longhands(style) {
  return {
    style,
    approve: Object.fromEntries(
      Object.entries(style).map(([key, own]) => [key, { values: [own] }]),
    ),
    rule: 'shorthand-as-longhands',
  };
}

/** One CSS string without an escape as the value of a `content` resource. */
function contentList(value) {
  const text = /^(["'])([^"'\\]*)\1$/.exec(value);
  if (text == null) throw new Error(`unread content ${value}`);
  return [text[2]];
}

const RESOURCES = {
  'grid-template-columns': ['tracks', trackList],
  'grid-template-rows': ['tracks', trackList],
  content: ['content', contentList],
};

/**
 * Every candidate of a declaration whose `var()` are already replaced, in
 * order of preference. An unread value has none.
 */
export function candidatesOf(compiler, property, raw, use) {
  const key = camelKey(property);
  const value = spelling(raw);
  const out = [];
  const add = (build) => {
    try {
      out.push(...build());
    } catch (error) {
      if (!/^(?:unread|two|too many) /.test(error.message)) throw error;
    }
  };
  if (compiler.descriptorOf(key)?.composite?.preset?.[value] != null)
    out.push({ result: 'default', style: { [key]: value }, approve: {} });
  add(() =>
    valueForms(compiler, key, value, use).map((form) =>
      styleOf(key, form, { result: form.how }),
    ),
  );
  const composite = compiler.descriptorOf(key)?.composite;
  if (Object.hasOwn(COMPOSITES, property))
    add(() => COMPOSITES[property](compiler, value, use));
  else if (composite?.kind === 'record')
    add(() => recordForms(compiler, key, line('border', value), use));
  else if (composite?.kind === 'tuple')
    add(() =>
      compositeForms(
        compiler,
        key,
        splitValue(value).map((text, i) => ({
          keys: [composite.slots[i]],
          value: text,
        })),
        use,
        { as: 'tuple' },
      ),
    );
  if (Object.hasOwn(RESOURCES, property))
    add(() => {
      const [kind, read] = RESOURCES[property];
      return [
        {
          result: 'resource',
          form: kind,
          style: { [key]: ['$resource', use.resource(kind, read(value))] },
          approve: {},
        },
      ];
    });
  if (Object.hasOwn(REWRITES, property))
    add(() =>
      REWRITES[property](compiler, value, use).map((candidate) => ({
        result: 'rewrite',
        ...candidate,
      })),
    );
  return out;
}
