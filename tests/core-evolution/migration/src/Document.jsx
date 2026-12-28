/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The head of one page: the corpus policy, title and stylesheet. */
export function Head({ title }) {
  return (
    <head>
      <meta charSet="utf-8" />
      <meta
        content="default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'"
        httpEquiv="Content-Security-Policy"
      />
      <meta content="width=device-width, initial-scale=1" name="viewport" />
      <title>{title}</title>
      <link href="pandamstyle/styles.css" rel="stylesheet" />
      <link href="gaps.css" rel="stylesheet" />
    </head>
  );
}
