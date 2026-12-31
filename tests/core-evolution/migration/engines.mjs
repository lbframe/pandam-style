/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The pages in the engines of tools/pms/engines.mjs (CE-14.2): the assertions
// of the corpus and the boxes and styles of each state. An engine that lacks
// something is judged against the reference in that engine.

import { rowStatus } from '../check-references.mjs';
import { pool } from './build.mjs';
import { ENGINE_FAULT, judgeEngineFault } from './faults.mjs';
import {
  WIDTH,
  compareCell,
  isCascade,
  isVocabulary,
  judgeAssertion,
  judgeReference,
  mergeStyles,
  openSites,
} from './judge.mjs';
import { cellsOf } from './pages.mjs';
import { judgedEngine } from './sites.mjs';

/** The engines of the record. Electron runs in the `browsers` job. */
export const RECORDED = ['firefox', 'webkit', 'webkit-floor'];

const measured = (results) =>
  JSON.stringify(results.map((r) => [r.kind, r.measured]));

async function judgeRow(browser, sites, context, a) {
  const results = await judgeAssertion(browser, sites, context, a);
  const status = rowStatus(a.case, results);
  if (status === 'pass') return { id: a.id, status };
  const reference = await judgeReference(browser, sites, context, a);
  // Without its own verdict, the reference is inside the measurement.
  const same = reference != null && measured(reference) === measured(results);
  return {
    id: a.id,
    status: same ? 'as-reference' : status,
    results: results.filter((r) => !r.ok),
    ...(same || reference == null
      ? {}
      : { reference: reference.filter((r) => !r.ok) }),
  };
}

async function judgePage(browser, root, context) {
  const { fixture, page, profile } = context;
  const sites = await openSites(root, context);
  try {
    const rows = fixture.assertions.filter(
      (a) => a.case !== 'negative' && !isVocabulary(a) && !isCascade(a),
    );
    // These run alone: the judge compares two layouts around a rotating
    // spinner for a focus ring, and Firefox gives the pointer to one page.
    const isAlone = ({ state, expect }) =>
      expect?.focusOrder != null || /^pointer-/.test(state);
    const each = async (list, judge) => {
      const done = new Map();
      for (const width of [1, WIDTH])
        await pool(
          list.filter((one) => isAlone(one) === (width === 1)),
          width,
          async (one) => done.set(one, await judge(one)),
        );
      return list.map((one) => done.get(one));
    };
    const assertions = await each(rows, (a) =>
      judgeRow(browser, sites, context, a),
    );
    const states = await each(cellsOf(context, fixture), async (cell) => {
      const { elements } = await compareCell(
        browser,
        sites,
        context,
        cell,
        false,
      );
      return { ...cell, ...elements };
    });
    return {
      page,
      profile,
      assertions,
      ...mergeStyles(states),
    };
  } finally {
    sites.close();
  }
}

/**
 * Every page in one engine of launchEngine, which it closes. `roots` has one
 * build for each profile.
 */
export async function judgeEngine(engine, roots, contexts) {
  const { name } = engine;
  const browser = judgedEngine(engine);
  try {
    const pages = [];
    for (const context of contexts) {
      const started = Date.now();
      pages.push(await judgePage(browser, roots[context.profile], context));
      console.log(
        `${name}: ${context.page}, ${Math.round((Date.now() - started) / 1000)} s`,
      );
    }
    const faulty = contexts.find((c) => c.page === ENGINE_FAULT.page);
    return {
      engine: name,
      version: engine.version,
      ...(engine.chromium == null ? {} : { chromium: engine.chromium }),
      pages,
      ...(faulty == null
        ? {}
        : {
            fault: {
              id: ENGINE_FAULT.id,
              boxes: await judgeEngineFault(
                browser,
                roots[faulty.profile],
                faulty,
              ),
            },
          }),
    };
  } finally {
    await engine.close();
  }
}
