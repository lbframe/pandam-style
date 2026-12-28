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
    // V1: PMS_MISSING_RESOURCE does not name the item. C1: ORC-CSS wants every
    // declaration in the emitted stylesheet. Both are in the report.
    knownGaps: ['SHELL-V1', 'SHELL-C1'],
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
    knownGaps: ['FORMS-V1', 'FORMS-C1', 'FORMS-C2'],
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
