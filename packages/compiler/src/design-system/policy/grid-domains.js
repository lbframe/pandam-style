/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - grid placement, tracks and areas (CE-04.2).
 *
 * A flow or a placement is one small value: `GRID_ROWS` are opt-in rows, as in
 * `layout-domains.js`, approved through `propertyDomains`. A track list or an
 * area map is structured: `GRID_RESOURCE_KINDS` are kinds of named resources
 * (`resourceKinds`), written by the definition only and selected by name.
 *
 * It has no import, so the compat-data generator reads the same names.
 */

const LINE = '<grid-line>';
const LINES = ['row-start', 'column-start', 'row-end', 'column-end'];
const line = (key) => ({ key, grammar: LINE, family: 'grid' });

export const GRID_ROWS = Object.freeze([
  {
    key: 'gridAutoFlow',
    grammar: 'row | column | dense | [ row | column ] && dense',
    family: 'grid',
    opaqueValues: ['row dense', 'column dense'],
  },
  line('gridRowStart'),
  line('gridRowEnd'),
  line('gridColumnStart'),
  line('gridColumnEnd'),
  ...['Row', 'Column'].map((axis) => ({
    key: `grid${axis}`,
    grammar: `${LINE} [ / ${LINE} ]?`,
    family: 'grid',
    longhands: ['start', 'end'].map(
      (edge) => `grid-${axis.toLowerCase()}-${edge}`,
    ),
  })),
  {
    key: 'gridArea',
    grammar: `${LINE} [ / ${LINE} ]{0,3}`,
    family: 'grid',
    longhands: LINES.map((name) => `grid-${name}`),
  },
]);

// ---------------------------------------------------------------------------
// Names and lines.

const NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
// Words that a `<custom-ident>` of the grid properties cannot be.
const RESERVED = new Set([
  'auto',
  'span',
  'none',
  'default',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
]);
const isName = (text) =>
  typeof text === 'string' &&
  NAME.test(text) &&
  !RESERVED.has(text.toLowerCase());

// A browser may clamp a line number; every engine reaches this one.
const MAX_LINE = 1000;

function readLine(text) {
  const words = text.trim().split(/\s+/);
  if (words.length === 1 && words[0].toLowerCase() === 'auto') {
    return { text: 'auto' };
  }
  const isSpan = (word) => word.toLowerCase() === 'span';
  // `span` comes before or after the number and the name, never between them.
  const span = isSpan(words[0]) || isSpan(words.at(-1));
  if (span) words.splice(isSpan(words[0]) ? 0 : words.length - 1, 1);
  let number = null;
  let name = null;
  for (const word of words) {
    if (/^[+-]?\d+$/.test(word) && number == null) number = Number(word);
    else if (isName(word) && name == null) name = word;
    else if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word) && number == null) {
      return { rule: 'non-integer' };
    } else return { rule: 'grammar-mismatch' };
  }
  if (number == null && name == null) return { rule: 'grammar-mismatch' };
  if (
    number != null &&
    (number === 0 || Math.abs(number) > MAX_LINE || (span && number < 0))
  ) {
    return { rule: 'out-of-bounds' };
  }
  return {
    text: [span ? 'span' : null, number, name]
      .filter((part) => part != null)
      .join(' '),
    name,
    // A name alone also finds the `-start` or `-end` line of an area.
    exact: span || number != null,
  };
}

/**
 * A placement value of at most `count` lines: `{ canonical, lines }`, or
 * `{ rule }` naming the refusal. A lone line number is a JS number.
 */
export function readGridLines(value, count) {
  const parts = String(value).split('/');
  if (parts.length > count) return { rule: 'grammar-mismatch' };
  const lines = parts.map(readLine);
  const refused = lines.find(({ rule }) => rule != null);
  if (refused != null) return { rule: refused.rule };
  const text = lines.map((entry) => entry.text).join(' / ');
  return { canonical: /^-?\d+$/.test(text) ? Number(text) : text, lines };
}

// The edge of each line that a placement property sets, in CSS order.
const EDGES = new Map([
  ['gridRow', ['start', 'end']],
  ['gridColumn', ['start', 'end']],
  ['gridArea', ['start', 'start', 'end', 'end']],
]);
const edgesOf = (property) =>
  EDGES.get(property) ?? [property.endsWith('Start') ? 'start' : 'end'];

/**
 * The names of an approved placement that no resource of the definition gives a
 * line to; `defined` is its `definedGridLines`.
 */
export function unresolvedGridNames(property, value, defined) {
  const edges = edgesOf(property);
  const { lines = [] } = readGridLines(value, edges.length);
  // An omitted line repeats the name of the line it completes, or is `auto`.
  const all = edges.map((_, i) => lines[i] ?? null);
  const repeated = (entry) => (entry?.exact === false ? entry : null);
  all[1] ??= repeated(all[0]);
  if (edges.length === 4) {
    all[2] ??= repeated(all[0]);
    all[3] ??= repeated(all[1]);
  }
  const missing = edges.flatMap((edge, i) => {
    const entry = all[i];
    return entry?.name == null ||
      defined.has(entry.name) ||
      (!entry.exact && defined.has(`${entry.name}-${edge}`))
      ? []
      : [entry.name];
  });
  return [...new Set(missing)];
}

/**
 * Every line name that the resources of a definition give a grid. It runs
 * before they are checked, so it reads any shape and skips what it cannot.
 */
export function definedGridLines(resources) {
  const defined = new Set();
  const add = (names) => {
    if (Array.isArray(names)) for (const name of names) defined.add(name);
  };
  const readers = {
    tracks(list) {
      if (!Array.isArray(list)) return;
      for (const entry of list) {
        add(entry?.names);
        if (Array.isArray(entry?.subgrid)) entry.subgrid.forEach(add);
        readers.tracks(entry?.tracks);
      }
    },
    areas(rows) {
      if (!Array.isArray(rows)) return;
      for (const name of rows.filter(Array.isArray).flat()) {
        defined.add(`${name}-start`).add(`${name}-end`);
      }
    },
    // A declaration set can hold a structure inline, also under a condition.
    declarations(style, kind = null) {
      if (Array.isArray(style)) readers[kind]?.(style);
      else if (style != null && typeof style === 'object') {
        for (const [key, value] of Object.entries(style)) {
          readers.declarations(value, KIND_OF.get(key) ?? kind);
        }
      }
    },
  };
  for (const { kind, value } of resources) readers[kind]?.(value);
  return defined;
}

// ---------------------------------------------------------------------------
// Resources. `lower(value, size, refuse)` returns the CSS text; `size(text,
// path)` checks one size and returns `{ text, type }`, `type` being 'fixed' (a
// length or a percentage) or 'flex', or null when it refused it.

const MAX_ENTRIES = 64;
const MAX_REPEAT = 1000;
const INTRINSIC = new Set(['auto', 'min-content', 'max-content']);
const AUTO_REPEAT = new Set(['auto-fill', 'auto-fit']);

const isRecord = (value) =>
  value != null && typeof value === 'object' && !Array.isArray(value);
// The entry is exactly these keys, so a misspelled one is never ignored.
const hasKeys = (value, ...keys) =>
  isRecord(value) &&
  Reflect.ownKeys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const sized = (list) =>
  Array.isArray(list) && list.length > 0 && list.length <= MAX_ENTRIES;
const isKeyword = (value, keyword) =>
  value.length === 1 && value[0] === keyword;

function lineNames(names, path, refuse) {
  if (!Array.isArray(names) || names.length > MAX_ENTRIES) {
    refuse(path, 'line-names');
    return '[]';
  }
  for (const [index, name] of Array.from(names).entries()) {
    if (!isName(name)) refuse([...path, String(index)], 'name');
  }
  return `[${names.join(' ')}]`;
}

function breadth(value, path, { size }) {
  return INTRINSIC.has(value)
    ? { text: value, type: 'intrinsic' }
    : size(value, path);
}

/** One track: `{ text, fixed }`, `fixed` as CSS says it for auto-repeat. */
function track(value, path, context) {
  const { refuse, size } = context;
  if (hasKeys(value, 'min', 'max')) {
    const min = breadth(value.min, [...path, 'min'], context);
    const max = breadth(value.max, [...path, 'max'], context);
    if (min == null || max == null) return null;
    if (min.type === 'flex') {
      refuse([...path, 'min'], 'flexible-minimum');
      return null;
    }
    return {
      text: `minmax(${min.text}, ${max.text})`,
      fixed: min.type === 'fixed' || max.type === 'fixed',
    };
  }
  if (hasKeys(value, 'fitContent')) {
    const limit = size(value.fitContent, [...path, 'fitContent']);
    if (limit == null) return null;
    if (limit.type !== 'fixed') {
      refuse([...path, 'fitContent'], 'track-size');
      return null;
    }
    return { text: `fit-content(${limit.text})`, fixed: false };
  }
  const single = breadth(value, path, context);
  return single && { text: single.text, fixed: single.type === 'fixed' };
}

/** Tracks and line names, in order. `repeats` is null where CSS takes none. */
function trackList(list, path, context) {
  const { refuse, seen, repeats } = context;
  if (!sized(list)) {
    refuse(path, 'track-count');
    return '';
  }
  let named = false;
  let tracks = 0;
  const text = Array.from(list, (value, index) => {
    const at = [...path, String(index)];
    if (repeats != null && hasKeys(value, 'names')) {
      if (named) refuse(at, 'adjacent-line-names');
      named = true;
      return lineNames(value.names, [...at, 'names'], refuse);
    }
    named = false;
    tracks++;
    if (repeats === 'top' && hasKeys(value, 'repeat', 'tracks')) {
      const { repeat } = value;
      if (AUTO_REPEAT.has(repeat)) {
        if (seen.auto) refuse([...at, 'repeat'], 'second-auto-repeat');
        seen.auto = true;
      } else if (
        !Number.isInteger(repeat) ||
        repeat < 1 ||
        repeat > MAX_REPEAT
      ) {
        refuse([...at, 'repeat'], 'repeat-count');
      }
      const inner = trackList(value.tracks, [...at, 'tracks'], {
        ...context,
        repeats: 'inside',
      });
      return `repeat(${repeat}, ${inner})`;
    }
    const result = track(value, at, context);
    if (result == null) return '';
    if (!result.fixed) seen.unfixed.push(at);
    return result.text;
  });
  if (tracks === 0) refuse(path, 'track-count');
  return text.join(' ');
}

function lowerTracks(value, size, refuse) {
  if (isKeyword(value, 'none')) return 'none';
  if (value.length === 1 && hasKeys(value[0], 'subgrid')) {
    const { subgrid } = value[0];
    if (!Array.isArray(subgrid) || subgrid.length > MAX_ENTRIES) {
      refuse(['0', 'subgrid'], 'line-names');
      return null;
    }
    return [
      'subgrid',
      ...Array.from(subgrid, (names, index) =>
        lineNames(names, ['0', 'subgrid', String(index)], refuse),
      ),
    ].join(' ');
  }
  const seen = { auto: false, unfixed: [] };
  const text = trackList(value, [], { size, refuse, seen, repeats: 'top' });
  if (seen.auto) {
    for (const path of seen.unfixed) refuse(path, 'auto-repeat-fixed-size');
  }
  return text;
}

function lowerAutoTracks(value, size, refuse) {
  const seen = { auto: false, unfixed: [] };
  return trackList(value, [], { size, refuse, seen, repeats: null });
}

function lowerAreas(rows, _size, refuse) {
  if (isKeyword(rows, 'none')) return 'none';
  if (!sized(rows)) {
    refuse([], 'area-count');
    return null;
  }
  const areas = new Map();
  for (const [y, row] of Array.from(rows).entries()) {
    if (!sized(row)) {
      refuse([String(y)], 'area-count');
      return null;
    }
    if (row.length !== rows[0].length) {
      refuse([String(y)], 'area-row-length');
      return null;
    }
    for (const [x, name] of Array.from(row).entries()) {
      if (name === '.') continue;
      const path = [String(y), String(x)];
      if (!isName(name)) {
        refuse(path, 'name');
        continue;
      }
      const area = areas.get(name);
      if (area == null) {
        areas.set(name, { left: x, right: x, top: y, bottom: y, cells: 1 });
        continue;
      }
      area.left = Math.min(area.left, x);
      area.right = Math.max(area.right, x);
      area.bottom = y;
      area.cells++;
      area.last = path;
    }
  }
  for (const { left, right, top, bottom, cells, last } of areas.values()) {
    // As many cells as its bounding box: one filled rectangle.
    if ((right - left + 1) * (bottom - top + 1) !== cells) {
      refuse(last, 'area-rectangle');
    }
  }
  return rows.map((row) => `"${row.join(' ')}"`).join(' ');
}

// `gridTemplateRows` first: a resource is checked on its first property, and a
// `gridTemplateColumns` domain governs that property only.
export const GRID_RESOURCE_KINDS = Object.freeze({
  tracks: {
    properties: ['gridTemplateRows', 'gridTemplateColumns'],
    lower: lowerTracks,
  },
  autoTracks: {
    properties: ['gridAutoRows', 'gridAutoColumns'],
    lower: lowerAutoTracks,
  },
  areas: { properties: ['gridTemplateAreas'], lower: lowerAreas },
});

const KIND_OF = new Map(
  Object.entries(GRID_RESOURCE_KINDS).flatMap(([kind, { properties }]) =>
    properties.map((property) => [property, kind]),
  ),
);

/** The CSS names of the rows and of the resource properties. */
export function gridPropertyNames() {
  return [
    ...GRID_ROWS.map(({ key }) => key),
    ...Object.values(GRID_RESOURCE_KINDS).flatMap((kind) => kind.properties),
  ].map((key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
}
