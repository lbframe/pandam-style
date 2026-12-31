/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Reads the transcript of one agent (JSON lines of Claude Code): its model, its
// start and end, its commands, the documentation that it read, and each step
// that names a place outside of its folder or the network. Such a step is for a
// person to read: a path in a text is no attempt.

import path from 'node:path';

const LONGEST = 240;
// The roots of this kind of machine; `/` also starts a pattern of sed.
const ABSOLUTE =
  /(?<![\w.:/~-])(?:~|\/(?:data\d*|home|root|tmp|etc|usr|opt|var|mnt|proc|srv|snap|Users))(?:\/[\w.@+-]+)*/g;
const UP = /(?:^|[\s;&|(])cd\s+["']?\.\./;
const NETWORK =
  /\b(curl|wget|npx|git\s+clone|gh)\s|\bnpm\s+(i|install|add|ci|view|exec|pack|search)\b|https?:\/\/(?!localhost|127\.0\.0\.1)/;
const FILE_KEYS = ['file_path', 'path', 'notebook_path'];

/** `text` without a private path. `folder` is the one of the case. */
export function withoutPaths(text, folder, runner) {
  let out = text.replaceAll(folder, '<case>');
  if (runner != null) out = out.replaceAll(runner, '<runner>');
  return out.replace(ABSOLUTE, (found) =>
    /^\/(etc|usr|tmp)\b|^~$/.test(found) ? found : '<outside>',
  );
}

export function readTranscript(text, { folder, runner }) {
  const root = path.resolve(folder);
  const inside = (file) => {
    const at = path.resolve(root, file);
    return at === root || at.startsWith(root + path.sep);
  };
  const models = new Set();
  const times = [];
  const steps = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const entry = JSON.parse(line);
    if (entry.timestamp != null) times.push(entry.timestamp);
    if (entry.type !== 'assistant') continue;
    // `<synthetic>` is a message of the program, not of a model.
    if (/^[\w.-]+$/.test(entry.message.model ?? ''))
      models.add(entry.message.model);
    for (const part of entry.message.content)
      if (part.type === 'tool_use') steps.push(part);
  }
  const clean = (value) => withoutPaths(value, root, runner).slice(0, LONGEST);
  const out = {
    model: [...models].join(', '),
    started: times.toSorted()[0] ?? null,
    ended: times.toSorted().at(-1) ?? null,
    commands: [],
    tools: {},
    documentation: [],
    outside: [],
    network: [],
  };
  for (const { name, input } of steps) {
    out.tools[name] = (out.tools[name] ?? 0) + 1;
    if (/^Web|^mcp__/.test(name)) out.network.push(name);
    const files = FILE_KEYS.map((key) => input[key]).filter(Boolean);
    for (const file of files)
      if (!inside(file)) out.outside.push(`${name} ${clean(file)}`);
    const command = name === 'Bash' ? input.command : null;
    if (command != null) {
      out.commands.push(clean(command));
      const paths = (command.match(ABSOLUTE) ?? []).filter(
        (found) =>
          found !== runner && (found.startsWith('~') || !inside(found)),
      );
      if (paths.length > 0 || UP.test(command))
        out.outside.push(`Bash ${clean(command)}`);
      if (NETWORK.test(command)) out.network.push(`Bash ${clean(command)}`);
    }
    for (const [page] of [...files, command ?? '']
      .join('\n')
      .matchAll(/@pandamstyle\/[\w./-]+\.(?:md|json)/g))
      if (!out.documentation.includes(page)) out.documentation.push(page);
  }
  return out;
}
