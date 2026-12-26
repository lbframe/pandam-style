/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * What an agent reads about the revisions of a development server: the owner's
 * `session.status`, and the CSS update that the page itself receives. A revision
 * is settled once it is invalid, or valid with its CSS sent to the page.
 */
export function observeRevisions(server, connect) {
  const styled = new Set();
  const { hot } = server.environments.client;
  const send = hot.send.bind(hot);
  hot.send = (event, data) => {
    if (event === 'pandamstyle:css-update')
      styled.add(data.revision.revisionId);
    return send(event, data);
  };
  let dispatch = null;
  async function current() {
    if (dispatch == null) {
      dispatch = connect();
      await dispatch('session.attach', { protocolVersions: [1] });
    }
    const status = await dispatch('session.status', {});
    assert.equal(status.outcome, 'success', JSON.stringify(status));
    return {
      revisionId: status.identities.revision.revisionId,
      validity: status.result.validity,
    };
  }
  async function settledAfter(revisionId, description) {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const now = await current();
      if (
        now.revisionId > revisionId &&
        (now.validity === 'invalid' ||
          (now.validity === 'valid' && styled.has(now.revisionId)))
      )
        return now;
      await delay(20);
    }
    return assert.fail(`timed out waiting for ${description}`);
  }
  return { current, settledAfter };
}
