/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// #602: the reload of a page check, and the one that the client of a host starts
// at the same moment. The page is a double, with the messages of Chromium,
// Firefox and WebKit.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { readOneDocument, refusedPage, reload, Stop } from '../host-pages.mjs';

/** `answers`: what each reload does, the last one for every later one. */
function fakePage(...answers) {
  const page = new EventEmitter();
  page.reloads = 0;
  page.options = [];
  page.reload = async (options) => {
    page.options.push(options);
    const answer = answers[Math.min(page.reloads, answers.length - 1)];
    page.reloads += 1;
    return answer(page);
  };
  return page;
}

const loads = (page) => {
  page.emit('load');
  return 'loaded';
};
const fails = (text) => () => {
  throw new Error(`page.reload: ${text}\nCall log:\n  - aborted`);
};
/** The other navigation ends later than ours is aborted. */
const interrupted = (text, end) => (page) => {
  setTimeout(() => {
    end?.();
    page.emit('load');
  }, 50);
  return fails(text)();
};

const CHROMIUM = 'net::ERR_ABORTED; maybe frame was detached?';
for (const text of [
  CHROMIUM,
  'NS_BINDING_ABORTED',
  'Navigation canceled by policy check',
  'Navigation to "/" is interrupted by another navigation to "/"',
  'Protocol error (Page.reload): Not attached to an active page',
  'Navigating frame was detached',
])
  test(`a reload that another navigation aborts is asked again after it: ${text}`, async () => {
    let ended = false;
    const page = fakePage(
      interrupted(text, () => (ended = true)),
      (self) => {
        assert.ok(ended);
        return loads(self);
      },
    );
    assert.equal(await reload(page), 'loaded');
    assert.equal(page.reloads, 2);
    assert.equal(page.listenerCount('load'), 0);
  });

test('a reload that is aborted while nothing else loads the page fails', async () => {
  const page = fakePage((self) => {
    // An earlier load says nothing about this one.
    self.emit('load');
    return fails(CHROMIUM)();
  });
  await assert.rejects(reload(page, { limit: 100 }), /ERR_ABORTED/);
  assert.equal(page.reloads, 1);
  assert.equal(page.listenerCount('load'), 0);
});

for (const text of ['net::ERR_CONNECTION_REFUSED', 'Timeout 30000ms exceeded.'])
  test(`another failure stays one, although the client loads the page: ${text}`, async () => {
    const page = fakePage(interrupted(text), loads);
    await assert.rejects(reload(page), (error) => error.message.includes(text));
    assert.equal(page.reloads, 1);
  });

test('each reload has the options of the page, without the limit', async () => {
  const page = fakePage(interrupted(CHROMIUM), loads);
  const options = { waitUntil: 'domcontentloaded' };
  await reload(page, { limit: 1000, ...options });
  assert.deepEqual(page.options, [options, options]);
});

test('a page that its client loads without end fails', async () => {
  const page = fakePage(interrupted(CHROMIUM));
  await assert.rejects(reload(page), /ERR_ABORTED/);
  assert.equal(page.reloads, 5);
});

// What Next 16.3.8 answered in the CI (run 53117260872).
const NEXT_ERROR = (message, frame) =>
  `<script id="__NEXT_DATA__" type="application/json">{"err":{"name":"SyntaxError","source":"server","message":"${message}","stack":"SyntaxError: ${message}\\n    at JSON.parse (\\u003canonymous\\u003e)\\n    at ${frame} (/app/node_modules/next/dist/server/load-manifest.external.js:54:25)"}}</script>`;
const CUT = 'Unexpected end of JSON input';

test('a page is asked again only when Next read half of its manifest', () => {
  const isFinal = (status, text) =>
    refusedPage(status, 'http://127.0.0.1/', text) instanceof Stop;
  assert.equal(isFinal(500, NEXT_ERROR(CUT, 'loadManifest')), false);
  assert.equal(isFinal(404, NEXT_ERROR(CUT, 'loadManifest')), true);
  assert.equal(isFinal(500, NEXT_ERROR(CUT, 'readSettings')), true);
  assert.equal(isFinal(500, NEXT_ERROR('PMS_X', 'loadManifest')), true);
  assert.equal(isFinal(500, 'Internal Server Error'), true);
});

/** A reading for each entry: how many documents its page got, and its end. */
const readings = (...list) => {
  const read = async (onDocuments) => {
    const [documents, end] = list[Math.min(read.count, list.length - 1)];
    read.count += 1;
    onDocuments(() => documents);
    return end();
  };
  read.count = 0;
  return read;
};
const destroyed = () => {
  throw new Error('page.evaluate: Execution context was destroyed');
};

test('a page that the host loads again during the reading is read again', async () => {
  const read = readings([2, destroyed], [2, () => 'mixed'], [1, () => 'clean']);
  assert.equal(await readOneDocument(read), 'clean');
  assert.equal(read.count, 3);
});

test('a page whose first load the host aborts is read again', async () => {
  const aborted = () => {
    throw new Error(
      'page.goto: Navigation to "/" is interrupted by another navigation to "/"',
    );
  };
  const read = readings([1, aborted], [1, () => 'clean']);
  assert.equal(await readOneDocument(read), 'clean');
  assert.equal(read.count, 2);
});

test('a failure on one document is not read again', async () => {
  const read = readings([1, destroyed], [1, () => 'clean']);
  await assert.rejects(readOneDocument(read), /context was destroyed/);
  assert.equal(read.count, 1);
});

test('a page that the host never stops loading fails with its last reading', async () => {
  const read = readings([2, destroyed]);
  await assert.rejects(readOneDocument(read, 30), /context was destroyed/);
  assert.ok(read.count > 1);
});
