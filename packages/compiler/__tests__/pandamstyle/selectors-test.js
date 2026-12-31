/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-07.2: markers, relationships, selector validity, list isolation and
// precedence. docs/research/ce-07.2-design-note.md states the contract.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');
const { fingerprint, loadCompiler, openProject } = require('./session-helpers');

const compiler = loadCompiler();
const { token } = compiler;

const markerClassOf = (name) =>
  compiler.markerRef('ce072-selectors', name).entries[0][1];
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

const RELATIONS = {
  ancestor: (m, s) => `:where(.${m}${s} *)`,
  parent: (m, s) => `:where(.${m}${s} > *)`,
  descendant: (m, s) => `:where(:has(.${m}${s}))`,
  child: (m, s) => `:where(:has(> .${m}${s}))`,
  'sibling-before': (m, s) => `:where(.${m}${s} ~ *)`,
  'previous-sibling': (m, s) => `:where(.${m}${s} + *)`,
  'sibling-after': (m, s) => `:where(:has(~ .${m}${s}))`,
  'next-sibling': (m, s) => `:where(:has(+ .${m}${s}))`,
};

const relation = (name, selector, marker = 'card') => ({
  marker,
  relation: name,
  selector,
});

const definition = {
  systemId: 'ce072-selectors',
  markers: ['card', 'field'],
  conditions: {
    cardOn: relation('ancestor', '[data-on]'),
    peerOn: relation('sibling-before', '[data-on]'),
    off: ':disabled',
    hover: ':hover',
    before: '::before',
    wide: '@media (min-width: 1px)',
  },
};

function diagnostics(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics != null) return error.diagnostics;
    throw error;
  }
  throw new Error('Expected a refusal');
}

const build = (conditions, extra = {}) =>
  compiler.buildDesignSystem({
    systemId: 'ce072-selectors',
    markers: ['card', 'field'],
    conditions,
    ...extra,
  });

const markerClass = (design, name) =>
  design.registry.conditions[name].definition.match(/pms-[0-9a-z]+/)[0];

test('each relationship lowers to one selector that names its marker', () => {
  const d = build(
    Object.fromEntries(
      Object.keys(RELATIONS).map((name) => [name, relation(name, ':hover')]),
    ),
  );
  const m = markerClass(d, 'ancestor');
  for (const [name, selector] of Object.entries(RELATIONS)) {
    expect(d.registry.conditions[name].tree.children).toEqual([
      { kind: 'selector', css: selector(m, ':hover'), marker: 'card' },
    ]);
  }
  // A marker's class depends on the system and its name, nothing else.
  const other = build(
    { a: relation('ancestor', ':hover', 'field') },
    { systemId: 'another' },
  );
  const same = build({ a: relation('ancestor', ':hover') });
  expect(markerClass(same, 'a')).toBe(m);
  expect(markerClass(other, 'a')).not.toBe(m);
});

test.each([
  ':hover',
  ':checked',
  ':focus-visible',
  ':focus-visible:checked',
  '[data-state="open"]',
  '[aria-expanded="true"][data-x]',
  ':not(:disabled)',
  ':not(:disabled, [data-busy])',
  ':is(:hover, :focus-visible)',
  ':nth-child(2n+1)',
  ':dir(rtl)',
])('a marker can be asked about %s', (state) => {
  for (const name of Object.keys(RELATIONS)) {
    const d = build({ probe: relation(name, state) });
    expect(d.registry.conditions.probe.definition).toBe(
      RELATIONS[name](markerClass(d, 'probe'), state),
    );
  }
});

test.each([
  [relation('ancestor', ':hover', 'missing'), 'marker'],
  [{ relation: 'ancestor', selector: ':hover' }, 'marker'],
  [{ marker: 'card', selector: ':hover' }, 'relation'],
  [relation('cousin', ':hover'), 'relation'],
  [relation('toString', ':hover'), 'relation'],
  [{ marker: 'card', relation: 'ancestor' }, 'shape'],
  [{ ...relation('ancestor', ':hover'), atRule: '@media print' }, 'shape'],
  ...[
    '.open',
    '#open',
    'button',
    '*',
    ':hover .x',
    ':hover > [data-x]',
    ':hover, :focus',
    '::before',
    ':hover::after',
    ':has(:hover)',
    ':is(:has(a))',
    ':not(.x)',
    ':is([data-x] *)',
    ':where(a)',
    ':nth-child(2 of .x)',
    ':unknown',
  ].map((state) => [relation('ancestor', state), 'selector']),
])('refuses the relationship %j (%s)', (condition, reason) => {
  const [error] = diagnostics(() => build({ probe: condition }));
  expect(error).toMatchObject({
    code: 'PMS_UNKNOWN_CONDITION',
    rule: 'definition.conditions.shape',
    context: { reason },
  });
});

test.each([
  ['card', 'marker-list'],
  [null, 'marker-list'],
  [{ card: {} }, 'marker-list'],
  [['card', 'card'], 'marker-duplicate'],
  [['a b'], 'marker-name'],
  [['.a'], 'marker-name'],
  [['__proto__'], 'marker-name'],
  [[1], 'marker-name'],
])('refuses the marker list %j (%s)', (markers, reason) => {
  const [error] = diagnostics(() => build({}, { markers }));
  expect(error).toMatchObject({
    code: 'PMS_INVALID_DEFINITION',
    rule: 'definition.shape',
    context: { reason },
  });
});

test.each([
  ':has(:has(a))',
  ':has(:is(:has(a)))',
  ':not(> a)',
  ':is(> a)',
  ':where(:hover, ~ a)',
  '@supports selector(> a)',
  ':has([data-a]div)',
  ':has([data-a]*)',
  ':not(:hover*)',
  '[data-a="x" s]',
  '@supports selector(:hover, :focus)',
])('refuses %s, which a browser would drop or never match', (text) => {
  const [error] = diagnostics(() => build({ probe: text }));
  expect(error).toMatchObject({
    code: 'PMS_UNKNOWN_CONDITION',
    context: { reason: text.startsWith('@') ? 'query' : 'selector' },
  });
});

test.each([
  ':has(> a)',
  ':has(~ [data-x], + [data-y])',
  ':has(a.b > c ~ d)',
  ':has(*)',
  ':has(div#x:hover)',
  ':not(a, b)',
  '[data-a="x" i]',
  '@supports selector(:has(> a))',
  '@supports selector(a > b)',
])('still admits %s', (text) => {
  expect(build({ probe: text }).registry.conditions.probe.definition).toBe(
    text,
  );
});

test('a definition without markers gains nothing', () => {
  const h = openProject('valid');
  h.full();
  for (const file of [
    'design.pandamstyle.js',
    'design.pandamstyle.d.ts',
    'manifest.json',
  ])
    expect(fs.readFileSync(path.join(h.outDir, file), 'utf8')).not.toMatch(
      /marker(?!s\b.*comment)s?["':]/i,
    );
  const plain = compiler.buildDesignSystem({ systemId: 'plain' });
  const empty = compiler.buildDesignSystem({ systemId: 'plain', markers: [] });
  expect(empty.registry.registryDigest).toBe(plain.registry.registryDigest);
  const marked = compiler.buildDesignSystem({
    systemId: 'plain',
    markers: ['card'],
  });
  expect(marked.registry.registryDigest).not.toBe(
    plain.registry.registryDigest,
  );
});

// Every rule of one style, with its class replaced by `.x`.
function rules(design, style, options) {
  const { compiled, injected } = compiler.compileStyles({
    registry: design.registry,
    varsByToken: design.varsByToken,
    namespaces: { n: style },
    options,
  });
  return {
    classes: compiled.n,
    list: Object.entries(injected).flatMap(([key, rule]) =>
      [rule, ...(rule.additionalRules ?? [])].map((r) => ({
        priority: r.priority,
        css: r.ltr.replaceAll('.' + key, '.x'),
      })),
    ),
  };
}

const priorityOf = (design, name) =>
  rules(design, { ['_' + name]: { opacity: 0.5 } }).list[0].priority -
  rules(design, { opacity: 0.5 }).list[0].priority;

test('relationship, state and pseudo-element priorities are one table', () => {
  const states = {
    hover: ':hover',
    focus: ':focus',
    visible: ':focus-visible',
    within: ':focus-within',
    active: ':active',
    ...Object.fromEntries(
      Object.keys(RELATIONS).map((name) => [name, relation(name, ':hover')]),
    ),
    attr: relation('ancestor', '[data-x="a b"]'),
    strongest: relation('ancestor', ':checked:focus-visible'),
    wrapped: relation('ancestor', ':not(:active)'),
    nested: relation('ancestor', ':is(:not(:nth-child(2)), :active)'),
  };
  const d = build(states);
  const table = Object.fromEntries(
    Object.keys(states).map((name) => [
      name,
      Math.round(priorityOf(d, name) * 10) / 10,
    ]),
  );
  expect(table).toEqual({
    hover: 130,
    focus: 150,
    visible: 160,
    within: 140,
    active: 170,
    ancestor: 11.3,
    parent: 13.3,
    descendant: 16.3,
    child: 18.3,
    'sibling-before': 31.3,
    'previous-sibling': 33.3,
    'sibling-after': 41.3,
    'next-sibling': 43.3,
    attr: 11.8,
    strongest: 11.6,
    wrapped: 10.4,
    nested: 10.4,
  });
});

// #575: as on the element itself, and as compiler-api.md says it.
test('in a relationship, an attribute that must hold outweighs every pseudo-class', () => {
  const on = '[aria-selected="true"]';
  const groups = {
    // What is inside a functional pseudo-class does not count.
    without: [
      ...PSEUDO_CLASSES.map((name) => ':' + name),
      `:not(${on})`,
      `:hover:not(${on})`,
      `:active:not(:is(${on}))`,
      ':nth-child(2)',
    ],
    with: [
      on,
      `${on}:hover`,
      `:hover${on}`,
      `${on}:not(:disabled)`,
      `:not(:disabled)${on}`,
      `${on}:not([data-b])`,
      `${on}[data-b]`,
      '[data-x="a]b"]',
      '[data-x=":active("]:hover',
    ],
  };
  let below = 0;
  for (const name of Object.keys(RELATIONS)) {
    const weights = Object.entries(groups).map(([group, states]) => {
      const names = states.map((_, i) => `${group}${i}`);
      const d = build(
        Object.fromEntries(
          names.map((key, i) => [key, relation(name, states[i])]),
        ),
      );
      return names.map((key) => priorityOf(d, key));
    });
    const [without, held] = weights;
    // Under the next relationship, whatever the state.
    expect(Math.min(...without)).toBeGreaterThan(below);
    expect(Math.min(...held)).toBeGreaterThan(Math.max(...without));
    // One weight: the states that must hold decide between them.
    expect(new Set(held).size).toBe(1);
    below = Math.max(...held);
  }
});

test('the three resolution modes give one selector and one order', () => {
  const d = build(definition.conditions);
  const nested = [
    ['wide', 'cardOn', 'before'],
    ['before', 'wide', 'cardOn'],
    ['cardOn', 'before', 'wide'],
  ].map((names) =>
    names.reduceRight((value, name) => ({ ['_' + name]: value }), {
      opacity: 0.5,
    }),
  );
  const results = MODES.flatMap((styleResolution) =>
    nested.map((style) => rules(d, style, { styleResolution }).list),
  );
  for (const result of results) expect(result).toEqual(results[0]);
  const m = d.registry.conditions.cardOn.definition;
  expect(results[0]).toEqual([
    {
      priority: results[0][0].priority,
      css: `@media (min-width: 1px){.x.x.x${m}::before{opacity:.5}}`,
    },
  ]);
});

test('arms share a rule only when they need the same recent selectors', () => {
  const d = build({
    pair: '::before, ::after',
    marks: '::before, ::selection',
    open: ':open, :where([data-open])',
    level4: ':not([data-a], [data-b]), [data-c]',
    states: ':checked, :indeterminate',
    attrs: '[data-text="a:blank"], [data-ready]',
    marked: ':has(a)::before, :has(a)::after',
  });
  const css = (name) =>
    rules(d, { ['_' + name]: { opacity: 0.5 } }).list.map((r) => r.css);
  expect(css('pair')).toEqual(['.x::before, .x::after{opacity:.5}']);
  expect(css('marks')).toEqual([
    '.x::before{opacity:.5}.x::selection{opacity:.5}',
  ]);
  expect(css('open')).toEqual([
    '.x:open{opacity:.5}.x.x:where([data-open]){opacity:.5}',
  ]);
  expect(css('level4')).toContain('.x:not([data-a], [data-b]){opacity:.5}');
  expect(css('states')).toEqual([
    '.x:checked{opacity:.5}.x:indeterminate{opacity:.5}',
  ]);
  expect(css('attrs')).toEqual([
    '.x[data-text="a:blank"], .x[data-ready]{opacity:.5}',
  ]);
  // Splitting arms that fail together would protect nothing.
  expect(css('marked')).toEqual([
    '.x:has(a)::before, .x:has(a)::after{opacity:.5}',
  ]);
});

test('the layer and specificity output keeps the rules apart', () => {
  const d = build({ marks: '::before, ::selection' });
  const { injected } = d.create({ n: { _marks: { opacity: 0.5 } } });
  for (const useLayers of [true, false]) {
    const text = compiler.processStylexRules(
      Object.entries(injected).map(([key, { priority, ...rule }]) => [
        key,
        rule,
        priority,
      ]),
      { useLayers },
    );
    expect(text).toMatch(/::before\{opacity:\.5\}/);
    expect(text).toMatch(/::selection\{opacity:\.5\}/);
    expect(text).not.toMatch(/::before, /);
  }
});

test('markers compile to references, refuse other access and stay incremental', () => {
  const h = openProject('valid');
  const existing = h.reloadDefinition();
  const ds = {
    ...existing,
    markers: ['card', 'field'],
    conditions: {
      ...existing.conditions,
      cardHover: relation('ancestor', ':hover'),
    },
  };
  const file = h.src('src/marks.js');
  fs.writeFileSync(
    h.src('src/relay.js'),
    "export { markers as identities, props } from '../generated/design.pandamstyle';\n",
  );
  const page = [
    "import { create, markers, props } from '../generated/design.pandamstyle';",
    "import * as pms from '../generated/design.pandamstyle';",
    "import { identities } from './relay';",
    'const s = create({ a: { _cardHover: { opacity: 0.5 } } });',
    'const kept = markers.card;',
    'export const direct = props(markers.card);',
    'export const alias = props(kept, s.a);',
    'export const spaced = props(pms.markers.field);',
    'export const relayed = props(identities.card, identities.field);',
    '',
  ].join('\n');
  fs.writeFileSync(file, page);
  h.full({ definition: ds });
  const out = () =>
    fs.readFileSync(path.join(h.outDir, 'js/src/marks.js'), 'utf8');
  expect(out()).not.toMatch(/markers\.|identities\./);
  const classes = new Set(out().match(/pms-[0-9a-z]+/g));
  expect(classes.size).toBe(2);
  const module = fs.readFileSync(
    path.join(h.outDir, 'design.pandamstyle.js'),
    'utf8',
  );
  for (const name of classes) expect(module).toContain(`["${name}","${name}"]`);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(h.outDir, 'manifest.json'), 'utf8'),
  );
  expect(manifest.markers).toEqual(['card', 'field']);
  expect(
    manifest.conditions.find(({ name }) => name === 'cardHover').tree.children,
  ).toEqual([expect.objectContaining({ marker: 'card' })]);

  for (const [source, code, rule] of [
    ['props(markers.nope)', 'PMS_UNKNOWN_CONDITION', 'registry.markers'],
    [
      'props(markers)',
      'PMS_UNVERIFIED_PROPS_SOURCE',
      'provenance.props-argument',
    ],
    [
      'props(markers.card.entries)',
      'PMS_UNVERIFIED_PROPS_SOURCE',
      'provenance.props-argument',
    ],
  ]) {
    fs.writeFileSync(
      file,
      `import { markers, props } from '../generated/design.pandamstyle';\nexport const x = ${source};\n`,
    );
    const [error] = diagnostics(() => h.full({ definition: ds }));
    expect(error).toMatchObject({
      code,
      rule,
      location: expect.objectContaining({ line: 2 }),
    });
  }

  // A removed marker reaches the page that applies it, and only a full build's
  // verdict comes out of the incremental one.
  fs.writeFileSync(file, page);
  h.full({ definition: ds });
  const renamed = { ...ds, markers: ['card'] };
  h.session.applyChanges({ definition: renamed, mutation: undefined });
  const refused = h.session.validate();
  expect(refused.ok).toBe(false);
  expect(refused.diagnostics.map((d) => d.rule)).toContain('registry.markers');

  h.session.applyChanges({ definition: ds, mutation: undefined });
  expect(h.session.validate().ok).toBe(true);
  h.session.compile();
  const fresh = openProject('valid');
  fs.writeFileSync(fresh.src('src/marks.js'), page);
  fs.copyFileSync(h.src('src/relay.js'), fresh.src('src/relay.js'));
  fresh.full({ definition: ds });
  expect(fingerprint(h.outDir)).toEqual(fingerprint(fresh.outDir));

  // Removing the marker a condition names is a definition refusal.
  const [orphan] = diagnostics(() =>
    fresh.full({ definition: { ...ds, markers: ['field'] } }),
  );
  expect(orphan).toMatchObject({
    rule: 'definition.conditions.shape',
    context: { reason: 'marker' },
  });
});

test('generated declarations type each declared marker', () => {
  const h = openProject('valid');
  h.full({ definition: { ...h.reloadDefinition(), markers: ['card'] } });
  fs.symlinkSync(
    path.resolve(__dirname, '../../../core'),
    path.join(path.dirname(h.project), 'node_modules', '@pandamstyle', 'core'),
    'dir',
  );
  const file = h.src('markers.ts');
  fs.writeFileSync(
    file,
    [
      "import { markers, manifest, props } from './generated/design.pandamstyle';",
      'props(markers.card);',
      "const name: 'card' = manifest.markers[0];",
      '// @ts-expect-error an undeclared marker',
      'props(markers.nope);',
      '',
    ].join('\n'),
  );
  const tsc = spawnSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'nodenext',
      file,
    ],
    { encoding: 'utf8' },
  );
  expect({ status: tsc.status, stdout: tsc.stdout }).toEqual({
    status: 0,
    stdout: '',
  });
});

// ---------------------------------------------------------------- browser ----

function drive(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-selector-job-'));
  try {
    const job = path.join(dir, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ pages }));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 26 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-07.2 browser fixtures need Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(child.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const sheet = (injected, useLayers = false) =>
  compiler.processStylexRules(
    Object.entries(injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers },
  );

const document_ = (css, body) =>
  `<!doctype html><meta charset="utf-8"><style>${css}</style><body>` +
  `<button id="start" tabindex="1">start</button>${body}`;

const RED = 'rgb(200, 0, 0)';
const BLUE = 'rgb(0, 0, 200)';
const GREEN = 'rgb(0, 128, 0)';
const colors = {
  red: { value: RED },
  blue: { value: BLUE },
  green: { value: GREEN },
};

// One colour slot for each relationship, so a subject carries all eight.
const SLOTS = {
  ancestor: ['color', 'color'],
  parent: ['backgroundColor', 'background-color'],
  descendant: ['borderTopColor', 'border-top-color'],
  child: ['borderBottomColor', 'border-bottom-color'],
  'sibling-before': ['borderLeftColor', 'border-left-color'],
  'previous-sibling': ['borderRightColor', 'border-right-color'],
  'sibling-after': ['outlineColor', 'outline-color'],
  'next-sibling': ['textDecorationColor', 'text-decoration-color'],
};
// The reference: the same relationships as a person would write them.
const PLAIN = {
  ancestor: (m, x) => `${m} ${x}`,
  parent: (m, x) => `${m} > ${x}`,
  descendant: (m, x) => `${x}:has(${m})`,
  child: (m, x) => `${x}:has(> ${m})`,
  'sibling-before': (m, x) => `${m} ~ ${x}`,
  'previous-sibling': (m, x) => `${m} + ${x}`,
  'sibling-after': (m, x) => `${x}:has(~ ${m})`,
  'next-sibling': (m, x) => `${x}:has(+ ${m})`,
};
// G and P are ancestors of the subject X, F and V its earlier siblings, N and
// L its later ones, C and D its child and grandchild.
const MATCHES = {
  ancestor: ['G', 'P'],
  parent: ['P'],
  descendant: ['C', 'D'],
  child: ['C'],
  'sibling-before': ['F', 'V'],
  'previous-sibling': ['V'],
  'sibling-after': ['N', 'L'],
  'next-sibling': ['N'],
};
const STATES = {
  data: { selector: '[data-on]' },
  checked: { selector: ':checked', tag: 'input', at: ['F', 'V', 'N', 'L'] },
  disabled: { selector: ':disabled', tag: 'fieldset' },
  hover: { selector: ':hover', action: 'hover' },
  focus: { selector: ':focus-visible', action: 'tab' },
};
const POSITIONS = ['G', 'P', 'F', 'V', 'X', 'N', 'L', 'C', 'D'];

function stage(id, state, at, marker, on, subject, markers) {
  const node = (position, inner = '') => {
    const marked = position === at;
    const tag = marked ? (STATES[state].tag ?? 'div') : 'div';
    const attributes = [
      `id="${id}-${position}"`,
      position === 'X'
        ? `class="${subject}${marked ? ' ' + markers[marker] : ''}"`
        : marked
          ? `class="${markers[marker]}"`
          : '',
    ];
    if (marked) {
      attributes.push('tabindex="0"');
      if (on && state === 'data') attributes.push('data-on');
      if (on && state === 'disabled') attributes.push('disabled');
    }
    if (tag === 'input')
      return `<input type="checkbox" ${attributes.join(' ')}${on ? ' checked' : ''}>`;
    return `<${tag} ${attributes.join(' ')}>${inner}</${tag}>`;
  };
  return node(
    'G',
    node(
      'P',
      node('F') +
        node('V') +
        node('X', node('C', node('D'))) +
        node('N') +
        node('L'),
    ),
  );
}

test('relationships match the nodes plain CSS matches, with real states', () => {
  const conditions = {};
  for (const [state, { selector }] of Object.entries(STATES))
    for (const name of Object.keys(RELATIONS))
      conditions[`${state}-${name}`] = relation(name, selector);
  const d = build(conditions, { tokens: { colors } });
  const markers = Object.fromEntries(
    definition.markers.map((name) => [name, markerClassOf(name)]),
  );
  const styles = {};
  for (const state of Object.keys(STATES)) {
    styles[state] = Object.fromEntries(
      Object.entries(SLOTS).map(([name, [property]]) => [
        property,
        {
          default: token('colors.blue'),
          [`${state}-${name}`]: token('colors.red'),
        },
      ]),
    );
  }
  const { compiled } = d.create(styles);

  const cases = [];
  for (const [state, { at = POSITIONS }] of Object.entries(STATES))
    for (const position of at)
      for (const identity of definition.markers)
        for (const on of [false, true])
          cases.push({ state, position, identity, on });
  const expected = cases.map(({ position, identity, on }) =>
    Object.fromEntries(
      Object.keys(RELATIONS).map((name) => [
        name,
        on && identity === 'card' && MATCHES[name].includes(position)
          ? RED
          : BLUE,
      ]),
    ),
  );

  const read = (id) => ({
    read:
      `(() => { const s = getComputedStyle(document.getElementById('${id}-X')); ` +
      `return { ${Object.entries(SLOTS)
        .map(([name, [, css]]) => `'${name}': s.getPropertyValue('${css}')`)
        .join(', ')} }; })()`,
  });
  const page = (css, subjectOf, markerClasses) => {
    const steps = [];
    const body = cases.map(({ state, position, identity, on }, index) => {
      const id = `s${index}`;
      const { action } = STATES[state];
      // Hover and focus are reached by input; "off" moves both away.
      if (action != null)
        steps.push(
          on
            ? { [action]: `#${id}-${position}` }
            : action === 'hover'
              ? { hover: '#start' }
              : { run: 'document.activeElement.blur()' },
        );
      steps.push(read(id));
      return stage(
        id,
        state,
        position,
        identity,
        on,
        subjectOf(state),
        markerClasses,
      );
    });
    return {
      html: document_(
        // Every element keeps its own hit area above its children.
        'div,fieldset{display:block;padding:4px;margin:0;border:0;min-width:0}' +
          'input{display:block;width:13px;height:13px}' +
          css,
        body.join(''),
      ),
      steps,
    };
  };

  const plainCss = Object.entries(STATES)
    .flatMap(([state, { selector }]) => [
      `.plain-${state}{${Object.values(SLOTS)
        .map(([, css]) => `${css}:${BLUE}`)
        .join(';')}}`,
      ...Object.entries(SLOTS).map(
        ([name, [, css]]) =>
          `${PLAIN[name](`.plain-card${selector}`, `.plain-${state}`)}{${css}:${RED}}`,
      ),
    ])
    .join('\n');

  const [compiledRead, plainRead] = drive([
    page(
      sheet(d.injected),
      (state) => d.props(compiled[state]).className,
      markers,
    ),
    page(plainCss, (state) => `plain-${state}`, {
      card: 'plain-card',
      field: 'plain-field',
    }),
  ]);
  expect(plainRead).toEqual(expected);
  expect(compiledRead).toEqual(expected);
  // 160 stages, each read for eight relationships; 54 of them match.
  expect(compiledRead.length * Object.keys(RELATIONS).length).toBe(1280);
  expect(
    compiledRead.flatMap((row) => Object.values(row)).filter((c) => c === RED)
      .length,
  ).toBe(54);
}, 240000);

test('a marker keeps its scope in nested and repeated components', () => {
  const d = build(
    {
      deep: relation('ancestor', '[data-on]'),
      near: relation('parent', '[data-on]'),
      peer: relation('sibling-before', ':checked'),
      own: relation('previous-sibling', ':checked'),
      fieldDeep: relation('ancestor', '[data-on]', 'field'),
    },
    { tokens: { colors } },
  );
  const style = (name) => ({
    color: { default: token('colors.blue'), [name]: token('colors.red') },
  });
  const { compiled } = d.create({
    deep: style('deep'),
    near: style('near'),
    peer: style('peer'),
    own: style('own'),
    fieldDeep: style('fieldDeep'),
  });
  const c = (name) => d.props(compiled[name]).className;
  const card = markerClassOf('card');
  const field = markerClassOf('field');
  const nodes = (id) =>
    `<p id="${id}deep" class="${c('deep')}">a</p><p id="${id}near" class="${c('near')}">b</p><p id="${id}other" class="${c('fieldDeep')}">c</p>`;
  const body =
    `<div id="outer" class="${card}">${nodes('o')}` +
    `<div id="inner" class="${card}">${nodes('i')}</div></div>` +
    '<div>' +
    [1, 2]
      .map(
        (row) =>
          `<input type="checkbox" id="box${row}" class="${card}">` +
          `<p id="peer${row}" class="${c('peer')}">p</p><p id="own${row}" class="${c('own')}">o</p>`,
      )
      .join('') +
    `</div><div class="${field}" data-on><p id="alone" class="${c('deep')}">d</p></div>`;
  const red = {
    read: `[...document.querySelectorAll('p')].filter((e) => getComputedStyle(e).color === '${RED}').map((e) => e.id)`,
  };
  const set = (id, on) => ({
    run: `document.getElementById('${id}').toggleAttribute('data-on', ${on})`,
  });
  const check = (id, on) => ({
    run: `document.getElementById('${id}').checked = ${on}`,
  });
  // At first `own` follows `peer`, not its box: the adjacent form must not
  // reach it until it is moved next to the box.
  const [result] = drive([
    {
      html: document_(sheet(d.injected), body),
      steps: [
        red,
        set('outer', true),
        red,
        set('outer', false),
        set('inner', true),
        red,
        set('inner', false),
        check('box1', true),
        red,
        check('box1', false),
        check('box2', true),
        red,
        {
          run: "for (const r of [1, 2]) document.getElementById('box' + r).after(document.getElementById('own' + r))",
        },
        red,
      ],
    },
  ]);
  expect(result).toEqual([
    [],
    // The outer marker reaches the nested instance only transitively.
    ['odeep', 'onear', 'ideep'],
    ['ideep', 'inear'],
    // A peer reaches every later row; an adjacent one only its own.
    ['peer1', 'peer2'],
    ['peer2'],
    ['own2', 'peer2'],
  ]);
}, 240000);

test('states and pseudo-elements match and render like plain CSS', () => {
  const cases = [
    // [name, condition, property, css, markup, pseudo, action]
    ['placeholder', '::placeholder', 'input', '<input placeholder="p">'],
    [
      'shown',
      ':placeholder-shown',
      'input',
      '<input placeholder="p">',
      '',
      { run: "document.querySelector('#T input').value = 'typed'" },
    ],
    ['file', '::file-selector-button', 'input', '<input type="file">'],
    [
      'backdrop',
      '::backdrop',
      'dialog',
      '<dialog>d</dialog>',
      '',
      { run: "document.querySelector('#T dialog').showModal()" },
    ],
    ['selection', '::selection', 'p', '<p>selected</p>'],
    ['before', '::before', 'div', '<div>x</div>'],
    ['after', '::after', 'div', '<div>x</div>'],
    ['checked', ':checked', 'input', '<input type="checkbox" checked>'],
    ['disabled', ':disabled', 'button', '<button disabled>b</button>'],
    [
      'aria',
      '[aria-expanded="true"]',
      'div',
      '<div aria-expanded="true">a</div>',
    ],
    ['data', '[data-state="open"]', 'div', '<div data-state="open">a</div>'],
    ['third', ':nth-child(3)', 'li', '<ul><li>1</li><li>2</li><li>3</li></ul>'],
    [
      'has',
      ':has(:checked)',
      'label',
      '<label><input type="checkbox" checked>l</label>',
    ],
  ];
  const d = build(
    Object.fromEntries(cases.map(([name, text]) => [name, text])),
    { tokens: { colors } },
  );
  const pseudoOf = (text) => (text.startsWith('::') ? text : null);
  const styles = Object.fromEntries(
    cases.map(([name]) => [
      name,
      {
        backgroundColor: token('colors.blue'),
        ['_' + name]: { backgroundColor: token('colors.green') },
      },
    ]),
  );
  const { compiled } = d.create(styles);
  const plain = cases
    .map(
      ([name, text, tag]) =>
        `.p-${name}{background-color:${BLUE}}${tag === 'li' ? 'li' : ''}.p-${name}${text}{background-color:${GREEN}}`,
    )
    .join('\n');
  const reads = ([name, text, tag]) => ({
    read:
      `[...document.querySelectorAll('#${name} ${tag}')].map((e) => ` +
      `getComputedStyle(e, ${JSON.stringify(pseudoOf(text))}).backgroundColor)`,
  });
  const page = (css, classOf) => ({
    html: document_(
      css,
      cases
        .map(
          ([name, , tag, markup]) =>
            `<section id="${name}">${markup.replaceAll(`<${tag}`, `<${tag} class="${classOf(name)}"`)}</section>`,
        )
        .join(''),
    ),
    steps: cases.flatMap((entry) => {
      const [name, , , , , action] = entry;
      return action == null
        ? [reads(entry)]
        : [
            reads(entry),
            { run: action.run.replace('#T', '#' + name) },
            reads(entry),
          ];
    }),
  });
  const [compiledRead, plainRead] = drive([
    page(sheet(d.injected), (name) => d.props(compiled[name]).className),
    page(plain, (name) => 'p-' + name),
  ]);
  expect(compiledRead).toEqual(plainRead);
  // Each case renders its state somewhere, so no comparison is vacuous.
  let at = 0;
  for (const [name, , , , , action] of cases) {
    const seen = compiledRead.slice(at, (at += action == null ? 1 : 2));
    expect([name, seen.flat().includes(GREEN)]).toEqual([name, true]);
  }
  expect(at).toBe(compiledRead.length);
}, 240000);

test('focus-visible follows the keyboard and is not hidden by hover', () => {
  const d = build(
    {
      hover: ':hover',
      visible: ':focus-visible',
      groupVisible: relation('descendant', ':focus-visible'),
    },
    { tokens: { colors } },
  );
  const { compiled } = d.create({
    button: {
      color: {
        default: token('colors.blue'),
        hover: token('colors.green'),
        visible: token('colors.red'),
      },
    },
    frame: {
      color: {
        default: token('colors.blue'),
        groupVisible: token('colors.red'),
      },
    },
  });
  const card = markerClassOf('card');
  const body =
    `<div id="frame" class="${d.props(compiled.frame).className}">` +
    `<button id="b" class="${card} ${d.props(compiled.button).className}" tabindex="0">b</button></div>`;
  const read = {
    read: "['b', 'frame'].map((id) => getComputedStyle(document.getElementById(id)).color)",
  };
  const [result] = drive([
    {
      html: document_(sheet(d.injected), body),
      steps: [
        { click: '#b' },
        read,
        { run: 'document.activeElement.blur()' },
        { tab: '#b' },
        { hover: '#start' },
        read,
        { hover: '#b' },
        read,
      ],
    },
  ]);
  expect(result).toEqual([
    [GREEN, BLUE],
    [RED, RED],
    [RED, RED],
  ]);
}, 240000);

test('a marked element that is hovered and selected shows the selected style', () => {
  const names = Object.keys(RELATIONS);
  const selectors = {
    hover: ':hover',
    selected: '[aria-selected="true"]',
    guarded: '[aria-selected="true"]:not(:disabled)',
  };
  const d = build(
    Object.fromEntries(
      names.flatMap((name) =>
        Object.entries(selectors).map(([key, selector]) => [
          `${key}-${name}`,
          relation(name, selector),
        ]),
      ),
    ),
    { tokens: { colors } },
  );
  const cases = names.flatMap((name) =>
    ['selected', 'guarded'].map((key) => ({ name, key, id: `${key}-${name}` })),
  );
  const { compiled } = d.create(
    Object.fromEntries(
      cases.map(({ name, id }) => [
        id,
        {
          color: {
            default: token('colors.blue'),
            [id]: token('colors.green'),
            [`hover-${name}`]: token('colors.red'),
          },
        },
      ]),
    ),
  );
  const markers = { card: markerClassOf('card') };
  const pages = [false, true].map((useLayers) => ({
    html: document_(
      'div{display:block;padding:4px}' + sheet(d.injected, useLayers),
      cases
        .map(({ name, id }) =>
          stage(
            id,
            'data',
            MATCHES[name][0],
            'card',
            false,
            d.props(compiled[id]).className,
            markers,
          ),
        )
        .join(''),
    ),
    steps: cases.flatMap(({ name, id }) => {
      const marked = `${id}-${MATCHES[name][0]}`;
      const read = {
        read: `getComputedStyle(document.getElementById('${id}-X')).color`,
      };
      const select = (value) => ({
        run: `document.getElementById('${marked}').setAttribute('aria-selected', '${value}')`,
      });
      return [
        { hover: '#start' },
        read,
        { hover: `#${marked}` },
        read,
        select(true),
        read,
        { hover: '#start' },
        read,
        select(false),
        read,
      ];
    }),
  }));
  // At rest, hovered, both, selected, at rest.
  const expected = cases.flatMap(() => [BLUE, RED, GREEN, GREEN, BLUE]);
  expect(drive(pages)).toEqual([expected, expected]);
}, 240000);

test('print, contrast and pointer conditions apply where plain CSS applies them', () => {
  const queries = {
    print: '@media print',
    more: '@media (prefers-contrast: more)',
    forced: '@media (forced-colors: active)',
    coarse: '@media (pointer: coarse)',
    fine: '@media (pointer: fine)',
    anyCoarse: '@media (any-pointer: coarse)',
    canHover: '@media (hover: hover)',
  };
  const names = [...Object.keys(queries), 'printMore'];
  const d = build(
    { ...queries, printMore: { all: ['print', 'more'] } },
    {
      tokens: { borderWidths: { off: { value: '1px' }, on: { value: '7px' } } },
    },
  );
  const { compiled } = d.create(
    Object.fromEntries(
      names.map((name) => [
        name,
        {
          // Forced colors replace a color, and not a width.
          borderTopWidth: {
            default: token('borderWidths.off'),
            [name]: token('borderWidths.on'),
          },
        },
      ]),
    ),
  );
  const plain = names
    .map((name) => {
      const rule = `.p-${name}{border-top-width:7px}`;
      const wrap = name === 'printMore' ? ['print', 'more'] : [name];
      return (
        `.p-${name}{border-top-width:1px}` +
        wrap.reduce((css, query) => `${queries[query]}{${css}}`, rule)
      );
    })
    .join('');
  const read = {
    read: "[...document.querySelectorAll('i')].map((e) => getComputedStyle(e).borderTopWidth === '7px')",
  };
  const contrast = { name: 'prefers-contrast', value: 'more' };
  const steps = [
    { media: [] },
    read,
    { media: [], type: 'print' },
    read,
    { media: [contrast] },
    read,
    { media: [contrast], type: 'print' },
    read,
    { media: [{ name: 'forced-colors', value: 'active' }] },
    read,
    { media: [] },
    { touch: true },
    read,
    { touch: false },
    read,
  ];
  const page = (css, classOf) => ({
    html: document_(
      css + 'i{border:0 solid}',
      names.map((name) => `<i class="${classOf(name)}"></i>`).join(''),
    ),
    steps,
  });
  const [ours, theirs] = drive([
    page(sheet(d.injected), (name) => d.props(compiled[name]).className),
    page(plain, (name) => `p-${name}`),
  ]);
  expect(ours).toEqual(theirs);
  const applied = ours.map((row) => names.filter((_, i) => row[i]));
  const [none, print, more, both, forced, touch, again] = applied;
  expect(again).toEqual(none);
  expect(print).toEqual(['print', ...none]);
  expect(more).toEqual(['more', ...none]);
  expect(both).toEqual(['print', 'more', ...none, 'printMore']);
  expect(forced).toContain('forced');
  expect(touch).toEqual(expect.arrayContaining(['coarse', 'anyCoarse']));
  expect(none).not.toContain('coarse');
}, 60000);

const READ_PLACES =
  "Object.fromEntries([...document.querySelectorAll('[data-place]')].map((place) => [place.dataset.place, [...place.children].map((e) => { const s = getComputedStyle(e); return [s.borderTopWidth, s.paddingLeft]; })]))";

test('container conditions apply where plain CSS applies them, with container units', () => {
  const queries = {
    box: '@container box (min-width: 200px)',
    other: '@container other (min-width: 200px)',
    wide: '@container (min-width: 400px)',
    on: '@container style(--on: yes)',
    stuck: '@container scroll-state(stuck: top)',
  };
  const names = Object.keys(queries);
  const d = build(queries, {
    tokens: {
      borderWidths: { off: { value: '1px' }, on: { value: '7px' } },
      spacing: { part: { value: '10cqi' } },
    },
  });
  const { compiled } = d.create(
    Object.fromEntries(
      names.map((name) => [
        name,
        {
          borderTopWidth: {
            default: token('borderWidths.off'),
            [name]: token('borderWidths.on'),
          },
          paddingLeft: token('spacing.part'),
        },
      ]),
    ),
  );
  const plain = names
    .map(
      (name) =>
        `.p-${name}{border-top-width:1px;padding-left:10cqi}` +
        `${queries[name]}{.p-${name}{border-top-width:7px}}`,
    )
    .join('');
  const places = {
    small: 'container:box/inline-size;width:150px',
    named: 'container:box/inline-size;width:300px',
    renamed: 'container:other/inline-size;width:500px',
    styled: 'container:none/inline-size;width:100px;--on:yes',
    bar: 'container:none/inline-size scroll-state;width:120px;position:sticky;top:0',
  };
  const page = (css, classOf) => ({
    html: document_(
      css + 'i{display:block;border:0 solid}',
      '<div id="scroller" style="height:200px;overflow:auto"><p style="height:80px;margin:0"></p>' +
        Object.entries(places)
          .map(
            ([place, style]) =>
              `<div data-place="${place}" style="${style}">${names
                .map((name) => `<i class="${classOf(name)}"></i>`)
                .join('')}</div>`,
          )
          .join('') +
        '<p style="height:2000px"></p></div>',
    ),
    steps: [
      { read: READ_PLACES },
      { run: "document.querySelector('#scroller').scrollTop = 900" },
      // The state of a scroller is known once a frame was drawn after it.
      {
        run: 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
      },
      { read: READ_PLACES },
    ],
  });
  const [ours, theirs] = drive([
    page(sheet(d.injected), (name) => d.props(compiled[name]).className),
    page(plain, (name) => `p-${name}`),
  ]);
  expect(ours).toEqual(theirs);
  const [before, after] = ours.map((places_) =>
    Object.fromEntries(
      Object.entries(places_).map(([place, rows]) => [
        place,
        [names.filter((_, i) => rows[i][0] === '7px'), rows[0][1]],
      ]),
    ),
  );
  expect(before).toEqual({
    small: [[], '15px'],
    named: [['box'], '30px'],
    renamed: [['other', 'wide'], '50px'],
    styled: [['on'], '10px'],
    bar: [[], '12px'],
  });
  expect(after).toEqual({ ...before, bar: [['stuck'], '12px'] });
}, 60000);

test('the winner is the same for every state subset, mode and layer setting', () => {
  const d = build(definition.conditions, { tokens: { colors } });
  const style = {
    opacity: {
      default: 1,
      cardOn: 0.2,
      peerOn: 0.4,
      off: 0.6,
    },
    _before: { opacity: 0.9 },
    _wide: { _cardOn: { _before: { opacity: 0.3 } } },
  };
  const pages = [];
  for (const styleResolution of MODES) {
    for (const useLayers of [false, true]) {
      const { compiled, injected } = compiler.compileStyles({
        registry: d.registry,
        varsByToken: d.varsByToken,
        namespaces: { n: style },
        options: { styleResolution },
      });
      const cls = Object.values(compiled.n)
        .filter((value) => typeof value === 'string')
        .join(' ');
      const card = markerClassOf('card');
      pages.push({
        html: document_(
          sheet(injected, useLayers),
          `<div id="m" class="${card}"><i id="p" class="${card}"></i>` +
            `<fieldset id="x" class="${cls}"></fieldset></div>`,
        ),
        steps: Array.from({ length: 8 }, (_, mask) => [
          {
            run:
              `document.getElementById('m').toggleAttribute('data-on', ${Boolean(mask & 1)});` +
              `document.getElementById('p').toggleAttribute('data-on', ${Boolean(mask & 2)});` +
              `document.getElementById('x').disabled = ${Boolean(mask & 4)}`,
          },
          {
            read: "['x', 'x::before'].map((key) => { const [id, pseudo] = key.split('::'); return Number(getComputedStyle(document.getElementById(id), pseudo ? '::' + pseudo : null).opacity); })",
          },
        ]).flat(),
      });
    }
  }
  const results = drive(pages);
  // ancestor < sibling-before < own state; the relationship beats the plain
  // pseudo-element it qualifies.
  const expected = [
    [1, 0.9],
    [0.2, 0.3],
    [0.4, 0.9],
    [0.4, 0.3],
    [0.6, 0.9],
    [0.6, 0.3],
    [0.6, 0.9],
    [0.6, 0.3],
  ];
  expect(results).toEqual(pages.map(() => expected));
}, 240000);

const PSEUDO_CLASSES =
  'active any-link autofill blank checked default defined disabled empty enabled first-child first-of-type focus focus-visible focus-within fullscreen hover indeterminate in-range invalid last-child last-of-type link only-child only-of-type open popover-open optional out-of-range placeholder-shown read-only read-write required root target user-invalid user-valid valid visited'.split(
    ' ',
  );
const PSEUDO_ELEMENTS =
  'backdrop file-selector-button first-letter first-line marker placeholder selection thumb -webkit-scrollbar -webkit-slider-thumb -moz-range-thumb -ms-thumb after'.split(
    ' ',
  );

// Selectors every engine has parsed since CSS level 3.
const LEVEL_3 = new Set(
  'active checked disabled empty enabled first-child first-of-type focus hover last-child last-of-type link only-child only-of-type root target visited after first-letter first-line'.split(
    ' ',
  ),
);

test('an engine that lacks one recent or vendor selector keeps the other branches', () => {
  const recent = (names) => names.filter((name) => !LEVEL_3.has(name));
  const lists = [
    ...recent(PSEUDO_CLASSES).map((name) => [':' + name, ':where([data-on])']),
    ...recent(PSEUDO_ELEMENTS).map((name) => ['::' + name, '::before']),
  ];
  const d = build(
    Object.fromEntries(lists.map((list, i) => ['c' + i, list.join(', ')])),
  );
  const probes = lists.map(([selector, peer], i) => {
    const css = rules(d, { ['_c' + i]: { opacity: 0.5 } })
      .list.map((r) => r.css)
      .join('\n');
    // The same text as an older engine reads it: the selector is unknown.
    const unknown = css.replace(
      selector === '::thumb'
        ? /::(?:-webkit-slider-thumb|-moz-range-thumb|-ms-thumb)\b/g
        : new RegExp(`${selector}(?![\\w-])`, 'g'),
      '::x-unknown',
    );
    return { css: unknown, peer, changed: unknown !== css };
  });
  expect(probes.every((probe) => probe.changed)).toBe(true);
  const [[kept, shared]] = drive([
    {
      html: document_('', ''),
      steps: [
        {
          read:
            `${JSON.stringify(probes)}.map(({ css, peer }) => { ` +
            'const s = new CSSStyleSheet(); s.replaceSync(css); ' +
            'return [...s.cssRules].some((r) => r.selectorText.includes(peer)); })',
        },
        // What one shared rule would do with the same unknown selector.
        {
          read:
            '(() => { const s = new CSSStyleSheet(); ' +
            "s.replaceSync('.x::before, .x::x-unknown{opacity:.5}.x:where([data-on]), .x:x-unknown{opacity:.5}'); " +
            'return s.cssRules.length; })()',
        },
      ],
    },
  ]);
  expect(lists.filter((_, i) => !kept[i])).toEqual([]);
  expect(lists).toHaveLength(32);
  expect(shared).toBe(0);
}, 240000);

test('relationship slots compose by props, recipes, slots and themes', () => {
  const d = build(definition.conditions, {
    tokens: { colors },
    themes: { dark: { tokens: { colors: { blue: { value: GREEN } } } } },
    recipes: {
      row: {
        slots: ['root', 'label'],
        base: {
          root: { opacity: { default: 1, cardOn: 0.5 } },
          label: { _cardOn: { _before: { color: token('colors.red') } } },
        },
        variants: {
          quiet: { true: { root: { opacity: { cardOn: 0.25 } } } },
        },
      },
    },
  });
  const { compiled } = d.create({
    a: { opacity: { default: 1, cardOn: 0.5 }, _peerOn: { opacity: 0.4 } },
    b: { opacity: { cardOn: 0.2 } },
  });
  const classes = (...refs) => d.props(...refs).className.split(' ');
  const [base, card, peer] = classes(compiled.a);
  const [later] = classes(compiled.b);
  expect(classes(compiled.a, compiled.b)).toEqual([base, peer, later]);
  const theme = classes(d.themes.dark);
  expect(classes(d.themes.dark, compiled.a)).toEqual([
    ...theme,
    base,
    card,
    peer,
  ]);
  expect(classes(compiled.b, compiled.a)).toEqual([base, card, peer]);
  const row = d.recipes.row({ quiet: true });
  expect(Object.keys(row).sort()).toEqual(['label', 'root']);
  const css = d.renderCss();
  expect(css).toContain(
    `${d.registry.conditions.cardOn.definition}::before{color:var(`,
  );
});

test('relationships keep logical sides in every direction and writing mode', () => {
  const d = build(definition.conditions, {
    tokens: { spacing: { gap: { value: '9px' } } },
  });
  const style = {
    n: {
      _cardOn: {
        marginInlineStart: token('spacing.gap'),
        paddingBlockStart: token('spacing.gap'),
      },
    },
  };
  const modes = [
    { styleResolution: 'property-specificity' },
    { styleResolution: 'application-order' },
    { styleResolution: 'legacy-expand-shorthands' },
    {
      styleResolution: 'legacy-expand-shorthands',
      enableLogicalStylesPolyfill: true,
    },
  ];
  const card = markerClassOf('card');
  const sides = {
    read: "['margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left'].map((p) => getComputedStyle(document.getElementById('x')).getPropertyValue(p))",
  };
  const page = (css, cls, dir, writing) => ({
    html: document_(
      `div{writing-mode:${writing}}${css}`,
      `<div class="${card}" data-on><div id="x" class="${cls}">x</div></div>`,
    ).replace('<!doctype html>', `<!doctype html><html dir="${dir}">`),
    steps: [sides],
  });
  const pages = [];
  const reference = [];
  for (const dir of ['ltr', 'rtl']) {
    for (const writing of ['horizontal-tb', 'vertical-rl']) {
      for (const options of modes) {
        // The polyfill is horizontal by design: compare it only there.
        if (options.enableLogicalStylesPolyfill && writing !== 'horizontal-tb')
          continue;
        const { compiled, injected } = compiler.compileStyles({
          registry: d.registry,
          varsByToken: d.varsByToken,
          namespaces: style,
          options,
        });
        const cls = Object.values(compiled.n)
          .filter((value) => typeof value === 'string')
          .join(' ');
        const rootVars = sheet(
          Object.fromEntries(
            Object.entries(d.injected).filter(([, rule]) =>
              rule.ltr.startsWith(':root'),
            ),
          ),
        );
        pages.push(page(`${rootVars}${sheet(injected)}`, cls, dir, writing));
        reference.push(
          page(
            '.plain[data-on] .x{margin-inline-start:9px;padding-block-start:9px}',
            'x',
            dir,
            writing,
          ),
        );
        reference.at(-1).html = reference
          .at(-1)
          .html.replace(`class="${card}"`, 'class="plain"');
      }
    }
  }
  const results = drive([...pages, ...reference]);
  expect(results.slice(0, pages.length)).toEqual(results.slice(pages.length));
  expect(pages).toHaveLength(14);
  expect(results.every(([values]) => values.includes('9px'))).toBe(true);
}, 240000);

test('a relationship that needs :has() is named where a target lacks it', () => {
  const d = build(
    Object.fromEntries(
      Object.keys(RELATIONS).map((name) => [name, relation(name, ':hover')]),
    ),
  );
  const { targets } = compiler;
  const { record } = targets.resolveTargets({
    profiles: ['project:old'],
    define: { old: { query: 'firefox 115' } },
  });
  const needs = Object.keys(RELATIONS).filter((name) => {
    const { injected } = d.create({ n: { ['_' + name]: { opacity: 0.5 } } });
    const last = Object.entries(injected).slice(-1);
    const { errors } = targets.evaluateTargets({
      resolution: record,
      sources: targets.pageTargetSources('page.js', last),
      conditions: Object.values(d.registry.conditions),
    });
    if (errors.length === 0) return false;
    expect(
      errors.map(({ context }) => [context.feature, context.conditions]),
    ).toEqual([['selector::has', [name]]]);
    return true;
  });
  expect(needs).toEqual([
    'descendant',
    'child',
    'sibling-after',
    'next-sibling',
  ]);
});
