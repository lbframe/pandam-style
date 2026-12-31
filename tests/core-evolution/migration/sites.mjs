/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The servers of the judged pages, and the browsers that open them (CE-14.2).
// `openState` of check-references.mjs opens each page of each engine: here is
// only what gives another engine the same calls as Chromium.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openState, serve } from '../check-references.mjs';
import { repo } from './build.mjs';

/** The migrated page that stands for each document of a reference. */
export const HOME = 'reference.html';
export const ROUTE = 'route.html';
const STYLES = 'pandamstyle/styles.css';

const site = async (dir, csp, overrides) => {
  const { server, origin } = await serve(dir, csp, overrides);
  return { origin, close: () => server.close() };
};

/** The reference page, as the corpus has it. */
export const referenceSite = (fixture, { css = '', files = {} } = {}) => {
  const dir = path.join(repo, path.dirname(fixture.inputs[0].path));
  const own = fs.readFileSync(path.join(dir, 'reference.css'), 'utf8');
  return site(dir, fixture.csp, { ...files, 'reference.css': own + css });
};

/**
 * The static files of a build, under the names of the reference documents.
 * `css` is added to the stylesheet and `html` changes each document.
 */
export function migratedSite(
  root,
  { page, fixture },
  { css = '', html = (text) => text } = {},
) {
  const dist = path.join(root, 'dist');
  const read = (name) => fs.readFileSync(path.join(dist, name), 'utf8');
  const route = `${page}-route.html`;
  return site(dist, fixture.csp, {
    [HOME]: html(read(`${page}.html`)),
    ...(fs.existsSync(path.join(dist, route))
      ? { [ROUTE]: html(read(route)) }
      : {}),
    [STYLES]: read(STYLES) + css,
  });
}

/** The server of the application, which renders each request. */
export function applicationSite(root, { fixture }, development = false) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      CSP: fixture.csp,
      ...(development ? { NODE_ENV: 'development' } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let errors = '';
    child.stderr.on('data', (data) => (errors += data));
    child.on('exit', () => reject(new Error(`no server: ${errors}`)));
    child.stdout.once('data', (data) =>
      resolve({
        origin: String(data).trim(),
        hydrates: true,
        close: () => child.kill(),
      }),
    );
  });
}

export const hydrated = (page) =>
  page.waitForFunction(
    () => performance.getEntriesByName('hydrated').length > 0,
  );

/** A real click on the link of the other route, or the button of the history. */
export async function showRoute(page, way) {
  if (way === 'back') await page.goBack();
  else await page.click('[data-testid="tab-settings"]');
  const shown = way === 'back' ? 'home' : 'settings';
  await page.waitForSelector(`[data-testid="${shown}"]`);
}

/**
 * The end of the state: the pointer is on its target, and no transition runs.
 * On a loaded machine the wait of the judge alone can end before both.
 */
async function settle(page, { state, target }) {
  if (target != null && /^pointer-/.test(state))
    await page.waitForFunction(
      (id) => document.querySelector(`[data-testid="${id}"]`).matches(':hover'),
      target,
    );
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const running = document
      .getAnimations()
      .filter((animation) => animation.transitionProperty != null);
    await Promise.all(running.map(({ finished }) => finished.catch(() => {})));
  });
}

/** Opens one document in one state: `task` gets what the judge measures. */
export async function withPage(browser, from, fixture, a, document, task) {
  // The second route of a hydrated application is reached from the first one.
  const navigates = from.hydrates && document === ROUTE;
  const session = await openState(
    browser,
    from.origin,
    fixture,
    a,
    navigates ? HOME : document,
  );
  try {
    if (from.hydrates) await hydrated(session.page);
    if (navigates) {
      await showRoute(session.page);
      const { path: file } = fixture.inputs.find((i) =>
        i.path.endsWith(`/${ROUTE}`),
      );
      session.pageText = fs.readFileSync(path.join(repo, file), 'utf8');
    }
    await settle(session.page, a);
    return await task(session);
  } finally {
    await session.context.close();
  }
}

// ---------------------------------------------------------------------------
// The other engines.

const accessibility = async (page, selector) => {
  const root = await page.$(selector);
  const node = await page.accessibility.snapshot({
    root,
    interestingOnly: false,
  });
  return {
    nodes: [
      {
        role: { value: node?.role },
        name: { value: node?.name },
        ignored: node == null,
      },
    ],
  };
};

/** What the judge asks of the DevTools protocol, for an engine without it. */
const protocolOf = (page, trees = new Map()) => ({
  async send(method, params) {
    switch (method) {
      case 'DOM.getDocument':
        return { root: { nodeId: null } };
      case 'DOM.querySelector':
        return { nodeId: params.selector };
      case 'Accessibility.getPartialAXTree':
        // The role and the name are two questions. WebKit can close a page
        // whose tree is read twice, so one reading answers both.
        if (!trees.has(params.nodeId))
          trees.set(params.nodeId, accessibility(page, params.nodeId));
        return trees.get(params.nodeId);
      case 'Emulation.setEmulatedMedia':
        // The WebKit of the floor has no such emulation: both pages stay at rest.
        return page.emulateMedia({ contrast: 'more' }).catch(() => {});
      default:
        throw new Error(`the judge asks for ${method}`);
    }
  },
});

// Firefox writes the name of the policy with hyphens.
function sameWords(page) {
  const on = page.on.bind(page);
  page.on = (event, handler) =>
    on(
      event,
      event !== 'console'
        ? handler
        : (message) =>
            handler({
              type: () => message.type(),
              text: () =>
                message
                  .text()
                  .replace(
                    /Content-Security-Policy/g,
                    'Content Security Policy',
                  ),
            }),
    );
  return page;
}

// Electron opens windows, not contexts: size and touch go through the protocol.
async function windowContext(engine, { viewport, hasTouch }) {
  const page = await engine.newPage({ javaScript: true });
  const own = page.context();
  const cdp = await own.newCDPSession(page);
  await page.setViewportSize(viewport);
  if (hasTouch) {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    page.tap = async (selector) => {
      const { x, y, width, height } = await page
        .locator(selector)
        .boundingBox();
      const touchPoints = [{ x: x + width / 2, y: y + height / 2 }];
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints,
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    };
  }
  // The judge opens a blank page beside this one, for the color of the canvas,
  // and closes it.
  own.newPage = () => engine.newPage({ javaScript: true });
  return {
    newPage: async () => page,
    newCDPSession: async () => cdp,
    close: () => page.close(),
  };
}

/** An engine of tools/pms/engines.mjs with the calls that the judge makes. */
export const judgedEngine = (engine) => ({
  async newContext(options) {
    if (engine.newContext == null) return windowContext(engine, options);
    const own = await engine.newContext(options);
    if (engine.name === 'chromium') return own;
    return {
      newPage: async () => sameWords(await own.newPage()),
      newCDPSession: async (page) => protocolOf(page),
      close: () => own.close(),
    };
  },
});
