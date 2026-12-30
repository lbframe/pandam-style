/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The pinned font of `block-font.js` with OpenType features and two variation
 * axes, made here, so that a width says what a browser applied.
 *
 * Each feature adds its own number of units to the advance of a character
 * (`GPOS`), so two features at once add both. `GRAD` adds up to 200 units, and
 * `wdth` adds up to 300 above 100% and takes up to 150 below. No outline
 * changes: the font proves which feature or axis is on, not how a real font
 * draws it.
 */

'use strict';

const { blockFont, faceOf, u16, u32 } = require('./block-font');

/** Tag -> the units that it adds. At 20px, 50 units are one pixel. */
const FEATURES = Object.fromEntries(
  (
    'afrc c2sc calt clig cv05 dlig frac fwid hist hlig jp04 jp78 kern liga ' +
    'lnum onum ordn pcap pnum pwid ruby smcp ss01 subs sups titl tnum unic zero'
  )
    .split(' ')
    .map((tag, index) => [tag, 50 * (index + 1)]),
);
const BOX = 1;

function gpos() {
  const tags = Object.keys(FEATURES);
  const count = tags.length;
  const indexes = tags.map((_, index) => index);
  const scripts = Buffer.concat([
    u16(1),
    Buffer.from('DFLT'),
    u16(8, 4, 0, 0, 0xffff, count, ...indexes),
  ]);
  const features = Buffer.concat([
    u16(count),
    ...tags.map((tag, index) =>
      Buffer.concat([Buffer.from(tag), u16(2 + 6 * count + 6 * index)]),
    ),
    ...indexes.map((index) => u16(0, 1, index)),
  ]);
  const lookups = Buffer.concat([
    u16(count, ...indexes.map((index) => 2 + 2 * count + 24 * index)),
    // One adjustment of the box: along the line, horizontal or vertical.
    ...tags.map((tag) =>
      u16(1, 0, 1, 8, 1, 10, 0x000c, FEATURES[tag], FEATURES[tag], 1, 1, BOX),
    ),
  ]);
  return Buffer.concat([
    u16(1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length),
    scripts,
    features,
    lookups,
  ]);
}

const fixed = (value) => value * 65536;
const AXES = [
  ['GRAD', 0, 0, 100],
  ['wdth', 50, 100, 200],
];
const ONE = 0x4000;

function variations() {
  return {
    fvar: Buffer.concat([
      u16(1, 0, 16, 2, AXES.length, 20, 0, 4 * AXES.length + 4),
      ...AXES.map(([tag, ...range]) =>
        Buffer.concat([Buffer.from(tag), u32(...range.map(fixed)), u16(0, 1)]),
      ),
    ]),
    // No glyph has another outline.
    gvar: Buffer.concat([
      u16(1, 0, AXES.length, 0),
      u32(28),
      u16(3, 0),
      u32(28),
      u16(0, 0, 0, 0),
    ]),
    HVAR: Buffer.concat([
      u16(1, 0),
      u32(20, 0, 0, 0),
      u16(1),
      u32(12),
      u16(1),
      u32(12 + 4 + 36),
      // The regions: GRAD up, wdth up, wdth down.
      u16(AXES.length, 3),
      u16(0, ONE, ONE, 0, 0, 0),
      u16(0, 0, 0, 0, ONE, ONE),
      u16(0, 0, 0, -ONE, -ONE, 0),
      // The deltas of the three glyphs.
      u16(3, 3, 3, 0, 1, 2),
      u16(0, 0, 0),
      u16(200, 300, -150),
      u16(200, 300, -150),
    ]),
    STAT: Buffer.concat([
      u16(1, 1, 8, AXES.length),
      u32(20),
      u16(0),
      u32(0),
      u16(2),
      ...AXES.map(([tag], index) =>
        Buffer.concat([Buffer.from(tag), u16(1, index)]),
      ),
    ]),
  };
}

/** The `@font-face` rule, family `PmsFeature`. */
const FEATURE_FONT_FACE = faceOf(
  'PmsFeature',
  blockFont({ GPOS: gpos(), ...variations() }),
  'font-stretch:50% 200%',
);

module.exports = { FEATURES, FEATURE_FONT_FACE };
