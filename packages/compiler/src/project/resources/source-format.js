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

// Text that is no code: comments, and in MDX the blocks that show an example.
const COMMENTS = /<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^[ \t]*\/\/.*$/gm;
const FENCES = /^[ \t]*(`{3,}|~{3,})[\s\S]*?^[ \t]*\1.*$/gm;
// The file is not JavaScript as a whole, so its requests are read as text.
const REQUESTS =
  /(?<![\w$.])(?:(?:import|export)\b[^'"`;]*?\bfrom\s*|import\s*\(?\s*)(['"])([^'"\n]+)\1/g;

const withoutExtension = (file) => file.replace(/\.[cm]?[jt]s$/, '');

function importsModule(source, file, designModule) {
  const design = withoutExtension(designModule);
  // An alias of a project hides the directory: the last two names are left.
  const tail = design.split(path.sep).slice(-2).join('/');
  let code = source.replace(COMMENTS, '');
  if (/\.mdx$/i.test(file)) code = code.replace(FENCES, '');
  for (const [, , request] of code.matchAll(REQUESTS)) {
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
    !Object.hasOwn(FORMATS, extension) ||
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
      message: `${name} is ${FORMATS[extension]} that imports the generated module, and PandamStyle compiles JavaScript and TypeScript modules only (${ACCEPTED.join(', ')}). Move its styles to one of them, and import that module here.`,
      source: name,
      context: { file: name, format: extension, accepted: ACCEPTED },
    }),
  ]);
  return Object.assign(refusal, { code: Codes.UNSUPPORTED_FEATURE });
}
