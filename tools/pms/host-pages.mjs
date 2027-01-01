/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-13.1 (#78): one small project, served by each announced host from the
// candidate archives, and the checks of its pages. The host qualifiers call
// `qualifyHostPages` with their own way to start, build and serve; there is one
// project and one set of checks for all of them.
//
// Each check gives a list of problems, by name. The last step of a production
// mode serves the same pages through a proxy that breaks one thing at a time,
// and the check of that thing must see it: a check that sees nothing fails.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { qualifyContracts } from './host-contracts.mjs';
import { cssIdentityProblems, hostCssIdentity } from './host-css-identity.mjs';
import {
  HOST_STYLES,
  countHostStyles,
  observeStyles,
} from './style-policy.mjs';

/** The public base path of every host. */
export const BASE = '/sub/app';

const INK = { light: 'rgb(17, 34, 51)', dark: 'rgb(221, 238, 255)' };
// Text of a chunk that only a click loads.
const DYNAMIC = 'dynamic chunk of the page';
// The rule of `Extra.jsx`, which an edit deletes.
const DELETED = '71px';
// The rule of `Orphan.jsx`, which nothing imports.
const ORPHAN = '73px';
const UNREAD = '#010203';

/** What `design/values.js` holds: a module that only the definition imports. */
export const VALUES = {
  first: { gap: '16px', active: ':hover' },
  second: { gap: '40px', active: ':focus' },
};
const values = ({ gap, active }) =>
  `export const gap = '${gap}';\nexport const active = '${active}';\n`;

const pageSource = (design, { text, extra, refused }) => `import {
  __pandamstyle, create, props, themes, token,
} from '../.pandamstyle/${design}';
import Client from './Client.jsx';
import Hydrated from './Hydrated.jsx';
${extra ? "import Extra from './Extra.jsx';\n" : ''}
const styles = create({
  panel: { display: 'flex', flexDirection: 'column', padding: token('spacing.gap') },
  text: {
    color: token('colors.ink'),
    marginInlineStart: { base: token('spacing.gap'), rtl: token('spacing.turned') },
    display: { base: 'block', active: 'flex' },${refused ? "\n    boxSizing: 'nonsense'," : ''}
  },
  brand: { color: token('colors.brand.accent'), backgroundColor: token('colors.paired') },
});
const kept = token('colors.kept');
export default function Page({ nav }) {
  return <main id="page" data-system={__pandamstyle.designSystem.registryDigest} {...props(styles.panel)}>
    <p id="server" {...props(styles.text)}>${text}</p>
    <section {...props(themes.night)}><p id="night" data-reads={kept} {...props(styles.text)}>theme</p></section>
    <p id="brand" {...props(styles.brand)}>package</p>
    ${extra ? '<Extra />' : ''}
    <Client />
    {nav}
    <Hydrated />
  </main>;
}
`;

/** The files that every host shares, below the root of the project. */
export function projectFiles(design) {
  const from = `'../.pandamstyle/${design}'`;
  return {
    'design/values.js': values(VALUES.first),
    // The definition is outside the source roots and takes a package.
    'design/system.js': `import { token } from '@pandamstyle/compiler/config';
import brand from '@acme/brand';
import { active, gap } from './values.js';
export default {
  systemId: 'host-pages@1',
  packages: { brand },
  conditions: { dark: '@media (prefers-color-scheme: dark)', rtl: ':dir(rtl)', active },
  tokens: {
    colors: {
      ink: { value: { default: '#112233', dark: '#ddeeff' } },
      kept: { value: '#445566' },
      // Light here: the page has no color-scheme.
      paired: { value: 'light-dark(#aabbcc, #332211)' },
      unread: { value: '${UNREAD}' },
    },
    spacing: { gap: { value: gap }, turned: { value: '24px' }, dynamic: { value: '23px' }, extra: { value: '${DELETED}' }, orphan: { value: '${ORPHAN}' }, lazy: { value: '29px' } },
  },
  themes: { night: { tokens: { colors: { ink: { value: '#ffeedd' } } } } },
  recipes: {
    button: {
      base: { color: token('colors.ink') },
      variants: { tone: { quiet: { paddingTop: token('spacing.gap') }, loud: { paddingTop: token('spacing.turned') } } },
      defaultVariants: { tone: 'quiet' },
    },
  },
};
`,
    'design/node_modules/@acme/brand/package.json':
      '{"name":"@acme/brand","version":"1.0.0","type":"module","exports":"./index.js"}\n',
    'design/node_modules/@acme/brand/index.js': `export default {
  format: 1,
  url: import.meta.url,
  tokens: { colors: { accent: { value: '#0055ff', visibility: 'public' } } },
};
`,
    'src/Page.jsx': pageSource(design, { text: 'first text', extra: true }),
    'src/Extra.jsx': `import { create, props, token } from ${from};
const styles = create({ extra: { paddingLeft: token('spacing.extra') } });
export default function Extra() { return <p id="extra" {...props(styles.extra)}>extra</p>; }
`,
    'src/Orphan.jsx': `import { create, token } from ${from};
export const styles = create({ orphan: { paddingRight: token('spacing.orphan') } });
`,
    'src/Client.jsx': `'use client';
import { useState } from 'react';
import { props, recipes } from ${from};
export default function Client() {
  const [tone, setTone] = useState('quiet');
  const [Dynamic, setDynamic] = useState(null);
  return <div>
    <button id="recipe" {...props(recipes.button({ tone }))} onClick={() => setTone('loud')}>{tone}</button>
    <button id="show-dynamic" onClick={async () => { const loaded = await import('./Dynamic.jsx'); setDynamic(() => loaded.default); }}>show</button>
    {Dynamic && <Dynamic />}
  </div>;
}
`,
    'src/Dynamic.jsx': `'use client';
import { create, props, token } from ${from};
const styles = create({ dynamic: { color: token('colors.ink'), marginTop: token('spacing.dynamic') } });
export default function Dynamic() { return <p id="dynamic" {...props(styles.dynamic)}>${DYNAMIC}</p>; }
`,
    'src/Lazy.jsx': `import { __pandamstyle, create, props, token } from ${from};
import Hydrated from './Hydrated.jsx';
const styles = create({ lazy: { color: token('colors.ink'), paddingTop: token('spacing.lazy') } });
export default function Lazy() {
  return <main id="page" data-system={__pandamstyle.designSystem.registryDigest}><p id="lazy" {...props(styles.lazy)}>lazy route</p><Hydrated /></main>;
}
`,
    // The digest of the module that the browser runs, written after hydration.
    'src/Hydrated.jsx': `'use client';
import { useEffect } from 'react';
import { __pandamstyle } from ${from};
export default function Hydrated() {
  useEffect(() => { document.documentElement.dataset.hydrated = __pandamstyle.designSystem.registryDigest; }, []);
  return null;
}
`,
  };
}

/** The edit of a page: another text, and with or without `Extra.jsx`. */
const editPage = (host, text, extra = false, refused = false) =>
  host.write('src/Page.jsx', pageSource(host.design, { text, extra, refused }));
const remove = (host, file) => fs.rmSync(path.join(host.root, file));

/** An answer that no later try changes. */
export class Stop extends Error {}

/**
 * The error for a page that is not a 200. In development Next reads a manifest of
 * its own while webpack writes it, and answers this request alone with a 500: the
 * next one has the whole file. Each other answer stays.
 */
export function refusedPage(status, url, text) {
  const isHalfWritten =
    status === 500 &&
    /"message":"Unexpected end of JSON input"/.test(text) &&
    /JSON\.parse[^"]*?\\n\s+at loadManifest \(/.test(text);
  return new (isHalfWritten ? Error : Stop)(
    `${status} ${url}: ${text.slice(0, 2000)}`,
  );
}

async function until(predicate, label, limit = 20000) {
  const end = performance.now() + limit;
  let last;
  while (performance.now() < end) {
    try {
      if (await predicate()) return;
      last = null;
    } catch (error) {
      if (error instanceof Stop) throw error;
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`Never seen: ${label}`, { cause: last });
}

// Runs in the page. Elements that a host adds beside the page are left out.
const READ = () => {
  const rows = {};
  // The properties that the stylesheet of the project sets, by element.
  const set = {};
  const rulesOf = (rules) =>
    [...rules].flatMap((rule) =>
      rule.selectorText == null ? rulesOf(rule.cssRules ?? []) : [rule],
    );
  const rules = [...document.styleSheets]
    .filter(({ href }) => href && new URL(href).origin === location.origin)
    .flatMap((sheet) => rulesOf(sheet.cssRules));
  const skipped =
    /^(SCRIPT|STYLE|LINK|TEMPLATE|NOSCRIPT|HEAD|NEXTJS-PORTAL|NEXT-ROUTE-ANNOUNCER)$/;
  const visit = (element, at) => {
    const style = getComputedStyle(element);
    rows[at] = Object.fromEntries(
      [...style].map((name) => [name, style.getPropertyValue(name)]),
    );
    set[at] = rules
      .filter(({ selectorText }) => element.matches(selectorText))
      .flatMap(({ style: own }) => [...own]);
    [...element.children]
      .filter((child) => !skipped.test(child.tagName))
      .forEach((child, index) =>
        visit(child, `${at}/${child.id || child.tagName}:${index}`),
      );
  };
  visit(document.documentElement, 'html');
  const page = document.querySelector('#page');
  return {
    rows,
    set,
    system: page?.dataset.system ?? null,
    hydrated: document.documentElement.dataset.hydrated ?? null,
    classes: [...document.querySelectorAll('[class]')].flatMap((node) => [
      ...node.classList,
    ]),
    text: document.querySelector('#server')?.textContent ?? null,
    sheets: [...document.styleSheets].map(({ href }) => href),
  };
};

// These run in the open page: its state, a value of the definition, and what the
// host shows over the page, which is in a tree of its own.
const OPEN_PAGE = {
  hydrated: () => document.documentElement.dataset.hydrated != null,
  padding: () =>
    getComputedStyle(document.querySelector('#page') ?? document.body)
      .paddingTop,
  refusal: () => {
    const textOf = (root) =>
      [...root.querySelectorAll('*')]
        .filter(({ shadowRoot }) => shadowRoot != null)
        .map(({ shadowRoot }) => shadowRoot.textContent + textOf(shadowRoot))
        .join('\n');
    return textOf(document);
  },
};

// Runs in the page: each variable that a matching rule or a kept constant
// reads, and whether the element has a value for it.
const VARIABLES = () => {
  const undeclared = new Set();
  const names = new Set();
  const rulesOf = (rules) =>
    [...rules].flatMap((rule) => {
      if (
        rule instanceof CSSMediaRule &&
        !matchMedia(rule.conditionText).matches
      )
        return [];
      return rule.selectorText == null
        ? rulesOf(rule.cssRules ?? [])
        : [[rule.selectorText, rule.style.cssText]];
    });
  // The rules of another origin cannot be read, and `policy` reports the sheet.
  const rules = [...document.styleSheets]
    .filter(({ href }) => !href || new URL(href).origin === location.origin)
    .flatMap((sheet) => rulesOf(sheet.cssRules));
  const scan = (element, text) => {
    for (const [, name] of text.matchAll(/var\(\s*(--[\w-]+)/g)) {
      names.add(name);
      if (getComputedStyle(element).getPropertyValue(name) === '')
        undeclared.add(name);
    }
  };
  for (const element of document.querySelectorAll('*')) {
    for (const [selector, text] of rules)
      if (element.matches(selector)) scan(element, text);
    if (element.dataset?.reads) scan(element, element.dataset.reads);
  }
  return { names: [...names], undeclared: [...undeclared] };
};

const RELOADS = 5;
// Chromium and Firefox say aborted, WebKit canceled or cancelled. Puppeteer has
// two more texts for a page that the other navigation took away.
const ABORTED =
  /abort|cancel|interrupted by another navigation|not attached to an active page|navigating frame was detached/i;

/** Whether the page loads a document from now on. */
const loadsAgain = (page, limit) =>
  new Promise((resolve) => {
    const end = (loaded) => {
      clearTimeout(timer);
      page.off('load', onLoad);
      resolve(loaded);
    };
    const onLoad = () => end(true);
    const timer = setTimeout(() => end(false), limit);
    page.on('load', onLoad);
  });

/**
 * A reload that a check asks for. After an edit the client of the host loads the
 * page by itself, and of two navigations at one moment the browser aborts one
 * (#602). Ours is asked again only when it was aborted and the page loads all
 * the same, which is the other navigation. Firefox can make no request for the
 * aborted one, so the requests do not tell. `options` are the ones of the page.
 */
export async function reload(page, { limit = 20000, ...options } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await page.reload(options);
    } catch (error) {
      // The rest of the message is the log of the call.
      const [text] = String(error?.message).split('\n');
      if (
        attempt === RELOADS ||
        !ABORTED.test(text) ||
        !(await loadsAgain(page, limit))
      )
        throw error;
    }
  }
}

/** Opens a page and keeps each answer that it got. */
async function open(browser, url, { javaScript = true } = {}) {
  const page = await browser.newPage({ javaScript });
  const answers = [];
  const errors = [];
  const reads = [];
  // Its documents, and what the client of the host said: why it loaded again.
  const loads = [];
  const said = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) loads.push(frame.url());
  });
  const styles = await observeStyles({
    page,
    beforeScripts: browser.beforeScripts,
  });
  page.on('console', (message) => {
    said.push(message.text().slice(0, 300));
    // A refusal of the policy has its own check, whatever its level.
    if (!styles.refuses(message.text()) && message.type() === 'error')
      errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error?.message ?? error)));
  page.on('response', (response) => {
    const answer = {
      url: response.url(),
      status: response.status(),
      type: response.request().resourceType(),
      body: '',
    };
    answers.push(answer);
    if (['document', 'stylesheet', 'script'].includes(answer.type))
      reads.push(
        (response.body?.() ?? response.buffer()).then(
          (bytes) => {
            answer.body = bytes.toString('utf8');
          },
          // A redirect, or a page that closed: it has no body.
          () => {},
        ),
      );
  });
  const first = await page.goto(url, { waitUntil: 'load', timeout: 20000 });
  if (first.status() !== 200) {
    const error = refusedPage(first.status(), url, await first.text());
    await page.close();
    throw error;
  }
  return {
    page,
    answers,
    errors,
    styles,
    /** The failure of a step, with the reason when the page was loaded again. */
    explain: (error) =>
      loads.length < 2
        ? error
        : new Error(
            `${error.message}\nThe page was loaded ${loads.length} times. Its console:\n${said.join('\n')}`,
            { cause: error },
          ),
    async settle() {
      await Promise.all(reads);
    },
  };
}

/** Waits for hydration. A page that has an error gets a short time only. */
async function waitHydrated({ page, answers, errors }) {
  let failedAt = null;
  const refused = () => answers.filter(({ status }) => status >= 400);
  const why = () =>
    JSON.stringify([
      ...errors,
      ...refused().map(({ url, status }) => `${status} ${url}`),
    ]);
  await until(
    async () => {
      if (await page.evaluate(OPEN_PAGE.hydrated)) return true;
      if (errors.length + refused().length > 0) failedAt ??= performance.now();
      if (failedAt != null && performance.now() - failedAt > 5000)
        throw new Stop(`The page is not hydrated: ${why()}`);
      return false;
    },
    'the page is hydrated',
    20000,
  );
}

const differences = (served, hydrated) => {
  const problems = [];
  for (const at of new Set([
    ...Object.keys(served),
    ...Object.keys(hydrated),
  ])) {
    if (served[at] == null || hydrated[at] == null) {
      problems.push(
        `${at} is only in the ${served[at] ? 'served' : 'hydrated'} page`,
      );
      continue;
    }
    for (const name of new Set([
      ...Object.keys(served[at]),
      ...Object.keys(hydrated[at]),
    ]))
      if (served[at][name] !== hydrated[at][name])
        problems.push(
          `${at} ${name}: served ${served[at][name]}, hydrated ${hydrated[at][name]}`,
        );
  }
  return problems;
};

/** The computed values of one element, whatever the host puts around it. */
const rowOf = (rows, id) =>
  Object.entries(rows).find(([at]) =>
    at.split('/').at(-1).startsWith(`${id}:`),
  )?.[1];

/**
 * What the minifier of Turbopack writes in a shorter way, in the long form on
 * both sides: `#123` for `#112233`, and no space after a comma.
 */
const oneForm = (css) =>
  css
    .replace(
      /#([0-9a-f]{3,4})(?![\w-])/gi,
      (_, digits) => `#${[...digits].map((digit) => digit + digit).join('')}`,
    )
    .replace(/,\s+/g, ',');

/** What the page must show: the same without and with a style would be equal too. */
const expectedStyles = (route, { gap }) =>
  route === '/lazy'
    ? { lazy: { color: INK.light, 'padding-top': '29px' } }
    : {
        page: { display: 'flex', 'padding-top': gap },
        server: { color: INK.light, 'margin-left': gap },
        night: { color: 'rgb(255, 238, 221)' },
        brand: {
          color: 'rgb(0, 85, 255)',
          'background-color': 'rgb(170, 187, 204)',
        },
        recipe: { color: INK.light, 'padding-top': gap },
      };

/**
 * A reading of a page that the host may load again after an edit: with several
 * environments the Rsbuild adapter does so for a page opened within five seconds
 * (#604). A reading of two documents says nothing, and the second one can abort
 * the first load. Such a reading is taken again until `limit`. The last one
 * counts, whatever it says. `read` gets the function that tells how many
 * documents its page got.
 */
export async function readOneDocument(read, limit = 20000) {
  const end = performance.now() + limit;
  for (;;) {
    let documents = () => 1;
    const [{ value, reason }] = await Promise.allSettled([
      read((count) => (documents = count)),
    ]);
    const [text] = String(reason?.message).split('\n');
    const isMixed = documents() > 1 || (reason != null && ABORTED.test(text));
    if (!isMixed || performance.now() > end) {
      if (reason) throw reason;
      return value;
    }
  }
}

/**
 * One route, without and with JavaScript. The problems are by check:
 * `firstPage`, `console`, `identity`, `variables`, `basePath`, `classes`,
 * `policy`. `hostStyles` are those of the host itself.
 */
export async function inspectPage({
  browser,
  origin,
  route,
  expected,
  canonical,
  hostStyles,
  onDocuments = () => {},
}) {
  const url = origin + BASE + (route === '/' ? '' : route);
  const problems = {};
  const plain = await open(browser, url, { javaScript: false });
  const served = await plain.page.evaluate(READ);
  await plain.settle();
  problems.policy = (await plain.styles.served()).map(
    (one) => `without JavaScript: ${one}`,
  );
  await plain.page.close();
  const live = await open(browser, url);
  // A redirect is an answer for a document too, and no document.
  onDocuments(
    () =>
      live.answers.filter(
        ({ type, status }) =>
          type === 'document' && (status < 300 || status === 304),
      ).length,
  );
  try {
    await waitHydrated(live);
    const hydrated = await live.page.evaluate(READ);
    await live.settle();
    problems.firstPage = differences(served.rows, hydrated.rows);
    for (const [id, styles] of Object.entries(expectedStyles(route, expected)))
      for (const [name, value] of Object.entries(styles)) {
        const seen = rowOf(served.rows, id)?.[name];
        if (seen !== value)
          problems.firstPage.push(`#${id} ${name}: ${seen}, expected ${value}`);
      }
    problems.console = [...plain.errors, ...live.errors];

    // The module: what the server ran, what the browser runs, what is published.
    // The stylesheet: what each page loaded, against the published file.
    const set = canonical();
    const { registryDigest } = JSON.parse(set.artifacts);
    problems.identity = Object.entries({
      'the module of the server': served.system,
      'the module of the browser': hydrated.hydrated,
      'the rendered module of the browser': hydrated.system,
    })
      .filter(([, digest]) => digest !== registryDigest)
      .map(
        ([name, digest]) => `${name}: ${digest}, published ${registryDigest}`,
      );
    // Those that the document uses: a development client replaces its link.
    const sheets = [
      [plain, served],
      [live, hydrated],
    ].map(([{ answers }, { sheets: used }]) =>
      used.flatMap((href) =>
        answers
          .filter(({ url: file, status }) => file === href && status === 200)
          .slice(-1)
          .map(({ body }) => ({
            file: href.replace(origin, ''),
            content: body,
          })),
      ),
    );
    const identities = sheets.map((assets, index) => {
      const compare = (text) =>
        hostCssIdentity({
          host: 'page',
          mode: index === 0 ? 'served' : 'hydrated',
          canonical: text(set.css),
          assets: assets.map(({ file, content }) => ({
            file,
            content: text(content),
          })),
        });
      const exact = compare((css) => css);
      return cssIdentityProblems(exact).length > 0 ? compare(oneForm) : exact;
    });
    problems.identity.push(...identities.flatMap(cssIdentityProblems));

    const css = sheets[1].map(({ content }) => content).join('\n');
    const known = new Set(
      [...css.matchAll(/\.([\w-]+)/g)].map(([, name]) => name),
    );
    problems.classes = [...new Set([...served.classes, ...hydrated.classes])]
      .filter((name) => !known.has(name))
      .map((name) => `class ${name} has no rule`);

    problems.basePath = [...plain.answers, ...live.answers]
      .filter(({ url: file }) => file.startsWith(origin))
      // Firefox tells of the socket of a development client, which has no file.
      .filter(({ status }) => status !== 101)
      .filter(
        ({ url: file, status }) =>
          status >= 400 || !new URL(file).pathname.startsWith(BASE),
      )
      .map(({ url: file, status }) => `${status} ${file.slice(origin.length)}`);

    // #76: the selection of the stylesheet, in each state that reads another one.
    problems.variables = css.includes(UNREAD)
      ? ['the variable of a token that nothing reads is declared']
      : [];
    const read = new Set();
    for (const scheme of ['light', 'dark'])
      for (const dir of ['ltr', 'rtl']) {
        await browser.colorScheme(live.page, scheme);
        await live.page.evaluate((value) => {
          document.documentElement.dir = value;
        }, dir);
        const state = await live.page.evaluate(VARIABLES);
        for (const name of state.names) read.add(name);
        problems.variables.push(
          ...state.undeclared.map((name) => `${scheme} ${dir}: ${name}`),
        );
        if (route !== '/') continue;
        const { rows } = await live.page.evaluate(READ);
        const server = rowOf(rows, 'server');
        const start = dir === 'rtl' ? 'margin-right' : 'margin-left';
        const want = [INK[scheme], dir === 'rtl' ? '24px' : expected.gap];
        if (server.color !== want[0] || server[start] !== want[1])
          problems.variables.push(
            `${scheme} ${dir}: ${server.color} ${server[start]}, expected ${want}`,
          );
      }
    if (read.size === 0) problems.variables.push('the page reads no variable');
    problems.policy.push(...(await live.styles.problems(until, hostStyles)));
    return {
      route,
      problems,
      served,
      css,
      html: plain.answers.find(({ type }) => type === 'document').body,
      scripts: live.answers.filter(({ type }) => type === 'script'),
      identity: {
        registryDigest,
        css: identities.map(({ keeps }) => keeps),
      },
      variables: read.size,
      heard: live.styles.heard,
      elements: Object.keys(served.rows).length,
    };
  } catch (error) {
    throw live.explain(error);
  } finally {
    await live.page.close();
  }
}

/**
 * The computed values that the stylesheet sets, against those of the first
 * engine. The rest is the matter of each engine: its fonts, and its controls.
 */
export const engineDifferences = (first, other) =>
  Object.entries(first.rows).flatMap(([at, row]) =>
    other.rows[at] == null
      ? [`${at} is not in the page`]
      : [...new Set(first.set[at])]
          .filter((name) => row[name] !== other.rows[at][name])
          .map(
            (name) =>
              `${at} ${name}: ${other.rows[at][name]}, expected ${row[name]}`,
          ),
  );

const assertClean = (name, { route, problems }) => {
  const found = Object.entries(problems).filter(([, list]) => list.length > 0);
  assert.deepEqual(
    Object.fromEntries(found.map(([check, list]) => [check, list.slice(0, 8)])),
    {},
    `${name} ${route}`,
  );
};

/** A click loads the chunk of a dynamic import, then the lazy route. */
async function followLinks({ browser, origin, hostStyles }) {
  const live = await open(browser, origin + BASE);
  const { page, answers, errors, settle } = live;
  try {
    await waitHydrated(live);
    await settle();
    const chunk = () =>
      answers.some(
        ({ body, type }) => type === 'script' && body.includes(DYNAMIC),
      );
    assert.equal(chunk(), false, 'the first page loads the dynamic chunk');
    const style = (selector, name) =>
      page.evaluate(
        ([target, property]) => {
          const element = document.querySelector(target);
          return (
            element && getComputedStyle(element).getPropertyValue(property)
          );
        },
        [selector, name],
      );
    await page.click('#show-dynamic');
    await until(
      async () => (await style('#dynamic', 'margin-top')) === '23px',
      'the styles of the dynamic component',
    );
    await settle();
    assert.equal(
      chunk(),
      true,
      'the dynamic component has no chunk of its own',
    );
    await page.click('#recipe');
    await until(
      async () => (await style('#recipe', 'padding-top')) === '24px',
      'the selection of the recipe',
    );
    await page.click('#to-lazy');
    await until(
      async () => (await style('#lazy', 'padding-top')) === '29px',
      'the styles of the lazy route',
    );
    assert.equal(await style('#lazy', 'color'), INK.light);
    await settle();
    assert.deepEqual(errors, []);
    assert.deepEqual(await live.styles.problems(until, hostStyles), []);
    assert.deepEqual(
      answers
        .filter(({ url }) => url.startsWith(origin))
        .filter(({ status }) => status !== 101)
        .filter(
          ({ url, status }) =>
            status >= 400 || !new URL(url).pathname.startsWith(BASE),
        )
        .map(({ url }) => url),
      [],
    );
    return live.styles.heard;
  } finally {
    await page.close();
  }
}

const POLICY_HEADER = 'content-security-policy';

/** Runs in the page: whether the host shows an error in it, or in its place. */
const SHOWS_ERROR = () =>
  document.readyState === 'complete' &&
  (document.scripts.length === 0 ||
    document.querySelector(
      'vite-error-overlay, rsbuild-error-overlay, nextjs-portal',
    ) != null);

/**
 * An edit that the compiler refuses, a page that loads during it, the
 * correction, then a reload. It tells whether the page had to be loaded by hand.
 */
async function refuseAndCorrect({ host, live, origin, shows }) {
  const { page, errors } = live;
  const status = () => fetch(origin + BASE).then((answer) => answer.status);
  const before = errors.length;
  editPage(host, 'refused text', true, true);
  // An answer 500, or the last good page and the refusal in its console.
  await until(
    async () =>
      errors.slice(before).some((text) => text.includes('PMS_')) ||
      (await status()) >= 500,
    'the refusal of the edit',
  );
  // The watcher of Vite tells one of two changes that a file has within 50 ms,
  // with or without PandamStyle, so the second one comes after that.
  const { mtimeMs } = fs.statSync(path.join(host.root, 'src/Page.jsx'));
  await until(() => Date.now() - mtimeMs > 200, 'an older save');
  await reload(page);
  await until(() => page.evaluate(SHOWS_ERROR), 'the error of the host');
  editPage(host, 'corrected text', true);
  await until(async () => (await status()) === 200, 'the corrected page');
  // A bare answer 500 has no client that could load the page again.
  let byHand = false;
  await until(async () => {
    if (await page.evaluate(() => document.scripts.length > 0)) return true;
    byHand = true;
    await page.goto(origin + BASE);
    return false;
  }, 'a page of the host');
  const right = () =>
    until(async () => {
      const { rows } = await page.evaluate(READ);
      const { color, 'margin-left': margin } = rowOf(rows, 'server') ?? {};
      return color === INK.light && margin === VALUES.second.gap;
    }, 'the styles of the corrected page');
  await shows('corrected text');
  await right();
  await reload(page);
  await waitHydrated(live);
  await shows('corrected text');
  await right();
  return byHand;
}

/** The same site with one answer changed. */
async function proxy(origin, change) {
  const server = http.createServer(async (request, response) => {
    try {
      const answer = await fetch(origin + request.url, {
        headers: { accept: request.headers.accept ?? '*/*' },
      });
      const type = answer.headers.get('content-type') ?? '';
      const bytes = Buffer.from(await answer.arrayBuffer());
      const kind = /text\/html/.test(type)
        ? 'html'
        : /text\/css/.test(type)
          ? 'css'
          : null;
      const policy = change('policy', answer.headers.get(POLICY_HEADER) ?? '');
      response.writeHead(answer.status, {
        'content-type': type,
        ...(policy === '' ? {} : { [POLICY_HEADER]: policy }),
      });
      response.end(kind ? change(kind, bytes.toString('utf8')) : bytes);
    } catch (error) {
      response.writeHead(502);
      response.end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    stop: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

const withHead = (html, added) => html.replace('</head>', `${added}</head>`);
const LINK = /<link[^>]*rel="stylesheet"[^>]*>/g;

/** Each fault, the check that must see it, and maybe a change of the observer. */
const faults = ({ registryDigest, staleCss }) => [
  [
    'a stylesheet link removed',
    'firstPage',
    (kind, text) => (kind === 'html' ? text.replace(LINK, '') : text),
  ],
  [
    'a stale stylesheet',
    'identity',
    (kind, text) => (kind === 'css' ? staleCss : text),
  ],
  [
    'a wrong base path',
    'basePath',
    (kind, text) =>
      kind === 'html'
        ? text.replace(LINK, (link) => link.replace(BASE, '/sub/other'))
        : text,
  ],
  [
    'a variable not declared',
    'variables',
    (kind, text) => {
      if (kind !== 'css') return text;
      const [, name] = text.match(/margin-inline-start:var\((--[\w-]+)\)/);
      return text.replaceAll(new RegExp(`${name}:[^;}]+;?`, 'g'), '');
    },
  ],
  [
    // React writes the page again, so the styles are right in the end.
    'a text that the browser does not render',
    'console',
    (kind, text) =>
      kind === 'html' ? text.replace('>theme<', '>another<') : text,
  ],
  [
    'a style element in the page',
    'policy',
    (kind, text) =>
      kind === 'html' ? withHead(text, '<style>p { top: 0 }</style>') : text,
  ],
  [
    'a style element that a script adds',
    'policy',
    (kind, text) =>
      kind === 'html'
        ? withHead(
            text,
            '<script>document.head.append(document.createElement("style"))</script>',
          )
        : text,
  ],
  [
    'a style attribute in the page',
    'policy',
    (kind, text) =>
      kind === 'html' ? text.replace('id="brand"', '$& style="top: 0"') : text,
  ],
  [
    'a write to the style of an element, which the policy lets pass',
    'policy',
    (kind, text) =>
      kind === 'html'
        ? withHead(
            text,
            '<script>document.documentElement.style.top = 0</script>',
          )
        : text,
  ],
  [
    'a sheet that a script makes',
    'policy',
    (kind, text) =>
      kind === 'html'
        ? withHead(
            text,
            '<script>document.adoptedStyleSheets.push(new CSSStyleSheet())</script>',
          )
        : text,
  ],
  [
    'a stylesheet of another origin',
    'policy',
    (kind, text) =>
      kind === 'html'
        ? withHead(
            text,
            '<link rel="stylesheet" href="http://styles.invalid/a.css">',
          )
        : text,
  ],
  [
    'an event that is not heard',
    'policy',
    (kind, text) => text,
    // The observer without its listener.
    (script) => script.replace("'securitypolicyviolation'", "'nothing'"),
  ],
  [
    'a page without the policy',
    'policy',
    (kind, text) => (kind === 'policy' ? '' : text),
  ],
  [
    'a digest changed',
    'identity',
    (kind, text) =>
      kind === 'html'
        ? text.replace(
            `data-system="${registryDigest}"`,
            'data-system="0000000000000000"',
          )
        : text,
  ],
];

/**
 * An overlay like the one of Rsbuild for an error with colors, whatever the
 * terminal, then what another script does in it: only that is a fault.
 */
const OVERLAY = `<script>{
  const overlay = document.createElement('rsbuild-error-overlay');
  const root = overlay.attachShadow({ mode: 'open' });
  root.innerHTML = '<style>p { top: 0 }</style><p><i style="color:#fb6a6a;">a</i></p>';
  document.documentElement.append(overlay);
  setTimeout(() => {
    const text = root.querySelector('p');
    text.setAttribute('style', 'top: 1px');
    text.append(document.createElement('style'));
    text.firstChild.style.left = 0;
  });
}</script>`;
const IN_OVERLAY = [
  /^style attribute, rsbuild-error-overlay > p: top: 1px \(a later change/,
  /^style element, rsbuild-error-overlay > style: .*\(a later change/,
  /^style write, rsbuild-error-overlay > i: left 0 /,
];

/**
 * Qualifies the modes of one host. `host` has `name`, `root`, `design`,
 * `write(file, text)`, and for each mode that it announces: `dev()`, or
 * `build()` with `start()` and maybe `startStatic()`. The three starts give
 * `{ origin, stop }`, and `dev()` maybe `reloads()`: each page load that the
 * host asked for, as a text with its reason. A build that fails throws what the host says. It has
 * `prefix` with the `files` that give it an asset prefix and the `path` of its
 * files then, maybe `contracts: false` to leave out host-contracts.mjs, and `mdx` with the files
 * that let it read an MDX page. `browser` has `newPage`
 * and `colorScheme`, and `engines` are others like it, with a `name` and a
 * `version`: they get the first page, the links and the edit, and must compute
 * the same values.
 */
export async function qualifyHostPages({
  host,
  browser,
  engines = [],
  log = () => {},
}) {
  const report = { host: host.name, base: BASE, modes: [], pass: false };
  const canonical = () => ({
    css: fs.readFileSync(
      path.join(host.root, '.pandamstyle/styles.css'),
      'utf8',
    ),
    artifacts: fs.readFileSync(
      path.join(host.root, '.pandamstyle/artifacts.json'),
      'utf8',
    ),
  });
  const hostStyles = HOST_STYLES[host.name];
  const heard = { development: [], production: [] };
  const inspect = async (name, origin, expected, { edited = false } = {}) => {
    const mode = name.startsWith('development') ? 'development' : 'production';
    const pages = [];
    for (const route of ['/', '/lazy']) {
      const read = (onDocuments) =>
        inspectPage({
          browser,
          origin,
          route,
          expected,
          canonical,
          hostStyles: hostStyles[mode],
          onDocuments,
        });
      const page = await (edited ? readOneDocument(read) : read());
      assertClean(name, page);
      heard[mode].push(...page.heard);
      pages.push(page);
    }
    return pages;
  };
  const row = (mode, name, started, pages) => {
    report.modes.push({
      mode,
      case: name,
      ms: Math.round(performance.now() - started),
      pages: pages.map(({ route, identity, variables, elements }) => ({
        route,
        elements,
        variables,
        ...identity,
      })),
    });
    log(`${host.name} ${mode}: ${name}`);
  };
  // The stylesheet without one declaration, as in an engine that does not know
  // it. In production: a development client needs its socket, and the proxy has none.
  const DROPPED = /(margin-inline-start):var\(/g;
  const inEngines = async (mode, origin, pages) => {
    if (engines.length === 0) return;
    const started = performance.now();
    const compare = async (engine, from) => {
      const results = [];
      for (const [at, route] of ['/', '/lazy'].entries()) {
        const page = await inspectPage({
          browser: engine,
          origin: from,
          route,
          expected: VALUES.first,
          canonical,
          hostStyles: hostStyles[mode],
        });
        page.problems.engine = engineDifferences(pages[at].served, page.served);
        results.push(page);
      }
      return results;
    };
    const seen = await Promise.all(
      engines.map(async (engine) => {
        const results = await compare(engine, origin);
        for (const page of results)
          assertClean(`${host.name} ${mode}, ${engine.name}`, page);
        await followLinks({
          browser: engine,
          origin,
          hostStyles: hostStyles[mode],
        });
        return {
          engine: engine.name,
          version: engine.version,
          elements: results.map(({ elements }) => elements),
          styles: countHostStyles(
            hostStyles[mode],
            results.flatMap(({ heard: list }) => list),
          ),
        };
      }),
    );
    if (mode === 'production') {
      const broken = await proxy(origin, (kind, text) =>
        kind === 'css' ? text.replace(DROPPED, 'nonsense:var(') : text,
      );
      try {
        const [{ problems }] = await compare(engines[0], broken.origin);
        assert.ok(
          problems.engine.length > 0,
          'no engine shows a lost declaration',
        );
      } finally {
        await broken.stop();
      }
    }
    row(mode, 'the other engines', started, []);
    report.modes.at(-1).engines = seen;
  };
  const reset = () => {
    for (const [file, text] of Object.entries({
      ...projectFiles(host.design),
      ...host.files,
    }))
      host.write(file, text);
  };

  if (host.dev) {
    reset();
    let started = performance.now();
    const server = await host.dev();
    // No file has changed yet, so nothing may load a page again. A failure of
    // the step is often the effect of that, so the reason comes first.
    const beforeEdits = async (step) => {
      const [{ value, reason }] = await Promise.allSettled([step()]);
      const asked = server.reloads?.() ?? [];
      if (asked.length > 0)
        throw new Error(
          `${host.name} development: the host loads a page again before any edit:\n${asked.join('\n')}`,
          { cause: reason },
        );
      if (reason) throw reason;
      return value;
    };
    try {
      const first = await beforeEdits(() =>
        inspect('development', server.origin, VALUES.first),
      );
      row('development', 'first page', started, first);
      await beforeEdits(() => inEngines('development', server.origin, first));
      started = performance.now();
      heard.development.push(
        ...(await beforeEdits(() =>
          followLinks({
            browser,
            origin: server.origin,
            hostStyles: hostStyles.development,
          }),
        )),
      );
      row('development', 'dynamic import and lazy route', started, []);
      started = performance.now();
      // The same page in each engine, the first one for the steps that only it has.
      const openPage = async ({ name = 'the first engine', ...engine }) => {
        const opened = await open(engine, server.origin + BASE);
        await waitHydrated(opened).catch(async (error) => {
          await opened.page.close();
          throw error;
        });
        return { ...opened, name };
      };
      let lives = [];
      const openPages = async () => {
        const opened = await Promise.allSettled(
          [browser, ...engines].map(openPage),
        );
        lives = opened.flatMap(({ value }) => value ?? []);
        const failed = opened.find(({ status }) => status === 'rejected');
        if (failed) throw failed.reason;
      };
      /** What the pages did with styles, then their end. */
      const closePages = async (closing) => {
        for (const { name, page, styles } of closing) {
          assert.deepEqual(
            await styles.problems(until, hostStyles.development),
            [],
            `the styles of the open page in ${name}`,
          );
          if (name === lives[0].name) heard.development.push(...styles.heard);
          await page.close();
        }
      };
      const inEach = (predicate, label) =>
        Promise.all(
          lives.map(({ name, page }) =>
            until(() => predicate(page), `${label}, in ${name}`),
          ),
        );
      try {
        await beforeEdits(openPages);
        // A host can load the page again for an edit. It hears of the next one
        // once it runs: Next sends no edit twice.
        const shows = (text) =>
          inEach(
            async (page) =>
              (await page.evaluate(READ)).text === text &&
              (await page.evaluate(OPEN_PAGE.hydrated)),
            `the open page with the ${text}`,
          );
        // A host can still load the last page again for the step before.
        const reopen = async () => {
          await closePages(lives);
          await openPages();
        };
        // A module that only the definition imports, and no source.
        const { padding, refusal } = OPEN_PAGE;
        host.write('design/values.js', values(VALUES.second));
        await inEach(
          async (page) => (await page.evaluate(padding)) === VALUES.second.gap,
          'the open page with the edit of a module of the definition',
        );
        // That edit loads the page again in such a host: the record works.
        if (server.reloads)
          assert.ok(
            server.reloads().some((one) => one.includes('design/values.js')),
            `${host.name}: no record of the page load for the edit: ${server.reloads()}`,
          );
        row('development', 'edit of a module of the definition', started, []);
        await reopen();
        started = performance.now();
        // The page says which file is refused, and keeps what it has.
        host.write('design/values.js', `${values(VALUES.first)}}\n`);
        await inEach(
          async (page) => (await page.evaluate(refusal)).includes('values.js'),
          'the refused module of the definition on the open page',
        );
        assert.ok(canonical().css.includes(VALUES.second.gap));
        host.write('design/values.js', values(VALUES.second));
        await inEach(
          async (page) =>
            (await page.evaluate(padding)) === VALUES.second.gap &&
            !(await page.evaluate(refusal)).includes('values.js'),
          'the open page with the correction',
        );
        row('development', 'refused edit of that module', started, []);
        await reopen();
        started = performance.now();
        // The edit alone: a deletion could load the page again for it.
        editPage(host, 'second text', true);
        await shows('second text');
        await inEach(async (page) => {
          const { rows } = await page.evaluate(READ);
          const { color, 'margin-left': margin } = rowOf(rows, 'server') ?? {};
          return color === INK.light && margin === VALUES.second.gap;
        }, 'the styles of the edited page');
        const [live, ...others] = lives;
        await closePages(others);
        lives = [live];
        row('development', 'edit', started, []);
        started = performance.now();
        const byHand = await refuseAndCorrect({
          host,
          live,
          origin: server.origin,
          shows,
        });
        row('development', 'refused edit, correction, reload', started, []);
        report.modes.at(-1).loadedByHand = byHand;
        started = performance.now();
        // At the same moment, as a refactoring saves them.
        editPage(host, 'third text');
        remove(host, 'src/Extra.jsx');
        await shows('third text');
        await until(
          () => !canonical().css.includes(DELETED),
          'the stylesheet without the deleted module',
        );
        row('development', 'edit and deletion at once', started, []);
        started = performance.now();
        // The deletion alone: the compiler finds one that an edit goes with.
        assert.ok(canonical().css.includes(ORPHAN));
        remove(host, 'src/Orphan.jsx');
        await until(
          () => !canonical().css.includes(ORPHAN),
          'the stylesheet without the module that nothing imports',
        );
        await closePages(lives);
        lives = [];
      } finally {
        await Promise.all(
          lives.map(({ page }) => page.close().catch(() => {})),
        );
      }
      const pages = await inspect(
        'development, deleted module',
        server.origin,
        VALUES.second,
        { edited: true },
      );
      for (const { css, html } of pages)
        assert.ok(
          !css.includes(DELETED) &&
            !css.includes(ORPHAN) &&
            !/(first|second) text/.test(html),
          'the page keeps a deleted rule or text',
        );
      row('development', 'deletion', started, pages);
    } finally {
      await server.stop();
    }
  }

  if (host.build) {
    reset();
    let started = performance.now();
    await host.build();
    let server = await host.start();
    let before;
    try {
      before = await inspect('production', server.origin, VALUES.first);
      row('production', 'first page', started, before);
      started = performance.now();
      heard.production.push(
        ...(await followLinks({
          browser,
          origin: server.origin,
          hostStyles: hostStyles.production,
        })),
      );
      row('production', 'dynamic import and lazy route', started, []);
      await inEngines('production', server.origin, before);
    } finally {
      await server.stop();
    }
    // The next builds keep the cache of the first one. The second one changes a
    // module that only the definition imports, and no source: a source makes the
    // host compile each page again, and a page that is kept would not be seen.
    // Its values and the class of a condition change.
    const names = (css) =>
      new Set([...css.matchAll(/\.(x[\w-]+)/g)].map(([, name]) => name));
    const rebuild = async (name) => {
      const cache = host.cache?.() ?? null;
      assert.notDeepEqual(cache, [], 'the host keeps no cache');
      server = null;
      await host.build();
      server = await host.start();
      const pages = await inspect(
        `production, ${name}`,
        server.origin,
        VALUES.second,
      );
      const now = names(pages[0].css);
      const old = [...names(before[0].css)].filter((one) => !now.has(one));
      assert.ok(old.length > 0, 'the edit removes no class');
      for (const { css, html, scripts } of pages) {
        assert.ok(!css.includes(VALUES.first.gap), 'an old value stays');
        const all = [html, ...scripts.map(({ body }) => body)].join('\n');
        assert.deepEqual(
          old.filter((one) => new RegExp(`\\b${one}\\b`).test(all)),
          [],
          'an old class stays',
        );
      }
      row('production', name, started, pages);
      report.modes.at(-1).cache = cache;
      return pages;
    };
    started = performance.now();
    host.write('design/values.js', values(VALUES.second));
    try {
      await rebuild('second build, the definition alone');
    } finally {
      await server?.stop();
    }
    started = performance.now();
    editPage(host, 'second text');
    remove(host, 'src/Extra.jsx');
    try {
      for (const { css, html } of await rebuild(
        'third build, an edit and a deletion',
      ))
        assert.ok(
          !css.includes(DELETED) && !html.includes('first text'),
          'an old rule or text stays',
        );
      started = performance.now();
      const { registryDigest } = JSON.parse(canonical().artifacts);
      const seeFault = async ([name, check, change, observer]) => {
        const broken = await proxy(server.origin, change);
        try {
          const { problems } = await inspectPage({
            browser:
              observer == null
                ? browser
                : {
                    ...browser,
                    beforeScripts: (page, script) =>
                      browser.beforeScripts(page, observer(script)),
                  },
            origin: broken.origin,
            route: '/',
            expected: VALUES.second,
            canonical,
            hostStyles: hostStyles.production,
          });
          assert.ok(
            problems[check].length > 0,
            `${host.name}: ${check} does not see ${name}`,
          );
          return { fault: name, check, problem: problems[check][0] };
        } finally {
          await broken.stop();
        }
      };
      const seen = [];
      const list = faults({ registryDigest, staleCss: before[0].css });
      // Four at a time, each with its own proxy and pages.
      for (let at = 0; at < list.length; at += 4)
        seen.push(...(await Promise.all(list.slice(at, at + 4).map(seeFault))));
      const inOverlay = await proxy(server.origin, (kind, text) =>
        kind === 'html' ? withHead(text, OVERLAY) : text,
      );
      try {
        const { problems } = await inspectPage({
          browser,
          origin: inOverlay.origin,
          route: '/',
          expected: VALUES.second,
          canonical,
          hostStyles: [
            ...hostStyles.production,
            ...HOST_STYLES.rsbuild.development,
          ],
        });
        // The write gives an attribute, which is a later change too.
        const others = problems.policy.filter(
          (one) =>
            !/^style attribute, rsbuild-error-overlay > i: left/.test(one),
        );
        assert.ok(
          IN_OVERLAY.every((one) => others.some((text) => one.test(text))) &&
            others.every((text) => IN_OVERLAY.some((one) => one.test(text))),
          `the styles in an overlay: ${JSON.stringify(problems.policy)}`,
        );
      } finally {
        await inOverlay.stop();
      }
      row('production', 'each fault is seen', started, []);
      report.modes.at(-1).faults = seen;
    } finally {
      await server?.stop();
    }
    if (host.startStatic) {
      started = performance.now();
      server = await host.startStatic();
      try {
        row(
          'production',
          'static files only',
          started,
          await inspect('static', server.origin, VALUES.second),
        );
      } finally {
        await server.stop();
      }
    }
  }
  if (host.build && host.contracts !== false)
    await qualifyContracts({
      host,
      browser,
      base: BASE,
      files: projectFiles(host.design),
      reset,
      open,
      until,
      proxy,
      hostStyles: hostStyles.production,
      developmentStyles: hostStyles.development,
      refusal: OPEN_PAGE.refusal,
      row(name, started, more) {
        row('production', name, started, []);
        Object.assign(report.modes.at(-1), more);
      },
    });
  report.styles = Object.fromEntries(
    Object.entries(heard).map(([mode, list]) => [
      mode,
      countHostStyles(hostStyles[mode], list),
    ]),
  );
  report.pass = true;
  return report;
}
