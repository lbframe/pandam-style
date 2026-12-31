/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { AppShell } from './AppShell.jsx';
import { ComponentLibrary } from './ComponentLibrary.jsx';
import { Content } from './Content.jsx';
import { DataGrid } from './DataGrid.jsx';
import { Extras } from './Extras.jsx';
import { Forms } from './Forms.jsx';
import { InteractionStates } from './InteractionStates.jsx';
import { Notices } from './Notices.jsx';
import { RtlVertical } from './RtlVertical.jsx';
import { SsrApp, home } from './Ssr.jsx';
import { route } from './SsrSettings.jsx';
import { SvgMedia } from './SvgMedia.jsx';

const page = (Page) => () =>
  `<!doctype html>\n${renderToStaticMarkup(<Page />)}\n`;

const ROUTES = { '/': home, '/settings': route };

/** What the server answers for one route. Without `entry`, no script runs. */
export function renderRoute(path, entry) {
  if (ROUTES[path] == null) return null;
  const { title, Main } = ROUTES[path];
  const html = renderToString(
    <SsrApp Main={Main} entry={entry} path={path} title={title} />,
  );
  return `<!doctype html>\n${html}\n`;
}

export const pages = {
  'app-shell': page(AppShell),
  forms: page(Forms),
  'component-library': page(ComponentLibrary),
  content: page(Content),
  'data-grid': page(DataGrid),
  'interaction-states': page(InteractionStates),
  notices: page(Notices),
  'rtl-vertical': page(RtlVertical),
  ssr: () => renderRoute('/'),
  'ssr-route': () => renderRoute('/settings'),
  'svg-media': page(SvgMedia),
  extras: page(Extras),
};
