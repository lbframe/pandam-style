/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  arr,
  constant,
  CONTEXT_EFFECTS,
  CONTEXT_ENTITY,
  CONTEXT_LEVELS,
  CONTEXT_REFERENCE_ENTITY,
  CONTEXT_SECTIONS,
  enumOf,
  int,
  nullable,
  obj,
  oneOf,
  PAGE_INPUT,
  REVISION_INPUT,
  str,
} from '../schemas.js';

const FILE_INDEX = obj({ kind: constant('file-index'), index: int(0) });
const FILE_NONE = obj({ kind: constant('none') });
const FILE_NAME = obj({
  kind: constant('file'),
  file: str(4096, { minLength: 1 }),
});
const LINE = obj({ line: int(1) });

const CURSOR = { type: 'string', format: 'sha256' };

function contextInput(entity, file) {
  return obj(
    {
      rev: REVISION_INPUT,
      task: obj(
        {
          files: arr(file, 32),
          regions: arr(obj({ file, start: LINE, end: LINE }), 32),
          diagnostics: arr(obj({ kind: constant('index'), index: int(0) }), 32),
          entities: arr(entity, 32),
          objective: obj(
            {
              intent: enumOf([
                'compose',
                'repair',
                'extend',
                'audit',
                'migrate',
              ]),
              text: str(256, { minLength: 1 }),
            },
            [],
          ),
        },
        [],
      ),
      level: enumOf(CONTEXT_LEVELS),
      since: CURSOR,
      budget: obj({ bytes: int(1024, 2097152), items: int(1, 256) }, ['bytes']),
      page: PAGE_INPUT,
    },
    ['rev', 'task', 'budget'],
  );
}

export const CONTEXT_INPUT = contextInput(
  CONTEXT_ENTITY,
  oneOf(FILE_NAME, FILE_INDEX, FILE_NONE),
);
export const CONTEXT_REFERENCE = contextInput(
  CONTEXT_REFERENCE_ENTITY,
  oneOf(FILE_INDEX, FILE_NONE),
);
export const CONTEXT_VERSION = 5;

const counts = {
  total: int(0),
  bytes: int(0),
  before: int(0),
  returned: int(0),
  withheld: int(0, 1),
  after: int(0),
};
const limit = obj({ requested: int(1), limit: int(1), used: int(0) });
const resolution = {
  given: int(0, 32),
  resolved: int(0, 32),
  unresolved: arr(int(0, 31), 32),
};
export const CONTEXT_SUMMARY = obj({
  contextVersion: constant(CONTEXT_VERSION),
  level: enumOf(CONTEXT_LEVELS),
  inputs: obj({
    files: obj(resolution),
    regions: obj({ ...resolution, grain: constant('file') }),
    diagnostics: obj({ given: int(0, 32) }),
    entities: obj(resolution),
    objective: obj({
      terms: int(0, 16),
      unmatchedTerms: arr(int(0, 15), 16),
      matches: int(0),
      taken: int(0, 8),
    }),
  }),
  usage: oneOf(
    obj({ state: constant('not-requested') }),
    obj({
      state: constant('unavailable'),
      reason: constant('usage-unavailable'),
    }),
    obj({
      state: constant('observed'),
      files: int(0, 64),
      observed: int(0, 64),
    }),
  ),
  essential: obj({
    state: enumOf(['complete', 'split']),
    ...counts,
    largest: int(0),
  }),
  sections: obj(
    Object.fromEntries(
      CONTEXT_SECTIONS.map((section) => [
        section,
        oneOf(
          obj({ state: constant('listed'), ...counts }),
          obj({ state: constant('not-requested') }),
          ...(section === 'violation'
            ? [
                obj({
                  state: constant('unavailable'),
                  reason: constant('not-validated'),
                }),
              ]
            : []),
          ...(section === 'convention' || section === 'import'
            ? [
                obj({
                  state: constant('unavailable'),
                  reason: enumOf(['usage-unavailable', 'no-file-input']),
                }),
              ]
            : []),
        ),
      ]),
    ),
  ),
  violations: oneOf(
    obj({ state: constant('not-validated') }),
    obj({
      state: constant('listed'),
      total: int(0),
      errors: int(0),
      inScope: int(0),
    }),
  ),
  cursor: nullable(CURSOR),
  delta: oneOf(
    obj({ state: constant('not-requested') }),
    obj({ state: constant('fresh'), reason: constant('base-unavailable') }),
    obj({
      state: constant('delta'),
      base: CURSOR,
      effect: enumOf(['none', ...CONTEXT_EFFECTS]),
      held: int(0),
      total: int(0),
      kept: int(0),
      added: int(0),
      updated: int(0),
      invalidated: int(0),
      removed: int(0),
    }),
  ),
  budget: obj({
    unit: constant('record-bytes'),
    bytes: limit,
    items: limit,
    ceiling: int(1),
  }),
  next: enumOf(['none', 'continue', 'read-withheld']),
});
