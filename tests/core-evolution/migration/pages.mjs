/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// What the check needs to know about each migrated page: the elements that
// carry each state, and the source edits that stand for the mutations and the
// withdrawals that the corpus defines on the reference stylesheet.

const DEFINITION = 'design.pandamstyle.config.js';

/** The `web` variant: window drag regions exist in the desktop profile only. */
export const WEB_EDITS = [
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

export const PAGES = [
  {
    fixture: 'CE-CORPUS-APP-SHELL-01',
    page: 'app-shell',
    profiles: ['desktop-renderer', 'web'],
    // V1: the oracle accepts no diagnostic, and the policy of `Mark` has one.
    knownGaps: ['SHELL-V1'],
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
    knownGaps: ['FORMS-V1'],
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
];

const approve = (entry) => ({
  file: DEFINITION,
  from: '  propertyDomains: {\n',
  to: `  propertyDomains: {\n    ${entry},\n`,
});
// The definition without the policy of `Mark`, and with the ones of the pages.
const NO_MARK = {
  file: DEFINITION,
  from: / {2}\/\/ `Mark` \(colors[\s\S]*?\n {2}\],\n/,
  to: '  enhancements: pages.enhancements,\n',
};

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
