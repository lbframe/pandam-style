/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { load as readYaml } from 'js-yaml';
import { Codes, createProjectSession } from '@pandamstyle/compiler';
import { OUTCOMES } from '@pandamstyle/compiler/agent/client';
import { parseInvocation } from '../../packages/agent/src/invocation.js';
import { parseLaunch } from '../../packages/agent/src/mcp/launch.js';
import { validateSchema } from '../../packages/compiler/src/agent/schema.js';
import {
  CHECK_BROWSER,
  CHECK_REPORT_CLAIM,
} from '../../packages/compiler/src/agent/evidence.js';
import { blocksOf, linkProblems, proseOf } from './resources.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const HOSTS = ['agent', 'compiler', 'core', 'next', 'rsbuild', 'vite'];
const MANIFESTS = new Map(
  HOSTS.map((name) => [
    `@pandamstyle/${name}`,
    require(`../../packages/${name}/package.json`),
  ]),
);
const BINARIES = [...MANIFESTS.values()].flatMap(({ bin = {} }) =>
  Object.keys(bin),
);
// Host tools that a text can name. Each has its own check below.
const TOOLS = ['npm', 'node', 'next', 'pnpm', 'yarn', 'bun'];

/** The one form that runs only what is installed and asks no registry. */
const LOCAL_BINARY = /^(?:\.\.\/)*node_modules\/\.bin\/(.+)$/;

/** One form: a lower-case description between angle brackets. */
const PLACEHOLDER = /^<[a-z][a-z0-9 .'-]*>$/;
const NOT_A_PLACEHOLDER =
  /<[A-Z][^>]*>|\{\{|\b(?:YOUR|MY)_[A-Z_]+|\$\{?[A-Z_]+\}?|(["'])\.\.\.\1|^\s*\/\/ \.\.\.\s*$/m;

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A string that the schema accepts, in place of a placeholder. */
function sample(schema) {
  const values = [
    schema.enum?.[0],
    schema.const,
    'a'.repeat(64),
    '00000000-0000-4000-8000-000000000000',
    'a',
  ];
  return values.find(
    (value) =>
      typeof value === 'string' && validateSchema(schema, value) == null,
  );
}

/** The value with each placeholder replaced, by the schema of its place. */
export function fillPlaceholders(schema, value) {
  if (typeof value === 'string' && PLACEHOLDER.test(value))
    return sample(schema ?? {}) ?? value;
  if (Array.isArray(value))
    return value.map((item) => fillPlaceholders(schema?.items, item));
  if (!isObject(value)) return value;
  const branches = schema?.oneOf ?? [schema];
  const branch =
    branches.find((candidate) =>
      Object.keys(value).every((key) =>
        Object.hasOwn(candidate?.properties ?? {}, key),
      ),
    ) ?? branches[0];
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      fillPlaceholders(branch?.properties?.[key], item),
    ]),
  );
}

const failureText = ({ path, keyword }) => `${path.join('.')} ${keyword}`;

function inputProblem(operations, name, value, { revision = false } = {}) {
  const operation = operations.find((entry) => entry.name === name);
  if (operation == null) return `${name} is not an implemented operation`;
  const input = revision
    ? {
        rev: { projectId: 'project', sessionId: 'session', revisionId: 1 },
        ...value,
      }
    : value;
  const failure = validateSchema(
    operation.input,
    fillPlaceholders(operation.input, input),
  );
  return failure == null
    ? null
    : `${name} refuses the input: ${failureText(failure)}`;
}

/** The words of each command, as a shell reads them. */
export function commandsOf(text) {
  const commands = [];
  let words = [];
  const TOKEN =
    /\\\n|(\n)|[ \t]+|((?:'[^']*'|"(?:[^"\\]|\\[\s\S])*"|[^\s'"\\])+)/gy;
  for (const [whole, end, word] of text.matchAll(TOKEN)) {
    if (word != null)
      words.push(
        whole.replace(
          /'([^']*)'|"([^"]*)"/g,
          (_quoted, one, two) => one ?? two,
        ),
      );
    else if (end != null && words.length > 0) {
      commands.push(words);
      words = [];
    }
  }
  if (words.length > 0) commands.push(words);
  return commands;
}

function packageProblem(spec) {
  const match = /^(@pandamstyle\/[a-z]+)(?:@(.+))?$/.exec(spec);
  if (match == null) return `${spec} is not a package of this release`;
  const manifest = MANIFESTS.get(match[1]);
  if (manifest == null) return `${match[1]} does not exist`;
  return match[2] === 'alpha' || match[2] === manifest.version
    ? null
    : `${spec} names another version than ${manifest.version}`;
}

const binaryProblem = (name) =>
  BINARIES.includes(name) || name === 'next'
    ? null
    : `${name} is not a binary of the packages`;

/** Null for a command that the installed version accepts. */
async function commandProblem(words, { operations, cwd }) {
  const args = words.slice(1);
  const local = LOCAL_BINARY.exec(words[0])?.[1];
  if (local != null && binaryProblem(local) != null)
    return binaryProblem(local);
  if (BINARIES.includes(words[0]))
    return `${words[0]} needs node_modules/.bin/ before it`;
  const name = local ?? words[0];
  switch (name) {
    case 'pandamstyle-agent': {
      const invocation = parseInvocation(args);
      if (invocation.failure != null)
        return `the CLI refuses this: ${invocation.failure.failure.reason}`;
      const { operation } = invocation.frame;
      if (!operations.some((entry) => entry.name === operation))
        return `${operation} is not an implemented operation`;
      if (invocation.input === '-') return null;
      let value = {};
      try {
        if (invocation.input != null) value = JSON.parse(invocation.input);
      } catch {
        return 'the input is not JSON';
      }
      return inputProblem(operations, operation, value, {
        revision: invocation.bindRevision || invocation.defaultRevision,
      });
    }
    case 'pandamstyle-agent-mcp':
      return parseLaunch(args) == null
        ? 'the server refuses this launch'
        : null;
    case 'pandamstyle-next':
      return ['dev', 'build'].includes(args[0]) &&
        args.slice(1).join() === '--turbopack'
        ? null
        : 'pandamstyle-next takes dev or build, and --turbopack';
    case 'next':
      return ['dev', 'build'].includes(args[0]) &&
        args.slice(1).join() === '--webpack'
        ? null
        : 'next takes dev or build, and --webpack';
    case 'npm': {
      const [action, ...rest] = args;
      if (action !== 'install') return `npm ${action} is not checked`;
      const packages = rest.filter((word) => !word.startsWith('-'));
      const flags = rest.filter((word) => word.startsWith('-'));
      if (!flags.every((flag) => ['--save-dev', '--save-exact'].includes(flag)))
        return `unknown npm option in ${flags.join(' ')}`;
      if (!flags.includes('--save-exact'))
        return 'install.plan needs exact versions: use --save-exact';
      return packages.length === 0
        ? 'npm install without a package'
        : (packages.map(packageProblem).find(Boolean) ?? null);
    }
    case 'node': {
      const { stdout } = await promisify(execFile)(process.execPath, args, {
        cwd,
        maxBuffer: 1 << 24,
      }).catch(({ stderr }) => ({ stdout: '', stderr }));
      try {
        return isObject(JSON.parse(stdout)) ? null : 'it prints no record';
      } catch {
        return 'it does not run, or prints no JSON';
      }
    }
    case 'yarn':
      // It runs an installed binary, also with Plug'n'Play.
      if (args.length === 1 && BINARIES.includes(args[0])) return null;
    // falls through
    case 'pnpm':
    case 'bun':
      return args.join() === 'add' ? null : `${name} takes add only`;
    default:
      return `${name} is not a known command`;
  }
}

const GENERATED = /from '(?:\.\.?\/)+\.pandamstyle\/design\.pandamstyle\.js'/;
const isPage = (text) => GENERATED.test(text);
const isDefinition = (text) => /^export default \{\n {2}systemId:/m.test(text);
const isHost = (text) =>
  /from '@pandamstyle\/(?:vite|next|rsbuild)'/.test(text) &&
  /^export default /m.test(text);
const isSession = (text) => /^export default \{\n {2}definition:/m.test(text);
const COMPLETE = {
  page: isPage,
  definition: isDefinition,
  host: isHost,
  session: isSession,
};

const PAGE_IMPORTS =
  "import { create, token, props, recipes, patterns, themes } from '../.pandamstyle/design.pandamstyle.js';\n";
const PAGE_STYLES =
  "const styles = create({ shell: { display: 'flex' }, panel: { display: 'flex' } });\n";
const DEFINITION_IMPORT =
  "import { token, patternStyles } from '@pandamstyle/compiler/config';\n";
const HOST_MODULES = { definition: './design.mjs', roots: ['src'] };

/** A small project that compiles one example at a time. */
async function withExamples(run) {
  const root = await mkdtemp(join(tmpdir(), 'pms-doc-'));
  let count = 0;
  try {
    await symlink(
      join(REPO, 'node_modules'),
      join(root, 'node_modules'),
      'dir',
    );
    const moduleOf = async (text) => {
      const file = join(root, `module-${(count += 1)}.mjs`);
      await writeFile(file, text);
      return import(pathToFileURL(file).href);
    };
    /** The codes of the errors of a project of one page. */
    const compile = async (definition, page) => {
      const rootDir = join(root, `project-${(count += 1)}`);
      await mkdir(join(rootDir, 'src'), { recursive: true });
      await writeFile(join(rootDir, 'src/page.jsx'), page);
      const session = createProjectSession({
        rootDir,
        definition,
        roots: ['src'],
      });
      try {
        const { revision } = await session.initialize();
        const { ok, diagnostics } = await session.validate(revision);
        if (ok) await session.compile(revision);
        const codes = diagnostics
          .filter(({ severity }) => severity === 'error')
          .map(({ code }) => code);
        return ok || codes.length > 0 ? codes : ['no verdict'];
      } catch (error) {
        return [error.code ?? error.message];
      } finally {
        await session.close();
      }
    };
    return await run({ moduleOf, compile, root });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const MINIMAL_PAGE = `${PAGE_IMPORTS}export const page = props();\n`;

async function hostProblem(moduleOf, text) {
  try {
    const { default: config } = await moduleOf(text);
    return isObject(config) || typeof config === 'function'
      ? null
      : 'it exports no configuration';
  } catch (error) {
    // The adapter checks its options before it looks for Next, which this
    // repository does not install.
    return /Cannot find module 'next\/package\.json'/.test(error.message)
      ? null
      : error.message.split('\n')[0];
  }
}

async function sourceProblem({ text, mark, base }, { moduleOf, compile }) {
  // Two packages and their project: `design-packages-test.js` installs and builds
  // each of these blocks.
  if (mark === 'package')
    return /\bdefinePackage\(|\bpackages: \{/.test(text)
      ? null
      : 'it is no package and names none';
  const [kind, value] = mark.split(':');
  if (kind === 'fragment') {
    if (!Object.hasOwn(COMPLETE, value)) return `unknown place ${value}`;
    if (Object.values(COMPLETE).some((complete) => complete(text)))
      return 'it is complete and has the mark of a fragment';
  } else if (kind !== '' && kind !== 'error') return `unknown mark ${mark}`;
  const place =
    kind === 'fragment'
      ? value
      : Object.keys(COMPLETE).find((name) => COMPLETE[name](text));
  if (place == null) return 'it is not complete and has no mark';
  if (kind === 'error' && place !== 'page') return 'only a page takes error';

  if (place === 'host') {
    if (kind === '') return hostProblem(moduleOf, text);
    return hostProblem(
      moduleOf,
      `import { pandamstyle as plugin } from '@pandamstyle/vite';
const pandamstyle = (options) => plugin({ ...${JSON.stringify(HOST_MODULES)}, ...options });
export default {
  plugins: [${text.trim().replace(/;$/, '')}],
};\n`,
    );
  }
  if (place === 'session') {
    const { default: config } = await moduleOf(text);
    return typeof config.definition === 'string' && Array.isArray(config.roots)
      ? null
      : 'it names no definition or no roots';
  }
  let definition = base;
  let page = MINIMAL_PAGE;
  try {
    if (place === 'definition')
      ({ default: definition } = await moduleOf(
        kind === ''
          ? text
          : `${DEFINITION_IMPORT}export default {\n${text}\n};\n`,
      ));
  } catch (error) {
    return error.message.split('\n')[0];
  }
  if (place === 'definition' && kind === 'fragment')
    definition = { ...base, ...definition };
  if (place === 'page')
    page =
      kind === 'fragment'
        ? `${PAGE_IMPORTS}${/\bstyles\./.test(text) && !/const styles\b/.test(text) ? PAGE_STYLES : ''}${text}`
        : text;
  const codes = await compile(definition, page);
  const expected = kind === 'error' ? [value] : [];
  return codes.join() === expected.join()
    ? null
    : `the compiler answers ${codes.join(', ') || 'no error'}`;
}

const checkReport = {
  type: 'object',
  properties: { ...CHECK_REPORT_CLAIM, browser: CHECK_BROWSER },
  required: [...Object.keys(CHECK_REPORT_CLAIM), 'browser'],
  additionalProperties: false,
};

function jsonProblem(text, mark, operations) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return error.message;
  }
  const [kind, name] = mark.split(':');
  switch (kind) {
    case 'input':
      return inputProblem(operations, name, value);
    case 'form':
      return operations.some(
        ({ input }) =>
          Object.keys(value).length > 0 && validateSchema(input, value) == null,
      )
        ? 'it is the input of an operation, not a form'
        : null;
    case 'check-report': {
      const failure = validateSchema(checkReport, value);
      return failure == null ? null : failureText(failure);
    }
    case 'mcp-servers': {
      for (const { command, args } of Object.values(value.mcpServers ?? {}))
        if (
          command !== 'node_modules/.bin/pandamstyle-agent-mcp' ||
          parseLaunch(args ?? []) == null
        )
          return 'the server refuses this launch';
      return Object.keys(value).join() === 'mcpServers'
        ? null
        : 'it is no client configuration';
    }
    default:
      return 'a JSON example needs a mark';
  }
}

/** The kebab-case literals of the sources that the packages ship. */
async function shippedTerms() {
  const terms = new Set(BINARIES);
  for (const [name, { files }] of MANIFESTS)
    for (const entry of files) {
      const directory = join(REPO, 'packages', name.split('/')[1]);
      const found = await readdir(join(directory, entry), {
        recursive: true,
      }).catch(() => ['']);
      for (const file of found) {
        const path = join(directory, entry, file);
        if (!/\.(?:[cm]?js|d\.ts)$/.test(path)) continue;
        const text = await readFile(path, 'utf8');
        for (const [, term] of text.matchAll(
          /['"`]([a-z0-9]+(?:-[a-z0-9]+)+)['"`]/g,
        ))
          terms.add(term);
      }
    }
  return terms;
}

/** Every closed string of the reference: enumerations, reasons, steps. */
function closedStrings(reference, terms) {
  const found = new Set([...OUTCOMES, ...terms]);
  const read = (value) => {
    if (typeof value === 'string') found.add(value);
    else if (Array.isArray(value)) value.forEach(read);
    else if (isObject(value))
      for (const [key, item] of Object.entries(value)) {
        found.add(key);
        read(item);
      }
  };
  read(reference);
  return found;
}

function spanProblem(span, { files, operations, namespaces, closed, options }) {
  if (/^PMS_[A-Z_]+$/.test(span))
    return Object.values(Codes).includes(span) || closed.has(span)
      ? null
      : `unknown diagnostic code ${span}`;
  if (/^--[a-z-]+$/.test(span))
    return options.has(span) ? null : `unknown option ${span}`;
  const local = LOCAL_BINARY.exec(span)?.[1];
  if (local != null) return binaryProblem(local);
  const packed = /^node_modules\/@pandamstyle\/agent\/(.+)$/.exec(span)?.[1];
  if (packed != null)
    return files.has(packed) ? null : `${packed} is not in the package`;
  const operation = /^([a-z]+(?:\.[a-z]+)+)(?:\(.*\))?$/s.exec(span)?.[1];
  if (operation != null && namespaces.has(operation.split('.')[0]))
    return operations.some(({ name }) => name === operation)
      ? null
      : `${operation} is not an implemented operation`;
  const term = /^(?:[a-z-]+: )?([a-z0-9]+(?:-[a-z0-9]+)+)$/.exec(span)?.[1];
  if (term != null) return closed.has(term) ? null : `unknown term ${term}`;
  return null;
}

const EXAMPLE_PAGE = 'docs/reference/definition-format.md';
// Its blocks are the files of one package and of two projects, which
// `component-packages.test.mjs` of Vite and of Rsbuild builds and runs.
const FILES_PAGE = 'docs/reference/component-packages.md';
const FILE_MARK = /^file:(?:[\w@.-]+\/)*[\w@.-]+\.(\w+)$/;

/**
 * Reads pages as an agent gets them. `files` maps a path of the agent package
 * to its text, `readmes` the README of another package to its text, and
 * `reference` is the packed operation reference. Returns the problems and the
 * number of checked texts of each kind. `only` names the one page to read.
 */
export async function checkDocumentation({
  files,
  readmes,
  reference,
  cwd,
  only = null,
}) {
  const { operations } = reference;
  const problems = [];
  const counts = { links: 0, commands: 0, inputs: 0, examples: 0, terms: 0 };
  const pages = [
    ...[...files].filter(([file]) => file.endsWith('.md')),
    ...readmes,
  ].filter(([file]) => only == null || file === only);
  const context = {
    files,
    operations,
    cwd,
    namespaces: new Set(
      operations.flatMap(({ name }) =>
        name.includes('.') ? [name.split('.')[0]] : [],
      ),
    ),
    closed: closedStrings(reference, await shippedTerms()),
    options: new Set(
      [
        ...['input', 'project', 'owner', 'session-input', 'rev', 'check'],
        ...['grant', 'view', 'max-response-bytes', 'request-id', 'deadline-ms'],
        ...['webpack', 'turbopack', 'save-exact', 'config'],
      ].map((name) => `--${name}`),
    ),
  };

  // In any text, example or record: an agent copies the form that it reads.
  for (const [file, text] of [...files, ...readmes])
    if (only == null || file === only)
      text.split('\n').forEach((line, index) => {
        if (/\bnpx\b/.test(line))
          problems.push(
            `${file}: line ${index + 1}: npx can ask a registry: use node_modules/.bin/`,
          );
      });

  await withExamples(async (project) => {
    const example = blocksOf(files.get(EXAMPLE_PAGE)).find(
      ({ info, text }) => info === 'js' && isDefinition(text),
    );
    if (example == null) {
      problems.push(`${EXAMPLE_PAGE}: the example definition is missing`);
      return;
    }
    const { default: base } = await project
      .moduleOf(example.text)
      .catch(() => ({}));
    for (const [file, text] of pages) {
      const links = linkProblems(file, text, new Map([...files, [file, text]]));
      counts.links += (text.match(/\]\(/g) ?? []).length;
      problems.push(...links);

      for (const { index, info, text: body } of blocksOf(text)) {
        const [language, ...marks] = info.split(' ');
        const mark = marks.join(' ');
        const report = (problem) => {
          if (problem != null)
            problems.push(`${file}: block ${index + 1} (${info}): ${problem}`);
        };
        const wrong = NOT_A_PLACEHOLDER.exec(
          ['text', 'jsx', 'tsx'].includes(language) ? '' : body,
        );
        if (wrong != null) report(`${wrong[0].trim()} is no placeholder`);
        if (file === FILES_PAGE && mark.startsWith('file:')) {
          counts.examples += 1;
          report(
            FILE_MARK.exec(mark)?.[1] === language
              ? null
              : 'the file has another language',
          );
          continue;
        }
        switch (language) {
          case 'sh':
            for (const words of commandsOf(body)) {
              counts.commands += 1;
              const problem = await commandProblem(words, context);
              if (problem != null)
                report(`${words.slice(0, 4).join(' ')}: ${problem}`);
            }
            break;
          case 'json':
            counts.inputs += 1;
            report(jsonProblem(body, mark, operations));
            break;
          case 'yaml':
            counts.inputs += 1;
            try {
              report(
                mark === 'form' && isObject(readYaml(body))
                  ? null
                  : 'a YAML example is a form',
              );
            } catch (error) {
              report(error.message);
            }
            break;
          case 'js':
          case 'jsx':
            counts.examples += 1;
            report(await sourceProblem({ text: body, mark, base }, project));
            break;
          case 'text':
            if (
              commandsOf(body).some(
                ([word]) =>
                  LOCAL_BINARY.test(word) ||
                  [...TOOLS, ...BINARIES].includes(word),
              )
            )
              report('a command needs the language sh');
            break;
          default:
            report('an example needs a language');
        }
      }

      for (const [, , span] of proseOf(text).matchAll(/(`+)([^`]+)\1/g)) {
        const words = commandsOf(span)[0] ?? [];
        const isCommand =
          words.length > 1 &&
          (LOCAL_BINARY.test(words[0]) ||
            [...TOOLS, ...BINARIES].includes(words[0]));
        const problem = isCommand
          ? await commandProblem(
              BINARIES.includes(words[0])
                ? [`node_modules/.bin/${words[0]}`, ...words.slice(1)]
                : words,
              context,
            )
          : spanProblem(span.replace(/\s+/g, ' '), context);
        if (isCommand) counts.commands += 1;
        else counts.terms += 1;
        if (problem != null) problems.push(`${file}: \`${span}\`: ${problem}`);
      }
    }
  });
  return { problems, counts };
}
