/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { posix } from 'node:path';

const GUIDES = [
  'use',
  'install',
  'audit',
  'migration',
  'benchmark',
  'repair',
  'extend',
  'recover',
];
const REFERENCES = [
  'README',
  'agent-cli',
  'compiler-api',
  'component-packages',
  'component-tests',
  'definition-format',
  'layout-patterns',
  'packages',
  'property-values',
  'responsive-recipes',
  'version-changes',
];

/** Each file of this repository that the agent package ships as a copy. */
export const RESOURCES = Object.freeze({
  '.agents/skills/pandamstyle/SKILL.md': 'skills/pandamstyle/SKILL.md',
  ...Object.fromEntries(
    [
      ...GUIDES.map((name) => `docs/agent-${name}.md`),
      ...REFERENCES.map((name) => `docs/reference/${name}.md`),
    ].map((file) => [file, file]),
  ),
  'benchmarks/alpha1-reference.json': 'reference/alpha1-reference.json',
});

/** Files of the package that a page can link to and that are no copy. */
const PACKED = Object.freeze({
  'packages/agent/README.md': 'README.md',
  'packages/agent/reference/operations.json': 'reference/operations.json',
});

const FENCE = /^( *)(```+)([^\n]*)\n([\s\S]*?)^\1\2 *$/gm;
const LINK = /(!?\[(?:[^[\]]|\[[^\]]*\])*\]\()([^()\s]+)(\))/g;

/** The fenced blocks of a page: the info string, the text and the line. */
export function blocksOf(text) {
  return [...text.matchAll(FENCE)].map(([, indent, , info, body], index) => ({
    index,
    info: info.trim(),
    text:
      indent === ''
        ? body
        : body.replaceAll(`\n${indent}`, '\n').slice(indent.length),
  }));
}

/** The page without its fenced blocks. */
export const proseOf = (text) => text.replace(FENCE, '');

const isRemote = (target) => /^[a-z][a-z0-9+.-]*:/i.test(target);

export const linksOf = (text) => {
  const prose = proseOf(text);
  return [
    ...[...prose.matchAll(LINK)].map(([, , target]) => target),
    ...[...prose.matchAll(/^\[[^\]]+\]: +(\S+)/gm)].map(([, target]) => target),
  ];
};

/** The GitHub anchor of each heading. */
export function anchorsOf(text) {
  const seen = new Map();
  return [...proseOf(text).matchAll(/^#{1,6} +(.+?) *$/gm)].map(([, title]) => {
    const slug = title
      .toLowerCase()
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
      .replace(/ /g, '-');
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count === 0 ? slug : `${slug}-${count}`;
  });
}

/** Problems of the links of one packed page. `files` maps a path to its text. */
export function linkProblems(file, text, files) {
  const problems = [];
  for (const link of linksOf(text)) {
    if (isRemote(link)) {
      if (/github\.com\/lbframe\/pandam-style\/(?:blob|tree|raw)\//.test(link))
        problems.push(`${file}: ${link} leads to another version`);
      continue;
    }
    const [target, anchor] = link.split('#');
    const path = target === '' ? file : posix.join(posix.dirname(file), target);
    if (!files.has(path)) problems.push(`${file}: broken link ${link}`);
    else if (anchor != null && !anchorsOf(files.get(path)).includes(anchor))
      problems.push(`${file}: no heading for ${link}`);
  }
  return problems;
}

/** A page with its relative links as seen from its place in the package. */
function relocate(source, destination, text) {
  const map = { ...RESOURCES, ...PACKED };
  return text.replace(LINK, (whole, before, link, after) => {
    if (isRemote(link) || link.startsWith('#')) return whole;
    const [target, anchor] = link.split('#');
    const path = posix.join(posix.dirname(source), target);
    if (!Object.hasOwn(map, path))
      throw new Error(`${source}: ${link} leaves the packed resources.`);
    const moved = posix.relative(posix.dirname(destination), map[path]);
    return `${before}${moved}${anchor == null ? '' : `#${anchor}`}${after}`;
  });
}

/**
 * The copies, by their path in the package. `read` returns the text of a file
 * of this repository.
 */
export async function buildResources(read) {
  const copies = new Map();
  for (const [source, destination] of Object.entries(RESOURCES)) {
    const text = await read(source);
    copies.set(
      destination,
      source.endsWith('.md') ? relocate(source, destination, text) : text,
    );
  }
  const files = new Map(copies);
  for (const [source, destination] of Object.entries(PACKED))
    files.set(destination, await read(source));
  const problems = [...files]
    .filter(([file]) => file.endsWith('.md'))
    .flatMap(([file, text]) => linkProblems(file, text, files));
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return copies;
}
