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
// drops on both sides, and the values would be equal.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { engineCases } from './engine-cases.mjs';
import { launchEngine } from './engines.mjs';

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
<dialog class="b" id="dialog">dialog</dialog><div class="b" id="popover" popover>popover</div>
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
  const read = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    // Of a shorthand each longhand is in the list, and a variable is not.
    return [...style].map((name) => [name, style.getPropertyValue(name)]);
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
      names.filter((name) => rules[at].style.getPropertyValue(name) === ''),
    );
  };
  const sheets = ['ours', 'plain'].map(() => {
    const style = document.createElement('style');
    document.head.append(style);
    return style;
  });
  const targets = [...document.querySelectorAll('.t')];
  const bank = [...document.querySelectorAll('.b')];
  return cases.map(({ className, css, plain, pseudo, selector, media }) => {
    [css, plain].forEach((text, at) => {
      sheets[at].textContent = text;
    });
    const found = {
      dropped: dropped(sheets[0].sheet, css),
      droppedPlain: dropped(sheets[1].sheet, plain),
      // Neither the query nor its negation: the engine does not know it.
      unknown:
        media != null &&
        !matchMedia(media).matches &&
        !matchMedia(`not all and ${media}`).matches,
      different: [],
      compared: 0,
      changed: false,
    };
    for (const element of selector ? bank : targets) {
      const own = element.className;
      const values = ['', className, 'plain-css'].map((name) => {
        element.className = `${own} ${name}`;
        return read(element, pseudo);
      });
      element.className = own;
      const [none, ours, theirs] = values;
      found.compared += theirs.length;
      if (ours.length !== theirs.length)
        found.different.push(`${ours.length} and ${theirs.length} values`);
      theirs.forEach(([name, value], at) => {
        if (value !== none[at]?.[1]) found.changed = true;
        if (value !== ours[at]?.[1] && found.different.length < 4)
          found.different.push(
            `${element.localName}${element.id && `#${element.id}`} ${name}: ${ours[at]?.[1]}, plain ${value} (${states})`,
          );
      });
    }
    return found;
  });
};

async function compareCases(engine, cases) {
  const jobs = cases.map(({ id, className, css, plain }) => ({
    className,
    css,
    plain: plain('plain-css'),
    pseudo: PSEUDO.exec(id)?.[0] ?? null,
    selector: /^[:[]/.test(id),
    media: /^@media (\([a-z-]+: [a-z0-9-]+\))$/.exec(id)?.[1] ?? null,
  }));
  const results = cases.map(({ id, admitted }) => ({
    id,
    admitted,
    dropped: [],
    droppedPlain: [],
    unknown: false,
    different: [],
    compared: 0,
    changed: false,
  }));
  const page = await engine.newPage({ javaScript: true });
  try {
    await page.setContent(PAGE);
    for (const scheme of ['light', 'dark']) {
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
      // The page stays free between two parts.
      for (let from = 0; from < jobs.length; from += 150)
        (
          await page.evaluate(COMPARE, [jobs.slice(from, from + 150), scheme])
        ).forEach((found, at) => {
          const result = results[from + at];
          for (const name of ['dropped', 'droppedPlain', 'unknown'])
            result[name] = found[name];
          result.different.push(...found.different);
          result.compared += found.compared;
          result.changed ||= found.changed;
        });
      await page.mouse.up();
    }
  } finally {
    await page.close();
  }
  return results;
}

/** What is wrong in the results: by case, and what the catalog should know. */
export function engineProblems(results) {
  return results.flatMap(
    ({ id, admitted, dropped, droppedPlain, unknown, different }) => [
      ...different.map((one) => `${id}: ${one}`),
      // The compiler writes a prefix beside the property, for another engine.
      ...(admitted
        ? [
            ...dropped.filter((name) => !name.startsWith('-')),
            ...droppedPlain,
          ].map((name) => `${id}: the engine drops ${name}`)
        : []),
      ...(admitted && unknown ? [`${id}: the engine does not know it`] : []),
    ],
  );
}

export async function qualifyEngine(engine) {
  const { cases, refused, notAdmitted } = engineCases();
  const results = await compareCases(engine, cases);
  const lacks = ({ droppedPlain, unknown }) =>
    unknown || droppedPlain.length > 0;
  return {
    engine: engine.name,
    version: engine.version,
    chromium: engine.chromium,
    cases: cases.length,
    admitted: cases.filter(({ admitted }) => admitted).length,
    changed: results.filter(({ changed }) => changed).length,
    values: results.reduce((sum, { compared }) => sum + compared, 0),
    // Beyond the default targets: the catalog is right to refuse these here.
    lacks: results.filter(lacks).map(({ id }) => id),
    refusedByTheCompiler: refused,
    notAdmitted: Object.fromEntries(notAdmitted),
    problems: engineProblems(results),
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
    `${name} ${report.version}: ${report.cases} cases, ${report.admitted} of the default targets, ` +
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
