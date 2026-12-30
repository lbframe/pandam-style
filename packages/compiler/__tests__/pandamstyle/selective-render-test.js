/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.3 (#76): what Chromium computes with the published stylesheet is what it
 * computes with the complete one: for each selection of each recipe, called by
 * the page or not, each style of the page, each theme, each state of the media,
 * and a constant of the page as an inline value.
 *
 * `PMS_SELECTIVE_CASES` widens the run (12 systems by default) and
 * `PMS_SELECTIVE_SEED` changes the first one.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { complete, makeProject, publish } = require('./selective-cases');

const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const CASES = Number(process.env.PMS_SELECTIVE_CASES ?? 12);
const FIRST = Number(process.env.PMS_SELECTIVE_SEED ?? 1);

/** Every static selection of a recipe, and one with a map when it takes one. */
function selectionsOf({ variants, responsive }) {
  let all = [{}];
  for (const [axis, values] of Object.entries(variants))
    all = all.flatMap((selection) => [
      selection,
      ...Object.keys(values).map((value) => ({ ...selection, [axis]: value })),
    ]);
  if (responsive !== undefined)
    all.push({ tone: { base: 'a', wide: 'b' } }, { tone: { wider: 'a' } });
  return all;
}

/** The elements of one system: `[classes, inline style]`. */
function elementsOf(project, { system, compiled }) {
  const { definition, kept } = project;
  const rows = [];
  const add = (...refs) =>
    rows.push([system.props(...refs).className ?? '', '']);
  for (const style of Object.values(compiled)) add(style);
  for (const [id, recipe] of Object.entries(definition.recipes))
    for (const selection of selectionsOf(recipe)) {
      const result = system.recipes[id](selection);
      const parts =
        recipe.slots === undefined ? [result] : Object.values(result);
      for (const part of parts) add(part);
    }
  if (kept !== null)
    rows.push(['', `padding:${system.varsByToken[`spacing.${kept}`]}`]);
  return rows;
}

function browse(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-selective-'));
  try {
    const job = path.join(dir, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ pages }));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 500000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-12.3 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(child.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Every property that Chromium lists, of the element and of its `::before`, but
// the variables: those that nothing reads are what the two sheets differ by.
const READ = `(() => {
  const { systems } = window.input;
  const wrong = [], distinct = new Set();
  let compared = 0;
  for (const { seed, sheets, themes, rows } of systems) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'border:0;height:400px;width:' + window.width + 'px';
    document.body.append(frame);
    const inner = frame.contentDocument, view = frame.contentWindow;
    const sheet = inner.createElement('style');
    inner.head.append(sheet);
    inner.body.innerHTML = themes.map((theme) => '<div class="' + theme + '">' + rows.map(([name, style]) =>
      '<p data-on class="' + name + '" style="' + style + '">text <em>part</em></p>').join('') + '</div>').join('');
    const elements = [...inner.querySelectorAll('p')];
    const values = (css) => {
      sheet.textContent = css;
      for (const animation of inner.getAnimations()) { animation.pause(); animation.currentTime = 0; }
      const read = (element, pseudo) => {
        const style = view.getComputedStyle(element, pseudo);
        let text = '';
        for (const name of style) if (!name.startsWith('--')) { text += name + ':' + style.getPropertyValue(name) + ';'; compared += 1; }
        return text;
      };
      return elements.map((one) => read(one) + (view.getComputedStyle(one, '::before').content === 'none' ? '' : read(one, '::before')) + view.getComputedStyle(one.lastChild).color);
    };
    const [published, whole] = sheets.map(values);
    whole.forEach((text, i) => {
      distinct.add(text);
      if (text === published[i]) return;
      const a = text.split(';'), b = published[i].split(';');
      wrong.push({ seed, element: i, differs: a.flatMap((one, at) => one === b[at] ? [] : [one + ' / ' + b[at]]).slice(0, 4) });
    });
    frame.remove();
  }
  return { compared: compared / 2, distinct: distinct.size, count: wrong.length, wrong: wrong.slice(0, 3) };
})()`;

const STATES = [
  { scheme: 'light', width: 600 },
  { scheme: 'dark', width: 800 },
  { scheme: 'light', width: 1200 },
];
/** Compares the sheets of these systems in each state of the media. */
const compareAll = (systems) => {
  const input = JSON.stringify({ systems }).replaceAll('<', '\\u003c');
  const [answers] = browse([
    {
      html: `<!doctype html><body><script>window.input=${input}</script>`,
      steps: STATES.flatMap(({ scheme, width }) => [
        { media: [{ name: 'prefers-color-scheme', value: scheme }] },
        { run: `window.width = ${width}` },
        { read: READ },
      ]),
    },
  ]);
  return answers;
};

test('each reachable selection computes what it does with the complete stylesheet', async () => {
  const systems = [];
  let rows = 0;
  let bytes = 0;
  for (let seed = FIRST; seed < FIRST + CASES; seed++) {
    const project = makeProject(seed);
    const { css } = await publish(project);
    const full = complete(project);
    const { system } = full;
    const own = elementsOf(project, full);
    rows += own.length;
    bytes += full.css.length - css.length;
    systems.push({
      seed,
      sheets: [css, full.css],
      themes: ['', 'night', 'dusk'].map((name) =>
        name === '' ? '' : system.props(system.themes[name]).className,
      ),
      rows: own,
    });
  }
  expect(bytes).toBeGreaterThan(0);
  const answers = compareAll(systems);
  if (process.env.PMS_SELECTIVE_REPORT)
    process.stderr.write(
      `${JSON.stringify({ seeds: [FIRST, FIRST + CASES - 1], rows, bytes, answers })}\n`,
    );
  for (const { compared, distinct, count, wrong } of answers) {
    expect({ count, wrong }).toEqual({ count: 0, wrong: [] });
    expect(compared).toBeGreaterThan(rows * 300);
    expect(distinct).toBeGreaterThan(CASES * 5);
  }

  // The comparison sees a variable that is missing. One alone can have no effect:
  // its value can be the initial one, or a rule after it can win.
  const [first] = systems;
  const [css] = first.sheets;
  const read = [...new Set(css.match(/(?<=var\()--[\w-]+/g))];
  const cut = read.map((name) => ({
    ...first,
    sheets: [css.replaceAll(new RegExp(`${name}:[^;]*;`, 'g'), ''), css],
  }));
  expect(compareAll(cut)[0].count).toBeGreaterThan(0);
}, 600000);
