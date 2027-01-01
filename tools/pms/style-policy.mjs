/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-13.4 (#81): the strict policy of styles, and what a page does with styles.
//
// `OBSERVE` runs in the page before its first script. It tells each violation
// event, each `style` element and attribute, each write of a sheet and each
// write to `element.style`, with the script that did it. A write to
// `element.style` is no violation: the policy lets scripts use it.

import { createHash } from 'node:crypto';

/** No nonce, no hash and no exception. It says nothing of scripts. */
export const STYLE_POLICY =
  "style-src 'self'; style-src-attr 'none'; style-src-elem 'self'; font-src 'self'; img-src 'self' data:";

/** Marks the styles that the check itself adds, to see that they are heard. */
const CONTROL = 'pms-control';

/* Runs in the page, alone: it can use nothing of this module. */
const OBSERVE = () => {
  // By its type: Firefox can give an element of another global object here.
  const isElement = (node) => node?.nodeType === Node.ELEMENT_NODE;
  const nameOf = (node) => {
    if (!isElement(node)) return String(node?.nodeName ?? node);
    const root = node.getRootNode();
    const own = node.localName + (node.id ? `#${node.id}` : '');
    return root.host != null ? `${nameOf(root.host)} > ${own}` : own;
  };
  // The frames of the scripts of the page, the nearest one first. WebKit names
  // no file for a module that webpack evaluates.
  const caller = () => {
    const frames = (new Error().stack ?? '').split('\n');
    const named = frames
      .filter((line) => /https?:|webpack-internal:/.test(line))
      .slice(0, 6)
      .map((line) => line.trim().replace(/^at /, ''));
    return named.length > 0
      ? named.join(' < ')
      : `unnamed: ${frames.filter((line) => line.endsWith('@')).join(' < ')}`;
  };
  // Kept by the tab, at once: a page that loads again has lost its own memory.
  const tell = (one) => {
    const next = Number(sessionStorage.getItem('pms-style') ?? 0);
    sessionStorage.setItem(`pms-style-${next}`, JSON.stringify(one));
    sessionStorage.setItem('pms-style', String(next + 1));
  };
  // A message of the console has the hash of the whole text.
  const keepText = (text, kind = 'text') => {
    const name = `pms-${kind}-${text.length}-${text.slice(0, 160)}`;
    if (sessionStorage.getItem(name) == null)
      sessionStorage.setItem(name, text);
  };
  const page = String(Math.random());
  // The messages of the console that follow are of this page, in each engine.
  if (window === window.top) console.debug(`pms-page ${page}`);
  // Each page of the project has this element, also when no script runs.
  addEventListener('DOMContentLoaded', () => {
    if (document.querySelector('#page') == null) tell({ errorPage: page });
  });
  const add = (kind, where, what, by = caller(), more = {}) =>
    tell({
      ...more,
      kind,
      where: nameOf(where),
      what: String(what ?? '').slice(0, 160),
      by,
      page,
    });

  addEventListener(
    'securitypolicyviolation',
    (event) => {
      const at = event.composedPath()[0];
      const what = isElement(at)
        ? at.localName === 'link'
          ? at.href
          : at.getAttribute('style') || at.textContent
        : event.sample;
      keepText(what);
      add(
        `violation ${event.effectiveDirective}`,
        at,
        `${event.blockedURI} ${what}`,
        `${event.sourceFile}:${event.lineNumber}`,
        // Firefox empties an attribute that it refuses: its text is lost.
        { emptied: isElement(at) && at.getAttribute('style') === '' },
      );
    },
    true,
  );

  const look = (node, by) => {
    if (!isElement(node)) return;
    for (const one of [node, ...node.querySelectorAll('style, [style]')]) {
      if (one.localName === 'style') {
        keepText(one.textContent, 'seen');
        add('style element', one, one.textContent, by);
      }
      if (one.hasAttribute('style')) {
        keepText(one.getAttribute('style'), 'seen');
        add('style attribute', one, one.getAttribute('style'), by);
      }
    }
  };
  // No script is known here. In a shadow root, what comes with the content of the
  // root is told apart from what changes in it.
  const LATER = 'a later change of a shadow root';
  const watch = (root) =>
    new MutationObserver((records) => {
      for (const { type, target, addedNodes } of records)
        if (type === 'childList')
          for (const node of addedNodes)
            look(node, root === document || target === root ? '' : LATER);
        else if (target.hasAttribute('style'))
          add(
            'style attribute',
            target,
            target.getAttribute('style'),
            root === document ? '' : LATER,
          );
    }).observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style'],
    });
  watch(document);
  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (...options) {
    const root = attachShadow.apply(this, options);
    watch(root);
    return root;
  };

  // `element.style`, and the style of a rule: the names of the properties are no
  // accessors in each engine, so the object that the page gets is another one.
  const proxies = new WeakMap();
  const watched = (owner, style) => {
    if (!proxies.has(style))
      proxies.set(
        style,
        new Proxy(style, {
          get(target, name) {
            const value = Reflect.get(target, name, target);
            if (typeof value !== 'function') return value;
            return (...values) => {
              if (['setProperty', 'removeProperty'].includes(name))
                add('style write', owner, `${name} ${values.join(' ')}`);
              return value.apply(target, values);
            };
          },
          set(target, name, value) {
            add('style write', owner, `${String(name)} ${value}`);
            return Reflect.set(target, name, value, target);
          },
        }),
      );
    return proxies.get(style);
  };
  for (const name of [
    'HTMLElement',
    'SVGElement',
    'MathMLElement',
    'CSSStyleRule',
  ]) {
    const type = window[name]?.prototype;
    const own = type && Object.getOwnPropertyDescriptor(type, 'style');
    if (!own?.get) continue;
    Object.defineProperty(type, 'style', {
      ...own,
      get() {
        return watched(this, own.get.call(this));
      },
      set(value) {
        add('style write', this, value);
        own.set.call(this, value);
      },
    });
  }

  for (const [type, names] of [
    [CSSStyleSheet, ['insertRule', 'addRule', 'replace', 'replaceSync']],
    [CSSGroupingRule, ['insertRule']],
  ])
    for (const name of names) {
      const own = type.prototype[name];
      if (own == null) continue;
      type.prototype[name] = function (...values) {
        add('sheet write', this.ownerNode, `${name} ${values.join(' ')}`);
        return own.apply(this, values);
      };
    }
  // A sheet that a page adopts comes from this constructor and no other place.
  window.CSSStyleSheet = new Proxy(CSSStyleSheet, {
    construct(target, values, type) {
      add('sheet write', null, 'new CSSStyleSheet');
      return Reflect.construct(target, values, type);
    },
  });
};

const CONTROL_TEXTS = {
  element: `:root { --${CONTROL}: element }`,
  attribute: `--${CONTROL}: attribute`,
};

/** Runs in the page: three styles that the policy refuses. */
const CONTROLS = ([name, texts]) => {
  const style = document.createElement('style');
  style.textContent = texts.element;
  const attribute = document.createElement('i');
  attribute.id = name;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://${name}.invalid/${name}.css`;
  document.head.append(style, link);
  document.body.append(attribute);
  attribute.setAttribute('style', texts.attribute);
};

/**
 * Runs in the page: what the tab keeps of all its pages. `texts` are those of
 * the events, `seen` those of the elements.
 */
const KEPT = () => ({
  list: Array.from(
    { length: Number(sessionStorage.getItem('pms-style')) },
    (_, at) => JSON.parse(sessionStorage.getItem(`pms-style-${at}`)),
  ),
  ...Object.fromEntries(
    Object.entries({ texts: 'pms-text-', seen: 'pms-seen-' }).map(
      ([key, start]) => [
        key,
        Object.entries(sessionStorage)
          .filter(([name]) => name.startsWith(start))
          .map(([, text]) => text),
      ],
    ),
  ),
});

/** Runs in the page: what it has now, and which control it applies. */
const NOW = (name) => {
  const read = (element) =>
    element && getComputedStyle(element).getPropertyValue(`--${name}`).trim();
  return {
    applied: [
      read(document.documentElement),
      read(document.getElementById(name)),
    ].filter(Boolean),
    adopted: document.adoptedStyleSheets?.length ?? 0,
    foreign: [...document.styleSheets]
      .map(({ href }) => href)
      .filter((href) => !href || new URL(href).origin !== location.origin),
  };
};

/** A message of the console about the policy, in Chrome, Firefox or WebKit. */
const isPolicyMessage = (text) =>
  /content[- ]security[- ]policy|refused to (apply|load) .*style/i.test(text);

const CONTROL_RULES = [
  ['style element', 'style-src-elem', ({ what }) => /element/.test(what)],
  // Firefox empties an attribute that it refuses, so only the element tells.
  [
    'style attribute',
    'style-src-attr',
    ({ where }) => where === `i#${CONTROL}`,
  ],
  [
    'stylesheet of another origin',
    'style-src-elem',
    ({ what }) => /\.invalid/.test(what),
  ],
];
const isControl = ({ where, what }) =>
  what.includes(CONTROL) || where.includes(CONTROL);
const isViolation = ({ kind }) => kind.startsWith('violation ');

// An element that left the page before its event gives it to the document, and
// its text is lost: an overlay that a host replaces at once.
const LEFT = {
  'style element': 'violation style-src-elem',
  'style attribute': 'violation style-src-attr',
};
const isOfDocument = ({ where, what }) =>
  where === '#document' && what.trim() === 'inline';

/**
 * The styles of one page that the policy can refuse, against its events: those
 * that have none, and the events of the document with the style of each one.
 */
const matched = (ofPage) => {
  const events = ofPage.filter(isViolation);
  const take = (isOne) => {
    const at = events.findIndex(isOne);
    return at < 0 ? null : events.splice(at, 1)[0];
  };
  const left = new Map();
  const silent = ofPage
    .filter(
      ({ kind, where, what }) =>
        kind in LEFT &&
        !take(
          (event) =>
            event.where === where &&
            event.what === `inline ${what}`.slice(0, 160),
        ),
    )
    .filter((style) => {
      const event = take(
        (one) => isOfDocument(one) && one.kind === LEFT[style.kind],
      );
      if (event) left.set(event, style);
      return !event;
    });
  return { silent, left };
};

/**
 * What the hosts do with styles for their own use, by host and mode. `where` is
 * the element, `what` its text and `by` the nearest frame of the script. Anything
 * else that a page does is a fault.
 */
const ELEMENT = /^(violation style-src-elem|style element)$/;
// All that the overlay of an error has when it opens, the colors of a terminal
// too: a host gives them as attributes, or not at all. A write, a sheet and a
// later change are of another script, and stay faults.
const overlay = (host, element) => ({
  who: `the error overlay of ${host}, in its shadow root`,
  kind: /^(violation style-src-(elem|attr)|style (element|attribute))$/,
  where: new RegExp(`^${element} > `),
  by: /^(?!a later change)/,
});
const NEXT_DEVTOOLS = 'the development tools of Next';
const NEXT_ANNOUNCER = {
  who: 'the route announcer of Next',
  kind: /^style (write|attribute)$/,
  where: /^(div#__next-route-announcer__|next-route-announcer.*)$/,
};
const NEXT = {
  development: [
    {
      who: `${NEXT_DEVTOOLS}: the styles of the shadow root`,
      kind: ELEMENT,
      where: /^nextjs-portal > style$/,
    },
    {
      who: `${NEXT_DEVTOOLS}: the font`,
      kind: ELEMENT,
      where: /^style$/,
      what: /^(inline )?@font-face\{font-family:'__nextjs-Geist'/,
    },
    {
      who: `${NEXT_DEVTOOLS}: writes to its elements`,
      kind: /^style write$/,
      where: /./,
      // `unnamed` with frames that end in `@` is WebKit. Chromium names the file.
      by: /next[/_]dist[/_](compiled[/_]next-devtools[/_]index|client[/_]app-next-dev)|^unnamed: \S*@$/,
    },
    {
      who: `${NEXT_DEVTOOLS}: the attributes that these writes give`,
      kind: /^style attribute$/,
      where: /^(script|nextjs-portal( > .*)?)$/,
    },
    {
      who: `${NEXT_DEVTOOLS}: no scroll of the page below an open dialog`,
      kind: /^style attribute$/,
      where: /^body$/,
      what: /^(overflow: hidden;|padding-right: [\d.]+px;|\s)*$/,
    },
    NEXT_ANNOUNCER,
  ],
  production: [NEXT_ANNOUNCER],
};
// It has nothing of the project, and no script of PandamStyle.
NEXT.development.push({
  who: 'the error page of Next, in the place of the page',
  errorPage: true,
  kind: /./,
  where: /./,
  by: /^(?!.*pandamstyle)/i,
});
export const HOST_STYLES = {
  vite: {
    development: [overlay('Vite', 'vite-error-overlay')],
    production: [],
  },
  rsbuild: {
    development: [overlay('Rsbuild', 'rsbuild-error-overlay')],
    production: [],
  },
  'next-webpack': NEXT,
  'next-turbopack': NEXT,
};

const isOf = (one, { kind, where, what, by, errorPage = false }) =>
  (!errorPage || one.errorPage === true) &&
  kind.test(one.kind) &&
  where.test(one.where) &&
  (what == null || what.test(one.what)) &&
  (by == null || by.test(one.by.split(' < ')[0]));

const line = ({ kind, where, what, by }) =>
  `${kind}, ${where}: ${what.replace(/\s+/g, ' ')} (${by})`;

/**
 * Observes a page, from before its first script. `problems` adds the styles of
 * `CONTROLS` at its end: a page without the policy, or an event that is not
 * heard, is a problem of its own. `known` are the entries of `HOST_STYLES`.
 */
export async function observeStyles({ page, beforeScripts }) {
  const heard = [];
  const refusals = [];
  // The page that the console tells of, or null before the first one.
  let current = null;
  const hashes = new Set();
  const read = async () => {
    const { list: kept, texts, seen } = await page.evaluate(KEPT);
    // An event of the document has no text, so its element tells it.
    const lost = kept.some((one) => one.errorPage == null && isOfDocument(one));
    for (const text of [
      ...texts,
      ...(lost ? seen : []),
      ...Object.values(CONTROL_TEXTS),
    ])
      hashes.add(createHash('sha256').update(text).digest('base64'));
    const errorPages = new Set(kept.map(({ errorPage }) => errorPage));
    heard.length = 0;
    for (const one of kept)
      if (one.errorPage == null)
        heard.push({ ...one, errorPage: errorPages.has(one.page) });
  };
  // A page that is replaced at once can tell the console and lose the event. The
  // same text is heard in another page, or it is a problem: Chromium and Firefox
  // give its hash. The texts of attributes that Firefox emptied have a hash that
  // nobody can compute, so they are counted: each one needs an element.
  const refusedOnly = () => {
    const hashOf = (text) => /'sha256-([^']+)'/.exec(text)?.[1];
    const texts = refusals.map(({ text }) => text);
    const unknown = texts.filter(
      (text) => hashOf(text) && !hashes.has(hashOf(text)),
    );
    const lost = unknown.filter((text) => text.includes('style-src-attr'));
    const emptied = heard.filter((one) => one.emptied && !isControl(one));
    return [
      ...(new Set(lost.map(hashOf)).size > emptied.length
        ? unknown
        : unknown.filter((text) => !lost.includes(text))),
      ...unexplained(refusals.filter(({ text }) => hashOf(text) == null)),
    ];
  };
  // WebKit gives no hash, so its messages are counted, page by page: each one
  // needs an event of its page. Of a page that was replaced, a style can have
  // lost its event. Its element was still seen, so a refused style counts with
  // that, and the element has to be of the host. A page that stays and a refused
  // file have no such excuse.
  // What WebKit does not tell of a replaced page: which style a message is of.
  // One that no element shows passes when another element there has no event.
  // Chromium and Firefox tell it by the hash.
  const unexplained = (others) =>
    [...new Set(others.map((one) => one.page))].flatMap((id) => {
      const told = others.filter((one) => one.page === id);
      const ofPage = heard.filter((one) => one.page === id);
      const styles = told.filter(({ text }) => /refused to apply/i.test(text));
      const excused =
        id === current
          ? 0
          : Math.min(styles.length, matched(ofPage).silent.length);
      return told.length > ofPage.filter(isViolation).length + excused
        ? [told.at(-1).text]
        : [];
    });
  await beforeScripts(page, `(${OBSERVE})();`);
  return {
    heard,
    /** Whether a message of the console is about the policy. It is kept. */
    refuses(text) {
      current = /^pms-page (\S+)$/.exec(text)?.[1] ?? current;
      const refused = isPolicyMessage(text);
      if (refused) refusals.push({ text, page: current });
      return refused;
    },
    /** Of a page that runs no script: its elements, and its console. */
    async served() {
      const styles = await page.evaluate(() =>
        [...document.querySelectorAll('style, [style]')].map((node) =>
          node.outerHTML.slice(0, 160),
        ),
      );
      return [
        ...styles.map((one) => `served: ${one}`),
        ...refusals.map(({ text }) => text),
      ];
    },
    async problems(until, known = []) {
      let now;
      let missing;
      let applied;
      const unheard = async (from) => {
        await read();
        return [
          ...CONTROL_RULES.filter(
            ([, directive, isOne]) =>
              !heard
                .slice(from)
                .some(
                  (one) =>
                    isControl(one) &&
                    one.kind === `violation ${directive}` &&
                    isOne(one),
                ),
          ).map(([name]) => `no event for a refused ${name}`),
          ...refusedOnly().map(
            (text) => `a refusal in the console without an event: ${text}`,
          ),
        ];
      };
      // A host can still load the page again. Its next document is read then.
      await until(async () => {
        now = await page.evaluate(NOW, CONTROL);
        await read();
        const from = heard.length;
        await page.evaluate(CONTROLS, [CONTROL, CONTROL_TEXTS]);
        await until(
          async () => (await unheard(from)).length === 0,
          'the controls',
          2000,
        ).catch(() => {});
        missing = await unheard(from);
        ({ applied } = await page.evaluate(NOW, CONTROL));
        return page.evaluate(
          (name) => document.getElementById(name) != null,
          CONTROL,
        );
      }, 'a page that stays');
      const { adopted, foreign } = now;
      const problems = foreign.map((href) => `a sheet of no file: ${href}`);
      if (adopted > 0) problems.push(`${adopted} adopted sheets`);
      problems.push(...missing);
      problems.push(...applied.map((one) => `a refused ${one} is applied`));
      const isKnown = (one) => known.some((entry) => isOf(one, entry));
      const pages = [...new Set(heard.map((one) => one.page))];
      const left = new Map(
        pages.flatMap((id) => [
          ...matched(heard.filter((one) => one.page === id)).left,
        ]),
      );
      return [
        ...problems,
        ...heard
          .filter((one) => !isControl(one))
          .filter((one) => !isKnown(left.get(one) ?? one))
          .map(line),
      ];
    },
  };
}

/** How often each entry of a host was seen. */
export const countHostStyles = (known, heard) =>
  known.map((entry) => ({
    who: entry.who,
    violations: heard.filter((one) => isOf(one, entry) && isViolation(one))
      .length,
    others: heard.filter((one) => isOf(one, entry) && !isViolation(one)).length,
  }));
