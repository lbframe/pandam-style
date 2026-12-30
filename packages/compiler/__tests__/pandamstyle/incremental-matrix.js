/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The incremental matrix (CE-12.2): projects made from the registrations,
 * random edits of them, and one comparison. After each step, a warm session and
 * a cold process on a copy of the same files show the same bytes, or refuse with
 * the same diagnostics and leave the disk as it was. The rules are in
 * `docs/architecture/incremental-identity.md`.
 *
 * Nothing here names a property, a kind or a pattern: the projects come from
 * `projection-cases.js`. A new kind of input is one entry of `EDITS`.
 */

'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  OUT,
  decode,
  differences,
  isRecord,
  observe,
  onDisk,
  openSession,
} = require('./incremental-observe.cjs');
const {
  buildAll,
  callCases,
  callVerdict,
  casesOf,
  compilerVerdict,
  sourceOf,
  writeExampleFiles,
} = require('./projection-cases');
const { loadCompiler } = require('./session-helpers');

const { token, tokenPathOf } = loadCompiler();
const COLD = path.join(__dirname, 'incremental-observe.cjs');
const LOCALES = [
  'C',
  'en_US.UTF-8',
  'et_EE.UTF-8',
  'da_DK.UTF-8',
  'cs_CZ.UTF-8',
];
const ZONES = ['UTC', 'Pacific/Kiritimati', 'America/St_Johns'];

// ---------------------------------------------------------------- random ---

function randomOf(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (count) => Math.floor(next() * count);
  return {
    int,
    chance: (odds) => next() < odds,
    pick: (list) => list[int(list.length)],
    shuffle(list) {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

// ----------------------------------------------------------- the projects ---

/** A definition as JSON, for the model and for the request of a process. */
function encode(value) {
  if (Array.isArray(value)) return value.map(encode);
  const name = tokenPathOf(value, 'author');
  if (name != null) return { $token: name };
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, encode(item)]),
  );
}
const decodeValue = (value, rootDir) => decode(value, token, rootDir);
const copyOf = (value) => structuredClone(value);
/** The tokens that an encoded value names. */
const tokensOf = (value) => {
  if (value === null || typeof value !== 'object') return [];
  if (Object.hasOwn(value, '$token')) return [value.$token];
  return Object.values(value).flatMap(tokensOf);
};
const isAtom = (value) =>
  !(Array.isArray(value) || isRecord(value)) ||
  Object.hasOwn(value, '$token') ||
  Object.hasOwn(value, '$url') ||
  value[0] === '$resource';

/** Where a package has its module, linked or installed. */
const HOMES = {
  linked: (prefix) => `libs/${prefix}/index.js`,
  installed: (prefix) => `node_modules/@acme/${prefix}/index.js`,
};
const homeOf = (entry) => path.posix.dirname(entry.url.$url);
/** Each package of a definition gets a module in the project. */
function withPlaces(definition) {
  for (const [prefix, entry] of Object.entries(definition.packages ?? {}))
    entry.url = { $url: HOMES.linked(prefix) };
  return definition;
}
/** The files of a package: what its resources name, and its version. */
const filesOf = (entry, name) => ({
  [`${homeOf(entry)}/package.json`]: `{"name":"${name}","version":"1.0.0"}`,
  ...Object.fromEntries(
    Object.entries(EXAMPLE_FILES).map(([file, bytes]) => [
      `${homeOf(entry)}/${file}`,
      bytes,
    ]),
  ),
});

const pools = new Map();
/** What a page of a system can write: `{ definition, styles, calls }`. */
function poolOf(name) {
  if (!pools.has(name)) {
    const [entry] = buildAll([name]);
    pools.set(name, {
      definition: withPlaces(
        encode({ ...entry.definition, systemId: 'matrix' }),
      ),
      styles: casesOf(entry, { values: 3, foreign: 0, names: 0 })
        .filter(({ style }) => compilerVerdict(entry.system, style) == null)
        .map(({ style }) => encode(style)),
      calls: callCases(entry.system)
        .filter((call) => callVerdict(entry.system, call) == null)
        .map(({ of, id, options = {} }) => ({
          of,
          id,
          options: encode(options),
          slots: entry.definition[of]?.[id]?.slots ?? null,
        })),
    });
  }
  return pools.get(name);
}

const EXAMPLE_FILES = (() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-matrix-files-'));
  writeExampleFiles(root);
  const files = {};
  for (const name of fs.readdirSync(root, { recursive: true }))
    if (fs.statSync(path.join(root, name)).isFile())
      files[name] = fs.readFileSync(path.join(root, name), 'latin1');
  fs.rmSync(root, { recursive: true });
  return files;
})();

const DESIGN = '$design';
function createModel(system, random) {
  const pool = poolOf(system);
  const page = (design, count) => ({
    kind: 'page',
    design,
    styles: Array.from({ length: count }, () => random.pick(pool.styles)),
    calls: [random.pick(pool.calls)],
    theme: null,
    imports: [],
  });
  const definition = copyOf(pool.definition);
  return {
    system,
    definition,
    config: {
      designSystemFile: 'design.js',
      roots: ['src'],
      engineOptions: {},
      useCSSLayers: false,
      auditPolicy: 'reference',
      targets:
        system === 'platform' ? { profiles: ['pandamstyle:electron@1'] } : null,
    },
    files: Object.assign(
      { ...EXAMPLE_FILES },
      ...Object.entries(definition.packages ?? {}).map(([prefix, entry]) =>
        filesOf(entry, `@acme/${prefix}`),
      ),
    ),
    // What a module of a package says beside its data.
    notes: {},
    modules: {
      'src/a.js': { ...page(DESIGN, 3), theme: 'dark' },
      'src/b.tsx': { ...page('src/relay.js', 2), imports: ['lib/values.js'] },
      'src/deep/c.ts': page('src/relay.js', 2),
      'src/relay.js': { kind: 'relay', to: 'lib/system.js' },
      'lib/system.js': { kind: 'relay', to: DESIGN },
      'lib/values.js': { kind: 'values', value: 1 },
    },
  };
}

const EXTENSION = /\.(jsx?|tsx?|mjs|cjs)$/;
/** The text of each file of a model, by its path. */
function render({ config, definition, files, modules, notes }) {
  const design = `${OUT}/${config.designSystemFile}`;
  const out = { ...files };
  for (const entry of Object.values(definition.packages ?? {})) {
    const file = entry?.url?.$url;
    if (file === undefined) continue;
    const { tokens, ...rest } = entry;
    const text = (value) => JSON.stringify(value ?? null);
    const tokensFile = `${path.posix.dirname(file)}/tokens.js`;
    out[file] =
      `import { tokens } from './tokens.js';\n${notes[file] ?? ''}export default [tokens, ${text(rest)}];\n`;
    out[tokensFile] =
      `${notes[tokensFile] ?? ''}export const tokens = ${text(tokens)};\n`;
  }
  for (const [file, spec] of Object.entries(modules)) {
    const request = (target) => {
      const to = path.posix.relative(
        path.posix.dirname(file),
        target === DESIGN ? design : target,
      );
      const local = to.startsWith('.') ? to : `./${to}`;
      return `'${spec.bare ? local.replace(EXTENSION, '') : local}'`;
    };
    if (spec.kind === 'text') out[file] = spec.text;
    else if (spec.kind === 'values')
      out[file] = `export const value = ${spec.value};\n`;
    else if (spec.kind === 'relay')
      out[file] = `export * from ${request(spec.to)};\n`;
    else out[file] = pageText(spec, request);
  }
  return out;
}

const memberOf = (of, id) =>
  /^\w+$/.test(id) ? `${of}.${id}` : `${of}[${JSON.stringify(id)}]`;
function pageText({ design, styles, calls, theme, imports, kept }, request) {
  const names = new Set(['create', 'props']);
  const lines = [];
  const rules = styles.map(
    (style, i) => `  s${i}: ${sourceOf(decodeValue(style))},`,
  );
  lines.push(`const s = create({\n${rules.join('\n')}\n});`);
  styles.forEach((_, i) => {
    const more =
      theme === null || i > 0 ? '' : `, ${memberOf('themes', theme)}`;
    if (more !== '') names.add('themes');
    lines.push(`export const p${i} = props(s.s${i}${more});`);
  });
  calls.forEach(({ of, id, options, slots }, i) => {
    names.add(of);
    const call = `${memberOf(of, id)}(${sourceOf(decodeValue(options))})`;
    if (slots == null) lines.push(`export const c${i} = props(${call});`);
    else
      lines.push(
        `const c${i} = ${call};`,
        `export const d${i} = props(c${i}.${slots[0]});`,
      );
  });
  // The stylesheet has no rule that reads this one.
  if (kept != null) lines.push(`export const kept = token('${kept}');`);
  const body = lines.join('\n');
  if (/\btoken\(/.test(body)) names.add('token');
  return [
    `import { ${[...names].join(', ')} } from ${request(design)};`,
    ...imports.map((target, i) => `import * as m${i} from ${request(target)};`),
    body,
    ...imports.map((_, i) => `export const n${i} = m${i};`),
    '',
  ].join('\n');
}

// -------------------------------------------------------------- the edits ---

const pagesOf = ({ modules }) =>
  Object.keys(modules).filter((file) => modules[file].kind === 'page');
const relaysOf = ({ modules }) =>
  Object.keys(modules).filter((file) => modules[file].kind === 'relay');
const pickPage = (model, random) => {
  const pages = pagesOf(model);
  return pages.length === 0 ? null : model.modules[random.pick(pages)];
};
const freeName = (taken, stem) => {
  for (let i = 1; ; i++) if (!taken.has(`${stem}${i}`)) return `${stem}${i}`;
};

/** The records of a definition that hold named members, by their path. */
function recordsOf(definition) {
  const out = [];
  const walk = (value, at) => {
    if (isAtom(value)) return;
    if (at.length > 0) out.push(at);
    for (const [key, item] of Object.entries(value)) walk(item, [...at, key]);
  };
  walk(definition, []);
  return out;
}
const at = (root, keys) => keys.reduce((value, key) => value[key], root);

/** The path of a record in the package that has it, or in the project. */
const ownKeys = (keys) =>
  (keys[0] === 'packages' && keys.length > 2) || keys[0] === 'overrides'
    ? keys.slice(keys[0] === 'packages' ? 2 : 1)
    : keys;
/**
 * A record of the definition and one key of it. A member of the vocabulary
 * comes first: a token, a condition, a recipe, a resource, an entry.
 */
function pickMember({ definition }, random, { deep = 0.3 } = {}) {
  const records = recordsOf(definition).filter(
    (keys) => Object.keys(at(definition, keys)).length > 0,
  );
  const named = records.filter((keys) => {
    const own = ownKeys(keys);
    return own.length === (own[0] === 'tokens' ? 2 : 1);
  });
  // Each kind of member has the same chance, whatever the number of its names.
  const keys = random.chance(deep) ? random.pick(records) : random.pick(named);
  const record = at(definition, keys);
  return { record, key: random.pick(Object.keys(record)), keys };
}

/** Each `[holder, key]` of a plain value below `keys`. */
function leavesOf(definition, keys) {
  const out = [];
  const walk = (holder, key) => {
    if (isAtom(holder[key])) out.push([holder, key]);
    else for (const name of Object.keys(holder[key])) walk(holder[key], name);
  };
  walk(at(definition, keys.slice(0, -1)), keys.at(-1));
  return out;
}

const WORDS = {
  serif: 'monospace',
  'ease-out': 'ease-in',
  solid: 'dashed',
  ':hover': ':focus',
  '::before': '::after',
  opacity: 'color',
  '[data-on]': '[data-off]',
  public: 'private',
  private: 'public',
  ancestor: 'descendant',
  'closest-side': 'farthest-side',
};
/** The full names below `keys` of each package. */
const inPackages = (definition, ...keys) =>
  Object.entries(definition.packages ?? {}).flatMap(([prefix, entry]) =>
    Object.keys(keys.reduce((value, key) => value?.[key], entry) ?? {}).map(
      (name) => `${prefix}.${name}`,
    ),
  );
/** Another value of the same shape, most of the time. */
function vary(value, model, random) {
  const { definition } = model;
  if (isRecord(value)) {
    if (Object.hasOwn(value, '$url')) return { $url: `${value.$url}x` };
    const [category] = value.$token.split('.');
    const names = [
      ...Object.keys(definition.tokens?.[category] ?? {}),
      ...inPackages(definition, 'tokens', category),
    ]
      .map((name) => `${category}.${name}`)
      .filter((name) => name !== value.$token);
    return { $token: random.pick([`${category}.zz`, ...names, ...names]) };
  }
  if (Array.isArray(value)) {
    const all = {
      ...definition.resources,
      ...Object.fromEntries(
        Object.entries(definition.packages ?? {}).flatMap(([prefix, entry]) =>
          Object.entries(entry?.resources ?? {}).map(([name, one]) => [
            `${prefix}.${name}`,
            one,
          ]),
        ),
      ),
    };
    const kind = all[value[1]]?.kind;
    const names = Object.keys(all).filter(
      (name) => name !== value[1] && all[name]?.kind === kind,
    );
    return ['$resource', random.pick(['zz', ...names, ...names])];
  }
  if (typeof value === 'number')
    return random.pick([value + 1, value / 2, 0, 1].filter((n) => n !== value));
  if (typeof value === 'boolean') return !value;
  if (typeof value !== 'string') return value;
  if (Object.hasOwn(WORDS, value)) return WORDS[value];
  const digits = [...value.matchAll(/[1-9]/g)];
  if (digits.length > 0) {
    const { index } = random.pick(digits);
    const digit = String((Number(value[index]) % 9) + 1);
    return value.slice(0, index) + digit + value.slice(index + 1);
  }
  // Two letters that a sum of characters does not tell apart.
  if (/^[A-Z][a-z]/.test(value))
    return (
      String.fromCharCode(value.charCodeAt(0) + 1) +
      String.fromCharCode(value.charCodeAt(1) - 33) +
      value.slice(2)
    );
  return `${value}x`;
}

/** The same definition and pages with another name for one member. */
function renameEverywhere(model, keys, from, to) {
  const own = ownKeys(keys);
  if (keys[0] === 'packages' && own !== keys) {
    // The package writes its name, and the project the full one.
    const [, prefix] = keys;
    const { packages } = model.definition;
    packages[prefix] = renamer(own, from, to)(packages[prefix]);
    if (own[0] !== 'conditions')
      [from, to] = [from, to].map((name) => `${prefix}.${name}`);
  }
  const { packages, ...project } = model.definition;
  const inValue = renamer(own, from, to);
  model.definition = {
    ...inValue(project),
    ...(packages === undefined ? {} : { packages }),
  };
  for (const spec of Object.values(model.modules)) {
    if (spec.kind !== 'page') continue;
    spec.styles = spec.styles.map(inValue);
    spec.calls = spec.calls.map((call) => ({
      ...call,
      id: own[0] === call.of && call.id === from ? to : call.id,
      options: inValue(call.options),
    }));
    if (own[0] === 'themes' && spec.theme === from) spec.theme = to;
  }
}

/** Renames the member `from` of the record at `keys` in a value. */
function renamer(keys, from, to) {
  const place = keys.join('.');
  // The id of a token has its category.
  const [old, next] =
    keys[0] === 'tokens'
      ? [`${keys[1]}.${from}`, `${keys[1]}.${to}`]
      : [null, null];
  const inValue = (value) => {
    if (Array.isArray(value)) {
      if (value[0] === '$resource')
        return place === 'resources' && value[1] === from
          ? ['$resource', to]
          : value;
      return value.map(inValue);
    }
    if (!isRecord(value)) return value;
    if (Object.hasOwn(value, '$token'))
      return value.$token === old ? { $token: next } : value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        if (place === 'conditions' && key === from) return [to, inValue(item)];
        if (place === 'conditions' && key === `_${from}`)
          return [`_${to}`, inValue(item)];
        if (key === 'ref' && item === old) return [key, next];
        if (key === 'approvedResources' && place === 'resources')
          return [key, item.map((name) => (name === from ? to : name))];
        if (key === 'overrides' && isRecord(item?.[keys[0]]))
          return [
            key,
            {
              ...item,
              [keys[0]]: replaceKey(
                inValue(item[keys[0]]),
                old ?? from,
                next ?? to,
              ),
            },
          ];
        return [key, inValue(item)];
      }),
    );
  };
  return inValue;
}

const replaceKey = (record, from, to) =>
  Object.fromEntries(
    Object.entries(record).map(([key, item]) => [
      key === from ? to : key,
      item,
    ]),
  );

/** The values that each engine option can have. */
const OPTIONS = {
  classNamePrefix: ['x', 'pre', '_'],
  enableFontSizePxToRem: [false, true],
  enableLegacyValueFlipping: [false, true],
  enableLogicalStylesPolyfill: [false, true],
  enableMediaQueryOrder: [true, false],
  maxRelayDepth: [3, 8, 1],
  propertyValidationMode: ['silent', 'throw'],
  styleResolution: [
    'property-specificity',
    'application-order',
    'legacy-expand-shorthands',
  ],
};
const TARGETS = [
  null,
  { profiles: ['pandamstyle:default@1'] },
  { profiles: ['pandamstyle:electron@1'] },
  {
    profiles: ['project:recent'],
    define: { recent: { query: 'chrome 140' } },
  },
];
/** The values that each field of the configuration can have. */
const CONFIG = {
  designSystemFile: ['design.js', 'theme.js'],
  roots: [['src'], ['src', 'more'], ['src/a.js', 'src']],
  useCSSLayers: [false, true],
  auditPolicy: ['reference', 'inline'],
  targets: TARGETS,
};
const other = (values, value, random) =>
  random.pick(
    values.filter((item) => JSON.stringify(item) !== JSON.stringify(value)),
  );

/** The packages of the matrix system, for a project that has none. */
function kitOf(random) {
  const pool = poolOf('packages');
  const { packages, approvedResources, propertyDomains } = pool.definition;
  const text = JSON.stringify([
    copyOf(packages.lib),
    approvedResources,
    pool.styles.filter((style) => JSON.stringify(style).includes('lib.')),
    pool.calls.filter(({ id }) => id.startsWith('lib.')),
  ]).replaceAll('lib.', 'kit.');
  const [entry, approved, styles, calls] = JSON.parse(text);
  // One vocabulary for two packages, one marker for one component, and one
  // resource for the faces of a family and for the rule of an element.
  delete entry.conditions.libOn;
  for (const { value } of Object.values(entry.resources)) {
    if (value.family !== undefined) value.family += ' Kit';
    if (value.elements !== undefined) value.elements = ['body'];
  }
  entry.url = {
    $url: random.pick(Object.values(HOMES).map((home) => home('kit'))),
  };
  return {
    entry,
    approved,
    domains: propertyDomains,
    styles,
    calls: [random.pick(calls)],
  };
}
/** A package with a place, and its `package.json`; or `[null]`. */
function pickPackage({ definition }, random) {
  const entries = Object.values(definition.packages ?? {}).filter(
    (entry) => entry?.url?.$url !== undefined,
  );
  if (entries.length === 0) return [null];
  const entry = random.pick(entries);
  return [entry, `${homeOf(entry)}/package.json`];
}
/** The files that the resources of the packages can name. */
const packageFilesOf = ({ definition, files }) =>
  Object.values(definition.packages ?? {}).flatMap((entry) =>
    entry?.url?.$url === undefined
      ? []
      : Object.keys(files).filter(
          (name) =>
            name.startsWith(`${homeOf(entry)}/`) && !name.endsWith('.json'),
        ),
  );
function dropFiles(model, home) {
  for (const name of Object.keys(model.files))
    if (name.startsWith(`${home}/`)) delete model.files[name];
}
function otherBytes(model, names, random) {
  if (names.length === 0) return false;
  const name = random.pick(names);
  model.files[name] += name.endsWith('.svg')
    ? '<!-- -->'
    : String.fromCharCode(random.int(256));
  return undefined;
}

/**
 * One entry for each kind of edit. An entry changes the model, or returns false
 * when the model has no place for it. `context.pool` is what the system takes.
 */
const EDITS = {
  // ------------------------------------------------------- source files ---
  'style, change': (model, random, { pool }) => {
    const page = pickPage(model, random);
    if (page == null) return false;
    page.styles[random.int(page.styles.length)] = random.pick(pool.styles);
  },
  'style, add': (model, random, { pool }) => {
    const page = pickPage(model, random);
    if (page == null || page.styles.length > 8) return false;
    page.styles.push(random.pick(pool.styles));
  },
  'style, remove': (model, random) => {
    const page = pickPage(model, random);
    if (page == null || page.styles.length < 2) return false;
    page.styles.splice(random.int(page.styles.length), 1);
  },
  'style, shared': (model, random) => {
    const [from, to] = [pickPage(model, random), pickPage(model, random)];
    if (from == null || from === to) return false;
    to.styles.push(random.pick(from.styles));
  },
  'style, refused': (model, random) => {
    const page = pickPage(model, random);
    if (page == null) return false;
    page.styles.push({ color: `#00000${random.int(9)}` });
  },
  'selection, change': (model, random, { pool }) => {
    const page = pickPage(model, random);
    if (page == null) return false;
    page.calls = [random.pick(pool.calls)];
  },
  'theme, use': (model, random) => {
    const page = pickPage(model, random);
    if (page == null) return false;
    page.theme = other(
      [null, ...Object.keys(model.definition.themes ?? {})],
      page.theme,
      random,
    );
    if (page.theme === undefined) return false;
  },
  'token, first use': (model, random, { pool }) => {
    const page = pickPage(model, random);
    if (page == null || page.styles.length > 8) return false;
    const used = new Set(
      pagesOf(model).flatMap((file) => tokensOf(model.modules[file].styles)),
    );
    const styles = pool.styles.filter((style) =>
      tokensOf(style).some((name) => !used.has(name)),
    );
    if (styles.length === 0) return false;
    page.styles.push(random.pick(styles));
  },
  'token, last use': (model, random, { pool }) => {
    const pages = pagesOf(model).map((file) => model.modules[file]);
    const used = pages.flatMap(({ styles }) => tokensOf(styles));
    if (used.length === 0) return false;
    const name = random.pick(used);
    const without = (style) => !tokensOf(style).includes(name);
    for (const page of pages) {
      page.styles = page.styles.filter(without);
      if (page.styles.length === 0)
        page.styles.push(random.pick(pool.styles.filter(without)));
      if (page.kept === name) page.kept = null;
    }
  },
  'token, in a constant': (model, random) => {
    const page = pickPage(model, random);
    if (page == null) return false;
    const names = Object.entries(model.definition.tokens ?? {}).flatMap(
      ([category, own]) =>
        Object.keys(own)
          .filter((name) => own[name].visibility !== 'private')
          .map((name) => `${category}.${name}`),
    );
    page.kept = other([null, ...names], page.kept ?? null, random);
    if (page.kept === undefined) return false;
  },
  'page, add': (model, random, { pool }) => {
    const names = new Set(Object.keys(model.modules));
    if (names.size > 16) return false;
    const folder = random.pick(['src', 'src/deep', 'more', 'lib']);
    const stem = freeName(
      new Set([...names].map((name) => name.replace(EXTENSION, ''))),
      `${folder}/${random.pick(['p', 'index', 'aa', 'Z'])}`,
    );
    model.modules[`${stem}.${random.pick(['js', 'jsx', 'ts', 'tsx', 'mjs'])}`] =
      {
        kind: 'page',
        design: random.pick([DESIGN, ...relaysOf(model)]),
        styles: [random.pick(pool.styles), random.pick(pool.styles)],
        calls: [],
        theme: null,
        imports: [],
        bare: random.chance(0.3),
      };
  },
  'page, delete': (model, random) => {
    const pages = pagesOf(model);
    if (pages.length < 2) return false;
    delete model.modules[random.pick(pages)];
  },
  'page, rename': (model, random) => {
    const from = random.pick(Object.keys(model.modules));
    const to = `${random.pick(['src', 'src/deep', 'lib'])}/${freeName(
      new Set(
        Object.keys(model.modules).map((name) =>
          path.posix.basename(name).replace(EXTENSION, ''),
        ),
      ),
      'moved',
    )}${path.posix.extname(from)}`;
    model.modules = replaceKey(model.modules, from, to);
    if (random.chance(0.8)) retarget(model, from, to);
  },
  'page, the bytes of another': (model, random) => {
    const pages = pagesOf(model);
    if (pages.length < 2) return false;
    const [from, to] = random.shuffle(pages);
    model.modules[to] = copyOf(model.modules[from]);
  },
  'page, a fault of syntax': (model, random) => {
    const file = random.pick(Object.keys(model.modules));
    model.modules[file] = { kind: 'text', text: 'export const = ;\n' };
  },
  'import, add': (model, random) => {
    const page = pickPage(model, random);
    if (page == null || page.imports.length > 3) return false;
    page.imports.push(random.pick(Object.keys(model.modules)));
  },
  'import, remove': (model, random) => {
    const files = pagesOf(model).filter(
      (file) => model.modules[file].imports.length > 0,
    );
    if (files.length === 0) return false;
    const { imports } = model.modules[random.pick(files)];
    imports.splice(random.int(imports.length), 1);
  },
  'import, remove and delete its file': (model, random) => {
    const files = pagesOf(model).filter((file) =>
      model.modules[file].imports.some((to) =>
        Object.hasOwn(model.modules, to),
      ),
    );
    if (files.length === 0) return false;
    const from = random.pick(files);
    const { imports } = model.modules[from];
    const gone = random.pick(imports);
    if (gone === from) return false;
    // Another importer stays now and then: then the project is refused.
    for (const spec of random.chance(0.8) ? Object.values(model.modules) : [])
      spec.imports = (spec.imports ?? []).filter((to) => to !== gone);
    model.modules[from].imports = imports.filter((to) => to !== gone);
    const behind = model.modules[gone]?.imports ?? [];
    delete model.modules[gone];
    // A chain of files goes at once.
    const next = behind.find((to) => to !== from);
    if (next !== undefined && random.chance(0.5)) delete model.modules[next];
  },
  'import, of a missing file': (model, random) => {
    const page = pickPage(model, random);
    if (page == null) return false;
    page.imports.push('src/missing.js');
  },
  'import, the way to the design system': (model, random) => {
    const page = pickPage(model, random);
    if (page == null) return false;
    page.design = other([DESIGN, ...relaysOf(model)], page.design, random);
    if (page.design === undefined) return false;
  },
  'relay, another target': (model, random) => {
    const relays = relaysOf(model);
    if (relays.length === 0) return false;
    const relay = model.modules[random.pick(relays)];
    relay.to = other(
      [DESIGN, ...relays, ...Object.keys(model.modules)],
      relay.to,
      random,
    );
  },
  'relay, delete': (model, random) => {
    const relays = relaysOf(model);
    if (relays.length === 0) return false;
    delete model.modules[random.pick(relays)];
  },
  'relay, another module of the same name': (model, random) => {
    const file = random.pick(Object.keys(model.modules));
    const stem = file.replace(EXTENSION, '');
    const sibling = `${stem}${random.pick(['.ts', '.tsx', '.js', '/index.js'])}`;
    if (Object.hasOwn(model.modules, sibling)) return false;
    model.modules[sibling] = { kind: 'relay', to: DESIGN };
    for (const spec of Object.values(model.modules))
      if (random.chance(0.3)) spec.bare = true;
  },
  'constant, change': (model, random) => {
    const files = Object.keys(model.modules).filter(
      (file) => model.modules[file].kind === 'values',
    );
    if (files.length === 0)
      model.modules['lib/values.js'] = { kind: 'values', value: 1 };
    else model.modules[random.pick(files)].value += 1;
  },
  // ------------------------------------------- the files of a resource ---
  'resource file, other bytes': (model, random) =>
    otherBytes(model, Object.keys(model.files), random),
  'resource file, delete': (model, random) => {
    const names = Object.keys(model.files);
    if (names.length === 0) return false;
    delete model.files[random.pick(names)];
  },
  'resource file, rename': (model, random) => {
    const names = Object.keys(model.files);
    if (names.length === 0) return false;
    const from = random.pick(names);
    // A file of a package has its name from there.
    const owner = Object.values(model.definition.packages ?? {}).find(
      (entry) =>
        entry?.url?.$url !== undefined && from.startsWith(`${homeOf(entry)}/`),
    );
    const home = owner === undefined ? '' : `${homeOf(owner)}/`;
    const to = `images/${freeName(new Set(), `n${random.int(99)}`)}${path.posix.extname(from)}`;
    model.files = replaceKey(model.files, from, `${home}${to}`);
    const local = from.slice(home.length).replaceAll('.', '\\.');
    const renamed = ({ packages: _, ...part }) =>
      JSON.parse(
        JSON.stringify(part).replaceAll(
          new RegExp(`"(\\./)?${local}"`, 'g'),
          () => JSON.stringify(`./${to}`),
        ),
      );
    if (owner !== undefined) Object.assign(owner, renamed(owner));
    else Object.assign(model.definition, renamed(model.definition));
  },
  // ------------------------------------------------------- the packages ---
  'package, add': (model, random) => {
    const { definition } = model;
    if (definition.packages?.kit !== undefined) return false;
    const { entry, approved, domains, styles, calls } = kitOf(random);
    definition.packages = { ...definition.packages, kit: entry };
    definition.approvedResources = [
      ...(definition.approvedResources ?? []),
      ...approved,
    ];
    definition.propertyDomains = { ...domains, ...definition.propertyDomains };
    Object.assign(model.files, filesOf(entry, '@acme/kit'));
    const page = pickPage(model, random);
    page?.styles.push(random.pick(styles));
    page?.calls.push(...calls);
  },
  'package, remove': (model, random) => {
    const { definition } = model;
    const [prefix, next] = random.shuffle(
      Object.keys(definition.packages ?? {}),
    );
    if (prefix === undefined) return false;
    dropFiles(model, homeOf(definition.packages[prefix]));
    delete definition.packages[prefix];
    if (Object.keys(definition.packages).length === 0)
      delete definition.packages;
    if (random.chance(0.2)) return undefined;
    // The project says nothing more of its names.
    const names = (value) => JSON.stringify(value).includes(`${prefix}.`);
    definition.approvedResources = definition.approvedResources?.filter(
      (name) => !names(name),
    );
    for (const [key, entries] of Object.entries(definition.overrides ?? {}))
      definition.overrides[key] = Object.fromEntries(
        Object.entries(entries).filter((item) => !names(item)),
      );
    if (definition.packages === undefined) {
      delete definition.approvedResources;
      delete definition.overrides;
    }
    for (const file of pagesOf(model)) {
      const page = model.modules[file];
      page.styles = page.styles.filter((style) => !names(style));
      page.calls = page.calls.filter(
        ({ id, options }) => !names([id, options]),
      );
      if (page.theme?.startsWith(`${prefix}.`)) page.theme = null;
      // The styles of the system can need what the package gave.
      if (next === undefined || page.styles.length === 0)
        page.styles = [random.pick(poolOf('plain').styles)];
    }
    return undefined;
  },
  'package, another version': (model, random) => {
    const [entry, manifest] = pickPackage(model, random);
    if (entry === null) return false;
    model.files[manifest] = (model.files[manifest] ?? '').replace(
      /"version":"[^"]*"/,
      `"version":"${random.int(9)}.${random.int(9)}.0"`,
    );
    // A version comes with other data and other files, or with the same ones.
    if (random.chance(0.5)) {
      const leaves = leavesOf(entry, ['tokens']);
      const [holder, key] = random.pick(leaves.length > 0 ? leaves : [[{}, 0]]);
      holder[key] = vary(holder[key], model, random);
    }
    if (random.chance(0.5)) otherBytes(model, packageFilesOf(model), random);
  },
  'package, a broken package.json': (model, random) => {
    const [entry, manifest] = pickPackage(model, random);
    if (entry === null) return false;
    const text = random.pick([
      undefined,
      '{',
      '{"type":"module"}',
      '{"name":"@acme/kit","version":"next"}',
      '{"name":"../kit","version":"1.0.0"}',
    ]);
    if (text === undefined) delete model.files[manifest];
    else model.files[manifest] = text;
  },
  'package, a good package.json': (model, random) => {
    // After a broken one, or it says the same in other bytes.
    const [entry, manifest] = pickPackage(model, random);
    if (entry === null) return false;
    const { packages } = model.definition;
    const prefix = Object.keys(packages).find((key) => packages[key] === entry);
    const text = filesOf(entry, `@acme/${prefix}`)[manifest];
    model.files[manifest] = model.files[manifest] === text ? `${text}\n` : text;
  },
  'package, linked or installed': (model, random) => {
    const { packages = {} } = model.definition;
    const [entry] = pickPackage(model, random);
    if (entry === null) return false;
    const prefix = Object.keys(packages).find((key) => packages[key] === entry);
    const from = homeOf(entry);
    const url = other(
      Object.values(HOMES).map((home) => home(prefix)),
      entry.url.$url,
      random,
    );
    const to = path.posix.dirname(url);
    for (const name of Object.keys(model.files))
      if (name.startsWith(`${from}/`))
        model.files = replaceKey(
          model.files,
          name,
          `${to}/${name.slice(from.length + 1)}`,
        );
    entry.url = { $url: url };
  },
  'package, a module that says the same': (model, random) => {
    const [entry] = pickPackage(model, random);
    if (entry === null) return false;
    const file = random.pick([entry.url.$url, `${homeOf(entry)}/tokens.js`]);
    model.notes[file] = `// ${random.int(99)}\n`;
  },
  'package, a value of its module': (model, random) => {
    const { packages = {} } = model.definition;
    const [entry] = pickPackage(model, random);
    if (entry === null) return false;
    const prefix = Object.keys(packages).find((key) => packages[key] === entry);
    const part = random.pick(
      Object.keys(entry).filter((key) => !isAtom(entry[key])),
    );
    if (part === undefined) return false;
    const leaves = leavesOf(model.definition, ['packages', prefix, part]);
    if (leaves.length === 0) return false;
    const [holder, key] = random.pick(leaves);
    holder[key] = vary(holder[key], model, random);
  },
  'package, a file': (model, random) =>
    otherBytes(model, packageFilesOf(model), random),
  'package, a file is gone': (model, random) => {
    const names = packageFilesOf(model);
    if (names.length === 0) return false;
    delete model.files[random.pick(names)];
  },
  'package, override': (model, random) => {
    const { definition } = model;
    const { packages = {}, overrides = {} } = definition;
    const [prefix] = random.shuffle(Object.keys(packages));
    const collection = random.pick(['tokens', 'conditions', 'resources']);
    const taken = overrides[collection] ?? {};
    const choices = Object.entries(packages[prefix]?.[collection] ?? {})
      .flatMap(([name, one]) =>
        collection === 'tokens'
          ? Object.entries(one ?? {}).map(([key, leaf]) => [
              `${name}.${prefix}.${key}`,
              leaf,
            ])
          : [[collection === 'conditions' ? name : `${prefix}.${name}`, one]],
      )
      .filter(
        ([id, one]) =>
          one != null &&
          one.visibility !== 'private' &&
          // The project declares it, or overrides it.
          !(collection === 'conditions' && definition.conditions?.[id] != null),
      );
    if (choices.length === 0) return false;
    const [id, one] = random.pick(choices);
    if (Object.hasOwn(taken, id)) delete taken[id];
    else {
      const { visibility: _visibility, ...value } = isRecord(one)
        ? copyOf(one)
        : { value: one };
      const next = isRecord(one) ? value : value.value;
      const holder = { next };
      const leaves = leavesOf(holder, ['next']).filter(
        ([, key]) => key !== 'kind' && key !== 'ref',
      );
      if (leaves.length > 0) {
        const [at_, key] = random.pick(leaves);
        at_[key] = vary(at_[key], model, random);
      }
      taken[id] = holder.next;
    }
    definition.overrides = { ...overrides, [collection]: taken };
  },
  'package, approval': (model, random) => {
    const { definition } = model;
    const { approvedResources: given } = definition;
    if (given === undefined) return false;
    const names = inPackages(definition, 'resources');
    const missing = names.filter((name) => !given.includes(name));
    if (missing.length > 0 && random.chance(0.4))
      given.push(random.pick(missing));
    else if (given.length > 1 && random.chance(0.5))
      definition.approvedResources = random.shuffle(given);
    else if (given.length > 0) given.splice(random.int(given.length), 1);
    else return false;
    return undefined;
  },
  // ----------------------------------------------------- the definition ---
  'member, change': (model, random) => {
    const { record, key } = pickMember(model, random, { deep: 0.7 });
    const [holder, name] = leafOf(record, key, random);
    holder[name] = vary(holder[name], model, random);
  },
  'member, delete': (model, random) => {
    const { record, key } = pickMember(model, random);
    if (Array.isArray(record)) record.splice(Number(key), 1);
    else delete record[key];
  },
  'member, add': (model, random) => {
    const { record, key } = pickMember(model, random, { deep: 0.1 });
    if (Array.isArray(record)) record.push(copyOf(record[key]));
    else
      record[freeName(new Set(Object.keys(record)), 'more')] = copyOf(
        record[key],
      );
  },
  'member, rename': (model, random) => {
    const { record, key, keys } = pickMember(model, random, { deep: 0 });
    if (Array.isArray(record)) return false;
    const to = freeName(new Set(Object.keys(record)), 'other');
    const renamed = replaceKey(record, key, to);
    at(model.definition, keys.slice(0, -1))[keys.at(-1)] = renamed;
    if (random.chance(0.8)) renameEverywhere(model, keys, key, to);
  },
  'member, restore': (model, random, { pool }) => {
    const moved = Object.keys(pool.definition).filter(
      (key) =>
        JSON.stringify(model.definition[key]) !==
        JSON.stringify(pool.definition[key]),
    );
    if (moved.length === 0) return false;
    const keys = random.pick(moved);
    model.definition[keys] = copyOf(pool.definition[keys]);
  },
  'member, remove all': (model, random) => {
    const [key] = random.shuffle(
      Object.keys(model.definition).filter((name) => name !== 'systemId'),
    );
    if (key === undefined) return false;
    delete model.definition[key];
  },
  'member, order': (model, random) => {
    const { record, keys } = pickMember(model, random);
    const holder = at(model.definition, keys.slice(0, -1));
    holder[keys.at(-1)] = Array.isArray(record)
      ? random.shuffle(record)
      : Object.fromEntries(random.shuffle(Object.entries(record)));
  },
  'member, visibility': (model, random) => {
    const { record, key } = pickMember(model, random, { deep: 0 });
    if (isAtom(record[key]) || Array.isArray(record[key])) return false;
    record[key].visibility =
      record[key].visibility === 'private' ? 'public' : 'private';
  },
  'member, metadata': (model, random) => {
    const { record, key } = pickMember(model, random, { deep: 0 });
    if (isAtom(record[key]) || Array.isArray(record[key])) return false;
    if (record[key].meta != null && random.chance(0.3)) delete record[key].meta;
    else record[key].meta = { description: `Note ${random.int(9)}.` };
  },
  'definition, reset': (model) => {
    if (model.definition.reset === undefined) model.definition.reset = 'base';
    else delete model.definition.reset;
  },
  'definition, name of the system': (model, random) => {
    model.definition.systemId = other(
      ['matrix', 'matrix-2'],
      model.definition.systemId,
      random,
    );
  },
  // -------------------------------------------------- the configuration ---
  'engine option': (model, random) => {
    const name = random.pick(Object.keys(OPTIONS));
    const { engineOptions } = model.config;
    engineOptions[name] = other(
      OPTIONS[name],
      engineOptions[name] ?? OPTIONS[name][0],
      random,
    );
  },
  configuration: (model, random) => {
    const name = random.pick(Object.keys(CONFIG));
    model.config[name] = other(CONFIG[name], model.config[name], random);
  },
};

function leafOf(record, key, random) {
  const value = record[key];
  if (isAtom(value) || Object.keys(value).length === 0) return [record, key];
  return leafOf(value, random.pick(Object.keys(value)), random);
}

function retarget(model, from, to) {
  for (const spec of Object.values(model.modules)) {
    if (spec.design === from) spec.design = to;
    if (spec.to === from) spec.to = to;
    if (spec.imports != null)
      spec.imports = spec.imports.map((file) => (file === from ? to : file));
  }
}

// ------------------------------------------------------------- one project ---

function writeFiles(root, files) {
  for (const [name, text] of files) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'latin1');
  }
}

// The machine is shared: one cold process at a time for each test process.
let queue = Promise.resolve();
const inTurn = (work) => {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
};

/** What a process that knows nothing says of these files, at another path. */
const coldBuild = (model, options) => inTurn(() => runCold(model, options));
function runCold(model, { work, random, audit, modules, locale, place }) {
  const home = fs.mkdtempSync(path.join(work, 'c-'));
  const rootDir = place ?? path.join(home, 'x'.repeat(1 + random.int(20)));
  if (place == null)
    writeFiles(rootDir, random.shuffle(Object.entries(render(model))));
  for (const root of model.config.roots)
    if (!EXTENSION.test(root))
      fs.mkdirSync(path.join(rootDir, root), { recursive: true });
  const [request, answer] = ['request', 'answer'].map((name) =>
    path.join(home, `${name}.json`),
  );
  const { definition, config } = model;
  fs.writeFileSync(
    request,
    JSON.stringify({
      rootDir,
      definition,
      config,
      audit,
      modules: random.shuffle(modules),
    }),
  );
  const env = {
    ...process.env,
    LC_ALL: locale ?? random.pick(LOCALES),
    TZ: random.pick(ZONES),
    // The compiled code of the compiler, and nothing that a build knows.
    NODE_COMPILE_CACHE: path.join(work, 'code'),
  };
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [COLD, request, answer],
      // Another directory of the process than the one of the warm session.
      { cwd: rootDir, env, maxBuffer: 1 << 26 },
      (error, _stdout, stderr) => {
        if (error != null) return reject(new Error(`${error}\n${stderr}`));
        const text = fs.readFileSync(answer, 'utf8');
        fs.rmSync(home, { recursive: true, force: true });
        return resolve(JSON.parse(text));
      },
    );
  });
}

/** What changed on the disk from one model to the next. */
function changesOf(before, after) {
  const has = Object.hasOwn;
  return {
    changed: Object.keys(after).filter(
      (file) => has(before, file) && before[file] !== after[file],
    ),
    added: Object.keys(after).filter((file) => !has(before, file)),
    removed: Object.keys(before).filter((file) => !has(after, file)),
  };
}

/**
 * A project on the disk with its warm session. `faults` are the differences
 * that a step showed, and after one the session starts again.
 */
async function openProject(
  system,
  { seed, work, name = `p${seed}`, prepare = () => {} },
) {
  const random = randomOf(seed);
  const pool = poolOf(system);
  let model = createModel(system, random);
  prepare(model);
  let rootDir = path.join(work, name);
  let disk = {};
  let session = null;
  let revision = null;
  let accepted = null;
  let failing = null;
  let refused = false;
  const faults = [];
  const counts = {};
  const tally = (label, verdict) => {
    counts[label] ??= { accepted: 0, refused: 0 };
    counts[label][verdict] += 1;
  };

  const publishFailAt = () => {
    if (failing === null) return;
    failing -= 1;
    if (failing < 0) throw new Error('matrix: a failed publication');
  };
  const put = (next) => {
    const changes = changesOf(disk, next);
    writeFiles(
      rootDir,
      [...changes.changed, ...changes.added].map((file) => [file, next[file]]),
    );
    for (const file of changes.removed) fs.rmSync(path.join(rootDir, file));
    disk = next;
    return changes;
  };
  const makeRoots = () => {
    for (const root of model.config.roots)
      if (!EXTENSION.test(root))
        fs.mkdirSync(path.join(rootDir, root), { recursive: true });
  };
  async function open() {
    session = openSession({
      rootDir,
      definition: model.definition,
      config: { ...model.config, publishFailAt },
    });
    ({ revision } = await session.initialize());
  }
  // A host gives no module of a package: the session finds what moved.
  const isSource = (file) =>
    EXTENSION.test(file) && !/^(libs|node_modules)\//.test(file);
  const modulesOf = () => Object.keys(model.modules);

  /** What a cold process shows of a model, `there` on the files themselves. */
  const cold = ({ model: other = model, locale, there = false } = {}) =>
    coldBuild(other, {
      work,
      random,
      audit: false,
      modules: Object.keys(other.modules),
      locale,
      place: there ? rootDir : undefined,
    });

  /** Compares what the session shows now with a cold process. */
  async function check(label, { audit = false } = {}) {
    const before = onDisk(rootDir);
    const asked = random.shuffle(modulesOf());
    const [first, clean] = await Promise.all([
      observe(session, { rootDir, revision, modules: asked, audit }).catch(
        (error) => ({ ok: false, thrown: String(error?.stack ?? error) }),
      ),
      coldBuild(model, { work, random, audit, modules: modulesOf() }),
    ]);
    let warm = first;
    if (failing !== null) {
      // The publication failed: the old one is there, and the next one is whole.
      const failed = failing < 0;
      failing = null;
      if (failed && warm.thrown?.includes('a failed publication')) {
        const moved = differences(before, onDisk(rootDir));
        if (moved.length > 0)
          fault(`${label}: a failure moved the disk`, moved);
        warm = await observe(session, {
          rootDir,
          revision,
          modules: asked,
          audit,
        });
      }
    }
    const verdict = warm.ok ? 'accepted' : 'refused';
    const found = differences(JSON.parse(JSON.stringify(warm)), clean);
    if (!warm.ok && failing === null)
      found.push(
        ...differences(before, onDisk(rootDir), ['the disk after a refusal']),
      );
    if (warm.ok && warm.served.length > 0)
      found.push({ at: 'served', warm: warm.served.join(), cold: '' });
    if (found.length > 0) {
      fault(label, found);
      await session.close();
      await open();
    }
    if (warm.ok) accepted = copyOf(model);
    refused = !warm.ok;
    return { verdict, warm, cold: clean };
  }
  function fault(label, found) {
    faults.push({ seed, system, label, found: found.slice(0, 6) });
  }

  /** Gives the session what the disk and the model have now. */
  async function submit(before, changes, { mode, overlay, all = overlay }) {
    const listed = (files) =>
      random.shuffle(files.filter((file) => isSource(file) || all));
    const fields = Object.keys(model.config).filter(
      (field) =>
        JSON.stringify(model.config[field]) !==
        JSON.stringify(before.config[field]),
    );
    const { definition } = openRequest(model, rootDir);
    const lists = {
      changed: listed(changes.changed),
      added: listed(changes.added),
      removed: listed(changes.removed),
    };
    const current = (await session.current()).revision;
    const applied = await session.applyChanges({
      baseRevision: current,
      mode,
      ...lists,
      renamed: changes.renamed ?? [],
      ...(overlay
        ? {
            sourceOverlays: [...lists.changed, ...lists.added]
              .filter(isSource)
              .map((file) => ({ file, source: disk[file] })),
          }
        : {}),
      ...(JSON.stringify(before.definition) ===
        JSON.stringify(model.definition) && random.chance(0.8)
        ? {}
        : { definition }),
      ...(fields.length === 0
        ? {}
        : {
            config: Object.fromEntries(
              fields.map((field) => [field, copyOf(model.config[field])]),
            ),
          }),
    });
    revision = applied.revision;
  }

  /** Changes the model with these edits, and gives the names of those that did. */
  function change(names) {
    const done = [];
    for (const label of names) {
      const next = copyOf(model);
      if (EDITS[label](next, random, { pool }) === false) continue;
      model = next;
      done.push(label);
    }
    return done;
  }

  const MODES = ['verified-explicit', 'full-discovery', 'watcher'];
  /** One step: some edits, in one of the ways in which a host brings them. */
  async function step(names, way = 'one batch', mode = random.pick(MODES)) {
    const audit = random.chance(0.3);
    const before = copyOf(model);
    if (way === 'undo' && accepted !== null) model = copyOf(accepted);
    const done = way === 'undo' ? ['undo'] : change(names);
    if (done.length === 0) return null;
    makeRoots();
    const label = `${done.join(' + ')} (${way}, ${mode})`;
    if (way === 'reopen' || way === 'move') {
      await session.close();
      put(render(model));
      if (way === 'move') {
        const to = path.join(work, `${name}-${random.int(1e9)}`);
        fs.renameSync(rootDir, to);
        rootDir = to;
      }
      await open();
    } else if (way === 'during a build') {
      // The second edit comes when the session has read the first one.
      await submit(before, put(render(model)), { mode });
      const between = copyOf(model);
      const more = change([random.pick(Object.keys(EDITS))]);
      done.push(...more);
      makeRoots();
      const late = put(render(model));
      const checked = await session.validate(revision);
      if (checked.ok) await session.compile(revision);
      await submit(between, late, { mode });
    } else if (way === 'removal later' || way === 'removal first') {
      // All is on the disk. The host tells it in two parts, as a watcher does.
      const changes = put(render(model));
      const parts = [
        { ...changes, removed: [] },
        { changed: [], added: [], removed: changes.removed },
      ];
      if (way === 'removal first') parts.reverse();
      await submit(before, parts[0], { mode });
      const checked = await session.validate(revision);
      if (checked.ok && random.chance(0.7)) await session.compile(revision);
      await submit(model, parts[1], { mode });
    } else {
      if (way === 'failed publication') failing = random.int(12);
      await submit(before, put(render(model)), {
        mode,
        overlay: way === 'overlay',
      });
    }
    const result = await check(label, { audit });
    for (const one of done) tally(one, result.verdict);
    tally(`way: ${way}`, result.verdict);
    return result;
  }

  /** What the warm session shows now. */
  const show = () =>
    observe(session, { rootDir, revision, modules: modulesOf() });
  /** Changes the model and the disk, and says nothing to the session. */
  function unsaid(fn) {
    fn(model);
    makeRoots();
    put(render(model));
  }
  /** Says some of what changed, and shows the session. */
  async function said(changes, options) {
    await say(changes, options);
    return show();
  }
  /** Says some of what changed, and compares. */
  async function tell(changes, options) {
    await say(changes, options);
    return check(`told ${JSON.stringify(changes)}`);
  }
  async function say(changes, { mode = 'watcher', before = model } = {}) {
    await submit(
      before,
      { changed: [], added: [], removed: [], ...changes },
      { mode, all: true },
    );
  }
  /** Gives the session the files and the definition of `next`. */
  async function bring(next) {
    const before = model;
    model = next;
    makeRoots();
    await submit(before, put(render(model)), { mode: 'verified-explicit' });
  }
  async function look(next = model) {
    await bring(next);
    return show();
  }
  /** After a refusal, the last accepted project, without a comparison. */
  async function back() {
    if (refused) await look(copyOf(accepted));
    refused = false;
  }
  /** Ends the session as a process that is killed does: it writes no more. */
  async function reopen() {
    await session.close();
    await open();
  }

  writeFiles(rootDir, Object.entries(render(model)));
  disk = render(model);
  makeRoots();
  await open();
  return {
    check,
    counts,
    faults,
    back,
    bring,
    cold,
    look,
    report: () =>
      JSON.parse(
        fs.readFileSync(path.join(rootDir, OUT, 'build-report.json'), 'utf8'),
      ),
    random,
    reopen,
    said,
    show,
    step,
    tell,
    unsaid,
    get model() {
      return model;
    },
    get refused() {
      return refused;
    },
    get session() {
      return session;
    },
    get rootDir() {
      return rootDir;
    },
    edit(fn, mode) {
      EDITS.now = fn;
      return step(['now'], 'one batch', mode).finally(() => delete EDITS.now);
    },
    close: () => session.close(),
  };
}

const openRequest = ({ definition }, rootDir) => ({
  definition: decodeValue(definition, rootDir),
});

const WAYS = [
  ...Array(6).fill('one batch'),
  'two edits',
  'two edits',
  'reopen',
  'move',
  'overlay',
  'during a build',
  'failed publication',
  'removal later',
  'removal later',
  'removal first',
];
/** The edits that move files, and the ways that tell of them in two parts. */
const MOVES = Object.keys(EDITS).filter((name) =>
  /^(import|page, (add|delete|rename|a fault)|relay)/.test(name),
);
const PARTS = ['removal later', 'removal first'];
/** `count` random steps on one project. After a refusal, often an undo. */
async function randomSteps(
  project,
  count,
  { edits = Object.keys(EDITS), ways = WAYS } = {},
) {
  const { random } = project;
  for (let i = 0; i < count; i++) {
    const way =
      project.refused && random.chance(0.7) ? 'undo' : random.pick(ways);
    const names = [random.pick(edits)];
    if (way === 'two edits' || PARTS.includes(way))
      names.push(random.pick(edits));
    if ((await project.step(names, way)) === null) i -= 1;
  }
}

module.exports = {
  CONFIG,
  EDITS,
  MOVES,
  OPTIONS,
  PARTS,
  WAYS,
  copyOf,
  createModel,
  leavesOf,
  openProject,
  poolOf,
  randomOf,
  randomSteps,
  render,
  vary,
};
