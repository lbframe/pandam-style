/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// What the files of the repository say about each other. Each rule takes a tree
// (see `workTree` and `commitTree`) and returns its findings, so that the same
// rule judges the work tree and an old commit. The expected sets are read from
// the tree: a new file is covered from the day it is added.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const semver = require('semver');
const YAML = require('js-yaml');

const REPO = path.resolve(__dirname, '../..');
const git = (...args) =>
  execFileSync('git', args, {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

/** The files on the disk that Git does not ignore. */
function workTree() {
  return {
    files: git('ls-files', '-z', '--cached', '--others', '--exclude-standard')
      .split('\0')
      .filter((file) => file && fs.existsSync(path.join(REPO, file))),
    read: (file) => fs.readFileSync(path.join(REPO, file), 'utf8'),
  };
}

/** The files of a commit. */
function commitTree(commit) {
  return {
    files: git('ls-tree', '-rz', '--name-only', commit)
      .split('\0')
      .filter(Boolean),
    read: (file) => git('show', `${commit}:${file}`),
  };
}

const json = (tree, file) => JSON.parse(tree.read(file));
const packagesOf = (tree) => json(tree, 'package.json').workspaces;

function jobsOf(tree) {
  return tree.files
    .filter((file) => /^\.github\/workflows\/[^/]+\.yml$/.test(file))
    .flatMap((file) =>
      Object.entries(YAML.load(tree.read(file)).jobs).map(([name, job]) => ({
        file,
        id: `${path.basename(file)} ${name}`,
        job,
        steps: job.steps ?? [],
        script: (job.steps ?? []).map(({ run }) => run ?? '').join('\n'),
      })),
    );
}

/** The text of every command that a job of tests.yml can reach. */
function commandsOf(tree) {
  const { scripts } = json(tree, 'package.json');
  let text = jobsOf(tree)
    .filter(({ file }) => file.endsWith('/tests.yml'))
    .map(({ script }) => script)
    .join('\n');
  const seen = new Set();
  let more = true;
  const add = (key, body) => {
    if (seen.has(key)) return;
    seen.add(key);
    text += `\n${body}`;
    more = true;
  };
  while (more) {
    more = false;
    for (const [name, command] of Object.entries(scripts))
      if (new RegExp(`yarn (?:-s )?${name}(?![\\w:-])`).test(text))
        add(`yarn ${name}`, command);
    // A runner names its suites itself.
    for (const [, file] of text.matchAll(
      /((?:tools\/[\w./-]+|verify-pms)\.(?:sh|m?js))\b/g,
    ))
      if (!isTest(file) && tree.files.includes(file))
        add(file, tree.read(file).replaceAll('$REPO_ROOT/', ''));
    // The list of host suites is beside the recorder of their results.
    if (
      text.includes('DX_SUITES') &&
      tree.files.includes('tools/pms/test-results.js')
    )
      add('tools/pms/test-results.js', tree.read('tools/pms/test-results.js'));
  }
  return text;
}

const isTest = (file) =>
  /(?:-test\.js|\.test\.[cm]?js)$/.test(file) &&
  !/\/(?:fixtures|__fixtures__|tasks|heldout)\//.test(file);

const toPattern = (glob) =>
  new RegExp(
    `^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')}$`,
  );

/** The runners that read a folder: the suites below it always run. */
const FOLDERS = {
  'tools/pms/run-compiler-tests.js':
    /^packages\/compiler\/__tests__\/.*-test\.js$/,
  'tools/pms/run-tooling-tests.js': /^tools\/pms\/__tests__\/.*-test\.js$/,
  'tools/semantic-oracle/run.js': /^tests\/semantic\/__tests__\/.*-test\.js$/,
};

/** A script that reads Git objects of old commits, itself or by a module. */
function readsHistory(tree, file) {
  const direct = /\bcommitTree\(|\bgitBlob\(|['"](?:cat-file|merge-base)['"]/;
  const text = tree.read(file);
  return (
    direct.test(text) ||
    [...text.matchAll(/from '(\.[^']+\.mjs)'/g)].some(([, name]) => {
      const module = path.join(path.dirname(file), name);
      return tree.files.includes(module) && direct.test(tree.read(module));
    })
  );
}

const documentsOf = (tree) =>
  tree.files.filter(
    (file) =>
      /\.md$/.test(file) &&
      !/\/fixtures\/|^benchmarks\/agentic\/|^CHANGELOG/.test(file),
  );

function presentIn(tree) {
  const present = new Set();
  for (const file of tree.files)
    for (let at = file; at !== '.' && !present.has(at); at = path.dirname(at))
      present.add(at);
  return present;
}

const linksOf = (tree, doc) =>
  [
    ...tree
      .read(doc)
      .matchAll(/\]\((?![a-z]+:|#|<)([\w./@-]+)(?:#[^)\s]*)?\)/g),
  ].map(([, target]) =>
    path.join(path.dirname(doc), target).replace(/\/$/, ''),
  );

/** Files that a document names because they are gone, or as an example. */
const ABSENT_ON_PURPOSE = [
  'docs/architecture/ag-03.1-vocabulary-metadata.md: docs/reference/design-system.md',
  'docs/architecture/ag-03.2-semantic-projections.md: docs/reference/design-system.md',
  'docs/architecture/ag-13.1-surface-inventory.md: tests/scenarios.json',
  'docs/architecture/ag-13.1-surface-inventory.md: tests/support/pms-build-injected-failure.mjs',
  'docs/architecture/agentic-optimizations-review.md: packages/compiler/src/api/cli.js',
  'docs/architecture/ce-01.2-transformation-stage.md: tests/core-evolution/decision-closures.ce-01.2.v1.json',
  'docs/architecture/phase-4-engine-absorption-map.md: tools/pilot/vite-seam.js',
  'docs/research/ce-02.1-design-note.md: docs/reference/authoring.md',
  'docs/research/ce-02.1-design-note.md: tests/scenarios.json',
  'docs/research/core-evolution-registry.md: tests/core-evolution/proofs/CAP-xx.json',
  'packages/compiler/docs/architecture/phase-4-engine-absorption-map.md: tools/pilot/vite-seam.js',
];

/** Codes with no place that raises them: a decision of #22 and #253. */
const NEVER_RAISED = ['SUPERSEDED_REVISION', 'TOKEN_NOT_PUBLIC'];

const NUMBERS =
  'zero one two three four five six seven eight nine ten eleven twelve'.split(
    ' ',
  );

function lockedVersions(tree) {
  const versions = new Map();
  for (const [, name, version] of tree
    .read('yarn.lock')
    .matchAll(/^"?(@?[^@\n"]+)@[^\n]*:\n {2}version "([^"]+)"/gm))
    versions.set(name, [...(versions.get(name) ?? []), version]);
  return versions;
}

const RULES = {
  'each test suite runs in CI': {
    fix: 'Name the suite in DX_SUITES (tools/pms/test-results.js) or in a step of .github/workflows/tests.yml.',
    find(tree) {
      const text = commandsOf(tree);
      const patterns = [
        ...new Set(
          text.match(/[\w./*-]+(?:\.test\.mjs|-test\.js|\.test\.js)\b/g),
        ),
      ].map(toPattern);
      for (const [runner, suites] of Object.entries(FOLDERS))
        if (text.includes(path.basename(runner))) patterns.push(suites);
      return tree.files.filter(
        (file) => isTest(file) && !patterns.some((one) => one.test(file)),
      );
    },
  },
  'each generator that can check its output is checked': {
    fix: 'Run it with --check in a job, or compare its output in a test. Otherwise the committed copy becomes stale.',
    find(tree) {
      const text =
        commandsOf(tree) +
        tree.files
          .filter((file) => isTest(file) && file.startsWith('tools/'))
          .map(tree.read)
          .join('\n');
      return tree.files.filter((file) => {
        if (!/^tools\/.*\.m?js$/.test(file) || isTest(file)) return false;
        const source = tree.read(file);
        const name = path.basename(file).replaceAll('.', '\\.');
        return (
          /(?:includes\(|=== )'--check'/.test(source) &&
          /writeFile(?:Sync)?\(/.test(source) &&
          !new RegExp(`${name} --check|from '\\./${name}'`).test(text)
        );
      });
    },
  },
  'an action of another owner is pinned to a commit': {
    fix: 'Write the 40 characters of the commit after the @. A tag can move.',
    find: (tree) =>
      jobsOf(tree).flatMap(({ id, steps }) =>
        steps
          .map(({ uses }) => uses ?? '')
          .filter((uses) => !/^(?:actions\/|\.\/|$)|@[0-9a-f]{40}$/.test(uses))
          .map((uses) => `${id}: ${uses}`),
      ),
  },
  'a downloaded program is verified': {
    fix: 'Compare the file with a committed SHA-256 in the same step.',
    find: (tree) =>
      jobsOf(tree).flatMap(({ id, steps }) =>
        steps
          .filter(
            ({ run = '' }) =>
              /\b(?:curl|wget)\b/.test(run) &&
              !/sha256sum (?:--check|-c)\b/.test(run),
          )
          .map(({ name, run }) => `${id}: ${name ?? run.split('\n')[0]}`),
      ),
  },
  'the verifier runs on the Node that it asserts': {
    fix: 'Give setup-node the exact version that tools/pms/package-qualification.js expects.',
    find(tree) {
      const node = tree
        .read('tools/pms/package-qualification.js')
        .match(/process\.(?:execPath, expected: |version, )'v([\d.]+)'/)[1];
      return jobsOf(tree)
        .filter(({ script }) =>
          /verify-pms\.sh|yarn (?:verify|test)\b/.test(script),
        )
        .map(({ id, steps }) => [
          id,
          steps.find(({ uses }) => /^actions\/setup-node@/.test(uses ?? ''))
            ?.with['node-version'],
        ])
        .filter(([, version]) => version !== node)
        .map(([id, version]) => `${id}: ${version}, expected ${node}`);
    },
  },
  'a job that reads old commits has the whole history': {
    fix: 'Give actions/checkout `fetch-depth: 0`.',
    find: (tree) =>
      jobsOf(tree).flatMap(({ id, steps, script }) =>
        steps.find(({ uses }) => /^actions\/checkout@/.test(uses ?? ''))
          ?.with?.['fetch-depth'] === 0
          ? []
          : (
              script.match(
                /tools\/(?:baselines|guardrails|targets)\/[\w-]+\.mjs/g,
              ) ?? []
            )
              .filter((file) => readsHistory(tree, file))
              .map((file) => `${id}: ${file}`),
      ),
  },
  'a cache is saved also when a later step fails': {
    fix: 'Use actions/cache/restore and actions/cache/save. The post step of actions/cache is skipped when the job fails.',
    find: (tree) =>
      jobsOf(tree)
        .filter(({ steps }) =>
          steps.some(({ uses }) => /^actions\/cache@/.test(uses ?? '')),
        )
        .map(({ id }) => id),
  },
  'a job that a pull request needs runs on a runner of GitHub': {
    fix: 'Use a versioned label such as ubuntu-24.04. A job waits for ever for a private runner that is gone.',
    find: (tree) =>
      jobsOf(tree)
        .filter(({ file }) =>
          Object.keys(YAML.load(tree.read(file)).on ?? {}).includes(
            'pull_request',
          ),
        )
        .filter(({ job }) => !/^ubuntu-\d\d\.\d\d$/.test(job['runs-on']))
        .map(({ id, job }) => `${id}: ${job['runs-on']}`),
  },
  'each job has a time limit': {
    fix: 'Add timeout-minutes.',
    find: (tree) =>
      jobsOf(tree)
        .filter(({ job }) => !(job['timeout-minutes'] > 0))
        .map(({ id }) => id),
  },
  'the run of a draft cannot cancel the run of the ready pull request': {
    fix: 'Put github.event.pull_request.draft in the concurrency group.',
    find: (tree) =>
      [...new Set(jobsOf(tree).map(({ file }) => file))].filter((file) => {
        const { on, concurrency } = YAML.load(tree.read(file));
        return (
          on?.pull_request?.types?.includes('ready_for_review') &&
          concurrency?.['cancel-in-progress'] &&
          !concurrency.group.includes('pull_request.draft')
        );
      }),
  },
  'each path that a document names exists': {
    fix: 'Correct the path. If the text is about a file that is gone, add the line to ABSENT_ON_PURPOSE; remove it there when it is no longer true.',
    find(tree) {
      const present = presentIn(tree);
      const packages = packagesOf(tree);
      const missing = new Set();
      for (const doc of documentsOf(tree))
        for (const [, name] of tree
          .read(doc)
          .matchAll(
            /`((?:agentdoc|docs|examples|packages|tests|tools)\/[\w.@/-]*\w)\/?(?::[\d,-]+)?`/g,
          )) {
          const [top, second] = name.split('/');
          // A package of another repository, and what a build writes.
          if (top === 'packages' && !packages.includes(`${top}/${second}`))
            continue;
          if (/^packages\/[^/]+\/lib(?:\/|$)/.test(name)) continue;
          if (
            !present.has(name) &&
            !present.has(path.join(path.dirname(doc), name))
          )
            missing.add(`${doc}: ${name}`);
        }
      return [
        ...[...missing].filter((line) => !ABSENT_ON_PURPOSE.includes(line)),
        ...ABSENT_ON_PURPOSE.filter((line) => !missing.has(line)).map(
          (line) => `no longer true in ABSENT_ON_PURPOSE: ${line}`,
        ),
      ];
    },
  },
  'each relative link of a document opens a file': {
    fix: 'Correct the link.',
    find(tree) {
      const present = presentIn(tree);
      return documentsOf(tree).flatMap((doc) =>
        linksOf(tree, doc)
          .filter((target) => !present.has(target))
          .map((target) => `${doc}: ${target}`),
      );
    },
  },
  'a packed document links to files of its package': {
    fix: 'An installed package does not hold this file. Pack it, or link to its address on GitHub.',
    find: (tree) =>
      packagesOf(tree).flatMap((directory) => {
        const { files } = json(tree, `${directory}/package.json`);
        const packed = (file) =>
          ['README.md', 'package.json', ...files].some(
            (entry) => file === entry || file.startsWith(`${entry}/`),
          );
        return documentsOf(tree)
          .filter(
            (doc) =>
              doc.startsWith(`${directory}/`) &&
              packed(path.relative(directory, doc)),
          )
          .flatMap((doc) =>
            linksOf(tree, doc)
              .filter((target) => !packed(path.relative(directory, target)))
              .map((target) => `${doc}: ${target}`),
          );
      }),
  },
  'the number of packages in a text is the number of packages': {
    fix: 'Correct the number.',
    find(tree) {
      const real = packagesOf(tree).length;
      return documentsOf(tree)
        .filter((doc) => !/\/(?:architecture|research|release)\//.test(doc))
        .flatMap((doc) =>
          [...tree.read(doc).matchAll(/\b(\w+)\s+package\s+manifests\b/g)]
            .map(([, word]) => NUMBERS.indexOf(word))
            .filter((said) => said !== -1 && said !== real)
            .map((said) => `${doc}: ${said}, not ${real}`),
        );
    },
  },
  'each public code is raised by the sources': {
    fix: 'An agent prepares for a code that never comes. Raise it, or remove it with its contract. Take it off NEVER_RAISED once that is done.',
    find(tree) {
      const table = tree
        .read('packages/compiler/src/protocol/diagnostics.js')
        .match(/export const Codes = [^]*?\n\}/)[0];
      const text = tree.files
        .filter(
          (file) =>
            /^packages\/[^/]+\/src\/.*\.[mc]?js$/.test(file) &&
            !file.startsWith('packages/compiler/src/protocol/'),
        )
        .map(tree.read)
        .join('\n')
        // A comparison handles the code; it does not raise it.
        .replace(/\[[^\]]*\]\s*\.includes\(/g, '')
        .replace(/[!=]==\s*Codes\.\w+|Codes\.\w+\s*[!=]==/g, '');
      // The protocol raises the codes of its own requests.
      const own = tree
        .read('packages/compiler/src/protocol/diagnostics.js')
        .replace(table, '');
      const silent = [...table.matchAll(/^ {2}(\w+): '(\w+)'/gm)]
        .filter(
          ([, key, code]) =>
            !new RegExp(`\\bCodes\\.${key}\\b|'${code}'`).test(text + own),
        )
        .map(([, key]) => key);
      return [
        ...silent.filter((key) => !NEVER_RAISED.includes(key)),
        ...NEVER_RAISED.filter((key) => !silent.includes(key)).map(
          (key) => `no longer true in NEVER_RAISED: ${key}`,
        ),
      ];
    },
  },
  'the last tool of the commit hook is the formatter': {
    fix: 'Run eslint --fix first. It can write lines that Prettier refuses.',
    find: (tree) =>
      Object.entries(json(tree, 'package.json')['lint-staged'] ?? {})
        .filter(([, commands]) => !/^prettier /.test([commands].flat().at(-1)))
        .map(([files]) => files),
  },
  'an exact version is the only one in the lockfile': {
    fix: 'A range beside the exact version installs a newer copy. Add a resolution, or give both the same version.',
    find(tree) {
      const versions = lockedVersions(tree);
      return packagesOf(tree).flatMap((directory) => {
        // The compiler pins what it copies into its bundle as a development
        // dependency.
        const { dependencies, devDependencies } = json(
          tree,
          `${directory}/package.json`,
        );
        return Object.entries({ ...dependencies, ...devDependencies })
          .filter(([name, range]) => semver.valid(range) && versions.has(name))
          .filter(([name, range]) => versions.get(name).join() !== range)
          .map(([name]) => `${directory}: ${name} ${versions.get(name)}`);
      });
    },
  },
  'the types of a package import nothing outside its types': {
    fix: 'Generate or move the declaration below types/. The tarball does not hold the other file.',
    find: (tree) =>
      tree.files
        .filter((file) => /^packages\/[^/]+\/types\/.*\.d\.[cm]?ts$/.test(file))
        .flatMap((file) =>
          [...tree.read(file).matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)]
            .map(([, target]) => path.join(path.dirname(file), target))
            .filter(
              (target) =>
                !target.startsWith(`${file.split('/').slice(0, 3).join('/')}/`),
            )
            .map((target) => `${file}: ${target}`),
        ),
  },
};

module.exports = { REPO, RULES, commitTree, workTree };
