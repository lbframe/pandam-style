/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const POLICY = "style-src 'self'; img-src 'self'; font-src 'self'";

/**
 * The head of one page: the corpus policy, title and stylesheet. A page that a
 * server renders may have scripts, and `entry` is the one that hydrates it.
 */
export function Head({ title, scripts, entry }) {
  return (
    <head>
      <meta charSet="utf-8" />
      <meta
        content={`default-src 'none'; ${scripts ? "script-src 'self'; " : ''}${POLICY}`}
        httpEquiv="Content-Security-Policy"
      />
      <meta content="width=device-width, initial-scale=1" name="viewport" />
      <title>{title}</title>
      <link href="pandamstyle/styles.css" rel="stylesheet" />
      {entry == null ? null : <script async src={entry} type="module" />}
    </head>
  );
}
