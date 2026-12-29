/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

import type { MediaQueryRule } from './media-query';

import { MediaQuery } from './media-query.js';
import { CompositeValue } from '../../atomic/preprocess-rules/CompositeValue';
import { mediaQueryReaderOf, readWidthSpan, widthReaderOf } from '../rules';

export function lastMediaQueryWinsTransform(
  styles: Object,
  conditions?: Object,
): Object {
  return dfsProcessQueries(styles, 0, '', conditions);
}

function combineMediaQueryWithNegations(
  current: MediaQuery,
  negations: MediaQuery[],
): MediaQuery {
  if (negations.length === 0) {
    return current;
  }

  let combinedAst;

  if (current.queries.type === 'or') {
    combinedAst = {
      type: 'or',
      rules: current.queries.rules.map((rule) => ({
        type: 'and',
        rules: [
          rule,
          ...negations.map((mq) => ({ type: 'not', rule: mq.queries })),
        ],
      })),
    };
  } else {
    combinedAst = {
      type: 'and',
      rules: [
        current.queries,
        ...negations.map((mq) => ({ type: 'not', rule: mq.queries })),
      ],
    } as const;
  }

  return new MediaQuery(combinedAst as $FlowFixMe as MediaQueryRule);
}

function dfsProcessQueries(
  obj: { [key: string]: any },
  depth: number,
  parent: string,
  conditions: Object | void,
): {
  [key: string]: any,
} {
  if (Array.isArray(obj)) {
    // Ignore `firstThatWorks` arrays
    return obj;
  }
  const result: { [key: string]: any } = {};

  Object.entries(obj).forEach(([key, value]) => {
    if (
      typeof value === 'object' &&
      value !== null &&
      !(value instanceof CompositeValue)
    ) {
      result[key] = dfsProcessQueries(value, depth + 1, key, conditions);
    } else {
      result[key] = value;
    }
  });

  if (
    depth >= 1 &&
    Object.keys(result).some((key) => key.startsWith('@media '))
  ) {
    const mediaKeys = Object.keys(result).filter((key) =>
      key.startsWith('@media '),
    );

    // Let the cascade compare nested width rules. Subtracting a wider rule
    // from a narrower one (or the reverse) here would decide the winner before
    // the two rules reach the comparator, and could erase a rule altogether.
    let widths = null;
    if (mediaKeys.length > 1 && (depth > 1 || /^(?:@|:|\[)/.test(parent))) {
      const candidates = mediaKeys.filter((key) => /width/i.test(key));
      if (candidates.length > 1) {
        const read =
          conditions == null ? readWidthSpan : widthReaderOf(conditions);
        const ordered = candidates.filter((key) => read(key) != null);
        if (ordered.length > 1) widths = new Set(ordered);
      }
    }

    const parse =
      conditions == null
        ? (key) => MediaQuery.parser.parseToEnd(key)
        : mediaQueryReaderOf(conditions);
    const queries = mediaKeys.map(parse);

    for (let i = 0; i < mediaKeys.length; i++) {
      const currentKey = mediaKeys[i];
      const currentValue = result[currentKey];

      const later = queries.slice(i + 1);
      const exclusive = widths?.has(currentKey)
        ? later.filter((_, j) => !widths?.has(mediaKeys[i + j + 1]))
        : later;
      const combinedQuery = combineMediaQueryWithNegations(
        queries[i],
        exclusive,
      );

      const newMediaKey = combinedQuery.toString();

      delete result[currentKey];
      result[newMediaKey] = currentValue;
    }
  }

  return result;
}
