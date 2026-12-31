/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// What the check needs to know about each migrated page: the elements that
// carry each state, and the source edits that stand for the mutations and the
// withdrawals that the corpus defines on the reference stylesheet.

import { HOME, ROUTE } from './sites.mjs';

const DEFINITION = 'design.pandamstyle.config.js';

/** The `web` variant: window drag regions exist in the desktop profile only. */
export const WEB_EDITS = [
  {
    file: DEFINITION,
    from: '  enhancements: [],\n',
    to: '  enhancements: pages.webEnhancements,\n',
  },
  {
    file: DEFINITION,
    from: "    WebkitAppRegion: { values: ['drag', 'no-drag'] },\n",
    to: '',
  },
  {
    file: 'src/AppShell.jsx',
    from: "  titlebarDrag: { WebkitAppRegion: 'drag' },\n",
    to: '',
  },
  {
    file: 'src/AppShell.jsx',
    from: "  titlebarNoDrag: { WebkitAppRegion: 'no-drag' },\n",
    to: '',
  },
  {
    file: 'src/AppShell.jsx',
    from: 'styles.titlebar, styles.titlebarDrag',
    to: 'styles.titlebar',
  },
  {
    file: 'src/AppShell.jsx',
    from: 'styles.titlebarAction, styles.titlebarNoDrag',
    to: 'styles.titlebarAction',
  },
];
export const WEB_TARGET = {
  file: 'vite.config.js',
  from: 'pandamstyle:electron@1',
  to: 'pandamstyle:default@1',
};

const DEGRADED =
  'the oracle accepts no diagnostic, and the compiler says what Safari or Firefox lacks at the floor of the default targets';

export const PAGES = [
  {
    fixture: 'CE-CORPUS-APP-SHELL-01',
    page: 'app-shell',
    profiles: ['desktop-renderer', 'web'],
    knownGaps: {},
    // state -> the elements that a screenshot of the state needs
    states: {
      rest: [null],
      'pointer-hover': ['nav-projects', 'nav-inbox'],
      'pointer-active': ['primary-action'],
      touch: ['nav-inbox'],
      'keyboard-focus': [
        'titlebar-action',
        'nav-inbox',
        'nav-projects',
        'nav-archive',
        'primary-action',
      ],
      'high-contrast': [null],
      'reduced-motion': [null],
      scrolled: ['content'],
    },
    sourceMutations: {
      'SHELL-L9': [
        {
          file: 'src/AppShell.jsx',
          from: `    gridTemplateColumns: {
      base: ['$resource', 'shell'],
      narrow: ['$resource', 'shell-rail'],
    },
`,
          to: '',
        },
      ],
    },
  },
  {
    fixture: 'CE-CORPUS-FORMS-01',
    page: 'forms',
    profiles: ['web'],
    knownGaps: { 'FORMS-V1': `${DEGRADED}: the color \`Mark\`` },
    states: {
      rest: [null],
      'pointer-hover': ['input-name', 'input-email', 'submit', 'disabled'],
      'pointer-active': ['submit', 'busy', 'disabled'],
      touch: ['input-name'],
      'keyboard-focus': [
        'input-name',
        'input-email',
        'input-code',
        'input-notes',
        'input-file',
        'input-check',
        'submit',
        'busy',
      ],
      error: [null],
      loading: [null],
      disabled: [null],
      'high-contrast': [null],
      'increased-contrast': [null],
      'reduced-motion': [null],
    },
    sourceMutations: {
      'FORMS-S9': [
        {
          file: 'src/Forms.jsx',
          from: "    $use: ['$resource', 'focusRing'],\n",
          to: '',
        },
      ],
      'FORMS-A5': [
        {
          file: 'src/Forms.jsx',
          from: `    color: token('colors.danger'),
    overflowWrap`,
          to: `    color: token('colors.paper'),
    overflowWrap`,
        },
      ],
    },
  },
  {
    fixture: 'CE-CORPUS-NOTICES-01',
    page: 'notices',
    profiles: ['web'],
    alsoElectron: true,
    knownGaps: { 'NOTICES-V1': `${DEGRADED}: \`text-wrap: pretty\`` },
    // The corpus names a word in another way than the definition.
    words: {
      'tokens.borderStyles.dashed': [
        'propertyDomains',
        'borderStyle',
        'values',
        'dashed',
      ],
    },
    states: {
      rest: [null],
      'keyboard-focus': ['notice-dismiss', 'empty-action'],
      loading: [null],
      error: [null],
      'high-contrast': [null],
      'reduced-motion': [null],
    },
    sourceMutations: {
      'NOTICES-T3': [
        {
          file: 'src/Notices.jsx',
          from: "    whiteSpace: 'pre-line',\n",
          to: '',
        },
      ],
    },
  },
  {
    fixture: 'CE-CORPUS-DATA-GRID-01',
    page: 'data-grid',
    profiles: ['web'],
    alsoElectron: true,
    knownGaps: {},
    words: { 'conditions.hover': ['conditions', 'rowHover'] },
    states: {
      rest: [null],
      'pointer-hover': ['row-1', 'row-2', 'row-3'],
      'keyboard-focus': ['grid-scroll'],
      'keyboard-navigation': ['grid-scroll'],
      scrolled: ['grid-scroll'],
      'high-contrast': [null],
      print: [null],
    },
    keys: ['ArrowDown', 'ArrowRight'],
    sourceMutations: {
      'GRID-C2': [
        {
          file: 'src/DataGrid.jsx',
          from: `    position: { base: 'sticky', print: 'static' },
    top:`,
          to: '    top:',
        },
      ],
    },
  },
  {
    fixture: 'CE-CORPUS-CONTENT-01',
    page: 'content',
    profiles: ['web'],
    knownGaps: {
      'CONTENT-V1': `${DEGRADED}: \`text-wrap: pretty\`, \`break-after: avoid\` and the weight of \`::marker\``,
    },
    states: {
      rest: [null],
      'pointer-hover': ['cta'],
      'keyboard-focus': ['cta', 'inline-link'],
      print: [null],
    },
    sourceMutations: {},
  },
  {
    fixture: 'CE-CORPUS-RTL-VERTICAL-01',
    page: 'rtl-vertical',
    profiles: ['web'],
    knownGaps: {},
    states: {
      rest: [null],
      // The document is right-to-left, and one card is left-to-right.
      rtl: [null],
      'keyboard-focus': ['link-rtl', 'link-ltr'],
    },
    sourceMutations: {},
  },
  {
    fixture: 'CE-CORPUS-SVG-MEDIA-01',
    page: 'svg-media',
    profiles: ['web'],
    knownGaps: {},
    words: {
      'tokens.aspectRatios.wide': ['tokens', 'ratios', 'wide'],
      'tokens.strokeWidths.icon': ['propertyDomains', 'strokeWidth'],
    },
    states: {
      rest: [null],
      'pointer-hover': ['icon-button'],
      'keyboard-focus': ['icon-button'],
      'high-contrast': [null],
    },
    sourceMutations: {},
  },
  {
    fixture: 'CE-CORPUS-SSR-01',
    page: 'ssr',
    profiles: ['web'],
    knownGaps: {
      'SSR-C1':
        'the oracle wants the rules of the second route in a stylesheet of that route, and PandamStyle has one stylesheet for the application',
    },
    // `route.html` is the second document. Hydrated, a click shows it, and
    // `back` is the first one again.
    documents: { rest: [HOME, ROUTE], hydrated: [HOME, ROUTE, 'back'] },
    states: {
      rest: [null],
      hydrated: [null],
      'keyboard-focus': ['brand', 'tab-home', 'tab-settings'],
    },
    sourceMutations: {},
  },
  {
    fixture: 'CE-CORPUS-COMPONENT-LIBRARY-01',
    page: 'component-library',
    profiles: ['web'],
    knownGaps: {},
    words: {
      'tokens.sizes.card': ['tokens', 'sizes', 'card-panel'],
      'resources.button': ['recipes', 'libraryButton'],
      'resources.badge': ['recipes', 'badge'],
      'resources.card': ['recipes', 'card'],
      'resources.dark': ['themes', 'dark'],
      'recipes.button tone=danger': [
        'recipes',
        'libraryButton',
        'variants',
        'tone',
        'danger',
      ],
    },
    states: {
      rest: [null],
      'pointer-hover': [
        'btn-primary-md',
        'btn-secondary-md',
        'btn-primary-sm',
        'btn-danger-md',
        'btn-primary-dark',
      ],
      'keyboard-focus': [
        'btn-primary-md',
        'btn-secondary-md',
        'btn-primary-sm',
        'btn-danger-md',
        'btn-primary-dark',
      ],
    },
    sourceMutations: {},
  },
  {
    fixture: 'CE-CORPUS-INTERACTION-STATES-01',
    page: 'interaction-states',
    profiles: ['web'],
    alsoElectron: true,
    knownGaps: {},
    states: {
      rest: [null],
      'pointer-hover': [
        'control-pointer',
        'control-error',
        'control-loading',
        'control-disabled',
        'menu-item-1',
        'switch',
      ],
      'pointer-active': [
        'control-pointer',
        'control-loading',
        'control-disabled',
      ],
      touch: ['control-rest', 'control-pointer'],
      'keyboard-focus': [
        'control-rest',
        'control-pointer',
        'control-keyboard',
        'control-error',
        'control-loading',
        'menu-item-1',
        'switch-input',
      ],
      'keyboard-navigation': ['switch-input'],
      error: [null],
      loading: [null],
      disabled: [null],
      'high-contrast': [null],
      'increased-contrast': [null],
      'reduced-motion': [null],
    },
    keys: ['Space'],
    sourceMutations: {},
  },
];

/** The cells of a page: each state of the corpus at each width. */
export const cellsOf = (spec, fixture) =>
  fixture.viewports.flatMap(({ id: viewport }) =>
    Object.entries(spec.states).flatMap(([state, targets]) =>
      targets.flatMap((target) =>
        (spec.documents?.[state] ?? [HOME]).map((show) => ({
          viewport,
          state,
          target,
          ...(spec.documents == null ? {} : { show }),
        })),
      ),
    ),
  );

const approve = (entry) => ({
  file: DEFINITION,
  from: '  propertyDomains: {\n',
  to: `  propertyDomains: {\n    ${entry},\n`,
});
// The definition without the policy of `Mark`, and with the other ones.
const NO_MARK = {
  file: 'design.pages.js',
  from: / {2}\{\n {4}\/\/ Used under forced-colors[\s\S]*?\n {2}\},\n/,
  to: '',
};

/** The definition without the word that only `forms` uses. */
export const WITHOUT_MARK = [
  NO_MARK,
  {
    file: DEFINITION,
    from: "      systemMark: { value: 'Mark' },\n",
    to: '',
  },
];

/** Small edits that show a gap or a fault: the messages go in the record. */
export const PROBES = [
  { id: 'font-inherit', edits: [approve("font: { values: ['inherit'] }")] },
  {
    id: 'style-of-another-module',
    edits: [
      {
        file: 'src/Extras.jsx',
        from: 'const styles = create(',
        to: "import { shared } from './shared.js';\n\nconst styles = create(",
      },
      {
        file: 'src/Extras.jsx',
        from: 'props(styles.band)',
        to: 'props(shared.band)',
      },
    ],
    files: {
      'src/shared.js': `import { create, token } from './ds.js';

export const shared = create({ band: { height: token('sizes.dot') } });
`,
    },
  },
  {
    // Which property and which value? `transform: 'none'` is not approved.
    id: 'recipe-value-not-approved',
    edits: [
      {
        file: DEFINITION,
        from: "    transform: { tokens: ['transforms'], values: ['none'] },\n",
        to: '',
      },
    ],
  },
  {
    id: 'recipe-token-not-declared',
    edits: [
      {
        file: DEFINITION,
        from: "minHeight: {\n          base: token('sizes.control')",
        to: "minHeight: {\n          base: token('sizes.controlTall')",
      },
    ],
  },
  {
    id: 'resource-not-declared',
    edits: [
      {
        file: 'src/AppShell.jsx',
        from: "narrow: ['$resource', 'shell-rail']",
        to: "narrow: ['$resource', 'shell-wide']",
      },
    ],
  },
  {
    id: 'token-of-a-resource-not-declared',
    edits: [
      {
        file: DEFINITION,
        from: "value: [token('sizes.rail'), ",
        to: "value: [token('sizes.railWide'), ",
      },
    ],
  },
  {
    id: 'system-color-without-a-policy',
    edits: [...WEB_EDITS, WEB_TARGET, NO_MARK],
  },
  {
    // The policy names the token by its hash, so a new name loses it.
    id: 'system-color-token-renamed',
    edits: [
      ...WEB_EDITS,
      WEB_TARGET,
      {
        file: DEFINITION,
        from: "systemMark: { value: 'Mark' }",
        to: "markText: { value: 'Mark' }",
      },
      {
        file: 'src/Forms.jsx',
        from: /colors\.systemMark/g,
        to: 'colors.markText',
      },
    ],
  },
  {
    id: 'system-color-literal',
    edits: [
      {
        file: DEFINITION,
        from: "values: ['transparent', 'currentColor']",
        to: "values: ['transparent', 'currentColor', 'Mark']",
      },
    ],
  },
  {
    // The target findings of a build without `targets` are warnings.
    id: 'target-warning-not-printed',
    edits: [
      ...WEB_EDITS,
      {
        file: 'vite.config.js',
        from: "      targets: { profiles: ['pandamstyle:electron@1'] },\n",
        to: '',
      },
      NO_MARK,
    ],
  },
];

/** Forms that read as the reference does, and are emitted in another order. */
export const CASCADE_PROBES = [
  {
    // `.button:disabled` comes after `.button:active` in the reference.
    id: 'active-over-disabled',
    page: 'forms',
    edits: [
      {
        file: DEFINITION,
        from: "disabled: { base: 'none', active: 'none' }",
        to: "disabled: 'none'",
      },
    ],
  },
  {
    // The forced-colors rule comes last in the page's own map too.
    id: 'contrast-over-forced-colors',
    page: 'forms',
    edits: [
      {
        file: 'src/Forms.jsx',
        from: `        // Without it, prefers-contrast is stronger than forced-colors.
        forcedColors: { invalid: token('colors.systemMark') },
`,
        to: '',
      },
    ],
  },
];
