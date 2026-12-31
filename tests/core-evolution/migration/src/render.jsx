/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { AppShell } from './AppShell.jsx';
import { ComponentLibrary } from './ComponentLibrary.jsx';
import { Content } from './Content.jsx';
import { DataGrid } from './DataGrid.jsx';
import { Extras } from './Extras.jsx';
import { Forms } from './Forms.jsx';
import { InteractionStates } from './InteractionStates.jsx';
import { Notices } from './Notices.jsx';
import { RtlVertical } from './RtlVertical.jsx';
import { SsrHome, SsrSettings } from './Ssr.jsx';
import { SvgMedia } from './SvgMedia.jsx';

const page = (Page) => () =>
  `<!doctype html>\n${renderToStaticMarkup(<Page />)}\n`;

export const pages = {
  'app-shell': page(AppShell),
  forms: page(Forms),
  'component-library': page(ComponentLibrary),
  content: page(Content),
  'data-grid': page(DataGrid),
  'interaction-states': page(InteractionStates),
  notices: page(Notices),
  'rtl-vertical': page(RtlVertical),
  ssr: page(SsrHome),
  'ssr-route': page(SsrSettings),
  'svg-media': page(SvgMedia),
  extras: page(Extras),
};
