/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// A page that a host replaces at once tells the console of a refused style and
// loses its event. WebKit gives no hash of the text: this is what the check can
// still tell there. The page is a double, with the records and the messages that
// WebKit 26.4 and Chromium give for such a page.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { HOST_STYLES, observeStyles } from '../style-policy.mjs';

const WEBKIT =
  "Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy.";
const WEBKIT_FILE =
  'Refused to load http://other.invalid/a.css because it does not appear in the style-src directive of the Content Security Policy.';
const chromium = (text) =>
  `Applying inline style violates the following Content Security Policy directive 'style-src-elem 'self''. Either the 'unsafe-inline' keyword, a hash ('sha256-${createHash('sha256').update(text).digest('base64')}'), or a nonce is required.`;

const CSS = '.a { color: red }';
// The text of an element, which no event told.
const SEEN = 'color: red';
const element = { kind: 'style element', what: CSS, by: '' };
const OVERLAY = { ...element, where: 'rsbuild-error-overlay > style' };
const OTHER = { ...element, where: 'style' };
const eventOf = (one) => ({
  ...one,
  kind: 'violation style-src-elem',
  what: `inline ${one.what}`,
});

/** What `problems` says of `pages`: for each one, its records and messages. */
async function problemsOf(...pages) {
  const list = [];
  const say = [];
  const add = (page, records) =>
    list.push(...records.map((one) => ({ by: '', ...one, page })));
  const answers = {
    KEPT: () => ({ list: [...list], texts: [CSS], seen: [SEEN] }),
    NOW: () => ({ applied: [], adopted: 0, foreign: [] }),
    // The three styles that the check adds to the page that stays.
    CONTROLS() {
      const where = ['style', 'i#pms-control', 'link'];
      const what = ['inline --pms-control: element', 'inline ', 'pms-control'];
      add(
        `page-${pages.length - 1}`,
        ['elem', 'attr', 'elem'].map((type, at) => ({
          kind: `violation style-src-${type}`,
          where: where[at],
          what: at === 2 ? 'https://pms-control.invalid/' : what[at],
        })),
      );
      for (const text of [WEBKIT, WEBKIT, WEBKIT_FILE]) say[0](text);
    },
  };
  const styles = await observeStyles({
    page: { evaluate: async (run) => (answers[run.name] ?? (() => true))() },
    beforeScripts: async () => {},
  });
  say.push((text) => styles.refuses(text));
  for (const [at, { records = [], messages = [] }] of pages.entries()) {
    assert.equal(styles.refuses(`pms-page page-${at}`), false);
    add(`page-${at}`, records);
    for (const text of messages) assert.equal(styles.refuses(text), true);
  }
  const until = async (isDone, label) => {
    for (let turn = 0; turn < 3; turn++) if (await isDone()) return;
    throw new Error(label);
  };
  return styles.problems(until, HOST_STYLES.rsbuild.development);
}

const heard = { records: [OVERLAY, eventOf(OVERLAY)], messages: [WEBKIT] };
const lost = { records: [OVERLAY], messages: [WEBKIT] };
const withoutEvent = (text) => [
  `a refusal in the console without an event: ${text}`,
];

test('a page that stays has an event for each message', async () => {
  assert.deepEqual(await problemsOf(heard), []);
  assert.deepEqual(await problemsOf(lost), withoutEvent(WEBKIT_FILE));
});

test('a page that was replaced can lose the event of a style that it shows', async () => {
  assert.deepEqual(await problemsOf(lost, heard), []);
  assert.deepEqual(await problemsOf(lost, lost, {}), []);
});

test('a replaced page excuses nothing in the page that stays', async () => {
  assert.deepEqual(await problemsOf(lost, lost), withoutEvent(WEBKIT_FILE));
  // Nor does an event that another page has too many.
  const more = { records: [OVERLAY, eventOf(OVERLAY)] };
  assert.deepEqual(await problemsOf(more, lost), withoutEvent(WEBKIT_FILE));
});

test('a style that is not of the host is a problem in a replaced page', async () => {
  assert.deepEqual(
    await problemsOf({ records: [OTHER], messages: [WEBKIT] }, {}),
    [`style element, style: ${CSS} ()`],
  );
});

test('a message that no element explains is a problem in a replaced page', async () => {
  const unseen = { messages: [WEBKIT] };
  assert.deepEqual(await problemsOf(unseen, {}), withoutEvent(WEBKIT));
  // Beside a style that has its event, and beside one that lost it.
  for (const { records } of [heard, lost])
    assert.deepEqual(
      await problemsOf({ records, messages: [WEBKIT, WEBKIT] }, {}),
      withoutEvent(WEBKIT),
    );
});

test('a refused file is a problem in a replaced page', async () => {
  assert.deepEqual(
    await problemsOf({ records: [OVERLAY], messages: [WEBKIT_FILE] }, {}),
    withoutEvent(WEBKIT_FILE),
  );
});

test('Chromium tells by the hash which style lost its event', async () => {
  const known = { records: [OVERLAY], messages: [chromium(CSS)] };
  const unknown = { records: [OVERLAY], messages: [chromium('.b {}')] };
  assert.deepEqual(await problemsOf(known, {}), []);
  assert.deepEqual(
    await problemsOf(unknown, {}),
    withoutEvent(chromium('.b {}')),
  );
});

// An element that left the page before its event gives it to the document.
const ATTRIBUTE = {
  kind: 'style attribute',
  where: 'rsbuild-error-overlay > div',
  what: SEEN,
};
const gone = (type) => ({
  kind: `violation style-src-${type}`,
  where: '#document',
  what: 'inline ',
  by: 'http://127.0.0.1/overlay.js:353',
});
const goneLine = (type) =>
  `violation style-src-${type}, #document: inline  (http://127.0.0.1/overlay.js:353)`;

test('an event of the document is of a style of the host that left the page', async () => {
  const records = [OVERLAY, ATTRIBUTE, gone('attr'), gone('elem')];
  assert.deepEqual(
    await problemsOf({ records, messages: [WEBKIT, WEBKIT] }),
    [],
  );
});

test('an event of the document that no style of the host explains is a problem', async () => {
  for (const records of [
    [gone('attr')],
    // Another kind, one too many, a style that has its own event, another page.
    [OVERLAY, eventOf(OVERLAY), gone('attr')],
    [ATTRIBUTE, gone('attr'), gone('attr')],
  ])
    assert.deepEqual(await problemsOf({ records }), [goneLine('attr')]);
  assert.deepEqual(
    await problemsOf({ records: [OVERLAY, eventOf(OVERLAY), gone('elem')] }),
    [goneLine('elem')],
  );
  assert.deepEqual(
    await problemsOf({ records: [ATTRIBUTE] }, { records: [gone('attr')] }),
    [goneLine('attr')],
  );
  // A style that is not of the host stays a problem, with its event.
  assert.deepEqual(await problemsOf({ records: [OTHER, gone('elem')] }), [
    `style element, style: ${CSS} ()`,
    goneLine('elem'),
  ]);
});

test('Chromium tells by the hash which style left the page', async () => {
  const messages = [chromium(SEEN)];
  const records = [ATTRIBUTE, gone('attr')];
  assert.deepEqual(await problemsOf({ records, messages }), []);
  assert.deepEqual(
    await problemsOf({ records, messages: [chromium('color: blue')] }),
    withoutEvent(chromium('color: blue')),
  );
  // Without such an event, the text of an element explains no message.
  assert.deepEqual(
    await problemsOf({ records: [ATTRIBUTE], messages }),
    withoutEvent(chromium(SEEN)),
  );
});
