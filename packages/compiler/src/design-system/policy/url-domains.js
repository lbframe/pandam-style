/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - what a definition can load (CE-09.2): files of the project,
 * addresses of declared origins, and variables that the host defines.
 *
 * Only a resource names one of them, and `cssUrl` alone writes a `url()`. A
 * file is written by the digest of its bytes, so neither its name nor its place
 * reaches the stylesheet. Nothing here reads a file or opens an address: `tools`
 * gives the facts of a file, `{ name, type }`, or the `reason` that refuses it.
 *
 * It has no import, so the compat-data generator reads the same names.
 */

/** The types by family: the word of `format()`, or null. */
const TYPES = {
  font: { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' },
  image: {
    png: null,
    jpeg: null,
    webp: null,
    avif: null,
    gif: null,
    svg: null,
  },
};
const EXTENSIONS = { jpg: 'jpeg' };
export const MIME = Object.freeze({
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  svg: 'image/svg+xml',
});
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** The type that a name says, or null. */
export function typeOfName(name) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  const type = EXTENSIONS[extension] ?? extension;
  return type !== undefined && Object.hasOwn(MIME, type) ? type : null;
}

// What can stand before `<svg`: spaces, comments, an XML declaration, and one
// doctype. The doctype has no internal subset, so it declares no entity.
const LITERAL = '(?:"[^"<>[\\]]{0,256}"|\'[^\'<>[\\]]{0,256}\')';
const SVG_DOCTYPE = new RegExp(
  `<!DOCTYPE\\s+svg(?:\\s+(?:PUBLIC\\s+${LITERAL}\\s+|SYSTEM\\s+)${LITERAL})?\\s*>`,
  'y',
);
const SVG_SPACE = /\uFEFF?\s*/y;
const SVG_ELEMENT = /<svg[\s>/]/y;

/** Whether a text is an SVG. Each part is read once, from where the last ends. */
function startsSvg(text) {
  let at = 0;
  let hasDoctype = false;
  const take = (part) => {
    part.lastIndex = at;
    if (!part.test(text)) return false;
    at = part.lastIndex;
    return true;
  };
  const skip = (start, end) => {
    if (!text.startsWith(start, at)) return false;
    const close = text.indexOf(end, at + start.length);
    if (close < 0) return false;
    at = close + end.length;
    return true;
  };
  for (;;) {
    take(SVG_SPACE);
    if (take(SVG_ELEMENT)) return true;
    if (skip('<!--', '-->') || skip('<?xml', '?>')) continue;
    if (hasDoctype || !take(SVG_DOCTYPE)) return false;
    hasDoctype = true;
  }
}

const AVIF_BRAND = /^(?:avif|avis)$/;

/** The type that the first bytes say, or null. */
export function typeOfBytes(bytes) {
  const text = (from, to) => bytes.toString('latin1', from, to);
  switch (text(0, 4)) {
    case 'wOF2':
      return 'woff2';
    case 'wOFF':
      return 'woff';
    case 'OTTO':
      return 'otf';
    case '\0\x01\0\0':
    case 'true':
      return 'ttf';
    case 'GIF8':
      return /^GIF8[79]a/.test(text(0, 6)) ? 'gif' : null;
    case 'RIFF':
      return text(8, 12) === 'WEBP' ? 'webp' : null;
    default:
  }
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (text(0, 3) === '\xff\xd8\xff') return 'jpeg';
  if (text(4, 8) === 'ftyp') {
    const end = Math.min(bytes.readUInt32BE(0), bytes.length, 256);
    for (let at = 8; at + 4 <= end; at += 4)
      if (at !== 12 && AVIF_BRAND.test(text(at, at + 4))) return 'avif';
    return null;
  }
  return startsSvg(bytes.toString('utf8', 0, 4096)) ? 'svg' : null;
}

const ESCAPED = /["\\<>\p{Cc}]/gu;

/** The only text of a `url()`. */
export const cssUrl = (address) =>
  `url("${address.replace(ESCAPED, (mark) => `\\${mark.codePointAt(0).toString(16)} `)}")`;

// A quote, `%`, a backslash, a colon or a control character has no place in a
// path, so an encoded or absolute one has no form. `..` is a part like another:
// the place of the file decides, once its links are resolved.
const PATH_PART = /^[\p{L}\p{M}\p{N}._+@~(),& -]+$/u;
const MAX_ADDRESS = 2048;

const PATH_HINT =
  'A file is a path relative to the definition, with letters, digits, spaces and . _ + @ ~ ( ) , & - in its parts.';
const FILE_HINTS = {
  'file-missing': 'No file is there.',
  'file-outside': 'The file is outside the project.',
  'file-output': 'The file is in the output of the compiler.',
  'file-regular': 'It is not a regular file.',
  'file-size': `A file has ${MAX_FILE_BYTES / 1024 / 1024} MiB at most.`,
  'file-unreadable': 'The file cannot be read.',
  'file-context': 'This build has no project to read a file from.',
};

const SVG_HINT =
  'An SVG has <svg in its first 4,096 bytes, after comments, an XML declaration and a doctype only. A doctype has no internal subset: remove its [ ... ].';

const typesOf = (family) =>
  Object.keys(TYPES[family])
    .filter((type) => type !== 'svg')
    .join(', ');

/** The family takes the type, and an SVG is a decision of the resource. */
function requireType(type, family, svg, path, refuse, value) {
  if (!Object.hasOwn(TYPES[family], type))
    refuse(path, 'file-type', value, `This takes ${typesOf(family)}.`);
  if ((type === 'svg') !== (svg === true))
    refuse(
      path,
      'file-svg',
      value,
      type === 'svg'
        ? 'An SVG is a document that can hold scripts: write svg: true to approve this one.'
        : 'svg: true is for an SVG only.',
    );
}

/** Whether a text is the path of a file, before anything looks for it. */
export const isFilePath = (value) =>
  typeof value === 'string' &&
  value.length <= MAX_ADDRESS &&
  value.split('/').every((part) => PATH_PART.test(part));

function fileSource(value, path, family, svg, refuse, tools) {
  if (!isFilePath(value)) refuse(path, 'file-path', undefined, PATH_HINT);
  const { reason, name, type } = tools.file(value);
  if (reason !== undefined)
    refuse(path, reason, value, FILE_HINTS[reason] ?? null);
  const said = typeOfName(value);
  if (type === null || said !== type)
    refuse(
      path,
      'file-type',
      value,
      type === null && said === 'svg'
        ? SVG_HINT
        : `Its first bytes and its name must say one type of ${typesOf(family)}.`,
    );
  requireType(type, family, svg, path, refuse, value);
  return { address: `./${name}`, type, origin: null, name };
}

function remoteSource(value, path, family, svg, refuse, tools) {
  // What was written is not repeated: it can hold a password.
  const no = (reason, hint) => refuse(path, reason, undefined, hint);
  if (typeof value !== 'string' || value.length > MAX_ADDRESS)
    no('url-form', `An address is a text of up to ${MAX_ADDRESS} characters.`);
  if (/^\s*data:/i.test(value))
    no('url-data', 'Name the file itself with { file }.');
  if (!/^https:\/\/[^/\\]/i.test(value))
    no('url-scheme', 'An address starts with https:// and nothing else.');
  let url;
  try {
    url = new URL(value);
  } catch {
    no('url-form', 'The address is not valid.');
  }
  if (url.username !== '' || url.password !== '')
    no('url-credentials', 'An address has no user and no password.');
  if (url.href !== value || value.includes('#'))
    no(
      'url-form',
      'Write the address as the URL standard gives it: encoded, a host in lowercase ASCII, no default port and no fragment.',
    );
  if (!tools.origins.includes(url.origin))
    refuse(
      path,
      'url-origin',
      url.origin,
      'Its origin is not in `resourceOrigins` of the definition.',
    );
  const type = typeOfName(url.pathname);
  if (type !== null || svg !== undefined)
    requireType(type, family, svg, path, refuse, undefined);
  return { address: value, type, origin: url.origin, name: null };
}

const SOURCES = { file: fileSource, url: remoteSource };
export const URL_FIELDS = Object.freeze(Object.keys(SOURCES));

/**
 * One source of `family`: its CSS text, and what the stylesheet then loads. The
 * caller has checked that `value` has one field of `URL_FIELDS`.
 */
export function urlSource(value, path, family, refuse, tools) {
  const field = URL_FIELDS.find((key) => value[key] !== undefined);
  if (value.svg !== undefined && value.svg !== true)
    refuse([...path, 'svg'], 'file-svg', value.svg, 'It is true or absent.');
  const { address, type, origin, name } = SOURCES[field](
    value[field],
    [...path, field],
    family,
    value.svg,
    refuse,
    tools,
  );
  const text = cssUrl(address);
  const format = type === null ? null : TYPES[family][type];
  return {
    text: format === null ? text : `${text} format("${format}")`,
    load: { family, text, origin, name },
  };
}

const MAX_ORIGINS = 64;
// A content policy can take these texts as they are, and there `*` and `;` have a
// meaning of their own that the URL standard does not know.
const ORIGIN = /^https:\/\/(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])(?::[0-9]+)?$/;

/** Whether `resourceOrigins` is a list of exact `https:` origins. */
export function originsFault(origins) {
  if (!Array.isArray(origins) || origins.length > MAX_ORIGINS) return true;
  return Array.from(origins).some((origin, index) => {
    if (typeof origin !== 'string' || !ORIGIN.test(origin)) return true;
    try {
      return (
        new URL(origin).origin !== origin || origins.indexOf(origin) !== index
      );
    } catch {
      return true;
    }
  });
}

// The custom property that a host defines, such as the `variable` of next/font.
export const HOST_VARIABLE = /^--[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
export const HOST_VARIABLE_TYPES = Object.freeze(['fontFamily']);
