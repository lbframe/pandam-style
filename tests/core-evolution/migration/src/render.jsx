/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { AppShell } from './AppShell.jsx';
import { Extras } from './Extras.jsx';
import { Forms } from './Forms.jsx';

const page = (Page) => () =>
  `<!doctype html>\n${renderToStaticMarkup(<Page />)}\n`;

export const pages = {
  'app-shell': page(AppShell),
  forms: page(Forms),
  extras: page(Extras),
};
