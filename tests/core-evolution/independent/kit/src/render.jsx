/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { Page } from './Page.jsx';

export const name = '{{case}}';
const TITLE = '{{title}}';

const POLICY =
  "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'";

export const html = () =>
  `<!doctype html>\n${renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta content={POLICY} httpEquiv="Content-Security-Policy" />
        <meta content="width=device-width, initial-scale=1" name="viewport" />
        <title>{TITLE}</title>
        <link href="pandamstyle/styles.css" rel="stylesheet" />
      </head>
      <Page />
    </html>,
  )}\n`;
