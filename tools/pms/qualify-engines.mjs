/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-13.4 (#81): the cases of engine-cases.mjs in one engine.
//
//   PMS_ENGINES=<directory> node tools/pms/qualify-engines.mjs <report.json> <engine>
//
// `engine` is one of engines.mjs. The repository is built. Each case is one
// element that gets the class of the compiler, then the class of the plain CSS.
// Nothing else changes between the two, so each computed value must be equal.
// The engine must also keep each rule and each declaration: what it drops, it
// drops on both sides, and the values would be equal. Each case is also read
// without its own rule, and something must show that loss: a value, or the text
// of a condition that does not hold in the page, or of a declaration that
// `getComputedStyle` has no value for. The text of each condition is compared
// too, also of one that holds: another one that holds as well gives each value.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { REFUSED, engineCases } from './engine-cases.mjs';
import { ENGINES, launchEngine } from './engines.mjs';

const NO_FORCED_COLORS = {
  cases: /^forced-color-adjust: /,
  why: 'WebKit has no forced colors, so there is nothing to adjust: the catalog of targets says so',
};
// What an engine of the list lacks: the browser that has its name does not lack
// it, or does not need it. An entry that no case needs is a problem.
const PORT = {
  webkit: [NO_FORCED_COLORS],
  'webkit-floor': [
    NO_FORCED_COLORS,
    {
      cases: /^overscroll-behavior: /,
      why: 'the Linux build of WebKit 18.2 has it off; Safari has it from 16',
    },
  ],
};

// How many cases each profile has, and how many its targets take. Each of these
// can fail. Change a number with the property or the value that changes it.
const COUNT = {
  'pandamstyle:default@1': [1729, 1535],
  'pandamstyle:electron@1': [1735, 1711],
};

const PSEUDO = /::([a-z-]+)$/;

// Elements that have, together, the states of the selectors.
const BANK = `
<div class="b" id="plain">text<i>child</i></div>
<div class="b" data-on="yes">on</div>
<div class="b" data-on="yes" lang="fr">fr</div>
<div class="b" lang="de"></div>
<div class="b"><input type="checkbox" checked></div>
<p class="b">first <b>line</b></p><p class="b">second</p>
<section dir="rtl"><div class="b">rtl</div></section>
<ul><li class="b">one</li><li class="b" data-on>two</li><li class="b" data-on>three</li><li class="b">four</li></ul>
<a class="b" href="#target">link</a><span class="b" id="target">target</span>
<form><input class="b" type="checkbox" checked><input class="b" type="checkbox" id="mixed"><input class="b" type="radio" checked>
<input class="b" required placeholder="empty"><input class="b" type="email" value="wrong"><input class="b" type="number" min="1" max="3" value="2"><input class="b" type="number" min="1" max="3" value="9">
<input class="b" disabled><input class="b" readonly value="fixed"><input class="b" type="file"><button class="b">submit</button></form>
<details class="b" open><summary>open</summary>text</details>
<dialog class="b" id="dialog">dialog</dialog><div class="b" id="popover" popover="manual">popover</div>
<div><span class="b">only</span></div>
<input class="b" id="focused"><button class="b" id="pressed">pressed</button>`;

// One element in each direction and writing mode, in a container.
const TARGETS = ['ltr', 'rtl']
  .flatMap((dir) =>
    ['horizontal-tb', 'vertical-rl'].map(
      (mode) =>
        `<div dir="${dir}" class="around" style="writing-mode: ${mode}"><div class="t">text<i>child</i></div></div>`,
    ),
  )
  .join('');

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>cases</title>
<style>:root { color-scheme: light dark } .around { container: box / inline-size; --on: yes; width: 300px; height: 200px; font-size: 15px }</style>
<body>${TARGETS}<main class="around" id="bank">${BANK}</main></body></html>`;

/** Runs in the page. */
const COMPARE = ([cases, states]) => {
  // The names that the plain CSS of the case declares.
  let declared;
  const read = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    // Of a shorthand each longhand is in the list, and a variable is not. Nor is
    // `page` in Chromium, so what the case declares is read by its name too.
    return [...style, ...declared].map((name) => [
      name,
      style.getPropertyValue(name),
    ]);
  };
  const leaves = (rules) =>
    [...rules].flatMap((rule) =>
      rule.style ? [rule] : rule.cssRules ? leaves(rule.cssRules) : [],
    );
  // What each block of the text declares, against the rules of the engine.
  const dropped = (sheet, text) => {
    const blocks = [
      ...text.replace(/"[^"]*"/g, '""').matchAll(/\{([^{}]*)\}/g),
    ].map(([, body]) =>
      body
        .split(';')
        .map((one) => one.split(':')[0].trim())
        .filter(Boolean),
    );
    const rules = leaves(sheet.cssRules);
    if (rules.length !== blocks.length)
      return [`${blocks.length - rules.length} of ${blocks.length} rules`];
    return blocks.flatMap((names, at) =>
      // One name of a pair is enough: `-webkit-` and the property itself.
      names.filter((name) =>
        [name, name.startsWith('-') ? name.slice(8) : `-webkit-${name}`].every(
          (one) =>
            !names.includes(one) ||
            rules[at].style.getPropertyValue(one) === '',
        ),
      ),
    );
  };
  // What the rule of a case asks for, without the classes: the last of the sheet.
  const conditionOf = (sheet) => {
    let rule = leaves(sheet.cssRules).at(-1);
    const texts = [
      rule?.selectorText.replaceAll(':not(#\\#)', '').replace(/\.[\w-]+/g, ''),
    ];
    while ((rule = rule?.parentRule))
      texts.push(rule.conditionText ?? rule.cssText.split('{')[0]);
    return texts.join(' in ');
  };
  // What the rule of a case declares, of the names that `getComputedStyle` has no
  // value for: WebKit does not give `page`.
  const unreadOf = (sheet) => {
    const values = getComputedStyle(targets[0]);
    const style = leaves(sheet.cssRules).at(-1)?.style;
    return [...declared]
      .filter((name) => values.getPropertyValue(name) === '')
      .map((name) => `${name}: ${style?.getPropertyValue(name) ?? ''}`)
      .join('; ');
  };
  const sheets = ['without', 'ours', 'plain'].map(() => {
    const style = document.createElement('style');
    document.head.append(style);
    return style;
  });
  const targets = [...document.querySelectorAll('.t')];
  const bank = [...document.querySelectorAll('.b')];
  const readAs = (element, pseudo, name) => {
    const own = element.className;
    // Without a class between the two: in a popover, WebKit 18.2 gives no
    // values of `::first-letter` when one rule for it replaces another.
    if (pseudo) void getComputedStyle(element, pseudo).color;
    element.className = `${own} without ${name}`;
    const values = read(element, pseudo);
    element.className = own;
    return values;
  };
  const isSame = (one, other) =>
    one.length === other.length &&
    one.every(([, value], at) => value === other[at][1]);
  const found = cases.map(
    ({
      className,
      css,
      lost,
      plain,
      compiled,
      pseudo,
      selector,
      media,
      condition,
      without,
    }) => {
      const elements = selector ? bank : targets;
      const [base, ours, theirs] = sheets;
      const textOf = condition ? conditionOf : unreadOf;
      ours.textContent = lost;
      theirs.textContent = compiled;
      declared = new Set(
        leaves(theirs.sheet.cssRules).flatMap((rule) => [...rule.style]),
      );
      const lostText = textOf(ours.sheet);
      const wanted = textOf(theirs.sheet);
      theirs.textContent = plain;
      // The first value that the element can have before, and that shows the loss.
      const isSeen = without.some((declaration) => {
        base.textContent = `.without { ${declaration} }`;
        return elements.some(
          (element) =>
            !isSame(
              readAs(element, pseudo, className),
              readAs(element, pseudo, 'plain-css'),
            ),
        );
      });
      if (!isSeen) base.textContent = `.without { ${without[0]} }`;
      ours.textContent = css;
      const text = textOf(ours.sheet);
      const result = {
        dropped: dropped(ours.sheet, css),
        droppedPlain: dropped(theirs.sheet, plain),
        // The values cannot tell one condition from another (#624), nor show what
        // the engine gives no value for. So the text of the rule does.
        text:
          (condition || !isSeen) && text !== wanted
            ? `${text}, not ${wanted}`
            : null,
        seen: isSeen || lostText !== wanted,
        // Neither the query nor its negation: the engine does not know it.
        unknown:
          media != null &&
          !matchMedia(media).matches &&
          !matchMedia(`not all and ${media}`).matches,
        different: [],
        compared: 0,
      };
      for (const element of elements) {
        const [own, expected] = [className, 'plain-css'].map((name) =>
          readAs(element, pseudo, name),
        );
        result.compared += expected.length;
        if (own.length !== expected.length)
          result.different.push(`${own.length} and ${expected.length} values`);
        expected.forEach(([name, value], at) => {
          if (value !== own[at]?.[1] && result.different.length < 4)
            result.different.push(
              `${element.localName}${element.id && `#${element.id}`} ${name}: ${own[at]?.[1]}, plain ${value} (${states})`,
            );
        });
      }
      return result;
    },
  );
  // The next part has its own.
  sheets.forEach((style) => style.remove());
  return found;
};

async function compareCases(engine, cases) {
  const jobs = cases.map((one) => ({
    className: one.className,
    css: one.css,
    lost: one.lost,
    without: one.without,
    plain: one.plain('plain-css'),
    compiled: (one.compiled ?? one.plain)('plain-css'),
    pseudo: PSEUDO.exec(one.id)?.[0] ?? null,
    selector: /^[:[]/.test(one.id),
    condition: /^[:[@]/.test(one.id),
    media: /^@media (\([a-z-]+: [a-z0-9-]+\))$/.exec(one.id)?.[1] ?? null,
  }));
  const results = cases.map(({ id, admitted }) => ({
    id,
    admitted,
    dropped: [],
    droppedPlain: [],
    unknown: false,
    different: [],
    compared: 0,
    text: null,
    seen: false,
  }));
  // The two schemes have a page each, at the same time.
  const inScheme = async (scheme) => {
    const page = await engine.newPage({ javaScript: true });
    try {
      await page.setContent(PAGE);
      await engine.colorScheme(page, scheme);
      await page.evaluate(() => {
        document.querySelector('#mixed').indeterminate = true;
        document.querySelector('#dialog').show();
        document.querySelector('#popover').showPopover?.();
        location.hash = 'target';
        document.querySelector('#focused').focus();
      });
      await page.hover('#pressed');
      await page.mouse.down();
      const all = [];
      // The page stays free between two parts.
      for (let from = 0; from < jobs.length; from += 150)
        all.push(
          ...(await page.evaluate(COMPARE, [
            jobs.slice(from, from + 150),
            scheme,
          ])),
        );
      return all;
    } finally {
      await page.close();
    }
  };
  for (const all of await Promise.all(['light', 'dark'].map(inScheme)))
    all.forEach((found, at) => {
      const result = results[at];
      for (const name of ['dropped', 'droppedPlain', 'unknown'])
        result[name] = found[name];
      result.different.push(...found.different);
      result.compared += found.compared;
      result.text ??= found.text;
      result.seen ||= found.seen;
    });
  return results;
}

/** What is wrong in the results, without what `PORT` explains. */
function engineProblems(results, port) {
  const used = new Set();
  const problems = results.flatMap(
    ({
      id,
      admitted,
      dropped,
      droppedPlain,
      unknown,
      different,
      text,
      seen,
    }) => {
      const lost = [
        ...new Set([...dropped, ...droppedPlain]),
        ...(unknown ? ['the condition'] : []),
      ];
      const known = port.find(({ cases }) => cases.test(id));
      if (known && lost.length > 0) used.add(known);
      return [
        ...different.map((one) => `${id}: ${one}`),
        ...(text ? [`${id}: the rule is ${text}`] : []),
        ...(admitted && !known && lost.length === 0 && !seen
          ? [`${id}: nothing shows the loss of its rule`]
          : []),
        ...(admitted && !known
          ? lost.map((name) => `${id}: the engine does not know ${name}`)
          : []),
      ];
    },
  );
  return [
    ...problems,
    ...port
      .filter((entry) => !used.has(entry))
      .map(({ cases }) => `no case needs the entry ${cases}`),
  ];
}

const replaced = (one, from, to) => {
  const css = one.css.replace(from, to);
  assert.notEqual(css, one.css, `${one.id}: no ${from} to replace`);
  return { ...one, css };
};

// A case that is right, each time with another fault that must be seen. It is
// `spacing px`, or the one that `find` gives.
const FAULTS = {
  'a value that is not the requested one': (one) => ({
    ...one,
    css: one.css.replace(/margin-top:[^;}]+/, 'margin-top:1px'),
  }),
  'a declaration that the engine drops': (one) => ({
    ...one,
    css: one.css.replace('margin-top', 'margin-nonsense'),
  }),
  'a declaration that the engine drops on both sides': (one) => ({
    ...one,
    css: one.css.replace('margin-top', 'margin-nonsense'),
    plain: (name) => `.${name} { margin-nonsense: 2.5px }`,
  }),
  'a selector that the engine does not know': (one) => ({
    ...one,
    css: `${one.css} .${one.className}:nonsense { color: red }`,
    plain: (name) => `${one.plain(name)} .${name}:nonsense { color: red }`,
  }),
  'a condition that the engine does not know': (one) => ({
    ...one,
    id: '@media (nonsense: none)',
  }),
  'an initial value that is lost': (_, find) => {
    const one = find('margin-top: 0');
    return { ...one, css: one.lost };
  },
  'a condition that does not hold, and is lost': (_, find) => {
    const one = find('@media print');
    return { ...one, css: one.lost };
  },
  'a width that holds in the page too': (_, find) =>
    replaced(
      find('@media (width >= 480px)'),
      '(width >= 480px)',
      '(width >= 1px)',
    ),
  'a container that holds in the page too': (_, find) =>
    replaced(
      find('@container (min-width: 100px)'),
      '(min-width: 100px)',
      '(min-width: 1px)',
    ),
  'a support that holds in the page too': (_, find) =>
    replaced(find('@supports (display: grid)'), ': grid', ': block'),
  'a selector that takes the same elements': (_, find) =>
    replaced(find('[data-on^="y"]'), '^="y"', '^="ye"'),
  'a value that WebKit does not give, and is lost': (_, find) => {
    const one = find('page: cover');
    return { ...one, css: one.lost };
  },
  'a case that cannot fail': (_, find) => ({
    ...find('margin-top: 0'),
    without: [''],
  }),
};

export async function qualifyEngine(engine) {
  const { profile = 'pandamstyle:default@1' } = ENGINES[engine.name];
  const { cases, refused, notAdmitted } = engineCases(profile);
  const admitted = cases.filter((one) => one.admitted).length;
  const results = await compareCases(engine, cases);
  const port = PORT[engine.name] ?? [];
  const problems = engineProblems(results, port);
  const refusedNow = refused.map(({ id }) => id);
  if (refusedNow.join() !== REFUSED.join())
    problems.push(`the compiler refuses ${refusedNow.join(', ')}`);
  if ([cases.length, admitted].join() !== COUNT[profile].join())
    problems.push(
      `${cases.length} cases, ${admitted} admitted: not ${COUNT[profile].join(' and ')}`,
    );
  const find = (wanted) => cases.find(({ id }) => id === wanted);
  const faults = Object.entries(FAULTS);
  const broken = await compareCases(
    engine,
    faults.map(([, change]) => change(find('spacing px'), find)),
  );
  faults.forEach(([name], at) => {
    if (engineProblems([broken[at]], []).length === 0)
      problems.push(`no check sees ${name}`);
  });
  const lacks = ({ droppedPlain, unknown }) =>
    unknown || droppedPlain.length > 0;
  return {
    engine: engine.name,
    version: engine.version,
    chromium: engine.chromium,
    cases: cases.length,
    admitted,
    seen: results.filter((one) => one.admitted && one.seen).length,
    values: results.reduce((sum, { compared }) => sum + compared, 0),
    faults: faults.length,
    // The default targets refuse these, or `PORT` has the reason.
    lacks: results.filter(lacks).map(({ id }) => id),
    port: port.map(({ cases: of, why }) => `${of.source} ${why}`),
    refused,
    notAdmitted: Object.fromEntries(notAdmitted),
    problems,
  };
}

async function main() {
  const [output, name] = process.argv.slice(2);
  assert.ok(output && name, 'usage: <report.json> <engine>');
  const started = performance.now();
  const engine = await launchEngine(name);
  let report;
  try {
    report = await qualifyEngine(engine);
  } finally {
    await engine.close();
  }
  report.ms = Math.round(performance.now() - started);
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `${name} ${report.version}: ${report.cases} cases, ${report.admitted} that its targets take, ` +
      `${report.values} values, ${report.lacks.length} refused by the engine, ` +
      `${report.problems.length} problems, ${report.ms} ms`,
  );
  assert.deepEqual(report.problems.slice(0, 40), []);
}

if (process.argv[1] === import.meta.filename)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
