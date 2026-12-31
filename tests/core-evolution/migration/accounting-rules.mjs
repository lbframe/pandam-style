/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
// What the accounting of the ten pages may leave different, by name. A
// difference that no entry names fails the run, and so does an entry that
// nothing needs any more.

/** The reference pages. `ssr` has two documents and two stylesheets. */
export const ACCOUNTED = [
  {
    fixture: 'CE-CORPUS-APP-SHELL-01',
    build: 'electron',
    pages: ['app-shell'],
  },
  { fixture: 'CE-CORPUS-FORMS-01', build: 'web', pages: ['forms'] },
  {
    fixture: 'CE-CORPUS-COMPONENT-LIBRARY-01',
    build: 'web',
    pages: ['component-library'],
  },
  { fixture: 'CE-CORPUS-CONTENT-01', build: 'web', pages: ['content'] },
  { fixture: 'CE-CORPUS-DATA-GRID-01', build: 'web', pages: ['data-grid'] },
  {
    fixture: 'CE-CORPUS-INTERACTION-STATES-01',
    build: 'web',
    pages: ['interaction-states'],
  },
  { fixture: 'CE-CORPUS-NOTICES-01', build: 'web', pages: ['notices'] },
  {
    fixture: 'CE-CORPUS-RTL-VERTICAL-01',
    build: 'web',
    pages: ['rtl-vertical'],
  },
  { fixture: 'CE-CORPUS-SSR-01', build: 'web', pages: ['ssr', 'ssr-route'] },
  { fixture: 'CE-CORPUS-SVG-MEDIA-01', build: 'web', pages: ['svg-media'] },
];

/** The document and the source module of each page. */
export const DOCUMENTS = {
  'app-shell': { module: 'AppShell' },
  forms: { module: 'Forms' },
  'component-library': { module: 'ComponentLibrary' },
  content: { module: 'Content' },
  'data-grid': { module: 'DataGrid' },
  'interaction-states': { module: 'InteractionStates' },
  notices: { module: 'Notices' },
  'rtl-vertical': { module: 'RtlVertical' },
  ssr: { module: 'Ssr' },
  'ssr-route': {
    module: 'Ssr',
    html: 'route.html',
    css: ['reference.css', 'route.css'],
  },
  'svg-media': { module: 'SvgMedia' },
};

/** Declarations that the page writes in another way, with the same result. */
export const REWRITES = [
  {
    id: 'font-inherit',
    page: 'forms',
    property: 'font',
    value: 'inherit',
    // The longhands that no PandamStyle property sets. They keep their initial
    // value on every element, so `inherit` gives that value too.
    missing: [
      'font-language-override',
      'font-size-adjust',
      'font-variant-emoji',
    ],
    why: 'the longhands of `font`, each with `inherit`',
  },
];

/** Longhands that only the migrated page declares, and that change nothing. */
export const ADDITIONS = [
  {
    id: 'stack-pattern',
    page: 'forms',
    values: { 'align-items': 'stretch', 'justify-content': 'flex-start' },
    why: 'the stack pattern writes what `normal` does in a flex container',
  },
  {
    id: 'mask-layer',
    page: 'svg-media',
    values: {
      '-webkit-mask-position-x': '0%',
      '-webkit-mask-position-y': '0%',
      'mask-clip': 'border-box',
      'mask-composite': 'add',
      'mask-origin': 'border-box',
    },
    why: 'a mask resource writes each longhand, here with its initial value',
  },
];

/** Properties that one kind of project has. The other build refuses them. */
export const TARGET_ONLY = { '-webkit-app-region': 'pandamstyle:electron@1' };

/** Edits that the accounting must find, or that the compiler must refuse. */
export const MUTATIONS = [
  {
    id: 'declaration dropped from a page',
    page: 'content',
    edit: {
      file: 'src/Content.jsx',
      from: "    fontStyle: 'italic',\n",
      to: '',
    },
    finds: '.quote { font-style: italic }',
  },
  {
    id: 'value changed in a page',
    page: 'notices',
    edit: {
      file: 'src/Notices.jsx',
      from: "maxWidth: token('sizes.empty-measure')",
      to: "maxWidth: token('sizes.measure')",
    },
    finds: '.empty-text { max-width: 46ch }',
  },
  {
    id: 'token missing in the definition',
    page: 'content',
    edit: {
      file: 'design.pages.js',
      from: "    link: { value: '#2f5b3a' },\n",
      to: '',
    },
    refused: 'colors.link',
  },
];
