/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the states of a responsive recipe (CE-10.1).
 *
 * `responsive: ['md', 'lg']` cuts the widths at two places. K conditions give
 * K + 1 states that never overlap: under `md`, from `md` to `lg`, from `lg`. In
 * each state the element has the classes of one static selection, so a compiled
 * class gets one copy for each state. The copy is the same rule inside the range
 * of the state, with the same specificity and the same place in the cascade
 * (`within`, engine/ordering/rules.js).
 */

import createHash from '../../engine/atomic/hash';
import dashify from '../../engine/atomic/utils/dashify';
import { flipsSomeValues } from '../../engine/atomic/direction/generate-rtl';
import { withoutStrings } from '../../engine/ordering/rule-text';
import { count } from '../../observability/metrics';
import { resourceKinds } from '../policy/composite-forms';
import { effectivePropertiesOf } from '../policy/domains';

export const MAX_RESPONSIVE_CONDITIONS = 6;
// The two buttons of docs/research/ce-10.1-design-note.md need 55 rules for six
// conditions. A rule is about 125 bytes of CSS, and 10 after compression.
export const MAX_STATE_RULES = 1000;

const MINIMUM =
  /^@(media|container)\s+(?:(?!not\b)(-?[a-z_][\w-]*)\s+)?(\(\s*(?:min-width\s*:|width\s*>=)\s*\+?([\d.]+)([a-z]*)\s*\))$/i;

/** One minimum width, or null for any other condition. */
function minimumOf({ tree }) {
  const [leaf, other] = tree.children;
  const match = other === undefined ? MINIMUM.exec(leaf?.css ?? '') : null;
  if (match === null) return null;
  const [, at, name = '', query, size, ownUnit] = match;
  const kind = at.toLowerCase();
  if (kind === 'media' && name !== '') return null;
  const value = Number(size);
  const unit = ownUnit.toLowerCase();
  return {
    axis: name === '' ? `@${kind}` : `@${kind} ${name}`,
    is: `@${kind} ${name === '' ? '' : `${name} `}${query}`,
    isNot:
      kind === 'media'
        ? `@media not all and ${query}`
        : `@container ${name === '' ? '' : `${name} `}not ${query}`,
    value,
    // Zero has no unit. In a media query `em` is `rem`, in a container it is not.
    unit: value === 0 ? null : kind === 'media' && unit === 'em' ? 'rem' : unit,
  };
}

/**
 * The conditions of `names` from the smallest width to the largest one, or
 * `{ problem, name }` with the first name that makes no chain with the others.
 */
export function responsiveChain(names, conditions) {
  const chain = [];
  for (const name of names) {
    if (!Object.hasOwn(conditions, name)) return { problem: 'unknown', name };
    const minimum = minimumOf(conditions[name]);
    if (minimum === null) return { problem: 'not-a-minimum-width', name };
    for (const other of chain) {
      if (other.axis !== minimum.axis) return { problem: 'other-axis', name };
      if (
        other.unit !== null &&
        minimum.unit !== null &&
        other.unit !== minimum.unit
      )
        return { problem: 'other-unit', name };
      if (other.value === minimum.value) return { problem: 'same-width', name };
    }
    chain.push({ ...minimum, name });
  }
  return { chain: chain.sort((a, b) => a.value - b.value) };
}

/** The at-rules of each state, from the smallest widths. */
function rangesOf(chain) {
  return [null, ...chain].map((from, index) => {
    const to = chain[index];
    return [
      ...(from === null ? [] : [from.is]),
      ...(to === undefined ? [] : [to.isNot]),
    ];
  });
}

/**
 * Whether two classes of this property can declare different names, so that one
 * does not cover the other: one value or a list of sides, a bundle, a group of
 * layers or a record, and a flipped value, which has the selector of its
 * direction. The page that writes the other class is not known here.
 */
function hasForms(property, registry, options) {
  const { composite } =
    effectivePropertiesOf(registry).descriptors[property] ?? {};
  return (
    composite?.kind === 'tuple' ||
    (composite?.kind === 'bundle' &&
      new Set(
        Object.values(composite.sets).map((set) =>
          Object.keys({ ...set, [composite.property ?? property]: null })
            .sort()
            .join(),
        ),
      ).size > 1) ||
    (composite != null &&
      registry.resourceGraph != null &&
      Object.values(resourceKinds).some(
        (kind) => kind.group && kind.properties.includes(property),
      )) ||
    flipsSomeValues(dashify(property), options)
  );
}

/** The names that the rules of a class declare, by direction. */
function formOf(rules) {
  const names = ({ ltr, rtl }) => {
    const marks = withoutStrings(ltr);
    const block = marks.slice(marks.lastIndexOf('{') + 1, marks.indexOf('}'));
    const own = block.split(';').map((text) => text.split(':', 1)[0]);
    return `${[...new Set(own)].sort().join()} ${rtl != null}`;
  };
  return rules.map(names).join(';');
}

const SINGLE = '';
const entriesOf = (style) =>
  Object.entries(style).filter(([key]) => key !== '$$css');

/**
 * What a compiled recipe needs in each state: `{ classes, exact, rules }`.
 * `classes` maps a class to its copies, one for each state, and `rules` holds
 * the rules of the copies. `exact` lists the conflict keys that an earlier style
 * of a page may declare in another form (`hasForms`).
 *
 * Only a property that a branch or a compound declares can differ from one state
 * to the next. The first state needs no copy if every state surely declares the
 * property, and in one form: a copy wins over the plain class then.
 */
export function compileStates({
  spec,
  chain,
  rules,
  pathOfClass,
  registry,
  options,
  refuse,
}) {
  const ranges = rangesOf(chain);
  const byClass = new Map();
  for (const key of Object.keys(rules)) {
    const [name] = key.split(':');
    if (!byClass.has(name)) byClass.set(name, []);
    byClass.get(name).push(key);
  }
  const forms = new Map();
  const isExact = (property) => {
    if (!forms.has(property))
      forms.set(property, hasForms(property, registry, options));
    return forms.get(property);
  };
  const { base, branches, compounds = [], slotOrder = [SINGLE] } = spec;
  // Whether the first state can keep the plain class, by class.
  const plainFirst = new Map();
  const exact = new Set();
  for (const slot of slotOrder) {
    const own = (style) =>
      new Map(entriesOf(slot === SINGLE ? style : style[slot]));
    const axes = Object.entries(branches).map(([axis, values]) => ({
      // An axis with a default has a branch in every state.
      always: Object.hasOwn(spec.defaultVariants, axis),
      styles: Object.values(values).map(own),
    }));
    const always = own(base);
    const styles = [
      ...axes.flatMap((axis) => axis.styles),
      ...compounds.map(({ style }) => own(style)),
    ];
    for (const key of new Set(styles.flatMap((style) => [...style.keys()]))) {
      const found = [always, ...styles]
        .filter((style) => style.has(key))
        .map((style) => style.get(key));
      const names = [...new Set(found.filter((name) => name !== null))];
      if (names.some((name) => isExact(pathOfClass[name].at(-1))))
        exact.add(key);
      const isCovered =
        !found.includes(null) &&
        (always.has(key) ||
          axes.some(
            (axis) =>
              axis.always && axis.styles.every((style) => style.has(key)),
          )) &&
        new Set(
          names.map((name) =>
            formOf(byClass.get(name).map((rule) => rules[rule])),
          ),
        ).size === 1;
      for (const name of names)
        plainFirst.set(name, (plainFirst.get(name) ?? true) && isCovered);
    }
  }
  // Counted before any copy is made.
  let total = 0;
  for (const [name, isCovered] of plainFirst)
    total += byClass.get(name).length * (ranges.length - Number(isCovered));
  if (total > MAX_STATE_RULES)
    refuse(
      `This recipe needs ${total} rules for its ${ranges.length} states and the limit is ${MAX_STATE_RULES}. Remove a responsive condition, or move to the base the declarations that no selection changes.`,
    );
  const prefix = options.classNamePrefix ?? 'x';
  const classes = {};
  const added = {};
  for (const [name, isCovered] of plainFirst) {
    classes[name] = ranges.map((range, state) => {
      if (state === 0 && isCovered) return null;
      const within = range.map((at) => `${at}{`).join('');
      const copy = prefix + createHash(`within:${within}${name}`);
      for (const key of byClass.get(name)) {
        count('recipe_state_rules');
        added[copy + key.slice(name.length)] = copyOf(
          rules[key],
          name,
          copy,
          within,
        );
      }
      return copy;
    });
  }
  return { classes, exact: [...exact], rules: added };
}

/** The same rule for another class, inside the at-rules `within`. */
function copyOf(rule, name, copy, within) {
  const own = new RegExp(`\\.${name}(?![\\w-])`, 'g');
  const rename = (text) => text.replace(own, `.${copy}`);
  const close = '}'.repeat(within.split('{').length - 1);
  const inside = (text) =>
    text == null ? text : `${within}${rename(text)}${close}`;
  return {
    ...rule,
    ltr: inside(rule.ltr),
    rtl: inside(rule.rtl),
    ...(rule.selectorGroups == null
      ? {}
      : {
          selectorGroups: rule.selectorGroups.map((list) => list.map(rename)),
        }),
    within,
  };
}
