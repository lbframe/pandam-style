/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { Codes, PmsError, diagnostic } from '../../protocol/diagnostics.js';

/**
 * PandamStyle - a component file of another format (CE-15.2, #583).
 *
 * The compiler reads JavaScript and TypeScript modules. A Vue file that takes
 * `create` or a recipe from the generated module would run without its rules, or
 * fail in the bundler with a text that does not name the reason. Each host asks
 * this for the file that its bundler loads, so all of them say the same.
 *
 * A file that does not import the generated module is not concerned: a project
 * can have it for its own reasons.
 *
 * The same goes for a `.mts` or a `.cts` module (D-SF-01): the compiler reads one
 * that a source imports, but no two bundlers agree to have it compiled.
 */

/** The accepted files, as `SOURCE_RE` of the session reads them. */
const ACCEPTED = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'];
const FORMATS = {
  '.vue': 'a Vue file',
  '.svelte': 'a Svelte file',
  '.astro': 'an Astro file',
  '.mdx': 'an MDX file',
};

/** The extensions of these files. The graph of the sources does not read them. */
export const OTHER_FORMATS = Object.keys(FORMATS);
// The graph reads these, so a source that imports one is still checked with it.
const MODULES = { '.mts': 'a .mts file', '.cts': 'a .cts file' };
const NAMES = { ...FORMATS, ...MODULES };
// TypeScript removes it, so the module is not loaded.
const TYPES_ONLY = /\b(?:import|export)\s+type\s+(?!from\s*['"])(?=[\w${*])/g;

// The file is not JavaScript as a whole, so its requests are read as text. Each
// part of this reads a character a fixed number of times: a text can be hostile.

// Where text that is no code starts: a comment, and in MDX a block or a span
// that shows an example.
const COMMENT = /<!--|\/\*|(?<line>^[ \t]*\/\/)/gm;
const COMMENT_OR_EXAMPLE =
  /<!--|\/\*|(?<line>^[ \t]*\/\/)|^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?<fence>`{3,}(?=[^`\n]*$)|~{3,})|(?<span>`+)/gm;
const FENCE_END = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/gm;
const PARAGRAPH_END = /\n[ \t]*(?=\n)/g;
const TEMPLATE_REQUEST = /(?:import|require)\s*\(\s*$/;

const matchFrom = (pattern, text, index) => {
  pattern.lastIndex = index;
  return pattern.exec(text);
};

function fenceEnd(source, start, fence) {
  let end = matchFrom(FENCE_END, source, start);
  while (end && (end[1][0] !== fence[0] || end[1].length < fence.length))
    end = FENCE_END.exec(source);
  return end ? end.index + end[0].length : source.length;
}

/** The end of a code span: the next mark of its length in the paragraph. */
function spanEnds(source) {
  let paragraph = -1;
  const ends = new Map();
  return (index) => {
    if (index >= paragraph) {
      paragraph =
        matchFrom(PARAGRAPH_END, source, index)?.index ?? source.length;
      ends.clear();
      const next = new Map();
      const marks = [...source.slice(index, paragraph).matchAll(/`+/g)];
      for (const { index: at, 0: mark } of marks.reverse()) {
        ends.set(index + at, next.get(mark.length) ?? -1);
        next.set(mark.length, index + at + mark.length);
      }
    }
    return ends.get(index) ?? -1;
  };
}

/** The text without its comments, and without the examples of an MDX file. */
function codeOf(source, isMdx) {
  const starts = isMdx ? COMMENT_OR_EXAMPLE : COMMENT;
  const spanEnd = spanEnds(source);
  const unclosed = new Set();
  const after = (mark, index) => {
    const end = unclosed.has(mark) ? -1 : source.indexOf(mark, index);
    if (end === -1) unclosed.add(mark);
    return end === -1 ? -1 : end + mark.length;
  };
  let code = '';
  let taken = 0;
  let next = 0;
  for (let start; (start = matchFrom(starts, source, next)) != null; ) {
    const { index, 0: mark, groups } = start;
    next = index + mark.length;
    let end;
    if (groups.line != null) {
      end = source.indexOf('\n', next);
      if (end === -1) end = source.length;
    } else if (groups.fence != null) end = fenceEnd(source, next, groups.fence);
    else if (groups.span != null) {
      end = spanEnd(index);
      // The template of a request, which no text around a span ends with.
      if (
        end !== -1 &&
        TEMPLATE_REQUEST.test(source.slice(Math.max(0, index - 40), index))
      ) {
        next = end;
        continue;
      }
    } else end = after(mark === '/*' ? '*/' : '-->', next);
    if (end === -1) continue;
    code += `${source.slice(taken, index)} `;
    taken = end;
    next = end;
  }
  return code + source.slice(taken);
}

const TOKEN = /[\p{ID_Continue}$]+|\/\/|\.{3}|[^\s]/gu;
const LITERAL = /'[^'\n]*'|"[^"\n]*"|`[^`]*`/y;

/** Each module that `import`, `export … from` or `require` names in plain text. */
function* requestsOf(code) {
  // Whether the tokens since `import` or `export` can still be its names.
  let clause = false;
  let last = ['', ''];
  let next = 0;
  for (let token; (token = matchFrom(TOKEN, code, next)) != null; ) {
    const [second, first] = last;
    const called =
      first === '(' && (second === 'import' || second === 'require');
    // A member is another name than the keyword: `files.require()`.
    const text =
      first === '.' && code[token.index - 1] === '.'
        ? `.${token[0]}`
        : token[0];
    next = token.index + token[0].length;
    if (text === '//' && (clause || called)) {
      const end = code.indexOf('\n', next);
      next = end === -1 ? code.length : end;
      continue;
    }
    last = [first, text];
    // Elsewhere a quote can be an apostrophe of the text around the code.
    const literal =
      (clause || called) && matchFrom(LITERAL, code, token.index)?.[0];
    if (literal) {
      next = token.index + literal.length;
      const isTemplate = text === '`';
      const named = !isTemplate && (first === 'from' || first === 'import');
      if (called ? !isTemplate || !literal.includes('${') : named)
        yield literal.slice(1, -1);
      // Another one is a name in quotes: `import { "a-b" as a }`.
      if (called || named || isTemplate) clause = false;
    } else if (text === 'import' || text === 'export') clause = true;
    else if (!/^[\p{ID_Continue}${},*]/u.test(text)) clause = false;
  }
}

const withoutExtension = (file) => file.replace(/\.[cm]?[jt]s$/, '');

function importsModule(source, file, designModule) {
  const design = withoutExtension(designModule);
  // Most files do not name it, and are not read any further.
  if (!source.includes(path.basename(design))) return false;
  // An alias of a project hides the directory: the last two names are left.
  const tail = design.split(path.sep).slice(-2).join('/');
  const text = codeOf(source, /\.mdx$/i.test(file));
  const code = Object.hasOwn(MODULES, path.extname(file).toLowerCase())
    ? text.replace(TYPES_ONLY, 'type ')
    : text;
  for (const request of requestsOf(code)) {
    const name = withoutExtension(request.split(/[?#]/, 1)[0]);
    if (
      /^\.{1,2}\//.test(name)
        ? path.resolve(path.dirname(file), name) === design
        : name === design || name.endsWith(`/${tail}`)
    )
      return true;
  }
  return false;
}

/**
 * The refusal of a file that the compiler cannot read and that imports the
 * generated module, or null. The paths are absolute and canonical.
 */
export function sourceFormatRefusal({
  root,
  roots,
  file,
  source,
  designModule,
}) {
  const extension = path.extname(file).toLowerCase();
  if (
    !Object.hasOwn(NAMES, extension) ||
    !roots.some((entry) => file.startsWith(entry + path.sep)) ||
    !importsModule(source, file, designModule)
  )
    return null;
  const name = path.relative(root, file).split(path.sep).join('/');
  const refusal = new PmsError([
    diagnostic({
      code: Codes.UNSUPPORTED_FEATURE,
      phase: 'host',
      rule: 'host.source-format',
      message: `${name} is ${NAMES[extension]} that imports the generated module, and PandamStyle compiles JavaScript and TypeScript modules only (${ACCEPTED.join(', ')}). Move its styles to one of them, and import that module here.`,
      source: name,
      context: { file: name, format: extension, accepted: ACCEPTED },
    }),
  ]);
  return Object.assign(refusal, { code: Codes.UNSUPPORTED_FEATURE });
}
