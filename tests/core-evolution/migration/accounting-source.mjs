/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// From an emitted class to the line of the source that wrote it (CE-14.1). The
// generated modules name each style by its place, `styles.hero` or a branch of a
// recipe; the same place in the source holds the property.

import fs from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';

const DEFINITIONS = ['design.pandamstyle.config.js', 'design.pages.js'];
const MODULE = '.pandamstyle/design.pandamstyle.js';

// `textOverflow: 'ellipsis'` also writes the two that it needs.
const BUNDLE = { overflow: 'textOverflow', whiteSpace: 'textOverflow' };

const camel = (property) =>
  property
    .replace(/^-/, '')
    .replace(/^(webkit|moz)-/, (_, v) => `${v[0].toUpperCase()}${v.slice(1)}-`)
    .replace(/-([a-z])/g, (_, c) => c.toUpperCase());

const ast = (text) =>
  parse(text, { sourceType: 'module', plugins: ['jsx'] }).program;

function* nodes(node) {
  if (node == null || typeof node.type !== 'string') return;
  yield node;
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value])
      if (child != null && typeof child === 'object') yield* nodes(child);
}

const nameOf = (property) =>
  property.key?.name ?? String(property.key?.value ?? '');
const member = (object, name) =>
  object?.type === 'ObjectExpression'
    ? object.properties.find((p) => nameOf(p) === name)
    : undefined;

/** `variable -> its initial value`, and the helpers that return an object. */
function bindings(program) {
  const out = new Map();
  for (const node of nodes(program))
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier')
      out.set(node.id.name, node.init);
  return out;
}

const isRef = (node) =>
  /^pandamstyle-style-ref$/.test(member(node, 'kind')?.value?.value ?? '');
const classesOf = (ref) =>
  member(ref, 'entries').value.elements.flatMap((entry) =>
    (entry.elements[1].value ?? '').split(' '),
  );

/** Every style of a generated module, as `place -> classes`. */
function styleRefs(program) {
  const out = [];
  const visit = (node, place) => {
    if (node?.type !== 'ObjectExpression') return;
    if (isRef(node)) out.push({ place, classes: classesOf(node) });
    else
      for (const property of node.properties)
        visit(property.value, [...place, nameOf(property)]);
  };
  for (const [name, value] of bindings(program)) {
    if (value?.type === 'CallExpression') {
      const recipe = value.arguments[0];
      const id = member(recipe, 'recipeId')?.value.value;
      if (id != null) visit(recipe, ['recipes', id]);
    } else visit(value, [name]);
  }
  return out;
}

/** The name in `['$resource', name]`. */
const resourceIn = (value) =>
  value?.type === 'ArrayExpression' && value.elements[0]?.value === '$resource'
    ? value.elements[1].value
    : null;

/** The properties below one place, each with the conditions around it. */
function leaves(node, helpers, conditions, use) {
  const out = [];
  const walk = (object, property, under, line) => {
    for (const p of object.properties) {
      const name = nameOf(p);
      const at = line ?? p.loc?.start.line;
      const value =
        p.value?.type === 'CallExpression' &&
        helpers.get(p.value.callee.name)?.body?.type === 'ObjectExpression'
          ? helpers.get(p.value.callee.name).body
          : p.value;
      const called = value === p.value ? line : at;
      if (name === '$use') out.push(...use(resourceIn(value), under));
      else if (property == null && name.startsWith('_'))
        walk(value, null, [...under, name.slice(1)], called);
      else if (property == null && conditions[name] != null)
        walk(value, null, [...under, name], called);
      else if (value?.type === 'ObjectExpression')
        walk(
          value,
          property ?? name,
          property ? [...under, name] : under,
          called,
        );
      else
        out.push({
          property: property ?? name,
          under: (property ? [...under, name] : under).filter(
            (c) => c !== 'base',
          ),
          line: at,
          resource: resourceIn(value),
        });
    }
  };
  walk(node, null, []);
  return out;
}

const arms = (condition) =>
  typeof condition === 'string'
    ? condition.split(/,\s*(?=[:[])/)
    : [condition.selector];

/**
 * Reads the sources of `sources` and the generated modules of the build in
 * `root`. `find` returns the lines that wrote one declaration of one class.
 */
export function sourceIndex({ sources, root, definition, pages }) {
  const { conditions } = definition;
  const files = new Map();
  const read = (file) => {
    if (!files.has(file)) {
      const program = ast(fs.readFileSync(path.join(sources, file), 'utf8'));
      files.set(file, { program, names: bindings(program) });
    }
    return files.get(file);
  };
  /** A section of the definition is an export or a member of the default. */
  const section = (...place) => {
    for (const file of DEFINITIONS) {
      const { program, names } = read(file);
      const whole = program.body.find(
        (n) => n.type === 'ExportDefaultDeclaration',
      )?.declaration;
      let property = null;
      let node = names.get(place[0]) ?? member(whole, place[0])?.value;
      for (const name of place.slice(1)) {
        property = member(node, name);
        node = property?.value;
      }
      if (node != null && property != null)
        return { file, node, line: property.loc.start.line };
    }
    return null;
  };
  const use = (name, under) => {
    const { file, node } = section('resources', name);
    return leaves(
      member(node, 'value').value,
      read(file).names,
      conditions,
    ).map((leaf) => ({ ...leaf, file, under: [...under, ...leaf.under] }));
  };
  const places = [
    ...pages.flatMap((page) =>
      styleRefs(
        ast(fs.readFileSync(path.join(root, '.pandamstyle/js', page), 'utf8')),
      ).map((ref) => ({ ...ref, file: page })),
    ),
    ...styleRefs(ast(fs.readFileSync(path.join(root, MODULE), 'utf8'))),
  ];
  const written = ({ place, file }) => {
    if (file == null) {
      const [, id, part, ...rest] = place;
      const at = section(
        'recipes',
        id,
        ...(part === 'base' ? ['base', ...rest] : ['variants', ...rest]),
      );
      return {
        ...at,
        leaves: leaves(at.node, read(at.file).names, conditions, use),
      };
    }
    const { names } = read(file);
    let node = names.get(place[0]);
    const line = node.loc.start.line;
    if (node.type !== 'CallExpression') throw new Error(`${file}: ${place}`);
    // The declarations of a pattern are its own: the call carries them.
    if (node.callee.type === 'MemberExpression') return { file, line };
    node = member(node.arguments[0], place[1])?.value;
    return { file, leaves: leaves(node, names, conditions, use) };
  };

  function lineIn(at, property, text) {
    if (at.leaves == null) return at;
    const name = camel(property);
    const family = (leaf) => {
      if (leaf.property === name) return 3;
      const related =
        name.startsWith(leaf.property) || leaf.property.startsWith(name);
      return related ? 2 : Number(BUNDLE[name] === leaf.property);
    };
    const holds = (leaf) =>
      leaf.under.every((c) =>
        arms(conditions[c]).some((arm) =>
          text.includes(arm.replace('@media ', '')),
        ),
      );
    const [best] = at.leaves
      .filter((leaf) => family(leaf) > 0 && holds(leaf))
      .sort((x, y) => family(y) - family(x) || y.under.length - x.under.length);
    return best == null ? null : { ...best, file: best.file ?? at.file };
  }

  return {
    /** `text` is the media and selector of the rule, as emitted. */
    find(className, elementClasses, property, text) {
      const found = places
        .filter((p) => p.classes.includes(className))
        .map((p) => ({
          p,
          shared: p.classes.filter((c) => elementClasses.includes(c)).length,
        }))
        .sort((x, y) => y.shared - x.shared)
        .map(({ p }) => lineIn(written(p), property, text))
        .find(Boolean);
      return found == null
        ? null
        : { at: `${found.file}:${found.line}`, resource: found.resource };
    },
    /** The line of one declaration of a keyframes resource. */
    frame(resource, property, key) {
      const { file, node } = section('resources', resource);
      const stop = member(node, 'value').value.properties.find(
        (p) => ({ from: '0%', to: '100%' })[nameOf(p)] === key,
      );
      const { line } = member(stop.value, camel(property)).loc.start;
      return `${file}:${line}`;
    },
    theme: (id) => {
      const at = section('themes', id);
      return `${at.file}:${at.line}`;
    },
  };
}
