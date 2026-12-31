/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Reads the transcript of one agent (JSON lines of Claude Code): its model, its
// start and end, its commands, the documentation that it opened, and each step
// that names a place outside of its folder or the network. Such a step is for a
// person to read: a path in a text is no attempt.

import path from 'node:path';

const LONGEST = 240;
// The roots of this kind of machine; `/` also starts a pattern of sed.
const ABSOLUTE =
  /(?<![\w.:/~-])(?:~|\/(?:data\d*|home|root|tmp|etc|usr|opt|var|mnt|proc|srv|snap|Users))(?:\/[\w.@+-]+)*/g;
const NETWORK =
  /\b(curl|wget|npx|git\s+clone|gh)\s|\bnpm\s+(i|install|add|ci|view|exec|pack|search)\b|https?:\/\/(?!localhost|127\.0\.0\.1)/;
const FILE_KEYS = ['file_path', 'path', 'notebook_path'];
export const NOT_KNOWN = 'not known';

/** `text` without a private path. `folder` is the one of the case. */
export function withoutPaths(text, folder, runner) {
  let out = text.replaceAll(folder, '<case>');
  if (runner != null) out = out.replaceAll(runner, '<runner>');
  return out.replace(ABSOLUTE, (found) =>
    // A long output is kept in a file, which the agent reads later.
    /\/(tool-results|tasks)\/[\w.-]+$/.test(found)
      ? '<saved output>'
      : /^\/(etc|usr|tmp)\b|^~$/.test(found)
        ? found
        : '<outside>',
  );
}

// ---------------------------------------------------------------------------
// The shell, as far as it says which files a command opens. A word has all its
// values, or none when only the shell can know them.

/** Takes the texts of `<<END` out of a command. */
function withoutDocuments(command) {
  const texts = [];
  const lines = command.split('\n');
  const kept = [];
  while (lines.length > 0) {
    const line = lines.shift();
    kept.push(line);
    for (const [, dash, , end] of line.matchAll(
      /(?<!<)<<(-?)\s*(["']?)([A-Za-z_]\w*)\2/g,
    )) {
      const text = [];
      while (lines.length > 0) {
        const next = lines.shift();
        if ((dash ? next.trim() : next) === end) break;
        text.push(next);
      }
      texts.push(text.join('\n'));
    }
  }
  return { text: kept.join('\n'), texts };
}

/** The end of `$(` or `(` that starts before `from`. */
function closing(text, from) {
  let depth = 1;
  let quote = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote != null) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')' && --depth === 0) return i;
  }
  return text.length;
}

/** The parts of a command: words of pieces, and the marks between them. */
function partsOf(text) {
  const parts = [];
  let word = null;
  let quote = null;
  const add = (piece) => (word ??= []).push(piece);
  const mark = (value) => {
    if (word != null) parts.push({ word });
    word = null;
    if (value != null) parts.push({ mark: value });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else add({ text: c, quoted: true });
      continue;
    }
    if (c === '\\') {
      if (text[++i] !== '\n') add({ text: text[i] ?? '', quoted: true });
      continue;
    }
    if (c === '$' && text[i + 1] === '(') {
      const end = closing(text, i + 2);
      add({ command: text.slice(i + 2, end) });
      i = end;
      continue;
    }
    if (c === '`') {
      const end = text.indexOf('`', i + 1);
      add({ command: text.slice(i + 1, end < 0 ? text.length : end) });
      i = end < 0 ? text.length : end;
      continue;
    }
    const [name] =
      /^\$(\{\w+\}|\w+|\{[^}]*\}|[?!$#@*])/.exec(text.slice(i)) ?? [];
    if (name != null) {
      add({ name: name.replace(/[${}]/g, '') });
      i += name.length - 1;
      continue;
    }
    if (c === '"') {
      quote = quote == null ? '"' : null;
      add({ text: '' });
    } else if (quote != null) add({ text: c, quoted: true });
    else if (c === "'") {
      quote = c;
      add({ text: '' });
    } else if (c === '#' && word == null) {
      const end = text.indexOf('\n', i);
      i = (end < 0 ? text.length : end) - 1;
    } else if (c === '>' || c === '<') {
      // `2>` is one mark, and `2>&1` has no file.
      if (word?.length === 1 && /^\d$/.test(word[0].text)) word = null;
      const [all] = /^[<>]+(&\d?|\|)?/.exec(text.slice(i));
      mark(/&\d/.test(all) ? null : c);
      i += all.length - 1;
    } else if (/\s/.test(c)) mark(c === '\n' ? ';' : null);
    else if (/[;|&()]/.test(c)) mark(/[()]/.test(c) ? c : ';');
    else add({ text: c });
  }
  mark(null);
  return parts;
}

function braces(text) {
  const [all, before, inner, after] =
    /^([^{]*)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(text) ?? [];
  return all == null
    ? [text]
    : inner.split(',').flatMap((one) => braces(before + one + after));
}

const READS =
  /^(cat|head|tail|sed|grep|egrep|fgrep|rg|awk|less|more|nl|bat|jq|cut|sort|diff|tac)$/;
/** The first operand of these is no file. */
const SCRIPTS = /^(sed|grep|egrep|fgrep|rg|awk|jq)$/;
const LISTS = /^(ls|find|tree|wc|stat|du|file|git)$/;
const RUNS = /^(node|python3?|sh|bash|perl|ruby|xargs|deno|bun)$/;
/** A path; a number alone is the value of an option. */
const PATH = /^(?!\+?\d+$)[\w@.*?~/+-]+$/;
const KEYWORDS = /^(do|then|else|if|elif|while|until|time|!|\{)$/;

/**
 * What one command does, from the directory `from`: the files that it `opens`,
 * the places that it `names`, and whether a file is `unknown`.
 */
export function readCommand(command, from, runner) {
  const out = { opens: [], names: [], unknown: false, end: from };
  const { text, texts } = withoutDocuments(command);
  const vars = new Map();
  let cwd = from;
  const at = (file) => path.resolve(cwd, file);

  const valuesOf = (pieces) => {
    let values = [''];
    let quoted = false;
    for (const piece of pieces) {
      let more = [piece.text];
      if (piece.command != null) {
        run(piece.command);
        more = null;
      } else if (piece.name != null)
        more = piece.name === 'PWD' ? [cwd] : (vars.get(piece.name) ?? null);
      if (more == null) values = null;
      if (values != null)
        values = values.flatMap((one) => more.map((next) => one + next));
      quoted ||= piece.quoted === true;
    }
    return quoted ? values : (values?.flatMap(braces) ?? null);
  };

  const simple = (words, reads) => {
    while (KEYWORDS.test(words[0]?.[0] ?? '')) words.shift();
    if (words[0]?.[0] === 'for') {
      const own = words.slice(3);
      vars.set(
        words[1]?.[0],
        own.some((one) => one == null) ? null : own.flat(),
      );
      return;
    }
    while (/^\w+=/.test(words[0]?.[0] ?? '')) {
      const [name] = words[0][0].split('=');
      const own = words.shift();
      vars.set(
        name,
        own.map((one) => one.slice(name.length + 1)),
      );
    }
    if (words[0]?.[0] === runner) words.shift();
    if (words[0]?.[0] === 'timeout') words.splice(0, 2);
    const program = path.basename(words[0]?.[0] ?? '');
    const rest = words.slice(1);
    if (program === 'cd') {
      const [target] = rest[0] ?? ['~'];
      if (target == null || target === '-') cwd = null;
      else if (cwd != null || path.isAbsolute(target))
        cwd = path.resolve(cwd ?? '/', target);
      if (cwd != null) out.names.push(cwd);
      return;
    }
    const operands = rest.filter((one) => !one?.[0].startsWith('-'));
    if (SCRIPTS.test(program) && !rest.some((one) => one?.[0] === '-e'))
      operands.shift();
    const files = [...operands, ...reads];
    const isRead = READS.test(program) || reads.length > 0;
    if (cwd == null) {
      out.unknown ||= isRead || RUNS.test(program);
      return;
    }
    for (const value of files.flatMap((one) => one ?? []))
      if (/^\.\.(\/|$)/.test(value)) out.names.push(at(value));
    if (isRead) {
      out.unknown ||= files.includes(null);
      for (const value of files.flatMap((one) => one ?? []))
        if (PATH.test(value)) out.opens.push([at(value), program]);
    } else if (RUNS.test(program)) {
      // A program of its own: only a name that it spells is known.
      const own = [...rest.flatMap((one) => one ?? ['']), ...texts].join('\n');
      const found = [...own.matchAll(/[\w@.*/-]+\.(?:md|json)\b/g)];
      for (const [value] of found) out.opens.push([at(value), program]);
      out.unknown ||=
        (program === 'xargs' && !LISTS.test(operands[0]?.[0] ?? '')) ||
        (found.length === 0 && /@pandamstyle\/agent/.test(own));
    }
    if (/^find$/.test(program) && rest.some((one) => /^-exec/.test(one?.[0])))
      out.unknown = true;
    // `ls` alone shows the directory that it is in.
    if (LISTS.test(program) || isRead)
      if (files.some((one) => one?.some((v) => !path.isAbsolute(v))))
        out.names.push(cwd);
      else if (files.length === 0 && LISTS.test(program) && program !== 'wc')
        out.names.push(cwd);
  };

  function run(source) {
    const stack = [];
    let words = [];
    let reads = [];
    let redirect = null;
    const flush = () => {
      if (words.length + reads.length > 0) simple(words, reads);
      [words, reads, redirect] = [[], [], null];
    };
    for (const part of partsOf(source)) {
      if (part.word != null) {
        const values = valuesOf(part.word);
        if (redirect == null) words.push(values);
        else if (redirect === '<') reads.push(values);
        redirect = null;
      } else if (/[<>]/.test(part.mark)) redirect = part.mark;
      else {
        flush();
        if (part.mark === '(') stack.push(cwd);
        if (part.mark === ')') cwd = stack.pop() ?? cwd;
      }
    }
    flush();
  }
  // The word after `<<` is no file.
  run(text.replace(/(?<!<)<<-?\s*(["']?)[A-Za-z_]\w*\1/g, ' '));
  out.end = cwd;
  return out;
}

// ---------------------------------------------------------------------------

const textOf = ({ content }) =>
  typeof content === 'string'
    ? content
    : (content ?? []).map((one) => one.text ?? '').join('\n');

export function readTranscript(text, { folder, runner }) {
  const root = path.resolve(folder);
  const inside = (file) => file === root || file.startsWith(root + path.sep);
  const models = new Set();
  const times = [];
  // One step can be on several lines: its number is one.
  const steps = new Map();
  const results = new Map();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const entry = JSON.parse(line);
    if (entry.timestamp != null) times.push(entry.timestamp);
    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;
    // `<synthetic>` is a message of the program, not of a model.
    if (
      entry.type === 'assistant' &&
      /^[\w.-]+$/.test(entry.message.model ?? '')
    )
      models.add(entry.message.model);
    for (const part of content) {
      if (part.type === 'tool_use')
        steps.set(part.id, { ...part, cwd: entry.cwd });
      if (part.type === 'tool_result')
        results.set(part.tool_use_id, textOf(part));
    }
  }
  const clean = (value) => {
    const all = withoutPaths(value, root, runner);
    // Not in a word, and the reader sees that there is more.
    return all.length <= LONGEST
      ? all
      : `${all.slice(0, LONGEST).replace(/\s+\S*$/, '')} …`;
  };
  const out = {
    model: [...models].join(', '),
    started: times.toSorted()[0] ?? null,
    ended: times.toSorted().at(-1) ?? null,
    commands: [],
    tools: {},
    documentation: {},
    documentationNotKnown: [],
    packageFiles: {},
    outside: [],
    network: [],
  };
  const packages = path.join(root, 'node_modules/@pandamstyle') + path.sep;
  const opened = (file, by) => {
    if (!file.startsWith(packages)) return;
    const name = `@pandamstyle/${file.slice(packages.length)}`;
    const isPage = /\.md$|^@pandamstyle\/agent\/reference\//.test(name);
    const map = isPage ? out.documentation : out.packageFiles;
    map[name] = [...new Set([...(map[name] ?? []), by])];
  };
  const all = [...steps.values()];
  let cwd = all[0]?.cwd ?? root;
  for (const { id, name, input } of all) {
    out.tools[name] = (out.tools[name] ?? 0) + 1;
    if (/^Web|^mcp__/.test(name)) out.network.push(name);
    for (const key of FILE_KEYS) {
      if (input[key] == null) continue;
      const file = path.resolve(cwd ?? root, input[key]);
      if (!inside(file)) out.outside.push(`${name} ${clean(file)}`);
      if (/^(Read|Grep)$/.test(name)) opened(file, name);
    }
    if (name !== 'Bash') continue;
    const { command } = input;
    out.commands.push(clean(command));
    const read = readCommand(command, cwd, runner);
    for (const [file, by] of read.opens) opened(file, by);
    if (read.unknown) out.documentationNotKnown.push(clean(command));
    const paths = (command.match(ABSOLUTE) ?? []).filter(
      (found) => found !== runner && !inside(path.resolve(found)),
    );
    paths.push(...read.names.filter((file) => !inside(file)));
    if (paths.length > 0) {
      const names = [...new Set(paths.map(clean))].join(' ');
      out.outside.push(`Bash ${names}: ${clean(command)}`);
    }
    if (NETWORK.test(command)) out.network.push(`Bash ${clean(command)}`);
    // The program says when the shell does not keep the directory.
    cwd =
      /(?:cwd was reset to|cwd remains) ([^\n;]+)/.exec(
        results.get(id) ?? '',
      )?.[1] ?? read.end;
  }
  // The reader can miss a form: nothing found is not nothing opened.
  if (Object.keys(out.documentation).length === 0)
    out.documentation = NOT_KNOWN;
  return out;
}
