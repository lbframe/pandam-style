/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A font pinned by its source: a TrueType font in which every glyph advances
 * by half an em. At `font-size: 20px` each character is 10px wide, on every
 * machine, so a line-layout test can state line counts and widths.
 *
 * It maps printable ASCII, the Hebrew letters, the hyphen to the ellipsis and
 * 64 CJK ideographs, so that left-to-right, right-to-left and ideographic text
 * wrap with the same advance.
 */

'use strict';

const RANGES = [
  [0x21, 0x7e],
  [0x05d0, 0x05ea],
  [0x2010, 0x2026],
  [0x4e00, 0x4e3f],
];

const u16 = (...values) => {
  const out = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => out.writeUInt16BE(v & 0xffff, i * 2));
  return out;
};
const u32 = (...values) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => out.writeUInt32BE(v >>> 0, i * 4));
  return out;
};

// Format 4: the space is glyph 2 (empty), every other mapped code is glyph 1.
function cmap() {
  const segments = [
    { start: 0x20, end: 0x20, delta: 2 - 0x20 },
    ...RANGES.map(([start, end]) => ({ start, end, listed: true })),
    { start: 0xffff, end: 0xffff, delta: 1 },
  ];
  const count = segments.length;
  let listed = 0;
  const offsets = segments.map((segment, i) => {
    if (segment.listed !== true) return 0;
    const offset = 2 * (count - i + listed);
    listed += segment.end - segment.start + 1;
    return offset;
  });
  const power = 2 ** Math.floor(Math.log2(count));
  const length = 16 + 8 * count + 2 * listed;
  return Buffer.concat([
    u16(0, 1, 3, 1),
    u32(12),
    u16(4, length, 0, 2 * count, 2 * power, Math.log2(power)),
    u16(2 * (count - power)),
    u16(...segments.map((s) => s.end)),
    u16(0),
    u16(...segments.map((s) => s.start)),
    u16(...segments.map((s) => s.delta ?? 0)),
    u16(...offsets),
    u16(...new Array(listed).fill(1)),
  ]);
}

// One contour: the box (50, 0) to (450, 700).
const GLYPH = Buffer.concat([
  u16(1, 50, 0, 450, 700, 3, 0),
  Buffer.from([1, 1, 1, 1]),
  u16(50, 0, 400, 0),
  u16(0, 700, 0, -700),
]);

function names() {
  const records = [
    [1, 'PmsBlock'],
    [2, 'Regular'],
    [4, 'PmsBlock'],
    [6, 'PmsBlock'],
  ];
  const texts = records.map(([, text]) =>
    Buffer.from(text, 'utf16le').swap16(),
  );
  let offset = 0;
  return Buffer.concat([
    u16(0, records.length, 6 + 12 * records.length),
    ...records.map(([id], i) => {
      const record = u16(3, 1, 0x409, id, texts[i].length, offset);
      offset += texts[i].length;
      return record;
    }),
    ...texts,
  ]);
}

function tables() {
  return {
    'OS/2': Buffer.concat([
      u16(4, 500, 400, 5, 0),
      u16(650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0),
      Buffer.alloc(10),
      u32(1, 0, 0, 0),
      Buffer.from('PMS '),
      u16(0x40, 0x20, 0xffff, 800, -200, 0, 800, 200),
      u32(1, 0),
      u16(500, 700, 0, 32, 0),
    ]),
    cmap: cmap(),
    glyf: GLYPH,
    head: Buffer.concat([
      u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5),
      u16(0, 1000),
      u32(0, 0, 0, 0),
      u16(0, -200, 500, 800, 0, 8, 2, 0, 0),
    ]),
    hhea: Buffer.concat([
      u32(0x00010000),
      u16(800, -200, 0, 500, 0, 0, 500, 1, 0, 0, 0, 0, 0, 0, 0, 3),
    ]),
    hmtx: u16(500, 0, 500, 50, 500, 0),
    loca: u16(0, 0, GLYPH.length / 2, GLYPH.length / 2),
    maxp: Buffer.concat([
      u32(0x00010000),
      u16(3, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0),
    ]),
    name: names(),
    post: Buffer.concat([
      u32(0x00030000, 0),
      u16(-100, 50),
      u32(1, 0, 0, 0, 0),
    ]),
  };
}

const pad = (data) =>
  Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);

function checksum(data) {
  const padded = pad(data);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) {
    sum = (sum + padded.readUInt32BE(i)) >>> 0;
  }
  return sum;
}

function blockFont(more = {}) {
  const entries = Object.entries({ ...tables(), ...more }).sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  const count = entries.length;
  const power = 2 ** Math.floor(Math.log2(count));
  let offset = 12 + 16 * count;
  const directory = entries.map(([tag, data]) => {
    const record = Buffer.concat([
      Buffer.from(tag),
      u32(checksum(data), offset, data.length),
    ]);
    offset += pad(data).length;
    return record;
  });
  return Buffer.concat([
    u32(0x00010000),
    u16(count, 16 * power, Math.log2(power), 16 * (count - power)),
    ...directory,
    ...entries.map(([, data]) => pad(data)),
  ]);
}

const faceOf = (family, font, more = '') =>
  `@font-face{font-family:${family};src:url(data:font/ttf;base64,${font.toString('base64')});${more}}`;

/** The `@font-face` rule of the pinned font, family `PmsBlock`. */
const BLOCK_FONT_FACE = faceOf('PmsBlock', blockFont());

module.exports = { BLOCK_FONT_FACE, blockFont, faceOf, u16, u32 };
