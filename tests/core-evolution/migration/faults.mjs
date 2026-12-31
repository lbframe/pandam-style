/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Small faults, each one in a build or in what a server gives, that the judge
// of the pages must see (CE-14.2). They show that a page without a difference
// is not a page that nobody looked at.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { rowStatus } from '../check-references.mjs';
import { build, pool, variant } from './build.mjs';
import {
  WIDTH,
  compareCell,
  isCascade,
  isVocabulary,
  judgeAssertion,
  judgeCells,
  judgeHydration,
  judgeLoads,
  openSites,
} from './judge.mjs';
import { WEB_EDITS, WEB_TARGET, cellsOf } from './pages.mjs';
import {
  hydrationProblems,
  loadProblems,
  unexplainedStyles,
} from './verdicts.mjs';

const FONT = `
@font-face { font-family: Probe; src: url('/probe.ttf'); }
body { font-family: Probe !important; }
`;

export const FAULTS = [
  {
    id: 'a focus ring is lost',
    page: 'content',
    edits: [
      {
        file: 'src/Content.jsx',
        from: `    _focusVisible: {
      outlineWidth: token('borderWidths.ring'),
      outlineStyle: 'solid',
      outlineColor: token('colors.accent'),
      outlineOffset: '3px',
    },
`,
        to: '',
      },
    ],
    cells: { state: 'keyboard-focus', target: 'cta', viewport: 'wide' },
    caughtBy: ['states'],
  },
  {
    id: 'a hover color is another one',
    page: 'data-grid',
    edits: [
      {
        file: 'src/DataGrid.jsx',
        from: "rowHover: token('colors.quiet')",
        to: "rowHover: token('colors.selected')",
      },
    ],
    cells: { state: 'pointer-hover' },
    caughtBy: ['states', 'assertions'],
  },
  {
    id: 'a breakpoint is one pixel lower',
    page: 'app-shell',
    edits: [
      {
        file: 'design.pandamstyle.config.js',
        from: "narrow: '@media (max-width: 900px)'",
        to: "narrow: '@media (max-width: 899px)'",
      },
    ],
    cells: { state: 'rest' },
    caughtBy: ['states', 'assertions'],
    // The two other widths are far from the breakpoint.
    only: 'at-900',
  },
  {
    id: 'a font does not load',
    page: 'notices',
    font: true,
    cells: { state: 'rest', viewport: 'wide' },
    caughtBy: ['states', 'loads'],
  },
  {
    id: 'the second route has no stylesheet',
    page: 'ssr',
    html: (text) =>
      text.includes('data-testid="settings"')
        ? text.replace(/<link [^>]*rel="stylesheet"[^>]*>/, '')
        : text,
    still: true,
    cells: { state: 'rest', viewport: 'wide' },
    caughtBy: ['states', 'loads'],
  },
  {
    id: 'a class is another one after the hydration',
    page: 'ssr',
    edits: [
      {
        file: 'src/Ssr.jsx',
        from: '<a {...props(styles.brand)}',
        to: "<a {...props(styles.brand, typeof window === 'undefined' && styles.tab)}",
      },
    ],
    hydration: true,
    caughtBy: ['hydration'],
  },
  {
    id: 'React writes another text than the server',
    page: 'ssr',
    edits: [
      {
        file: 'src/Ssr.jsx',
        from: `              Catalog
`,
        to: `              {typeof window === 'undefined' ? 'Catalog' : 'Catalogue'}
`,
      },
    ],
    hydration: true,
    caughtBy: ['hydration'],
  },
  {
    id: 'forced-color-adjust is lost',
    page: 'svg-media',
    edits: [
      {
        file: 'src/SvgMedia.jsx',
        from: "    forcedColorAdjust: { forcedColors: 'none' },\n",
        to: '',
      },
    ],
    cells: { state: 'high-contrast' },
    caughtBy: ['states'],
  },
];

/** One box moves by a pixel, in Firefox only. */
export const ENGINE_FAULT = {
  id: 'one box moves by one pixel in Firefox',
  page: 'notices',
  css: `
@supports (-moz-appearance: none) {
  [data-testid='empty-icon'] { translate: 1px; }
}
`,
  cells: { state: 'rest', viewport: 'wide' },
  // The icon with the drawing in it.
  moves: ['svg[empty-icon]', 'path#14'],
};

const chosen = (cells, wanted) =>
  cells.filter((cell) =>
    Object.entries(wanted).every(([key, value]) => cell[key] === value),
  );
const nameOf = ({ viewport, state, target, show }) =>
  [viewport, state, target, show].filter(Boolean).join(' ');

function changesOf(fault, playwright) {
  if (!fault.font)
    return fault.html == null ? {} : { migrated: { html: fault.html } };
  // A real font of the test tools. Only the reference finds it.
  const root = path.dirname(
    createRequire(path.join(playwright, 'package.json')).resolve(
      'playwright-core/package.json',
    ),
  );
  const directory = path.join(root, 'lib/vite/traceViewer');
  const name = fs.readdirSync(directory).find((one) => one.endsWith('.ttf'));
  const bytes = fs.readFileSync(path.join(directory, name));
  return {
    reference: { css: FONT, files: { 'probe.ttf': bytes } },
    migrated: { css: FONT },
  };
}

/** What the judge says of one faulty build. */
export async function judgeFault(browser, app, work, context, fault, tools) {
  const { profile, fixture, page } = context;
  const edits = [
    ...(profile === 'web' ? [...WEB_EDITS, WEB_TARGET] : []),
    ...(fault.edits ?? []),
  ];
  const name = fault.id.replaceAll(' ', '-');
  const make = async (suffix, development) => {
    const root = variant(app, path.join(work, 'faults', name + suffix), edits);
    const { code, output } = await build(root, development);
    if (code !== 0) throw new Error(`${fault.id}: ${output}`);
    return root;
  };
  const roots = {
    production: await make('', false),
    ...(fault.hydration ? { development: await make('-dev', true) } : {}),
  };
  const sites = await openSites(
    roots.production,
    // The static documents are enough where the server changes nothing.
    fault.still ? { ...context, documents: undefined } : context,
    changesOf(fault, tools.playwright),
  );
  try {
    const caught = {};
    const cells = chosen(cellsOf(context, fixture), fault.cells ?? {});
    if (fault.cells != null) {
      const { states, styleDifferences } = await judgeCells(
        browser,
        sites,
        context,
        cells,
      );
      const other = unexplainedStyles(context, styleDifferences).length;
      caught.states = states
        .filter((s) => s.pixels !== 0 || s.boxes.length > 0)
        .map(
          (s) => `${nameOf(s)}: ${s.pixels} pixels, ${s.boxes.length} boxes`,
        );
      if (other > 0) caught.styles = other;
      const rows = fixture.assertions.filter(
        (a) =>
          a.case !== 'negative' &&
          !isVocabulary(a) &&
          !isCascade(a) &&
          !(context.documents && a.state === 'hydrated'),
      );
      const judged = await pool(rows, WIDTH, async (a) => {
        const results = await judgeAssertion(browser, sites, context, a);
        return rowStatus(a.case, results) === 'pass' ? [] : [a.id];
      });
      caught.assertions = judged.flat();
      const loads = await judgeLoads(browser, sites, context);
      caught.loads = loads.flatMap((row) =>
        loadProblems(page, row).map((text) => `${row.document}: ${text}`),
      );
    }
    if (fault.hydration)
      caught.hydration = hydrationProblems(
        await judgeHydration(browser, roots, context, sites),
      );
    return { id: fault.id, page, profile, compared: cells.length, caught };
  } finally {
    sites.close();
  }
}

/** The fault of one engine, in that engine and in Chromium. */
export async function judgeEngineFault(browser, root, context) {
  const sites = await openSites(root, context, {
    migrated: { css: ENGINE_FAULT.css },
  });
  try {
    const [cell] = chosen(
      cellsOf(context, context.fixture),
      ENGINE_FAULT.cells,
    );
    const { elements } = await compareCell(
      browser,
      sites,
      context,
      cell,
      false,
    );
    return elements.boxes;
  } finally {
    sites.close();
  }
}

/** Why the record of a fault is not enough. */
export function faultProblems({ id, caught }) {
  const fault = FAULTS.find((one) => one.id === id);
  if (fault == null) return [`${id}: not a fault of faults.mjs`];
  const problems = fault.caughtBy
    .filter((way) => !(caught[way]?.length > 0))
    .map((way) => `${id}: no difference in ${way}`);
  if (
    fault.only != null &&
    !caught.states.every((text) => text.startsWith(`${fault.only} `))
  )
    problems.push(`${id}: seen at another width than ${fault.only}`);
  return problems;
}
