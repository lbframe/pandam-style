/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Runs the Vite client, read from stdin, in a page that has only the stylesheet
 * link, and prints what it did. Every other use of the page is in `drawn`,
 * under any name: a client that shows something has to touch the page. A client
 * that uses a global which is not here fails, and so does the probe.
 */

import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const source = readFileSync(0, 'utf8');
const drawn = [];
const handlers = new Map();
const observed = { accepted: false, selector: null };

/** Records each read, write and call below `name`, and answers all of them. */
function recorder(name, own = {}) {
  return new Proxy(function () {}, {
    get(_target, key) {
      if (Object.hasOwn(own, key)) return own[key];
      // A promise reads `then` of what a handler returns.
      if (typeof key === 'symbol' || key === 'then') return undefined;
      drawn.push(`${name}.${key}`);
      return recorder(`${name}.${key}`);
    },
    set(_target, key, value) {
      if (Object.hasOwn(own, key)) own[key] = value;
      else drawn.push(`${name}.${String(key)} =`);
      return true;
    },
    apply() {
      drawn.push(`${name}()`);
      return recorder(`${name}()`);
    },
    construct: () => recorder(`new ${name}`),
  });
}

const link = { href: '' };
const page = recorder('document', {
  querySelector(selector) {
    if (selector === 'link[data-pandamstyle]') {
      observed.selector = selector;
      return recorder('link', link);
    }
    drawn.push(`document.querySelector(${JSON.stringify(selector)})`);
    return recorder('element');
  },
});
const view = recorder('window', { document: page });
for (const [name, value] of Object.entries({
  document: page,
  window: view,
  self: view,
  top: view,
  parent: view,
  alert: recorder('alert'),
  console: recorder('console'),
}))
  Object.defineProperty(globalThis, name, { value, configurable: true });
globalThis.pageHot = {
  accept() {
    observed.accepted = true;
  },
  on(event, handler) {
    handlers.set(event, handler);
  },
};

async function main() {
  await import(
    `data:text/javascript;base64,${Buffer.from(
      `import.meta.hot = globalThis.pageHot;\n${source}`,
    ).toString('base64')}`
  );
  const beforeHref = link.href;
  // Each event carries a revision and a refusal, whatever its name.
  const payload = {
    ok: false,
    revision: { sessionId: 'ag-13.3', revisionId: 7 },
    diagnostics: [{ code: 'PMS_UNKNOWN_TOKEN', message: 'refused' }],
  };
  for (const handler of handlers.values()) await handler(payload);
  await delay(50);

  process.stdout.write(
    `${JSON.stringify({
      ...observed,
      beforeHref,
      afterHref: link.href,
      listeners: [...handlers.keys()],
      drawn: [...new Set(drawn)],
    })}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
